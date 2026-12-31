        // ============ 最近の活動ログの読み込み ============
        const ACTIVITY_PER_PAGE = 10;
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

        async function loadActivityLogs() {
            const listEl = document.getElementById('activity-list');
            if (!listEl) return;
            const request = ++activityRequest;
            const filter = document.getElementById('activity-action-filter')?.value || 'all';
            document.getElementById('activity-pagination-area').style.display = 'none';
            listEl.innerHTML = `<div class="mp-skeletons is-rows">${'<div class="mp-skeleton"></div>'.repeat(4)}</div>`;

            try {
                const none = Promise.resolve({ data: [] });

                // 送金・おみくじなど。admin_edit、badge_equip は出さない。麻雀とポーカーの対局は、それぞれの統計の下に出している
                let logsQuery = supabaseClient
                    .from('activity_logs')
                    .select('*')
                    .eq('user_id', targetId)
                    .order('created_at', { ascending: false })
                    .not('action_type', 'in', '(mahjong,poker)')
                    .not('action_type', 'eq', 'admin_edit')
                    .not('action_type', 'eq', 'badge_equip');
                if (filter === 'transfer') logsQuery = logsQuery.in('action_type', ['transfer_send', 'transfer_receive']);
                else if (filter === 'badge') logsQuery = logsQuery.in('action_type', ['badge_transfer', 'badge_receive', 'badge_sell', 'badge_purchase']);
                else if (filter !== 'all') logsQuery = logsQuery.eq('action_type', filter);

                const [logs, badges] = await Promise.all([
                    logsQuery.limit(200),
                    activityBadges ? none : supabaseClient.from('badges').select('id, name, image_url')
                ]);
                if (request !== activityRequest) return;
                if (logs.error) throw logs.error;
                if (!activityBadges) activityBadges = new Map((badges.data || []).map(b => [b.id, b]));

                activityItems = (logs.data || []).map(log => {
                    let details = log.details;
                    if (typeof details === 'string') { try { details = JSON.parse(details); } catch (_) { /* 文字列のまま使う */ } }
                    return { log, details: details || {} };
                }).filter(item => !item.details.is_internal);
                showActivityPage(1);
            } catch (err) {
                if (request !== activityRequest) return;
                console.error('Activity logs error:', err);
                listEl.innerHTML = '<div class="text-center py-4">活動を読み込めませんでした。ページを再読み込みしてください。</div>';
            }
        }

        function showActivityPage(page, scroll = false) {
            const listEl = document.getElementById('activity-list');
            const items = activityItems.slice((page - 1) * ACTIVITY_PER_PAGE, page * ACTIVITY_PER_PAGE);
            listEl.innerHTML = items.length
                ? `<div class="act-list">${items.map(activityLogHtml).join('')}</div>`
                : '<div class="text-center text-muted py-4">活動ログはまだありません</div>';
            const pages = historyPaginationHtml(page, Math.ceil(activityItems.length / ACTIVITY_PER_PAGE), to => `showActivityPage(${to}, true)`);
            document.getElementById('activity-pagination').innerHTML = pages;
            document.getElementById('activity-pagination-area').style.display = pages ? 'block' : 'none';
            if (scroll) historyScrollTo(document.getElementById('activity-section'));
        }

        function activityLogHtml({ log, details }) {
            const type = log.action_type;
            const [icon, label] = ACTIVITY_TYPES[type] || ['📝', type];
            const amount = Number(log.amount || 0);
            const badge = log.badge_id ? activityBadges.get(log.badge_id) : null;
            const badgeName = `「${mjEsc(details.badge_name || badge?.name || 'バッジ')}」`;

            // 相手の名前と画像は、いつも最新のプロフィールから出す
            const otherId = log.target_user_id ? String(log.target_user_id) : '';
            const other = otherId ? allProfiles.find(p => p.discord_user_id === otherId) : null;
            const otherHtml = other
                ? `<img src="${mjEsc(other.avatar_url || HISTORY_AVATAR)}" alt=""><b>${mjEsc(other.account_name || '誰か')}</b>`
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
                <div><div class="act-meta">${mjEsc(label)} ・ ${historyTime(log.created_at)}</div><div class="act-text">${text}</div></div>
                <span class="act-amount ${historyTone(amount)}">${amountHtml}</span>
            </article>`;
        }
