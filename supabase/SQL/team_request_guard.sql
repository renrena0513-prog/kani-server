-- 麻雀チームの二重作成と、複数の参加申請を防ぐ
--
-- 先に asset_guard_1_functions.sql と asset_guard_3_rls.sql を実行しておくこと。
-- 連打や複数タブからの同時送信は画面のチェックをすり抜けるので、ここで必ず止める。

begin;

-- 同じ人の作成・申請を1件ずつ順番に処理させる（あとから来た方は、先の結果を見て判定できる）
create or replace function private.lock_team_member(p_member_id text)
returns void language sql set search_path = ''
as $$
    select pg_advisory_xact_lock(hashtextextended('mahjong_team:' || p_member_id, 0));
$$;

-- 承認待ちの参加申請（チームへの加入申請、またはランダム参加）があるか
create or replace function private.has_pending_team_request(p_member_id text)
returns boolean language sql volatile set search_path = ''
as $$
    select exists (select 1 from public.team_join_requests
                    where requester_discord_id = p_member_id and status = 'pending')
        or exists (select 1 from public.random_join_requests
                    where discord_user_id = p_member_id and status = 'pending');
$$;

-- ===== チーム作成（作成と所属を1つの処理で行う） =====
create or replace function public.mahjong_create_team(p_member_id text, p_name text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    v_team_id uuid;
    v_id uuid;
begin
    if not private.can_act_as(p_member_id) then
        return jsonb_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    if nullif(trim(p_name), '') is null then
        return jsonb_build_object('ok', false, 'error', 'チーム名を入力してください');
    end if;
    perform private.lock_team_member(p_member_id);
    select team_id into v_team_id from public.profiles where discord_user_id = p_member_id for update;
    if not found then
        return jsonb_build_object('ok', false, 'error', 'プロフィールが見つかりません');
    end if;
    if v_team_id is not null then
        return jsonb_build_object('ok', false, 'error', 'すでにチームに所属しています');
    end if;
    if private.has_pending_team_request(p_member_id) then
        return jsonb_build_object('ok', false, 'error', '参加申請中はチームを作成できません。先に申請を取り消してください');
    end if;

    insert into public.teams (team_name, creator_discord_id) values (trim(p_name), p_member_id) returning id into v_id;
    update public.profiles set team_id = v_id where discord_user_id = p_member_id;
    return jsonb_build_object('ok', true, 'team_id', v_id);
end;
$$;

-- ===== 申請は1人1件まで（加入申請とランダム参加を合わせて数える） =====
create or replace function public.guard_single_team_request()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
    v_row jsonb := to_jsonb(new);
    v_member text := coalesce(v_row ->> 'requester_discord_id', v_row ->> 'discord_user_id');
begin
    if v_member is null then
        return new;
    end if;
    perform private.lock_team_member(v_member);
    if new.status = 'pending' then
        if private.has_pending_team_request(v_member) then
            raise exception 'すでに申請中です。別の申請をするには、先に今の申請を取り消してください' using errcode = 'P0001';
        end if;
        if exists (select 1 from public.profiles where discord_user_id = v_member and team_id is not null) then
            raise exception 'すでにチームに所属しています' using errcode = 'P0001';
        end if;
    elsif new.status = 'leave_pending' and tg_table_name = 'team_join_requests' then
        if exists (select 1 from public.team_join_requests
                    where requester_discord_id = v_member and status = 'leave_pending'
                      and team_id::text = v_row ->> 'team_id') then
            raise exception 'すでに脱退を申請中です' using errcode = 'P0001';
        end if;
    end if;
    return new;
end;
$$;

drop trigger if exists guard_single_team_request on public.team_join_requests;
create trigger guard_single_team_request before insert on public.team_join_requests
    for each row execute function public.guard_single_team_request();
drop trigger if exists guard_single_team_request on public.random_join_requests;
create trigger guard_single_team_request before insert on public.random_join_requests
    for each row execute function public.guard_single_team_request();

-- ===== 加入申請の取り消し（本人のみ。ランダム参加の取り消しは既存のRLSで行う） =====
create or replace function public.team_cancel_join_request(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    r record;
begin
    select requester_discord_id, status into r from public.team_join_requests where id = p_request_id for update;
    if not found or not private.can_act_as(r.requester_discord_id) then
        return jsonb_build_object('ok', false, 'error', '申請が見つかりません');
    end if;
    if r.status is distinct from 'pending' then
        return jsonb_build_object('ok', false, 'error', 'この申請は処理済みです');
    end if;
    update public.team_join_requests set status = 'cancelled' where id = p_request_id;
    return jsonb_build_object('ok', true);
end;
$$;

-- ===== 実行権限 =====
revoke all on function private.lock_team_member(text), private.has_pending_team_request(text),
    public.guard_single_team_request() from public, anon, authenticated;
revoke all on function public.mahjong_create_team(text, text), public.team_cancel_join_request(uuid) from public, anon;
grant execute on function public.mahjong_create_team(text, text), public.team_cancel_join_request(uuid)
    to authenticated, service_role;

commit;
