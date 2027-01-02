-- 更新前に開いたままの古い記録ページ・管理画面から、対局の追加と削除をできないようにする
--
-- 新しいページは x-kani-client ヘッダーに版の番号（js/supabase-config.js の MATCH_CLIENT_VERSION）を付けて送る。
-- 記録の送り方を変えて古いページを止めたいときは、両方の番号を上げる。先にページを公開し、そのあとでこの関数を更新すること。
-- 管理画面の修正は「削除してから追加」なので、追加だけを止めると記録が消える。必ず両方を止める

create or replace function public.guard_match_results_client()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
    if current_user in ('anon', 'authenticated')
       and coalesce(substring(nullif(current_setting('request.headers', true), '')::json ->> 'x-kani-client' from '^\d{1,6}$')::integer, 0) < 2 then
        raise exception 'ページが古くなっています。ページを再読み込みしてから、もう一度送信してください' using errcode = 'P0001';
    end if;
    return null;
end;
$$;

drop trigger if exists guard_match_results_client on public.match_results;
create trigger guard_match_results_client
    before insert or delete on public.match_results
    for each statement execute function public.guard_match_results_client();
