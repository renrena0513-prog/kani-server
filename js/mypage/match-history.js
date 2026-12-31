        // ============ 麻雀・ポーカーの対局とチップの記録（統計の下に出す一覧） ============
        const HISTORY_PER_PAGE = 10;
        const HISTORY_AVATAR = 'https://cdn.discordapp.com/embed/avatars/0.png';

        const historyTone = (v) => (v > 0 ? 'act-plus' : v < 0 ? 'act-minus' : '');
        const historyTime = (time) => new Date(time).toLocaleString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
        const historyFact = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

        /** ページ送りのボタン。call は移動先の番号を受け取って onclick の中身を返す */
        function historyPaginationHtml(page, totalPages, call) {
            if (totalPages <= 1) return '';
            const count = window.innerWidth < 576 ? 3 : 7;
            const start = Math.max(1, Math.min(page - Math.floor(count / 2), totalPages - count + 1));
            const end = Math.min(totalPages, start + count - 1);
            const link = (to, label, name, state = '') => `<li class="page-item ${state}"><a class="page-link" href="javascript:void(0)" aria-label="${name}" onclick="${call(to)}">${label}</a></li>`;
            let html = link(1, '«', '最初のページ', page === 1 ? 'disabled' : '') + link(page - 1, '‹', '前のページ', page === 1 ? 'disabled' : '');
            for (let i = start; i <= end; i++) html += link(i, i, `${i}ページ`, i === page ? 'active' : '');
            return html + link(page + 1, '›', '次のページ', page === totalPages ? 'disabled' : '') + link(totalPages, '»', '最後のページ', page === totalPages ? 'disabled' : '');
        }

        function historyScrollTo(el) {
            window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 135, behavior: 'smooth' });
        }

        /**
         * 直近10・50・100戦の折れ線グラフ。スコアと得点は1戦ごとに足した累計、着順は1戦ごとの順位を出す。
         * 幅が変わったとき（タブを開いたときも含む）は描き直す
         */
        function createTrendChart(el, measures) {
            // measures: { キー: { label, value, format } }。ボタンはこの順に並べ、最後に着順を置く
            const state = { rows: [], span: 10, measure: 'points', at: null };
            const sumOf = (rows, m) => rows.reduce((s, g) => s + m.value(g), 0);
            const button = (key, v, text) => `<button type="button" data-key="${key}" data-value="${v}">${text}</button>`;
            el.innerHTML = `<div class="mh-trend">
                <div class="mh-trend-head">
                    <h5>📈 直近の推移</h5>
                    <div class="mh-seg" role="group" aria-label="グラフの試合数">${[10, 50, 100].map(n => button('span', n, `${n}戦`)).join('')}</div>
                    <div class="mh-seg" role="group" aria-label="グラフの内容">${Object.entries(measures).map(([key, m]) => button('measure', key, m.label)).join('')}${button('measure', 'rank', '着順')}</div>
                </div>
                <p class="mh-trend-sum"></p>
                <div class="mh-plot" tabindex="0" role="img"></div>
                <div class="mh-tip" hidden></div>
            </div>`;
            const box = el.firstElementChild;
            const plot = el.querySelector('.mh-plot');
            const tip = el.querySelector('.mh-tip');
            const H = 230, TOP = 16, BOTTOM = 26;
            let points = [], games = [];

            /** 目盛りの間隔。1・2・5 の倍数にそろえる */
            function niceStep(range) {
                const raw = range / 4, base = 10 ** Math.floor(Math.log10(raw));
                return [1, 2, 5, 10].find(n => n * base >= raw) * base;
            }

            function draw() {
                games = state.rows.slice(0, state.span).reverse(); // 左が古く、右が新しい
                el.hidden = games.length < 2;
                el.querySelectorAll('button').forEach(b => {
                    b.setAttribute('aria-pressed', String(state[b.dataset.key]) === b.dataset.value);
                });
                const W = plot.clientWidth;
                if (el.hidden || !W) return;
                hide();

                const isRank = state.measure === 'rank';
                const measure = measures[state.measure];
                let sum = 0;
                const totals = isRank ? [] : games.map(g => (sum += measure.value(g)));
                const sums = Object.values(measures).map(m => ({ label: m.label, total: sumOf(games, m), text: m.format(sumOf(games, m)) }));
                const average = games.reduce((s, g) => s + Number(g.rank), 0) / games.length;
                const short = games.length < state.span ? `（記録は${games.length}戦）` : '';
                el.querySelector('.mh-trend-sum').innerHTML = `<span>直近${state.span}戦${short}</span>${sums.map(t => `<span>${t.label} <b class="${historyTone(t.total)}">${t.text}</b></span>`).join('')}<span>平均順位 <b>${average.toFixed(2)}</b></span>`;

                el.querySelector('.mh-trend-sum').insertAdjacentHTML('beforeend', `<small>線は${!isRank ? `${measure.label}の累計` : '1戦ごとの着順'}</small>`);

                // 累計は、最初の試合の前の0から描き始める
                const series = isRank ? games.map((g, i) => ({ i, v: Number(g.rank) })) : [{ i: -1, v: 0 }, ...totals.map((v, i) => ({ i, v }))];
                let ticks;
                if (isRank) ticks = Array.from({ length: Math.max(3, ...games.map(g => Number(g.rank))) }, (_, i) => i + 1);
                else {
                    const lo = Math.min(...series.map(p => p.v)), hi = Math.max(...series.map(p => p.v));
                    const step = niceStep(hi - lo || 1000);
                    ticks = [];
                    for (let t = Math.floor(lo / step); t <= Math.ceil(hi / step); t++) ticks.push(t * step);
                }
                const tickText = t => (isRank ? `${t}着` : t.toLocaleString());
                const left = 14 + Math.max(...ticks.map(t => tickText(t).length)) * 7.5, right = 14;
                const [first, last] = [series[0].i, games.length - 1];
                const min = ticks[0], max = ticks[ticks.length - 1];
                const x = i => left + (i - first) / (last - first) * (W - left - right);
                const y = v => { const r = (v - min) / (max - min); return TOP + (isRank ? r : 1 - r) * (H - TOP - BOTTOM); };
                points = series.map(p => ({ ...p, x: x(p.i), y: y(p.v) }));
                const end = points[points.length - 1];
                // 着順は1戦ごとの点が読めるように、試合数が多くても小さな点を打つ
                const dots = games.length <= 10 || isRank ? points.filter(p => p.i >= 0) : [end];
                const radius = games.length <= 10 ? 4.5 : Math.max(1.8, Math.min(4, (W - left - right) / games.length * .32));

                plot.setAttribute('aria-label', `直近${games.length}戦の${isRank ? '着順' : `累計${measure.label}`}の折れ線グラフ。${sums.map(t => `${t.label}合計 ${t.text}`).join('、')}、平均順位 ${average.toFixed(2)}`);
                plot.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
                    ${ticks.map(t => `<line class="${!isRank && t === 0 ? 'is-zero' : 'is-grid'}" x1="${left}" x2="${W - right}" y1="${y(t)}" y2="${y(t)}"/><text x="${left - 8}" y="${y(t) + 4}" text-anchor="end">${tickText(t)}</text>`).join('')}
                    <text x="${left}" y="${H - 6}">${games.length}戦前</text><text x="${W - right}" y="${H - 6}" text-anchor="end">最新</text>
                    <polyline class="${isRank && games.length > 10 ? 'is-thin' : ''}" points="${points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}"/>
                    ${dots.map(p => `<circle cx="${p.x}" cy="${p.y}" r="${p === end ? 4.5 : radius}"/>`).join('')}
                    <g class="mh-cursor" visibility="hidden"><line y1="${TOP}" y2="${H - BOTTOM}"/><circle r="6"/></g>
                </svg>`;
            }

            function show(index) {
                state.at = Math.max(0, Math.min(index, games.length - 1));
                const p = points.find(q => q.i === state.at);
                const g = games[state.at];
                if (!p || !g) return;
                const cursor = plot.querySelector('.mh-cursor');
                cursor.setAttribute('visibility', 'visible');
                cursor.querySelector('line').setAttribute('x1', p.x);
                cursor.querySelector('line').setAttribute('x2', p.x);
                cursor.querySelector('circle').setAttribute('cx', p.x);
                cursor.querySelector('circle').setAttribute('cy', p.y);
                const played = games.slice(0, state.at + 1);
                tip.innerHTML = `<time>${historyTime(g.event_datetime)}</time><div><b>${Number(g.rank)}着</b></div>${Object.values(measures).map(m => `<div>${m.label} <b class="${historyTone(m.value(g))}">${m.format(m.value(g))}</b>（累計 ${m.format(sumOf(played, m))}）</div>`).join('')}`;
                tip.hidden = false;
                const x = plot.offsetLeft + p.x, w = tip.offsetWidth;
                tip.style.left = `${Math.max(6, x + 14 + w > box.clientWidth - 6 ? x - 14 - w : x + 14)}px`;
                tip.style.top = `${plot.offsetTop + TOP}px`;
            }

            function hide() {
                state.at = null;
                tip.hidden = true;
                plot.querySelector('.mh-cursor')?.setAttribute('visibility', 'hidden');
            }

            function follow(e) {
                const x = e.clientX - plot.getBoundingClientRect().left;
                const near = points.filter(p => p.i >= 0).reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
                show(near.i);
            }

            box.addEventListener('click', e => {
                const b = e.target.closest('button[data-key]');
                if (!b) return;
                state[b.dataset.key] = b.dataset.key === 'span' ? Number(b.dataset.value) : b.dataset.value;
                draw();
            });
            plot.addEventListener('pointermove', follow);
            plot.addEventListener('pointerdown', follow);
            plot.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); }); // 指を離しても値は読めるように残す
            plot.addEventListener('blur', hide);
            plot.addEventListener('keydown', e => {
                const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
                if (!move) return;
                e.preventDefault();
                show(state.at == null ? games.length - 1 : state.at + move);
            });
            let width = 0;
            new ResizeObserver(() => {
                if (plot.clientWidth === width) return;
                width = plot.clientWidth;
                draw();
            }).observe(plot);

            return { setRows(rows) { state.rows = [...rows]; draw(); } };
        }

        /**
         * 対局記録の一覧を作る。
         * places: 1つ目の絞り込み（着順や種類）の選択肢 [値, 表示名, 記録の判定]（なければ着順と結果の絞り込みを出さない）、ranked: 順位のある記録か、headHtml: 見出しの下に足す操作欄、value: 並び替えと集計に使う数値、tableOf: 同じ卓の全員の記録、card: 1試合分のHTML
         */
        function createMatchHistory({ rootId, name, title, theme, places = null, placeLabel, headHtml = () => '', emptyText = () => '', ranked = true, unit = '戦', value, valueLabel, format, tableOf, card }) {
            const state = { rows: [], page: 1, place: '', result: '', rival: '', sort: 'new' };
            let root = null;
            const part = (key) => root.querySelector(`[data-part="${key}"]`);
            const field = (label, key, options) => `<label class="mh-field">${label}<select class="mp-select" onchange="${name}.set('${key}', this.value)" data-part="${key}">${options.map(([v, text]) => `<option value="${v}">${text}</option>`).join('')}</select></label>`;

            function build() {
                root = document.getElementById(rootId);
                root.innerHTML = `<section class="mp-panel ${theme}">
                    <div class="mp-panel-head"><h4 class="mp-heading">${title}</h4><span class="mh-caption" data-part="caption"></span></div>
                    ${headHtml()}
                    <div class="mh-filters ${places ? '' : 'is-short'}">
                        ${places ? field(placeLabel, 'place', [['', 'すべて'], ...places]) + field('結果', 'result', [['', 'すべて'], ['plus', 'プラスだけ'], ['minus', 'マイナスだけ']]) : ''}
                        ${field('同卓した人', 'rival', [['', '全員']])}
                        ${field('並び順', 'sort', [['new', '新しい順'], ['old', '古い順'], ['high', `${valueLabel}が高い順`], ['low', `${valueLabel}が低い順`]])}
                        <button type="button" class="mp-action mh-reset" onclick="${name}.reset()">リセット</button>
                    </div>
                    <div data-part="summary"></div>
                    <div class="act-list" data-part="list"></div>
                    <nav class="mt-4" aria-label="${title}のページ"><ul class="pagination pagination-sm justify-content-center pagination-premium" data-part="pages"></ul></nav>
                </section>`;
            }

            /** 同卓した人の選択肢。よく打つ人から並べる */
            function buildRivals() {
                const counts = new Map();
                state.rows.forEach(row => tableOf(row).forEach(r => {
                    const id = historyId(r);
                    if (id && id !== targetId) counts.set(id, { count: (counts.get(id)?.count || 0) + 1, name: historyName(r) });
                }));
                if (state.rival && !counts.has(state.rival)) state.rival = '';
                const list = [...counts].sort((a, b) => b[1].count - a[1].count);
                const select = part('rival');
                select.innerHTML = '<option value="">全員</option>' + list.map(([id, { count, name: who }]) => `<option value="${mjEsc(id)}">${mjEsc(who)}（${count}${ranked ? '戦' : '回'}）</option>`).join('');
                select.value = state.rival;
                select.disabled = list.length === 0;
            }

            function filtered() {
                const place = places?.find(([v]) => v === state.place)?.[2];
                return state.rows.filter(row => {
                    if (place && !place(row)) return false;
                    if (state.result === 'plus' && !(value(row) > 0)) return false;
                    if (state.result === 'minus' && !(value(row) < 0)) return false;
                    return !state.rival || tableOf(row).some(r => historyId(r) === state.rival);
                });
            }

            /** 絞り込んだ全試合のまとめと、そのうち新しい10戦の着順 */
            function summaryHtml(rows) {
                if (rows.length === 0) return '';
                const total = rows.reduce((sum, r) => sum + value(r), 0);
                const rank = rows.reduce((sum, r) => sum + Number(r.rank || 0), 0) / rows.length;
                const recent = rows.slice(0, 10);
                return `<div class="act-form">
                    <h5>${rows.length.toLocaleString()}${unit}</h5>
                    <dl>
                        <div><dt>${valueLabel}合計</dt><dd class="${historyTone(total)}">${format(total)}</dd></div>
                        ${ranked ? `<div><dt>平均順位</dt><dd>${rank.toFixed(2)}</dd></div>` : ''}
                    </dl>
                    ${ranked ? `<div class="mh-recent"><span>直近${recent.length}戦</span><ol class="act-form-places" aria-label="順位（左が最新）">${recent.map(r => `<li class="place-${Number(r.rank)}">${Number(r.rank)}</li>`).join('')}</ol></div>` : ''}
                </div>`;
            }

            function render() {
                const byTime = filtered().sort((a, b) => new Date(b.event_datetime) - new Date(a.event_datetime));
                part('summary').innerHTML = summaryHtml(byTime);
                const rows = state.sort === 'new' ? byTime
                    : state.sort === 'old' ? byTime.reverse()
                        : byTime.sort((a, b) => (state.sort === 'high' ? value(b) - value(a) : value(a) - value(b)));
                const totalPages = Math.max(1, Math.ceil(rows.length / HISTORY_PER_PAGE));
                state.page = Math.min(state.page, totalPages);
                part('list').innerHTML = rows.slice((state.page - 1) * HISTORY_PER_PAGE, state.page * HISTORY_PER_PAGE).map(card).join('')
                    || `<div class="text-center text-muted py-4">${emptyText() || 'この条件に合う記録はありません'}</div>`;
                part('pages').innerHTML = historyPaginationHtml(state.page, totalPages, to => `${name}.go(${to})`);
            }

            return {
                /** 上の統計で選んだ条件の対局に入れ替える。visible が false なら一覧ごと隠す */
                setRows(rows, caption, visible = rows.length > 0) {
                    if (!root) build();
                    root.hidden = !visible;
                    state.rows = rows;
                    state.page = 1;
                    part('caption').textContent = caption;
                    buildRivals();
                    render();
                },
                /** 同卓者の記録があとから届いたとき、今の絞り込みのまま描き直す */
                refresh() {
                    if (!root) return;
                    buildRivals();
                    render();
                },
                set(key, v) {
                    state[key] = v;
                    state.page = 1;
                    render();
                },
                reset() {
                    Object.assign(state, { page: 1, place: '', result: '', rival: '', sort: 'new' });
                    ['place', 'result', 'rival', 'sort'].forEach(key => { if (part(key)) part(key).value = state[key]; });
                    render();
                },
                go(page) {
                    state.page = page;
                    render();
                    historyScrollTo(part('list'));
                }
            };
        }

        const historyId = (r) => r.player_id || r.discord_user_id; // ID のない古い麻雀の記録は、統計側で名前から特定した player_id を使う
        const historyProfile = (r) => allProfiles.find(p => p.discord_user_id === historyId(r));
        const historyName = (r) => historyProfile(r)?.account_name || r.account_name || '不明';

        /** 結果表の1人分。main は大きく出す数値、sub はその下の説明 */
        function historyPlayerHtml(r, main, mainText, sub) {
            const profile = historyProfile(r);
            const isMe = historyId(r) === targetId;
            const who = mjEsc(historyName(r));
            return `<li class="${isMe ? 'is-me' : ''}">
                <span class="act-rank place-${Number(r.rank)}">${Number(r.rank)}</span>
                <img src="${mjEsc(profile?.avatar_url || HISTORY_AVATAR)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${HISTORY_AVATAR}'">
                <span class="act-who">${profile && !isMe ? `<a href="index.html?user=${encodeURIComponent(historyId(r))}">${who}</a>` : `<b>${who}</b>`}${r.team_name ? `<small>${mjEsc(r.team_name)}</small>` : ''}</span>
                <span class="act-score"><b class="${historyTone(main)}">${mainText}</b>${sub ? `<small>${sub}</small>` : ''}</span>
            </li>`;
        }

        const historyHeadHtml = (row, cup, chips) => `<header class="act-match-head">
                <time>${historyTime(row.event_datetime)}</time>
                <span class="act-chip is-cup">${mjEsc(cup)}</span>
                ${chips.filter(Boolean).map(c => `<span class="act-chip">${mjEsc(c)}</span>`).join('')}
            </header>`;

        // ---------- 麻雀 ----------
        const mahjongTables = new Map(); // match_id → 同じ卓の全員の記録

        const mahjongHistory = createMatchHistory({
            rootId: 'mahjong-history', name: 'mahjongHistory', title: '📋 対局記録', theme: 'is-activity',
            headHtml: () => mahjongFiltersHtml(), // 上の統計と同じ操作欄。どちらで変えても両方に効く
            emptyText: () => (mahjongFilter.season === MAHJONG_LEGACY ? '第一回は1試合ごとの記録が残っていないため、上の統計だけを表示しています' : ''),
            value: row => mahjongPoints(row) ?? 0, valueLabel: '得点', format: v => mjSigned(v),
            tableOf: row => mahjongTables.get(row.match_id) || [],
            card: mahjongCardHtml
        });

        /** 統計の中（合計得点と着順の下）に推移グラフを出す。統計は毎回描き直すので、選んだ試合数と内容が残るように同じグラフを差し込み直す */
        let mahjongTrend = null;
        function showMahjongTrend(slot, records) {
            if (!slot) return;
            if (!mahjongTrend) {
                const el = document.createElement('div');
                mahjongTrend = {
                    el,
                    chart: createTrendChart(el, {
                        score: { label: 'スコア', value: row => Number(row.final_score || 0), format: v => mjScore(Math.round(v * 10) / 10) },
                        points: { label: '得点', value: row => mahjongPoints(row) ?? 0, format: v => mjSigned(v) }
                    })
                };
            }
            slot.append(mahjongTrend.el);
            mahjongTrend.chart.setRows(records
                .filter(r => r.match_id && r.player_id === myAccountName)
                .sort((a, b) => new Date(b.event_datetime) - new Date(a.event_datetime)));
        }

        /** 麻雀統計で絞り込んだ記録から、本人の対局を一覧に出す */
        function showMahjongHistory(records) {
            if (mahjongTables.size === 0) {
                allMahjongRecords.forEach(r => {
                    if (!r.match_id) return;
                    if (!mahjongTables.has(r.match_id)) mahjongTables.set(r.match_id, []);
                    mahjongTables.get(r.match_id).push(r);
                });
            }
            const isMine = r => r.match_id && r.player_id === myAccountName;
            mahjongHistory.setRows(records.filter(isMine), '', allMahjongRecords.some(isMine)); // 0件でも操作欄は残し、ほかの条件に切り替えられるようにする
        }

        function mahjongCardHtml(row) {
            const rank = Number(row.rank);
            const points = mahjongPoints(row);
            const score = Number(row.final_score || 0);
            const hands = Number(row.hand_count || 0);
            const perHand = (count) => `${Number(count || 0)}回${hands ? ` <small>${(Number(count || 0) / hands * 100).toFixed(0)}%</small>` : ''}`;
            const table = [...(mahjongTables.get(row.match_id) || [])].sort((a, b) => a.rank - b.rank);

            const facts = [historyFact('和了', perHand(row.win_count)), historyFact('放銃', perHand(row.deal_in_count))];
            if (hands) facts.push(historyFact('局数', `${hands}局`));
            if (row.betting_amount != null) {
                const amount = Number(row.betting_amount);
                facts.push(historyFact(row.betting_payment_method === 'チップ' ? 'チップ収支' : 'マネー収支', `<span class="${historyTone(amount)}">${mjSigned(amount)}</span>`));
            }

            return `<article class="act-match">
                ${historyHeadHtml(row, (row.tournament_type || '麻雀').replace('麻雀大会', ''), [row.match_mode?.replace('（期間外）', ''), row.mahjong_mode, row.game_type])}
                <div class="act-match-body ${table.length > 1 ? '' : 'is-single'}">
                    <div class="act-mine">
                        <div class="act-place place-${rank}"><b>${rank}</b>着</div>
                        <div>
                            <div class="act-points ${historyTone(points ?? score)}">${points == null ? mjScore(score) : mjSigned(points)}<small>${points == null ? 'スコア' : '得点'}</small></div>
                            ${points == null ? '' : `<div class="act-points-sub">スコア ${mjScore(score)} ／ 最終 ${Number(row.raw_points).toLocaleString()}点</div>`}
                        </div>
                        <dl class="act-facts">${facts.join('')}</dl>
                    </div>
                    ${table.length > 1 ? `<ol class="act-table">${table.map(mahjongPlayerHtml).join('')}</ol>` : ''}
                </div>
            </article>`;
        }

        function mahjongPlayerHtml(r) {
            const points = mahjongPoints(r);
            const score = Number(r.final_score || 0);
            return points == null
                ? historyPlayerHtml(r, score, mjScore(score), '')
                : historyPlayerHtml(r, points, mjSigned(points), `${Number(r.raw_points).toLocaleString()}点 ／ ${mjScore(score)}`);
        }

        // ---------- ポーカー ----------
        const pokerTables = new Map(); // match_id → 同じ卓の全員の記録
        const pokerScore = (v) => mjSigned(v, Number.isInteger(v) ? 0 : 1);

        const pokerHistory = createMatchHistory({
            rootId: 'poker-history', name: 'pokerHistory', title: '📋 対戦記録', theme: 'is-poker', placeLabel: '順位',
            places: [...[1, 2, 3].map(n => [String(n), `${n}位`, row => Number(row.rank) === n]), ['4+', '4位以下', row => Number(row.rank) >= 4]],
            value: row => Number(row.final_score || 0), valueLabel: 'スコア', format: v => pokerScore(v),
            tableOf: row => pokerTables.get(row.match_id) || [],
            card: pokerCardHtml
        });

        /** 同じ卓の人の記録。件数が多いので、ポーカーのタブを初めて開いたときに取る */
        let pokerTablesRequested = false;
        async function loadPokerTables() {
            if (pokerTablesRequested || pokerRecordsAll.length === 0) return;
            pokerTablesRequested = true;
            const ids = [...new Set(pokerRecordsAll.map(r => r.match_id).filter(Boolean))];
            const chunks = [];
            for (let i = 0; i < ids.length; i += 80) chunks.push(ids.slice(i, i + 80)); // 1卓は最大10人なので、1回の上限1000件に収まる
            const results = await Promise.all(chunks.map(chunk => supabaseClient
                .from('poker_results')
                .select('match_id, discord_user_id, account_name, team_name, rank, final_score, rebuy_count')
                .in('match_id', chunk)));
            results.forEach(({ data, error }) => {
                if (error) console.warn('ポーカー同卓者の取得エラー:', error); // 取れなくても本人の成績は出す
                (data || []).forEach(r => {
                    if (!pokerTables.has(r.match_id)) pokerTables.set(r.match_id, []);
                    pokerTables.get(r.match_id).push(r);
                });
            });
            pokerHistory.refresh();
        }

        function pokerCardHtml(row) {
            const rank = Number(row.rank);
            const score = Number(row.final_score || 0);
            const rebuy = Number(row.rebuy_count || 0);
            const table = [...(pokerTables.get(row.match_id) || [])].sort((a, b) => a.rank - b.rank);
            return `<article class="act-match is-poker">
                ${historyHeadHtml(row, (row.tournament_type || 'ポーカー').replace('ポーカー大会', ''), [row.match_mode, row.team_name])}
                <div class="act-match-body is-single">
                    <div class="act-mine">
                        <div class="act-place place-${rank}"><b>${rank}</b>位</div>
                        <div>
                            <div class="act-points ${historyTone(score)}">${pokerScore(score)}<small>スコア</small></div>
                            <div class="act-points-sub">${Number(row.player_count || table.length)}人中 ${rank}位 ／ リバイ ${rebuy}回</div>
                        </div>
                    </div>
                    ${table.length > 1 ? `<details class="mh-details"><summary>同じ卓の${table.length}人の結果</summary><ol class="act-table">${table.map(r => {
                const s = Number(r.final_score || 0);
                return historyPlayerHtml(r, s, pokerScore(s), Number(r.rebuy_count) ? `リバイ ${Number(r.rebuy_count)}回` : '');
            }).join('')}</ol></details>` : ''}
                </div>
            </article>`;
        }

        // ---------- キャッシュゲームとチップ配布 ----------
        const CASH_GAME = 'キャッシュゲーム';
        const chipTables = new Map(); // match_id → 同じ卓の全員の増減（多い順）

        const chipHistory = createMatchHistory({
            rootId: 'chip-history', name: 'chipHistory', title: '🪙 チップの記録', theme: 'is-poker',
            placeLabel: '種類', ranked: false, unit: '件',
            places: [['cash', CASH_GAME, row => row.mode === CASH_GAME], ['gift', 'チップ配布', row => row.mode !== CASH_GAME]],
            value: row => row.chips, valueLabel: 'チップ', format: v => mjSigned(v),
            tableOf: row => (row.mode === CASH_GAME && chipTables.get(row.match_id)) || [],
            card: chipCardHtml
        });

        /** 大会の対戦は上の対戦記録に出るので、mode の付いた記録（キャッシュゲームと配布）だけを取る */
        async function loadChipHistory(discordId) {
            const query = () => supabaseClient
                .from('activity_logs')
                .select('match_id, user_id, details, created_at')
                .eq('action_type', 'poker');
            const toRow = ({ match_id, user_id, details, created_at }) => ({
                match_id, discord_user_id: user_id, event_datetime: created_at, account_name: details.account_name,
                mode: details.mode, note: details.note, team_name: details.team_name, chips: Number(details.chip_delta || 0)
            });
            try {
                const { data, error } = await query().eq('user_id', discordId).not('details->>mode', 'is', null).order('created_at', { ascending: false }).limit(1000);
                if (error) throw error;
                const rows = (data || []).map(toRow);
                chipHistory.setRows(rows, '全期間');

                const ids = [...new Set(rows.filter(r => r.mode === CASH_GAME && r.match_id).map(r => r.match_id))];
                const chunks = [];
                for (let i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
                const results = await Promise.all(chunks.map(chunk => query().in('match_id', chunk)));
                results.forEach(({ data: players, error: playersError }) => {
                    if (playersError) console.warn('キャッシュゲーム同卓者の取得エラー:', playersError); // 取れなくても本人の増減は出す
                    (players || []).map(toRow).forEach(r => {
                        if (!chipTables.has(r.match_id)) chipTables.set(r.match_id, []);
                        chipTables.get(r.match_id).push(r);
                    });
                });
                chipTables.forEach(table => table.sort((a, b) => b.chips - a.chips).forEach((r, i) => { r.rank = i + 1; }));
                chipHistory.refresh();
            } catch (err) {
                console.error('チップの記録の取得エラー:', err);
            }
        }

        function chipCardHtml(row) {
            const amount = `<b class="${historyTone(row.chips)}">${mjSigned(row.chips)}</b>`;
            if (row.mode !== CASH_GAME) {
                return `<article class="act-item">
                    <span class="act-icon">🎁</span>
                    <div><div class="act-meta">${historyTime(row.event_datetime)}</div><div class="act-text">${mjEsc(row.note || row.mode)}${row.team_name ? ` ・ ${mjEsc(row.team_name)}` : ''}</div></div>
                    <span class="act-amount">🪙 ${amount}</span>
                </article>`;
            }
            const table = chipTables.get(row.match_id) || [];
            return `<article class="act-match is-poker">
                ${historyHeadHtml(row, CASH_GAME, [table.length > 1 && `${table.length}人`])}
                <div class="act-match-body is-single">
                    <div class="act-points ${historyTone(row.chips)}">${mjSigned(row.chips)}<small>チップ</small></div>
                    ${table.length > 1 ? `<details class="mh-details"><summary>同じ卓の${table.length}人の増減</summary><ol class="act-table">${table.map(r => historyPlayerHtml(r, r.chips, mjSigned(r.chips), '')).join('')}</ol></details>` : ''}
                </div>
            </article>`;
        }

        document.addEventListener('DOMContentLoaded', () => {
            document.getElementById('tab-poker-btn')?.addEventListener('shown.bs.tab', loadPokerTables);
        });
