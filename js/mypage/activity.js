        // ============ 最近の活動ログの読み込み ============
        const ACTIVITY_PER_PAGE = 10;
        const ACTIVITY_AVATAR = 'https://cdn.discordapp.com/embed/avatars/0.png';
        const ACTIVITY_TYPES = {
            transfer_send: ['💸', '送金（送）'],
            transfer_receive: ['🧧', '送金（受）'],
            badge_transfer: ['🎁', 'バッジ譲渡'],
            badge_receive: ['📦', 'バッジ受取'],
            badge_sell: ['💴', 'バッジ売却'],
            badge_purchase: ['🛒', 'バッジ購入'],
            omikuji: ['🎋', 'おみくじ'],
            omikuji_chip: ['🪙', 'チップおみくじ'],
            royalty_receive: ['💎', '売上還元'],
            gacha_draw: ['⛩️', 'お賽銭']
        };

        let activityItems = [];           // 新しい順に並べた、今の絞り込みの全件
        let activityBadges = null;        // id → バッジ
        let activityRequest = 0;          // 読み込み中に絞り込みを変えたとき、古い結果を捨てるための番号
        const activityMatches = new Map(); // match_id → 同じ卓の全員の記録

        async function loadActivityLogs() {
            const listEl = document.getElementById('activity-list');
            if (!listEl) return;
            const request = ++activityRequest;
            const filter = document.getElementById('activity-action-filter')?.value || 'all';
            document.getElementById('activity-pagination-area').style.display = 'none';
            document.getElementById('activity-form').innerHTML = '';
            listEl.innerHTML = `<div class="mp-skeletons is-rows">${'<div class="mp-skeleton"></div>'.repeat(4)}</div>`;

            try {
                const none = Promise.resolve({ data: [] });
                const showMatches = filter === 'all' || filter === 'mahjong';

                // 送金・おみくじなど。mahjong（記録用）、admin_edit、badge_equip は出さない
                let logsQuery = supabaseClient
                    .from('activity_logs')
                    .select('*')
                    .eq('user_id', targetId)
                    .order('created_at', { ascending: false })
                    .not('action_type', 'eq', 'mahjong')
                    .not('action_type', 'eq', 'admin_edit')
                    .not('action_type', 'eq', 'badge_equip');
                if (filter === 'transfer') logsQuery = logsQuery.in('action_type', ['transfer_send', 'transfer_receive']);
                else if (filter === 'badge') logsQuery = logsQuery.in('action_type', ['badge_transfer', 'badge_receive', 'badge_sell', 'badge_purchase']);
                else if (filter !== 'all') logsQuery = logsQuery.eq('action_type', filter);

                const [logs, matches, legacy, badges] = await Promise.all([
                    filter === 'mahjong' ? none : logsQuery.limit(200),
                    showMatches ? supabaseClient.from('match_results').select('*').eq('discord_user_id', targetId)
                        .order('event_datetime', { ascending: false }).limit(200) : none,
                    showMatches ? supabaseClient.from('tournament_player_stats_snapshot').select('*').eq('discord_user_id', targetId) : none,
                    activityBadges ? none : supabaseClient.from('badges').select('id, name, image_url')
                ]);
                if (request !== activityRequest) return;
                if (logs.error) throw logs.error;
                if (matches.error) throw matches.error;
                if (!activityBadges) activityBadges = new Map((badges.data || []).map(b => [b.id, b]));

                const logItems = (logs.data || []).map(log => {
                    let details = log.details;
                    if (typeof details === 'string') { try { details = JSON.parse(details); } catch (_) { /* 文字列のまま使う */ } }
                    return { kind: 'log', log, details: details || {}, time: new Date(log.created_at) };
                }).filter(item => !item.details.is_internal);
                const matchItems = (matches.data || []).map(row => ({ kind: 'match', row, time: new Date(row.event_datetime) }));
                // 第一回は通算の記録だけで日時がないので、いちばん古いものとして最後に置く
                const legacyItems = (legacy.data || []).map(row => ({ kind: 'legacy', row, time: new Date(0) }));

                activityItems = [...logItems, ...matchItems, ...legacyItems].sort((a, b) => b.time - a.time);
                document.getElementById('activity-form').innerHTML = activityFormHtml(matchItems.map(m => m.row));
                await showActivityPage(1);
            } catch (err) {
                if (request !== activityRequest) return;
                console.error('Activity logs error:', err);
                listEl.innerHTML = '<div class="text-center py-4">活動を読み込めませんでした。ページを再読み込みしてください。</div>';
            }
        }

        /** 直近10戦の調子 */
        function activityFormHtml(rows) {
            const recent = rows.slice(0, 10);
            if (recent.length < 2) return '';
            const points = recent.reduce((sum, r) => sum + (mahjongPoints(r) || 0), 0);
            const rank = recent.reduce((sum, r) => sum + Number(r.rank || 0), 0) / recent.length;
            return `<div class="act-form">
                <h5>🀄 直近${recent.length}戦</h5>
                <ol class="act-form-places" aria-label="着順（左が最新）">${recent.map(r => `<li class="place-${Number(r.rank)}">${Number(r.rank)}</li>`).join('')}</ol>
                <dl>
                    <div><dt>得点合計</dt><dd class="${activityTone(points)}">${mjSigned(points)}</dd></div>
                    <div><dt>平均順位</dt><dd>${rank.toFixed(2)}</dd></div>
                </dl>
            </div>`;
        }

        async function showActivityPage(page, scroll = false) {
            const listEl = document.getElementById('activity-list');
            const request = activityRequest;
            const totalPages = Math.max(1, Math.ceil(activityItems.length / ACTIVITY_PER_PAGE));
            const items = activityItems.slice((page - 1) * ACTIVITY_PER_PAGE, page * ACTIVITY_PER_PAGE);
            if (items.length === 0) {
                listEl.innerHTML = '<div class="text-center text-muted py-4">活動ログはまだありません</div>';
                return;
            }

            // このページに出る対局だけ、同じ卓の人の記録も取る
            const missing = items.filter(i => i.kind === 'match' && i.row.match_id && !activityMatches.has(i.row.match_id)).map(i => i.row.match_id);
            if (missing.length > 0) {
                const { data, error } = await supabaseClient.from('match_results').select('*').in('match_id', missing);
                if (request !== activityRequest) return;
                if (error) console.warn('同卓者の取得エラー:', error); // 取れなくても本人の成績は出す
                (data || []).forEach(r => {
                    if (!activityMatches.has(r.match_id)) activityMatches.set(r.match_id, []);
                    activityMatches.get(r.match_id).push(r);
                });
            }

            const render = { match: activityMatchHtml, legacy: activityLegacyHtml, log: activityLogHtml };
            listEl.innerHTML = `<div class="act-list">${items.map(i => render[i.kind](i)).join('')}</div>`;
            renderActivityPagination(page, totalPages);
            if (scroll) window.scrollTo({ top: document.getElementById('activity-section').getBoundingClientRect().top + scrollY - 135, behavior: 'smooth' });
        }

        const activityTone = (v) => (v > 0 ? 'act-plus' : v < 0 ? 'act-minus' : '');
        const activityTime = (time) => time.toLocaleString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
        const activityFact = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

        function activityMatchHtml({ row, time }) {
            const rank = Number(row.rank);
            const points = mahjongPoints(row);
            const score = Number(row.final_score || 0);
            const hands = Number(row.hand_count || 0);
            const perHand = (count) => `${Number(count || 0)}回${hands ? ` <small>${(Number(count || 0) / hands * 100).toFixed(0)}%</small>` : ''}`;
            const chips = [row.match_mode?.replace('（期間外）', ''), row.mahjong_mode, row.game_type].filter(Boolean);
            const table = [...(activityMatches.get(row.match_id) || [])].sort((a, b) => a.rank - b.rank);

            const facts = [activityFact('和了', perHand(row.win_count)), activityFact('放銃', perHand(row.deal_in_count))];
            if (hands) facts.push(activityFact('局数', `${hands}局`));
            if (row.betting_amount != null) {
                const amount = Number(row.betting_amount);
                facts.push(activityFact(row.betting_payment_method === 'チップ' ? 'チップ収支' : 'マネー収支', `<span class="${activityTone(amount)}">${mjSigned(amount)}</span>`));
            }

            return `<article class="act-match">
                <header class="act-match-head">
                    <time>${activityTime(time)}</time>
                    <span class="act-chip is-cup">${mjEsc((row.tournament_type || '麻雀').replace('麻雀大会', ''))}</span>
                    ${chips.map(c => `<span class="act-chip">${mjEsc(c)}</span>`).join('')}
                </header>
                <div class="act-match-body ${table.length > 1 ? '' : 'is-single'}">
                    <div class="act-mine">
                        <div class="act-place place-${rank}"><b>${rank}</b>着</div>
                        <div>
                            <div class="act-points ${activityTone(points ?? score)}">${points == null ? mjScore(score) : mjSigned(points)}<small>${points == null ? 'スコア' : '得点'}</small></div>
                            ${points == null ? '' : `<div class="act-points-sub">スコア ${mjScore(score)} ／ 最終 ${Number(row.raw_points).toLocaleString()}点</div>`}
                        </div>
                        <dl class="act-facts">${facts.join('')}</dl>
                    </div>
                    ${table.length > 1 ? `<ol class="act-table">${table.map(activityPlayerHtml).join('')}</ol>` : ''}
                </div>
            </article>`;
        }

        /** 対局の結果表の1人分 */
        function activityPlayerHtml(r) {
            const profile = allProfiles.find(p => p.discord_user_id === r.discord_user_id);
            const isMe = r.discord_user_id === targetId;
            const name = mjEsc(profile?.account_name || r.account_name || '不明');
            const points = mahjongPoints(r);
            const score = Number(r.final_score || 0);
            return `<li class="${isMe ? 'is-me' : ''}">
                <span class="act-rank place-${Number(r.rank)}">${Number(r.rank)}</span>
                <img src="${mjEsc(profile?.avatar_url || ACTIVITY_AVATAR)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${ACTIVITY_AVATAR}'">
                <span class="act-who">${profile && !isMe ? `<a href="index.html?user=${encodeURIComponent(r.discord_user_id)}">${name}</a>` : `<b>${name}</b>`}${r.team_name ? `<small>${mjEsc(r.team_name)}</small>` : ''}</span>
                <span class="act-score"><b class="${activityTone(points ?? score)}">${points == null ? mjScore(score) : mjSigned(points)}</b>${points == null ? '' : `<small>${Number(r.raw_points).toLocaleString()}点 ／ ${mjScore(score)}</small>`}</span>
            </li>`;
        }

        /** 第一回は対局ごとの記録がなく、通算だけが残っている */
        function activityLegacyHtml({ row }) {
            const score = Number(row.score_total || 0);
            const places = [row.rank1_count, row.rank2_count, row.rank3_count, row.rank4_count];
            return `<article class="act-match">
                <header class="act-match-head"><time>大会の通算成績</time><span class="act-chip is-cup">第一回</span></header>
                <div class="act-match-body is-single"><div class="act-mine">
                    <div class="act-place"><b>${Number(row.matches_played || 0)}</b>試合</div>
                    <div><div class="act-points ${activityTone(score)}">${mjScore(score)}<small>合計スコア</small></div><div class="act-points-sub">最大スコア ${mjScore(Number(row.score_max || 0))}</div></div>
                    <dl class="act-facts">${places.map((n, i) => activityFact(`${i + 1}着`, `${Number(n || 0)}回`)).join('')}</dl>
                </div></div>
            </article>`;
        }

        function activityLogHtml({ log, details, time }) {
            const type = log.action_type;
            const [icon, label] = ACTIVITY_TYPES[type] || ['📝', type];
            const amount = Number(log.amount || 0);
            const badge = log.badge_id ? activityBadges.get(log.badge_id) : null;
            const badgeName = `「${mjEsc(details.badge_name || badge?.name || 'バッジ')}」`;

            // 相手の名前と画像は、いつも最新のプロフィールから出す
            const otherId = log.target_user_id ? String(log.target_user_id) : '';
            const other = otherId ? allProfiles.find(p => p.discord_user_id === otherId) : null;
            const otherHtml = other
                ? `<img src="${mjEsc(other.avatar_url || ACTIVITY_AVATAR)}" alt=""><b>${mjEsc(other.account_name || '誰か')}</b>`
                : otherId ? `ID: ${mjEsc(otherId)}` : '';

            let text = '';
            if (type === 'transfer_send') text = `${otherHtml} へ送金`;
            else if (type === 'transfer_receive') text = `${otherHtml} から受け取り`;
            else if (type === 'badge_transfer') text = `${badgeName}を ${otherHtml} へ譲渡`;
            else if (type === 'badge_receive') text = `${badgeName}を ${otherHtml} から受取`;
            else if (type === 'badge_sell') text = `${badgeName}を売却`;
            else if (type === 'badge_purchase') text = `${badgeName}を購入`;
            else if (type === 'royalty_receive') text = `${badgeName}の売買還元${otherHtml ? `（${otherHtml}）` : ''}`;
            else if (type === 'omikuji' || type === 'omikuji_chip') {
                const rewards = [[details.ticket_reward, '🎫 祈願符'], [details.mangan_ticket_reward, '🧧 満願符']].filter(([n]) => n);
                text = `運勢 <b>${mjEsc(details.rank || '不明')}</b>${rewards.map(([n, name]) => ` ${name} +${Number(n)}枚`).join('')}`;
            } else if (type === 'gacha_draw') {
                const resultType = details.result_type || details.type;
                const mark = badge ? '' : resultType === 'exchange_ticket' ? '🎫 ' : resultType === 'stone' ? '💠 ' : '🎁 ';
                text = `${mark}${mjEsc(badge?.name || details.result_name || details.name || 'アイテム')} を獲得`;
            }

            let amountHtml = '';
            if (type === 'gacha_draw' && log.amount === 0) amountHtml = '🎫 -1'; // マネー0のガチャは祈願符を使っている
            else if (log.amount != null && !(details.ticket_reward && amount === 0)) amountHtml = `${type === 'omikuji_chip' ? '🪙' : '💵'} ${mjSigned(amount)}`;

            return `<article class="act-item">
                <span class="act-icon">${badge ? `<img src="${mjEsc(badge.image_url)}" alt="">` : icon}</span>
                <div><div class="act-meta">${mjEsc(label)} ・ ${activityTime(time)}</div><div class="act-text">${text}</div></div>
                <span class="act-amount ${activityTone(amount)}">${amountHtml}</span>
            </article>`;
        }

        function renderActivityPagination(page, totalPages) {
            const area = document.getElementById('activity-pagination-area');
            area.style.display = totalPages > 1 ? 'block' : 'none';
            if (totalPages <= 1) return;
            const count = window.innerWidth < 576 ? 3 : 7;
            const start = Math.max(1, Math.min(page - Math.floor(count / 2), totalPages - count + 1));
            const end = Math.min(totalPages, start + count - 1);
            const link = (to, label, name, state = '') => `<li class="page-item ${state}"><a class="page-link" href="javascript:void(0)" aria-label="${name}" onclick="showActivityPage(${to}, true)">${label}</a></li>`;
            let html = link(1, '«', '最初のページ', page === 1 ? 'disabled' : '') + link(page - 1, '‹', '前のページ', page === 1 ? 'disabled' : '');
            for (let i = start; i <= end; i++) html += link(i, i, `${i}ページ`, i === page ? 'active' : '');
            html += link(page + 1, '›', '次のページ', page === totalPages ? 'disabled' : '') + link(totalPages, '»', '最後のページ', page === totalPages ? 'disabled' : '');
            document.getElementById('activity-pagination').innerHTML = html;
        }
