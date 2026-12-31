(async function () {
    initAccordionNav('../');

    const inputEl = document.getElementById('giftcode-input');
    const submitBtn = document.getElementById('giftcode-submit');
    const historyBody = document.getElementById('gift-history-body');
    const adminSection = document.getElementById('gift-admin-section');

    const user = await getCurrentUser();
    const discordId = user?.user_metadata?.provider_id || null;
    const isAdmin = user ? await isCurrentUserAdmin() : false;

    if (adminSection) {
        adminSection.style.display = isAdmin ? 'block' : 'none';
    }

    if (submitBtn) {
        submitBtn.addEventListener('click', handleRedeem);
    }
    if (inputEl) {
        inputEl.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                handleRedeem();
            }
        });
    }

    if (isAdmin) {
        setupAdminUI();
    }

    await loadHistory(discordId);

    async function handleRedeem() {
        if (!inputEl) return;
        const rawInput = inputEl.value.trim();
        const normalized = normalizeGiftCode(rawInput);
        if (!normalized) {
            showResultModal('コードを入力してください', 'text-danger');
            return;
        }

        submitBtn.disabled = true;
        try {
            const { data, error } = await supabaseClient.rpc('redeem_gift_code', {
                p_code: normalized
            });

            if (error) {
                console.error(error);
                showResultModal('エラーが発生しました。少し時間をおいて再度お試しください。', 'text-danger');
                return;
            }

            if (!data?.ok) {
                const message = resolveRedeemErrorMessage(data?.error);
                showResultModal(message, 'text-danger');
                return;
            }

            const rewardText = formatGiftRewards(data, data.badge_name, data.badge_image) || '報酬';
            showResultModal(`${rewardText}を受け取りました`, 'text-success');
            inputEl.value = '';
            await loadHistory(discordId);
        } finally {
            submitBtn.disabled = false;
        }
    }

    function resolveRedeemErrorMessage(code) {
        if (code === 'not_found') return 'コードが違います。';
        if (code === 'already_redeemed') return 'この報酬は既に受け取り済みです';
        if (code === 'exhausted') return 'このコードは使用回数の上限に達しました';
        if (code === 'not_authenticated') return 'ログインしてください';
        if (code === 'no_profile') return 'プロフィールが見つかりません。マイページを開いてからもう一度お試しください';
        if (code === 'not_eligible') return 'あなたはこのコードの対象ではありません';
        return 'エラーが発生しました。';
    }

    function showResultModal(message, className) {
        const messageEl = document.getElementById('giftResultMessage');
        if (messageEl) {
            messageEl.innerHTML = message;
            messageEl.className = `fw-bold ${className || ''}`;
        }
        const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('giftResultModal'));
        modal.show();
    }

    async function loadHistory(currentDiscordId) {
        if (!historyBody) return;
        if (!currentDiscordId) {
            historyBody.innerHTML = '<tr><td colspan="3" class="text-center history-empty">ログインしてください</td></tr>';
            return;
        }

        const { data, error } = await supabaseClient
            .from('gift_code_redemptions')
            .select('redeemed_at, coin, chip, kiganfu, manganfu, badge_id, code_raw')
            .eq('discord_user_id', currentDiscordId)
            .order('redeemed_at', { ascending: false });

        if (error) {
            console.error(error);
            historyBody.innerHTML = '<tr><td colspan="3" class="text-center history-empty">取得に失敗しました</td></tr>';
            return;
        }

        if (!data || data.length === 0) {
            historyBody.innerHTML = '<tr><td colspan="3" class="text-center history-empty">まだ受け取り履歴がありません</td></tr>';
            return;
        }

        // バッジ情報を取得
        const badgeIds = [...new Set(data.filter(r => r.badge_id).map(r => r.badge_id))];
        let badgeMap = {};
        if (badgeIds.length > 0) {
            const { data: badges } = await supabaseClient
                .from('badges')
                .select('id, name, image_url')
                .in('id', badgeIds);
            (badges || []).forEach(b => { badgeMap[b.id] = b; });
        }

        historyBody.innerHTML = data.map((row) => {
            const badge = row.badge_id ? badgeMap[row.badge_id] : null;
            const rewardText = formatGiftRewards(row, badge?.name, badge?.image_url) || '-';
            const redeemedAt = row.redeemed_at ? new Date(row.redeemed_at).toLocaleString('ja-JP') : '-';
            const codeRaw = row.code_raw || '-';
            return `
                <tr>
                    <td>${escapeHtml(codeRaw)}</td>
                    <td>${redeemedAt}</td>
                    <td>${rewardText}</td>
                </tr>
            `;
        }).join('');
    }

    function setupAdminUI() {
        const addBtn = document.getElementById('gift-admin-add-btn');
        const listBtn = document.getElementById('gift-admin-list-btn');
        const addForm = document.getElementById('gift-add-form');
        const addMessage = document.getElementById('gift-add-message');
        const listBody = document.getElementById('gift-admin-table-body');
        const listBadgeSearchInput = document.getElementById('gift-list-badge-search');
        const publicToggle = document.getElementById('gift-add-public');
        const userSelectWrapper = document.getElementById('gift-user-select-wrapper');
        const userSelectArea = document.getElementById('gift-user-select');
        const userSearchInput = document.getElementById('gift-user-search');
        const badgeSelect = document.getElementById('gift-add-badge');
        const badgeSearchInput = document.getElementById('gift-add-badge-search');

        let allProfiles = [];
        let allBadges = [];
        let badgeOptionsHtml = null;

        // 全員に公開トグルの連動
        if (publicToggle && userSelectWrapper) {
            publicToggle.addEventListener('change', () => {
                userSelectWrapper.style.display = publicToggle.checked ? 'none' : 'block';
                if (!publicToggle.checked && allProfiles.length === 0) {
                    loadProfiles();
                }
            });
        }

        // ユーザー検索フィルター
        if (userSearchInput) {
            userSearchInput.addEventListener('input', () => {
                const query = userSearchInput.value.toLowerCase();
                const checks = userSelectArea.querySelectorAll('.form-check');
                checks.forEach(chk => {
                    const label = chk.querySelector('.form-check-label');
                    if (label) {
                        chk.style.display = label.textContent.toLowerCase().includes(query) ? 'block' : 'none';
                    }
                });
            });
        }

        async function loadProfiles() {
            if (!userSelectArea) return;
            userSelectArea.innerHTML = '<div class="text-muted small text-center">読み込み中...</div>';
            const { data, error } = await supabaseClient
                .from('profiles')
                .select('discord_user_id, account_name, avatar_url')
                .order('account_name');

            if (error || !data) {
                userSelectArea.innerHTML = '<div class="text-danger small text-center">取得失敗</div>';
                return;
            }

            allProfiles = data.filter(p => p.account_name);
            renderUserCheckboxes();
        }

        async function loadBadges() {
            if (!badgeSelect) return;
            if (allBadges.length > 0) return; // 既に読み込み済み
            const { data, error } = await supabaseClient
                .from('badges')
                .select('id, name, image_url')
                .order('name');

            if (error || !data) return;
            allBadges = data;
            renderBadgeOptions();
        }

        function renderBadgeOptions(selectedId = '', query = '') {
            if (!badgeSelect) return;
            const q = (query || '').trim().toLowerCase();
            const filtered = q
                ? allBadges.filter(b => (b.name || '').toLowerCase().includes(q))
                : allBadges;
            badgeSelect.innerHTML = '<option value="">なし</option>' + filtered.map(b => {
                const selected = b.id === selectedId ? 'selected' : '';
                return `<option value="${escapeHtml(b.id)}" ${selected}>${escapeHtml(b.name)}</option>`;
            }).join('');
        }

        function renderUserCheckboxes(selectedIds = []) {
            if (!userSelectArea) return;
            userSelectArea.innerHTML = allProfiles.map(p => {
                const checked = selectedIds.includes(p.discord_user_id) ? 'checked' : '';
                const avatarSrc = p.avatar_url || '';
                const avatarImg = avatarSrc ? `<img src="${escapeHtml(avatarSrc)}" class="user-avatar" onerror="this.style.display='none'">` : '';
                return `
                    <div class="form-check">
                        <input class="form-check-input gift-user-check" type="checkbox" value="${escapeHtml(p.discord_user_id)}" id="gu-${escapeHtml(p.discord_user_id)}" ${checked}>
                        <label class="form-check-label" for="gu-${escapeHtml(p.discord_user_id)}">${avatarImg}${escapeHtml(p.account_name)}</label>
                    </div>
                `;
            }).join('');
        }

        function getSelectedUserIds() {
            const checks = userSelectArea?.querySelectorAll('.gift-user-check:checked') || [];
            return Array.from(checks).map(c => c.value);
        }

        if (addBtn) {
            addBtn.addEventListener('click', async () => {
                if (!isAdmin) return;
                // フォームリセット
                publicToggle.checked = true;
                userSelectWrapper.style.display = 'none';
                if (userSearchInput) userSearchInput.value = '';
                allProfiles = [];
                await loadBadges();
                if (badgeSearchInput) badgeSearchInput.value = '';
                renderBadgeOptions('', '');
                const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('giftAddModal'));
                modal.show();
            });
        }

        if (listBtn) {
            listBtn.addEventListener('click', async () => {
                if (!isAdmin) return;
                if (listBadgeSearchInput) listBadgeSearchInput.value = '';
                await loadGiftCodes();
                const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('giftListModal'));
                modal.show();
            });
        }

        if (addForm) {
            addForm.addEventListener('submit', async (event) => {
                event.preventDefault();
                if (!isAdmin) return;

                const codeRaw = document.getElementById('gift-add-code').value.trim();
                const coin = Number(document.getElementById('gift-add-coin').value || 0);
                const chip = Number(document.getElementById('gift-add-chip').value || 0);
                const badgeId = badgeSelect?.value || null;
                const isActive = document.getElementById('gift-add-active').checked;
                const remainingRaw = document.getElementById('gift-add-remaining').value.trim();
                const remainingUses = remainingRaw === '' ? null : Number(remainingRaw);
                const isPublic = publicToggle.checked;
                const allowedUserIds = isPublic ? null : getSelectedUserIds();

                addMessage.textContent = '';
                addMessage.className = 'small mt-3';

                if (!codeRaw) {
                    addMessage.textContent = 'コード名を入力してください';
                    addMessage.classList.add('text-danger');
                    return;
                }

                if (coin === 0 && chip === 0 && !badgeId) {
                    addMessage.textContent = 'マネー・チップ・バッジのいずれかを設定してください';
                    addMessage.classList.add('text-danger');
                    return;
                }

                if (!isPublic && (!allowedUserIds || allowedUserIds.length === 0)) {
                    addMessage.textContent = '対象ユーザーを少なくとも1人選択してください';
                    addMessage.classList.add('text-danger');
                    return;
                }

                const createPayload = {
                    p_code_raw: codeRaw,
                    p_coin: coin,
                    p_chip: chip,
                    p_is_active: isActive,
                    p_remaining_uses: remainingUses,
                    p_allowed_user_ids: allowedUserIds,
                    p_badge_id: badgeId || null
                };

                const { data, error } = await supabaseClient.rpc('admin_create_gift_code', createPayload);

                if (error) {
                    console.error(error);
                    addMessage.textContent = '追加に失敗しました';
                    addMessage.classList.add('text-danger');
                    return;
                }

                if (!data?.ok) {
                    const msg = data?.error === 'duplicate' ? '同じコードが既に登録されています' : '追加に失敗しました';
                    addMessage.textContent = msg;
                    addMessage.classList.add('text-danger');
                    return;
                }

                addMessage.textContent = '追加しました';
                addMessage.classList.add('text-success');
                addForm.reset();
                document.getElementById('gift-add-active').checked = true;
                publicToggle.checked = true;
                userSelectWrapper.style.display = 'none';
                if (badgeSearchInput) badgeSearchInput.value = '';
                renderBadgeOptions('', '');
            });
        }

        if (badgeSearchInput) {
            badgeSearchInput.addEventListener('input', () => {
                const selectedId = badgeSelect?.value || '';
                renderBadgeOptions(selectedId, badgeSearchInput.value);
            });
        }

        if (listBody) {
            listBody.addEventListener('click', async (event) => {
                const toggle = event.target.closest('.gift-admin-redeemers');
                if (toggle) {
                    const detailRow = toggle.closest('tr').nextElementSibling;
                    detailRow.hidden = !detailRow.hidden;
                    toggle.setAttribute('aria-expanded', String(!detailRow.hidden));
                    return;
                }
                const button = event.target.closest('.gift-admin-save');
                if (!button) return;
                const row = button.closest('tr');
                const codeId = row?.dataset?.id;
                if (!codeId) return;

                const coin = Number(row.querySelector('.gift-admin-coin')?.value || 0);
                const chip = Number(row.querySelector('.gift-admin-chip')?.value || 0);
                const badgeIdVal = row.querySelector('.gift-admin-badge')?.value || null;
                const isActive = row.querySelector('.gift-admin-active')?.checked ?? false;
                const remainingRaw = row.querySelector('.gift-admin-remaining')?.value?.trim();
                const remainingUses = (remainingRaw === '' || remainingRaw === undefined) ? null : Number(remainingRaw);

                // 許可ユーザーの取得（現在の状態をそのまま保持）
                const allowedUserIdsRaw = row.dataset.allowedUserIds;
                const allowedUserIds = allowedUserIdsRaw ? JSON.parse(allowedUserIdsRaw) : null;

                button.disabled = true;
                button.textContent = '保存中...';

                try {
                    const updatePayload = {
                        p_id: codeId,
                        p_coin: coin,
                        p_chip: chip,
                        p_is_active: isActive,
                        p_remaining_uses: remainingUses,
                        p_allowed_user_ids: allowedUserIds,
                        p_badge_id: badgeIdVal || null
                    };

                    const { data, error } = await supabaseClient.rpc('admin_update_gift_code', updatePayload);

                    if (error || !data?.ok) {
                        console.error(error || data);
                        button.textContent = '失敗';
                        return;
                    }

                    button.textContent = '保存済み';
                } finally {
                    setTimeout(() => {
                        button.textContent = '保存';
                        button.disabled = false;
                    }, 1200);
                }
            });
        }

        // 全員分の受け取り履歴（1回の取得は最大1000件なので分けて読む）
        async function fetchAllRedemptions() {
            const rows = [];
            for (let from = 0; ; from += 1000) {
                const { data, error } = await supabaseClient
                    .from('gift_code_redemptions')
                    .select('id, gift_code_id, code_raw, discord_user_id, account_name, redeemed_at')
                    .order('redeemed_at')
                    .order('id')
                    .range(from, from + 999);
                if (error) return { data: null, error };
                rows.push(...data);
                if (data.length < 1000) return { data: rows, error: null };
            }
        }

        function renderRedeemers(rows, nameMap) {
            return `<ol class="small mb-0">${rows.map(r => {
                const name = nameMap[r.discord_user_id] || r.account_name || r.discord_user_id;
                const at = r.redeemed_at ? new Date(r.redeemed_at).toLocaleString('ja-JP') : '-';
                return `<li>${escapeHtml(name)} <span class="text-muted">${at}</span></li>`;
            }).join('')}</ol>`;
        }

        // 削除済みのコードは一覧に行がないので、コード名ごとにまとめて表の下に出す
        function renderDeletedHistory(rows, nameMap) {
            const groups = new Map();
            rows.filter(r => !r.gift_code_id).forEach(r => {
                const key = r.code_raw || '(コード名なし)';
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(r);
            });
            document.getElementById('gift-deleted-history').style.display = groups.size > 0 ? '' : 'none';
            document.getElementById('gift-deleted-history-body').innerHTML = [...groups].map(([code, list]) => `
                <details class="border-bottom py-2">
                    <summary>${escapeHtml(code)}（${list.length}人）</summary>
                    <div class="pt-2">${renderRedeemers(list, nameMap)}</div>
                </details>
            `).join('');
        }

        async function loadGiftCodes() {
            if (!listBody) return;
            listBody.innerHTML = '<tr><td colspan="11" class="text-center text-muted">読み込み中...</td></tr>';

            const [codesRes, allowedRes, profilesRes, badgesRes, redemptionsRes] = await Promise.all([
                supabaseClient.from('gift_codes').select('*').order('created_at', { ascending: false }),
                supabaseClient.from('gift_code_allowed_users').select('gift_code_id, discord_user_id'),
                supabaseClient.from('profiles').select('discord_user_id, account_name'),
                supabaseClient.from('badges').select('id, name, image_url').order('name'),
                fetchAllRedemptions()
            ]);

            if (codesRes.error) {
                console.error(codesRes.error);
                listBody.innerHTML = '<tr><td colspan="11" class="text-center text-danger">取得に失敗しました</td></tr>';
                return;
            }

            // discord_user_id -> account_name マップ
            const nameMap = {};
            (profilesRes.data || []).forEach(p => {
                nameMap[p.discord_user_id] = p.account_name;
            });

            if (redemptionsRes.error) console.error(redemptionsRes.error);
            const redemptions = redemptionsRes.data || [];
            const redeemedMap = {};
            redemptions.forEach(r => {
                if (r.gift_code_id) (redeemedMap[r.gift_code_id] ||= []).push(r);
            });
            renderDeletedHistory(redemptions, nameMap);

            const data = codesRes.data;
            if (!data || data.length === 0) {
                listBody.innerHTML = '<tr><td colspan="11" class="text-center text-muted">データがありません</td></tr>';
                return;
            }

            // バッジマップ
            const badgeMapLocal = {};
            (badgesRes.data || []).forEach(b => { badgeMapLocal[b.id] = b; });
            allBadges = badgesRes.data || [];

            // 許可ユーザーをコードごとにグループ化
            const allowedMap = {};
            (allowedRes.data || []).forEach(a => {
                if (!allowedMap[a.gift_code_id]) allowedMap[a.gift_code_id] = [];
                allowedMap[a.gift_code_id].push(a.discord_user_id);
            });

            // バッジ選択肢HTML
            badgeOptionsHtml = (selectedId, query = '') => {
                const q = (query || '').trim().toLowerCase();
                const filtered = q
                    ? allBadges.filter(b => (b.name || '').toLowerCase().includes(q))
                    : allBadges;
                return '<option value="">なし</option>' + filtered.map(b => {
                    const selected = b.id === selectedId ? 'selected' : '';
                    return `<option value="${escapeHtml(b.id)}" ${selected}>${escapeHtml(b.name)}</option>`;
                }).join('');
            };

            listBody.innerHTML = data.map((row) => {
                const createdAt = row.created_at ? new Date(row.created_at).toLocaleDateString('ja-JP') : '-';
                const remainingVal = row.remaining_uses !== null && row.remaining_uses !== undefined ? row.remaining_uses : '';
                const allowedIds = allowedMap[row.id] || [];
                const allowedIdsJson = escapeHtml(JSON.stringify(allowedIds));

                let allowedHtml = '<span class="badge bg-success">全員</span>';
                if (allowedIds.length > 0) {
                    const names = allowedIds.map(id => nameMap[id] || id);
                    allowedHtml = names.map(n => `<span class="badge bg-info text-dark allowed-users-badge" title="${escapeHtml(n)}">${escapeHtml(n)}</span>`).join(' ');
                }

                const redeemed = redeemedMap[row.id] || [];
                let redeemedHtml = '<span class="text-muted">0人</span>';
                if (redemptionsRes.error) {
                    redeemedHtml = '<span class="text-danger">取得失敗</span>';
                } else if (redeemed.length > 0) {
                    redeemedHtml = `<button type="button" class="btn btn-sm btn-outline-secondary text-nowrap gift-admin-redeemers" aria-expanded="false">${redeemed.length}人 ▾</button>`;
                }

                return `
                    <tr data-id="${row.id}" data-allowed-user-ids='${allowedIdsJson}'>
                        <td class="small">${escapeHtml(row.code_raw || '')}</td>
                        <td class="small text-muted">${escapeHtml(row.code_norm || '')}</td>
                        <td><input type="number" class="form-control form-control-sm gift-admin-coin" value="${row.coin ?? 0}" min="0"></td>
                        <td><input type="number" class="form-control form-control-sm gift-admin-chip" value="${row.chip ?? 0}" min="0"></td>
                        <td><select class="form-select form-select-sm gift-admin-badge">${badgeOptionsHtml(row.badge_id, listBadgeSearchInput?.value || '')}</select></td>
                        <td><input type="number" class="form-control form-control-sm gift-admin-remaining" value="${remainingVal}" min="0" placeholder="∞"></td>
                        <td class="small">${allowedHtml}</td>
                        <td class="small">${redeemedHtml}</td>
                        <td>
                            <div class="form-check form-switch">
                                <input class="form-check-input gift-admin-active" type="checkbox" ${row.is_active ? 'checked' : ''}>
                            </div>
                        </td>
                        <td class="small">${createdAt}</td>
                        <td><button type="button" class="btn btn-sm btn-outline-primary gift-admin-save">保存</button></td>
                    </tr>
                    <tr hidden><td colspan="11" class="bg-light">${renderRedeemers(redeemed, nameMap)}</td></tr>
                `;
            }).join('');
        }

        if (listBadgeSearchInput) {
            listBadgeSearchInput.addEventListener('input', () => {
                if (!listBody || !badgeOptionsHtml) return;
                const selects = listBody.querySelectorAll('.gift-admin-badge');
                selects.forEach((selectEl) => {
                    const selectedId = selectEl.value || '';
                    selectEl.innerHTML = badgeOptionsHtml(selectedId, listBadgeSearchInput.value);
                });
            });
        }
    }

    function escapeHtml(value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
})();
