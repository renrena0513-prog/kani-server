-- 引換券（profiles.exchange_tickets）の廃止
--
-- 引換券を使う関数を作り直し・削除してから、列を削除する。列の削除は元に戻せない。
-- 引換券を読まない画面を公開した後に実行すること（先に実行すると、公開中の画面が壊れる）。
-- 過去の活動ログは残す。バッジの交換所（badge_exchanges）は別の機能なので対象外。

begin;

-- 引換券を持っている人がいたら中止する
do $$
begin
    if exists (select 1 from public.profiles p, jsonb_each_text(coalesce(p.exchange_tickets, '{}'::jsonb)) e
                where e.value <> '0') then
        raise exception '引換券を持っている会員がいるため中止しました';
    end if;
end $$;

drop function if exists public.purchase_badge_with_ticket(text, uuid, text);
drop function if exists private.purchase_badge_with_ticket(text, uuid, text);
drop function if exists public.transfer_exchange_tickets(text, text, text, integer);

-- 引換券のレアリティ引数をなくすため、作り直す
drop function if exists public.member_transfer(text, text, text, integer, text);
drop function if exists private.transfer_asset(text, text, text, integer, text);

create or replace function private.transfer_asset(
    p_kind text, p_from_id text, p_to_id text, p_amount integer
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
    v_from public.profiles%rowtype;
begin
    if not private.can_act_as(p_from_id) then
        return jsonb_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    if p_amount is null or p_amount <= 0 then
        return jsonb_build_object('ok', false, 'error', '1以上の数を指定してください');
    end if;
    if p_from_id = p_to_id then
        return jsonb_build_object('ok', false, 'error', '自分自身には送れません');
    end if;

    -- 同時実行で残高以上に送れないよう、両者の行をロックしてから残高を見る
    perform 1 from public.profiles
      where discord_user_id in (p_from_id, p_to_id)
      order by discord_user_id for update;
    if not exists (select 1 from public.profiles where discord_user_id = p_to_id) then
        return jsonb_build_object('ok', false, 'error', '送り先が見つかりません');
    end if;
    select * into v_from from public.profiles where discord_user_id = p_from_id;

    if p_kind = 'coins' then
        if coalesce(v_from.coins, 0) < p_amount then
            return jsonb_build_object('ok', false, 'error', 'マネーが不足しています');
        end if;
        update public.profiles set coins = coins - p_amount where discord_user_id = p_from_id;
        update public.profiles
           set coins = coalesce(coins, 0) + p_amount, total_assets = coalesce(total_assets, 0) + p_amount
         where discord_user_id = p_to_id;

    elsif p_kind = 'gacha_tickets' then
        if coalesce(v_from.gacha_tickets, 0) < p_amount then
            return jsonb_build_object('ok', false, 'error', '祈願符が不足しています');
        end if;
        update public.profiles set gacha_tickets = gacha_tickets - p_amount where discord_user_id = p_from_id;
        update public.profiles set gacha_tickets = coalesce(gacha_tickets, 0) + p_amount where discord_user_id = p_to_id;

    elsif p_kind = 'mangan_tickets' then
        if v_from.mangan_tickets < p_amount then
            return jsonb_build_object('ok', false, 'error', '満願符が不足しています');
        end if;
        update public.profiles set mangan_tickets = mangan_tickets - p_amount where discord_user_id = p_from_id;
        update public.profiles set mangan_tickets = mangan_tickets + p_amount where discord_user_id = p_to_id;

    else
        return jsonb_build_object('ok', false, 'error', '種類が不正です');
    end if;

    return jsonb_build_object('ok', true);
end;
$$;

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
revoke all on function private.transfer_asset(text, text, text, integer) from public, anon, authenticated;
revoke all on function public.member_transfer(text, text, text, integer) from public, anon;
grant execute on function public.member_transfer(text, text, text, integer) to authenticated, service_role;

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

-- ログの取り消し（管理者によるチップ調整の取り消しにも対応）
CREATE OR REPLACE FUNCTION private.revert_activity_log(p_log_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_log record;
    v_coin_delta bigint := 0;
    v_asset_delta bigint := 0;
    v_tip_delta bigint := 0;
    v_ticket_delta int := 0;
    v_mangan_delta int := 0;
    v_badge_uuid uuid := NULL;
    v_payment_type text;
    v_count int := 1;
    v_coin_refund bigint := 0;
BEGIN
    SELECT * INTO v_log FROM activity_logs WHERE id = p_log_id;
    IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', '対象のログが見つかりません'); END IF;

    -- 【コイン・総資産の差し戻し】（チップおみくじはamountがチップ額なのでcoins側は触らない）
    IF v_log.action_type = 'omikuji_chip' THEN
        v_tip_delta := -COALESCE(v_log.amount, 0);
    ELSE
        v_coin_delta := -COALESCE(v_log.amount, 0);
        IF v_log.amount > 0 THEN v_asset_delta := -v_log.amount; END IF;
    END IF;

    -- 【管理者によるチップ調整の差し戻し】
    IF v_log.details ? 'tip_difference' THEN
        v_tip_delta := v_tip_delta - (v_log.details->>'tip_difference')::int;
    END IF;

    -- 【祈願符の差し戻し（おみくじ報酬）】
    IF v_log.details->>'ticket_reward' IS NOT NULL THEN
        v_ticket_delta := v_ticket_delta - (v_log.details->>'ticket_reward')::int;
    END IF;

    -- 【ガチャ取消処理】
    IF v_log.action_type = 'gacha_draw' THEN
        -- 支払い方法を確認
        v_payment_type := COALESCE(v_log.details->>'payment_type', 'gacha_ticket');
        v_count := COALESCE((v_log.details->>'count')::int, 1);
        
        IF v_payment_type = 'coin' THEN
            v_coin_refund := COALESCE((v_log.details->>'coin_cost')::bigint, 0);
            IF v_coin_refund <= 0 THEN
                v_coin_refund := ABS(COALESCE(v_log.amount, 0));
            END IF;
            v_coin_delta := v_coin_refund;
        ELSE
            IF v_payment_type = 'mangan_ticket' THEN
                v_mangan_delta := v_mangan_delta + v_count;
            ELSE
                v_ticket_delta := v_ticket_delta + v_count;
            END IF;
        END IF;
        
        -- バッジが当たっていた場合は剥奪（ログにuuid配列があれば優先）
        IF v_log.details ? 'result_uuids' THEN
            DELETE FROM user_badges_new
            WHERE user_id = v_log.user_id
              AND uuid IN (
                SELECT (jsonb_array_elements_text(v_log.details->'result_uuids'))::uuid
              );
        ELSIF v_log.badge_id IS NOT NULL THEN
            SELECT uuid INTO v_badge_uuid FROM user_badges_new
            WHERE user_id = v_log.user_id AND badge_id = v_log.badge_id
            LIMIT 1;

            IF v_badge_uuid IS NOT NULL THEN
                DELETE FROM user_badges_new WHERE uuid = v_badge_uuid;
            END IF;
        END IF;
    END IF;

    -- 【バッジ購入の取消処理】
    IF v_log.action_type = 'badge_purchase' THEN
        IF v_log.badge_id IS NOT NULL THEN
            SELECT uuid INTO v_badge_uuid FROM user_badges_new 
            WHERE user_id = v_log.user_id AND badge_id = v_log.badge_id 
            LIMIT 1;
            
            IF v_badge_uuid IS NOT NULL THEN
                DELETE FROM user_badges_new WHERE uuid = v_badge_uuid;
            END IF;
        END IF;
    END IF;

    -- 【プロフィール更新】
    UPDATE profiles SET
        coins = coins + v_coin_delta,
        total_assets = total_assets + v_asset_delta,
        tip = GREATEST(0, tip + v_tip_delta),
        gacha_tickets = gacha_tickets + v_ticket_delta,
        mangan_tickets = mangan_tickets + v_mangan_delta
    WHERE discord_user_id = v_log.user_id;

    DELETE FROM activity_logs WHERE id = p_log_id;
    RETURN json_build_object('ok', true);
EXCEPTION WHEN OTHERS THEN RETURN json_build_object('ok', false, 'error', SQLERRM);
END;
$function$;

alter table public.profiles drop column exchange_tickets;

commit;

notify pgrst, 'reload schema';
