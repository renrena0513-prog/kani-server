// チーム管理画面（参加中）の成績。チーム全体とメンバーごとの成績・グラフ・対局記録を表示する
const TeamStats = (() => {
    const TOURNAMENT = '第三回麻雀大会'; // この大会のチーム戦だけを集計する
    const AVATAR = 'https://cdn.discordapp.com/embed/avatars/0.png';
    // 暗い背景用の色。チーム戦グラフ（js/mahjong-team-graph.js）と同じ並びで、隣どうしが色覚によらず見分けられるので順番を変えない
    const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
    const TEAM_COLOR = '#f6f1ff';
    const PER_PAGE = 10;
    const TOP = 16, BOTTOM = 28, RIGHT = 46;

    const state = { member: 'all', length: 'all', measure: 'points', view: 'match', compare: 'total', sort: 'new', page: 1, at: null };
    let team = null, records = [], members = [], teams = new Map(), profiles = new Map(), tables = new Map();
    let chart = null, geometry = null;

    const $ = (id) => document.getElementById(id);
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    const signed = (v, digits = 0) => {
        const n = Number(v.toFixed(digits)) || 0; // -0 を 0 にする
        return (n > 0 ? '+' : '') + n.toLocaleString('ja-JP', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    };
    const signedScore = (v) => signed(v, 1);
    const percent = (v) => `${v.toFixed(1)}%`;
    const plain = (v) => v.toLocaleString('ja-JP');
    const tone = (v) => (v > 0 ? 'act-plus' : v < 0 ? 'act-minus' : '');
    const pointsOf = (r) => (r.raw_points == null ? 0 : Number(r.raw_points) - 25000); // 得点は持ち点からの差分。この大会は四麻だけ
    const scoreOf = (r) => Number(r.final_score || 0);
    const teamKey = (r) => r.team_id || (r.team_name ? `name:${r.team_name}` : ''); // 同名のチームがありうるのでIDで区別する
    const playerKey = (r) => r.discord_user_id || r.account_name || '';
    const teamName = (r) => teams.get(teamKey(r))?.team_name || r.team_name || '';
    const playerName = (r) => profiles.get(r.discord_user_id)?.account_name || r.account_name || '不明';
    const dayKey = (time) => new Date(time).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
    const dayText = (key) => `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
    const timeText = (time) => new Date(time).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
    const avatarHtml = (url) => `<img class="tm-avatar" src="${esc(url || AVATAR)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${AVATAR}'">`;
    const logoHtml = (key, name) => {
        const url = teams.get(key)?.logo_badge?.image_url;
        return url ? `<img class="tm-logo" src="${esc(url)}" alt="" loading="lazy" onerror="this.remove()">` : `<span class="tm-logo tm-nologo">${esc([...name][0] || '?')}</span>`;
    };

    /** 指標の一覧。key はランキング画面の指標名、asc は小さいほど上位、signed はプラスとマイナスで色を変える */
    const METRICS = {
        total: { label: '合計得点', key: 'total_points', signed: true, format: signed },
        scoreTotal: { label: '合計スコア', key: 'all', signed: true, format: signedScore },
        avg: { label: '平均得点', key: 'avg_points', signed: true, format: signed },
        max: { label: '最大得点', key: 'max_points', signed: true, format: signed },
        scoreAvg: { label: '平均スコア', key: 'avg_score', signed: true, format: signedScore },
        scoreMax: { label: '最大スコア', key: 'max_score', signed: true, format: signedScore },
        avgRank: { label: '平均順位', key: 'avg_rank', asc: true, format: v => v.toFixed(2) },
        topRate: { label: 'トップ率', key: 'top', format: percent },
        avoidRate: { label: 'ラス回避', key: 'avoid', format: percent },
        winRate: { label: '和了率', key: 'win', format: percent },
        dealRate: { label: '放銃率', key: 'deal', asc: true, format: percent },
        skill: { label: 'バランス雀力', key: 'skill', signed: true, format: percent },
        games: { label: '試合数', key: 'match_count', format: plain },
        hands: { label: '局数', format: plain }
    };

    // ---------- データ ----------
    async function fetchAll(table, columns, filter) {
        const rows = [];
        for (let from = 0; ; from += 1000) {
            const { data, error } = await filter(supabaseClient.from(table).select(columns)).range(from, from + 999);
            if (error) throw error;
            rows.push(...(data || []));
            if (!data || data.length < 1000) return rows;
        }
    }

    function aggregate(rows) {
        const sum = (fn) => rows.reduce((total, r) => total + fn(r), 0);
        const per = (value, count) => (count > 0 ? value / count : 0);
        const games = rows.length;
        const places = [1, 2, 3, 4].map(n => rows.filter(r => Number(r.rank) === n).length);
        const hands = sum(r => Number(r.hand_count || 0)), wins = sum(r => Number(r.win_count || 0)), deals = sum(r => Number(r.deal_in_count || 0));
        const total = sum(pointsOf), scoreTotal = sum(scoreOf);
        return {
            games, hands, places, total, scoreTotal,
            avg: per(total, games), scoreAvg: per(scoreTotal, games),
            max: games ? Math.max(...rows.map(pointsOf)) : 0, scoreMax: games ? Math.max(...rows.map(scoreOf)) : 0,
            avgRank: per(places.reduce((s, n, i) => s + n * (i + 1), 0), games),
            topRate: per(places[0], games) * 100, avoidRate: games ? (1 - places[3] / games) * 100 : 0,
            winRate: per(wins, hands) * 100, dealRate: per(deals, hands) * 100, skill: per(wins - deals, hands) * 100
        };
    }

    const inLength = (r) => state.length === 'all' || r.game_type === state.length;
    const teamRows = () => records.filter(r => teamKey(r) === team.id && inLength(r));
    const selectedRows = () => teamRows().filter(r => state.member === 'all' || playerKey(r) === state.member);

    /** keyOf ごとの成績。順位を出すときに使う */
    function statsBy(rows, keyOf) {
        const groups = new Map();
        rows.forEach(r => {
            const key = keyOf(r);
            if (key) groups.set(key, [...(groups.get(key) || []), r]);
        });
        return new Map([...groups].map(([key, list]) => [key, aggregate(list)]));
    }

    /** 順位。同じ値なら同じ順位にする */
    function rankOf(metric, key, stats) {
        const mine = stats.get(key);
        if (!mine) return null;
        const better = [...stats.values()].filter(s => (METRICS[metric].asc ? s[metric] < mine[metric] : s[metric] > mine[metric])).length;
        return { rank: better + 1, total: stats.size };
    }

    /** いまのメンバーに、記録だけが残っている元メンバーを足す。色は人ごとに固定し、成績や絞り込みで変えない */
    function buildMembers(roster) {
        members = roster.map(p => ({ id: p.discord_user_id, name: p.account_name || '名称未設定', avatar: p.avatar_url, profile: p }));
        records.filter(r => teamKey(r) === team.id).forEach(r => {
            const id = playerKey(r);
            if (!members.some(m => m.id === id)) members.push({ id, name: playerName(r), avatar: profiles.get(id)?.avatar_url, left: true });
        });
        [...members].sort((a, b) => String(a.id).localeCompare(String(b.id))).forEach((m, i) => { m.color = COLORS[i % COLORS.length]; m.dash = i < COLORS.length ? '' : '7 5'; });
    }

    // ---------- 絞り込み（成績と対局記録の両方に同じものがあり、どちらで変えても両方に効く） ----------
    function renderFilters() {
        const lengths = [['all', 'すべて'], ['半荘戦', '半荘'], ['東風戦', '東風']];
        document.querySelectorAll('[data-tm-filter]').forEach(box => {
            const chips = box.dataset.tmFilter === 'length' ? '' : `<div class="tm-chips" role="group" aria-label="メンバー">
                <button type="button" class="tm-chip" data-member="all" aria-pressed="${state.member === 'all'}">${logoHtml(team.id, team.team_name)}<span>チーム全体</span></button>
                ${members.map(m => `<button type="button" class="tm-chip" data-member="${esc(m.id)}" aria-pressed="${state.member === m.id}">${avatarHtml(m.avatar)}<span>${esc(m.name)}</span></button>`).join('')}
            </div>`;
            box.innerHTML = `${chips}<div class="mh-seg" role="group" aria-label="対局の長さ">${lengths.map(([v, label]) => `<button type="button" data-set="length" data-value="${v}" aria-pressed="${state.length === v}">${label}</button>`).join('')}</div>`;
        });
    }

    // ---------- 左のチーム情報（絞り込みに関係なく、全試合の成績） ----------
    function renderSummary() {
        const stats = statsBy(records, teamKey);
        const mine = stats.get(team.id) || aggregate([]);
        const place = rankOf('total', team.id, stats);
        $('tm-rank').textContent = place ? `第三回 ${place.rank}位 ／ ${place.total}チーム` : '第三回 まだ記録がありません';
        $('tm-total').textContent = mine.games ? signed(mine.total) : '―';
        $('tm-score').textContent = mine.games ? signedScore(mine.scoreTotal) : '―';
        $('tm-games').textContent = `${mine.games}試合`;
    }

    // ---------- 成績 ----------
    function renderStats() {
        const rows = selectedRows();
        const empty = rows.length === 0;
        $('tm-stats').hidden = empty;
        $('tm-empty').hidden = !empty;
        if (empty) return;

        const isTeam = state.member === 'all';
        // チーム全体は全チームの中、メンバーはチーム内での順位を出す
        const stats = isTeam ? statsBy(records.filter(inLength), teamKey) : statsBy(teamRows(), playerKey);
        const key = isTeam ? team.id : state.member;
        const me = stats.get(key);
        const metric = (name, className = 'mj-tile') => {
            const m = METRICS[name];
            const { rank, total } = rankOf(name, key, stats);
            const color = !m.signed || !me[name] ? '' : me[name] > 0 ? 'is-plus' : 'is-minus';
            const classes = `${className} ${rank <= 3 && total > 1 ? `is-rank${rank}` : ''}`;
            const inner = `<span class="mj-label">${m.label}</span><span class="mj-value ${color}">${m.format(me[name])}</span><span class="mj-rank"><b>${rank}</b>/${total}位</span>`;
            // ランキング画面に同じ条件の順位表があるときだけリンクにする
            if (!isTeam || !m.key || state.length !== 'all') return `<div class="${classes}">${inner}</div>`;
            const query = new URLSearchParams({ tournament: TOURNAMENT, main: 'team', sub: m.key });
            return `<a class="${classes}" href="../index.html?${esc(query)}#rank-team-${encodeURIComponent(team.id)}">${inner}</a>`;
        };
        const group = (title, columns, names) => `<section class="mj-group"><h3 class="mj-heading">${title}</h3><div class="mj-tiles mj-cols-${columns}">${names.map(n => metric(n)).join('')}</div></section>`;

        $('tm-scope').textContent = isTeam ? '順位は全チームの中での順位です' : `${members.find(m => m.id === key)?.name || ''} の成績。順位はチーム内での順位です`;
        $('tm-hero').innerHTML = `<div class="mj-hero-main">${metric('total', 'mj-total')}${metric('scoreTotal', 'mj-total mj-total-sub')}</div>
            <div class="mj-places" role="group" aria-label="着順の内訳">${me.places.map((count, i) => {
                const rate = count / me.games * 100;
                return `<div class="mj-place mj-place${i + 1}"><span>${i + 1}着</span><span class="mj-place-track"><span class="mj-place-bar" style="width:${rate.toFixed(1)}%"></span></span><span class="mj-place-num">${count}回<small>${rate.toFixed(0)}%</small></span></div>`;
            }).join('')}</div>`;
        $('tm-tiles').innerHTML = group('得点とスコア', 4, ['avg', 'max', 'scoreAvg', 'scoreMax'])
            + group('着順', 3, ['avgRank', 'topRate', 'avoidRate'])
            + group('打ち筋', 3, ['winRate', 'dealRate', 'skill'])
            + group('対局数', 2, ['games', 'hands'])
            + matchupHtml(rows);
        renderChart();
    }

    /** 同じ卓で打った相手チームごとの得点差 */
    function matchupHtml(rows) {
        const rivals = new Map();
        rows.forEach(mine => (tables.get(mine.match_id) || []).forEach(r => {
            const key = teamKey(r);
            if (!key || key === team.id) return;
            if (!rivals.has(key)) rivals.set(key, { key, name: teamName(r), games: 0, points: 0, score: 0 });
            const rival = rivals.get(key);
            rival.games++;
            rival.points += pointsOf(mine) - pointsOf(r);
            rival.score += scoreOf(mine) - scoreOf(r);
        }));
        const list = [...rivals.values()].sort((a, b) => b.points - a.points || b.score - a.score);
        if (!list.length) return '';
        return `<section class="mj-group"><h3 class="mj-heading">対戦相性</h3>
            <p class="mj-note tm-note">同じ卓で打ったときの、相手チームとの得点差の合計です。</p>
            <div class="tm-rivals">${list.map(r => `<div class="tm-rival ${r.points > 0 ? 'is-best' : r.points < 0 ? 'is-worst' : ''}">${logoHtml(r.key, r.name)}
                <span class="tm-rival-name"><b>${esc(r.name)}</b><small>${r.games}試合</small></span>
                <span class="mj-diff"><b class="${r.points > 0 ? 'is-plus' : r.points < 0 ? 'is-minus' : ''}">${signed(r.points)}</b><small>スコア ${signedScore(r.score)}</small></span></div>`).join('')}</div></section>`;
    }

    // ---------- メンバー別の推移（折れ線グラフ） ----------
    const chartFormat = (v) => (state.measure === 'score' ? signedScore(v) : signed(v));

    /** 横軸の区切り（1試合または1日）と、チームとメンバーそれぞれの累計を作る */
    function buildChart() {
        const valueOf = state.measure === 'score' ? scoreOf : pointsOf;
        const rows = teamRows();
        let steps = rows.map((r, i) => ({ label: `${i + 1}試合目`, axis: String(i + 1), detail: timeText(r.event_datetime), rows: [r] }));
        if (state.view === 'daily') {
            const days = new Map();
            rows.forEach(r => {
                const key = dayKey(r.event_datetime);
                if (!days.has(key)) days.set(key, { label: dayText(key), axis: dayText(key), rows: [] });
                const day = days.get(key);
                day.rows.push(r);
                day.detail = `この日 ${day.rows.length}試合`;
            });
            steps = [...days.values()];
        }
        const seriesOf = (base, owns) => {
            let total = 0, games = 0;
            const gains = steps.map(s => { const own = s.rows.filter(owns); return own.length ? own.reduce((sum, r) => sum + valueOf(r), 0) : null; });
            return { ...base, gains, totals: gains.map(g => (total += g || 0)), gamesTo: steps.map(s => (games += s.rows.filter(owns).length)) };
        };
        chart = {
            steps,
            series: [
                seriesOf({ id: 'all', name: 'チーム全体', color: TEAM_COLOR, dash: '' }, () => true),
                ...members.map(m => seriesOf(m, r => playerKey(r) === m.id)).filter(s => s.gamesTo.at(-1) > 0)
            ]
        };
    }
    const isLit = (s) => state.member === 'all' || s.id === state.member;

    function niceStep(range, count) {
        const raw = range / count, base = 10 ** Math.floor(Math.log10(raw));
        return [1, 2, 5, 10].find(n => n * base >= raw) * base;
    }

    function renderChart() {
        state.at = null;
        $('tm-tip').hidden = true;
        buildChart();
        document.querySelectorAll('#tm-chart [data-set]').forEach(b => b.setAttribute('aria-pressed', String(state[b.dataset.set] === b.dataset.value)));
        drawChart();
        renderLegend();
    }

    function drawChart() {
        const plot = $('tm-plot');
        const W = plot.clientWidth, H = plot.clientHeight, n = chart?.steps.length;
        if (!W || !n) return;
        // 1人を選んでいるときは、振れ幅の大きいチーム全体の線を外して、メンバーの線を見やすくする
        const shown = chart.series.filter(s => state.member === 'all' || s.id !== 'all');
        const all = shown.flatMap(s => s.totals);
        const lo = Math.min(0, ...all), hi = Math.max(0, ...all);
        const step = niceStep(hi - lo || 100, 5);
        const ticks = [];
        for (let t = Math.floor(lo / step); t <= Math.ceil(hi / step); t++) ticks.push(t * step);
        const min = ticks[0], max = ticks.at(-1);
        const left = 12 + Math.max(...ticks.map(t => t.toLocaleString().length)) * 7.3;
        const x = i => left + (i + 1) / n * (W - left - RIGHT); // i = -1 は最初の試合の前の0
        const y = v => TOP + (max - v) / (max - min || 1) * (H - TOP - BOTTOM);
        geometry = { x, y, left, W, H, n };

        const every = Math.max(1, Math.ceil(n / ((W - left - RIGHT) / 46)));
        const labels = chart.steps.map((s, i) => ((i + 1) % every === 0 ? `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(s.axis)}</text>` : '')).join('');
        const path = s => 'M' + [0, ...s.totals].map((v, i) => `${x(i - 1).toFixed(1)},${y(v).toFixed(1)}`).join('L');
        const ordered = [...shown].sort((a, b) => isLit(a) - isLit(b)); // 色の付いた線を上に重ねる
        // 1人を選んでいるときは、その人が打った試合に点を付ける
        const dots = state.member === 'all' ? '' : chart.series.filter(isLit).map(s => s.gains.map((g, i) => (g == null ? '' : `<circle cx="${x(i)}" cy="${y(s.totals[i])}" r="4" fill="${s.color}"/>`)).join('')).join('');

        // 右端のアイコン。重なる分は上下にずらす
        const size = 22;
        const ends = chart.series.filter(isLit).map(s => ({ s, from: y(s.totals[n - 1]) })).sort((a, b) => a.from - b.from);
        ends.forEach((e, i) => { e.to = Math.max(e.from, i ? ends[i - 1].to + size : TOP); });
        for (let i = ends.length - 1; i >= 0; i--) ends[i].to = Math.min(ends[i].to, i === ends.length - 1 ? H - BOTTOM : ends[i + 1].to - size);
        const logo = teams.get(team.id)?.logo_badge?.image_url;
        const endHtml = ({ s, from, to }) => {
            const image = s.id === 'all' ? logo : s.avatar || AVATAR;
            return `<line class="tg-leader" x1="${W - RIGHT}" x2="${W - RIGHT + 14}" y1="${from}" y2="${to}" stroke="${s.color}"/>`
                + (image ? `<image href="${esc(image)}" x="${W - RIGHT + 16}" y="${to - 10}" width="20" height="20" ${s.id === 'all' ? '' : 'clip-path="circle()"'}/>` : `<circle cx="${W - RIGHT + 26}" cy="${to}" r="7" fill="${s.color}"/>`);
        };

        const unit = state.measure === 'score' ? 'スコア' : '得点';
        plot.setAttribute('aria-label', `累計${unit}の折れ線グラフ。${chart.series.filter(isLit).map(s => `${s.name} ${chartFormat(s.totals[n - 1])}`).join('、')}`);
        plot.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
            ${ticks.map(t => `<line class="${t === 0 ? 'is-zero' : 'is-grid'}" x1="${left}" x2="${W - RIGHT}" y1="${y(t)}" y2="${y(t)}"/><text x="${left - 8}" y="${y(t) + 4}" text-anchor="end">${t.toLocaleString()}</text>`).join('')}
            ${labels}
            ${ordered.map(s => `<path data-line="${esc(s.id)}" d="${path(s)}" ${isLit(s) ? `stroke="${s.color}" stroke-dasharray="${s.dash}"` : 'class="is-dim"'}/>`).join('')}
            ${dots}${ends.map(endHtml).join('')}<g id="tm-cursor"></g>
        </svg>`;
        $('tm-chart-note').textContent = `${unit}の累計（${state.view === 'daily' ? '日別' : 'チームの試合順'}）`;
    }

    const swatch = (s) => `border-color:${s.color};border-top-style:${s.dash ? 'dashed' : 'solid'}`;

    /** 線の見出しを兼ねた順位表。押すとそのメンバーで絞り込む */
    function renderLegend() {
        const i = state.at ?? chart.steps.length - 1;
        $('tm-legend-title').textContent = state.at == null ? '現在の累計' : `${chart.steps[i].label}の時点`;
        const [whole, ...people] = chart.series;
        people.sort((a, b) => b.totals[i] - a.totals[i]);
        $('tm-legend').innerHTML = [whole, ...people].map((s, no) => `<li><button type="button" class="tg-row ${isLit(s) ? '' : 'is-dim'}" data-member="${esc(s.id)}" aria-pressed="${state.member === s.id}">
            <span class="tg-no ${no ? `is-${no}` : ''}">${no || '計'}</span><i class="tg-swatch" style="${swatch(s)}"></i>${no ? avatarHtml(s.avatar) : logoHtml(team.id, team.team_name)}
            <span class="tg-name"><b>${esc(s.name)}</b><small>${s.gamesTo[i]}試合</small></span><span class="tg-val ${tone(s.totals[i])}">${chartFormat(s.totals[i])}</span></button></li>`).join('');
    }

    function showAt(index) {
        const i = Math.max(0, Math.min(index, chart.steps.length - 1));
        if (state.at === i) return;
        state.at = i;
        const step = chart.steps[i], { x, y, W, H } = geometry;
        $('tm-cursor').innerHTML = `<line class="tg-cursor" x1="${x(i)}" x2="${x(i)}" y1="${TOP}" y2="${H - BOTTOM}"/>`
            + chart.series.filter(isLit).map(s => `<circle cx="${x(i)}" cy="${y(s.totals[i])}" r="4.5" fill="${s.color}"/>`).join('');
        const rank = (s) => (state.view === 'match' ? `${Number(step.rows[0].rank)}着` : `${s.gamesTo[i] - (s.gamesTo[i - 1] || 0)}試合`);
        const moved = chart.series.slice(1).filter(s => s.gains[i] != null).sort((a, b) => b.gains[i] - a.gains[i]);
        const tip = $('tm-tip');
        tip.innerHTML = `<time>${esc(step.label)} ・ ${esc(step.detail)}</time>${moved.map(s => `<div><i style="${swatch(s)}"></i><span>${esc(s.name)}（${rank(s)}）</span><b class="${tone(s.gains[i])}">${chartFormat(s.gains[i])}</b></div>`).join('')}`;
        tip.hidden = false;
        const plot = $('tm-plot'), px = plot.offsetLeft + x(i), w = tip.offsetWidth;
        tip.style.left = `${Math.max(4, Math.min(px + 16 + w > W ? px - 16 - w : px + 16, W - w))}px`;
        tip.style.top = `${plot.offsetTop + 8}px`;
        renderLegend();
    }

    function hideAt() {
        if (state.at == null) return;
        state.at = null;
        $('tm-tip').hidden = true;
        $('tm-cursor').innerHTML = '';
        renderLegend();
    }

    // ---------- メンバー ----------
    function renderMembers() {
        const rows = teamRows();
        const stats = statsBy(rows, playerKey);
        const list = [...members].sort((a, b) => (stats.has(b.id) - stats.has(a.id)) || (stats.get(b.id)?.total || 0) - (stats.get(a.id)?.total || 0));
        renderCompare(list.filter(m => stats.has(m.id)), stats);

        const since = Date.now() - 24 * 60 * 60 * 1000;
        $('members-list').innerHTML = list.map(m => {
            const s = stats.get(m.id);
            const p = m.profile;
            const own = rows.filter(r => playerKey(r) === m.id);
            const day = own.filter(r => new Date(r.event_datetime).getTime() > since);
            const dayPoints = day.reduce((sum, r) => sum + pointsOf(r), 0);
            const isLeader = m.id === team.creator_discord_id;
            const fact = (name) => `<div><dt>${METRICS[name].label}</dt><dd class="${METRICS[name].signed ? tone(s[name]) : ''}">${METRICS[name].format(s[name])}</dd></div>`;
            const place = s ? rankOf('total', m.id, stats).rank : null;
            return `<article class="tm-member">
                <header>
                    ${avatarHtml(m.avatar)}
                    <div class="tm-member-name">
                        <div>${badgeHtml(p?.badges, p?.mutantLeft)}<a href="../../mypage/index.html?user=${encodeURIComponent(m.id)}">${esc(m.name)}</a>${badgeHtml(p?.badges_right, p?.mutantRight)}</div>
                        <small>${isLeader ? '<span class="tm-leader">👑 リーダー</span>' : ''}${m.left ? '<span>脱退済み</span>' : ''}${s ? `<span>チーム内 ${place}位 ・ ${s.games}試合</span><span>24時間 <b class="${tone(dayPoints)}">${day.length ? signed(dayPoints) : '―'}</b></span>` : ''}</small>
                    </div>
                    ${s ? `<div class="tm-member-total"><b class="${tone(s.total)}">${signed(s.total)}</b><small>スコア ${signedScore(s.scoreTotal)}</small></div>` : ''}
                </header>
                ${s ? `<div class="tm-stack" role="img" aria-label="着順の内訳 ${s.places.map((n, i) => `${i + 1}着${n}回`).join('、')}">${s.places.map((n, i) => (n ? `<span class="place-${i + 1}" style="flex-grow:${n}">${n}</span>` : '')).join('')}</div>
                <dl class="act-facts">${['avg', 'max', 'avgRank', 'topRate', 'avoidRate', 'winRate', 'dealRate', 'skill'].map(fact).join('')}</dl>
                <div class="mh-recent"><span>直近${Math.min(10, own.length)}戦</span><ol class="act-form-places" aria-label="着順（左が最新）">${own.slice(-10).reverse().map(r => `<li class="place-${Number(r.rank)}">${Number(r.rank)}</li>`).join('')}</ol></div>` : '<p class="tm-none">この条件の対局記録はまだありません</p>'}
                <div class="tm-member-actions">
                    ${s ? `<button type="button" class="mp-action" data-open="${esc(m.id)}">📈 成績とグラフを見る</button>` : ''}
                    ${team.canKick && !isLeader && !m.left ? `<button type="button" class="mp-action is-danger" data-kick="${esc(m.id)}">追放</button>` : ''}
                </div>
            </article>`;
        }).join('') || '<p class="tm-none">メンバーがいません</p>';
    }

    const badgeHtml = (badge, isMutant) => (badge ? `<span class="mutant-badge-container mini ${isMutant ? 'active' : ''}"><img src="${esc(badge.image_url)}" alt="" title="${esc(badge.name)}"><span class="mutant-badge-shine" style="display:${isMutant ? 'block' : 'none'}"></span></span>` : '');

    /** 選んだ指標でメンバーを並べる棒グラフ。プラスとマイナスがある指標は0から左右に伸ばす */
    function renderCompare(list, stats) {
        $('tm-compare').hidden = list.length === 0;
        if (!list.length) return;
        const metric = METRICS[state.compare];
        const value = (m) => stats.get(m.id)[state.compare];
        const sorted = [...list].sort((a, b) => (metric.asc ? value(a) - value(b) : value(b) - value(a)));
        const lo = Math.min(0, ...list.map(value)), hi = Math.max(0, ...list.map(value));
        const at = (v) => (v - lo) / (hi - lo || 1) * 100;
        $('tm-compare-note').textContent = metric.asc ? '数値が小さいほど上位です' : '';
        $('tm-bars').innerHTML = sorted.map(m => {
            const v = value(m);
            return `<li>${avatarHtml(m.avatar)}<span class="tm-bar-name">${esc(m.name)}</span>
                <span class="tm-bar-track"><span class="tm-bar ${v < 0 ? 'is-minus' : metric.signed ? 'is-plus' : ''}" style="left:${at(Math.min(0, v)).toFixed(2)}%;width:${(at(Math.max(0, v)) - at(Math.min(0, v))).toFixed(2)}%"></span><i style="left:${at(0).toFixed(2)}%"></i></span>
                <b class="${metric.signed ? tone(v) : ''}">${metric.format(v)}</b></li>`;
        }).join('');
    }

    // ---------- 対局記録 ----------
    function renderHistory() {
        const rows = selectedRows().reverse(); // 新しい順
        $('tm-log-summary').hidden = rows.length === 0;
        if (rows.length) {
            const s = aggregate(rows);
            $('tm-log-summary').innerHTML = `<h3>${s.games}戦</h3><dl><div><dt>得点合計</dt><dd class="${tone(s.total)}">${signed(s.total)}</dd></div><div><dt>平均順位</dt><dd>${s.avgRank.toFixed(2)}</dd></div></dl>
                <div class="mh-recent"><span>直近${Math.min(10, rows.length)}戦</span><ol class="act-form-places" aria-label="着順（左が最新）">${rows.slice(0, 10).map(r => `<li class="place-${Number(r.rank)}">${Number(r.rank)}</li>`).join('')}</ol></div>`;
        }
        const sorted = state.sort === 'new' ? rows : state.sort === 'old' ? rows.reverse()
            : rows.sort((a, b) => (state.sort === 'high' ? pointsOf(b) - pointsOf(a) : pointsOf(a) - pointsOf(b)));
        const pages = Math.max(1, Math.ceil(sorted.length / PER_PAGE));
        state.page = Math.max(1, Math.min(state.page, pages));
        $('tm-log').innerHTML = sorted.slice((state.page - 1) * PER_PAGE, state.page * PER_PAGE).map(matchHtml).join('') || '<p class="tm-none">この条件の対局記録はまだありません</p>';
        const button = (to, label, name, disabled) => `<button type="button" class="mp-action" data-page="${to}" aria-label="${name}" ${disabled ? 'disabled' : ''}>${label}</button>`;
        $('tm-log-pages').innerHTML = pages === 1 ? '' : button(1, '«', '最初のページ', state.page === 1) + button(state.page - 1, '‹ 前へ', '前のページ', state.page === 1)
            + `<span>${state.page} / ${pages}</span>` + button(state.page + 1, '次へ ›', '次のページ', state.page === pages) + button(pages, '»', '最後のページ', state.page === pages);
    }

    function matchHtml(row) {
        const rank = Number(row.rank), points = pointsOf(row), hands = Number(row.hand_count || 0);
        const perHand = (count) => `${Number(count || 0)}回${hands ? ` <small>${(Number(count || 0) / hands * 100).toFixed(0)}%</small>` : ''}`;
        const fact = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
        const table = [...(tables.get(row.match_id) || [])].sort((a, b) => a.rank - b.rank);
        return `<article class="act-match">
            <header class="act-match-head"><time>${timeText(row.event_datetime)}</time><span class="act-chip">${esc(row.mahjong_mode || '四麻')}</span>${row.game_type ? `<span class="act-chip">${esc(row.game_type)}</span>` : ''}</header>
            <div class="act-match-body">
                <div class="act-mine">
                    <div class="act-place place-${rank}"><b>${rank}</b>着</div>
                    <div>
                        <div class="tm-who">${avatarHtml(profiles.get(row.discord_user_id)?.avatar_url)}<b>${esc(playerName(row))}</b></div>
                        <div class="act-points ${tone(points)}">${signed(points)}<small>得点</small></div>
                        <div class="act-points-sub">スコア ${signedScore(scoreOf(row))} ／ 最終 ${Number(row.raw_points || 0).toLocaleString()}点</div>
                    </div>
                    <dl class="act-facts">${fact('和了', perHand(row.win_count))}${fact('放銃', perHand(row.deal_in_count))}${hands ? fact('局数', `${hands}局`) : ''}</dl>
                </div>
                <ol class="act-table">${table.map(r => `<li class="${teamKey(r) === team.id ? 'is-me' : ''}">
                    <span class="act-rank place-${Number(r.rank)}">${Number(r.rank)}</span>${logoHtml(teamKey(r), teamName(r))}
                    <span class="act-who"><b>${esc(playerName(r))}</b><small>${esc(teamName(r))}</small></span>
                    <span class="act-score"><b class="${tone(pointsOf(r))}">${signed(pointsOf(r))}</b><small>スコア ${signedScore(scoreOf(r))}</small></span></li>`).join('')}</ol>
            </div>
        </article>`;
    }

    // ---------- 操作 ----------
    function render() {
        renderFilters();
        renderStats();
        renderMembers();
        renderHistory();
    }

    /** 絞り込みを変える。描き直しても押したボタンから操作を続けられるようにする */
    function setFilter(changes, button) {
        const selector = button?.dataset.member != null ? 'data-member' : 'data-set';
        const box = button?.closest('[data-tm-filter], #tm-legend');
        const { member, value } = button?.dataset || {};
        Object.assign(state, changes, { page: 1 });
        render();
        if (box) [...box.querySelectorAll(`[${selector}]`)].find(b => (member != null ? b.dataset.member === member : b.dataset.value === value))?.focus({ preventScroll: true });
    }

    function bind() {
        $('tm-main').addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b) return;
            const { member, set, value, open, kick, page } = b.dataset;
            if (member) setFilter({ member }, b);
            else if (set === 'length') setFilter({ length: value }, b);
            else if (set) { state[set] = value; renderChart(); }
            else if (kick) requestKick(kick, members.find(m => m.id === kick).name);
            else if (open) {
                setFilter({ member: open });
                bootstrap.Tab.getOrCreateInstance($('tm-tab-stats')).show();
                scrollToTop($('tm-stats-panel'));
            } else if (page) {
                state.page = Number(page);
                renderHistory();
                scrollToTop($('tm-log'));
            }
        });
        $('tm-compare-metric').innerHTML = Object.entries(METRICS).map(([key, m]) => `<option value="${key}">${m.label}</option>`).join('');
        $('tm-compare-metric').addEventListener('change', e => { state.compare = e.target.value; renderMembers(); });
        $('tm-log-sort').addEventListener('change', e => { state.sort = e.target.value; state.page = 1; renderHistory(); });

        const plot = $('tm-plot');
        const follow = e => {
            if (!geometry) return;
            const { left, W, n } = geometry;
            showAt(Math.round((e.clientX - plot.getBoundingClientRect().left - left) / (W - left - RIGHT) * n) - 1);
        };
        plot.addEventListener('pointermove', follow);
        plot.addEventListener('pointerdown', follow);
        plot.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hideAt(); }); // 指を離しても値は読めるように残す
        plot.addEventListener('blur', hideAt);
        plot.addEventListener('keydown', e => {
            const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (e.key === 'Escape') hideAt();
            if (!move || !chart) return;
            e.preventDefault();
            showAt(state.at == null ? chart.steps.length - 1 : state.at + move);
        });
        let width = 0;
        new ResizeObserver(() => {
            if (plot.clientWidth === width) return;
            width = plot.clientWidth;
            hideAt();
            drawChart();
        }).observe(plot);
    }

    const scrollToTop = (el) => window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 135, behavior: 'smooth' });

    /** myTeam: 表示するチーム、roster: いまのメンバー（バッジ付き）、canKick: 追放ボタンを出すか */
    async function load(myTeam, roster, canKick) {
        team = { ...myTeam, canKick };
        teams.set(team.id, team);
        buildMembers(roster);
        bind();
        try {
            const [results, teamRowsAll, profileRows] = await Promise.all([
                fetchAll('match_results', 'id, match_id, event_datetime, mahjong_mode, game_type, discord_user_id, account_name, team_id, team_name, raw_points, final_score, rank, hand_count, win_count, deal_in_count',
                    q => q.eq('match_mode', 'チーム戦').eq('tournament_type', TOURNAMENT).order('event_datetime', { ascending: true }).order('id', { ascending: true })),
                fetchAll('teams', 'id, team_name, logo_badge:badges!logo_badge_id(image_url)', q => q.order('id', { ascending: true })),
                fetchAll('profiles', 'discord_user_id, account_name, avatar_url', q => q.order('discord_user_id', { ascending: true }))
            ]);
            records = results;
            teams = new Map(teamRowsAll.map(t => [t.id, t]));
            profiles = new Map(profileRows.map(p => [p.discord_user_id, p]));
            records.forEach(r => tables.set(r.match_id, [...(tables.get(r.match_id) || []), r]));
            buildMembers(roster);
            const days = new Set(teamRows().map(r => dayKey(r.event_datetime)));
            if (days.size >= 4) state.view = 'daily'; // 日数が少ないうちは、日別だと線にならないので試合別で見せる
            renderSummary();
            render();
        } catch (err) {
            console.error('チーム成績の読み込みエラー:', err);
            renderMembers();
            $('tm-empty').hidden = false;
            $('tm-empty').textContent = $('tm-log').textContent = '成績を読み込めませんでした。ページを再読み込みしてください。';
        } finally {
            $('tm-loading').hidden = true;
        }
    }

    return { load };
})();
