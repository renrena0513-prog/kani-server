-- Discordを使わない人向けの「招待リンク + パスワード」参加機能
-- Supabase SQL Editor で実行する。先に auth_security.sql を実行しておくこと
-- （Edge Function「guest-auth」とセットで使う）

begin;

-- ===== 招待リンク =====
create table if not exists public.guest_invites (
    id uuid primary key default gen_random_uuid(),
    code text not null unique check (length(code) >= 16),
    label text not null default '',
    max_uses integer check (max_uses is null or max_uses > 0),
    used_count integer not null default 0,
    expires_at timestamptz,
    is_active boolean not null default true,
    created_at timestamptz not null default now()
);

-- ===== ゲストアカウント（profiles.discord_user_id = guest_id） =====
create table if not exists public.guest_accounts (
    guest_id text primary key check (guest_id like 'guest\_%'),
    auth_user_id uuid not null unique references auth.users(id) on delete cascade,
    login_id text not null unique,
    invite_id uuid references public.guest_invites(id) on delete set null,
    created_at timestamptz not null default now()
);

alter table public.guest_invites enable row level security;
alter table public.guest_accounts enable row level security;

revoke all on public.guest_invites, public.guest_accounts from anon, authenticated;
grant select, insert, update, delete on public.guest_invites to authenticated;
grant select on public.guest_accounts to authenticated;
grant all on public.guest_invites, public.guest_accounts to service_role;

drop policy if exists guest_invites_admin_all on public.guest_invites;
create policy guest_invites_admin_all on public.guest_invites
    for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists guest_accounts_admin_select on public.guest_accounts;
create policy guest_accounts_admin_select on public.guest_accounts
    for select to authenticated using (public.is_admin());

-- ===== 招待リンクの使用枠を1つ確保する（同時アクセスでも上限を超えない） =====
create or replace function public.claim_guest_invite(p_code text)
returns uuid
language sql
security invoker
set search_path = ''
as $$
    update public.guest_invites
       set used_count = used_count + 1
     where code = p_code
       and is_active
       and (expires_at is null or expires_at > now())
       and (max_uses is null or used_count < max_uses)
    returning id;
$$;

-- 登録に失敗したときに使用枠を戻す
create or replace function public.release_guest_invite(p_invite_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
    update public.guest_invites
       set used_count = greatest(used_count - 1, 0)
     where id = p_invite_id;
$$;

revoke all on function public.claim_guest_invite(text) from public, anon, authenticated;
revoke all on function public.release_guest_invite(uuid) from public, anon, authenticated;
grant execute on function public.claim_guest_invite(text) to service_role;
grant execute on function public.release_guest_invite(uuid) to service_role;

commit;
