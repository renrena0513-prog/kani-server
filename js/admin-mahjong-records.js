// 管理画面「麻雀記録管理」: 一覧・検索・修正・追加・削除
// スコア計算・順位報酬の表・Discord通知の形は js/mahjong-rules.js にある

let recordModal;
let allRecords = []; // 取得した全データ
let filteredRecords = []; // 絞り込み後のデータ（CSVエクスポートでも使う）
let filteredMatches = []; // 絞り込み後の対局（行の配列）の一覧
let recordsShown = 0;
const RECORDS_PER_PAGE = 20;

let recordTeamNames = {}; // チームID → チーム名
let recordProfiles = []; // アカウント選択肢
let recordEdit = null; // 編集中の対局 { matchId, rows, original, paid, ties, inferred }

const recEl = (id) => document.getElementById(id);
const recordDate = (iso) => new Date(iso).toLocaleString('ja-JP', { year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
/** datetime-local 用に、端末の時刻で YYYY-MM-DDTHH:mm にする */
function toLocalInput(iso) {
    const d = new Date(iso);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const signClassOf = (n) => (n > 0 ? 'rec-plus' : n < 0 ? 'rec-minus' : '');

document.addEventListener('DOMContentLoaded', () => {
    const modalElement = recEl('recordModal');
    if (!modalElement) return;
    recordModal = new bootstrap.Modal(modalElement, { backdrop: 'static' });

    ['rec-filter-tournament', 'rec-filter-match', 'rec-filter-mode', 'rec-filter-date', 'rec-sort'].forEach(id => recEl(id).addEventListener('change', applyRecordFilters));
    recEl('rec-search').addEventListener('input', applyRecordFilters);
    recEl('rec-reset').addEventListener('click', () => {
        ['rec-search', 'rec-filter-tournament', 'rec-filter-match', 'rec-filter-mode', 'rec-filter-date'].forEach(id => { recEl(id).value = ''; });
        recEl('rec-sort').value = 'desc';
        applyRecordFilters();
    });
    recEl('rec-more').addEventListener('click', renderMoreRecords);
    recEl('rec-list').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-match]');
        if (!btn) return;
        if (btn.dataset.action === 'edit') openRecordEditor(btn.dataset.match);
        else deleteMatch(btn.dataset.match);
    });

    const form = recEl('record-form');
    form.addEventListener('submit', (e) => e.preventDefault());
    form.addEventListener('input', onRecordInput);
    form.addEventListener('change', onRecordInput);
    form.addEventListener('click', onRecordButton);
    recEl('rec-undo').addEventListener('click', () => { fillRecordForm(); updateRecordPreview(); });
    recEl('rec-save').addEventListener('click', saveRecord);

    fetchRecords();
});

// ===== 一覧 =====

async function fetchRecords() {
    try {
        // APIは1回に1000行までしか返さないので、残りをまとめて取りに行く
        const size = 1000;
        const page = (i, options) => supabaseClient.from('match_results').select('*', options)
            .order('event_datetime', { ascending: false }).order('id').range(i * size, (i + 1) * size - 1);
        const first = await page(0, { count: 'exact' });
        if (first.error) throw first.error;
        const rest = await Promise.all(Array.from({ length: Math.max(0, Math.ceil((first.count || 0) / size) - 1) }, (_, i) => page(i + 1)));
        const failed = rest.find(r => r.error);
        if (failed) throw failed.error;
        allRecords = [...first.data, ...rest.flatMap(r => r.data)];
        const names = [...new Set(allRecords.map(r => r.tournament_type).filter(Boolean))];
        const select = recEl('rec-filter-tournament');
        const current = select.value;
        select.innerHTML = '<option value="">全大会</option>' + names.map(n => `<option>${escapeHtml(n)}</option>`).join('');
        select.value = names.includes(current) ? current : '';
        recEl('rec-tournaments').innerHTML = names.map(n => `<option value="${escapeHtml(n)}"></option>`).join('');
        applyRecordFilters(true);
    } catch (err) {
        console.error('記録取得エラー:', err);
        recEl('rec-list').innerHTML = `<p class="text-danger py-4 mb-0">記録を読み込めませんでした: ${escapeHtml(err.message)}</p>`;
    }
}

/** keepShown: 保存後の再読み込みなどで、表示していた件数を保つ */
function applyRecordFilters(keepShown = false) {
    const words = recEl('rec-search').value.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
    const [tournament, match, mode, date] = ['rec-filter-tournament', 'rec-filter-match', 'rec-filter-mode', 'rec-filter-date'].map(id => recEl(id).value);

    const groups = new Map();
    allRecords.forEach(r => {
        if (!groups.has(r.match_id)) groups.set(r.match_id, []);
        groups.get(r.match_id).push(r);
    });
    filteredMatches = [...groups.values()].filter(rows => {
        const r = rows[0];
        if (tournament && r.tournament_type !== tournament) return false;
        if (match && !(r.match_mode || '').startsWith(match)) return false;
        if (mode && r.mahjong_mode !== mode && r.game_type !== mode) return false;
        if (date && toLocalInput(r.event_datetime).slice(0, 10) !== date) return false;
        if (!words.length) return true;
        const text = rows.map(p => `${p.account_name} ${p.team_name || ''}`).join(' ').normalize('NFKC').toLowerCase();
        return words.every(w => text.includes(w)); // 「名前 名前」で同卓した対局を探せる
    });
    const dir = recEl('rec-sort').value === 'asc' ? 1 : -1;
    filteredMatches.forEach(rows => rows.sort((a, b) => (a.rank || 99) - (b.rank || 99)));
    filteredMatches.sort((a, b) => dir * (new Date(a[0].event_datetime) - new Date(b[0].event_datetime)));
    filteredRecords = filteredMatches.flat();

    const target = keepShown === true ? Math.max(recordsShown, RECORDS_PER_PAGE) : RECORDS_PER_PAGE;
    recordsShown = 0;
    recEl('rec-list').innerHTML = filteredMatches.length ? '' : '<p class="text-muted text-center py-4 mb-0">条件に合う対局はありません</p>';
    renderMoreRecords(null, target);
}

function renderMoreRecords(_event, count = RECORDS_PER_PAGE) {
    const next = filteredMatches.slice(recordsShown, recordsShown + count);
    recEl('rec-list').insertAdjacentHTML('beforeend', next.map(recordCardHtml).join(''));
    recordsShown += next.length;
    recEl('rec-count').textContent = `${filteredMatches.length.toLocaleString()}対局中 ${recordsShown.toLocaleString()}件を表示`;
    recEl('rec-more').hidden = recordsShown >= filteredMatches.length;
}

function recordCardHtml(rows) {
    const r = rows[0];
    const { start, players } = getMahjongBase(r.mahjong_mode);
    const diff = rows.reduce((s, p) => s + (p.raw_points || 0), 0) - start * players;
    const body = rows.map(p => `<tr>
        <td><span class="rec-rank r${p.rank}">${p.rank || '-'}</span></td>
        <td class="rec-name">${escapeHtml(p.account_name || '不明')}${p.team_name ? `<small>${escapeHtml(p.team_name)}</small>` : ''}</td>
        <td class="rec-num"><b class="${signClassOf(p.raw_points - start)}">${signedNumber(p.raw_points - start)}</b><small><span>持ち点 </span>${(p.raw_points || 0).toLocaleString()}</small></td>
        <td class="rec-num ${signClassOf(p.final_score)}">${p.final_score === null ? '-' : signedNumber(p.final_score, 1)}</td>
    </tr>`).join('');
    return `<article class="rec-card">
        <header><b>${recordDate(r.event_datetime)}</b><span>${escapeHtml(mahjongMatchLabel(r))}</span>
            ${diff ? `<span class="rec-warn">合計が${signedNumber(diff)}点ずれています</span>` : ''}</header>
        <table><thead><tr><th></th><th></th><th class="rec-num">得点</th><th class="rec-num">スコア</th></tr></thead><tbody>${body}</tbody></table>
        <footer><button type="button" class="btn btn-primary btn-sm" data-action="edit" data-match="${r.match_id}">修正する</button>
            <button type="button" class="btn btn-outline-danger btn-sm" data-action="delete" data-match="${r.match_id}">削除</button></footer>
    </article>`;
}

// ===== 修正・追加の画面 =====

async function loadRecordChoices() {
    const [pRes, tRes] = await Promise.all([
        supabaseClient.from('profiles').select('account_name, discord_user_id').limit(1000),
        supabaseClient.from('teams').select('id, team_name, created_at').limit(1000)
    ]);
    if (pRes.error) throw pRes.error;
    if (tRes.error) throw tRes.error;
    const byName = (key) => (a, b) => (a[key] || '').localeCompare(b[key] || '', 'ja');
    const countOf = (list, key) => list.reduce((m, x) => ({ ...m, [x[key]]: (m[x[key]] || 0) + 1 }), {});

    // 同じ名前の人やチームは、見分けられるように補足を付ける
    const nameCount = countOf(pRes.data, 'account_name');
    recordProfiles = pRes.data.filter(p => p.account_name).sort(byName('account_name')).map(p => ({
        id: p.discord_user_id, name: p.account_name,
        label: nameCount[p.account_name] > 1 ? `${p.account_name}（ID末尾 ${p.discord_user_id.slice(-4)}）` : p.account_name
    }));
    const teamCount = countOf(tRes.data, 'team_name');
    recordTeamNames = Object.fromEntries(tRes.data.map(t => [t.id, t.team_name]));
    const teamOptions = tRes.data.sort(byName('team_name')).map(t => {
        const d = new Date(t.created_at);
        return `<option value="${t.id}">${escapeHtml(t.team_name)}${teamCount[t.team_name] > 1 ? `（${d.getFullYear()}/${d.getMonth() + 1}作成）` : ''}</option>`;
    }).join('');
    return {
        accounts: '<option value="">選択してください</option>' + recordProfiles.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`).join(''),
        teams: '<option value="">なし</option>' + teamOptions
    };
}

function openRecordModal() { return openRecordEditor(null); }

async function openRecordEditor(matchId) {
    toggleLoading(true);
    try {
        const [choices, records, logs] = await Promise.all([
            loadRecordChoices(),
            matchId ? supabaseClient.from('match_results').select('*').eq('match_id', matchId) : { data: [] },
            matchId ? fetchPaidRewards(matchId) : {}
        ]);
        if (records.error) throw records.error;
        if (matchId && !records.data.length) throw new Error('この対局は、ほかの人が削除したか、もう存在しません。');
        const rows = records.data.sort((a, b) => (a.rank || 99) - (b.rank || 99));
        recordEdit = { matchId, rows, paid: logs, choices };
        fillRecordForm();
        recEl('recordModalLabel').textContent = matchId ? '対局の修正' : '対局の追加';
        recEl('rec-save').textContent = matchId ? '修正を保存' : '追加する';
        recEl('rec-undo').hidden = !matchId;
        recEl('rec-info').open = !matchId;
        updateRecordPreview();
        recordModal.show();
    } catch (err) {
        console.error(err);
        alert('データを読み込めませんでした: ' + err.message);
    } finally {
        toggleLoading(false);
    }
}

/** この対局で実際に配った順位報酬 { discordUserId: 合計 }。修正のたびに差額も記録されるので、合計が今の配布額になる */
async function fetchPaidRewards(matchId) {
    const { data, error } = await supabaseClient.from('activity_logs').select('user_id, amount, details').eq('match_id', matchId).eq('action_type', 'mahjong');
    if (error) throw error;
    const paid = {};
    data.filter(l => l.details?.type === '順位報酬').forEach(l => { paid[l.user_id] = (paid[l.user_id] || 0) + (l.amount || 0); });
    return paid;
}

/** 開いたときの状態に戻す */
function fillRecordForm() {
    const { matchId, rows, choices } = recordEdit;
    const r = rows[0] || { event_datetime: new Date().toISOString(), tournament_type: '第三回麻雀大会', match_mode: 'チーム戦', mahjong_mode: '四麻', game_type: '半荘戦' };
    recEl('event_datetime').value = toLocalInput(r.event_datetime);
    recEl('tournament_type').value = r.tournament_type || '';
    recEl('match_mode').value = r.match_mode || '個人戦';
    recEl('mahjong_mode').value = r.mahjong_mode || '四麻';
    recEl('game_type').value = r.game_type || '';
    recEl('hand_count').value = r.hand_count ?? '';

    // 飛び賞・やきとりの有無は保存されていないので、今のスコアになる組み合わせを探す
    const players = rows.map(p => ({ raw: p.raw_points, wins: p.win_count, tie: p.rank }));
    const rule = [[false, false], [true, false], [false, true], [true, true]].find(([tobi, yakitori]) =>
        scoreMahjongMatch({ mode: r.mahjong_mode, gameType: r.game_type, tobi, yakitori }, players)
            .every((s, i) => s.rank === rows[i].rank && Math.abs(s.score - rows[i].final_score) < 0.05));
    recEl('opt_tobi').checked = !!rule?.[0];
    recEl('opt_yakitori').checked = !!rule?.[1];
    recordEdit.inferred = !matchId || !!rule;

    recEl('rec-players').innerHTML = [0, 1, 2, 3].map(i => recordPlayerHtml(i, choices)).join('');
    playerRows().forEach((row, i) => {
        const p = rows[i];
        row.dataset.tie = i;
        if (!p) return;
        const account = row.querySelector('.p-account');
        const accountId = p.discord_user_id || `name:${p.account_name}`;
        if (![...account.options].some(o => o.value === accountId)) account.add(new Option(`${p.account_name}（登録なし）`, accountId));
        account.value = accountId;
        const team = row.querySelector('.p-team');
        const teamId = p.team_id || (p.team_name ? `name:${p.team_name}` : '');
        if (teamId && ![...team.options].some(o => o.value === teamId)) team.add(new Option(`${p.team_name}（削除済み）`, teamId));
        team.value = teamId;
        row.querySelector('.p-raw').value = p.raw_points;
        row.querySelector('.p-win').value = p.win_count || 0;
        row.querySelector('.p-deal').value = p.deal_in_count || 0;
        row.querySelector('.p-bet').value = p.betting_amount ?? '';
        row.querySelector('.p-method').value = p.betting_payment_method || 'マネー';
    });
    recEl('opt_betting').checked = rows.some(p => p.betting_amount !== null);
    recordEdit.original = matchId ? readRecordForm(true) : null;
}

function recordPlayerHtml(i, choices) {
    const stepper = (cls, label) => `<div class="rec-field"><label for="${cls}-${i}">${label}</label><div class="rec-stepper">
        <button type="button" data-step="-1" aria-label="${label}を1減らす">−</button><input type="number" id="${cls}-${i}" class="form-control ${cls}" min="0" value="0">
        <button type="button" data-step="1" aria-label="${label}を1増やす">＋</button></div></div>`;
    return `<div class="rec-player" data-index="${i}">
        <div class="rec-player-head"><span class="rec-rank p-rank">-</span><b class="p-score">-</b><button type="button" class="btn btn-sm btn-outline-primary p-tie" hidden>同点：上の順位にする</button></div>
        <div class="rec-field rec-half p-account-field"><label for="p-account-${i}">アカウント</label><select id="p-account-${i}" class="form-select p-account">${choices.accounts}</select></div>
        <div class="rec-field rec-half p-team-field"><label for="p-team-${i}">チーム</label><select id="p-team-${i}" class="form-select p-team">${choices.teams}</select></div>
        <div class="rec-field rec-wide p-raw-field"><label for="p-raw-${i}">持ち点</label><input type="number" step="100" id="p-raw-${i}" class="form-control p-raw" placeholder="25000">
            <button type="button" class="rec-fit p-fit" hidden></button></div>
        ${stepper('p-win', '和了')}${stepper('p-deal', '放銃')}
        <div class="rec-field rec-wide p-bet-field"><label for="p-bet-${i}">賭け収支</label><div class="input-group"><input type="number" id="p-bet-${i}" class="form-control p-bet" placeholder="なし">
            <select class="form-select p-method" aria-label="支払い方法"><option>マネー</option><option>チップ</option></select></div></div>
    </div>`;
}

const playerRows = () => [...document.querySelectorAll('#rec-players .rec-player')];

/** 入力欄の内容を、保存する形の行にして返す。スコアに関わる入力が元のままなら、保存済みの順位とスコアを変えない */
function readRecordForm(asOriginal = false) {
    const mode = recEl('mahjong_mode').value;
    const rule = { mode, gameType: recEl('game_type').value || null, tobi: recEl('opt_tobi').checked, yakitori: recEl('opt_yakitori').checked };
    const rows = playerRows().slice(0, getMahjongBase(mode).players);
    const bettingOn = recEl('opt_betting').checked;
    const inputs = rows.map(row => {
        const raw = row.querySelector('.p-raw').value;
        return { raw: raw === '' ? NaN : Number(raw), wins: Number(row.querySelector('.p-win').value || 0), tie: Number(row.dataset.tie) };
    });
    const signature = JSON.stringify([mode, getUma(mode, rule.gameType).label, rule.tobi, rule.yakitori,
        inputs.map(p => [p.raw, p.tie, rule.yakitori ? !p.wins : 0])]);
    const old = recordEdit.rows;
    const keepScore = recordEdit.matchId && (asOriginal || signature === recordEdit.original.signature);
    const scored = scoreMahjongMatch(rule, inputs.map(p => ({ ...p, raw: p.raw || 0 })));

    const when = recEl('event_datetime').value;
    const info = {
        // 分までしか入力できないので、変えていなければ元の時刻（秒まで）を残す
        event_datetime: old[0] && toLocalInput(old[0].event_datetime) === when ? old[0].event_datetime : when ? new Date(when).toISOString() : '',
        tournament_type: recEl('tournament_type').value.trim(),
        match_mode: recEl('match_mode').value,
        mahjong_mode: mode,
        game_type: rule.gameType,
        hand_count: recEl('hand_count').value === '' ? null : Number(recEl('hand_count').value)
    };
    const players = rows.map((row, i) => {
        const before = old[i];
        const account = row.querySelector('.p-account').value;
        const team = row.querySelector('.p-team').value;
        const id = account && !account.startsWith('name:') ? account : null;
        const sameAccount = before && account === (before.discord_user_id || `name:${before.account_name}`);
        const sameTeam = before && team === (before.team_id || (before.team_name ? `name:${before.team_name}` : ''));
        const bet = row.querySelector('.p-bet').value;
        const hasBet = bettingOn && bet !== '';
        return {
            discord_user_id: id,
            // 名前は記録した当時のまま残し、人やチームを選び直したときだけ今の名前にする
            account_name: sameAccount ? before.account_name : account.startsWith('name:') ? account.slice(5) : recordProfiles.find(p => p.id === id)?.name || '',
            team_id: team && !team.startsWith('name:') ? team : null,
            team_name: sameTeam ? before.team_name : team.startsWith('name:') ? team.slice(5) : recordTeamNames[team] || null,
            raw_points: inputs[i].raw,
            rank: keepScore && before ? before.rank : scored[i].rank,
            final_score: keepScore && before ? before.final_score : scored[i].score,
            win_count: inputs[i].wins,
            deal_in_count: Number(row.querySelector('.p-deal').value || 0),
            betting_amount: hasBet ? Number(bet) : null,
            betting_payment_method: hasBet ? row.querySelector('.p-method').value : null,
            chip_count: hasBet ? before?.chip_count ?? null : null,
            betting_rate: hasBet ? before?.betting_rate ?? null : null,
            betting_chip_price: hasBet ? before?.betting_chip_price ?? null : null
        };
    });
    return { info, players, signature };
}

function onRecordInput(e) {
    if (e.type === 'change' && e.target.id === 'mahjong_mode') {
        // 三麻は試合方式やチームの選び方は同じで、人数と配給だけが変わる
        playerRows().forEach(row => { row.querySelector('.p-raw').placeholder = getMahjongBase(e.target.value).start; });
    }
    updateRecordPreview();
}

function onRecordButton(e) {
    const btn = e.target.closest('button');
    const row = btn?.closest('.rec-player');
    if (!row) return;
    if (btn.dataset.step) {
        const input = btn.parentElement.querySelector('input');
        input.value = Math.max(0, Number(input.value || 0) + Number(btn.dataset.step));
    } else if (btn.classList.contains('p-fit')) {
        row.querySelector('.p-raw').value = btn.dataset.value;
    } else if (btn.classList.contains('p-tie')) {
        // 同点の中で1つ上の順位の人と入れ替える
        const { players } = readRecordForm();
        const me = players[row.dataset.index];
        const above = players.findIndex(p => p.raw_points === me.raw_points && p.rank === me.rank - 1);
        const other = playerRows()[above];
        if (other) [row.dataset.tie, other.dataset.tie] = [other.dataset.tie, row.dataset.tie];
    }
    updateRecordPreview();
}

// ===== 変更点とマネーの計算 =====

/** 変更点を { 対象: ['持ち点 25,000 → 26,000', ...] } で返す */
function recordChanges(before, after) {
    const changes = [];
    const show = (v) => (v === null || v === undefined || v === '' ? 'なし' : v);
    const list = (pairs) => pairs.filter(([, a, b]) => a !== b).map(([label, a, b]) => `${label} ${show(a)} → ${show(b)}`);
    const num = (v) => (Number.isInteger(v) ? v.toLocaleString('ja-JP') : '');
    const info = list([
        ['日時', recordDate(before.info.event_datetime), after.info.event_datetime && recordDate(after.info.event_datetime)],
        ['大会', before.info.tournament_type, after.info.tournament_type],
        ['方式', before.info.match_mode, after.info.match_mode],
        ['種別', before.info.mahjong_mode, after.info.mahjong_mode],
        ['長さ', before.info.game_type, after.info.game_type],
        ['局数', before.info.hand_count, after.info.hand_count]
    ]);
    if (info.length) changes.push({ name: '対局の情報', items: info });
    for (let i = 0; i < Math.max(before.players.length, after.players.length); i++) {
        const a = before.players[i];
        const b = after.players[i];
        if (!a || !b) { changes.push({ name: (a || b).account_name || '未選択', items: [a ? '対局から外す' : '対局に加える'] }); continue; }
        const bet = (p) => (p.betting_amount === null ? null : `${signedNumber(p.betting_amount)}（${p.betting_payment_method}）`);
        const items = list([
            ['アカウント', a.discord_user_id === b.discord_user_id && a.account_name === b.account_name ? '' : a.account_name, a.discord_user_id === b.discord_user_id && a.account_name === b.account_name ? '' : b.account_name || '未選択'],
            ['チーム', a.team_id === b.team_id && a.team_name === b.team_name ? '' : a.team_name, a.team_id === b.team_id && a.team_name === b.team_name ? '' : b.team_name],
            ['持ち点', num(a.raw_points), num(b.raw_points)],
            ['順位', `${a.rank}位`, `${b.rank}位`],
            ['スコア', signedNumber(a.final_score, 1), signedNumber(b.final_score, 1)],
            ['和了', a.win_count, b.win_count],
            ['放銃', a.deal_in_count, b.deal_in_count],
            ['賭け収支', bet(a), bet(b)]
        ]);
        if (items.length) changes.push({ name: b.account_name || a.account_name, items });
    }
    return changes;
}

/**
 * 保存・削除で動かすマネーとチップ。after が null なら削除
 * @returns {{id:string, name:string, kind:string, method:string, amount:number, rank:?number}[]}
 */
function recordSettlement(before, after, paid) {
    const moves = new Map();
    const add = (p, kind, method, amount) => {
        if (!p.discord_user_id || !amount) return;
        const key = [p.discord_user_id, kind, method].join();
        const m = moves.get(key) || { id: p.discord_user_id, name: p.account_name, kind, method, amount: 0, rank: null };
        m.amount += amount;
        if (kind === '順位報酬' && p.rank && amount > 0) m.rank = p.rank;
        moves.set(key, m);
    };
    const wasPaid = Object.values(paid).some(v => v !== 0);
    Object.entries(paid).forEach(([id, amount]) => {
        const known = before?.players.find(p => p.discord_user_id === id) || after?.players.find(p => p.discord_user_id === id);
        add({ discord_user_id: id, account_name: known?.account_name || recordProfiles.find(p => p.id === id)?.name || id }, '順位報酬', 'マネー', -amount);
    });
    // 順位報酬を配っていない対局は、修正しても配らない
    if (after && (!before || wasPaid)) {
        const table = RANK_REWARD_TABLE[after.info.mahjong_mode]?.[after.info.game_type] || {};
        after.players.forEach(p => add(p, '順位報酬', 'マネー', table[p.rank] || 0));
    }
    before?.players.forEach(p => add(p, '賭け麻雀', p.betting_payment_method || 'マネー', -(p.betting_amount || 0)));
    after?.players.forEach(p => add(p, '賭け麻雀', p.betting_payment_method || 'マネー', p.betting_amount || 0));
    return [...moves.values()].filter(m => m.amount);
}

const settlementText = (m) => `${m.kind === '賭け麻雀' ? '賭け収支 ' : ''}${signedNumber(m.amount)}${m.method}`;

function recordErrors({ info, players }) {
    const errors = [];
    if (!info.event_datetime) errors.push('日時を入力してください');
    if (!info.tournament_type) errors.push('大会名を入力してください');
    if (info.hand_count !== null && !(Number.isInteger(info.hand_count) && info.hand_count >= 0)) errors.push('局数は0以上の整数で入力してください');
    if (players.some(p => !p.account_name)) errors.push('アカウントを全員分選んでください');
    const ids = players.filter(p => p.account_name).map(p => p.discord_user_id || p.account_name);
    if (new Set(ids).size < ids.length) errors.push('同じアカウントが2回選ばれています');
    if (players.some(p => !Number.isInteger(p.raw_points))) errors.push('持ち点を全員分入力してください');
    else if (players.some(p => p.raw_points % 100)) errors.push('持ち点は100点単位で入力してください');
    if (players.some(p => [p.win_count, p.deal_in_count].some(n => !Number.isInteger(n) || n < 0))) errors.push('和了と放銃は0以上の整数で入力してください');
    if (players.some(p => p.betting_amount !== null && !Number.isInteger(p.betting_amount))) errors.push('賭け収支は整数で入力してください');
    return errors;
}

/** 保存はできるが、間違いの可能性があるもの */
function recordWarnings({ info, players }) {
    const warnings = [];
    const { start, players: count } = getMahjongBase(info.mahjong_mode);
    const diff = players.reduce((s, p) => s + (p.raw_points || 0), 0) - start * count;
    if (diff) warnings.push(`持ち点の合計が${Math.abs(diff).toLocaleString()}点${diff > 0 ? '多い' : '足りない'}です`);
    if (info.match_mode === 'チーム戦') {
        const teams = players.map(p => p.team_id || p.team_name).filter(Boolean);
        if (teams.length < players.length) warnings.push('チームが選ばれていない人がいます');
        if (new Set(teams).size < teams.length) warnings.push('同じチームが2回選ばれています');
    }
    if (info.game_type === '半荘戦' && info.hand_count !== null && info.hand_count < 8) warnings.push(`半荘戦なのに${info.hand_count}局です`);
    return warnings;
}

function updateRecordPreview() {
    const form = readRecordForm();
    const { info, players } = form;
    const { original, matchId } = recordEdit;
    const { start, players: count } = getMahjongBase(info.mahjong_mode);
    const total = players.reduce((s, p) => s + (p.raw_points || 0), 0);
    const diff = total - start * count;

    recEl('rec-info-text').textContent = [info.event_datetime && recordDate(info.event_datetime), mahjongMatchLabel(info)].filter(Boolean).join('　');
    recEl('rec-total').innerHTML = `持ち点の合計 <b>${total.toLocaleString()}</b> / ${(start * count).toLocaleString()}　${diff ? `<span class="rec-minus">${signedNumber(diff)}点</span>` : '<span class="rec-plus">一致</span>'}`;

    playerRows().forEach((row, i) => {
        const p = players[i];
        row.hidden = !p;
        if (!p) return;
        const entered = Number.isInteger(p.raw_points);
        const rank = row.querySelector('.p-rank');
        rank.textContent = entered ? p.rank : '-';
        rank.className = `rec-rank p-rank ${entered ? `r${p.rank}` : ''}`;
        row.querySelector('.p-score').innerHTML = entered
            ? `<span class="${signClassOf(p.raw_points - start)}">${signedNumber(p.raw_points - start)}点</span><small>スコア ${signedNumber(p.final_score, 1)}</small>` : '';
        row.querySelector('.p-tie').hidden = !entered || !players.some(o => o !== p && o.raw_points === p.raw_points && o.rank === p.rank - 1);
        row.querySelector('.p-team-field').hidden = info.match_mode !== 'チーム戦' && !p.team_name;
        row.querySelector('.p-bet-field').hidden = !recEl('opt_betting').checked;
        // 合計がずれているとき、この人の持ち点で帳尻を合わせるボタン
        const fit = row.querySelector('.p-fit');
        const fitted = (p.raw_points || 0) - diff;
        fit.hidden = !diff || (!entered && players.filter(o => !Number.isInteger(o.raw_points)).length > 1) || (!matchId && entered);
        fit.dataset.value = fitted;
        fit.textContent = `${fitted.toLocaleString()} にして合計を合わせる`;
        const before = original?.players[i];
        const changed = (sel, on) => row.querySelector(sel).classList.toggle('rec-changed', !!on);
        changed('.p-account', before && (before.discord_user_id !== p.discord_user_id || before.account_name !== p.account_name));
        changed('.p-team', before && (before.team_id !== p.team_id || before.team_name !== p.team_name));
        changed('.p-raw', before && before.raw_points !== p.raw_points);
        changed('.p-win', before && before.win_count !== p.win_count);
        changed('.p-deal', before && before.deal_in_count !== p.deal_in_count);
        changed('.p-bet', before && (before.betting_amount !== p.betting_amount || before.betting_payment_method !== p.betting_payment_method));
    });

    const errors = recordErrors(form);
    const warnings = recordWarnings(form);
    const changes = matchId ? recordChanges(original, form) : [];
    const ready = !errors.length && (!matchId || changes.length);
    const moves = ready ? recordSettlement(original, form, recordEdit.paid) : [];
    const rescored = matchId && !recordEdit.inferred && form.signature !== original.signature;
    const pending = matchId && !changes.length;
    const line = (cls, html) => `<div class="${cls}">${html}</div>`;
    recEl('rec-summary').innerHTML = [
        ...(pending ? [line('text-muted', 'まだ変更はありません')] : errors.map(t => line('rec-error', escapeHtml(t)))),
        ...warnings.map(t => line('rec-caution', escapeHtml(t))),
        rescored ? line('rec-caution', 'この対局のスコアは今の計算式と違う値で保存されていました。保存すると今の計算式のスコアに変わります') : '',
        ...changes.map(c => line('', `<b>${escapeHtml(c.name)}</b>　${c.items.map(escapeHtml).join('、')}`)),
        moves.length ? line('rec-money', `<b>動くマネー</b>　${moves.map(m => `${escapeHtml(m.name)} ${settlementText(m)}`).join('、')}`) : '',
        matchId && changes.length && !Object.values(recordEdit.paid).some(Boolean) ? line('text-muted', '順位報酬を配っていない対局なので、順位報酬は動きません') : ''
    ].join('');
    recEl('rec-save').disabled = !ready;
    recEl('rec-undo').disabled = !changes.length;
}

// ===== 保存・削除 =====

async function getRecordAdminId() {
    const user = await getCurrentUser();
    const id = user?.user_metadata?.provider_id || user?.id;
    if (!id) throw new Error('ログインの有効期限が切れています。ログインし直してください。');
    return id;
}

async function saveRecord() {
    const form = readRecordForm();
    const { original, rows: oldRows } = recordEdit;
    if (recordErrors(form).length) return;
    const warnings = recordWarnings(form);
    if (warnings.length && !confirm(`${warnings.join('\n')}\n\nこのまま保存しますか？`)) return;

    const saveButton = recEl('rec-save');
    saveButton.disabled = true;
    toggleLoading(true);
    try {
        const adminId = await getRecordAdminId();
        const isNew = !recordEdit.matchId;
        const matchId = recordEdit.matchId || crypto.randomUUID();
        if (!isNew) {
            // 開いている間にほかの人が直していたら、上書きやマネーの二重調整になるので止める
            const [now, paid] = await Promise.all([supabaseClient.from('match_results').select('*').eq('match_id', matchId), fetchPaidRewards(matchId)]);
            if (now.error) throw now.error;
            const snapshot = (rows) => JSON.stringify(rows.map(r => JSON.stringify(Object.entries(r).sort())).sort());
            if (snapshot(now.data) !== snapshot(oldRows) || JSON.stringify(Object.entries(paid).sort()) !== JSON.stringify(Object.entries(recordEdit.paid).sort())) {
                throw new Error('開いている間に、この対局が変更されました。画面を閉じて、もう一度開いてください。');
            }
        }
        const moves = recordSettlement(original, form, recordEdit.paid);
        const rows = form.players.map(p => ({ match_id: matchId, ...form.info, ...p, submitted_by_discord_user_id: adminId }));

        // 対局単位で入れ替える。追加に失敗したら元の記録を戻す
        if (!isNew) {
            const { error } = await withMatchClient(supabaseClient.from('match_results').delete().eq('match_id', matchId));
            if (error) throw error;
        }
        const { error } = await withMatchClient(supabaseClient.from('match_results').insert(rows));
        if (error) {
            if (!isNew) {
                const { error: restoreError } = await withMatchClient(supabaseClient.from('match_results').insert(oldRows));
                if (restoreError) {
                    console.error('元に戻せなかった記録:', JSON.stringify(oldRows));
                    throw new Error(`${error.message}\n元の記録も戻せませんでした。この画面を閉じずに、開発者ツールのコンソールに出た内容を控えてください。`);
                }
            }
            throw error;
        }

        const failed = await applySettlement(moves, matchId, isNew ? '追加' : '修正');
        recordModal.hide();
        await sendRecordNotification(isNew, rows, original ? recordChanges(original, form) : [], moves.filter(m => !failed.includes(m)), adminId, original?.info.event_datetime);
        await fetchRecords();
        alert((isNew ? '対局を追加しました。' : '対局を修正しました。') + failedText(failed));
    } catch (err) {
        console.error('保存エラー:', err);
        alert('保存できませんでした: ' + err.message);
    } finally {
        saveButton.disabled = false;
        toggleLoading(false);
    }
}

async function deleteMatch(matchId) {
    toggleLoading(true);
    try {
        const [{ data: rows, error }, paid] = await Promise.all([supabaseClient.from('match_results').select('*').eq('match_id', matchId), fetchPaidRewards(matchId)]);
        if (error) throw error;
        if (!rows.length) throw new Error('この対局はもう削除されています。');
        rows.sort((a, b) => a.rank - b.rank);
        const moves = recordSettlement({ players: rows }, null, paid);
        toggleLoading(false);
        const text = [
            'この対局を削除しますか？元には戻せません。', '',
            `${recordDate(rows[0].event_datetime)}　${mahjongMatchLabel(rows[0])}`,
            ...rows.map(r => `${r.rank}位 ${r.account_name} ${r.raw_points.toLocaleString()}点`),
            ...(moves.length ? ['', '一緒に取り消すマネー', ...moves.map(m => `${m.name} ${settlementText(m)}`)] : [])
        ].join('\n');
        if (!confirm(text)) return;
        toggleLoading(true);
        const { error: delError } = await withMatchClient(supabaseClient.from('match_results').delete().eq('match_id', matchId));
        if (delError) throw delError;
        const failed = await applySettlement(moves, matchId, '削除');
        await fetchRecords();
        if (failed.length) alert('対局を削除しました。' + failedText(failed));
    } catch (err) {
        alert('削除できませんでした: ' + err.message);
    } finally {
        toggleLoading(false);
    }
}

/** マネーとチップを動かし、失敗した分を返す */
async function applySettlement(moves, matchId, context) {
    const failed = [];
    for (const m of moves) {
        const { error } = m.method === 'チップ'
            ? await supabaseClient.rpc('adjust_poker_chips', { p_discord_user_id: m.id, p_chip_delta: m.amount })
            : await supabaseClient.rpc('adjust_user_coins', { p_discord_user_id: m.id, p_coin_delta: m.amount });
        if (error) {
            console.error('残高の調整エラー:', m, error);
            failed.push(m);
            continue;
        }
        // 順位報酬は、次に直すときの「配布済みの額」としてこの記録を使う
        await logActivity(m.id, 'mahjong', { amount: m.amount, matchId, details: { type: m.kind, payment_method: m.method, context: `管理画面で${context}` } });
    }
    return failed;
}

const failedText = (failed) => (failed.length
    ? `\n\n次のマネーは動かせませんでした。ユーザー管理から直してください。\n${failed.map(m => `${m.name} ${settlementText(m)}`).join('\n')}` : '');

// ===== Discord通知 =====

async function sendRecordNotification(isNew, rows, changes, moves, adminId, playedAt) {
    const admin = await getReporterLabel(adminId);
    let embed;
    if (isNew) {
        const rewards = Object.fromEntries(moves.filter(m => m.kind === '順位報酬').map(m => [m.id, m.amount]));
        embed = buildMahjongResultEmbed(rows, { note: '（管理画面から追加）', rewards, reporter: admin });
    } else {
        embed = buildRecordEditEmbed(rows, changes, moves, admin, playedAt);
    }
    try {
        const { error } = await supabaseClient.functions.invoke('notify-discord', { body: { target: 'mahjong', embeds: [embed] } });
        if (error) throw error;
    } catch (err) {
        console.warn('Discord通知失敗:', err);
    }
}

/** 修正の通知。どこが変わったかを先に、直したあとの結果をその下に出す。playedAt は修正前の対局日時 */
function buildRecordEditEmbed(rows, changes, moves, admin, playedAt) {
    const first = rows[0];
    const { start } = getMahjongBase(first.mahjong_mode);
    const fields = changes.map(c => ({
        name: `✏️ ${escapeDiscord(c.name)}`,
        value: c.items.map(t => escapeDiscord(t).replace(/^(\S+) (.*) → (.*)$/, '$1　$2 → **$3**')).join('\n'),
        inline: false
    }));
    fields.push({
        name: '🀄 修正後の結果',
        value: [...rows].sort((a, b) => a.rank - b.rank).map(p =>
            `${mahjongMedal(p.rank)} ${escapeDiscord(p.account_name)}　**${signedNumber(p.raw_points - start)}点**（${signedNumber(p.final_score, 1)}）`).join('\n'),
        inline: false
    });
    if (moves.length) fields.push({ name: '💰 調整したマネー', value: moves.map(m => `${escapeDiscord(m.name)}　${settlementText(m)}`).join('\n'), inline: false });
    fields.push({ name: '\u200b', value: `🛠️ 修正 ${admin}`, inline: false });
    const table = new Date(playedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' });
    return {
        title: `📝 ${table}の卓を修正しました`,
        description: `**${mahjongMatchLabel(first)}**`,
        color: 0xf39c12,
        fields,
        timestamp: new Date().toISOString(),
        footer: { text: `対局ID ${first.match_id}` }
    };
}
