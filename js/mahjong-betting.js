// 麻雀大会 リーグ戦予想ページ用ロジック
// 倍率・払い戻しの計算と締切の判定はサーバー側（supabase/SQL/mahjong_league_bets.sql）で行う。
// 買い目ごとの口数は非公開なので、サーバーからは倍率と人気順だけを受け取る。

const UNIT_PRICE = 1000;
const REFRESH_MS = 60000; // 通常はリアルタイム通知で更新する。これは通知が届かなかったときの保険
const TOP_COUNT = 10; // 組み合わせの券種で、人気と高倍率をそれぞれ何件まで出すか
const BOX_MAX_TEAMS = 6; // ボックスで選べるチーム数の上限（サーバー側と同じ）
const DEFAULT_TITLE = '第三回麻雀大会 リーグ戦予想';
const DEFAULT_CLOSES_AT = '2027-01-15T23:59'; // 日本時間。この時刻になると自動で締め切る
const TOURNAMENT = '第三回麻雀大会'; // 成績を集計する大会
const THIRD_TEAMS_FROM = new Date('2026-12-01T00:00:00+09:00'); // これ以降に作られたチームが第三回の参加チーム

// 当てにくい（倍率が高くなりやすい）順。画面にもこの順で並べる。hits は1回の結果で的中になる買い目の数（省略時は1）
const BET_TYPES = {
    trifecta: { label: '3連単', count: 3, ordered: true, desc: '1位から3位を順位通りに当てます。' },
    finals: { label: '決勝卓進出', count: 4, desc: '決勝卓に進む上位4チームを当てる4連複です。順位は問いません。' },
    trio: { label: '3連複', count: 3, desc: '1位から3位の3チームを当てます。順位は問いません。' },
    exacta: { label: '2連単', count: 2, ordered: true, desc: '1位と2位を順位通りに当てます。' },
    quinella: { label: '2連複', count: 2, desc: '1位と2位の2チームを当てます。順位は問いません。' },
    wide: { label: 'ワイド', count: 2, hits: 3, desc: '3位以内に入る2チームを当てます。順位は問いません。配当は残りの1チームによって変わるため、オッズは幅で表示します。' },
    win: { label: '単勝', count: 1, desc: '1位になるチームを当てます。' },
    place: { label: '複勝', count: 1, hits: 3, desc: '3位以内に入るチームを当てます。配当は一緒に入ったチームによって変わるため、オッズは幅で表示します。' },
};

const state = {
    userId: null, isAdmin: false, coins: 0,
    event: null, teams: [], teamMap: {}, memberCounts: {}, members: [],
    standings: {}, // チームID → { rank, points, games, members }
    odds: {}, // 券種 → Map(買い目のキー → { rank, min, max })
    firstOdds: {}, // 単勝・複勝 → まだ購入のないチームを1口買ったときの予想オッズ [最低, 最高]
    unboughtOdds: {}, // 組み合わせの券種 → Map(まだ購入のない買い目のキー → 1口買ったときの予想オッズ)
    preview: { key: '', odds: null, requestNo: 0 }, // 選択中の買い目を購入した直後の予想オッズ
    sim: { picks: ['', '', '', ''], result: null, error: '', requestNo: 0 }, // 収支の試算
    myBets: [], type: 'win', picks: ['', '', '', ''], box: false, boxTeams: [], buying: false, wasOpen: false,
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => Number(n || 0).toLocaleString('ja-JP');
const teamName = (id) => state.teamMap[id]?.team_name || '（削除されたチーム）';
const isOpen = () => state.event?.status === 'open' && Date.now() < new Date(state.event.closes_at).getTime();

// 着順を問わない券種は、サーバーと同じくID順にそろえる
const normalize = (type, ids) => BET_TYPES[type].count > 1 && !BET_TYPES[type].ordered ? [...ids].sort() : ids;
const selectionLabel = (type, ids) => ids.map(teamName).join(BET_TYPES[type].ordered ? ' → ' : ' ・ ');

function logoHtml(id) {
    const url = state.teamMap[id]?.logo_badge?.image_url;
    return url ? `<img class="team-logo" src="${esc(url)}" alt="">` : '<span class="team-logo no-logo" aria-hidden="true">🏅</span>';
}

/** 締切は「1月16日 0:00」だと誤解されやすいので、0時ちょうどは前日の24:00と表示する */
function formatClose(iso) {
    const jst = new Date(new Date(iso).getTime() + 9 * 3600 * 1000);
    const midnight = jst.getUTCHours() === 0 && jst.getUTCMinutes() === 0;
    const d = midnight ? new Date(jst.getTime() - 60000) : jst;
    const time = midnight ? '24:00' : `${jst.getUTCHours()}:${String(jst.getUTCMinutes()).padStart(2, '0')}`;
    return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()} ${time}`;
}

// ===== オッズ =====

/** 現在のオッズ [最低, 最高]。まだ購入のない買い目は null */
function getOdds(type, selection) {
    const o = state.odds[type]?.get(normalize(type, selection).join());
    return o ? [o.min, o.max] : null;
}

function oddsText(odds) {
    if (!odds) return '---';
    return odds[0] === odds[1] ? `${odds[0].toFixed(1)}倍` : `${odds[0].toFixed(1)}〜${odds[1].toFixed(1)}倍`;
}

/** 買い足した直後の予想オッズをサーバーに問い合わせる。計算できなければ null */
async function fetchPreview(type, selection, units, box = false) {
    const { data, error } = await supabaseClient.rpc('mahjong_bet_preview', {
        p_event_id: state.event.id, p_bet_type: type, p_selection: selection, p_units: units, p_box: box,
    });
    if (error || !data?.ok) {
        console.error('予想オッズの取得エラー:', error || data);
        return null;
    }
    return [data.min, data.max];
}

/** 購入のないチームはどれも同じ予想オッズになるので、券種ごとに1チームだけ問い合わせる */
async function loadFirstOdds() {
    const entries = isOpen() ? await Promise.all(['win', 'place'].map(async type => {
        const unbought = state.event.team_ids.find(id => !state.odds[type]?.has(id));
        return [type, unbought ? await fetchPreview(type, [unbought], 1) : null];
    })) : [];
    state.firstOdds = Object.fromEntries(entries);
}

const shuffledKeys = {}; // 券種 → 全部の買い目を混ぜた並び

/** まだ購入のない買い目。倍率はどれも同じになるので、開くたびに違う組み合わせが出るよう順番を混ぜておく */
function unboughtKeys(type) {
    const teams = [...state.event.team_ids].sort();
    const id = teams.join();
    if (shuffledKeys[type]?.id !== id) {
        const { count, ordered } = BET_TYPES[type];
        let combos = [[]];
        for (let i = 0; i < count; i++) {
            combos = combos.flatMap(c => teams.filter(t => (ordered ? !c.includes(t) : !c.length || t > c.at(-1))).map(t => [...c, t]));
        }
        for (let i = combos.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [combos[i], combos[j]] = [combos[j], combos[i]];
        }
        shuffledKeys[type] = { id, keys: combos.map(c => c.join()) };
    }
    return shuffledKeys[type].keys.filter(key => !state.odds[type]?.has(key));
}

/** 高倍率の一覧に出す、購入のない買い目の予想オッズを取る（新しく取れたら true）。ワイドだけは買い目ごとに幅が違うので1件ずつ問い合わせる */
async function loadUnboughtOdds(type) {
    if (BET_TYPES[type].count === 1 || !isOpen() || !state.odds[type] || state.unboughtOdds[type]) return false;
    const cache = state.unboughtOdds;
    const keys = unboughtKeys(type).slice(0, TOP_COUNT);
    cache[type] = new Map();
    const asked = await Promise.all((type === 'wide' ? keys : keys.slice(0, 1)).map(key => fetchPreview(type, key.split(','), 1)));
    keys.forEach((key, i) => {
        const odds = type === 'wide' ? asked[i] : asked[0];
        if (odds) cache[type].set(key, odds);
    });
    return cache === state.unboughtOdds; // 待っている間に倍率が動いていたら、この結果は使わない
}

/** 選択中の買い目と口数での予想オッズを更新する（続けて変わったら最後の結果だけを使う） */
async function updatePreview() {
    const preview = state.preview;
    const requestNo = ++preview.requestNo;
    const order = currentOrder();
    const units = getUnits();
    const key = order && units && isOpen() ? `${state.type}:${order.box}:${order.teams.join()}:${units}` : '';
    if (key !== preview.key) Object.assign(preview, { key, odds: null, loading: !!key });
    renderPreview();
    if (!key) return;
    const type = state.type;
    await new Promise(resolve => setTimeout(resolve, 200)); // 口数の入力中に何度も問い合わせない
    if (requestNo !== preview.requestNo) return;
    const odds = await fetchPreview(type, order.teams, units, order.box);
    if (requestNo !== preview.requestNo) return;
    Object.assign(preview, { odds, loading: false });
    renderPreview();
}

function renderPreview() {
    const { loading, odds } = state.preview;
    $('buy-preview').textContent = loading ? '計算中...' : oddsText(odds);
    // ボックスは買い目が多いぶん、当たっても購入額に届かないことがあるので、払い戻しの額も見せる
    const order = currentOrder();
    $('buy-return-line').hidden = $('buy-loss').hidden = true;
    if (!order?.box || !odds || loading) return;
    const [min, max] = odds.map(o => Math.round(o * getUnits() * UNIT_PRICE));
    const maxHits = state.type === 'wide' && order.teams.length > 2 ? 3 : 1; // ワイドは最大3通りが同時に当たる
    $('buy-return-line').hidden = false;
    $('buy-return').textContent = `${min === max ? money(min) : `${money(min)}〜${money(max)}`}マネー`;
    $('buy-loss').hidden = max * maxHits >= order.lines * getUnits() * UNIT_PRICE;
}

// ===== 演出 =====

const shownOdds = new Map(); // 画面に出した最後のオッズ（変化を光らせるため）
const flashUntil = new Map(); // オッズを光らせ終える時刻（すぐ描き直しても、両方の一覧に出ていても光らせる）
const TILES = [['東'], ['南'], ['西'], ['北'], ['', 'white'], ['發', 'green'], ['中', 'red'], ['一'], ['九'], ['萬', 'red']];
const rand = (min, max) => min + Math.random() * (max - min);
const tileHtml = (char, color = '', style = '') => `<span class="tile ${color}" style="${style}">${char}</span>`;

function setupDecorations() {
    document.querySelectorAll('.bulbs').forEach(el => { el.innerHTML = '<i></i>'.repeat(24); });
    $('marquee-tiles').innerHTML = TILES.slice(0, 7)
        .map(([char, color], i) => tileHtml(char, color, `animation-delay:${i * 0.15}s`)).join('');
    const falling = Array.from({ length: 14 }, (_, i) => {
        const [char, color] = TILES[i % TILES.length];
        return tileHtml(char, color, `left:${rand(0, 96)}%;font-size:${rand(14, 26)}px;--dur:${rand(14, 28)}s;--delay:${rand(-28, 0)}s;--rot:${rand(-540, 540)}deg`);
    });
    const sparkles = (count) => Array.from({ length: count }, () =>
        `<i class="sparkle" style="left:${rand(0, 99)}%;top:${rand(0, 98)}%;--size:${rand(8, 26)}px;--dur:${rand(1.6, 4.5)}s;--delay:${rand(-4.5, 0)}s"></i>`).join('');
    $('casino-bg').innerHTML = falling.join('') + sparkles(30);
    $('casino-fg').innerHTML = sparkles(24);
}

/** 金の紙吹雪と牌を打ち上げる */
function celebrate(count) {
    const colors = ['#ffe28a', '#e2b657', '#fff8dc', '#d5283a', '#19a567'];
    $('confetti').innerHTML = Array.from({ length: count }, (_, i) => {
        const style = `left:${rand(35, 65)}%;--x:${rand(-48, 48)}vw;--y:${rand(0, 35)}vh;--dur:${rand(2, 3.6)}s;--delay:${rand(0, 0.4)}s;`;
        return i % 6 === 0
            ? tileHtml(TILES[(i / 6) % TILES.length][0], TILES[(i / 6) % TILES.length][1], `${style}font-size:20px`)
            : `<i class="chip" style="${style}background:${colors[i % colors.length]}"></i>`;
    }).join('');
    clearTimeout(celebrate.timer);
    celebrate.timer = setTimeout(() => { $('confetti').innerHTML = ''; }, 4500);
}

/** 的中していたら、結果を最初に開いたときだけ祝う */
function celebrateWin() {
    if (state.event?.status !== 'settled') return;
    const special = new Set(state.event.result_odds.filter(o => o.special).map(o => o.bet_type));
    const won = state.myBets.some(b => b.payout > 0 && !special.has(b.bet_type));
    const key = `mahjong_bet_celebrated_${state.event.id}_${state.userId}`;
    if (!won || localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
    celebrate(140);
}

// ===== データ取得 =====

async function fetchAll(buildQuery) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await buildQuery().range(from, from + 999);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 1000) return rows;
    }
}

async function loadBetData() {
    const eventRes = await supabaseClient.from('mahjong_bet_events')
        .select('*').order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (eventRes.error) throw eventRes.error;
    state.event = eventRes.data;

    const profileRes = await supabaseClient.from('profiles')
        .select('coins').eq('discord_user_id', state.userId).maybeSingle();
    if (profileRes.error) throw profileRes.error;
    state.coins = profileRes.data?.coins || 0;
    if (!state.event) return;

    const eventId = state.event.id;
    const [oddsRes, myBets] = await Promise.all([
        supabaseClient.rpc('mahjong_bet_odds', { p_event_id: eventId }),
        // 管理者は全員分を閲覧できるので、本人の分だけに絞る
        fetchAll(() => supabaseClient.from('mahjong_bets').select('*')
            .eq('event_id', eventId).eq('discord_user_id', state.userId)
            .order('created_at', { ascending: false }).order('id')),
    ]);
    if (oddsRes.error) throw oddsRes.error;
    state.odds = {};
    oddsRes.data.forEach(o => {
        (state.odds[o.bet_type] ||= new Map()).set(o.selection.join(), o);
    });
    state.myBets = myBets;
    state.unboughtOdds = {}; // 倍率が動いたので取り直す
    await Promise.all([loadFirstOdds(), loadUnboughtOdds(state.type)]);
}

async function loadTeams() {
    const [teams, members] = await Promise.all([
        fetchAll(() => supabaseClient.from('teams')
            .select('id, team_name, created_at, logo_badge:badges!logo_badge_id(image_url)').order('created_at').order('id')),
        fetchAll(() => supabaseClient.from('profiles')
            .select('discord_user_id, team_id, account_name, is_hidden').not('team_id', 'is', null).order('discord_user_id')),
    ]);
    state.teams = teams;
    state.teamMap = Object.fromEntries(teams.map(t => [t.id, t]));
    state.members = members;
    state.memberCounts = {};
    members.forEach(m => { state.memberCounts[m.team_id] = (state.memberCounts[m.team_id] || 0) + 1; });
}

/** 第三回チーム戦の成績を集計する。得点は麻雀大会ランキングの「合計得点」と同じ計算（点数 − 持ち点の合計） */
async function loadStandings() {
    const records = await fetchAll(() => supabaseClient.from('match_results')
        .select('id, team_id, discord_user_id, account_name, mahjong_mode, raw_points, rank')
        .eq('tournament_type', TOURNAMENT).eq('match_mode', 'チーム戦').not('team_id', 'is', null).order('id'));

    const newStat = (name) => ({ name, points: 0, games: 0, ranks: [0, 0, 0, 0] });
    const teams = {};
    const teamOf = (id) => (teams[id] ||= { ...newStat(), members: {} });
    state.teams.forEach(t => teamOf(t.id));
    // まだ対局していないメンバーも一覧に出す
    state.members.filter(m => !m.is_hidden).forEach(m => {
        teamOf(m.team_id).members[m.discord_user_id] = newStat(m.account_name);
    });
    records.forEach(r => {
        const team = teamOf(r.team_id);
        const memberKey = r.discord_user_id || `name:${r.account_name}`;
        const member = (team.members[memberKey] ||= newStat(r.account_name));
        const points = r.raw_points == null ? 0 : Number(r.raw_points) - (r.mahjong_mode === '三麻' ? 35000 : 25000);
        [team, member].forEach(s => {
            s.points += points;
            s.games += 1;
            if (r.rank >= 1 && r.rank <= 4) s.ranks[r.rank - 1] += 1;
        });
    });
    state.standings = teams;
}

// ===== 表示 =====

function render() {
    const event = state.event;
    $('event-area').hidden = !event;
    $('message-panel').hidden = !!event;
    if (!event) {
        $('message-panel').textContent = 'リーグ戦予想は準備中です。開始までお待ちください。';
        return;
    }
    const open = isOpen();
    state.wasOpen = open;
    $('status-line').classList.toggle('open', open);
    $('page-title').textContent = event.title;
    $('status-line').textContent = event.status === 'settled' ? '結果が確定しました'
        : event.status === 'cancelled' ? 'この予想は中止になりました（全額返金済み）'
            : open ? '購入受付中' : '受付は終了しました。オッズは確定し、結果を待っています';

    $('sum-total').textContent = money(event.total_units * UNIT_PRICE);
    $('sum-mine').textContent = money(state.myBets.reduce((s, b) => s + b.amount, 0));
    $('sum-close').textContent = formatClose(event.closes_at);
    $('sum-coins').textContent = money(state.coins);

    $('odds-title').textContent = open ? '券種を選ぶ' : '確定オッズ';
    $('buy-box').hidden = !open;
    renderResult();
    renderTypeTabs();
    // チームを選んでいる最中は、開いている選択欄を閉じないよう作り直さない（倍率だけ更新する）
    if (!open || !document.activeElement?.closest('#picker')) renderPicker();
    renderOdds();
    renderMyBets();
    $('sim-panel').hidden = event.status !== 'open'; // 締切後も、結果が確定するまでは試算できる
    if (!$('sim-panel').hidden) {
        if (!document.activeElement?.closest('#sim-picker')) renderSimPicker();
        updateSimulation(); // オッズが動いたら計算し直す
    }
}

const signed = (n) => `${n > 0 ? '+' : ''}${money(n)}`;
const pointsClass = (n) => (n < 0 ? 'minus' : 'plus');

/** 対象チームを合計得点の高い順に並べ、順位を付ける（対局のないチームは順位なし） */
function rankedTeams() {
    const list = state.event.team_ids.map(id => ({ id, ...(state.standings[id] || { points: 0, games: 0, ranks: [0, 0, 0, 0], members: {} }) }));
    list.sort((a, b) => (b.games > 0) - (a.games > 0) || b.points - a.points);
    list.forEach(t => { t.rank = t.games ? 1 + list.filter(o => o.games && o.points > t.points).length : null; });
    return list;
}

function averageRank(s) {
    const total = s.ranks.reduce((a, b) => a + b, 0);
    return total ? (s.ranks.reduce((sum, n, i) => sum + n * (i + 1), 0) / total).toFixed(2) : '-';
}

function renderStandings() {
    if (!state.event) return;
    const opened = new Set([...document.querySelectorAll('.standing[open]')].map(el => el.dataset.team));
    $('standings').innerHTML = rankedTeams().map(t => {
        const members = Object.values(t.members).sort((a, b) => (b.games > 0) - (a.games > 0) || b.points - a.points);
        const rows = members.map(m => `<tr><td>${esc(m.name || '名称未設定')}</td>
            <td class="num ${m.games ? pointsClass(m.points) : ''}">${m.games ? signed(m.points) : '-'}</td>
            <td class="num">${m.games}</td><td class="num">${averageRank(m)}</td><td class="num">${m.games ? m.ranks.join('-') : '-'}</td></tr>`).join('');
        return `<details class="standing" data-team="${t.id}" ${opened.has(t.id) ? 'open' : ''}>
            <summary><span class="odds-rank ${t.rank <= 3 && t.rank ? `r${t.rank}` : ''}">${t.rank ?? '-'}</span>${logoHtml(t.id)}
                <span class="odds-name">${esc(teamName(t.id))}<small>${t.games}戦</small></span>
                <span class="standing-points ${t.games ? pointsClass(t.points) : ''}">${t.games ? signed(t.points) : '記録なし'}</span></summary>
            <div class="table-responsive"><table class="bet-table"><thead><tr><th>メンバー</th><th class="num">得点</th><th class="num">対局</th><th class="num">平均順位</th><th class="num">1-2-3-4着</th></tr></thead>
                <tbody>${rows || '<tr><td colspan="5">メンバーがいません</td></tr>'}</tbody></table></div></details>`;
    }).join('');
}

function renderResult() {
    const event = state.event;
    $('result-panel').hidden = event.status !== 'settled';
    if (event.status !== 'settled') return;
    const ranks = event.result_order.map((id, i) =>
        `<div class="odds-row">${tileHtml('一二三四'[i], 'red')}${logoHtml(id)}<span class="odds-name">${esc(teamName(id))}</span></div>`).join('');
    const rows = event.result_odds.map(o => `<tr>
        <td>${BET_TYPES[o.bet_type].label}</td>
        <td>${o.special ? '的中者なし（全員に返還）' : esc(selectionLabel(o.bet_type, o.selection))}</td>
        <td class="num">${money(Math.round(o.odds * UNIT_PRICE))}</td></tr>`).join('');
    $('result-body').innerHTML = ranks + (rows
        ? `<table class="bet-table mt-3"><thead><tr><th>券種</th><th>買い目</th><th class="num">1口の払戻</th></tr></thead><tbody>${rows}</tbody></table>` : '');
}

/** 倍率の目安。全部の買い目が均等に売れた場合の倍率で、買い目の数 ÷ 的中する数 × 払戻率80% */
function guideOdds(type) {
    const { count, ordered, hits = 1 } = BET_TYPES[type];
    let lines = 1;
    for (let i = 0; i < count; i++) lines = lines * (state.event.team_ids.length - i) / (ordered ? 1 : i + 1);
    return (lines / hits * 0.8).toLocaleString('ja-JP', { maximumFractionDigits: lines / hits * 0.8 < 10 ? 1 : 0 });
}

function renderTypeTabs() {
    $('type-tabs').innerHTML = Object.entries(BET_TYPES).map(([key, t]) =>
        `<button type="button" class="type-tab" data-type="${key}" aria-pressed="${key === state.type}">${t.label.replace('進出', '<wbr>進出')}<small>約${guideOdds(key)}倍</small></button>`).join('');
    $('type-desc').textContent = BET_TYPES[state.type].desc;
}

/** 標準のselectは画像を出せないので、Bootstrapのドロップダウンでアイコン付きの選択欄を作る（同じチームは1か所だけ選べる） */
function fillTeamPicker(picker, idPrefix, labels, picks) {
    picker.querySelectorAll('.team-select').forEach(el => bootstrap.Dropdown.getInstance(el)?.dispose());
    picker.innerHTML = labels.map((label, i) => {
        const picked = picks[i];
        const options = state.event.team_ids.map(id => {
            const usedElsewhere = picks.some((p, k) => k < labels.length && k !== i && p === id);
            return `<li><button type="button" class="dropdown-item ${picked === id ? 'active' : ''}" data-slot="${i}" data-team="${id}"
                ${picked === id ? 'aria-current="true"' : ''} ${usedElsewhere ? 'disabled' : ''}>${logoHtml(id)}<span>${esc(teamName(id))}</span></button></li>`;
        }).join('');
        const clear = picked ? `<li><button type="button" class="dropdown-item" data-slot="${i}" data-team="">選択を解除</button></li>` : '';
        return `<div class="dropdown"><span class="picker-label" id="${idPrefix}-label-${i}">${label}</span>
            <button type="button" class="team-select" id="${idPrefix}-${i}" data-bs-toggle="dropdown" aria-expanded="false" aria-labelledby="${idPrefix}-label-${i} ${idPrefix}-${i}">
                ${picked ? `${logoHtml(picked)}<span>${esc(teamName(picked))}</span>` : '<span class="placeholder-text">選択してください</span>'}</button>
            <ul class="dropdown-menu team-menu">${clear}${options}</ul></div>`;
    }).join('');
}

/** 選択欄でチームが選ばれたら picks を書き換え、描き直したあとに onChange を呼ぶ */
function onTeamPick(picker, idPrefix, getPicks, onChange) {
    picker.addEventListener('click', (e) => {
        const item = e.target.closest('[data-team]');
        if (!item) return;
        const slot = Number(item.dataset.slot);
        getPicks()[slot] = item.dataset.team;
        onChange();
        $(`${idPrefix}-${slot}`)?.focus();
    });
}

const isBox = () => state.box && BET_TYPES[state.type].count > 1;

/** ボックスで買う組み合わせの数 */
function boxLines(type, teams) {
    const { count, ordered } = BET_TYPES[type];
    let lines = 1;
    for (let i = 0; i < count; i++) lines *= (teams - i) / (ordered ? 1 : i + 1);
    return Math.round(lines);
}

function renderPicker() {
    const { count, ordered } = BET_TYPES[state.type];
    const picker = $('picker');
    const box = isBox();
    picker.hidden = $('mode-tabs').hidden = count === 1 || !isOpen();
    picker.style.display = picker.hidden ? 'none' : '';
    if (picker.hidden) return;
    document.querySelectorAll('[data-mode]').forEach(el => el.setAttribute('aria-pressed', String((el.dataset.mode === 'box') === box)));
    picker.classList.toggle('two', count % 2 === 0 && !box);
    picker.classList.toggle('box', box);
    if (box) {
        picker.querySelectorAll('.team-select').forEach(el => bootstrap.Dropdown.getInstance(el)?.dispose());
        state.boxTeams = state.boxTeams.filter(id => state.event.team_ids.includes(id)); // 対象から外れたチームは選択を消す
        const full = state.boxTeams.length >= BOX_MAX_TEAMS;
        picker.innerHTML = `<p class="muted mb-0">${count}〜${BOX_MAX_TEAMS}チームを選ぶと、${ordered ? '順位も含めた' : ''}全部の組み合わせをまとめて買えます。</p>`
            + state.event.team_ids.map(id => {
                const picked = state.boxTeams.includes(id);
                return `<button type="button" class="box-team" id="box-${id}" data-box-team="${id}" aria-pressed="${picked}" ${full && !picked ? 'disabled' : ''}>${logoHtml(id)}<span>${esc(teamName(id))}</span></button>`;
            }).join('');
        return;
    }
    fillTeamPicker(picker, 'pick', Array.from({ length: count }, (_, i) => (ordered ? `${i + 1}位` : `${i + 1}チーム目`)), state.picks);
}

// ===== 収支の試算 =====

function renderSimPicker() {
    // 対象から外れたチームは選択を消す
    state.sim.picks = state.sim.picks.map(id => (state.event.team_ids.includes(id) ? id : ''));
    fillTeamPicker($('sim-picker'), 'sim', ['1位', '2位', '3位', '4位'], state.sim.picks);
}

/** 選んだ順位での払い戻しをサーバーに問い合わせる（精算と同じ計算。続けて呼ばれたら最後の結果だけを使う） */
async function updateSimulation() {
    const sim = state.sim;
    const requestNo = ++sim.requestNo;
    if (state.event?.status !== 'open' || !state.myBets.length || !sim.picks.every(Boolean)) {
        sim.result = null;
        sim.error = '';
        renderSimResult();
        return;
    }
    const { data, error } = await supabaseClient.rpc('mahjong_bet_simulate', {
        p_event_id: state.event.id, p_discord_user_id: state.userId, p_result_order: sim.picks,
    });
    if (requestNo !== sim.requestNo) return;
    if (error) console.error('収支の試算エラー:', error);
    sim.result = !error && data.ok ? data.bets : null;
    sim.error = error ? '試算できませんでした。時間をおいて試してください。' : (data.error || '');
    renderSimResult();
}

const SIM_OUTCOMES = { hit: '的中', refund: '返金', miss: 'はずれ' };

function renderSimResult() {
    const { picks, result, error } = state.sim;
    const box = $('sim-result');
    if (!state.myBets.length) {
        box.innerHTML = '<p class="muted mb-0">購入すると、ここで収支を試算できます。</p>';
        return;
    }
    if (error || !result) {
        box.innerHTML = `<p class="muted mb-0">${esc(error || (picks.every(Boolean) ? '計算中...' : '1位から4位のチームを選んでください。'))}</p>`;
        return;
    }
    const spent = result.reduce((s, b) => s + b.units * UNIT_PRICE, 0);
    const paid = result.reduce((s, b) => s + b.payout, 0);
    const types = Object.keys(BET_TYPES);
    // ボックスを買うと外れが大量に並ぶので、4件以上の外れは券種ごとに1行にまとめる
    const misses = types.map(type => result.filter(b => b.bet_type === type && b.outcome === 'miss')).filter(list => list.length > 3);
    const missRows = misses.map(list => {
        const loss = -list.reduce((s, b) => s + b.units * UNIT_PRICE, 0);
        return `<tr><td>${BET_TYPES[list[0].bet_type].label}<br><small>はずれた${list.length}通り</small></td>
            <td class="sim-outcome">${SIM_OUTCOMES.miss}</td><td class="num">0</td><td class="num minus">${signed(loss)}</td></tr>`;
    }).join('');
    const collapsed = new Set(misses.flat());
    const rows = result.filter(b => !collapsed.has(b)).sort((a, b) => b.payout - a.payout || types.indexOf(a.bet_type) - types.indexOf(b.bet_type)).map(b => {
        const profit = b.payout - b.units * UNIT_PRICE;
        return `<tr><td>${BET_TYPES[b.bet_type].label}<br><small>${esc(selectionLabel(b.bet_type, b.selection))}</small></td>
            <td class="sim-outcome ${b.outcome === 'hit' ? 'hit' : ''}">${SIM_OUTCOMES[b.outcome]}</td>
            <td class="num">${money(b.payout)}</td><td class="num ${pointsClass(profit)}">${signed(profit)}</td></tr>`;
    }).join('');
    box.innerHTML = `<div class="sim-total"><span>${paid >= spent ? 'この結果なら' : 'この結果だと'}</span>
            <strong class="${pointsClass(paid - spent)}">${signed(paid - spent)} マネー</strong>
            <small>購入額 ${money(spent)} ／ 払い戻し ${money(paid)}</small></div>
        <div class="table-responsive"><table class="bet-table"><thead><tr><th>買い目</th><th>結果</th><th class="num">払い戻し</th><th class="num">収支</th></tr></thead><tbody>${rows}${missRows}</tbody></table></div>`;
}

/** 購入欄で選択中の内容。選び終わっていなければ null */
function currentOrder() {
    const { count } = BET_TYPES[state.type];
    if (isBox()) {
        const teams = state.boxTeams;
        return teams.length >= count ? { teams, box: true, lines: boxLines(state.type, teams.length) } : null;
    }
    const teams = state.picks.slice(0, count);
    return teams.every(Boolean) ? { teams, box: false, lines: 1 } : null;
}

const orderLabel = (type, order) => (order.box ? `${order.teams.map(teamName).join(' ・ ')}（${order.lines}通り）` : selectionLabel(type, order.teams));

function standingNote(t) {
    return t?.games ? `<small>現在${t.rank}位 <span class="${pointsClass(t.points)}">${signed(t.points)}</span></small>` : '<small>記録なし</small>';
}

function renderOdds() {
    const type = state.type;
    const odds = state.odds[type] || new Map();
    const single = BET_TYPES[type].count === 1;
    // 単勝・複勝は全チーム、組み合わせの券種は購入のある買い目だけを、人気順と倍率の高い順に並べる
    const byRank = (a, b) => (a[1] ?? Infinity) - (b[1] ?? Infinity) || 0;
    const bought = [...odds].map(([key, o]) => [key, o.rank, o.max]).sort((a, b) => a[0].localeCompare(b[0])); // 同じ順位の並びを固定する
    const popular = single ? state.event.team_ids.map(id => [id, odds.get(id)?.rank]).sort(byRank) : [...bought].sort(byRank).slice(0, TOP_COUNT);
    // 高倍率は、必ず一番高くなる未購入の買い目から出す。足りないときと締切後は、購入のある買い目を倍率の高い順に出す
    loadUnboughtOdds(type).then(loaded => { if (loaded && type === state.type) renderOdds(); });
    const unbought = single ? null : state.unboughtOdds[type];
    const unboughtCount = unbought?.size ? unboughtKeys(type).length : 0;
    const highest = single ? [] : [...(unbought?.keys() || [])].map(key => [key])
        .concat(bought.map(([key, , max]) => [key, 1 + unboughtCount + bought.filter(b => b[2] > max).length]).sort(byRank)).slice(0, TOP_COUNT);
    const order = currentOrder();
    const selectedKey = order && !order.box ? normalize(type, order.teams).join() : null;
    const open = isOpen();

    const standings = single ? new Map(rankedTeams().map(t => [t.id, t])) : null;
    const rowHtml = ([key, rank]) => {
        const ids = key.split(',');
        // 前回の表示からオッズが動いた買い目を光らせる
        const current = getOdds(type, ids);
        const first = !current && open && (single ? state.firstOdds[type] : unbought?.get(key)); // 購入がなければ、1口買ったときの予想を出す
        const text = oddsText(current || first);
        const oddsKey = `${type}:${key}`;
        if (shownOdds.has(oddsKey) && shownOdds.get(oddsKey) !== text) flashUntil.set(oddsKey, Date.now() + 1200);
        const changed = flashUntil.get(oddsKey) > Date.now();
        shownOdds.set(oddsKey, text);
        const inner = `<span class="odds-rank ${rank <= 3 ? `r${rank}` : ''}">${rank ?? '-'}</span>${single ? logoHtml(ids[0]) : ''}
            <span class="odds-name">${esc(selectionLabel(type, ids))}${single ? standingNote(standings.get(ids[0])) : ''}</span>
            <span class="odds-value ${changed ? 'changed' : ''} ${first ? 'first' : ''}">${first ? '<small>1口買うと</small>' : ''}${text}</span>`;
        return open
            ? `<button type="button" class="odds-row" data-key="${key}" aria-pressed="${key === selectedKey}">${inner}</button>`
            : `<div class="odds-row">${inner}</div>`;
    };
    const listHtml = (title, note, entries) => `<h3 class="odds-heading">${title}<small>${note}</small></h3>${entries.map(rowHtml).join('')}`;
    $('odds-list').innerHTML = single ? popular.map(rowHtml).join('')
        : bought.length ? listHtml('人気', `上位${TOP_COUNT}`, popular)
            + listHtml('高倍率', unboughtCount >= TOP_COUNT ? 'まだ誰も買っていない買い目' : `上位${TOP_COUNT}`, highest)
            : '<p class="muted">まだ購入がありません。</p>';
    renderBuyBox();
    updatePreview();
}

function getUnits() {
    const n = Number($('buy-units').value);
    return Number.isInteger(n) && n >= 1 && n <= 10000 ? n : null;
}

function renderBuyBox() {
    const order = currentOrder();
    const box = isBox();
    const units = getUnits();
    const cost = (units || 0) * (order?.lines || 1) * UNIT_PRICE;
    $('buy-selection').textContent = order ? orderLabel(state.type, order) : '未選択';
    $('buy-odds-line').hidden = box; // ボックスは買い目ごとに違うので、予想オッズだけを出す
    $('buy-odds').textContent = !order || box ? '---' : oddsText(getOdds(state.type, order.teams)).replace('---', 'まだ購入がありません');
    $('buy-units-label').textContent = box ? '各' : '口数';

    const button = $('buy-button');
    const problem = state.buying ? '購入しています...'
        : !order ? (box ? `${BET_TYPES[state.type].count}チーム以上を選んでください` : 'チームを選んでください')
            : !units ? '口数は1〜10,000で入力してください'
                : cost > state.coins ? 'マネーが不足しています' : null;
    button.disabled = !!problem;
    button.textContent = problem || `${order.box ? `${order.lines}通り×` : ''}${money(units)}口（${money(cost)}マネー）を購入`;
}

/** ボックスで買った分を1件にまとめる */
function groupBets(bets) {
    const groups = new Map();
    bets.forEach(b => {
        const key = b.box_id || b.id;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(b);
    });
    return [...groups.values()];
}

const lineOddsText = (b) => (state.event.status !== 'open' ? `${money(b.payout)}` : oddsText(getOdds(b.bet_type, b.selection)));

/** 購入1件分の [券種, 買い目, 口数] のセル。ボックスは開くと全部の買い目が見られる */
function betCells(group) {
    const [b] = group;
    if (!b.box_id) {
        return `<td class="bet-type">${BET_TYPES[b.bet_type].label}</td><td>${esc(selectionLabel(b.bet_type, b.selection))}</td><td class="num">${money(b.units)}口</td>`;
    }
    const teams = [...new Set(group.flatMap(x => x.selection))];
    const lines = group.map(x => `<li><span>${esc(selectionLabel(x.bet_type, x.selection))}</span><span class="${x.payout > 0 && state.event.status !== 'open' ? 'hit' : ''}">${lineOddsText(x)}</span></li>`).join('');
    return `<td class="bet-type">${BET_TYPES[b.bet_type].label}<br><small>ボックス</small></td>
        <td>${esc(teams.map(teamName).join(' ・ '))}<details class="box-lines" data-box="${b.box_id}"><summary>${group.length}通りを見る</summary><ul>${lines}</ul></details></td>
        <td class="num">各${money(b.units)}口</td>`;
}

/** 購入のまとまり全体でのオッズの幅 */
function groupOdds(group) {
    const odds = group.map(b => getOdds(b.bet_type, b.selection)).filter(Boolean);
    return odds.length ? [Math.min(...odds.map(o => o[0])), Math.max(...odds.map(o => o[1]))] : null;
}

/** 一覧を作り直しても、開いていたボックスは開いたままにする */
function setBetTable(el, html) {
    const opened = new Set([...el.querySelectorAll('.box-lines[open]')].map(d => d.dataset.box));
    el.innerHTML = html;
    el.querySelectorAll('.box-lines').forEach(d => { d.open = opened.has(d.dataset.box); });
}

function renderMyBets() {
    if (!state.myBets.length) {
        $('my-bets').innerHTML = '<p class="muted mb-0">まだ購入していません。</p>';
        return;
    }
    const finished = state.event.status !== 'open';
    const rows = groupBets(state.myBets).map(group => {
        const payout = group.reduce((s, b) => s + (b.payout || 0), 0);
        return `<tr>${betCells(group)}<td class="num ${finished && payout > 0 ? 'hit' : ''}">${finished ? money(payout) : oddsText(groupOdds(group))}</td></tr>`;
    }).join('');
    const spent = state.myBets.reduce((s, b) => s + b.amount, 0);
    const paid = state.myBets.reduce((s, b) => s + (b.payout || 0), 0);
    setBetTable($('my-bets'), `<p>購入額 <strong>${money(spent)}</strong> マネー${finished ? `、払い戻し <strong>${money(paid)}</strong> マネー` : ''}</p>
        <table class="bet-table"><thead><tr><th>券種</th><th>買い目</th><th class="num">口数</th><th class="num">${finished ? '払い戻し' : 'オッズ'}</th></tr></thead><tbody>${rows}</tbody></table>`);
}

// ===== 操作 =====

/** RPCを呼び、失敗したらメッセージを出して null を返す */
async function callRpc(name, params) {
    const { data, error } = await supabaseClient.rpc(name, params);
    if (error || !data?.ok) {
        console.error(name, error || data);
        showNotice(data?.error || '通信に失敗しました。ページを再読み込みして確認してください。', 'error');
        return null;
    }
    return data;
}

async function buy() {
    const order = currentOrder();
    const units = getUnits();
    if (state.buying || !order || !units) return;
    const type = state.type;
    const label = `${BET_TYPES[type].label}${order.box ? 'ボックス' : ''}「${orderLabel(type, order)}」を${order.box ? '各' : ''}${money(units)}口（合計${money(units * order.lines * UNIT_PRICE)}マネー）`;
    if (!confirm(`${label}購入しますか？\n購入後の取り消しはできません。`)) return;

    state.buying = true;
    renderBuyBox();
    try {
        const result = await callRpc('mahjong_bet_place', {
            p_discord_user_id: state.userId, p_event_id: state.event.id,
            p_bet_type: type, p_selection: order.teams, p_units: units, p_box: order.box,
        });
        if (result) {
            showNotice(`${label}購入しました。`, 'success');
            celebrate(60);
            state.picks = ['', '', '', ''];
            state.boxTeams = [];
            $('buy-units').value = 1;
        }
    } finally {
        state.buying = false;
        await refresh();
    }
}

/** 成績を取り直す。失敗しても購入はできるようにする */
async function refreshStandings() {
    try {
        await loadStandings();
        renderStandings();
    } catch (err) {
        console.error('成績の取得エラー:', err);
        $('standings').innerHTML = '<p class="muted mb-0">成績を取得できませんでした。</p>';
    }
}

/** 最新の状態に更新する。更新中にまた呼ばれたら、終わったあとにもう一度取り直す（古い結果で上書きしない） */
let refreshing = null;
let refreshAgain = false;
function refresh() {
    refreshAgain = true;
    refreshing ||= (async () => {
        while (refreshAgain) {
            refreshAgain = false;
            const before = `${state.event?.id}:${state.event?.status}`;
            try {
                await loadBetData();
                render();
                if (before !== `${state.event?.id}:${state.event?.status}`) {
                    celebrateWin();
                    renderStandings();
                    await renderAdmin();
                } else if ($('admin-bets')) {
                    await renderAdminBets();
                }
            } catch (err) {
                console.error('リーグ戦予想の更新エラー:', err);
                if (state.event) renderBuyBox();
            }
        }
        refreshing = null;
    })();
    return refreshing;
}

/** 誰かの購入や、管理者による開始・確定・中止を受け取って、すぐに画面を更新する */
function subscribeUpdates() {
    supabaseClient.channel('mahjong-bet-events')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'mahjong_bet_events' }, () => refresh())
        .subscribe((status, err) => {
            if (status === 'SUBSCRIBED') refresh(); // 接続前や切断中の変化を取りこぼさない
            else if (err) console.warn('リアルタイム更新の接続エラー:', status, err);
        });
}

// ===== 管理者 =====

function teamChecksHtml(checkedIds) {
    const teams = state.teams.filter(t => new Date(t.created_at) >= THIRD_TEAMS_FROM || checkedIds.includes(t.id));
    return `<div class="team-checks">${teams.map(t => `<label><input type="checkbox" class="team-check" value="${t.id}" ${checkedIds.includes(t.id) ? 'checked' : ''}>
        ${esc(t.team_name)} <span class="muted">(${state.memberCounts[t.id] || 0}人)</span></label>`).join('')}</div>`;
}

const checkedTeamIds = () => [...document.querySelectorAll('.team-check:checked')].map(el => el.value);

async function renderAdmin() {
    if (!state.isAdmin) return;
    $('admin-panel').hidden = false;
    const event = state.event;

    if (!event || event.status !== 'open') {
        const defaults = state.teams.filter(t => new Date(t.created_at) >= THIRD_TEAMS_FROM && state.memberCounts[t.id]).map(t => t.id);
        $('admin-body').innerHTML = `
            <label class="form-label" for="admin-title">タイトル</label>
            <input class="form-control mb-3" id="admin-title" maxlength="60" value="${DEFAULT_TITLE}">
            <label class="form-label" for="admin-close">締切（日本時間）</label>
            <input type="datetime-local" class="form-control mb-1" id="admin-close" value="${DEFAULT_CLOSES_AT}">
            <p class="muted">この時刻になると自動で締め切り、倍率が確定します。受付の開始後は変更できません。</p>
            <div class="fw-bold">対象チーム</div>${teamChecksHtml(defaults)}
            <button type="button" class="btn btn-success" data-admin="open">予想の受付を開始</button>`;
        return;
    }

    const open = isOpen();
    const options = '<option value="">選択してください</option>' + event.team_ids.map(id => `<option value="${id}">${esc(teamName(id))}</option>`).join('');
    $('admin-body').innerHTML = (open
        ? `<div class="fw-bold">対象チーム</div>
            <p class="muted mb-0">すでに購入されているチームは外せません。</p>${teamChecksHtml(event.team_ids)}
            <button type="button" class="btn btn-success" data-admin="teams">対象チームを更新</button>
            <p class="muted mt-3">結果は締切のあとに確定できます。</p>`
        : `<div class="fw-bold mb-2">リーグ戦の最終順位</div>
            <div class="picker two">${[1, 2, 3, 4].map(n => `<div><label for="result-${n}">${n}位</label><select class="form-select" id="result-${n}">${options}</select></div>`).join('')}</div>
            <button type="button" class="btn btn-success" data-admin="settle">結果を確定して払い戻す</button>`)
        + ` <button type="button" class="btn btn-outline-danger" data-admin="cancel">中止して全額返金</button>
            <div class="mt-4 fw-bold">全員の購入状況</div><div id="admin-bets" class="table-responsive"></div>`;
    await renderAdminBets();
}

async function renderAdminBets() {
    try {
        const bets = await fetchAll(() => supabaseClient.from('mahjong_bets').select('*')
            .eq('event_id', state.event.id).order('created_at', { ascending: false }).order('id'));
        const ids = [...new Set(bets.map(b => b.discord_user_id))];
        const { data: profiles, error } = await supabaseClient.from('profiles')
            .select('discord_user_id, account_name').in('discord_user_id', ids);
        if (error) throw error;
        const names = Object.fromEntries(profiles.map(p => [p.discord_user_id, p.account_name]));
        setBetTable($('admin-bets'), bets.length
            ? `<table class="bet-table"><thead><tr><th>購入者</th><th>券種</th><th>買い目</th><th class="num">口数</th></tr></thead><tbody>${groupBets(bets).map(group =>
                `<tr><td>${esc(names[group[0].discord_user_id] || group[0].discord_user_id)}</td>${betCells(group)}</tr>`).join('')}</tbody></table>`
            : '<p class="muted">まだ購入がありません。</p>');
    } catch (err) {
        console.error('購入状況の取得エラー:', err);
        $('admin-bets').textContent = '購入状況を取得できませんでした。';
    }
}

async function handleAdmin(action) {
    let result = null;
    if (action === 'open') {
        const closes = new Date(`${$('admin-close').value}:00+09:00`);
        if (isNaN(closes)) return showNotice('締切を入力してください', 'warning');
        const ids = checkedTeamIds();
        if (!confirm(`${ids.length}チームで受付を開始しますか？\n締切: ${formatClose(closes.toISOString())}`)) return;
        result = await callRpc('mahjong_bet_open_event', {
            p_title: $('admin-title').value, p_team_ids: ids, p_closes_at: closes.toISOString(),
        });
    } else if (action === 'teams') {
        result = await callRpc('mahjong_bet_update_teams', { p_event_id: state.event.id, p_team_ids: checkedTeamIds() });
    } else if (action === 'settle') {
        const order = [1, 2, 3, 4].map(n => $(`result-${n}`).value);
        if (order.some(v => !v) || new Set(order).size !== 4) return showNotice('1位〜4位に別々のチームを選んでください', 'warning');
        if (!confirm(`次の結果で確定し、払い戻しますか？\n${order.map((id, i) => `${i + 1}位: ${teamName(id)}`).join('\n')}\n\n確定後の変更はできません。`)) return;
        result = await callRpc('mahjong_bet_settle', { p_event_id: state.event.id, p_result_order: order });
    } else if (action === 'cancel') {
        if (!confirm('この予想を中止し、全員に全額を返金しますか？\n中止後は元に戻せません。')) return;
        result = await callRpc('mahjong_bet_cancel_event', { p_event_id: state.event.id });
    }
    if (!result) return;
    showNotice({ open: '受付を開始しました。', teams: '対象チームを更新しました。', settle: '結果を確定し、払い戻しました。', cancel: '中止し、全額を返金しました。' }[action], 'success');
    await refresh();
    renderStandings(); // 対象チームが変わったときのため
    await renderAdmin();
}

// ===== 初期化 =====

document.addEventListener('DOMContentLoaded', async () => {
    setupDecorations();
    $('type-tabs').addEventListener('click', (e) => {
        const type = e.target.closest('[data-type]')?.dataset.type;
        if (!type) return;
        state.type = type;
        state.picks = ['', '', '', '']; // ボックスで選んだチームは、券種を変えても残す
        renderTypeTabs();
        renderPicker();
        renderOdds();
    });
    onTeamPick($('picker'), 'pick', () => state.picks, () => { renderPicker(); renderOdds(); });
    $('mode-tabs').addEventListener('click', (e) => {
        const mode = e.target.closest('[data-mode]')?.dataset.mode;
        if (!mode) return;
        state.box = mode === 'box';
        renderPicker();
        renderOdds();
    });
    $('picker').addEventListener('click', (e) => {
        const id = e.target.closest('[data-box-team]')?.dataset.boxTeam;
        if (!id) return;
        state.boxTeams = state.boxTeams.includes(id) ? state.boxTeams.filter(t => t !== id) : [...state.boxTeams, id];
        renderPicker();
        renderOdds();
        $(`box-${id}`)?.focus();
    });
    onTeamPick($('sim-picker'), 'sim', () => state.sim.picks, () => {
        state.sim.result = null;
        renderSimPicker();
        renderSimResult();
        updateSimulation();
    });
    $('odds-list').addEventListener('click', (e) => {
        const key = e.target.closest('[data-key]')?.dataset.key;
        if (!key) return;
        const ids = key.split(',');
        state.picks = [0, 1, 2, 3].map(i => ids[i] || '');
        state.box = false; // 一覧から選んだら、その1点を買う画面に戻す
        renderPicker();
        renderOdds();
    });
    $('buy-units').addEventListener('input', () => { renderBuyBox(); updatePreview(); });
    $('buy-box').addEventListener('click', (e) => {
        const add = Number(e.target.dataset.add);
        if (!add) return;
        $('buy-units').value = Math.min(10000, (getUnits() || 0) + add);
        renderBuyBox();
        updatePreview();
    });
    $('buy-button').addEventListener('click', buy);
    $('admin-body').addEventListener('click', async (e) => {
        const button = e.target.closest('[data-admin]');
        if (!button) return;
        button.disabled = true;
        await handleAdmin(button.dataset.admin);
        button.disabled = false;
    });

    try {
        state.userId = await getEffectiveUserId();
        if (!state.userId) return; // 未ログインは auth-guard.js がログイン画面へ移動させる
        state.isAdmin = await isCurrentUserAdmin();
        await Promise.all([loadTeams(), loadBetData()]);
        await refreshStandings();
        render();
        celebrateWin();
        await renderAdmin();
    } catch (err) {
        console.error('リーグ戦予想の読み込みエラー:', err);
        $('message-panel').textContent = '読み込みに失敗しました。時間をおいて再読み込みしてください。';
        return;
    }

    subscribeUpdates();
    setInterval(() => { if (isOpen() && !document.hidden) refresh(); }, REFRESH_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshStandings().then(refresh); });
    // 締切になったら、その場で受付終了の表示に切り替える
    setInterval(async () => {
        if (!state.wasOpen || isOpen()) return;
        state.wasOpen = false;
        await refresh();
        await renderAdmin();
    }, 1000);
});
