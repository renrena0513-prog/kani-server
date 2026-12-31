-- 資産の保護 3/3: テーブルの直接書き換えを制限する
--
-- 必ず asset_guard_2_rpcs.sql を実行し、対応する画面を公開したあとに実行する。
-- 先に実行すると、旧画面のおみくじ・ポーカー記録・チーム承認・チームアイコン設定が失敗する。

begin;

do $$
begin
    if to_regprocedure('public.record_poker_match(text,text,integer,jsonb,text)') is null then
        raise exception '先に asset_guard_2_rpcs.sql を実行してください';
    end if;
end $$;

-- ===== 残高を直接増減する関数を管理者専用にする =====
create or replace function public.adjust_poker_chips(p_discord_user_id text, p_chip_delta integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception '管理者のみ実行できます' using errcode = '42501';
    end if;
    update public.profiles
       set tip = coalesce(tip, 0) + p_chip_delta
     where discord_user_id = p_discord_user_id;
end;
$$;

create or replace function public.award_poker_rewards(
    p_discord_user_id text, p_coins integer default 0, p_tickets integer default 0, p_chips integer default 0
)
returns void language plpgsql security definer set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception '管理者のみ実行できます' using errcode = '42501';
    end if;
    if p_coins > 0 or p_tickets > 0 or p_chips > 0 then
        update public.profiles
           set coins         = coalesce(coins, 0) + p_coins,
               total_assets  = coalesce(total_assets, 0) + p_coins,
               gacha_tickets = coalesce(gacha_tickets, 0) + p_tickets,
               tip           = coalesce(tip, 0) + p_chips
         where discord_user_id = p_discord_user_id;
    end if;
end;
$$;

-- ログの残らない旧送金関数は、画面から呼べないようにする（member_transfer に置き換え済み）
revoke all on function public.transfer_coins(integer, text, text) from authenticated;
revoke all on function public.transfer_exchange_tickets(text, text, text, integer) from authenticated;
revoke all on function public.transfer_gacha_tickets(text, text, integer) from authenticated;
revoke all on function public.transfer_mangan_tickets(text, text, integer) from authenticated;

-- ===== 未ログインからの書き込みを禁止 =====
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;

-- ===== 列ごとの制限（トリガー） =====
-- RLSは行単位でしか制限できないため、「自分の行でも所持金は変えられない」をトリガーで実現する。
-- 対象は画面からの直接書き込みだけ。RPC（security definer）と管理者、service_role は素通しする。

create or replace function public.guard_profiles_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    c_editable constant text[] := array[
        'account_name', 'avatar_url', 'updated_at', 'equipped_badge_id', 'equipped_badge_id_right', 'team_id'];
    -- 誰でもすぐに参加できるチーム（mahjong/team/index.html の即時参加と同じ）
    c_open_teams constant uuid[] := array[
        '83f9d7d6-00f1-4a17-a28e-0f6df24118fc',  -- あびす
        '90c142ae-d06f-4935-b1c2-9c9f23b96aff'   -- ななち
    ]::uuid[];
begin
    if current_user not in ('anon', 'authenticated') or public.is_admin() then
        return new;
    end if;

    if tg_op = 'INSERT' then
        if coalesce(new.coins, 0) <> 0 or coalesce(new.total_assets, 0) <> 0
           or coalesce(new.gacha_tickets, 0) <> 0 or new.mangan_tickets <> 0 or new.tip <> 0
           or coalesce(new.exchange_tickets, '{}'::jsonb) <> '{}'::jsonb
           or coalesce(new.consecutive_omikuji_days, 0) <> 0 or new.consecutive_chip_omikuji_days <> 0
           or coalesce(new.is_hidden, false) or new.team_id is not null then
            raise exception '所持金などは直接設定できません' using errcode = '42501';
        end if;
        return new;
    end if;

    if to_jsonb(new) - c_editable is distinct from to_jsonb(old) - c_editable then
        raise exception '所持金などは直接変更できません。ページを再読み込みしてください' using errcode = '42501';
    end if;
    -- 所属の変更は、自分が作ったチームか即時参加チームだけ。それ以外はリーダーの承認が必要
    if new.team_id is distinct from old.team_id and not coalesce(
        new.team_id = any(c_open_teams)
        or exists (select 1 from public.teams t
                    where t.id = new.team_id and t.creator_discord_id = public.current_member_id()), false) then
        raise exception 'チームの変更にはリーダーの承認が必要です' using errcode = '42501';
    end if;
    return new;
end;
$$;

create or replace function public.guard_badges_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if current_user in ('anon', 'authenticated') and not public.is_admin()
       and to_jsonb(new) - array['name', 'description'] is distinct from to_jsonb(old) - array['name', 'description'] then
        raise exception 'バッジ名と説明以外は変更できません' using errcode = '42501';
    end if;
    return new;
end;
$$;

-- logo_badge_id はメンバーに配布・回収するバッジなので、好きなバッジを指定できると資産の付与・没収に使えてしまう
create or replace function public.guard_teams_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    v_editable text[] := case tg_table_name
        when 'teams' then array['team_name', 'logo_badge_id', 'creator_discord_id']
        else array['icon_url', 'logo_badge_id', 'creator_discord_id'] end;
    v_is_member boolean;
begin
    if current_user not in ('anon', 'authenticated') or public.is_admin() then
        return new;
    end if;
    if tg_op = 'INSERT' then
        if new.logo_badge_id is not null then
            raise exception 'チームバッジは直接設定できません' using errcode = '42501';
        end if;
        return new;
    end if;

    if to_jsonb(new) - v_editable is distinct from to_jsonb(old) - v_editable
       or (new.logo_badge_id is not null and new.logo_badge_id is distinct from old.logo_badge_id)
       or (to_jsonb(new) ->> 'icon_url' is not null
           and to_jsonb(new) ->> 'icon_url' is distinct from to_jsonb(old) ->> 'icon_url') then
        raise exception 'この項目は直接変更できません。ページを再読み込みしてください' using errcode = '42501';
    end if;
    if new.creator_discord_id is distinct from old.creator_discord_id then
        if tg_table_name = 'teams' then
            v_is_member := exists (select 1 from public.profiles
                where discord_user_id = new.creator_discord_id and team_id = new.id);
        else
            v_is_member := exists (select 1 from public.poker_profiles
                where discord_user_id = new.creator_discord_id and team_id = new.id);
        end if;
        if not v_is_member then
            raise exception 'リーダーはチームのメンバーにのみ譲渡できます' using errcode = '42501';
        end if;
    end if;
    return new;
end;
$$;

-- 申請者のすり替えや承認済みへの書き換えを防ぐ。承認は team_approve_join / team_approve_leave で行う
create or replace function public.guard_join_requests_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if current_user not in ('anon', 'authenticated') or public.is_admin() then
        return new;
    end if;
    if tg_op = 'INSERT' then
        if new.status is null or new.status not in ('pending', 'leave_pending') then
            raise exception '申請の状態が不正です' using errcode = '42501';
        end if;
        return new;
    end if;
    if to_jsonb(new) - 'status' is distinct from to_jsonb(old) - 'status'
       or not coalesce(
           (old.status = 'pending' and new.status = 'rejected')
           or (old.status = 'leave_pending' and new.status in ('rejected', 'leave_rejected')), false) then
        raise exception 'この申請は変更できません。ページを再読み込みしてください' using errcode = '42501';
    end if;
    return new;
end;
$$;

revoke all on function public.guard_profiles_write(), public.guard_badges_update(),
    public.guard_teams_write(), public.guard_join_requests_write() from public, anon, authenticated;

drop trigger if exists guard_profiles_write on public.profiles;
create trigger guard_profiles_write before insert or update on public.profiles
    for each row execute function public.guard_profiles_write();

drop trigger if exists guard_badges_update on public.badges;
create trigger guard_badges_update before update on public.badges
    for each row execute function public.guard_badges_update();

drop trigger if exists guard_teams_write on public.teams;
create trigger guard_teams_write before insert or update on public.teams
    for each row execute function public.guard_teams_write();

drop trigger if exists guard_teams_write on public.poker_teams;
create trigger guard_teams_write before insert or update on public.poker_teams
    for each row execute function public.guard_teams_write();

drop trigger if exists guard_join_requests_write on public.team_join_requests;
create trigger guard_join_requests_write before insert or update on public.team_join_requests
    for each row execute function public.guard_join_requests_write();

drop trigger if exists guard_join_requests_write on public.poker_team_join_requests;
create trigger guard_join_requests_write before insert or update on public.poker_team_join_requests
    for each row execute function public.guard_join_requests_write();

-- ===== RLS =====
-- 下の表について、閲覧（SELECT）以外の古いポリシーをすべて消し、必要なものだけ作り直す
do $$
declare
    r record;
begin
    for r in
        select tablename, policyname from pg_policies
         where schemaname = 'public' and cmd <> 'SELECT'
           and tablename in ('badges', 'user_badges_new', 'poker_results', 'activity_logs', 'page_settings',
                             'poker_teams', 'poker_team_join_requests', 'poker_profiles', 'random_join_requests')
    loop
        execute format('drop policy %I on public.%I', r.policyname, r.tablename);
    end loop;
end $$;

-- 管理者はすべて操作できる（管理画面・なりすまし）
create policy badges_admin_all on public.badges for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
create policy user_badges_admin_all on public.user_badges_new for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
create policy poker_results_admin_all on public.poker_results for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
create policy activity_logs_admin_all on public.activity_logs for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
create policy page_settings_admin_all on public.page_settings for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
create policy poker_teams_admin_all on public.poker_teams for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
create policy poker_team_join_requests_admin_all on public.poker_team_join_requests for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
create policy poker_profiles_admin_all on public.poker_profiles for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
create policy random_join_requests_admin_all on public.random_join_requests for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

-- 権利者は自分のバッジの名前と説明を変更できる（列の制限は guard_badges_update）
create policy badges_update_owner on public.badges for update to authenticated
    using (discord_user_id = (select public.current_member_id()))
    with check (discord_user_id = (select public.current_member_id()));

-- 本人が残せるログは、自分の購入・売却・ガチャだけ。日時の偽装もできない
create policy activity_logs_insert_own on public.activity_logs for insert to authenticated
    with check (
        user_id = (select public.current_member_id())
        and action_type in ('badge_purchase', 'badge_sell', 'gacha_draw')
        and created_at = now()
        and target_user_id is null
    );

-- ポーカーチームのリーダー: アイコン削除とリーダー譲渡（内容の制限は guard_teams_write）
create policy poker_teams_update_leader on public.poker_teams for update to authenticated
    using (creator_discord_id = (select public.current_member_id()))
    with check (true);

create policy poker_team_join_requests_insert_own on public.poker_team_join_requests for insert to authenticated
    with check (discord_user_id = (select public.current_member_id()));
create policy poker_team_join_requests_update_leader on public.poker_team_join_requests for update to authenticated
    using (exists (select 1 from public.poker_teams t
                    where t.id = team_id and t.creator_discord_id = (select public.current_member_id())));

-- ランダム参加: 自分の申請と、その取り消しだけ
create policy random_join_requests_insert_own on public.random_join_requests for insert to authenticated
    with check (discord_user_id = (select public.current_member_id())
                and status = 'pending' and assigned_team_id is null);
create policy random_join_requests_cancel_own on public.random_join_requests for update to authenticated
    using (discord_user_id = (select public.current_member_id()) and status = 'pending')
    with check (discord_user_id = (select public.current_member_id())
                and status = 'cancelled' and assigned_team_id is null);

-- リーダーがメンバーの profiles を直接書き換える経路は、team_approve_* に置き換えたので廃止
drop policy if exists profiles_update_team_leader on public.profiles;

-- 他人の名前で管理者への申請を出せないようにする
drop policy if exists team_admin_requests_insert on public.team_admin_requests;
create policy team_admin_requests_insert on public.team_admin_requests for insert to authenticated
    with check ((requester_discord_id = (select public.current_member_id()) and status = 'pending')
                or (select public.is_admin()));
drop policy if exists badge_tag_requests_insert on public.badge_tag_requests;
create policy badge_tag_requests_insert on public.badge_tag_requests for insert to authenticated
    with check ((requester_id = (select public.current_member_id()) and status = 'pending')
                or (select public.is_admin()));

commit;
