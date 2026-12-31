-- ギフトコードの報酬を「マネー・チップ・バッジ」に変更する（祈願符・満願符は廃止）
--
-- 実行順: gift_codes.sql → asset_guard_1_functions.sql → このファイル → 画面の公開
-- 何度実行しても同じ結果になる。
-- kiganfu / manganfu の列は、過去の受け取り履歴を表示するために残す（今後は配布しない）。

begin;

alter table public.gift_codes            add column if not exists chip integer not null default 0;
alter table public.gift_code_redemptions add column if not exists chip integer not null default 0;

-- ===== コードを削除しても受け取り履歴を残す =====
-- コード名を履歴側にも保存し、コードの削除時は履歴を消さずに紐付けだけ外す
alter table public.gift_code_redemptions add column if not exists code_raw text;
update public.gift_code_redemptions r set code_raw = g.code_raw
  from public.gift_codes g where g.id = r.gift_code_id and r.code_raw is null;

alter table public.gift_code_redemptions alter column gift_code_id drop not null;
alter table public.gift_code_redemptions drop constraint if exists gift_code_redemptions_gift_code_id_fkey;
alter table public.gift_code_redemptions add constraint gift_code_redemptions_gift_code_id_fkey
    foreign key (gift_code_id) references public.gift_codes(id) on delete set null;

-- ===== 受け取り =====
create or replace function public.redeem_gift_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_user_id text := public.current_member_id();
    v_code public.gift_codes%rowtype;
    v_account_name text;
    v_badge_name text;
    v_badge_image text;
begin
    if coalesce(v_user_id, '') = '' then
        return jsonb_build_object('ok', false, 'error', 'not_authenticated');
    end if;

    select account_name into v_account_name from public.profiles where discord_user_id = v_user_id;
    if not found then
        return jsonb_build_object('ok', false, 'error', 'no_profile');
    end if;

    -- 同時に受け取られても残回数を超えないよう、コードの行をロックする
    select * into v_code
      from public.gift_codes
     where code_norm = public.normalize_gift_code(p_code) and is_active
       for update;
    if not found then
        return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;

    if exists (select 1 from public.gift_code_allowed_users where gift_code_id = v_code.id)
       and not exists (select 1 from public.gift_code_allowed_users
                        where gift_code_id = v_code.id and discord_user_id = v_user_id) then
        return jsonb_build_object('ok', false, 'error', 'not_eligible');
    end if;

    -- NULLなら無制限、0なら使用不可
    if v_code.remaining_uses <= 0 then
        return jsonb_build_object('ok', false, 'error', 'exhausted');
    end if;

    begin
        insert into public.gift_code_redemptions
            (gift_code_id, code_raw, discord_user_id, account_name, coin, chip, badge_id)
        values
            (v_code.id, v_code.code_raw, v_user_id, v_account_name, v_code.coin, v_code.chip, v_code.badge_id);
    exception when unique_violation then
        return jsonb_build_object('ok', false, 'error', 'already_redeemed');
    end;

    update public.gift_codes set remaining_uses = remaining_uses - 1
     where id = v_code.id and remaining_uses is not null;

    update public.profiles
       set coins = coalesce(coins, 0) + v_code.coin,
           total_assets = coalesce(total_assets, 0) + v_code.coin,
           tip = tip + v_code.chip
     where discord_user_id = v_user_id;

    if v_code.badge_id is not null then
        insert into public.user_badges_new (user_id, badge_id, purchased_price)
        values (v_user_id, v_code.badge_id, 0);

        select name, image_url into v_badge_name, v_badge_image
          from public.badges where id = v_code.badge_id;
    end if;

    return jsonb_build_object(
        'ok', true,
        'coin', v_code.coin,
        'chip', v_code.chip,
        'badge_id', v_code.badge_id,
        'badge_name', v_badge_name,
        'badge_image', v_badge_image
    );
end;
$$;

-- ===== 管理者: 作成・更新 =====
-- 祈願符・満願符を受け取る旧版は削除する
drop function if exists public.admin_create_gift_code(text, integer, integer, integer, boolean, integer, text[], uuid);
drop function if exists public.admin_update_gift_code(uuid, integer, integer, integer, boolean, integer, text[], uuid);

create or replace function public.admin_create_gift_code(
    p_code_raw text,
    p_coin integer,
    p_chip integer,
    p_is_active boolean,
    p_remaining_uses integer default null,
    p_allowed_user_ids text[] default null,
    p_badge_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_norm text := public.normalize_gift_code(p_code_raw);
    v_id uuid;
begin
    if not public.is_admin() then
        return jsonb_build_object('ok', false, 'error', 'not_admin');
    end if;
    if coalesce(p_coin, 0) < 0 or coalesce(p_chip, 0) < 0 then
        return jsonb_build_object('ok', false, 'error', 'invalid_amount');
    end if;
    if coalesce(p_coin, 0) = 0 and coalesce(p_chip, 0) = 0 and p_badge_id is null then
        return jsonb_build_object('ok', false, 'error', 'no_reward');
    end if;

    begin
        insert into public.gift_codes (code_raw, code_norm, coin, chip, badge_id, is_active, remaining_uses)
        values (p_code_raw, v_norm, coalesce(p_coin, 0), coalesce(p_chip, 0), p_badge_id,
                coalesce(p_is_active, true), p_remaining_uses)
        returning id into v_id;
    exception when unique_violation then
        return jsonb_build_object('ok', false, 'error', 'duplicate');
    end;

    insert into public.gift_code_allowed_users (gift_code_id, discord_user_id)
    select distinct v_id, u from unnest(p_allowed_user_ids) u;

    return jsonb_build_object('ok', true, 'id', v_id, 'code_norm', v_norm);
end;
$$;

create or replace function public.admin_update_gift_code(
    p_id uuid,
    p_coin integer,
    p_chip integer,
    p_is_active boolean,
    p_remaining_uses integer default null,
    p_allowed_user_ids text[] default null,
    p_badge_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.is_admin() then
        return jsonb_build_object('ok', false, 'error', 'not_admin');
    end if;
    if coalesce(p_coin, 0) < 0 or coalesce(p_chip, 0) < 0 then
        return jsonb_build_object('ok', false, 'error', 'invalid_amount');
    end if;

    update public.gift_codes
       set coin = coalesce(p_coin, 0),
           chip = coalesce(p_chip, 0),
           badge_id = p_badge_id,
           is_active = coalesce(p_is_active, true),
           remaining_uses = p_remaining_uses
     where id = p_id;
    if not found then
        return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;

    -- 許可ユーザーの更新（全削除→再登録）
    delete from public.gift_code_allowed_users where gift_code_id = p_id;
    insert into public.gift_code_allowed_users (gift_code_id, discord_user_id)
    select distinct p_id, u from unnest(p_allowed_user_ids) u;

    return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.redeem_gift_code(text) from public, anon;
revoke all on function public.admin_create_gift_code(text, integer, integer, boolean, integer, text[], uuid) from public, anon;
revoke all on function public.admin_update_gift_code(uuid, integer, integer, boolean, integer, text[], uuid) from public, anon;
grant execute on function public.redeem_gift_code(text) to authenticated;
grant execute on function public.admin_create_gift_code(text, integer, integer, boolean, integer, text[], uuid) to authenticated;
grant execute on function public.admin_update_gift_code(uuid, integer, integer, boolean, integer, text[], uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
