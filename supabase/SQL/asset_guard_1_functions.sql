-- 資産の保護 1/3: 送金・ガチャ・購入・売却などの関数に本人確認を付ける
--
-- 実行順: auth_security.sql → このファイル → asset_guard_2_rpcs.sql → 画面の公開 → asset_guard_3_rls.sql
-- このファイルは、画面を更新する前に実行しても既存の画面は壊れない。
-- asset_guard_3_rls.sql の適用後にこのファイルを再実行すると一部の制限が緩むので、その場合は 3 も再実行すること。

begin;

do $$
begin
    if to_regclass('public.admins') is null
       or not exists (select 1 from pg_trigger where tgname = 'enforce_member_id' and not tgisinternal) then
        raise exception '先に auth_security.sql を実行してください';
    end if;
end $$;

-- ===== 共通部品 =====
-- private はAPIに公開されないスキーマ。ここの関数はサイトから直接呼べない。
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ログイン中の会員ID。本人が書き換えられる user_metadata は使わない
-- （判定の順序は auth_security.sql の enforce_member_id と同じ）
create or replace function public.current_member_id()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce(
        (select u.raw_app_meta_data ->> 'guest_id' from auth.users u where u.id = auth.uid()),
        (select i.provider_id from auth.identities i
          where i.user_id = auth.uid() and i.provider = 'discord'
          order by i.created_at limit 1)
    );
$$;
revoke all on function public.current_member_id() from public, anon;
grant execute on function public.current_member_id() to authenticated, service_role;

-- 本人、または管理者（なりすまし機能を含む）か
create or replace function private.can_act_as(p_member_id text)
returns boolean
language sql
stable
set search_path = ''
as $$
    select coalesce(p_member_id = public.current_member_id(), false) or public.is_admin();
$$;

-- ===== 送金・譲渡 =====
-- 元の関数は送り主を確認せず、マイナスの金額で相手から吸い上げることもできた。
create or replace function private.transfer_asset(
    p_kind text, p_from_id text, p_to_id text, p_amount integer, p_rarity text default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
    v_from public.profiles%rowtype;
    v_left integer;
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

    elsif p_kind = 'exchange_tickets' then
        v_left := coalesce((v_from.exchange_tickets ->> p_rarity)::integer, 0) - p_amount;
        if p_rarity is null or v_left < 0 then
            return jsonb_build_object('ok', false, 'error', '引換券が不足しています');
        end if;
        update public.profiles
           set exchange_tickets = case when v_left = 0 then exchange_tickets - p_rarity
                                       else exchange_tickets || jsonb_build_object(p_rarity, v_left) end
         where discord_user_id = p_from_id;
        update public.profiles
           set exchange_tickets = coalesce(exchange_tickets, '{}'::jsonb) || jsonb_build_object(
                   p_rarity, coalesce((exchange_tickets ->> p_rarity)::integer, 0) + p_amount)
         where discord_user_id = p_to_id;
    else
        return jsonb_build_object('ok', false, 'error', '種類が不正です');
    end if;

    return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.transfer_coins(p_amount integer, p_from_id text, p_to_id text)
returns jsonb language sql security definer set search_path = ''
as $$ select private.transfer_asset('coins', p_from_id, p_to_id, p_amount); $$;

create or replace function public.transfer_exchange_tickets(p_from_id text, p_to_id text, p_rarity text, p_amount integer)
returns jsonb language sql security definer set search_path = ''
as $$ select private.transfer_asset('exchange_tickets', p_from_id, p_to_id, p_amount, p_rarity); $$;

create or replace function public.transfer_gacha_tickets(p_from_id text, p_to_id text, p_amount integer)
returns jsonb language sql security definer set search_path = ''
as $$ select private.transfer_asset('gacha_tickets', p_from_id, p_to_id, p_amount); $$;

create or replace function public.transfer_mangan_tickets(p_from_id text, p_to_id text, p_amount integer)
returns json language sql security definer set search_path = ''
as $$ select private.transfer_asset('mangan_tickets', p_from_id, p_to_id, p_amount)::json; $$;

-- ===== ガチャ・購入・売却・決勝卓予想・ログ取消 =====
-- 処理本体は変更せず private に移し、同じ名前・同じ引数の「本人確認つきの入口」を public に置く。
-- 注意: 今後これらの処理を直すときは private 側を create or replace すること。
--       public 側を上書きすると本人確認が消える。
do $$
declare
    f text;
begin
    foreach f in array array[
        'draw_gacha_v2(text,text,text,integer)',
        'purchase_badge_v2(text,text)',
        'purchase_badge_with_ticket(text,uuid,text)',
        'sell_badge_v2(text,uuid)',
        'poker_bet_place(text,uuid,text,jsonb,integer)',
        'poker_bet_cancel_own(text,uuid)',
        'revert_activity_log(uuid)'
    ] loop
        if to_regprocedure('private.' || f) is null then
            execute 'alter function public.' || f || ' set schema private';
            execute 'revoke all on function private.' || f || ' from public, anon, authenticated';
        end if;
    end loop;
end $$;

create or replace function public.draw_gacha_v2(p_user_id text, p_gacha_type text, p_payment_type text, p_count integer)
returns json language plpgsql security definer set search_path = public, pg_temp
as $$
begin
    if not private.can_act_as(p_user_id) then
        return json_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    -- 連打・同時実行で残高以上に使えないよう、本人の行をロックする（以下同じ）
    perform 1 from public.profiles where discord_user_id = p_user_id for update;
    return private.draw_gacha_v2(p_user_id, p_gacha_type, p_payment_type, p_count);
end;
$$;

create or replace function public.purchase_badge_v2(p_user_id text, p_badge_id text)
returns json language plpgsql security definer set search_path = public, pg_temp
as $$
begin
    if not private.can_act_as(p_user_id) then
        return json_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    perform 1 from public.profiles where discord_user_id = p_user_id for update;
    return private.purchase_badge_v2(p_user_id, p_badge_id);
end;
$$;

create or replace function public.purchase_badge_with_ticket(p_user_id text, p_badge_id uuid, p_ticket_rarity text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
    if not private.can_act_as(p_user_id) then
        return jsonb_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    perform 1 from public.profiles where discord_user_id = p_user_id for update;
    return private.purchase_badge_with_ticket(p_user_id, p_badge_id, p_ticket_rarity);
end;
$$;

create or replace function public.sell_badge_v2(p_user_id text, p_badge_uuid uuid)
returns json language plpgsql security definer set search_path = public, pg_temp
as $$
begin
    if not private.can_act_as(p_user_id) then
        return json_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    perform 1 from public.profiles where discord_user_id = p_user_id for update;
    return private.sell_badge_v2(p_user_id, p_badge_uuid);
end;
$$;

-- 予想の2つは本体が 予想→残高 の順にロックするので、ここではロックしない（結果確定とのデッドロック防止）
create or replace function public.poker_bet_place(
    p_discord_user_id text, p_event_id uuid, p_bet_type text, p_selection jsonb, p_amount integer
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
    if not private.can_act_as(p_discord_user_id) then
        return jsonb_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    return private.poker_bet_place(p_discord_user_id, p_event_id, p_bet_type, p_selection, p_amount);
end;
$$;

create or replace function public.poker_bet_cancel_own(p_discord_user_id text, p_bet_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
    if not private.can_act_as(p_discord_user_id) then
        return jsonb_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    return private.poker_bet_cancel_own(p_discord_user_id, p_bet_id);
end;
$$;

create or replace function public.revert_activity_log(p_log_id uuid)
returns json language plpgsql security definer set search_path = public, pg_temp
as $$
begin
    if not public.is_admin() then
        return json_build_object('ok', false, 'error', '管理者のみ実行できます');
    end if;
    return private.revert_activity_log(p_log_id);
end;
$$;

-- ===== 残高の直接増減 =====
-- マネーの増減は麻雀記録と管理画面だけが使う。麻雀記録の保存は現在も管理者だけができる。
create or replace function public.adjust_user_coins(p_discord_user_id text, p_coin_delta integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception '管理者のみ実行できます' using errcode = '42501';
    end if;
    update public.profiles
       set coins = coalesce(coins, 0) + p_coin_delta
     where discord_user_id = p_discord_user_id;
end;
$$;

-- ポーカー記録の旧画面が一般会員の権限で呼ぶため、画面の公開までは上限を付けて残す。
-- asset_guard_3_rls.sql で管理者専用になる。
create or replace function public.award_poker_rewards(
    p_discord_user_id text, p_coins integer default 0, p_tickets integer default 0, p_chips integer default 0
)
returns void language plpgsql security definer set search_path = ''
as $$
begin
    if not public.is_admin() and not coalesce(
        public.current_member_id() is not null
        and p_coins between 0 and 10000 and p_tickets = 0 and p_chips between 0 and 300, false) then
        raise exception '報酬の値が不正です' using errcode = '42501';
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

-- ===== 未ログインからの実行を禁止 =====
-- 「anon から外す」だけでは PUBLIC 経由で実行できてしまうため、両方から外して必要な相手にだけ付け直す。
-- is_admin() はRLSの判定にも使うので対象外。
do $$
declare
    f regprocedure;
begin
    for f in
        select p.oid::regprocedure
          from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and p.prosecdef
           and p.prokind = 'f'
           and p.prorettype <> 'trigger'::regtype
           and p.proname <> 'is_admin'
    loop
        execute format('revoke all on function %s from public, anon', f);
        execute format('grant execute on function %s to authenticated, service_role', f);
    end loop;
end $$;

commit;
