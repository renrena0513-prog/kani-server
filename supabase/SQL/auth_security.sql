-- 管理者リストのDB管理と、会員IDの偽装防止
-- Supabase SQL Editor で実行する（guest_login.sql より先に実行）

begin;

-- ===== 管理者リスト =====
-- 追加・削除は Supabase の管理画面（Table Editor / SQL Editor）からだけ行える。
-- サイト経由では管理者本人でも変更できない。
create table if not exists public.admins (
    discord_user_id text primary key check (discord_user_id ~ '^\d+$'),
    note text not null default '',
    created_at timestamptz not null default now()
);

alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated, service_role;
grant select on public.admins to service_role;

insert into public.admins (discord_user_id, note) values
    ('666909228300107797', 'nameless'),
    ('1184908452959621233', '')
on conflict (discord_user_id) do nothing;

-- 本人が書き換えられる user_metadata ではなく、Discord連携情報（auth.identities）で判定する
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
          from auth.identities i
          join public.admins a on a.discord_user_id = i.provider_id
         where i.user_id = auth.uid()
           and i.provider = 'discord'
    );
$$;

-- ===== 会員IDの偽装防止 =====
-- サイトとRLSは user_metadata.provider_id を会員IDとして扱うが、user_metadata は本人が書き換えられる。
-- 保存のたびに、本人が変更できない情報から正しい値を入れ直す。
--   招待リンクの参加者 … app_metadata.guest_id
--   Discord会員        … auth.identities.provider_id
--   それ以外           … 会員IDを持てない（招待リンクを通さない直接登録など）
create or replace function public.enforce_member_id()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_member_id text := new.raw_app_meta_data ->> 'guest_id';
begin
    if v_member_id is null then
        select i.provider_id into v_member_id
          from auth.identities i
         where i.user_id = new.id and i.provider = 'discord'
         order by i.created_at
         limit 1;
    end if;

    -- Discordの初回登録では、users の行が identities より先に作られる。
    -- このときの値はDiscordから届いたものなので、そのまま使う。
    if v_member_id is null and new.raw_app_meta_data ->> 'provider' = 'discord' then
        if tg_op = 'UPDATE' then
            v_member_id := old.raw_user_meta_data ->> 'provider_id';
        end if;
        v_member_id := coalesce(v_member_id, new.raw_user_meta_data ->> 'provider_id');
    end if;

    new.raw_user_meta_data := coalesce(new.raw_user_meta_data, '{}'::jsonb) - 'provider_id';
    if v_member_id is not null then
        new.raw_user_meta_data := new.raw_user_meta_data || jsonb_build_object('provider_id', v_member_id);
    end if;
    return new;
end;
$$;

revoke execute on function public.enforce_member_id() from public, anon, authenticated;
grant execute on function public.enforce_member_id() to supabase_auth_admin;

drop trigger if exists enforce_member_id on auth.users;
create trigger enforce_member_id
    before insert or update on auth.users
    for each row execute function public.enforce_member_id();

commit;
