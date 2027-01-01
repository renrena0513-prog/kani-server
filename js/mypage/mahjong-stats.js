        // ============ 麻雀統計機能 ============
        // 集計の方法は麻雀大会ランキング（js/mahjong.js）に揃えている。片方を直すときはもう片方も直すこと
        const MAHJONG_MAIN = '第三回麻雀大会';   // 開催中の大会
        const MAHJONG_LEGACY = '第一回麻雀大会'; // 集計済みの記録だけがあり、点数と収支は残っていない
        const MAHJONG_OUTSIDE = '期間外';

        const MAHJONG_SEASONS = [
            [MAHJONG_MAIN, '第三回'], ['第二回麻雀大会', '第二回'], [MAHJONG_LEGACY, '第一回'],
            [MAHJONG_OUTSIDE, '期間外'], ['all', '全シーズン']
        ];
        const MAHJONG_MODES = {
            season: [['team', 'チーム戦'], ['individual_yonma', '個人戦（四麻）'], ['individual_sanma', '個人戦（三麻）']],
            outside: [['individual_yonma', '四麻'], ['individual_sanma', '三麻']],
            all: [
                ['all_everything', 'すべて'], ['all_in', 'すべて期間内'], ['all_out', 'すべて期間外'],
                ['yonma_all', '四麻すべて'], ['yonma_in', '四麻期間内'], ['yonma_out', '四麻期間外'],
                ['sanma_all', '三麻すべて'], ['sanma_in', '三麻期間内'], ['sanma_out', '三麻期間外']
            ]
        };

        let allMahjongRecords = [];
        let myAccountName = ''; // 表示中のプレイヤーの Discord ID
        const mahjongFilter = { season: 'all', mode: 'all_everything', length: 'all' };

        const mjEsc = (v) => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
        const mjSigned = (v, digits = 0) => {
            const n = (digits ? Number(v.toFixed(digits)) : Math.round(v)) || 0; // -0 を 0 にする
            return (n > 0 ? '+' : '') + n.toLocaleString('ja-JP', { minimumFractionDigits: digits, maximumFractionDigits: digits });
        };
        const mjScore = (v) => mjSigned(v, 1);
        const mjPercent = (v) => `${v.toFixed(1)}%`;
        const isLegacyRecord = (r) => r.tournament_type === MAHJONG_LEGACY;
        const isSanmaRecord = (r) => !isLegacyRecord(r) && r.mahjong_mode === '三麻';
        const isYonmaRecord = (r) => isLegacyRecord(r) || r.mahjong_mode === '四麻'; // 第一回は四麻だけ
        // 得点は、最終の点数から持ち点を引いた差分
        const mahjongPoints = (r) => (r.raw_points == null ? null : Number(r.raw_points) - (r.mahjong_mode === '三麻' ? 35000 : 25000));

        /**
         * 指標の一覧。sub はランキングページの指標名、asc は小さいほど上位、limited は規定試合数が必要、signed はプラスとマイナスで色を変える
         */
        const MAHJONG_METRICS = {
            totalPoints: { label: '合計得点', sub: 'total_points', signed: true, format: mjSigned },
            total: { label: '合計スコア', sub: 'all', signed: true, format: mjScore },
            avgPoints: { label: '平均得点', sub: 'avg_points', signed: true, limited: true, format: mjSigned },
            maxPoints: { label: '最大得点', sub: 'max_points', signed: true, limited: true, format: mjSigned },
            avgScore: { label: '平均スコア', sub: 'avg_score', signed: true, limited: true, format: mjScore },
            maxScore: { label: '最大スコア', sub: 'max_score', signed: true, limited: true, format: mjScore },
            avgRank: { label: '平均順位', sub: 'avg_rank', asc: true, limited: true, format: v => v.toFixed(2) },
            topRate: { label: 'トップ率', sub: 'top', limited: true, format: mjPercent },
            avoidRate: { label: 'ラス回避', sub: 'avoid', limited: true, format: mjPercent },
            winRate: { label: '和了率', sub: 'win', limited: true, format: mjPercent },
            dealRate: { label: '放銃率', sub: 'deal', asc: true, limited: true, format: mjPercent },
            skill: { label: 'バランス雀力', sub: 'skill', limited: true, format: mjPercent },
            games: { label: '試合数', sub: 'match_count', format: v => v.toLocaleString() },
            hands: { label: '局数', format: v => v.toLocaleString() },
            money: { label: '収支（マネー）', sub: 'betting_money', signed: true, nonZero: true, format: mjSigned },
            chip: { label: '収支（チップ）', sub: 'betting_chip', signed: true, nonZero: true, format: mjSigned }
        };

        async function loadMahjongStats() {
            try {
                const targetUserId = new URLSearchParams(window.location.search).get('user');
                if (targetUserId) {
                    myAccountName = targetUserId;
                } else {
                    const user = await getCurrentUser();
                    if (!user) return;
                    myAccountName = user.user_metadata.provider_id;
                }

                // 第二回以降の対局。1回に1000件までしか取れないので、分けて全件を取る
                const current = [];
                const pageSize = 1000;
                for (let from = 0; ; from += pageSize) {
                    const { data, error } = await supabaseClient
                        .from('match_results')
                        .select('*')
                        .order('id') // 並びを固定しないと、ページの境目で抜けや重複が起きる
                        .range(from, from + pageSize - 1);
                    if (error) throw error;
                    current.push(...(data || []));
                    if (!data || data.length < pageSize) break;
                }

                const { data: legacy, error: legacyError } = await supabaseClient
                    .from('tournament_player_stats_snapshot')
                    .select('*');
                if (legacyError) console.warn('第一回データ取得スキップ:', legacyError);

                // Discord ID のない古い記録は、名前からプレイヤーを特定する
                const idByName = new Map(allProfiles.map(p => [p.account_name, p.discord_user_id]));
                const tag = (r, fallback) => {
                    const id = String(r.discord_user_id || '').trim();
                    const name = r.nickname || r.account_name || 'Unknown';
                    return {
                        ...r,
                        tournament_type: r.tournament_type || fallback,
                        player_id: id && id !== 'null' ? id : (idByName.get(name) || name),
                        player_name: name
                    };
                };
                allMahjongRecords = [
                    ...current.map(r => tag(r, MAHJONG_MAIN)),
                    ...(legacy || []).map(r => tag(r, MAHJONG_LEGACY))
                ];

                // 開催中の大会に出ていればその成績を、まだなら全シーズンの成績を最初に見せる
                const played = allMahjongRecords.some(r => r.tournament_type === MAHJONG_MAIN && r.player_id === myAccountName);
                mahjongFilter.season = played ? MAHJONG_MAIN : 'all';
                mahjongFilter.mode = played ? 'individual_yonma' : 'all_everything';
                document.getElementById('mj-filters').innerHTML = mahjongFiltersHtml();
                displayMahjongStats();
            } catch (err) {
                console.error('麻雀統計取得エラー:', err);
                document.getElementById('mj-body').innerHTML = '<div class="mj-empty">成績を読み込めませんでした。ページを再読み込みしてください。</div>';
            }
        }

        /** 選んだ大会で使える形式。第一回と第三回に三麻はない */
        function mahjongModeOptions(season) {
            if (season === 'all') return MAHJONG_MODES.all;
            if (season === MAHJONG_OUTSIDE) return MAHJONG_MODES.outside;
            return [MAHJONG_MAIN, MAHJONG_LEGACY].includes(season) ? MAHJONG_MODES.season.slice(0, 2) : MAHJONG_MODES.season;
        }

        /**
         * 大会・形式・長さを変える。同じ操作欄が統計と対局記録の両方にあり、どちらで変えても両方に効く。
         * 対局記録の側で変えたときは、上の統計の高さが変わっても見ている場所がずれないようにする
         */
        function setMahjongFilter(key, value, el) {
            const history = el.closest('#mahjong-history');
            const before = history?.getBoundingClientRect().top;
            mahjongFilter[key] = value;
            if (key === 'season') {
                mahjongFilter.length = 'all';
                const { mode } = mahjongFilter;
                const has = (wanted) => mahjongModeOptions(value).some(([id]) => id === wanted);
                if (!has(mode)) {
                    const wanted = value === 'all' ? 'all_everything' : mode.includes('sanma') ? 'individual_sanma' : 'individual_yonma';
                    mahjongFilter.mode = has(wanted) ? wanted : 'individual_yonma';
                }
            }
            displayMahjongStats();
            if (history) window.scrollBy({ top: history.getBoundingClientRect().top - before, behavior: 'instant' });
        }

        /** 大会と形式で絞り込む（長さはここでは見ない） */
        function filterMahjongRecords() {
            const { season, mode } = mahjongFilter;
            return allMahjongRecords.filter(r => {
                if (season !== 'all' && r.tournament_type !== season) return false;
                if (mode === 'team') return !!r.team_name && (isLegacyRecord(r) || r.match_mode === 'チーム戦');
                if (mode.includes('yonma') && !isYonmaRecord(r)) return false;
                if (mode.includes('sanma') && !isSanmaRecord(r)) return false;
                if (mode.endsWith('_in')) return r.tournament_type !== MAHJONG_OUTSIDE;
                if (mode.endsWith('_out')) return r.tournament_type === MAHJONG_OUTSIDE;
                return true;
            });
        }

        function displayMahjongStats() {
            let records = filterMahjongRecords();

            // 対局の長さは第三回から記録しているので、記録がある範囲だけで選べるようにする
            const hasLength = records.some(r => r.game_type);
            if (!hasLength) mahjongFilter.length = 'all';
            if (mahjongFilter.length !== 'all') records = records.filter(r => r.game_type === mahjongFilter.length);

            showMahjongHistory(records);
            renderMahjongFilters(hasLength);

            const players = calculateMahjongStats(records);
            const me = players.find(p => p.id === myAccountName);
            const body = document.getElementById('mj-body');
            body.innerHTML = me ? mahjongBodyHtml(me, players, records) : '<div class="mj-empty"><span class="mj-empty-tile">🀫</span>この条件の対局記録はありません</div>';
            showMahjongTrend(document.getElementById('mj-trend'), records);
        }

        /** 大会・形式・長さの操作欄。中身は renderMahjongFilters が両方まとめて更新する */
        function mahjongFiltersHtml() {
            return `<div class="mj-seasons" role="group" aria-label="大会">${MAHJONG_SEASONS.map(([value, label]) => `<button type="button" class="mj-pill" data-season="${value}" onclick="setMahjongFilter('season', '${value}', this)">${label}</button>`).join('')}</div>
                <div class="mj-fields">
                    <label class="mj-field">形式<select data-mj="mode" onchange="setMahjongFilter('mode', this.value, this)"></select></label>
                    <label class="mj-field" data-mj="length-field" hidden>長さ<select data-mj="length" onchange="setMahjongFilter('length', this.value, this)"></select></label>
                    <p class="mj-note" data-mj="length-note" hidden>半荘戦と東風戦の区別は、記録がある対局だけを集計しています。</p>
                </div>`;
        }

        function renderMahjongFilters(hasLength) {
            const { season, mode, length } = mahjongFilter;
            const each = (selector, fn) => document.querySelectorAll(`#tab-mahjong ${selector}`).forEach(fn);
            const options = (list, selected) => list.map(([value, label]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`).join('');
            each('[data-season]', el => el.setAttribute('aria-pressed', el.dataset.season === season));
            each('[data-mj="mode"]', el => { el.innerHTML = options(mahjongModeOptions(season), mode); });
            each('[data-mj="length"]', el => { el.innerHTML = options([['all', 'すべて'], ['半荘戦', '半荘戦'], ['東風戦', '東風戦']], length); });
            each('[data-mj="length-field"]', el => { el.hidden = !hasLength; });
            each('[data-mj="length-note"]', el => { el.hidden = length === 'all' || season === MAHJONG_MAIN; });
        }

        /** 率や平均の順位に必要な試合数 */
        const mahjongMinGames = () => (mahjongFilter.season === 'all' ? 100 : 10);

        /** 順位。同じ値なら同じ順位にする */
        function mahjongRank(key, me, players) {
            const metric = MAHJONG_METRICS[key];
            const minGames = metric.limited ? mahjongMinGames() : 0;
            if (me.games < minGames) return { rest: minGames - me.games };
            if (metric.nonZero && me[key] === 0) return {};
            const rivals = players.filter(p => p.games >= minGames && !(metric.nonZero && p[key] === 0));
            const better = rivals.filter(p => (metric.asc ? p[key] < me[key] : p[key] > me[key]));
            return { rank: better.length + 1, total: rivals.length };
        }

        function mahjongMetricHtml(key, me, players, className = 'mj-tile') {
            const metric = MAHJONG_METRICS[key];
            const value = me[key];
            const tone = !metric.signed || !value ? '' : value > 0 ? 'is-plus' : 'is-minus';
            let rankHtml = '';
            let medal = '';
            if (metric.sub) {
                const { rank, total, rest } = mahjongRank(key, me, players);
                if (rank && rank <= 3) medal = ` is-rank${rank}`;
                rankHtml = `<span class="mj-rank">${rank ? `<b>${rank}</b>/${total}位` : rest ? `あと${rest}試合` : '―'}</span>`;
            }
            const inner = `<span class="mj-label">${metric.label}</span><span class="mj-value ${tone}">${metric.format(value)}</span>${rankHtml}`;
            // ランキングページに同じ条件の順位表があるときだけリンクにする（チーム戦はチームごとの順位、長さ別の順位はない）
            const linked = metric.sub && mahjongFilter.mode !== 'team' && mahjongFilter.length === 'all' && mahjongFilter.season !== MAHJONG_OUTSIDE;
            if (!linked) return `<div class="${className}${medal}">${inner}</div>`;
            const query = new URLSearchParams({ tournament: mahjongFilter.season, main: mahjongFilter.mode, sub: metric.sub });
            return `<a class="${className}${medal}" href="../mahjong/index.html?${mjEsc(query)}#rank-player-${encodeURIComponent(myAccountName)}">${inner}</a>`;
        }

        function mahjongBodyHtml(me, players, records) {
            const tiles = (keys) => keys.map(key => mahjongMetricHtml(key, me, players)).join('');
            const group = (title, columns, keys) => `<section class="mj-group"><h5 class="mj-heading">${title}</h5><div class="mj-tiles mj-cols-${columns}">${tiles(keys)}</div></section>`;
            const hasPoints = me.pointGames > 0;
            const minGames = mahjongMinGames();
            const needsMore = me.games < minGames;
            const noData = mahjongFilter.season === MAHJONG_LEGACY; // 第一回は得点と収支の記録がない

            const places = me.places[3] > 0 || me.hasYonma ? 4 : 3;
            const bars = me.places.slice(0, places).map((count, i) => {
                const rate = me.games ? count / me.games * 100 : 0;
                return `<div class="mj-place mj-place${i + 1}">
                    <span class="mj-place-name">${i + 1}着</span>
                    <span class="mj-place-track"><span class="mj-place-bar" style="width:${rate.toFixed(1)}%"></span></span>
                    <span class="mj-place-num">${count}回<small>${rate.toFixed(0)}%</small></span>
                </div>`;
            }).join('');

            return `
                ${needsMore ? `<p class="mj-note mj-note-rank">「あと○試合」の指標は、${minGames}試合以上打つと順位が付きます。</p>` : ''}
                <div class="mj-hero">
                    <div class="mj-hero-main">
                        ${hasPoints ? mahjongMetricHtml('totalPoints', me, players, 'mj-total') : ''}
                        ${mahjongMetricHtml('total', me, players, hasPoints ? 'mj-total mj-total-sub' : 'mj-total')}
                    </div>
                    <div class="mj-places" role="group" aria-label="着順の内訳">${bars}</div>
                </div>
                <div id="mj-trend"></div>
                ${hasPoints ? group('得点とスコア', 4, ['avgPoints', 'maxPoints', 'avgScore', 'maxScore']) : group('スコア', 2, ['avgScore', 'maxScore'])}
                ${group('着順', 3, ['avgRank', 'topRate', 'avoidRate'])}
                ${group('打ち筋', 3, ['winRate', 'dealRate', 'skill'])}
                ${noData ? group('対局数', 2, ['games', 'hands']) : group('対局数と収支', 4, ['games', 'hands', 'money', 'chip'])}
                ${mahjongOpponentsHtml(records)}`;
        }

        function mahjongOpponentsHtml(records) {
            const matches = new Map();
            records.forEach(r => {
                if (!r.match_id) return;
                if (!matches.has(r.match_id)) matches.set(r.match_id, []);
                matches.get(r.match_id).push(r);
            });

            const opponents = new Map();
            matches.forEach(rows => {
                const mine = rows.find(r => r.player_id === myAccountName);
                if (!mine) return;
                rows.forEach(r => {
                    if (r.player_id === myAccountName) return;
                    if (!opponents.has(r.player_id)) opponents.set(r.player_id, { id: r.player_id, name: r.player_name, count: 0, points: 0, score: 0 });
                    const o = opponents.get(r.player_id);
                    o.count++;
                    o.points += (mahjongPoints(mine) || 0) - (mahjongPoints(r) || 0);
                    o.score += Number(mine.final_score || 0) - Number(r.final_score || 0);
                });
            });
            if (opponents.size === 0) return '';

            const list = [...opponents.values()];
            const row = (o, right) => {
                const profile = allProfiles.find(p => p.discord_user_id === o.id);
                const inner = `<img src="${mjEsc(profile?.avatar_url || 'https://cdn.discordapp.com/embed/avatars/0.png')}" alt="" onerror="this.onerror=null;this.src='https://cdn.discordapp.com/embed/avatars/0.png'">
                    <span class="mj-player-name">${mjEsc(profile?.account_name || o.name)}</span>${right}`;
                return profile ? `<a class="mj-player" href="index.html?user=${encodeURIComponent(o.id)}">${inner}</a>` : `<div class="mj-player">${inner}</div>`;
            };
            // 相性は得点差で決め、スコア差を下に添える
            const diff = (o) => `<span class="mj-diff"><b class="${o.points > 0 ? 'is-plus' : 'is-minus'}">${mjSigned(o.points)}</b><small>スコア ${mjScore(o.score)}</small></span>`;
            const byPoints = [...list].sort((a, b) => b.points - a.points);
            const best = byPoints[0].points > 0 ? byPoints[0] : null;
            const worst = byPoints[byPoints.length - 1].points < 0 ? byPoints[byPoints.length - 1] : null;
            const often = [...list].sort((a, b) => b.count - a.count).slice(0, 3);
            const none = '<div class="mj-player mj-player-none">まだいません</div>';

            return `
                <section class="mj-group">
                    <h5 class="mj-heading">対戦相手</h5>
                    <div class="mj-rivals">
                        <div class="mj-rival is-best"><h6>一番勝ち越し</h6>${best ? row(best, diff(best)) : none}</div>
                        <div class="mj-rival is-worst"><h6>一番負け越し</h6>${worst ? row(worst, diff(worst)) : none}</div>
                        <div class="mj-rival mj-rival-wide"><h6>よく対戦するプレイヤー</h6><div class="mj-often">${often.map(o => row(o, `<span class="mj-count">${o.count}試合</span>`)).join('')}</div></div>
                    </div>
                </section>`;
        }

        function calculateMahjongStats(records) {
            const players = new Map();
            records.forEach(r => {
                if (!players.has(r.player_id)) {
                    players.set(r.player_id, {
                        id: r.player_id, games: 0, hands: 0, total: 0, maxScore: -Infinity,
                        totalPoints: 0, maxPoints: -Infinity, pointGames: 0,
                        places: [0, 0, 0, 0], lasts: 0, wins: 0, deals: 0, money: 0, chip: 0, hasYonma: false
                    });
                }
                const p = players.get(r.player_id);
                p.wins += Number(r.win_count || 0);
                p.deals += Number(r.deal_in_count || 0);

                if (isLegacyRecord(r)) {
                    p.hasYonma = true;
                    p.total += Number(r.score_total || 0);
                    p.maxScore = Math.max(p.maxScore, Number(r.score_max || 0));
                    p.games += Number(r.matches_played || 0);
                    p.hands += Number(r.hands_played || 0);
                    [r.rank1_count, r.rank2_count, r.rank3_count, r.rank4_count].forEach((n, i) => { p.places[i] += Number(n || 0); });
                    p.lasts += Number(r.rank4_count || 0);
                    return;
                }

                const score = Number(r.final_score || 0);
                const rank = Number(r.rank);
                const sanma = isSanmaRecord(r);
                p.total += score;
                p.maxScore = Math.max(p.maxScore, score);
                p.games += 1;
                p.hands += Number(r.hand_count || 0);
                if (rank >= 1 && rank <= 4) p.places[rank - 1]++;
                if (rank === (sanma ? 3 : 4)) p.lasts++;
                if (!sanma) p.hasYonma = true;

                const points = mahjongPoints(r);
                if (points != null) {
                    p.totalPoints += points;
                    p.maxPoints = Math.max(p.maxPoints, points);
                    p.pointGames++;
                }
                if (r.betting_amount != null) p[r.betting_payment_method === 'チップ' ? 'chip' : 'money'] += Number(r.betting_amount);
            });

            const per = (value, count) => (count > 0 ? value / count : 0);
            return [...players.values()].map(p => ({
                ...p,
                maxScore: Number.isFinite(p.maxScore) ? p.maxScore : 0,
                maxPoints: Number.isFinite(p.maxPoints) ? p.maxPoints : 0,
                avgScore: per(p.total, p.games),
                avgPoints: per(p.totalPoints, p.pointGames),
                avgRank: per(p.places.reduce((sum, n, i) => sum + n * (i + 1), 0), p.games),
                topRate: per(p.places[0], p.games) * 100,
                avoidRate: p.games > 0 ? (1 - p.lasts / p.games) * 100 : 0,
                // 和了率・放銃率・バランス雀力は局数あたり
                winRate: per(p.wins, p.hands) * 100,
                dealRate: per(p.deals, p.hands) * 100,
                skill: per(p.wins - p.deals, p.hands) * 100
            }));
        }
