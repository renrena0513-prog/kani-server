-- 管理者が全員のギフトコード受け取り履歴を見られるようにする
--
-- 実行順: gift_codes.sql → gift_codes_chip.sql → gift_codes_admin_only.sql → このファイル（何度実行してもよい）

begin;

drop policy if exists "gift_code_redemptions_select_admin" on public.gift_code_redemptions;
create policy "gift_code_redemptions_select_admin"
    on public.gift_code_redemptions for select to authenticated
    using (public.is_admin());

-- 履歴は redeem_gift_code()（security definer）だけが書き込む。本人が偽の履歴を作れないようにする
drop policy if exists "gift_code_redemptions_insert_own" on public.gift_code_redemptions;
revoke insert, update, delete, truncate on public.gift_code_redemptions from anon, authenticated;

commit;
