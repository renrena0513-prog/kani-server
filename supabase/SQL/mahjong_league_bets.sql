-- 麻雀大会 リーグ戦予想（競馬と同じパリミュチュエル方式）
--
-- 先に auth_security.sql と asset_guard_1_functions.sql を実行しておくこと。
--
-- ・1口1000マネー。券種ごとに賭け金を集め、控除率を引いた残りを的中した口数で分ける
-- ・オッズは購入のたびに変わり、締切（closes_at）の時点で確定する
-- ・締切はサーバーの時刻で判定するので、締切時に管理者の操作はいらない
-- ・購入後の取り消しはできない。イベントを中止したときだけ全額返金する
-- ・配当は0.1倍単位で切り捨て、的中すれば最低1.1倍（足りない分は運営が足す）
-- ・的中者のいない券種は、控除後の賭け金をその券種の購入者全員に返す（特払い）

begin;

do $$
begin
    if to_regprocedure('private.can_act_as(text)') is null then
        raise exception '先に asset_guard_1_functions.sql を実行してください';
    end if;
end $$;

-- ===== テーブル =====
create table if not exists public.mahjong_bet_events (
    id            uuid        primary key default gen_random_uuid(),
    title         text        not null,
    status        text        not null default 'open' check (status in ('open', 'settled', 'cancelled')),
    team_ids      uuid[]      not null,           -- 予想の対象チーム（同名チームがあるのでIDで持つ）
    closes_at     timestamptz not null,           -- この時刻になったら購入できない
    payout_pct    integer     not null default 80 check (payout_pct between 1 and 100),
    result_order  uuid[],                         -- 確定結果 [1位, 2位, 3位, 4位]
    result_odds   jsonb,                          -- 確定配当 [{ bet_type, selection, odds, special }]（全員が読めるので口数は入れない）
    created_by    text        not null,
    created_at    timestamptz not null default now(),
    settled_by    text,
    settled_at    timestamptz
);
-- 購入のたびに更新する総口数。ほかの人の購入内容を見せずに「倍率が変わった」ことだけを全員へ通知するために使う
alter table public.mahjong_bet_events add column if not exists total_units bigint not null default 0;
-- 開催中のイベントは同時に1つだけ
create unique index if not exists mahjong_bet_events_one_open
    on public.mahjong_bet_events (status) where status = 'open';

create table if not exists public.mahjong_bets (
    id               uuid        primary key default gen_random_uuid(),
    event_id         uuid        not null references public.mahjong_bet_events(id),
    discord_user_id  text        not null,
    bet_type         text        not null,
    selection        uuid[]      not null,        -- 着順を問わない quinella / wide / trio / finals はID順にそろえて保存
    units            integer     not null check (units > 0),
    amount           integer     not null check (amount = units * 1000),
    payout           integer,                     -- null = 未確定、外れは0
    created_at       timestamptz not null default now()
);
alter table public.mahjong_bets drop constraint if exists mahjong_bets_bet_type_check;
alter table public.mahjong_bets add constraint mahjong_bets_bet_type_check
    check (bet_type in ('win', 'place', 'exacta', 'quinella', 'wide', 'trio', 'trifecta', 'finals'));
-- ボックスでまとめて買った買い目には同じ番号を付け、購入履歴で1件にまとめて表示する
alter table public.mahjong_bets add column if not exists box_id uuid;
create index if not exists mahjong_bets_event_idx on public.mahjong_bets (event_id, bet_type);
create index if not exists mahjong_bets_user_idx on public.mahjong_bets (discord_user_id);

-- ===== 閲覧権限（書き込みは下の関数からだけ） =====
alter table public.mahjong_bet_events enable row level security;
alter table public.mahjong_bets enable row level security;
revoke all on public.mahjong_bet_events, public.mahjong_bets from anon, authenticated;
grant select on public.mahjong_bet_events, public.mahjong_bets to authenticated;

drop policy if exists mahjong_bet_events_select on public.mahjong_bet_events;
create policy mahjong_bet_events_select on public.mahjong_bet_events for select to authenticated using (true);

-- 誰が何を買ったかは本人と管理者だけが見られる。全員には mahjong_bet_odds で倍率と人気順だけを返す
drop policy if exists mahjong_bets_select on public.mahjong_bets;
create policy mahjong_bets_select on public.mahjong_bets for select to authenticated
    using (discord_user_id = (select public.current_member_id()) or (select public.is_admin()));

-- ===== 買い目の作成と確認 =====
-- 選んだチームを買い目にする。ボックスなら組み合わせを全部作る（着順を問わない券種はID順にそろえる）
create or replace function private.mahjong_bet_selections(p_bet_type text, p_teams uuid[], p_box boolean)
returns table (selection uuid[]) language sql immutable set search_path = ''
as $$
    with t as (select x as id from unnest(p_teams) x)
    select case when p_bet_type in ('quinella', 'wide', 'trio', 'finals')
                then array(select x from unnest(p_teams) x order by x)
                else array(select x from unnest(p_teams) with ordinality u(x, n) order by n) end
     where not p_box and p_teams is not null
    union all
    select array[a.id, b.id] from t a join t b
        on (p_bet_type = 'exacta' and a.id <> b.id) or (p_bet_type <> 'exacta' and a.id < b.id)
     where p_box and p_bet_type in ('exacta', 'quinella', 'wide')
    union all
    select array[a.id, b.id, c.id] from t a cross join t b cross join t c
     where p_box and ((p_bet_type = 'trifecta' and a.id <> b.id and b.id <> c.id and a.id <> c.id)
                      or (p_bet_type = 'trio' and a.id < b.id and b.id < c.id))
    union all
    select array[a.id, b.id, c.id, d.id] from t a join t b on a.id < b.id join t c on b.id < c.id join t d on c.id < d.id
     where p_box and p_bet_type = 'finals';
$$;

-- 購入内容の誤りを返す（問題がなければ null）
create or replace function private.mahjong_bet_input_error(
    p_event public.mahjong_bet_events, p_bet_type text, p_selection uuid[], p_units integer, p_box boolean
)
returns text language plpgsql stable set search_path = ''
as $$
declare
    v_need integer := case when p_bet_type in ('win', 'place') then 1
                           when p_bet_type in ('exacta', 'quinella', 'wide') then 2
                           when p_bet_type in ('trio', 'trifecta') then 3
                           when p_bet_type = 'finals' then 4 end; -- 決勝卓進出（上位4チーム）
    v_count integer := coalesce(cardinality(p_selection), 0);
begin
    if p_units is null or p_units < 1 or p_units > 10000 then
        return '口数は1〜10000で指定してください';
    end if;
    -- ロック待ちの間に締切を過ぎた分も弾くため、now() ではなく実際の時刻で見る
    if p_event.id is null or p_event.status <> 'open' or clock_timestamp() >= p_event.closes_at then
        return '購入の受付は終了しました';
    end if;
    if v_need is null or p_box is null or (p_box and v_need = 1) then
        return '券種が不正です';
    end if;
    if p_box and (v_count < v_need or v_count > 6) then
        return 'ボックスは' || v_need || '〜6チームで選んでください';
    end if;
    if (not p_box and v_count <> v_need)
       or (select count(distinct x) from unnest(p_selection) x) <> v_count
       or not (p_selection <@ p_event.team_ids) then
        return 'チームの選択が正しくありません';
    end if;
    return null;
end;
$$;

-- ===== 倍率の計算（計算式は mahjong_bet_settle と同じ） =====
-- p_teams を渡すと、その買い目を p_units 口ずつ買い足したものとして計算する（予想オッズ用）
-- 複勝とワイドは、一緒に当たる買い目で倍率が変わるため、最低と最高を返す
create or replace function private.mahjong_bet_calc(
    p_event_id uuid, p_bet_type text default null, p_teams uuid[] default null, p_units integer default 0, p_box boolean default false
)
returns table (bet_type text, selection uuid[], added boolean, popularity bigint, min_odds numeric, max_odds numeric)
language sql stable set search_path = ''
as $$
    with ev as (
        select e.team_ids, e.payout_pct from public.mahjong_bet_events e where e.id = p_event_id
    ), pool as (
        select r.bet_type, r.selection, bool_or(r.added) as added, sum(r.units)::bigint as units,
               (sum(sum(r.units)) over (partition by r.bet_type))::bigint as total,
               rank() over (partition by r.bet_type order by sum(r.units) desc) as popularity
          from (select b.bet_type, b.selection, b.units, false as added from public.mahjong_bets b
                 where b.event_id = p_event_id and (p_bet_type is null or b.bet_type = p_bet_type)
                union all
                select p_bet_type, s.selection, p_units, true
                  from private.mahjong_bet_selections(p_bet_type, p_teams, p_box) s) r
         group by r.bet_type, r.selection
    ), cases as (
        -- x と y は、一緒に当たるほかの買い目の口数
        select p.*, 'both' as side, 0::bigint as x, 0::bigint as y from pool p where p.bet_type not in ('place', 'wide')
        union all
        -- 複勝: 人気上位の2チームと一緒なら最低、下位の2チームと一緒なら最高になる
        select p.*, v.side, v.x, v.y
          from pool p cross join ev
          cross join lateral (
              select array(select coalesce(o.units, 0) from unnest(ev.team_ids) t(id)
                             left join pool o on o.bet_type = 'place' and o.selection[1] = t.id
                            where t.id <> p.selection[1] order by 1) as a) others
          cross join lateral (values
              ('min', coalesce(a[cardinality(a)], 0), coalesce(a[cardinality(a) - 1], 0)),
              ('max', coalesce(a[1], 0), coalesce(a[2], 0))) v(side, x, y)
         where p.bet_type = 'place'
        union all
        -- ワイド: 3位以内に入る残りの1チームごとに、当たる組み合わせが変わる
        select p.*, 'both', coalesce(o1.units, 0), coalesce(o2.units, 0)
          from pool p cross join ev cross join unnest(ev.team_ids) t(id)
          left join pool o1 on o1.bet_type = 'wide'
               and o1.selection = array[least(p.selection[1], t.id), greatest(p.selection[1], t.id)]
          left join pool o2 on o2.bet_type = 'wide'
               and o2.selection = array[least(p.selection[2], t.id), greatest(p.selection[2], t.id)]
         where p.bet_type = 'wide' and t.id <> all(p.selection)
    ), odds as (
        select c.*, greatest(11, (k.kinds * c.units + c.total - c.units - c.x - c.y) * ev.payout_pct
                                 / (10 * k.kinds * c.units)) / 10.0 as value
          from cases c cross join ev cross join lateral (select 1 + (c.x > 0)::int + (c.y > 0)::int as kinds) k
    )
    select o.bet_type, o.selection, o.added, o.popularity,
           min(o.value) filter (where o.side <> 'max'), max(o.value) filter (where o.side <> 'min')
      from odds o group by o.bet_type, o.selection, o.added, o.popularity;
$$;

-- 現在の倍率と人気順（買い目ごとの口数は非公開なので返さない）
drop function if exists public.mahjong_bet_pools(uuid);
create or replace function public.mahjong_bet_odds(p_event_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
    select coalesce(jsonb_agg(jsonb_build_object('bet_type', c.bet_type, 'selection', c.selection,
                                                 'rank', c.popularity, 'min', c.min_odds, 'max', c.max_odds)), '[]'::jsonb)
      from private.mahjong_bet_calc(p_event_id) c;
$$;

-- 予想オッズ（この内容で買い足した直後の倍率。ボックスは買い目全体での最低と最高。データは変更しない）
drop function if exists public.mahjong_bet_preview(uuid, text, uuid[], integer);
create or replace function public.mahjong_bet_preview(
    p_event_id uuid, p_bet_type text, p_selection uuid[], p_units integer, p_box boolean default false
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
    v_event public.mahjong_bet_events%rowtype;
    v_error text;
begin
    select * into v_event from public.mahjong_bet_events where id = p_event_id;
    v_error := private.mahjong_bet_input_error(v_event, p_bet_type, p_selection, p_units, p_box);
    if v_error is not null then
        return jsonb_build_object('ok', false, 'error', v_error);
    end if;
    return (select jsonb_build_object('ok', true, 'min', min(c.min_odds), 'max', max(c.max_odds))
              from private.mahjong_bet_calc(p_event_id, p_bet_type, p_selection, p_units, p_box) c where c.added);
end;
$$;

-- ===== 購入（ボックスは全部の組み合わせを p_units 口ずつ、まとめて買う） =====
drop function if exists public.mahjong_bet_place(text, uuid, text, uuid[], integer);
create or replace function public.mahjong_bet_place(
    p_discord_user_id text, p_event_id uuid, p_bet_type text, p_selection uuid[], p_units integer, p_box boolean default false
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    v_event public.mahjong_bet_events%rowtype;
    v_error text;
    v_count integer;     -- 買い目の数
    v_amount integer;
    v_coins integer;
    v_box_id uuid := case when p_box then gen_random_uuid() end;
begin
    if not private.can_act_as(p_discord_user_id) then
        return jsonb_build_object('ok', false, 'error', '本人以外は操作できません');
    end if;
    select * into v_event from public.mahjong_bet_events where id = p_event_id for update;
    v_error := private.mahjong_bet_input_error(v_event, p_bet_type, p_selection, p_units, p_box);
    if v_error is not null then
        return jsonb_build_object('ok', false, 'error', v_error);
    end if;

    select count(*) into v_count from private.mahjong_bet_selections(p_bet_type, p_selection, p_box);
    v_amount := p_units * 1000 * v_count;
    update public.profiles set coins = coins - v_amount
     where discord_user_id = p_discord_user_id and coins >= v_amount
    returning coins into v_coins;
    if not found then
        return jsonb_build_object('ok', false, 'error', 'マネーが不足しています');
    end if;

    insert into public.mahjong_bets (event_id, discord_user_id, bet_type, selection, units, amount, box_id)
    select p_event_id, p_discord_user_id, p_bet_type, s.selection, p_units, p_units * 1000, v_box_id
      from private.mahjong_bet_selections(p_bet_type, p_selection, p_box) s;
    update public.mahjong_bet_events set total_units = total_units + p_units * v_count where id = p_event_id;
    return jsonb_build_object('ok', true, 'coins', v_coins);
end;
$$;

-- ===== 管理者: 開催 =====
create or replace function public.mahjong_bet_open_event(p_title text, p_team_ids uuid[], p_closes_at timestamptz)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    v_ids uuid[] := array(select distinct x from unnest(p_team_ids) x);
    v_id uuid;
begin
    if public.is_admin() is not true then
        return jsonb_build_object('ok', false, 'error', '管理者のみ実行できます');
    end if;
    if nullif(trim(p_title), '') is null then
        return jsonb_build_object('ok', false, 'error', 'タイトルを入力してください');
    end if;
    if p_closes_at is null or p_closes_at <= now() then
        return jsonb_build_object('ok', false, 'error', '締切は現在より後の日時にしてください');
    end if;
    if cardinality(v_ids) < 4 or (select count(*) from public.teams where id = any(v_ids)) <> cardinality(v_ids) then
        return jsonb_build_object('ok', false, 'error', '対象チームを4つ以上選んでください');
    end if;
    if exists (select 1 from public.mahjong_bet_events where status = 'open') then
        return jsonb_build_object('ok', false, 'error', '結果が確定していない予想があります');
    end if;

    insert into public.mahjong_bet_events (title, team_ids, closes_at, created_by)
    values (trim(p_title), v_ids, p_closes_at, public.current_member_id())
    returning id into v_id;
    return jsonb_build_object('ok', true, 'event_id', v_id);
end;
$$;

-- ===== 管理者: 対象チームの変更（受付中のみ。購入されたチームは外せない） =====
create or replace function public.mahjong_bet_update_teams(p_event_id uuid, p_team_ids uuid[])
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    v_event public.mahjong_bet_events%rowtype;
    v_ids uuid[] := array(select distinct x from unnest(p_team_ids) x);
begin
    if public.is_admin() is not true then
        return jsonb_build_object('ok', false, 'error', '管理者のみ実行できます');
    end if;
    select * into v_event from public.mahjong_bet_events where id = p_event_id for update;
    if not found or v_event.status <> 'open' or clock_timestamp() >= v_event.closes_at then
        return jsonb_build_object('ok', false, 'error', '受付中の予想だけ変更できます');
    end if;
    if cardinality(v_ids) < 4 or (select count(*) from public.teams where id = any(v_ids)) <> cardinality(v_ids) then
        return jsonb_build_object('ok', false, 'error', '対象チームを4つ以上選んでください');
    end if;
    if exists (select 1 from public.mahjong_bets where event_id = p_event_id and not (selection <@ v_ids)) then
        return jsonb_build_object('ok', false, 'error', 'すでに購入されているチームは外せません');
    end if;
    update public.mahjong_bet_events set team_ids = v_ids where id = p_event_id;
    return jsonb_build_object('ok', true);
end;
$$;

-- ===== 管理者: 結果の確定と払い戻し =====
create or replace function public.mahjong_bet_settle(p_event_id uuid, p_result_order uuid[])
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    v_event public.mahjong_bet_events%rowtype;
    v_type text;
    v_total bigint;      -- 券種の総口数
    v_hit bigint;        -- 的中した口数の合計
    v_kinds integer;     -- 的中した買い目の数（複勝とワイドは最大3、ほかは1）
    v_row record;
    v_tenths bigint;     -- 配当の10倍（0.1倍単位の整数で計算し、端数の誤差を避ける）
    v_odds jsonb := '[]'::jsonb;
    v_total_payout bigint;
begin
    if public.is_admin() is not true then
        return jsonb_build_object('ok', false, 'error', '管理者のみ実行できます');
    end if;
    select * into v_event from public.mahjong_bet_events where id = p_event_id for update;
    if not found or v_event.status <> 'open' then
        return jsonb_build_object('ok', false, 'error', 'この予想は確定または中止されています');
    end if;
    if clock_timestamp() < v_event.closes_at then
        return jsonb_build_object('ok', false, 'error', '締切前は結果を確定できません');
    end if;
    if p_result_order is null or cardinality(p_result_order) <> 4
       or (select count(distinct x) from unnest(p_result_order) x) <> 4
       or not (p_result_order <@ v_event.team_ids) then
        return jsonb_build_object('ok', false, 'error', '1位〜4位に別々のチームを指定してください');
    end if;

    -- 送金などとのデッドロックを防ぐため、同じ順番（ID順）で残高をロックする
    perform 1 from public.profiles
      where discord_user_id in (select discord_user_id from public.mahjong_bets where event_id = p_event_id)
      order by discord_user_id for update;

    update public.mahjong_bets set payout = 0 where event_id = p_event_id;

    foreach v_type in array array['win', 'place', 'exacta', 'quinella', 'wide', 'trio', 'trifecta', 'finals'] loop
        select coalesce(sum(units), 0) into v_total
          from public.mahjong_bets where event_id = p_event_id and bet_type = v_type;
        continue when v_total = 0;

        select coalesce(sum(units), 0), count(distinct selection) into v_hit, v_kinds
          from public.mahjong_bets
         where event_id = p_event_id and bet_type = v_type
           and private.mahjong_bet_is_hit(v_type, selection, p_result_order);

        if v_hit = 0 then
            -- 特払い: 1口につき控除後の額を全員に返す（収入ではないので総資産には足さない）
            update public.mahjong_bets set payout = units * 10 * v_event.payout_pct
             where event_id = p_event_id and bet_type = v_type;
            update public.profiles p set coins = coalesce(p.coins, 0) + b.total
              from (select discord_user_id, sum(payout) as total from public.mahjong_bets
                     where event_id = p_event_id and bet_type = v_type group by discord_user_id) b
             where p.discord_user_id = b.discord_user_id;
            v_odds := v_odds || jsonb_build_object('bet_type', v_type, 'special', true,
                'odds', v_event.payout_pct / 100.0);
            continue;
        end if;

        -- 外れた分を的中した買い目で等分し、それぞれの口数で割る（買い目が1つなら「総額÷的中口数」と同じ）
        for v_row in
            select selection, sum(units)::bigint as units from public.mahjong_bets
             where event_id = p_event_id and bet_type = v_type
               and private.mahjong_bet_is_hit(v_type, selection, p_result_order)
             group by selection order by selection
        loop
            v_tenths := greatest(11,
                (v_kinds * v_row.units + v_total - v_hit) * v_event.payout_pct / (10 * v_kinds * v_row.units));
            update public.mahjong_bets set payout = units * 100 * v_tenths
             where event_id = p_event_id and bet_type = v_type and selection = v_row.selection;
            v_odds := v_odds || jsonb_build_object('bet_type', v_type, 'special', false,
                'selection', v_row.selection, 'odds', v_tenths / 10.0);
        end loop;
        update public.profiles p
           set coins = coalesce(p.coins, 0) + b.total, total_assets = coalesce(p.total_assets, 0) + b.total
          from (select discord_user_id, sum(payout) as total from public.mahjong_bets
                 where event_id = p_event_id and bet_type = v_type and payout > 0 group by discord_user_id) b
         where p.discord_user_id = b.discord_user_id;
    end loop;

    update public.mahjong_bet_events
       set status = 'settled', result_order = p_result_order, result_odds = v_odds,
           settled_by = public.current_member_id(), settled_at = now()
     where id = p_event_id;
    select coalesce(sum(payout), 0) into v_total_payout from public.mahjong_bets where event_id = p_event_id;
    return jsonb_build_object('ok', true, 'total_payout', v_total_payout);
end;
$$;

-- 買い目が結果（1位〜4位）に的中しているか
create or replace function private.mahjong_bet_is_hit(p_bet_type text, p_selection uuid[], p_result uuid[])
returns boolean language sql immutable set search_path = ''
as $$
    select case p_bet_type
        when 'win'      then p_selection[1] = p_result[1]
        when 'place'    then p_selection[1] = any(p_result[1:3])
        when 'exacta'   then p_selection = p_result[1:2]
        when 'quinella' then p_selection <@ p_result[1:2]
        when 'wide'     then p_selection <@ p_result[1:3]
        when 'trio'     then p_selection <@ p_result[1:3]
        when 'trifecta' then p_selection = p_result[1:3]
        when 'finals'   then p_selection <@ p_result
        else false end;
$$;

-- ===== 管理者: 中止（全額返金） =====
create or replace function public.mahjong_bet_cancel_event(p_event_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
    v_event public.mahjong_bet_events%rowtype;
    v_refund bigint;
begin
    if public.is_admin() is not true then
        return jsonb_build_object('ok', false, 'error', '管理者のみ実行できます');
    end if;
    select * into v_event from public.mahjong_bet_events where id = p_event_id for update;
    if not found or v_event.status <> 'open' then
        return jsonb_build_object('ok', false, 'error', 'この予想は確定または中止されています');
    end if;
    perform 1 from public.profiles
      where discord_user_id in (select discord_user_id from public.mahjong_bets where event_id = p_event_id)
      order by discord_user_id for update;
    update public.mahjong_bets set payout = amount where event_id = p_event_id;
    update public.profiles p set coins = coalesce(p.coins, 0) + b.total
      from (select discord_user_id, sum(amount) as total from public.mahjong_bets
             where event_id = p_event_id group by discord_user_id) b
     where p.discord_user_id = b.discord_user_id;
    select coalesce(sum(amount), 0) into v_refund from public.mahjong_bets where event_id = p_event_id;
    update public.mahjong_bet_events
       set status = 'cancelled', settled_by = public.current_member_id(), settled_at = now()
     where id = p_event_id;
    return jsonb_build_object('ok', true, 'total_refund', v_refund);
end;
$$;

-- ===== リアルタイム通知（購入・確定・中止を、開いている画面へすぐに知らせる） =====
do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
       and not exists (select 1 from pg_publication_tables
                        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mahjong_bet_events') then
        alter publication supabase_realtime add table public.mahjong_bet_events;
    end if;
end $$;

-- ===== 実行権限（未ログインからは呼べない） =====
-- ===== 収支の試算（1〜4位を仮に決めたときの、本人の購入分の払い戻し。データは変更しない） =====
-- 計算式は mahjong_bet_settle と必ずそろえること。他の人の口数が分からないよう、本人の分だけを返す。
create or replace function public.mahjong_bet_simulate(p_event_id uuid, p_discord_user_id text, p_result_order uuid[])
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
    v_event public.mahjong_bet_events%rowtype;
    v_rows jsonb;
begin
    if not private.can_act_as(p_discord_user_id) then
        return jsonb_build_object('ok', false, 'error', '本人以外は確認できません');
    end if;
    select * into v_event from public.mahjong_bet_events where id = p_event_id;
    if not found or v_event.status <> 'open' then
        return jsonb_build_object('ok', false, 'error', 'この予想は確定または中止されています');
    end if;
    if p_result_order is null or cardinality(p_result_order) <> 4
       or (select count(distinct x) from unnest(p_result_order) x) <> 4
       or not (p_result_order <@ v_event.team_ids) then
        return jsonb_build_object('ok', false, 'error', '1位〜4位に別々のチームを指定してください');
    end if;

    with pool as (
        select bet_type, selection, sum(units)::bigint as units,
               private.mahjong_bet_is_hit(bet_type, selection, p_result_order) as hit
          from public.mahjong_bets where event_id = p_event_id group by bet_type, selection
    ), totals as (
        select bet_type, sum(units)::bigint as total, coalesce(sum(units) filter (where hit), 0)::bigint as hit_units,
               count(*) filter (where hit) as kinds
          from pool group by bet_type
    ), mine as (
        select bet_type, selection, sum(units)::bigint as units
          from public.mahjong_bets where event_id = p_event_id and discord_user_id = p_discord_user_id
         group by bet_type, selection
    )
    select coalesce(jsonb_agg(jsonb_build_object('bet_type', m.bet_type, 'selection', m.selection, 'units', m.units,
               'outcome', case when t.hit_units = 0 then 'refund' when p.hit then 'hit' else 'miss' end,
               'payout', case
                   when t.hit_units = 0 then m.units * 10 * v_event.payout_pct
                   when p.hit then m.units * 100 * greatest(11,
                       (t.kinds * p.units + t.total - t.hit_units) * v_event.payout_pct / (10 * t.kinds * p.units))
                   else 0 end)), '[]'::jsonb)
      into v_rows
      from mine m join pool p using (bet_type, selection) join totals t on t.bet_type = m.bet_type;
    return jsonb_build_object('ok', true, 'bets', v_rows);
end;
$$;

revoke all on function private.mahjong_bet_is_hit(text, uuid[], uuid[]) from public, anon, authenticated;
revoke all on function private.mahjong_bet_selections(text, uuid[], boolean) from public, anon, authenticated;
revoke all on function private.mahjong_bet_input_error(public.mahjong_bet_events, text, uuid[], integer, boolean) from public, anon, authenticated;
revoke all on function private.mahjong_bet_calc(uuid, text, uuid[], integer, boolean) from public, anon, authenticated;
do $$
declare
    f regprocedure;
begin
    for f in select oid::regprocedure from pg_proc
              where pronamespace = 'public'::regnamespace
                and proname in ('mahjong_bet_odds', 'mahjong_bet_place', 'mahjong_bet_open_event',
                                'mahjong_bet_update_teams', 'mahjong_bet_settle', 'mahjong_bet_cancel_event',
                                'mahjong_bet_simulate', 'mahjong_bet_preview')
    loop
        execute format('revoke all on function %s from public, anon', f);
        execute format('grant execute on function %s to authenticated, service_role', f);
    end loop;
end $$;

commit;
