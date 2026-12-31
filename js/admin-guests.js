// 管理画面「招待リンク」タブ（Discordを使わない人の参加用）

function guestCell(content) {
    const td = document.createElement('td');
    td.append(content);
    return td;
}

function guestButton(text, className, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn btn-sm ${className} me-2`;
    btn.textContent = text;
    btn.addEventListener('click', onClick);
    return btn;
}

function fillGuestTable(tbodyId, rows, columns, emptyText) {
    const tbody = document.getElementById(tbodyId);
    if (rows.length > 0) {
        tbody.replaceChildren(...rows);
        return;
    }
    const tr = document.createElement('tr');
    const td = guestCell(emptyText);
    td.colSpan = columns;
    td.className = 'text-center text-muted py-4';
    tr.append(td);
    tbody.replaceChildren(tr);
}

function guestInviteStatus(invite) {
    if (!invite.is_active) return '停止中';
    if (invite.expires_at && new Date(invite.expires_at) <= new Date()) return '期限切れ';
    if (invite.max_uses !== null && invite.used_count >= invite.max_uses) return '満員';
    return '受付中';
}

async function fetchGuestAdmin() {
    const [invites, accounts] = await Promise.all([
        supabaseClient.from('guest_invites').select('*').order('created_at', { ascending: false }),
        supabaseClient.from('guest_accounts').select('guest_id, login_id, created_at').order('created_at', { ascending: false })
    ]);
    const failed = invites.error || accounts.error;
    if (failed) {
        console.error('招待リンク取得エラー:', failed);
        fillGuestTable('guest-invites-body', [], 5, `読み込みに失敗しました: ${failed.message}`);
        fillGuestTable('guest-accounts-body', [], 4, '読み込みに失敗しました');
        return;
    }

    fillGuestTable('guest-invites-body', invites.data.map(invite => {
        const status = guestInviteStatus(invite);
        const actions = document.createElement('div');
        if (status === '受付中') {
            actions.append(guestButton('リンクをコピー', 'btn-outline-primary', () => copyGuestInvite(invite.code)));
        }
        actions.append(invite.is_active
            ? guestButton('停止', 'btn-outline-danger', () => setGuestInviteActive(invite.id, false))
            : guestButton('再開', 'btn-outline-secondary', () => setGuestInviteActive(invite.id, true)));
        actions.append(guestButton('削除', 'btn-danger', () => deleteGuestInvite(invite)));

        const tr = document.createElement('tr');
        tr.append(
            guestCell(invite.label || '（メモなし）'),
            guestCell(`${invite.used_count} / ${invite.max_uses ?? '上限なし'}`),
            guestCell(invite.expires_at ? new Date(invite.expires_at).toLocaleString('ja-JP') : 'なし'),
            guestCell(status),
            guestCell(actions)
        );
        return tr;
    }), 5, '招待リンクはまだありません');

    const names = {};
    if (accounts.data.length > 0) {
        const { data } = await supabaseClient.from('profiles').select('discord_user_id, account_name')
            .in('discord_user_id', accounts.data.map(a => a.guest_id));
        (data || []).forEach(p => { names[p.discord_user_id] = p.account_name; });
    }
    fillGuestTable('guest-accounts-body', accounts.data.map(account => {
        const name = names[account.guest_id] || account.login_id;
        const link = document.createElement('a');
        link.href = `../mypage/index.html?user=${encodeURIComponent(account.guest_id)}`;
        link.textContent = name;

        const tr = document.createElement('tr');
        tr.append(
            guestCell(link),
            guestCell(account.login_id),
            guestCell(new Date(account.created_at).toLocaleDateString('ja-JP')),
            guestCell(guestButton('パスワードを再発行', 'btn-outline-secondary', () => resetGuestPassword(account.guest_id, name)))
        );
        return tr;
    }), 4, 'まだ参加した人はいません');
}

async function copyGuestInvite(code) {
    const url = `${window.location.origin}/join/index.html#${code}`;
    try {
        await navigator.clipboard.writeText(url);
        alert('招待リンクをコピーしました。');
    } catch (e) {
        prompt('このリンクをコピーしてください', url);
    }
}

async function setGuestInviteActive(id, isActive) {
    const { error } = await supabaseClient.from('guest_invites').update({ is_active: isActive }).eq('id', id);
    if (error) alert(`更新に失敗しました: ${error.message}`);
    fetchGuestAdmin();
}

async function deleteGuestInvite(invite) {
    if (!confirm(`招待リンク「${invite.label || 'メモなし'}」を削除しますか？\nこのリンクは使えなくなり、元に戻せません。\n参加済みの人のアカウントは残ります。`)) return;
    const { error } = await supabaseClient.from('guest_invites').delete().eq('id', invite.id);
    if (error) alert(`削除に失敗しました: ${error.message}`);
    fetchGuestAdmin();
}

async function resetGuestPassword(guestId, name) {
    if (!confirm(`「${name}」のパスワードを再発行しますか？\n今のパスワードは使えなくなります。`)) return;
    const { data, error } = await supabaseClient.functions.invoke('guest-auth', {
        body: { action: 'reset_password', guestId }
    });
    if (error || data?.error) {
        alert(`再発行に失敗しました: ${data?.error || error.message}`);
        return;
    }
    prompt(`「${name}」（ログインID: ${data.loginId}）の新しいパスワードです。\nこの画面を閉じると二度と表示できません。本人に伝えてください。`, data.password);
}

document.getElementById('guest-invite-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const days = document.getElementById('invite-days').value;
    const max = document.getElementById('invite-max').value;
    const code = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

    btn.disabled = true;
    const { error } = await supabaseClient.from('guest_invites').insert({
        code,
        label: document.getElementById('invite-label').value.trim(),
        max_uses: max ? Number(max) : null,
        expires_at: days ? new Date(Date.now() + Number(days) * 86400000).toISOString() : null
    });
    btn.disabled = false;
    if (error) {
        alert(`作成に失敗しました: ${error.message}`);
        return;
    }
    e.target.reset();
    fetchGuestAdmin();
    copyGuestInvite(code);
});
