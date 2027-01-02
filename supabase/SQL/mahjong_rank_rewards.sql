-- 麻雀の順位報酬を配布する
--
-- マネーを増やす adjust_user_coins は管理者しか実行できないため、一般メンバーが記録した対局には
-- 順位報酬が配られていなかった。配布をデータベース側の処理に移し、記録した本人なら誰でも実行できるようにする。
-- 金額は js/mahjong-rules.js の RANK_REWARD_TABLE と同じにすること

create or replace function public.mahjong_rank_reward(p_mode text, p_game_type text, p_rank integer)
returns integer
language sql
immutable
set search_path to ''
as $$
    select coalesce(case
        when p_mode = '四麻' and p_game_type = '半荘戦' then (array[1000, 700, 500, 200])[p_rank]
        when p_mode = '四麻' and p_game_type = '東風戦' then (array[500, 350, 250, 100])[p_rank]
        when p_mode = '三麻' and p_game_type = '半荘戦' then (array[500, 300, 100])[p_rank]
        when p_mode = '三麻' and p_game_type = '東風戦' then (array[250, 150, 50])[p_rank]
    end, 0);
$$;

-- 配布の本体。1対局につき1回だけ配り、配った額を { discord_user_id: 金額 } で返す（配布済みならその額を返す）
create or replace function public.mahjong_pay_rank_rewards_core(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('mahjong_rank_reward:' || p_match_id::text, 0));

    if not exists (select 1 from public.activity_logs
                    where match_id = p_match_id::text and action_type = 'mahjong' and details ->> 'type' = '順位報酬') then
        with paid as (
            update public.profiles p
               set coins = coalesce(p.coins, 0) + public.mahjong_rank_reward(m.mahjong_mode, m.game_type::text, m.rank)
              from public.match_results m
             where m.match_id = p_match_id
               and m.discord_user_id = p.discord_user_id
               and public.mahjong_rank_reward(m.mahjong_mode, m.game_type::text, m.rank) > 0
            returning p.discord_user_id, m.rank, m.mahjong_mode, m.game_type
        )
        insert into public.activity_logs (user_id, action_type, amount, match_id, details)
        select discord_user_id, 'mahjong', public.mahjong_rank_reward(mahjong_mode, game_type::text, rank), p_match_id::text,
               jsonb_build_object('type', '順位報酬', 'rank', rank, 'mahjong_mode', mahjong_mode, 'game_type', game_type)
          from paid;
    end if;

    return coalesce((
        select jsonb_object_agg(user_id, total)
          from (select user_id, sum(amount) as total from public.activity_logs
                 where match_id = p_match_id::text and action_type = 'mahjong' and details ->> 'type' = '順位報酬'
                 group by user_id) t), '{}'::jsonb);
end;
$$;

-- 記録ページから呼ぶ。本人が記録した直後の、正しくそろった対局だけに配る
create or replace function public.mahjong_pay_rank_rewards(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
    v_rows integer;
    v_players integer;
    v_ok boolean;
begin
    if not public.is_admin() then
        select count(*),
               max(case when mahjong_mode = '三麻' then 3 else 4 end),
               -- 記録したのが本人で、今回の対局（端末の時計のずれを見込んで前後1日）であること
               bool_and(submitted_by_discord_user_id is not distinct from public.current_member_id()
                        and event_datetime between now() - interval '1 day' and now() + interval '1 day')
               -- 合計点がそろっていて、順位が1位から順に点数の高い順であること
               and sum(raw_points) = max(case when mahjong_mode = '三麻' then 105000 else 100000 end)
               and array_agg(rank order by rank) = array_agg(seq order by seq)
               and array_agg(raw_points order by rank) = array_agg(raw_points order by raw_points desc)
          into v_rows, v_players, v_ok
          from (select *, row_number() over ()::integer as seq from public.match_results where match_id = p_match_id) m;
        if v_rows is distinct from v_players or v_ok is not true or public.current_member_id() is null then
            raise exception 'この対局の順位報酬は配布できません' using errcode = '42501';
        end if;
    end if;
    return public.mahjong_pay_rank_rewards_core(p_match_id);
end;
$$;

revoke all on function public.mahjong_pay_rank_rewards_core(uuid) from public, anon, authenticated;
revoke all on function public.mahjong_pay_rank_rewards(uuid) from public, anon;
grant execute on function public.mahjong_pay_rank_rewards(uuid) to authenticated;
