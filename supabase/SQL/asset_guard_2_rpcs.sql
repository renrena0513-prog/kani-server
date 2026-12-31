-- 資産の保護 2/3: 画面が直接テーブルを書き換えていた処理の置き換え
--
-- 金額・順位点・当選結果などをサーバー側で決める関数を追加する。
-- 追加だけなので、画面を更新する前に実行しても既存の画面は壊れない。
-- 先に asset_guard_1_functions.sql を実行しておくこと。

begin;

do $$
begin
    if to_regprocedure('private.can_act_as(text)') is null then
        raise exception '先に asset_guard_1_functions.sql を実行してください';
    end if;
end $$;

-- ===== 送金・譲渡（双方の活動ログも記録する） =====
create or replace function public.member_transfer(
    p_kind text, p_from_id text, p_to_id text, p_amount integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_result jsonb;
    v_from_name text;
    v_to_name text;
    v_item text;
begin
    v_result := private.transfer_asset(p_kind, p_from_id, p_to_id, p_amount);
    if not (v_result ->> 'ok')::boolean then
        return v_result;
    end if;

    select account_name into v_from_name from public.profiles where discord_user_id = p_from_id;
    select account_name into v_to_name from public.profiles where discord_user_id = p_to_id;

    if p_kind = 'coins' then
        insert into public.activity_logs (user_id, action_type, amount, target_user_id, details) values
            (p_from_id, 'transfer_send', -p_amount, p_to_id, jsonb_build_object('target_name', v_to_name)),
            (p_to_id, 'transfer_receive', p_amount, p_from_id, jsonb_build_object('sender_name', v_from_name));
    else
        v_item := case p_kind when 'gacha_tickets' then '祈願符' else '満願符' end || ' x' || p_amount;
        insert into public.activity_logs (user_id, action_type, target_user_id, details) values
            (p_from_id, 'badge_transfer', p_to_id, jsonb_build_object('target_name', v_to_name, 'badge_name', v_item)),
            (p_to_id, 'badge_receive', p_from_id, jsonb_build_object('sender_name', v_from_name, 'badge_name', v_item));
    end if;

    return v_result;
end;
$$;

-- ===== バッジの譲渡（双方の活動ログも記録する） =====
create or replace function public.member_transfer_badge(p_from_id text, p_to_id text, p_badge_uuid uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_badge_id uuid;
    v_badge_name text;
    v_from_name text;
    v_to_name text;
begin
    if not private.can_act_as(p_from_id) then
        return jsonb_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    if p_from_id = p_to_id then
        return jsonb_build_object('ok', false, 'error', '自分自身には送れません');
    end if;
    select account_name into v_to_name from public.profiles where discord_user_id = p_to_id;
    if not found then
        return jsonb_build_object('ok', false, 'error', '送り先が見つかりません');
    end if;

    update public.user_badges_new set user_id = p_to_id
     where uuid = p_badge_uuid and user_id = p_from_id
     returning badge_id into v_badge_id;
    if not found then
        return jsonb_build_object('ok', false, 'error', 'このバッジは所持していません。ページを再読み込みしてください');
    end if;

    select name into v_badge_name from public.badges where id = v_badge_id;
    select account_name into v_from_name from public.profiles where discord_user_id = p_from_id;
    insert into public.activity_logs (user_id, action_type, badge_id, target_user_id, details) values
        (p_from_id, 'badge_transfer', v_badge_id, p_to_id,
         jsonb_build_object('target_name', v_to_name, 'badge_name', v_badge_name, 'badge_uuid', p_badge_uuid)),
        (p_to_id, 'badge_receive', v_badge_id, p_from_id,
         jsonb_build_object('sender_name', v_from_name, 'badge_name', v_badge_name, 'badge_uuid', p_badge_uuid));
    return jsonb_build_object('ok', true);
end;
$$;

-- ===== おみくじ =====
-- 抽選・1日1回の判定・連続ボーナスの計算をサーバー側で行う。p_mode: normal（マネー） / chip（チップ）
create or replace function public.draw_omikuji(p_mode text, p_user_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_profile public.profiles%rowtype;
    v_pick record;
    v_is_chip boolean := p_mode = 'chip';
    v_action text := case when p_mode = 'chip' then 'omikuji_chip' else 'omikuji' end;
    v_today date := (now() at time zone 'Asia/Tokyo')::date;
    v_last timestamptz;
    v_random double precision := random();
    v_message text;
    v_prev integer;
    v_streak integer;
    v_bonus integer;
begin
    if not private.can_act_as(p_user_id) then
        return jsonb_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    if p_mode is null or p_mode not in ('normal', 'chip') then
        return jsonb_build_object('ok', false, 'error', 'おみくじの種類が不正です');
    end if;

    select * into v_profile from public.profiles where discord_user_id = p_user_id for update;
    if not found then
        return jsonb_build_object('ok', false, 'error', 'プロフィールが見つかりません');
    end if;
    v_last := case when v_is_chip then v_profile.last_chip_omikuji_at else v_profile.last_omikuji_at end;
    if (v_last at time zone 'Asia/Tokyo')::date >= v_today then
        return jsonb_build_object('ok', false, 'error', '本日は既に引いています');
    end if;

    select x.rank, x.reward, x.messages, x.badge_id,
           coalesce(x.ticket_reward, 0) as ticket_reward, x.mangan_ticket_reward
      into v_pick
      from (select s.*,
                   sum(s.weight) over (order by s.id) as running,
                   sum(s.weight) over () as total
              from public.omikuji_settings s
             where s.type = p_mode and s.weight > 0) x
     where x.running::double precision >= v_random * x.total::double precision
     order by x.running
     limit 1;
    if not found then
        return jsonb_build_object('ok', false, 'error', 'おみくじが設定されていません');
    end if;
    v_message := coalesce(
        v_pick.messages[1 + floor(random() * cardinality(v_pick.messages))::integer], '今日も良い一日を！');

    -- 昨日から途切れずに引いた日数（活動ログから数えるので、管理者によるリセットの影響を受けない）
    select count(*) into v_prev
      from (select d, row_number() over (order by d desc)::integer as n
              from (select distinct (created_at at time zone 'Asia/Tokyo')::date as d
                      from public.activity_logs
                     where user_id = p_user_id and action_type = v_action
                       and created_at > now() - interval '20 days') days
             where d < v_today) past
     where d = v_today - n;
    v_streak := least(v_prev + 1, 11);
    v_bonus := (v_streak - 1) * case when v_is_chip then 25 else 20 end;

    if v_is_chip then
        update public.profiles
           set tip = greatest(0, tip + v_pick.reward + v_bonus),
               last_chip_omikuji_at = now(),
               consecutive_chip_omikuji_days = v_streak
         where discord_user_id = p_user_id;
    else
        update public.profiles
           set coins = greatest(0, coalesce(coins, 0) + v_pick.reward + v_bonus),
               total_assets = coalesce(total_assets, 0) + greatest(v_pick.reward, 0) + v_bonus,
               last_omikuji_at = now(),
               consecutive_omikuji_days = v_streak
         where discord_user_id = p_user_id;
    end if;
    update public.profiles
       set gacha_tickets = greatest(0, coalesce(gacha_tickets, 0) + v_pick.ticket_reward),
           mangan_tickets = greatest(0, mangan_tickets + v_pick.mangan_ticket_reward)
     where discord_user_id = p_user_id;

    if v_pick.badge_id is not null then
        insert into public.user_badges_new (user_id, badge_id, purchased_price)
        values (p_user_id, v_pick.badge_id, 0);
    end if;

    insert into public.activity_logs (user_id, action_type, amount, details)
    values (p_user_id, v_action, nullif(v_pick.reward + v_bonus, 0), jsonb_build_object(
        'rank', v_pick.rank, 'message', v_message,
        'ticket_reward', v_pick.ticket_reward, 'mangan_ticket_reward', v_pick.mangan_ticket_reward,
        'badge_id', v_pick.badge_id, 'streak_bonus', v_bonus, 'streak_days', v_streak));

    return jsonb_build_object(
        'ok', true, 'rank', v_pick.rank, 'message', v_message, 'reward', v_pick.reward,
        'ticket_reward', v_pick.ticket_reward, 'mangan_ticket_reward', v_pick.mangan_ticket_reward,
        'badge_id', v_pick.badge_id, 'streak_bonus', v_bonus, 'streak_days', v_streak);
end;
$$;

-- ===== ポーカー記録（トーナメント） =====
-- 一般会員も記録できる。順位点・報酬・初参加ボーナスは人数と順位からサーバー側で決める。
-- p_players: [{ "discord_user_id", "account_name", "team_name", "rank" }, ...]
-- 報酬表を変えるときは js/poker-record.js の表（通知文に使う）も合わせること。
create or replace function public.record_poker_match(
    p_tournament text, p_match_mode text, p_player_count integer, p_players jsonb, p_submitted_by text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_is_admin boolean := public.is_admin();
    v_match_id uuid := gen_random_uuid();
    v_count integer;
    v_uma integer[];
    v_chips integer[];
    v_coins integer[];
    v_first text[];
    v_rows jsonb;
    p record;
begin
    if not private.can_act_as(p_submitted_by) then
        return jsonb_build_object('ok', false, 'error', 'ログインが必要です');
    end if;
    if p_tournament is null or p_tournament !~ '^第.{1,3}回ポーカー大会$'
       or p_match_mode is null or p_match_mode not in ('チーム戦', '個人戦') then
        return jsonb_build_object('ok', false, 'error', '大会の指定が不正です');
    end if;

    case p_player_count
        when 4 then
            v_uma   := array[4, 2, -2, -4];
            v_chips := array[120, 70, 30, 10];
            v_coins := array[2000, 1200, 600, 200];
        when 5 then
            v_uma   := array[5, 3, 0, -3, -5];
            v_chips := array[150, 90, 50, 20, 10];
            v_coins := array[2400, 1600, 1000, 600, 200];
        when 6 then
            v_uma   := array[6, 4, 1, -1, -4, -6];
            v_chips := array[180, 110, 70, 40, 20, 10];
            v_coins := array[2800, 2000, 1400, 1000, 600, 200];
        when 7 then
            v_uma   := array[7, 5, 2, 0, -2, -5, -7];
            v_chips := array[210, 130, 90, 60, 30, 20, 10];
            v_coins := array[3300, 2300, 1800, 1400, 1000, 600, 200];
        when 8 then
            v_uma   := array[8, 6, 3, 1, -1, -3, -6, -8];
            v_chips := array[240, 150, 110, 70, 50, 30, 20, 10];
            v_coins := array[3700, 2700, 2200, 1800, 1400, 1000, 600, 200];
        when 9 then
            v_uma   := array[9, 7, 4, 2, 0, -2, -4, -7, -9];
            v_chips := array[270, 170, 130, 90, 60, 40, 30, 20, 10];
            v_coins := array[4200, 3000, 2600, 2200, 1800, 1400, 1000, 600, 200];
        when 10 then
            v_uma   := array[10, 8, 5, 3, 1, -1, -3, -5, -8, -10];
            v_chips := array[300, 190, 150, 110, 80, 60, 40, 30, 20, 10];
            v_coins := array[4600, 3400, 3000, 2600, 2200, 1800, 1400, 1000, 600, 200];
        else
            return jsonb_build_object('ok', false, 'error', '参加人数は4〜10人で指定してください');
    end case;

    if p_players is null or jsonb_typeof(p_players) <> 'array' then
        return jsonb_build_object('ok', false, 'error', '参加者が不正です');
    end if;
    v_count := jsonb_array_length(p_players);
    if v_count < 2 or v_count > p_player_count or (v_count <> p_player_count and not v_is_admin) then
        return jsonb_build_object('ok', false, 'error', '参加者の人数が合っていません');
    end if;

    -- 参加者の行をロックしてから検証する（同時送信で初参加ボーナスが二重に付くのを防ぐ）
    perform 1 from public.profiles
      where discord_user_id in (select e ->> 'discord_user_id' from jsonb_array_elements(p_players) e)
      order by discord_user_id for update;

    if exists (
        select 1
          from jsonb_to_recordset(p_players) as x(discord_user_id text, account_name text, team_name text, rank integer)
          left join public.profiles pr on pr.discord_user_id = x.discord_user_id
         where x.rank is null or x.rank not between 1 and p_player_count
            or (x.discord_user_id is not null and pr.discord_user_id is null)
            or (x.discord_user_id is null and (coalesce(x.account_name, '') = '' or not v_is_admin))
            or (x.team_name is null and not v_is_admin)
            or (x.team_name is not null
                and not exists (select 1 from public.poker_teams t where t.team_name = x.team_name))
    ) then
        return jsonb_build_object('ok', false, 'error', '参加者・チーム・順位の指定が不正です');
    end if;
    if exists (
        select 1 from jsonb_to_recordset(p_players) as x(discord_user_id text, rank integer)
        having count(x.discord_user_id) <> count(distinct x.discord_user_id)
            or count(*) <> count(distinct x.rank)
    ) then
        return jsonb_build_object('ok', false, 'error', '参加者か順位が重複しています');
    end if;

    -- 今日（日本時間）まだ記録のない人
    select coalesce(array_agg(x.discord_user_id), '{}') into v_first
      from jsonb_to_recordset(p_players) as x(discord_user_id text)
     where x.discord_user_id is not null
       and not exists (
           select 1 from public.poker_results r
            where r.discord_user_id = x.discord_user_id
              and r.event_datetime >= date_trunc('day', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo');

    for p in
        select x.discord_user_id, x.team_name, x.rank,
               coalesce(pr.account_name, x.account_name, x.discord_user_id) as account_name
          from jsonb_to_recordset(p_players) as x(discord_user_id text, account_name text, team_name text, rank integer)
          left join public.profiles pr on pr.discord_user_id = x.discord_user_id
         order by x.rank
    loop
        insert into public.poker_results (
            match_id, event_datetime, discord_user_id, account_name, tournament_type, match_mode,
            team_name, player_count, rank, final_score, rebuy_count, submitted_by_discord_user_id)
        values (
            v_match_id, now(), p.discord_user_id, p.account_name, p_tournament, p_match_mode,
            p.team_name, p_player_count, p.rank, v_uma[p.rank], 0, p_submitted_by);

        continue when p.discord_user_id is null;

        update public.profiles
           set coins = coalesce(coins, 0) + v_coins[p.rank],
               total_assets = coalesce(total_assets, 0) + v_coins[p.rank],
               tip = tip + v_chips[p.rank]
         where discord_user_id = p.discord_user_id;
        insert into public.activity_logs (user_id, action_type, amount, match_id, details)
        values (p.discord_user_id, 'poker', v_coins[p.rank], v_match_id::text, jsonb_build_object(
            'rank', p.rank, 'score', v_uma[p.rank], 'team', p.team_name,
            'coin_reward', v_coins[p.rank], 'chip_reward', v_chips[p.rank]));

        if p.discord_user_id = any(v_first) then
            update public.profiles
               set coins = coins + 10000, total_assets = total_assets + 10000
             where discord_user_id = p.discord_user_id;
            insert into public.activity_logs (user_id, action_type, amount, match_id, details)
            values (p.discord_user_id, 'poker', 10000, v_match_id::text,
                    jsonb_build_object('note', '初参加デイリーボーナス'));
        end if;
    end loop;

    select jsonb_agg(to_jsonb(r) order by r.rank) into v_rows
      from public.poker_results r where r.match_id = v_match_id;
    return jsonb_build_object(
        'ok', true, 'match_id', v_match_id, 'results', v_rows,
        'bonus_receivers', (select coalesce(jsonb_agg(r.account_name order by r.rank), '[]'::jsonb)
                              from public.poker_results r
                             where r.match_id = v_match_id and r.discord_user_id = any(v_first)));
end;
$$;

-- ===== ポーカー記録（キャッシュゲーム） =====
-- 合計が必ず0になり、持っている以上のチップは減らせない。記録者はログに残る。
-- p_players: [{ "discord_user_id", "chip_delta" }, ...]
create or replace function public.record_poker_cash_game(p_players jsonb, p_submitted_by text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_match_id uuid := gen_random_uuid();
    v_short text;
begin
    if not private.can_act_as(p_submitted_by) then
        return jsonb_build_object('ok', false, 'error', 'ログインが必要です');
    end if;
    if p_players is null or jsonb_typeof(p_players) <> 'array' or jsonb_array_length(p_players) < 2 then
        return jsonb_build_object('ok', false, 'error', '2人以上のプレイヤーを指定してください');
    end if;

    perform 1 from public.profiles
      where discord_user_id in (select e ->> 'discord_user_id' from jsonb_array_elements(p_players) e)
      order by discord_user_id for update;

    if exists (
        select 1
          from jsonb_to_recordset(p_players) as x(discord_user_id text, chip_delta integer)
          left join public.profiles pr on pr.discord_user_id = x.discord_user_id
        having count(*) <> count(pr.discord_user_id)
            or count(*) <> count(distinct x.discord_user_id)
            or count(*) <> count(x.chip_delta)
    ) then
        return jsonb_build_object('ok', false, 'error', '参加者の指定が不正です');
    end if;
    if exists (
        select 1 from jsonb_to_recordset(p_players) as x(chip_delta integer)
        having sum(x.chip_delta) <> 0 or bool_and(x.chip_delta = 0)
    ) then
        return jsonb_build_object('ok', false, 'error', 'チップの合計がプラマイ0になっていません');
    end if;

    select string_agg(pr.account_name, '、') into v_short
      from jsonb_to_recordset(p_players) as x(discord_user_id text, chip_delta integer)
      join public.profiles pr on pr.discord_user_id = x.discord_user_id
     where x.chip_delta < 0 and pr.tip + x.chip_delta < 0;
    if v_short is not null and not public.is_admin() then
        return jsonb_build_object('ok', false, 'error', 'チップが足りません: ' || v_short);
    end if;

    update public.profiles pr
       set tip = pr.tip + x.chip_delta
      from jsonb_to_recordset(p_players) as x(discord_user_id text, chip_delta integer)
     where pr.discord_user_id = x.discord_user_id;

    insert into public.activity_logs (user_id, action_type, match_id, details)
    select x.discord_user_id, 'poker', v_match_id::text, jsonb_build_object(
               'mode', 'キャッシュゲーム', 'chip_delta', x.chip_delta, 'account_name', pr.account_name,
               'note', 'キャッシュゲーム チップ増減', 'submitted_by', p_submitted_by)
      from jsonb_to_recordset(p_players) as x(discord_user_id text, chip_delta integer)
      join public.profiles pr on pr.discord_user_id = x.discord_user_id;

    return jsonb_build_object('ok', true, 'match_id', v_match_id);
end;
$$;

-- ===== チーム（麻雀・ポーカー共通。p_game: mahjong / poker） =====

create or replace function public.poker_create_team(p_name text, p_owner_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_name text := btrim(p_name);
    v_id uuid;
begin
    if not private.can_act_as(p_owner_id) then
        return jsonb_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    if coalesce(v_name, '') = '' or length(v_name) > 50 then
        return jsonb_build_object('ok', false, 'error', 'チーム名は1〜50文字で入力してください');
    end if;
    insert into public.poker_teams (team_name, creator_discord_id)
    values (v_name, p_owner_id)
    on conflict (team_name) do nothing
    returning id into v_id;
    if v_id is null then
        return jsonb_build_object('ok', false, 'error', 'そのチーム名は既に使われています');
    end if;
    insert into public.poker_profiles (discord_user_id, team_id, team_name)
    values (p_owner_id, v_id, v_name)
    on conflict (discord_user_id) do update
        set team_id = excluded.team_id, team_name = excluded.team_name, updated_at = now();
    return jsonb_build_object('ok', true, 'team_id', v_id);
end;
$$;

-- チームバッジを、まだ持っていない人にだけ渡す
create or replace function private.grant_team_badge(p_member_id text, p_badge_id uuid)
returns void
language sql
set search_path = ''
as $$
    insert into public.user_badges_new (user_id, badge_id, purchased_price)
    select p_member_id, p_badge_id, 0
     where p_badge_id is not null
       and exists (select 1 from public.profiles where discord_user_id = p_member_id)
       and not exists (select 1 from public.user_badges_new
                        where user_id = p_member_id and badge_id = p_badge_id);
$$;

-- 加入申請の承認（リーダーか管理者）
create or replace function public.team_approve_join(p_game text, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    r record;
begin
    if p_game = 'mahjong' then
        select q.status, q.requester_discord_id as member_id, t.id as team_id, t.team_name,
               t.creator_discord_id as leader_id, t.logo_badge_id
          into r
          from public.team_join_requests q join public.teams t on t.id = q.team_id
         where q.id = p_request_id for update of q;
    elsif p_game = 'poker' then
        select q.status, q.discord_user_id as member_id, t.id as team_id, t.team_name,
               t.creator_discord_id as leader_id, t.logo_badge_id
          into r
          from public.poker_team_join_requests q join public.poker_teams t on t.id = q.team_id
         where q.id = p_request_id for update of q;
    else
        return jsonb_build_object('ok', false, 'error', '大会の種類が不正です');
    end if;
    if not found then
        return jsonb_build_object('ok', false, 'error', '申請が見つかりません');
    end if;
    if not private.can_act_as(r.leader_id) then
        return jsonb_build_object('ok', false, 'error', 'チームのリーダーのみ実行できます');
    end if;
    if r.status is distinct from 'pending' then
        return jsonb_build_object('ok', false, 'error', 'この申請は処理済みです');
    end if;

    if p_game = 'mahjong' then
        update public.team_join_requests set status = 'approved' where id = p_request_id;
        update public.profiles set team_id = r.team_id where discord_user_id = r.member_id;
    else
        update public.poker_team_join_requests set status = 'approved' where id = p_request_id;
        insert into public.poker_profiles (discord_user_id, team_id, team_name)
        values (r.member_id, r.team_id, r.team_name)
        on conflict (discord_user_id) do update
            set team_id = excluded.team_id, team_name = excluded.team_name, updated_at = now();
    end if;
    perform private.grant_team_badge(r.member_id, r.logo_badge_id);
    return jsonb_build_object('ok', true);
end;
$$;

-- 脱退申請の承認（リーダーか管理者）。チームバッジは回収する
create or replace function public.team_approve_leave(p_game text, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    r record;
begin
    if p_game = 'mahjong' then
        select q.status, q.requester_discord_id as member_id, t.id as team_id,
               t.creator_discord_id as leader_id, t.logo_badge_id
          into r
          from public.team_join_requests q join public.teams t on t.id = q.team_id
         where q.id = p_request_id for update of q;
    elsif p_game = 'poker' then
        select q.status, q.discord_user_id as member_id, t.id as team_id,
               t.creator_discord_id as leader_id, t.logo_badge_id
          into r
          from public.poker_team_join_requests q join public.poker_teams t on t.id = q.team_id
         where q.id = p_request_id for update of q;
    else
        return jsonb_build_object('ok', false, 'error', '大会の種類が不正です');
    end if;
    if not found then
        return jsonb_build_object('ok', false, 'error', '申請が見つかりません');
    end if;
    if not private.can_act_as(r.leader_id) then
        return jsonb_build_object('ok', false, 'error', 'チームのリーダーのみ実行できます');
    end if;
    if r.status is distinct from 'leave_pending' then
        return jsonb_build_object('ok', false, 'error', 'この申請は処理済みです');
    end if;

    if r.logo_badge_id is not null then
        delete from public.user_badges_new where user_id = r.member_id and badge_id = r.logo_badge_id;
        update public.profiles set equipped_badge_id = null
         where discord_user_id = r.member_id and equipped_badge_id = r.logo_badge_id;
        update public.profiles set equipped_badge_id_right = null
         where discord_user_id = r.member_id and equipped_badge_id_right = r.logo_badge_id;
    end if;
    -- 申請後に別のチームへ移っていた場合は、今の所属を変えない
    if p_game = 'mahjong' then
        update public.team_join_requests set status = 'left' where id = p_request_id;
        update public.profiles set team_id = null
         where discord_user_id = r.member_id and team_id = r.team_id;
    else
        update public.poker_team_join_requests set status = 'left' where id = p_request_id;
        update public.poker_profiles set team_id = null, team_name = null, updated_at = now()
         where discord_user_id = r.member_id and team_id = r.team_id;
    end if;
    return jsonb_build_object('ok', true);
end;
$$;

-- チームアイコン（兼チームバッジ）の登録・変更と、メンバー全員への配布（リーダーか管理者）
-- p_label: 大会名 / p_sort_base: バッジの並び順の開始番号（1000番刻み）
create or replace function public.team_save_badge(
    p_game text, p_team_id uuid, p_name text, p_description text, p_image_url text,
    p_label text, p_sort_base integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    t record;
    v_name text := btrim(p_name);
    v_badge_id uuid;
    v_requirements text;
begin
    if p_game = 'mahjong' then
        select team_name, creator_discord_id, logo_badge_id into t from public.teams where id = p_team_id for update;
    elsif p_game = 'poker' then
        select team_name, creator_discord_id, logo_badge_id into t from public.poker_teams where id = p_team_id for update;
    else
        return jsonb_build_object('ok', false, 'error', '大会の種類が不正です');
    end if;
    if not found then
        return jsonb_build_object('ok', false, 'error', 'チームが見つかりません');
    end if;
    if not private.can_act_as(t.creator_discord_id) then
        return jsonb_build_object('ok', false, 'error', 'チームのリーダーのみ実行できます');
    end if;
    if coalesce(v_name, '') = '' or length(v_name) > 100 or length(coalesce(p_description, '')) > 1000 then
        return jsonb_build_object('ok', false, 'error', 'バッジ名か説明の長さが不正です');
    end if;
    if p_image_url is null
       or p_image_url !~ '^https://[a-z0-9]+\.supabase\.co/storage/v1/object/public/badges/[A-Za-z0-9._-]+$' then
        return jsonb_build_object('ok', false, 'error', '画像の指定が不正です');
    end if;
    if p_label is null or p_label !~ '^第.{1,3}回(麻雀|ポーカー)大会$'
       or p_sort_base is null or p_sort_base % 1000 <> 0 or p_sort_base not between 1000 and 99000 then
        return jsonb_build_object('ok', false, 'error', '大会の指定が不正です');
    end if;
    v_requirements := p_label || 'にチーム「' || t.team_name || '」の一員として参加する。';

    -- 既存のバッジを書き換えるのは、チームバッジとして作られたものだけ
    update public.badges
       set name = '【' || v_name || '】', description = nullif(btrim(p_description), ''), image_url = p_image_url,
           label = p_label, requirements = v_requirements
     where id = t.logo_badge_id and sales_type = '限定品' and fixed_rarity_name = 'Unknown'
    returning id into v_badge_id;

    if v_badge_id is null then
        insert into public.badges (
            name, description, image_url, price, is_shop_listed, fixed_rarity_name, sales_type,
            label, requirements, remaining_count, is_gacha_eligible, sort_order)
        values (
            '【' || v_name || '】', nullif(btrim(p_description), ''), p_image_url, 0, false, 'Unknown', '限定品',
            p_label, v_requirements, null, null,
            (select coalesce(max(sort_order) + 1, p_sort_base) from public.badges
              where sort_order >= p_sort_base and sort_order < p_sort_base + 1000))
        returning id into v_badge_id;
    end if;

    if p_game = 'mahjong' then
        update public.teams set logo_badge_id = v_badge_id where id = p_team_id;
        perform private.grant_team_badge(discord_user_id, v_badge_id)
           from public.profiles where team_id = p_team_id;
    else
        update public.poker_teams set logo_badge_id = v_badge_id, icon_url = p_image_url where id = p_team_id;
        perform private.grant_team_badge(discord_user_id, v_badge_id)
           from public.poker_profiles where team_id = p_team_id;
    end if;
    return jsonb_build_object('ok', true, 'badge_id', v_badge_id);
end;
$$;

-- ===== 実行権限（ログイン済みのみ） =====
do $$
declare
    f text;
begin
    foreach f in array array[
        'member_transfer(text,text,text,integer)',
        'member_transfer_badge(text,text,uuid)',
        'draw_omikuji(text,text)',
        'record_poker_match(text,text,integer,jsonb,text)',
        'record_poker_cash_game(jsonb,text)',
        'poker_create_team(text,text)',
        'team_approve_join(text,uuid)',
        'team_approve_leave(text,uuid)',
        'team_save_badge(text,uuid,text,text,text,text,integer)'
    ] loop
        execute 'revoke all on function public.' || f || ' from public, anon';
        execute 'grant execute on function public.' || f || ' to authenticated, service_role';
    end loop;
end $$;

commit;
