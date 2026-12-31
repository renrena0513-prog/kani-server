-- ギフトコードと対象者の一覧を、管理者だけが読めるようにする
--
-- 実行順: gift_codes.sql → gift_codes_chip.sql → このファイル（何度実行してもよい）
-- 受け取りは redeem_gift_code()（security definer）、履歴のコード名は gift_code_redemptions.code_raw を
-- 使うので、一般ユーザーがこの2つの表を読む必要はない。

begin;

drop policy if exists "gift_codes_select_all" on public.gift_codes;
drop policy if exists "gift_codes_select_admin" on public.gift_codes;
create policy "gift_codes_select_admin"
    on public.gift_codes for select to authenticated
    using (public.is_admin());

drop policy if exists "gift_code_allowed_users_select" on public.gift_code_allowed_users;
drop policy if exists "gift_code_allowed_users_select_admin" on public.gift_code_allowed_users;
create policy "gift_code_allowed_users_select_admin"
    on public.gift_code_allowed_users for select to authenticated
    using (public.is_admin());

revoke all on public.gift_codes, public.gift_code_allowed_users from anon;

commit;
