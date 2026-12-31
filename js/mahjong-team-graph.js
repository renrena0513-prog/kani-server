// チーム戦グラフ。チームまたは個人の累計を、日別・試合別の折れ線と順位表で見せる
(() => {
    // 暗い背景用の8色。隣どうしが色覚によらず見分けられる並びなので、順番を変えない
    const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
    const DASHES = ['', '7 5', '2 5']; // 9本目からは同じ色を破線にして区別する
    const LIT_PLAYERS = 8;             // 個人は人数が多いので、最初は上位だけに色を付ける
    const AVATAR = 'https://cdn.discordapp.com/embed/avatars/0.png';
    const TOP = 16, BOTTOM = 28;

    const state = { season: '', view: 'match', group: 'team', measure: 'points', team: '', limit: null, focus: new Set(), slots: new Map(), at: null, hover: '' };
    let records = [], teams = new Map(), profiles = new Map();
    let model = null, geometry = null;

    const $ = (id) => document.getElementById(id);
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const tone = (v) => (v > 0 ? 'is-plus' : v < 0 ? 'is-minus' : '');
    const format = (v) => {
        const digits = state.measure === 'score' ? 1 : 0;
        const n = Number(v.toFixed(digits)) || 0;
        return (n > 0 ? '+' : '') + n.toLocaleString('ja-JP', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    };
    const dayKey = (time) => new Date(time).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
    const dayText = (key) => `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
    const timeText = (time) => new Date(time).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });

    // ---------- データ ----------
    async function fetchAll(table, columns, filter = q => q) {
        const rows = [];
        for (let from = 0; ; from += 1000) {
            const { data, error } = await filter(supabaseClient.from(table).select(columns)).range(from, from + 999);
            if (error) throw error;
            rows.push(...(data || []));
            if (!data || data.length < 1000) return rows;
        }
    }

    const teamKey = (r) => r.team_id || (r.team_name ? `name:${r.team_name}` : ''); // チームは同名がありうるのでIDで区別する
    const playerKey = (r) => r.discord_user_id || r.account_name || '';
    const valueOf = (r) => (state.measure === 'score' ? Number(r.final_score || 0) : Number(r.raw_points || 0) - (r.mahjong_mode === '三麻' ? 35000 : 25000));

    /** 選んだ条件で、横軸の区切り（1試合または1日）と、それぞれの累計を作る */
    function buildModel() {
        const isPlayer = state.group === 'player';
        const keyOf = isPlayer ? playerKey : teamKey;
        const season = records.filter(r => (state.season === 'all' || r.tournament_type === state.season) && keyOf(r));

        const matches = new Map();
        season.forEach(r => {
            if (!matches.has(r.match_id)) matches.set(r.match_id, { time: r.event_datetime, rows: [] });
            matches.get(r.match_id).rows.push(r);
        });
        const played = [...matches.values()].slice(0, state.limit ?? Infinity);

        let steps = played.map((m, i) => ({ label: `${i + 1}試合目`, axis: String(i + 1), detail: timeText(m.time), rows: m.rows, count: i + 1 }));
        if (state.view === 'daily') {
            const days = new Map();
            played.forEach((m, i) => {
                const key = dayKey(m.time);
                if (!days.has(key)) days.set(key, { label: dayText(key), axis: dayText(key), rows: [], games: 0 });
                const day = days.get(key);
                day.rows.push(...m.rows);
                day.count = i + 1;
                day.detail = `この日 ${++day.games}試合`;
            });
            steps = [...days.values()];
        }

        const series = new Map();
        steps.forEach((step, i) => step.rows.forEach(r => {
            const key = keyOf(r);
            if (!series.has(key)) series.set(key, { key, gains: new Array(steps.length).fill(null), games: new Array(steps.length).fill(0), seen: new Set() });
            const s = series.get(key);
            s.gains[i] = (s.gains[i] || 0) + valueOf(r);
            if (!s.seen.has(r.match_id)) { s.seen.add(r.match_id); s.games[i]++; }
            // 名前は新しい記録のものを使い、いまのチーム・プロフィールがあればそちらを優先する
            const id = teamKey(r);
            s.team = id;
            s.teamName = teams.get(id)?.team_name || r.team_name || '';
            s.name = isPlayer ? profiles.get(key)?.account_name || r.account_name || '不明' : s.teamName;
        }));
        const list = [...series.values()].sort((a, b) => a.key.localeCompare(b.key)); // 色は成績ではなくキー順で決め、順位が動いても変えない
        list.forEach(s => {
            let sum = 0, games = 0;
            s.totals = s.gains.map(g => (sum += g || 0));
            s.gamesTo = s.games.map(g => (games += g));
            s.image = isPlayer ? profiles.get(s.key)?.avatar_url || AVATAR : teams.get(s.key)?.logo_badge?.image_url || '';
        });
        const teamList = isPlayer ? [...new Map(list.filter(s => s.team).map(s => [s.team, s.teamName]))].sort((a, b) => a[1].localeCompare(b[1], 'ja')) : [];
        if (state.team && !teamList.some(([id]) => id === state.team)) state.team = '';
        model = { steps, teamList, series: list.filter(s => !state.team || s.team === state.team) };
    }

    /** at 時点の順位。at が null なら最新 */
    function standings(at = null) {
        const i = at ?? model.steps.length - 1;
        return model.series
            .map(s => ({ s, total: s.totals[i], games: s.gamesTo[i], gain: s.gains[i] }))
            .sort((a, b) => (b.games > 0) - (a.games > 0) || b.total - a.total);
    }

    /** 色を付ける線を決める。注目があればそれだけ、なければチームは全部、個人は上位だけ */
    function litKeys() {
        const alive = [...state.focus].filter(key => model.series.some(s => s.key === key));
        if (alive.length) return new Set(alive);
        const all = state.group === 'team' ? model.series : standings().slice(0, LIT_PLAYERS).map(r => r.s);
        return new Set(all.map(s => s.key));
    }

    /** 線の色と線種。一度決めた線は、出ているあいだ変えない */
    function assignSlots(lit) {
        [...state.slots.keys()].forEach(key => { if (state.group === 'player' && !lit.has(key)) state.slots.delete(key); });
        const order = state.group === 'team' ? model.series.map(s => s.key) : [...lit];
        const used = new Set(state.slots.values());
        order.forEach(key => {
            if (state.slots.has(key)) return;
            let slot = 0;
            while (used.has(slot)) slot++;
            used.add(slot);
            state.slots.set(key, slot);
        });
    }
    const colorOf = (key) => COLORS[(state.slots.get(key) || 0) % COLORS.length];
    const dashOf = (key) => DASHES[Math.floor((state.slots.get(key) || 0) / COLORS.length) % DASHES.length];
    const swatch = (key) => `border-color:${colorOf(key)};border-top-style:${['solid', 'dashed', 'dotted'][DASHES.indexOf(dashOf(key))]}`;
    const imageHtml = (s) => (s.image
        ? `<img src="${esc(s.image)}" alt="" loading="lazy" class="${state.group === 'player' ? 'is-player' : ''}" onerror="this.onerror=null;this.src='${AVATAR}'">`
        : `<span class="tg-noimg">${esc([...s.name][0] || '?')}</span>`);

    // ---------- 表示 ----------
    function render() {
        buildModel();
        const lit = litKeys();
        assignSlots(lit);
        document.querySelectorAll('.tg [data-key]').forEach(b => b.setAttribute('aria-pressed', String(state[b.dataset.key] === b.dataset.value)));
        const teamSelect = $('tg-team');
        teamSelect.hidden = state.group !== 'player';
        teamSelect.innerHTML = '<option value="">すべてのチーム</option>' + model.teamList.map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join('');
        teamSelect.value = state.team;

        const empty = model.steps.length === 0;
        $('tg-empty').hidden = !empty;
        $('tg-body').hidden = $('tg-top').hidden = empty;
        if (empty) return;
        renderTop();
        renderRank();
        draw();
    }

    function renderTop() {
        const rows = standings().filter(r => r.games > 0);
        const cards = rows.slice(0, 3).map((r, i) => `<div class="tg-card is-${i + 1}">${imageHtml(r.s)}<small>${i === 0 ? '👑 首位' : `${i + 1}位 ・ ${format(rows[0].total - r.total).replace('+', '')}差`}</small><strong>${esc(r.s.name)}</strong><b class="${tone(r.total)}">${format(r.total)}</b></div>`);
        const last = model.steps[model.steps.length - 1];
        $('tg-top').innerHTML = cards.join('') + `<div class="tg-card is-count"><small>集計した試合</small><b>${last.count.toLocaleString()}試合</b><small>${state.view === 'daily' ? `${model.steps.length}日間` : `最新 ${last.detail}`}</small></div>`;
    }

    function renderRank() {
        const lit = litKeys();
        const step = state.at == null ? null : model.steps[state.at];
        $('tg-rank-title').textContent = step ? `${step.label}の時点` : '現在の順位';
        $('tg-clear').hidden = state.focus.size === 0;
        $('tg-list').innerHTML = standings(state.at).map(({ s, total, games }, i) => `<li><button type="button" class="tg-row ${lit.has(s.key) ? '' : 'is-dim'}" data-series="${esc(s.key)}" aria-pressed="${state.focus.has(s.key)}">
            <span class="tg-no ${games ? `is-${i + 1}` : ''}">${games ? i + 1 : '-'}</span><i class="tg-swatch" style="${swatch(s.key)}"></i>${imageHtml(s)}
            <span class="tg-name"><b>${esc(s.name)}</b><small>${games}試合${state.group === 'player' && s.teamName ? ` ・ ${esc(s.teamName)}` : ''}</small></span>
            <span class="tg-val ${tone(total)}">${format(total)}</span></button></li>`).join('');
    }

    function niceStep(range, count) {
        const raw = range / count, base = 10 ** Math.floor(Math.log10(raw));
        return [1, 2, 5, 10].find(n => n * base >= raw) * base;
    }

    function draw() {
        const plot = $('tg-plot');
        const W = plot.clientWidth, H = plot.clientHeight;
        if (!W || !model?.steps.length) return;
        const lit = litKeys();
        const n = model.steps.length;
        const all = model.series.flatMap(s => s.totals);
        const lo = Math.min(0, ...all), hi = Math.max(0, ...all);
        const step = niceStep(hi - lo || 100, 6);
        const ticks = [];
        for (let t = Math.floor(lo / step); t <= Math.ceil(hi / step); t++) ticks.push(t * step);
        const min = ticks[0], max = ticks[ticks.length - 1];
        const left = 12 + Math.max(...ticks.map(t => t.toLocaleString().length)) * 7.3, right = 46;
        const x = i => left + (i + 1) / n * (W - left - right); // i = -1 は最初の試合の前の0
        const y = v => TOP + (max - v) / (max - min) * (H - TOP - BOTTOM);
        geometry = { x, y, left, W, H, n };

        const labelEvery = Math.max(1, state.view === 'daily' ? Math.ceil(n / ((W - left - right) / 46)) : niceStep(n, Math.max(2, (W - left - right) / 70)));
        const labels = model.steps.map((s, i) => (state.view === 'daily' ? i % labelEvery === 0 : (i + 1) % labelEvery === 0) ? `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(s.axis)}</text>` : '').join('');
        const pathOf = s => 'M' + [[-1, 0], ...s.totals.map((v, i) => [i, v])].map(([i, v]) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('L');
        const ordered = [...model.series].sort((a, b) => lit.has(a.key) - lit.has(b.key)); // 色の付いた線を上に重ねる

        // 右端のアイコン。重なる分は上下にずらす
        const size = 22;
        const ends = model.series.filter(s => lit.has(s.key)).map(s => ({ s, from: y(s.totals[n - 1]) })).sort((a, b) => a.from - b.from);
        const showEnds = ends.length * size <= H - TOP - BOTTOM;
        ends.forEach((e, i) => { e.to = Math.max(e.from, i ? ends[i - 1].to + size : TOP); });
        for (let i = ends.length - 1; i >= 0; i--) ends[i].to = Math.min(ends[i].to, i === ends.length - 1 ? H - BOTTOM : ends[i + 1].to - size);

        const leader = model.series.length ? standings()[0] : null;
        plot.setAttribute('aria-label', `${state.group === 'team' ? 'チーム' : '個人'}の累計${state.measure === 'score' ? 'スコア' : '得点'}の折れ線グラフ。${leader ? `首位は${leader.s.name}、${format(leader.total)}` : ''}`);
        plot.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
            ${ticks.map(t => `<line class="${t === 0 ? 'is-zero' : 'is-grid'}" x1="${left}" x2="${W - right}" y1="${y(t)}" y2="${y(t)}"/><text x="${left - 8}" y="${y(t) + 4}" text-anchor="end">${t.toLocaleString()}</text>`).join('')}
            ${labels}
            ${ordered.map(s => `<path data-line="${esc(s.key)}" d="${pathOf(s)}" ${lit.has(s.key) ? `stroke="${colorOf(s.key)}" stroke-dasharray="${dashOf(s.key)}"` : 'class="is-dim"'}/>`).join('')}
            ${showEnds ? ends.map(({ s, from, to }) => `<line class="tg-leader" x1="${W - right}" x2="${W - right + 14}" y1="${from}" y2="${to}" stroke="${colorOf(s.key)}"/>${s.image ? `<image href="${esc(s.image)}" x="${W - right + 16}" y="${to - 10}" width="20" height="20" ${state.group === 'player' ? 'clip-path="circle()"' : ''}/>` : `<circle cx="${W - right + 26}" cy="${to}" r="7" fill="${colorOf(s.key)}"/>`}`).join('') : ''}
            <g id="tg-cursor"></g>
        </svg>`;
        const unit = state.measure === 'score' ? 'スコア' : '得点';
        const dim = model.series.length > lit.size ? '。色のない線は順位表で選ぶと色が付きます' : '';
        $('tg-note').textContent = `${unit}の累計（${state.view === 'daily' ? '日別' : '試合別'}）${dim}`;
        strengthen(state.hover);
    }

    function strengthen(key) {
        state.hover = key;
        $('tg-plot').querySelectorAll('path[data-line]').forEach(p => p.classList.toggle('is-strong', p.dataset.line === key && !p.classList.contains('is-dim')));
    }

    function showAt(index) {
        const i = Math.max(0, Math.min(index, model.steps.length - 1));
        if (state.at === i) return;
        state.at = i;
        const step = model.steps[i], lit = litKeys(), { x, y, W, H } = geometry;
        $('tg-cursor').innerHTML = `<line class="tg-cursor" x1="${x(i)}" x2="${x(i)}" y1="${TOP}" y2="${H - BOTTOM}"/>`
            + model.series.filter(s => lit.has(s.key)).map(s => `<circle cx="${x(i)}" cy="${y(s.totals[i])}" r="4.5" fill="${colorOf(s.key)}"/>`).join('');
        // 吹き出しは、その試合（日）に増減があったものだけ。全員の累計は順位表に出す
        const moved = model.series.filter(s => s.gains[i] != null).sort((a, b) => b.gains[i] - a.gains[i]);
        const tip = $('tg-tip');
        tip.innerHTML = `<time>${esc(step.label)} ・ ${esc(step.detail)}</time>` + moved.slice(0, 11).map(s => `<div><i style="${lit.has(s.key) ? swatch(s.key) : 'border-color:#a49cb8'}"></i><span>${esc(s.name)}</span><b class="${tone(s.gains[i])}">${format(s.gains[i])}</b></div>`).join('') + (moved.length > 11 ? `<time>ほか${moved.length - 11}人</time>` : '');
        tip.hidden = false;
        const plot = $('tg-plot'), px = plot.offsetLeft + x(i), w = tip.offsetWidth;
        tip.style.left = `${Math.max(4, Math.min(px + 16 + w > W ? px - 16 - w : px + 16, W - w))}px`;
        tip.style.top = `${plot.offsetTop + 8}px`;
        renderRank();
    }

    function hideAt() {
        if (state.at == null) return;
        state.at = null;
        $('tg-tip').hidden = true;
        $('tg-cursor').innerHTML = '';
        renderRank();
    }

    // ---------- 操作 ----------
    function update(changes) {
        state.at = null;
        $('tg-tip').hidden = true;
        Object.assign(state, changes);
        render();
    }

    /** 日数が少ない大会は、日別だと線にならないので試合別で見せる */
    function defaultView(season) {
        const days = new Set(records.filter(r => season === 'all' || r.tournament_type === season).map(r => dayKey(r.event_datetime)));
        return days.size < 4 ? 'match' : 'daily';
    }

    function bind() {
        $('tg-season').addEventListener('change', e => update({ season: e.target.value, view: defaultView(e.target.value), limit: null, team: '', focus: new Set(), slots: new Map() }));
        $('tg-team').addEventListener('change', e => update({ team: e.target.value, focus: new Set() }));
        document.querySelector('.tg-controls').addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b) return;
            const { key, value, matchInc, matchReset } = b.dataset;
            if (key === 'group') update({ group: value, team: '', focus: new Set(), slots: new Map() });
            else if (key) update({ [key]: value });
            else if (matchInc) update({ view: 'match', limit: (state.limit || 0) + Number(matchInc) });
            else if (matchReset) update({ limit: null });
        });
        $('tg-clear').addEventListener('click', () => update({ focus: new Set() }));
        const list = $('tg-list');
        list.addEventListener('click', e => {
            const key = e.target.closest('[data-series]')?.dataset.series;
            if (!key) return;
            const focus = new Set(state.focus);
            if (!focus.delete(key)) focus.add(key);
            update({ focus });
            [...list.querySelectorAll('[data-series]')].find(b => b.dataset.series === key)?.focus({ preventScroll: true }); // 描き直しても操作位置を保つ
        });
        list.addEventListener('pointerover', e => strengthen(e.target.closest('[data-series]')?.dataset.series || ''));
        list.addEventListener('pointerleave', () => strengthen(''));

        const plot = $('tg-plot');
        const follow = e => {
            if (!geometry) return;
            const { left, W, n } = geometry;
            showAt(Math.round((e.clientX - plot.getBoundingClientRect().left - left) / (W - left - 46) * n) - 1);
        };
        plot.addEventListener('pointermove', follow);
        plot.addEventListener('pointerdown', follow);
        plot.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hideAt(); }); // 指を離しても値は読めるように残す
        plot.addEventListener('blur', hideAt);
        plot.addEventListener('keydown', e => {
            const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (e.key === 'Escape') hideAt();
            if (!move) return;
            e.preventDefault();
            showAt(state.at == null ? model.steps.length - 1 : state.at + move);
        });
        let width = 0;
        new ResizeObserver(() => {
            if (plot.clientWidth === width) return;
            width = plot.clientWidth;
            if (state.at != null) hideAt();
            draw();
        }).observe(plot);
    }

    async function init() {
        initAccordionNav('../../');
        try {
            const [results, teamRows, profileRows] = await Promise.all([
                fetchAll('match_results', 'id, match_id, event_datetime, tournament_type, mahjong_mode, discord_user_id, account_name, team_id, team_name, raw_points, final_score',
                    q => q.eq('match_mode', 'チーム戦').order('event_datetime', { ascending: true }).order('id', { ascending: true })),
                fetchAll('teams', 'id, team_name, logo_badge:badges!logo_badge_id(image_url)', q => q.order('id', { ascending: true })),
                fetchAll('profiles', 'discord_user_id, account_name, avatar_url', q => q.order('discord_user_id', { ascending: true }))
            ]);
            records = results;
            teams = new Map(teamRows.map(t => [t.id, t]));
            profiles = new Map(profileRows.map(p => [p.discord_user_id, p]));
            const seasons = [...new Set(records.map(r => r.tournament_type).filter(Boolean))].reverse(); // 新しい大会から
            if (seasons.length > 1) seasons.push('all');
            state.season = seasons[0] || 'all';
            state.view = defaultView(state.season);
            $('tg-season').innerHTML = seasons.map(s => `<option value="${esc(s)}">${s === 'all' ? '全シーズン' : esc(s)}</option>`).join('');
            $('tg-loading').hidden = true;
            $('tg-content').hidden = false;
            bind();
            render();
        } catch (err) {
            console.error('チーム戦グラフの読み込みエラー:', err);
            $('tg-loading').innerHTML = '<div class="tg-empty">グラフを読み込めませんでした。ページを再読み込みしてください。</div>';
        }
    }

    document.addEventListener('DOMContentLoaded', init);
})();
