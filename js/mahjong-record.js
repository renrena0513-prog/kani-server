console.log('mahjong-record.js version: 2026-12-12-02');
// 麻雀スコア記録ページ用ロジック
let allProfiles = [];
let allTeams = [];
let isAdmin = false;
let userMutantMap = {}; // ミュータント情報を格納

function isMutantBadge(userId, badgeId) {
    if (!userId || !badgeId) return false;
    return userMutantMap[`${userId}_${badgeId}`] === true;
}

// 記録時に順位に応じて自動配布するマネー報酬（賭け麻雀の収支とは別枠で加算）
const RANK_REWARD_TABLE = {
    '四麻': {
        '半荘戦': { 1: 1000, 2: 700, 3: 500, 4: 200 },
        '東風戦': { 1: 500, 2: 350, 3: 250, 4: 100 }
    },
    '三麻': {
        '半荘戦': { 1: 500, 2: 300, 3: 100 },
        '東風戦': { 1: 250, 2: 150, 3: 50 }
    }
};

/** 順位ごとのウマ（スコア単位）。三麻: 0-20 / 四麻東風戦: 5-15 / 四麻半荘戦: 10-30 */
function getUma(mode, gameType) {
    if (mode === '三麻') return { label: '0-20', byRank: { 1: 20, 2: 0, 3: -20 } };
    if (gameType === '東風戦') return { label: '5-15', byRank: { 1: 15, 2: 5, 3: -5, 4: -15 } };
    return { label: '10-30', byRank: { 1: 30, 2: 10, 3: -10, 4: -30 } };
}

const YAKUMAN_TYPES = [
    '天和',
    '地和',
    '大三元',
    '四暗刻',
    '字一色',
    '緑一色',
    '清老頭',
    '国士無双',
    '小四喜',
    '四槓子',
    '九蓮宝燈'
];
const YAKUMAN_BADGE_MAP_YONMA = {
    '天和': '034f1891-58e1-495e-9d04-9a01e3eeb78c',
    '地和': '956f46aa-7bd4-4ac1-804e-80f671db1d12',
    '大三元': '9edc02f7-8a09-41c8-8ca7-71c814e880c9',
    '四暗刻': '97e867e8-7c44-4413-9b76-54641a6c14d2',
    '字一色': '9f1176e5-8e81-4bd2-8165-f78a9b955d07',
    '緑一色': '417ecd82-7eeb-4bfd-946e-760fcf6a6398',
    '清老頭': '39758a47-8389-4898-b2e9-c58c395bf020',
    '国士無双': 'f3b5109a-46bd-40ac-a4a7-7138df16f200',
    '小四喜': 'b85470c4-4ab0-41bc-8454-aa01d53be4a0',
    '四槓子': '1a46eb8c-62fd-4909-a881-2571977c389a',
    '九蓮宝燈': '5a9b1162-dfbf-4441-bb18-124cfa014abe'
};
const YAKUMAN_BADGE_MAP_SANMA = {
    '天和': '6ab2aa9e-5b90-4dc6-afeb-70ff9833cfca',
    '地和': '47982374-adb1-4e5b-90e7-b0edda915a48',
    '大三元': 'b3c8bdf7-809a-4d7a-88bb-29f664432868',
    '四暗刻': '0a6a7322-aa81-417c-b125-8740be4a5d96',
    '字一色': 'bbaf45e3-90f5-4784-a2cb-48b2e02651ca',
    '緑一色': 'bcf41c3f-bd4e-49f0-8900-fdcd2bf0f12e',
    '清老頭': 'b0ec2298-002b-432d-8949-cde75d6c709d',
    '国士無双': '7c2c4567-d535-4de0-a43a-57cc3a21c9bf',
    '小四喜': 'f35e2d78-9c1d-40ea-9316-7a76fb8cc9db',
    '四槓子': 'ab8837f3-17b9-4e6b-976f-3ddef1e377ca',
    '九蓮宝燈': '20b04e04-021d-4eec-b7ad-e81ce40b83c5'
};
let yakumanRowSeq = 0;

function showNotice(message, type = 'info') {
    const modal = document.getElementById('notice-modal');
    const dialog = document.getElementById('notice-dialog');
    const title = document.getElementById('notice-title');
    const body = document.getElementById('notice-message');
    if (!modal || !dialog || !title || !body) return;
    dialog.classList.remove('success', 'warning', 'error', 'info');
    dialog.classList.add(type);
    title.textContent = type === 'success' ? '完了' : type === 'warning' ? '注意' : type === 'error' ? 'エラー' : 'お知らせ';
    body.textContent = message;
    modal.classList.add('active');
}

function closeNotice() {
    const modal = document.getElementById('notice-modal');
    if (modal) modal.classList.remove('active');
}

document.addEventListener('DOMContentLoaded', async () => {
    await checkAdminStatus();
    await fetchProfiles();
    await fetchTeams();
    changeTournament(); // 初期化（大会に応じた選択可否・ヒント表示も反映。内部でchangeMatchMode→本人自動入力も実行される）
    updateRuleDisplay(); // ルール表示の初期設定
});

/**
 * 記録ページを開いた本人（なりすまし中はなりすまし対象）を
 * 1人目のプレイヤー欄に自動入力する。
 * 試合形式の切替時（setupPlayerInputsで欄がリセットされる度）にも呼び出す。
 * チーム戦では、チームに所属していない本人は参加できないため自動入力しない。
 */
async function autoFillSelf() {
    try {
        const effectiveUserId = await getEffectiveUserId();
        if (!effectiveUserId) return;
        const profile = allProfiles.find(p => p.discord_user_id === effectiveUserId);
        if (!profile) return;

        const match = document.getElementById('form-match').value;
        if (match === 'チーム戦' && !profile.team_id) return;

        selectPlayer(1, profile.discord_user_id, profile.account_name || '');
    } catch (err) {
        console.error('本人アカウント自動入力エラー:', err);
    }
}

async function checkAdminStatus() {
    const { data: { user } } = await supabaseClient.auth.getUser();
    if (user) {
        // 管理者チェックは実ユーザー（ログイン中の管理者）で行うべきなので、ログイン中の本人で判定する。
        // ただし、なりすまし中のユーザーが管理者かどうかでUIが変わるのを防ぐため、
        // ログインユーザーが管理者なら常に isAdmin = true にする。
        isAdmin = await isCurrentUserAdmin();
    }
}

async function fetchProfiles() {
    try {
        // プロフィール情報を取得
        const { data, error } = await supabaseClient
            .from('profiles')
            .select('*, is_hidden, badges!equipped_badge_id(id, image_url, name), badges_right:badges!equipped_badge_id_right(id, image_url, name)');
        if (!error) {
            allProfiles = (data || []).filter(p => !p.is_hidden).sort((a, b) => {
                const nameA = a.account_name || "";
                const nameB = b.account_name || "";
                return nameA.localeCompare(nameB, 'ja');
            });
        }

        // ミュータント情報を取得
        const { data: mutantData } = await supabaseClient
            .from('user_badges_new')
            .select('user_id, badge_id, is_mutant')
            .eq('is_mutant', true);

        userMutantMap = {};
        (mutantData || []).forEach(m => {
            userMutantMap[`${m.user_id}_${m.badge_id}`] = true;
        });
    } catch (err) {
        console.error('プロフィール取得エラー:', err);
    }
}

async function fetchTeams() {
    try {
        const [teamsResult, activeResult] = await Promise.all([
            supabaseClient.from('teams').select('*, logo_badge:badges!logo_badge_id(image_url)').order('team_name'),
            supabaseClient.from('profiles').select('team_id').not('team_id', 'is', null)
        ]);
        if (!teamsResult.error) {
            const activeTeamIds = new Set((activeResult.data || []).map(p => p.team_id));
            allTeams = (teamsResult.data || []).filter(t => activeTeamIds.has(t.id));
        }
    } catch (err) {
        console.error('チーム取得エラー:', err);
    }
}

async function changePlayerCount() {
    const mode = document.getElementById('form-mode').value;
    const count = mode === '三麻' ? 3 : 4;
    setupPlayerInputs(count);
    updateRuleDisplay();
    await autoFillSelf(); // 欄がリセットされるので本人を入力し直す
}

function changeTournament() {
    const tournament = document.getElementById('form-tournament').value;
    const modeSelect = document.getElementById('form-mode');
    const matchSelect = document.getElementById('form-match');
    const modeHint = document.getElementById('mode-fixed-hint');
    const matchHint = document.getElementById('match-fixed-hint');

    if (tournament === '期間外') {
        // 期間外: 四麻/三麻 選択可
        modeSelect.disabled = false;
        // 期間外: 個人戦のみ
        matchSelect.value = '個人戦';
        matchSelect.disabled = true;
    } else {
        // 第三回: 四麻固定・ルール変更不可
        modeSelect.value = '四麻';
        modeSelect.disabled = true;
        // 第三回: チーム戦/個人戦どちらも選択可
        matchSelect.disabled = false;
    }
    if (modeHint) modeHint.style.display = modeSelect.disabled ? 'block' : 'none';
    if (matchHint) matchHint.style.display = matchSelect.disabled ? 'block' : 'none';

    // メインランキング集計の注意書きは第三回のみ表示（期間外は対象外）
    const mainRankingNote = document.getElementById('main-ranking-note');
    if (mainRankingNote) mainRankingNote.style.display = (tournament === '期間外') ? 'none' : 'block';

    changeMatchMode();
}

async function changeMatchMode() {
    const mode = document.getElementById('form-mode').value;
    const count = mode === '三麻' ? 3 : 4;

    setupPlayerInputs(count);
    updateRuleDisplay();
    await autoFillSelf(); // 欄がリセットされるので本人を入力し直す

    const yakumanSection = document.getElementById('yakuman-section');
    if (yakumanSection) yakumanSection.style.display = 'block';
}

/**
 * ルール表示（返し点、オカ、ウマ）を更新
 */
function updateRuleDisplay() {
    const mode = document.getElementById('form-mode').value;

    // 四麻 25,000 / 三麻 35,000
    const distPoints = (mode === '三麻' ? 35000 : 25000);
    const returnPoints = (mode === '三麻' ? 40000 : 30000);
    const numPlayers = (mode === '三麻' ? 3 : 4);
    const oka = (returnPoints - distPoints) * numPlayers;

    // UI表示を更新
    const dispDist = document.getElementById('disp-dist-points');
    if (dispDist) dispDist.textContent = `標準 (${distPoints.toLocaleString()}点)`;

    document.getElementById('disp-return-points').textContent = returnPoints.toLocaleString() + '点';
    document.getElementById('disp-uma').textContent = getUma(mode, document.getElementById('form-game-type')?.value).label;
    document.getElementById('disp-oka').textContent = '+' + (oka / 1000).toFixed(1);

    const formulaEl = document.getElementById('disp-score-formula');
    if (formulaEl) {
        formulaEl.textContent = `最終スコア = (得点 − ${returnPoints.toLocaleString()}) ÷ 1,000 + ウマ ± オカ`;
    }
}

/** ゲームタイプでウマが変わるので、ルール表示と賭け収支を更新する */
function changeGameType() {
    updateRuleDisplay();
    updateBettingMoney();
}

// ===== 賭け麻雀設定 =====

function isBettingEnabled() {
    return document.getElementById('betting-yes')?.checked === true;
}

function isBettingYakitoriEnabled() {
    return isBettingEnabled() && document.getElementById('betting-yakitori')?.value === 'yes';
}

function isChipCountEnabled() {
    const priceVal = parseFloat(document.getElementById('betting-chip-price')?.value);
    return isBettingEnabled() && !isNaN(priceVal) && priceVal > 0;
}

function isBettingMoneyEnabled() {
    const rateVal = parseFloat(document.getElementById('betting-rate')?.value);
    return isBettingEnabled() && !isNaN(rateVal) && rateVal > 0;
}

function toggleBettingOptions() {
    const optionsBlock = document.getElementById('betting-options');
    const enabled = isBettingEnabled();
    if (optionsBlock) optionsBlock.style.display = enabled ? '' : 'none';

    const chipPriceInput = document.getElementById('betting-chip-price');
    const rateInput = document.getElementById('betting-rate');

    if (!enabled) {
        // 賭けなしに戻したら、賭け関連の入力もリセット
        const yakitoriSelect = document.getElementById('betting-yakitori');
        if (yakitoriSelect) yakitoriSelect.value = 'none';
        if (chipPriceInput) chipPriceInput.value = '';
        if (rateInput) rateInput.value = '';
    } else {
        // 賭けありにしたら、初期値（祝儀500・レート100）を復元
        if (chipPriceInput && chipPriceInput.value === '') chipPriceInput.value = '500';
        if (rateInput && rateInput.value === '') rateInput.value = '100';
    }
    toggleBettingYakitoriColumns();
    toggleChipCountColumns();
    toggleBettingMoneyColumns();
    updateBettingMoney();
}

function toggleBettingYakitoriColumns() {
    updateBettingMoney();
}

function toggleChipCountColumns() {
    const show = isChipCountEnabled();
    document.querySelectorAll('.betting-chip-col').forEach(col => {
        col.style.display = show ? 'block' : 'none';
    });
    updateBettingMoney();
}

function toggleBettingMoneyColumns() {
    const show = isBettingMoneyEnabled();
    document.querySelectorAll('.betting-money-col').forEach(col => {
        col.style.display = show ? 'block' : 'none';
    });
}


/**
 * 賭け麻雀の収支（お金）とやきとり反映後の順位をプレイヤーごとに計算する。
 * 公式の得点・順位バッジ・ウマオカ・DB保存値には一切影響しない計算用データを返す。
 *
 * 計算順序:
 * 1. やきとり（賭け）対象者は30000点を払い、非対象者に均等に配られる
 *    （対象者間でも30000点を均等に負担、非対象者間でも均等に受け取る）
 * 2. その調整後の点数で収支計算用の順位を決める（通常の順位と異なる場合は「(◯位)」を表示）
 * 3. その順位でウマ・オカを計算し、(調整後得点 + ウマ + オカ) / 1000 × 賭けレート + 祝儀枚数 × 祝儀単価 = 収支
 */
function computeBettingResults() {
    const entries = Array.from(document.querySelectorAll('.player-entry'));
    const moneyEnabled = isBettingMoneyEnabled();
    const paymentMethod = document.getElementById('betting-payment-method')?.value || 'マネー';
    if (entries.length === 0) {
        return { moneyEnabled, paymentMethod, players: [] };
    }

    const mode = document.getElementById('form-mode').value;
    const isSanma = mode === '三麻';
    const distPoints = isSanma ? 35000 : 25000;
    const returnPoints = isSanma ? 40000 : 30000;
    const yakitoriBettingOn = isBettingYakitoriEnabled();
    const rate = parseFloat(document.getElementById('betting-rate')?.value) || 0;
    const chipPriceVal = parseFloat(document.getElementById('betting-chip-price')?.value);
    const chipPrice = (!isNaN(chipPriceVal) && chipPriceVal > 0) ? chipPriceVal : 0;
    const YAKITORI_POOL = 30000;

    const players = entries.map(entry => {
        const idx = entry.dataset.rowIndex;
        const accountInput = entry.querySelector('.player-account');
        const discordUserId = accountInput?.dataset.discordUserId || '';
        const accountName = accountInput?.dataset.accountName || accountInput?.value || '';
        const rawScoreStr = entry.querySelector('.player-score').value;
        const hasScore = rawScoreStr !== '';
        const rawPoints = hasScore ? Number(rawScoreStr) : 0;
        const winCount = Number(entry.querySelector('.player-win').value || 0);
        // やきとり対象は和了数0（＝一度も和了していない）で自動判定する
        const isYakitoriTarget = yakitoriBettingOn && hasScore && winCount === 0;
        const chipInput = entry.querySelector('.player-chip-count');
        const chipCount = chipInput ? (Number(chipInput.value) || 0) : 0;
        const badge = document.getElementById(`rank-badge-${idx}`);
        const officialRankText = badge ? badge.textContent.replace('着', '') : '-';
        const officialRank = (officialRankText === '-' || isNaN(Number(officialRankText))) ? null : Number(officialRankText);
        const profile = discordUserId ? allProfiles.find(pr => pr.discord_user_id === discordUserId) : null;
        const balance = profile ? (paymentMethod === 'チップ' ? (profile.tip || 0) : (profile.coins || 0)) : null;
        return { idx, discordUserId, accountName, hasScore, rawPoints, isYakitoriTarget, chipCount, officialRank, balance };
    });

    const numPlayers = players.length;
    const okaTotal = (returnPoints - distPoints) * numPlayers;

    // 1. やきとり（賭け）による点数の付け替え
    // 非対象者は1人につき必ず10000点を受け取る（対象者の人数に関わらず固定）。
    // 対象者は、非対象者全員への支払い合計（10000×非対象者数）を対象者の人数で均等に負担する。
    // ※受け取る非対象者がまだ一人もいない（入力途中）場合は、対象者自身の収支に
    //   リアルタイムで罰符の目安（30000点）だけ即座に反映する。
    const YAKITORI_GAIN_PER_OTHER = 10000;
    const targets = players.filter(p => p.isYakitoriTarget);
    const others = players.filter(p => !p.isYakitoriTarget);
    if (yakitoriBettingOn && targets.length > 0) {
        if (others.length > 0) {
            const totalPool = YAKITORI_GAIN_PER_OTHER * others.length;
            const payPerTarget = totalPool / targets.length;
            targets.forEach(p => p.adjustedPoints = p.rawPoints - payPerTarget);
            others.forEach(p => p.adjustedPoints = p.rawPoints + YAKITORI_GAIN_PER_OTHER);
        } else {
            targets.forEach(p => p.adjustedPoints = p.rawPoints - YAKITORI_POOL);
        }
    } else {
        players.forEach(p => p.adjustedPoints = p.rawPoints);
    }

    // 2. 調整後の点数で収支計算用の順位を決定
    const ranked = [...players].sort((a, b) => b.adjustedPoints - a.adjustedPoints);
    ranked.forEach((p, i) => { p.moneyRank = i + 1; });

    players.forEach(p => {
        p.showRankDiff = yakitoriBettingOn && p.hasScore && p.officialRank !== null && p.officialRank !== p.moneyRank;
    });

    const uma = getUma(mode, document.getElementById('form-game-type')?.value).byRank;

    let poolBonus = okaTotal;
    players.forEach(p => {
        const baseScore = p.adjustedPoints - returnPoints;
        const umaPoints = (uma[p.moneyRank] || 0) * 1000;
        p.moneyScore = baseScore + umaPoints;
    });
    if (poolBonus > 0) {
        const topRankPlayers = players.filter(p => p.moneyRank === 1);
        const bonusPerWinner = poolBonus / topRankPlayers.length;
        topRankPlayers.forEach(p => { p.moneyScore += bonusPerWinner; });
    }

    // 3. 収支 = 点数収支をレートで換算 + 祝儀収支（レート未入力時は0扱い）
    players.forEach(p => {
        if (!moneyEnabled || !p.hasScore) {
            p.total = 0;
            return;
        }
        const pointsMoney = (p.moneyScore / 1000) * rate;
        const chipMoney = p.chipCount * chipPrice;
        p.total = Math.round(pointsMoney + chipMoney);
    });

    return { moneyEnabled, paymentMethod, rate, chipPrice, players };
}

/**
 * 賭け麻雀の収支（お金）とやきとり反映後の順位の表示を更新する（表示専用）。
 */
function updateBettingMoney() {
    const { moneyEnabled, paymentMethod, players } = computeBettingResults();

    players.forEach(p => {
        const yakitoriMarkEl = document.getElementById(`yakitori-mark-${p.idx}`);
        if (yakitoriMarkEl) yakitoriMarkEl.style.display = p.isYakitoriTarget ? '' : 'none';

        const rankEl = document.getElementById(`betting-rank-${p.idx}`);
        if (rankEl) {
            if (p.showRankDiff) {
                rankEl.textContent = `(${p.moneyRank}位)`;
                rankEl.style.display = '';
            } else {
                rankEl.style.display = 'none';
            }
        }

        const moneyEl = document.getElementById(`betting-money-${p.idx}`);
        const balanceEl = document.getElementById(`betting-balance-${p.idx}`);

        if (!moneyEnabled || p.balance === null) {
            if (balanceEl) balanceEl.style.display = 'none';
        } else {
            const icon = paymentMethod === 'チップ' ? '🪙' : '💵';
            const insufficient = p.hasScore && p.total < 0 && p.balance < Math.abs(p.total);
            if (balanceEl) {
                balanceEl.textContent = `所持: ${icon} ${p.balance.toLocaleString()}`;
                balanceEl.style.display = '';
                balanceEl.classList.toggle('text-danger', insufficient);
                balanceEl.classList.toggle('fw-bold', insufficient);
                balanceEl.classList.toggle('text-muted', !insufficient);
            }
        }

        if (!moneyEl) return;
        if (!moneyEnabled || !p.hasScore) {
            moneyEl.textContent = '0';
            moneyEl.classList.remove('text-success', 'text-danger');
            return;
        }
        moneyEl.textContent = `${p.total >= 0 ? '+' : ''}${p.total.toLocaleString()}`;
        moneyEl.classList.toggle('text-success', p.total > 0);
        moneyEl.classList.toggle('text-danger', p.total < 0);
    });
}

function setupPlayerInputs(count) {
    const container = document.getElementById('players-container');
    container.innerHTML = '';
    const match = document.getElementById('form-match').value;
    const mode = document.getElementById('form-mode').value;
    const isTeamMatch = match === 'チーム戦';

    // チームオプションを生成
    const teamOptions = allTeams.map(t => `<option value="${t.id}">${t.team_name}</option>`).join('');

    // 賭け麻雀関連列の初期表示判定
    const showChipCount = isChipCountEnabled();
    const showBettingMoney = isBettingMoneyEnabled();

    // ③順位ラベル
    const rankLabels = ['1着', '2着', '3着', '4着'];
    // 配給点（プレースホルダー用）
    const defaultScore = (mode === '三麻' ? 35000 : 25000);

    // グローバルで同点順序を管理
    window.tieOrderState = window.tieOrderState || {};

    /**
     * ③順位ラベルの生成（初期表示は「-」）
     * 入力に応じて updateRanks() で更新される
     */
    for (let i = 1; i <= count; i++) {
        container.innerHTML += `
            <div class="player-entry" id="player-row-${i}" data-row-index="${i}">
                <div class="row g-2 align-items-center player-row">
                    <div class="col-auto d-flex align-items-center" style="min-width: 50px;">
                        <span id="rank-badge-${i}" class="badge bg-secondary fs-6 d-flex align-items-center justify-content-center rank-badge" style="height: 38px; width: 40px;">-</span>
                        <span id="betting-rank-${i}" class="small text-danger fw-bold ms-1" style="display: none; white-space: nowrap;"></span>
                    </div>
                    <div class="col team-col" style="display: ${isTeamMatch ? 'block' : 'none'};">
                        <label class="small text-muted">チーム名</label>
                        <div class="custom-dropdown-container">
                            <input type="hidden" class="player-team" id="player-team-input-${i}" value="">
                            <div class="form-control form-control-sm d-flex align-items-center justify-content-between" 
                                 style="cursor: pointer; background: white; padding: 8px 12px; height: 38px;" onclick="showTeamDropdown(${i})">
                                 <div class="d-flex align-items-center gap-2" id="selected-team-display-${i}" style="flex-grow: 1; overflow: hidden;">
                                    <span class="text-muted small">チームを選択</span>
                                 </div>
                                 <span class="small text-muted">▼</span>
                            </div>
                            <div class="custom-dropdown-list" id="team-dropdown-list-${i}"></div>
                        </div>
                    </div>
                    <div class="col account-col">
                        <label class="small text-muted">アカウント名</label>
                        <div class="custom-dropdown-container">
                            <input type="text" class="form-control form-control-sm player-account" 
                                   placeholder="選択または入力" onfocus="showDropdown(${i})" oninput="filterDropdown(${i})" style="cursor: text; background: white;">
                            <div class="selected-player-badge" id="selected-badge-${i}" style="display: none;">
                                <img src="" class="badge-avatar">
                                <div class="badge-left-container mutant-badge-container mini" style="display: none;"></div>
                                <span class="name"></span>
                                <div class="badge-right-container mutant-badge-container mini" style="display: none;"></div>
                                <span class="btn-clear" onclick="clearPlayerFull(${i})">×</span>
                            </div>
                            <div class="custom-dropdown-list" id="dropdown-list-${i}"></div>
                        </div>
                    </div>
                    <div class="col score-col">
                        <label class="small text-muted">得点 <span class="remaining-score text-primary fw-bold" id="remaining-${i}"></span></label>
                        <input type="number" class="form-control form-control-sm player-score" step="100"
                               placeholder="" oninput="updateRemainingScores(); updateRanks(); updateBettingMoney();" onfocus="autoCalculateRemainingScore(${i})">
                    </div>
                    <div class="col win-col">
                        <label class="small text-muted">和了数 <span class="yakitori-mark" id="yakitori-mark-${i}" style="display: none;">🐔</span></label>
                        <input type="number" class="form-control form-control-sm player-win" placeholder="0" min="0"
                               oninput="updateBettingMoney()">
                    </div>
                    <div class="col deal-col">
                        <label class="small text-muted">放銃数</label>
                        <input type="number" class="form-control form-control-sm player-deal" placeholder="0" min="0">
                    </div>
                </div>
                <div class="row g-2 align-items-center player-row-betting mt-1">

                    <div class="col betting-chip-col" style="display: ${showChipCount ? 'block' : 'none'};">
                        <label class="small text-muted">祝儀枚数 <span class="remaining-chip text-primary fw-bold" id="remaining-chip-${i}"></span></label>
                        <input type="number" class="form-control form-control-sm player-chip-count" placeholder="0"
                               oninput="updateRemainingChipCounts(); updateBettingMoney();" onfocus="autoCalculateRemainingChipCount(${i})">
                    </div>
                    <div class="col betting-money-col" style="display: ${showBettingMoney ? 'block' : 'none'};">
                        <label class="small text-muted">収支</label>
                        <div class="form-control form-control-sm fw-bold text-end bg-light" id="betting-money-${i}">0</div>
                        <div class="small text-end mt-1" id="betting-balance-${i}" style="display: none;"></div>
                    </div>
                </div>
            </div>
        `;
    }
    // 初期状態でも一度ランク更新（空の状態にするため）
    updateRanks();
    updateBettingMoney();
}

/**
 * ランク自動計算機能
 * 点数順にソートし、同点の場合は tieOrderState に基づいて解決またはUI表示を行う
 */
function updateRanks() {
    const entries = document.querySelectorAll('.player-entry');
    const scores = [];

    // 1. 全プレイヤーのスコアを収集
    entries.forEach(entry => {
        const idx = entry.dataset.rowIndex;
        const scoreInput = entry.querySelector('.player-score');
        const rawScore = scoreInput.value;
        const score = rawScore === '' ? -Infinity : Number(rawScore); // 未入力は最下位扱い
        const accountInput = entry.querySelector('.player-account');
        const name = accountInput.dataset.accountName || accountInput.value || `プレイヤー${idx}`;

        scores.push({
            id: idx, // 行ID
            name: name,
            score: score,
            isInput: rawScore !== ''
        });
    });

    // 2. スコアで降順ソート
    // 同点の場合は、既存の順序状態があればそれを優先、なければID順（仮）
    scores.sort((a, b) => {
        if (a.score !== b.score) {
            return b.score - a.score;
        }
        return 0; // 同点
    });

    // 3. 同点グループの検出とランク割り当て
    let currentRank = 1;
    let tieGroups = [];
    let rankMap = {}; // { rowId: rank }

    for (let i = 0; i < scores.length; i++) {
        const current = scores[i];

        // 未入力はランク無し
        if (!current.isInput) {
            rankMap[current.id] = '-';
            continue;
        }

        // 既にランクが割り当てられている場合はスキップ（同点グループとして処理済みなど）
        // 今回のロジックでは i を進めるので問題ないはずだが、念のため。

        // 同点グループの検出
        let ties = [current];

        // 次の要素以降を見て、同点なら ties に追加
        let j = i + 1;
        while (j < scores.length && scores[j].score === current.score && scores[j].isInput) {
            ties.push(scores[j]);
            j++;
        }

        if (ties.length > 1) {
            // 同点グループが存在する場合
            // 保存された順序があるか確認
            const tieKey = ties.map(p => p.id).sort().join('_'); // グループ識別キー
            const savedOrder = window.tieOrderState[tieKey];

            if (savedOrder) {
                // 保存された順序に従って並び替え
                // savedOrder に含まれていないIDがある場合（稀なケース）も考慮しつつ
                ties.sort((a, b) => {
                    const idxA = savedOrder.indexOf(String(a.id)); // IDはString化して比較推奨
                    const idxB = savedOrder.indexOf(String(b.id));
                    // 見つからない場合は後ろへ（あるいはID順）
                    if (idxA === -1) return 1;
                    if (idxB === -1) return -1;
                    return idxA - idxB;
                });
            }

            // 常にUIリストに追加（解決後も変更可能にするため）
            tieGroups.push({ key: tieKey, players: ties, startRank: currentRank });

            // ループインデックスを進める (ties.length - 1 分)
            i += ties.length - 1;
        }

        // ランク割り当て
        ties.forEach((player, index) => {
            rankMap[player.id] = currentRank + index;
        });

        currentRank += ties.length;
    }

    // 4. UI更新（バッジ表示）
    entries.forEach(entry => {
        const idx = entry.dataset.rowIndex;
        const badge = document.getElementById(`rank-badge-${idx}`);
        const rank = rankMap[idx];

        badge.textContent = rank === '-' ? '-' : `${rank}着`;

        // 色分け styling
        badge.className = 'badge fs-6 d-flex align-items-center justify-content-center rank-badge'; // reset
        if (rank === 1) badge.classList.add('bg-warning', 'text-dark');
        else if (rank === 2) badge.classList.add('bg-info', 'text-dark');
        else if (rank === 3) badge.classList.add('bg-success');
        else if (rank === 4) badge.classList.add('bg-danger');
        else badge.classList.add('bg-secondary');
    });

    // 5. 同点解決UIの描画
    renderTieResolutionUI(tieGroups);
}

/**
 * 同点解決UIの描画
 */
function renderTieResolutionUI(tieGroups) {
    const container = document.getElementById('tie-resolution-area');
    if (!container) return;

    if (tieGroups.length === 0) {
        container.style.display = 'none';
        container.innerHTML = '';
        return;
    }

    container.style.display = 'block';

    let html = `
        <div class="alert alert-warning border-warning">
            <h5 class="alert-heading fw-bold mb-2">⚠️ 同点の着順判定</h5>
            <p class="mb-3 small">以下のプレイヤーが同点です。実際の順位に合わせて<strong class="text-danger">上（上位）に並び替えてください</strong>。</p>
    `;

    tieGroups.forEach(group => {
        html += `<div class="card mb-3 border-warning"><div class="card-body p-2">`;
        html += `<div class="fw-bold mb-2 text-warning">順位競合 (${group.startRank}着 ～ ${group.startRank + group.players.length - 1}着)</div>`;
        html += `<div class="d-flex flex-column gap-2">`;

        group.players.forEach((p, index) => {
            html += `
                <div class="d-flex align-items-center justify-content-between p-2 bg-light rounded border">
                    <span class="fw-bold text-dark">${p.name}</span>
                    <div class="d-flex align-items-center gap-1">
                        <span class="badge bg-secondary me-2">${p.score.toLocaleString()}点</span>
                        <button type="button" class="btn btn-sm btn-outline-primary" ${index === 0 ? 'disabled' : ''} onclick="moveTieOrder('${group.key}', ${index}, -1)">↑</button>
                        <button type="button" class="btn btn-sm btn-outline-primary" ${index === group.players.length - 1 ? 'disabled' : ''} onclick="moveTieOrder('${group.key}', ${index}, 1)">↓</button>
                    </div>
                </div>
            `;
        });

        html += `</div></div></div>`;
    });

    html += `</div>`;
    container.innerHTML = html;
}

/**
 * 同点順序の変更処理
 */
function moveTieOrder(groupKey, currentIndex, direction) {
    // 現在のグループ情報を再構築（updateRanks内で生成されるため、ここでは簡易的にDOMからではなくデータから再計算したいが、
    // 状態管理が少し複雑。シンプルに、UI描画時に保存された順序またはデフォルト順序がベースになっている）

    // updateRanksを呼ぶ前に、現在の並び順を取得する必要がある。
    // しかし、renderTieResolutionUI は updateRanks の内部データを使っている。
    // なので、moveTieOrder 呼び出し時は、再度 updateRanks と同様のロジックで「現在の並び」を取得し、それを変更して保存する。

    // 簡易実装: updateRanks を呼んで、その中の tieGroups を取得できればベストだが、
    // ここでは window.tieOrderState を更新して updateRanks を呼ぶ形にする。

    // 1. 直前の並び順を特定する必要がある。
    // tieOrderState[groupKey] があればそれが「現在の並び」。なければIDの昇順等がデフォルト。
    // updateRanks と同じロジックで「現在の並び」を再現する。

    const entries = document.querySelectorAll('.player-entry');
    const scores = [];
    entries.forEach(entry => {
        const idx = entry.dataset.rowIndex;
        const score = Number(entry.querySelector('.player-score').value);
        if (!isNaN(score)) scores.push({ id: idx, score: score });
    });

    // IDリストに変換
    const idsInGroup = groupKey.split('_').sort(); // キーに含まれる全ID

    // 現在の保存された順序を取得
    let currentOrder = window.tieOrderState[groupKey];
    if (!currentOrder) {
        // 保存されてない場合は、現状のロジック（score順 -> 同点ならID順など）で並んでいるはずだが...
        // renderTieResolutionUI で表示されている順序 = updateRanks で計算された順序。
        // updateRanks 内では:
        // scores.sort((a,b) => b.score - a.score) -> 安定ソートでないとブラウザ依存だが、
        // ties.sort(...) で savedOrder がなければ変更なし。
        // つまり、renderTieResolutionUI に渡された group.players の順序が「現在の順序」。

        // ここでは少し横着して、groupKey (sort済みのID結合) から、
        // updateRanks を一瞬走らせるか、あるいは引数で渡すのが楽。
        // しかしHTML onclick なので引数は文字列化などが必要。

        // 解決策: moveTieOrder は「現在のDOM上の並び」を見に行くのではなく、
        // window.tieOrderState[groupKey] が無ければ初期順序を作成し、それを入れ替える。

        // 初期順序の再現: 単純にIDソートと仮定（updateRanksの実装依存だが、未定義時の挙動に合わせる）
        // updateRanksの実装: `const tieKey = ties.map(p => p.id).sort().join('_');` keyはIDソートされている。
        // しかし `ties` 配列自体は `scores` (入力順) に依存している可能性が高い。
        // setupPlayerInputs で row-1, row-2... と生成しているため、デフォルトは row ID順になる。
        currentOrder = groupKey.split('_').sort((a, b) => Number(a) - Number(b));
    } else {
        currentOrder = [...currentOrder]; // コピー
    }

    // 入れ替え
    const newIndex = currentIndex + direction;
    if (newIndex >= 0 && newIndex < currentOrder.length) {
        const temp = currentOrder[currentIndex];
        currentOrder[currentIndex] = currentOrder[newIndex];
        currentOrder[newIndex] = temp;

        // 保存
        window.tieOrderState[groupKey] = currentOrder;

        // 再描画
        updateRanks();
    }
}


/**
 * ⑤残り得点を自動計算
 * 自分以外の全員の得点が入力済みで、自分が未入力の場合に残りを自動入力
 */
function autoCalculateRemainingScore(idx) {
    const mode = document.getElementById('form-mode').value;
    const totalExpected = (mode === '三麻') ? 105000 : 100000;
    const count = (mode === '三麻') ? 3 : 4;

    const currentInput = document.querySelector(`#player-row-${idx} .player-score`);

    // 既に値が入力済みなら何もしない
    if (currentInput.value !== '') return;

    // 他のプレイヤーの得点を集計
    let filledCount = 0;
    let sumOthers = 0;

    for (let i = 1; i <= count; i++) {
        if (i === idx) continue;
        const scoreInput = document.querySelector(`#player-row-${i} .player-score`);
        if (scoreInput && scoreInput.value !== '') {
            filledCount++;
            sumOthers += Number(scoreInput.value);
        }
    }

    // 自分以外全員入力済みの場合、残り得点を自動設定
    if (filledCount === count - 1) {
        const remaining = totalExpected - sumOthers;
        currentInput.value = remaining;
        currentInput.select();
        updateRanks();
    }

    // 残り点数表示を更新
    updateRemainingScores();
}

/**
 * 残り点数をリアルタイム表示する関数
 */
function updateRemainingScores() {
    const mode = document.getElementById('form-mode').value;
    const totalExpected = (mode === '三麻') ? 105000 : 100000;
    const count = (mode === '三麻') ? 3 : 4;

    // 入力済み得点の合計を計算
    let totalEntered = 0;
    let emptyCount = 0;

    for (let i = 1; i <= count; i++) {
        const scoreInput = document.querySelector(`#player-row-${i} .player-score`);
        const remaining = document.getElementById(`remaining-${i}`);

        if (scoreInput && scoreInput.value !== '') {
            totalEntered += Number(scoreInput.value);
        } else {
            emptyCount++;
        }
    }

    // 残り点数を計算
    const remainingTotal = totalExpected - totalEntered;

    // 各プレイヤーの残り表示を更新
    for (let i = 1; i <= count; i++) {
        const scoreInput = document.querySelector(`#player-row-${i} .player-score`);
        const remainingSpan = document.getElementById(`remaining-${i}`);

        if (remainingSpan) {
            if (scoreInput && scoreInput.value === '' && emptyCount === 1) {
                // 残り1人だけ未入力の場合、残り点数を表示
                remainingSpan.textContent = `(残${remainingTotal.toLocaleString()})`;
                remainingSpan.style.color = remainingTotal < 0 ? '#dc3545' : '#0d6efd';
            } else if (scoreInput && scoreInput.value === '') {
                remainingSpan.textContent = '';
            } else {
                remainingSpan.textContent = '';
            }
        }
    }
}

/**
 * 祝儀枚数の残り自動計算（得点と同じ処理）
 * 祝儀はプラマイ0になる前提のため、自分以外の全員が入力済みで自分が未入力の場合、
 * 合計が0になるよう残りを自動入力する
 */
function autoCalculateRemainingChipCount(idx) {
    const mode = document.getElementById('form-mode').value;
    const count = (mode === '三麻') ? 3 : 4;

    const currentInput = document.querySelector(`#player-row-${idx} .player-chip-count`);
    if (!currentInput || currentInput.value !== '') return;

    let filledCount = 0;
    let sumOthers = 0;

    for (let i = 1; i <= count; i++) {
        if (i === idx) continue;
        const chipInput = document.querySelector(`#player-row-${i} .player-chip-count`);
        if (chipInput && chipInput.value !== '') {
            filledCount++;
            sumOthers += Number(chipInput.value);
        }
    }

    if (filledCount === count - 1) {
        currentInput.value = -sumOthers;
        currentInput.select();
        updateBettingMoney();
    }

    updateRemainingChipCounts();
}

/**
 * 祝儀枚数の残り（0になるまでの差分）をリアルタイム表示する
 */
function updateRemainingChipCounts() {
    const mode = document.getElementById('form-mode').value;
    const count = (mode === '三麻') ? 3 : 4;

    let totalEntered = 0;
    let emptyCount = 0;

    for (let i = 1; i <= count; i++) {
        const chipInput = document.querySelector(`#player-row-${i} .player-chip-count`);
        if (chipInput && chipInput.value !== '') {
            totalEntered += Number(chipInput.value);
        } else {
            emptyCount++;
        }
    }

    const remainingTotal = 0 - totalEntered;

    for (let i = 1; i <= count; i++) {
        const chipInput = document.querySelector(`#player-row-${i} .player-chip-count`);
        const remainingSpan = document.getElementById(`remaining-chip-${i}`);
        if (!remainingSpan) continue;

        if (chipInput && chipInput.value === '' && emptyCount === 1) {
            remainingSpan.textContent = `(残${remainingTotal.toLocaleString()})`;
            remainingSpan.style.color = remainingTotal < 0 ? '#dc3545' : '#0d6efd';
        } else {
            remainingSpan.textContent = '';
        }
    }
}

// チーム選択時にアカウントをフィルタリング
function filterAccountsByTeam(idx) {
    const teamSelect = document.querySelector(`#player-row-${idx} .player-team`);
    const selectedTeamId = teamSelect.value;

    // 選択済みプレイヤーをクリア
    clearPlayer(idx);
}

/**
 * 他の行で既に選択されているチームIDの集合を返す（自分自身の行は除く）
 */
function getUsedTeamIds(excludeIdx) {
    const used = new Set();
    document.querySelectorAll('.player-entry').forEach(entry => {
        if (String(entry.dataset.rowIndex) === String(excludeIdx)) return;
        const teamInput = entry.querySelector('.player-team');
        if (teamInput && teamInput.value) used.add(teamInput.value);
    });
    return used;
}

/**
 * 他の行で既に選択されているアカウント（discord_user_id）の集合を返す（自分自身の行は除く）
 */
function getUsedAccountIds(excludeIdx) {
    const used = new Set();
    document.querySelectorAll('.player-entry').forEach(entry => {
        if (String(entry.dataset.rowIndex) === String(excludeIdx)) return;
        const accountInput = entry.querySelector('.player-account');
        if (accountInput && accountInput.dataset.discordUserId) used.add(accountInput.dataset.discordUserId);
    });
    return used;
}

/**
 * アカウント候補を絞り込む（同じ人を複数行で選択できないようにする）
 * チーム戦の場合はさらに:
 * - チームが選択済みなら、そのチームの所属者のみ
 * - チーム未選択なら、いずれかのチームに所属していて、かつ他の行で未使用のチームの人のみ
 *   （無所属・他行で使用済みのチームの人は除外）
 */
function getTeamFilteredProfiles(idx, match) {
    const usedAccountIds = getUsedAccountIds(idx);

    if (match !== 'チーム戦') {
        return allProfiles.filter(p => !usedAccountIds.has(p.discord_user_id));
    }

    const teamSelect = document.querySelector(`#player-row-${idx} .player-team`);
    const usedTeamIds = getUsedTeamIds(idx);

    let pool = allProfiles.filter(p => p.team_id);
    if (teamSelect && teamSelect.value) {
        pool = pool.filter(p => p.team_id === teamSelect.value);
    } else {
        pool = pool.filter(p => !usedTeamIds.has(p.team_id));
    }
    return pool.filter(p => !usedAccountIds.has(p.discord_user_id));
}

// ドロップダウンのフィルタリング
function filterDropdown(idx) {
    const input = document.querySelector(`#player-row-${idx} .player-account`);
    const val = input.value.trim();
    const list = document.getElementById(`dropdown-list-${idx}`);

    // 入力が空でも全件表示する（showDropdownと同じロジックを呼ぶのが一番安全だが、ここではフィルタのみ実装）
    const match = document.getElementById('form-match').value;
    let candidates = getTeamFilteredProfiles(idx, match);

    if (val) {
        const normalizedVal = normalizeSearchString(val);
        candidates = candidates.filter(p => {
            const name = normalizeSearchString(p.account_name || '');
            const discordId = normalizeSearchString(p.discord_user_id || '');
            return name.includes(normalizedVal) || discordId.includes(normalizedVal);
        });
    }

    renderDropdownItems(idx, candidates);
    list.style.display = 'block';
}

// ドロップダウン関連
function showDropdown(idx) {
    // 他の開いているドロップダウンを全て閉じ、z-indexをリセット
    document.querySelectorAll('.custom-dropdown-list').forEach(list => {
        list.style.display = 'none';
    });
    document.querySelectorAll('.player-entry').forEach(entry => {
        entry.style.zIndex = '';
        entry.style.position = '';
    });

    const list = document.getElementById(`dropdown-list-${idx}`);
    const playerEntry = document.getElementById(`player-row-${idx}`);

    // 現在のプレイヤーカードを前面に表示
    playerEntry.style.position = 'relative';
    playerEntry.style.zIndex = '1000';

    // チーム戦の場合、選択されたチームでフィルタリング（未選択ならチーム無所属者を除外）
    const match = document.getElementById('form-match').value;
    const filteredProfiles = getTeamFilteredProfiles(idx, match);

    renderDropdownItems(idx, filteredProfiles);
    list.style.display = 'block';

    // 別クリックで閉じる
    setTimeout(() => {
        const h = (e) => {
            if (!list.contains(e.target) && !e.target.classList.contains('player-account')) {
                list.style.display = 'none';
                // z-indexをリセット
                playerEntry.style.zIndex = '';
                playerEntry.style.position = '';
                document.removeEventListener('mousedown', h);
            }
        };
        document.addEventListener('mousedown', h);
    }, 10);
}

function renderDropdownItems(idx, profiles) {
    const list = document.getElementById(`dropdown-list-${idx}`);
    if (profiles.length === 0) {
        list.innerHTML = '<div class="p-2 small text-muted">該当なし</div>';
        return;
    }
    list.innerHTML = profiles.map(p => {
        const display = p.account_name || p.discord_user_id;
        const avatarUrl = p.avatar_url || 'https://ui-avatars.com/api/?name=?&background=1a4d8c&color=fff&size=24';
        const badge = p.badges;
        const badgeRight = p.badges_right;

        // ⑩ミュータントバッジ対応
        let badgeHtmlLeft = '';
        if (badge) {
            const isMutant = isMutantBadge(p.discord_user_id, badge.id);
            badgeHtmlLeft = `
                <div class="mutant-badge-container mini ${isMutant ? 'active' : ''}" style="margin-left: 5px;">
                    <img src="${badge.image_url}" title="${badge.name}" 
                         style="width: 24px; height: 24px; object-fit: contain; border-radius: 4px;">
                    ${isMutant ? MutantBadge.renderShine(true) : ''}
                </div>`;
        }

        let badgeHtmlRight = '';
        if (badgeRight) {
            const isMutant = isMutantBadge(p.discord_user_id, badgeRight.id);
            badgeHtmlRight = `
                <div class="mutant-badge-container mini ${isMutant ? 'active' : ''}" style="margin-left: 5px;">
                    <img src="${badgeRight.image_url}" title="${badgeRight.name}" 
                         style="width: 24px; height: 24px; object-fit: contain; border-radius: 4px;">
                    ${isMutant ? MutantBadge.renderShine(true) : ''}
                </div>`;
        }

        return `
            <div class="dropdown-item-flex" onclick="selectPlayer(${idx}, '${p.discord_user_id}', '${(p.account_name || '').replace(/'/g, "\\'")}')">
                <img src="${avatarUrl}" class="dropdown-avatar" onerror="this.src='https://ui-avatars.com/api/?name=?&background=1a4d8c&color=fff&size=24'">
                ${badgeHtmlLeft}
                <span class="small">${display}</span>
                ${badgeHtmlRight}
            </div>
        `;
    }).join('');
}

function selectPlayer(idx, discordUserId, accountName) {
    const profile = allProfiles.find(p => p.discord_user_id === discordUserId);
    const input = document.querySelector(`#player-row-${idx} .player-account`);
    const badgeContainer = document.getElementById(`selected-badge-${idx}`);

    // discord_user_idとaccount_nameの両方を保存（data属性に）
    input.value = accountName || discordUserId;
    input.dataset.discordUserId = discordUserId;
    input.dataset.accountName = accountName;
    input.style.display = 'none';

    // アバター設定
    const avatarImg = badgeContainer.querySelector('.badge-avatar');
    avatarImg.src = (profile && profile.avatar_url) ? profile.avatar_url : 'https://ui-avatars.com/api/?name=?&background=1a4d8c&color=fff&size=24';

    // 名前設定
    badgeContainer.querySelector('.name').textContent = accountName || discordUserId;

    // ⑩左バッジ設定（ミュータント対応）
    const badgeLeftContainer = badgeContainer.querySelector('.badge-left-container');
    const badgeLeft = profile?.badges;
    if (badgeLeft && badgeLeftContainer) {
        const isMutantLeft = isMutantBadge(discordUserId, badgeLeft.id);
        badgeLeftContainer.innerHTML = `
            <img src="${badgeLeft.image_url}" title="${badgeLeft.name}" 
                 style="width: 24px; height: 24px; object-fit: contain; border-radius: 4px;">
            ${isMutantLeft ? MutantBadge.renderShine(true) : ''}`;
        if (window.MutantBadge?.setActive) {
            MutantBadge.setActive(badgeLeftContainer, !!isMutantLeft);
        } else {
            badgeLeftContainer.classList.toggle('active', !!isMutantLeft);
        }
        badgeLeftContainer.style.display = 'inline-block';
    } else if (badgeLeftContainer) {
        badgeLeftContainer.style.display = 'none';
    }

    // 右バッジ設定（ミュータント対応）
    const badgeRightContainer = badgeContainer.querySelector('.badge-right-container');
    const badgeRight = profile?.badges_right;
    if (badgeRight && badgeRightContainer) {
        const isMutantRight = isMutantBadge(discordUserId, badgeRight.id);
        badgeRightContainer.innerHTML = `
            <img src="${badgeRight.image_url}" title="${badgeRight.name}" 
                 style="width: 24px; height: 24px; object-fit: contain; border-radius: 4px;">
            ${isMutantRight ? MutantBadge.renderShine(true) : ''}`;
        if (window.MutantBadge?.setActive) {
            MutantBadge.setActive(badgeRightContainer, !!isMutantRight);
        } else {
            badgeRightContainer.classList.toggle('active', !!isMutantRight);
        }
        badgeRightContainer.style.display = 'inline-block';
    } else if (badgeRightContainer) {
        badgeRightContainer.style.display = 'none';
    }

    badgeContainer.style.display = 'flex';
    document.getElementById(`dropdown-list-${idx}`).style.display = 'none';
    refreshYakumanPlayerOptions();

    // チーム戦なら、プレイヤーの所属チームを自動選択
    const match = document.getElementById('form-match').value;
    if (match === 'チーム戦' && profile && profile.team_id) {
        const team = allTeams.find(t => t.id === profile.team_id);
        if (team) {
            // ここで呼ぶのは選択したプレイヤー自身の所属チームの反映なので、
            // 直前に選択したアカウントをクリアしない（clearAccount=false）
            selectTeam(idx, team.id, team.team_name, team.logo_badge?.image_url || '', false);
        }
    }

    updateBettingMoney();
}

function clearPlayer(idx) {
    const input = document.querySelector(`#player-row-${idx} .player-account`);
    const badge = document.getElementById(`selected-badge-${idx}`);
    input.value = '';
    input.dataset.discordUserId = '';
    input.dataset.accountName = '';
    input.style.display = 'block';
    badge.style.display = 'none';
    input.focus();
    refreshYakumanPlayerOptions();
    updateBettingMoney();
}

/**
 * ×ボタンでアカウント選択を解除する際に、チーム選択も一緒に未選択へ戻す
 */
function clearPlayerFull(idx) {
    clearPlayer(idx);
    clearTeam(idx);
}

function toggleYakumanPanel() {
    const panel = document.getElementById('yakuman-panel');
    const icon = document.getElementById('yakuman-toggle-icon');
    if (!panel || !icon) return;
    const isOpen = panel.style.display !== 'none';
    panel.style.display = isOpen ? 'none' : 'block';
    icon.textContent = isOpen ? '▼' : '▲';
    if (!isOpen) {
        refreshYakumanPlayerOptions();
    }
}

function getSelectedPlayersForYakuman() {
    const players = [];
    document.querySelectorAll('.player-entry').forEach(entry => {
        const input = entry.querySelector('.player-account');
        const id = input?.dataset?.discordUserId || '';
        const name = input?.dataset?.accountName || input?.value || '';
        if (id) players.push({ id, name: name || id });
    });
    const unique = new Map();
    players.forEach(p => unique.set(p.id, p));
    return Array.from(unique.values());
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function addYakumanRow() {
    const list = document.getElementById('yakuman-list');
    if (!list) return;
    const players = getSelectedPlayersForYakuman();
    if (players.length === 0) {
        showNotice('先にプレイヤーを選択してください。', 'warning');
        return;
    }
    const rowId = `yakuman-row-${++yakumanRowSeq}`;
    const row = document.createElement('div');
    row.className = 'd-flex gap-2 align-items-center yakuman-row flex-wrap';
    row.dataset.rowId = rowId;
    row.innerHTML = `
        <div class="custom-dropdown-container yakuman-player-container" style="min-width: 220px;">
            <input type="hidden" class="yakuman-player-id">
            <div class="form-control form-control-sm d-flex align-items-center justify-content-between yakuman-player-display"
                style="cursor: pointer; background: white; padding: 8px 12px; height: 34px;" onclick="toggleYakumanDropdown('${rowId}')">
                <span class="text-muted small">プレイヤーを選択</span>
                <span class="small text-muted">▼</span>
            </div>
            <div class="custom-dropdown-list yakuman-player-list"></div>
        </div>
        <select class="form-select form-select-sm yakuman-type" style="max-width: 200px;">
            ${YAKUMAN_TYPES.map(y => `<option value="${y}">${y}</option>`).join('')}
        </select>
        <button type="button" class="btn btn-sm btn-outline-danger">削除</button>
    `;
    row.querySelector('button').addEventListener('click', () => row.remove());
    list.appendChild(row);
    refreshYakumanPlayerOptions();
}

function refreshYakumanPlayerOptions() {
    const players = getSelectedPlayersForYakuman();
    document.querySelectorAll('.yakuman-row').forEach(row => {
        const list = row.querySelector('.yakuman-player-list');
        const hidden = row.querySelector('.yakuman-player-id');
        const display = row.querySelector('.yakuman-player-display');
        if (!list || !hidden || !display) return;
        const current = hidden.value;
        list.innerHTML = players.map(p => buildYakumanDropdownItem(p, row.dataset.rowId)).join('');
        if (current && !players.some(p => p.id === current)) {
            hidden.value = '';
            display.innerHTML = `<span class="text-muted small">プレイヤーを選択</span><span class="small text-muted">▼</span>`;
        }
    });
}

function buildYakumanDropdownItem(player, rowId) {
    const profile = allProfiles.find(p => p.discord_user_id === player.id) || {};
    const avatarUrl = profile.avatar_url || 'https://ui-avatars.com/api/?name=?&background=1a4d8c&color=fff&size=24';
    const badgeLeft = profile.badges;
    const badgeRight = profile.badges_right;
    let badgeHtmlLeft = '';
    if (badgeLeft) {
        const isMutant = isMutantBadge(player.id, badgeLeft.id);
        badgeHtmlLeft = `
            <div class="mutant-badge-container mini ${isMutant ? 'active' : ''}" style="margin-left: 5px;">
                <img src="${badgeLeft.image_url}" title="${badgeLeft.name}" style="width: 22px; height: 22px; object-fit: contain; border-radius: 4px;">
                ${isMutant ? MutantBadge.renderShine(true) : ''}
            </div>`;
    }
    let badgeHtmlRight = '';
    if (badgeRight) {
        const isMutant = isMutantBadge(player.id, badgeRight.id);
        badgeHtmlRight = `
            <div class="mutant-badge-container mini ${isMutant ? 'active' : ''}" style="margin-left: 5px;">
                <img src="${badgeRight.image_url}" title="${badgeRight.name}" style="width: 22px; height: 22px; object-fit: contain; border-radius: 4px;">
                ${isMutant ? MutantBadge.renderShine(true) : ''}
            </div>`;
    }
    return `
        <div class="dropdown-item-flex" onclick="selectYakumanPlayer('${rowId}', '${player.id}', '${escapeHtml(player.name).replace(/'/g, "\\'")}')">
            <img src="${avatarUrl}" class="dropdown-avatar" onerror="this.src='https://ui-avatars.com/api/?name=?&background=1a4d8c&color=fff&size=24'">
            ${badgeHtmlLeft}
            <span class="small">${escapeHtml(player.name)}</span>
            ${badgeHtmlRight}
        </div>
    `;
}

function toggleYakumanDropdown(rowId) {
    const row = document.querySelector(`.yakuman-row[data-row-id="${rowId}"]`);
    if (!row) return;
    const list = row.querySelector('.yakuman-player-list');
    if (!list) return;
    document.querySelectorAll('.yakuman-player-list').forEach(l => {
        if (l !== list) l.style.display = 'none';
    });
    list.style.display = list.style.display === 'block' ? 'none' : 'block';
}

function selectYakumanPlayer(rowId, discordUserId, accountName) {
    const row = document.querySelector(`.yakuman-row[data-row-id="${rowId}"]`);
    if (!row) return;
    const hidden = row.querySelector('.yakuman-player-id');
    const display = row.querySelector('.yakuman-player-display');
    const list = row.querySelector('.yakuman-player-list');
    if (hidden) hidden.value = discordUserId;
    if (display) {
        const profile = allProfiles.find(p => p.discord_user_id === discordUserId) || {};
        const avatarUrl = profile.avatar_url || 'https://ui-avatars.com/api/?name=?&background=1a4d8c&color=fff&size=24';
        const badgeLeft = profile.badges;
        const badgeRight = profile.badges_right;
        let badgeHtmlLeft = '';
        if (badgeLeft) {
            const isMutant = isMutantBadge(discordUserId, badgeLeft.id);
            badgeHtmlLeft = `
                <div class="mutant-badge-container mini ${isMutant ? 'active' : ''}" style="margin-left: 5px;">
                    <img src="${badgeLeft.image_url}" title="${badgeLeft.name}" style="width: 22px; height: 22px; object-fit: contain; border-radius: 4px;">
                    ${isMutant ? MutantBadge.renderShine(true) : ''}
                </div>`;
        }
        let badgeHtmlRight = '';
        if (badgeRight) {
            const isMutant = isMutantBadge(discordUserId, badgeRight.id);
            badgeHtmlRight = `
                <div class="mutant-badge-container mini ${isMutant ? 'active' : ''}" style="margin-left: 5px;">
                    <img src="${badgeRight.image_url}" title="${badgeRight.name}" style="width: 22px; height: 22px; object-fit: contain; border-radius: 4px;">
                    ${isMutant ? MutantBadge.renderShine(true) : ''}
                </div>`;
        }
        display.innerHTML = `
            <div class="d-flex align-items-center gap-1">
                <img src="${avatarUrl}" class="dropdown-avatar" onerror="this.src='https://ui-avatars.com/api/?name=?&background=1a4d8c&color=fff&size=24'">
                ${badgeHtmlLeft}
                <span class="small">${escapeHtml(accountName || discordUserId)}</span>
                ${badgeHtmlRight}
            </div>
            <span class="small text-muted">▼</span>
        `;
    }
    if (list) list.style.display = 'none';
}

function getYakumanSelections() {
    const map = {};
    document.querySelectorAll('.yakuman-row').forEach(row => {
        const playerId = row.querySelector('.yakuman-player-id')?.value || '';
        const yakuman = row.querySelector('.yakuman-type')?.value || '';
        if (!playerId || !yakuman) return;
        if (!map[playerId]) map[playerId] = [];
        map[playerId].push(yakuman);
    });
    return map;
}

// 送信処理
async function submitScores() {
    // 二重送信防止
    const submitBtn = document.querySelector('.btn-submit');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true;
    const originalBtnText = submitBtn.innerHTML;
    submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span> 送信中...';

    const mode = document.getElementById('form-mode').value;
    const match = document.getElementById('form-match').value;
    const tournament = document.getElementById('form-tournament').value;
    const gameType = document.getElementById('form-game-type')?.value || null;
    const hands = Number(document.getElementById('form-hands').value);

    const targetCount = mode === '三麻' ? 3 : 4;


    const entries = document.querySelectorAll('.player-entry');
    const tempData = []; // raw_points を一時的に格納
    const now = new Date().toISOString();

    // Step 1: 入力データの収集
    let filledCount = 0;
    for (const entry of entries) {
        const input = entry.querySelector('.player-account');
        const discordUserId = input.dataset.discordUserId || '';
        const accountName = input.dataset.accountName || input.value;
        const rawPoints = Number(entry.querySelector('.player-score').value);

        if (accountName && !isNaN(rawPoints)) {
            // 100点単位チェック
            if (rawPoints % 100 !== 0) {
                showNotice('得点は100点単位で入力してください。', 'warning');
                document.getElementById('loading-overlay').style.display = 'none';
                return;
            }

            filledCount++;

            // チーム名を取得（selectのvalueはIDなので、実際のチーム名を取得）
            let teamName = null;
            let teamId = null;
            if (match === 'チーム戦') {
                const selectedTeamId = entry.querySelector('.player-team').value;
                if (selectedTeamId) {
                    const team = allTeams.find(t => t.id === selectedTeamId);
                    if (team) {
                        teamId = team.id;
                        teamName = team.team_name;
                    }
                }
            }

            tempData.push({
                discord_user_id: discordUserId || null,
                account_name: accountName,
                raw_points: rawPoints,
                team_id: teamId,
                team_name: teamName,
                win_count: Number(entry.querySelector('.player-win').value || 0),
                deal_in_count: Number(entry.querySelector('.player-deal').value || 0)
            });
        }
    }

    // --- エラー防止バリデーション ---
    // 1. 同一Discord IDの重複チェック
    const discordIds = tempData.filter(p => p.discord_user_id).map(p => p.discord_user_id);
    if (new Set(discordIds).size !== discordIds.length) {
        showNotice('同じユーザーが複数選択されています。', 'warning');
        resetSubmitBtn();
        return;
    }

    // 2. 同一アカウント名の重複チェック (ゲストプレイヤー含む)
    const names = tempData.map(p => p.account_name);
    if (new Set(names).size !== names.length) {
        showNotice('アカウント名が重複しています。ゲストプレイヤーの名前も一意にする必要があります。', 'warning');
        resetSubmitBtn();
        return;
    }

    // 3. チーム戦のバリデーション
    if (match === 'チーム戦') {
        // 3-1. チーム未入力チェック
        const missingTeam = tempData.some(p => !p.team_id);
        if (missingTeam) {
            showNotice('チーム戦では全員のチームを選択してください。', 'warning');
            resetSubmitBtn();
            return;
        }

        // 3-2. チーム重複チェック
        const teams = tempData.map(p => p.team_id);
        if (new Set(teams).size !== teams.length) {
            showNotice('同じチームが複数選択されています。チーム戦では異なるチームを選択してください。', 'warning');
            resetSubmitBtn();
            return;
        }

        // 3-3. 三麻の場合の1日制限（5回まで）
        if (mode === '三麻') {
            // 今日の日付範囲を取得 (ローカルタイムベース)
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const todayStr = today.toISOString();

            // 参加プレイヤー（ゲスト以外）の送信数チェック
            const playersToCheck = tempData.filter(p => p.discord_user_id);
            if (playersToCheck.length > 0) {
                // ローディング表示（チェックに少し時間がかかるため）
                submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span> 制限確認中...';

                try {
                    // Promise.allで並列チェック
                    await Promise.all(playersToCheck.map(async (p) => {
                        const { count, error } = await supabaseClient
                            .from('match_results')
                            .select('*', { count: 'exact', head: true })
                            .eq('discord_user_id', p.discord_user_id)
                            .eq('match_mode', 'チーム戦')
                            .eq('mahjong_mode', '三麻')
                            .gte('event_datetime', todayStr);

                        if (error) throw error;

                        if (count >= 5) {
                            throw new Error(`${p.account_name}さんは本日既に5回チーム戦(三麻)を送信しています。`);
                        }
                    }));
                } catch (err) {
                    showNotice(err.message, 'error');
                    resetSubmitBtn();
                    return;
                }
            }
        }
    }

    // 3.5 期間外のバリデーション（チーム戦は不可）
    if (tournament === '期間外' && match !== '個人戦') {
        showNotice('期間外の場合は「個人戦」を選択してください。', 'warning');
        resetSubmitBtn();
        return;
    }

    function resetSubmitBtn() {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalBtnText;
        document.getElementById('loading-overlay').style.display = 'none';
    }

    // ⑧局数未入力エラー
    const handsInput = document.getElementById('form-hands');
    if (!handsInput.value || handsInput.value === '' || Number(handsInput.value) <= 0) {
        showNotice('局数を入力してください。', 'warning');
        resetSubmitBtn();
        return;
    }

    // ゲームタイプ（東風戦/半荘戦）未選択エラー
    if (!gameType) {
        showNotice('ゲームタイプ（東風戦・半荘戦）を選択してください。', 'warning');
        resetSubmitBtn();
        return;
    }

    // バリデーションチェック
    if (!isAdmin && filledCount < targetCount) {
        showNotice(`${targetCount}人分のデータ（アカウント名と得点）をすべて入力してください。`, 'warning');
        resetSubmitBtn();
        return;
    }

    if (tempData.length === 0) {
        showNotice('データを入力してください', 'warning');
        resetSubmitBtn();
        return;
    }

    // ⑦合計点数バリデーション（四麻100000点、三麻105000点）
    const expectedTotal = mode === '三麻' ? 105000 : 100000;
    const actualTotal = tempData.reduce((sum, p) => sum + p.raw_points, 0);
    if (!isAdmin && actualTotal !== expectedTotal) {
        showNotice(`合計点数が${expectedTotal.toLocaleString()}点ではありません。
現在の合計: ${actualTotal.toLocaleString()}点
差分: ${(actualTotal - expectedTotal).toLocaleString()}点`);
        resetSubmitBtn();
        return;
    }

    if (isAdmin && filledCount < targetCount) {
        if (!confirm(`${targetCount}人分埋まっていませんが、管理者権限で強制送信しますか？`)) {
            resetSubmitBtn();
            return;
        }
    }

    if (isAdmin && actualTotal !== expectedTotal) {
        if (!confirm(`合計点数が${expectedTotal.toLocaleString()}点ではありません（現在: ${actualTotal.toLocaleString()}点）。管理者権限で強制送信しますか？`)) {
            resetSubmitBtn();
            return;
        }
    }

    // 半荘戦で8局未満は、東風戦との選び間違いや局数の入力ミスの可能性が高いので確認する（8局は半荘戦の最短として正常）
    if (gameType === '半荘戦' && hands < 8) {
        if (!confirm(`【注意】半荘戦なのに局数が${hands}局になっています。\nゲームタイプ（東風戦・半荘戦）と局数が正しいか確認してください。\n\nこのまま送信しますか？`)) {
            resetSubmitBtn();
            return;
        }
    }

    // Step 2: final_score（スコア）計算
    // 得点 = 持ち点差分（ウマ・オカなし）。raw_points と mahjong_mode から常に算出できるため保存不要。
    // スコア(final_score) = 得点 + ウマ + オカ（チーム戦・個人戦共通）。DBにはスコア単位（例:71.2）で保存する
    const isSanma = mode === '三麻';
    const numPlayers = tempData.length;
    const distPoints = (isSanma ? 35000 : 25000);
    const returnPoints = (isSanma ? 40000 : 30000);
    const okaTotal = (returnPoints - distPoints) * numPlayers;
    const isTeamMatch = match === 'チーム戦';

    console.log('--- スコア計算開始 ---');
    console.log('モード:', mode, '試合形式:', match, '人数(実際):', numPlayers);
    console.log('持ち点:', distPoints, 'チーム戦:', isTeamMatch);

    // ⑥ランクの決定 (DOMから取得)
    updateRanks();

    // 順位と基本スコアの計算
    let poolBonus = okaTotal;

    for (let i = 0; i < tempData.length; i++) {
        // ⑥ DOM上のバッジから順位を取得 (行ID = i+1)
        const rowId = i + 1;
        const badge = document.getElementById(`rank-badge-${rowId}`);
        const rankText = badge.textContent.replace('着', '');

        let currentRank;
        if (rankText === '-' || isNaN(Number(rankText))) {
            currentRank = i + 1; // Fallback
        } else {
            currentRank = Number(rankText);
        }

        tempData[i].rank = currentRank;

        // スコアの基準点は「返し点」からの差分（オカ分は後でまとめて1位に加算するため、
        // ここで配給原点を使うとオカが二重計上されてしまう）
        const baseScore = tempData[i].raw_points - returnPoints;

        // ウマを加算してスコアとする（チーム戦・個人戦共通）
        const umaPoints = (getUma(mode, gameType).byRank[currentRank] || 0) * 1000;

        tempData[i].final_score = baseScore + umaPoints;
        console.log(`プレイヤー ${i + 1}: ${tempData[i].account_name}, 点数: ${tempData[i].raw_points}, 順位: ${currentRank}, スコア: ${tempData[i].final_score}`);
    }

    // プールボーナス（オカ分）を1位に加算
    if (poolBonus > 0) {
        const topRankPlayers = tempData.filter(p => p.rank === 1);
        const bonusPerWinner = poolBonus / topRankPlayers.length;
        topRankPlayers.forEach(p => {
            p.final_score += bonusPerWinner;
        });
    }

    // 最終スコア（DB保存はスコア単位=点数/1000。0.1刻みで丸め）
    tempData.forEach(p => {
        p.final_score = Math.round(p.final_score / 100) / 10;
        console.log(`最終スコア - ${p.account_name}: ${p.final_score}`);
    });
    console.log('--- スコア計算終了 ---');

    // Step 3: match_id を生成（全プレイヤーに同じIDを割り当て）
    const matchId = crypto.randomUUID();

    // Step 4: 記録者のIDを取得（なりすまし対応）
    const effectiveUserId = await getEffectiveUserId();
    const submittedBy = effectiveUserId;
    const yakumanMap = getYakumanSelections();

    // 賭け麻雀の収支を計算（DOMがまだ残っているこの時点で行う。公式スコアには影響しない）
    const bettingResult = computeBettingResults();
    const bettingByAccountName = {};
    bettingResult.players.forEach(p => { bettingByAccountName[p.accountName] = p; });

    // 賭け麻雀: 支払う側の残高が足りているか、最新の残高を再取得して検証（不足している場合は送信不可）
    if (bettingResult.moneyEnabled) {
        const payers = bettingResult.players.filter(p => p.hasScore && p.total < 0 && p.discordUserId);
        if (payers.length > 0) {
            try {
                const { data: payerProfiles, error: balanceError } = await supabaseClient
                    .from('profiles')
                    .select('discord_user_id, coins, tip')
                    .in('discord_user_id', payers.map(p => p.discordUserId));
                if (balanceError) throw balanceError;

                const balanceMap = {};
                (payerProfiles || []).forEach(pr => { balanceMap[pr.discord_user_id] = pr; });

                for (const p of payers) {
                    const profile = balanceMap[p.discordUserId];
                    const balance = bettingResult.paymentMethod === 'チップ' ? (profile?.tip || 0) : (profile?.coins || 0);
                    const needed = Math.abs(p.total);
                    if (balance < needed) {
                        showNotice(`${p.accountName}さんの${bettingResult.paymentMethod}残高が不足しています（残高: ${balance.toLocaleString()} / 必要: ${needed.toLocaleString()}）。送信できません。`, 'warning');
                        resetSubmitBtn();
                        return;
                    }
                }
            } catch (err) {
                showNotice('残高の確認中にエラーが発生しました: ' + err.message, 'error');
                resetSubmitBtn();
                return;
            }
        }
    }

    // Step 5: 最終的な挿入データを構築
    const dataToInsert = tempData.map(player => {
        const bettingPlayer = bettingByAccountName[player.account_name];
        const hasBetting = bettingResult.moneyEnabled && bettingPlayer && bettingPlayer.hasScore;
        return {
            match_id: matchId,
            event_datetime: now,
            discord_user_id: player.discord_user_id,
            account_name: player.account_name,
            tournament_type: tournament,
            mahjong_mode: mode,
            match_mode: match,
            game_type: gameType,
            team_id: player.team_id,
            team_name: player.team_name,
            rank: player.rank,
            raw_points: player.raw_points,
            final_score: player.final_score,
            hand_count: hands,
            win_count: player.win_count,
            deal_in_count: player.deal_in_count,
            submitted_by_discord_user_id: submittedBy,
            betting_amount: hasBetting ? bettingPlayer.total : null,
            betting_payment_method: hasBetting ? bettingResult.paymentMethod : null,
            chip_count: hasBetting ? bettingPlayer.chipCount : null,
            betting_rate: hasBetting ? bettingResult.rate : null,
            betting_chip_price: hasBetting ? bettingResult.chipPrice : null
        };
    });

    // Step 6: データベースに挿入
    document.getElementById('loading-overlay').style.display = 'flex';

    try {
        const { error } = await supabaseClient
            .from('match_results')
            .insert(dataToInsert);

        if (error) {
            if (error.code === '23505') {
                throw new Error('同一の対局内に同じプレイヤーが既に登録されているか、データが衝突しました。同じユーザーを複数選んでいないか確認してください。');
            }
            throw error;
        }

        // 役満バッジ付与（マネー・祈願符・満願符の配布は第三回より廃止）
        for (const player of dataToInsert) {
            if (!player.discord_user_id) continue;

            const yakumanList = yakumanMap[player.discord_user_id] || [];
            if (yakumanList.length === 0) continue;

            try {
                const badgeMap = (mode === '三麻') ? YAKUMAN_BADGE_MAP_SANMA : YAKUMAN_BADGE_MAP_YONMA;
                const badgeIds = yakumanList.map(y => badgeMap[y]).filter(Boolean);
                if (badgeIds.length > 0) {
                    const inserts = badgeIds.map(badgeId => ({
                        user_id: player.discord_user_id,
                        badge_id: badgeId,
                        purchased_price: 0,
                        is_mutant: false
                    }));
                    await supabaseClient.from('user_badges_new').insert(inserts);
                }
            } catch (err) {
                console.error(`役満バッジ付与エラー (${player.account_name}):`, err);
            }
        }

        // 賭け麻雀の収支をプレイヤーの所持マネー/チップに反映
        for (const player of dataToInsert) {
            if (!player.discord_user_id || !player.betting_amount) continue;

            try {
                const rpcName = player.betting_payment_method === 'チップ' ? 'adjust_poker_chips' : 'adjust_user_coins';
                const rpcParams = player.betting_payment_method === 'チップ'
                    ? { p_discord_user_id: player.discord_user_id, p_chip_delta: player.betting_amount }
                    : { p_discord_user_id: player.discord_user_id, p_coin_delta: player.betting_amount };
                const { error: adjustError } = await supabaseClient.rpc(rpcName, rpcParams);
                if (adjustError) throw adjustError;

                await logActivity(player.discord_user_id, 'mahjong', {
                    amount: player.betting_amount,
                    matchId: matchId,
                    details: { type: '賭け麻雀', payment_method: player.betting_payment_method }
                });
            } catch (err) {
                console.error(`賭け麻雀収支反映エラー (${player.account_name}):`, err);
            }
        }

        // 順位に応じたマネー報酬を配布（賭け麻雀の収支とは別枠で常に加算）
        const rewardTable = RANK_REWARD_TABLE[mode]?.[gameType];
        if (rewardTable) {
            for (const player of dataToInsert) {
                if (!player.discord_user_id) continue;
                const reward = rewardTable[player.rank];
                if (!reward) continue;

                try {
                    const { error: adjustError } = await supabaseClient.rpc('adjust_user_coins', {
                        p_discord_user_id: player.discord_user_id,
                        p_coin_delta: reward
                    });
                    if (adjustError) throw adjustError;

                    await logActivity(player.discord_user_id, 'mahjong', {
                        amount: reward,
                        matchId: matchId,
                        details: { type: '順位報酬', rank: player.rank, mahjong_mode: mode, game_type: gameType }
                    });
                } catch (err) {
                    console.error(`順位報酬配布エラー (${player.account_name}):`, err);
                }
            }
        }

        showNotice('スコアを送信しました！', 'success');

        // Discord通知を送信
        await sendDiscordNotification(dataToInsert, yakumanMap);

        // ⑨送信後、チーム名とアカウント名以外をクリア（効率的な連続送信のため）
        clearFormExceptTeamAndAccount();
        resetSubmitBtn();
    } catch (err) {
        showNotice('送信エラー: ' + err.message, 'error');
        resetSubmitBtn();
    } finally {
        document.getElementById('loading-overlay').style.display = 'none';
    }
}

/**
 * ⑨送信後、チーム名とアカウント名以外をクリアする関数
 */
function clearFormExceptTeamAndAccount() {
    const mode = document.getElementById('form-mode').value;
    const count = mode === '三麻' ? 3 : 4;

    // 対局数をクリア
    document.getElementById('form-hands').value = '';

    // 各プレイヤーの得点・和了数・放銃数をクリア
    for (let i = 1; i <= count; i++) {
        const scoreInput = document.querySelector(`#player-row-${i} .player-score`);
        const winInput = document.querySelector(`#player-row-${i} .player-win`);
        const dealInput = document.querySelector(`#player-row-${i} .player-deal`);

        if (scoreInput) scoreInput.value = '';
        if (winInput) winInput.value = '';
        if (dealInput) dealInput.value = '';
    }
}

/**
 * Discordに試合結果を通知する
 * @param {Array} matchData 挿入された試合結果データ
 * @param {Object} yakumanMap 役満情報のマップ { discordUserId: ['役満名', ...] }
 */
async function sendDiscordNotification(matchData, yakumanMap = {}) {
    if (!matchData || matchData.length === 0) return;

    const first = matchData[0];
    const mode = first.mahjong_mode; // "三麻" or "四麻"
    const matchType = first.match_mode; // "個人戦" or "チーム戦"

    // ルール情報の取得（得点 = raw_points - 持ち点。ウマ・オカなし）
    const isSanma = mode === '三麻';
    const distPoints = (isSanma ? 35000 : 25000);
    const returnPoints = (isSanma ? 40000 : 30000);
    const umaDisplay = getUma(mode, first.game_type).label;

    // 賭けルール（レート・祝儀単価）は保存済みデータから取得（全員共通のはず）
    const bettingRuleRow = matchData.find(p => p.betting_rate !== null && p.betting_rate !== undefined);

    // 順位報酬（記録時に自動配布されるマネー）
    const rewardTable = RANK_REWARD_TABLE[mode]?.[first.game_type];

    // 順位順にソート
    const sorted = [...matchData].sort((a, b) => a.rank - b.rank);

    // 埋め込み内での表示用テキスト構築（メンションをここに入れる）
    let scoreDisplay = sorted.map(p => {
        const medal = p.rank === 1 ? '🥇' : p.rank === 2 ? '🥈' : p.rank === 3 ? '🥉' : '🔹';
        const teamInfo = p.team_name ? ` (${p.team_name})` : '';

        // 得点: 持ち点差分（ウマ・オカなし、チーム戦・個人戦共通）
        const pointDiff = p.raw_points - distPoints;
        const pointStr = (pointDiff > 0 ? '+' : '') + pointDiff.toLocaleString();

        // ウマ・オカ込みの「スコア」を括弧内に表示（チーム戦・個人戦共通、final_scoreは既にスコア単位）
        const scorePt = p.final_score;
        const scorePart = `（${scorePt > 0 ? '+' : ''}${scorePt.toFixed(1)}）`;

        // ユーザーIDがある場合はメンション形式にする
        const nameDisplay = discordMention(p.discord_user_id) || p.account_name;

        const yakumanList = yakumanMap[p.discord_user_id] || [];
        const yakumanText = yakumanList.length > 0
            ? `　　 💮🎍✨役満: ${yakumanList.join(' / ')}\n`
            : '';

        // 和了数と放銃数を表示
        const winDealLine = `🀄和了${p.win_count || 0}　🔫放銃${p.deal_in_count || 0}`;

        // 順位報酬（記録時に自動配布されるマネー、アカウント登録者のみ）
        const reward = rewardTable?.[p.rank];
        const rewardText = (reward && p.discord_user_id)
            ? `　　 🎁順位報酬: +${reward.toLocaleString()}マネー\n`
            : '';

        // 賭け麻雀の祝儀枚数（設定されている場合のみ表示）
        const chipText = (p.chip_count !== null && p.chip_count !== undefined && p.chip_count > 0)
            ? `　　 🀄祝儀: ${p.chip_count}枚\n`
            : '';

        // 賭け麻雀の収支（設定されている場合のみ表示）
        const bettingText = (p.betting_amount !== null && p.betting_amount !== undefined)
            ? `　　 💰収支: ${p.betting_amount > 0 ? '+' : ''}${p.betting_amount.toLocaleString()}（${p.betting_payment_method}）\n`
            : '';

        return `${medal} **${p.rank}位**: ${nameDisplay}${teamInfo}\n` +
            `　　 ${p.raw_points.toLocaleString()}点 ➡ ${pointStr}点${scorePart}\n` +
            `　　 ${winDealLine}\n` +
            rewardText +
            chipText +
            bettingText +
            yakumanText;
    }).join('\n');

    // 記録者の表示（メンション）
    const reporterMention = await getReporterLabel(first.submitted_by_discord_user_id);

    const fields = [
        {
            name: '⚙️ ルール設定',
            value: `配給: ${distPoints.toLocaleString()} / 返し: ${returnPoints.toLocaleString()} / ウマ: ${umaDisplay}\n` +
                `合計局数: ${first.hand_count}局\n` +
                `━━━━━━━━━━━━━━━━`, // ルールと記録者の間に線を追加
            inline: false
        }
    ];

    // 賭け麻雀が有効な場合、賭けレートと祝儀単価を表示
    if (bettingRuleRow) {
        fields.push({
            name: '🎰 賭けルール',
            value: `賭けレート: 1000点 ${Number(bettingRuleRow.betting_rate).toLocaleString()} / 祝儀単価: ${Number(bettingRuleRow.betting_chip_price).toLocaleString()}（${bettingRuleRow.betting_payment_method}）\n` +
                `━━━━━━━━━━━━━━━━`,
            inline: false
        });
    }

    fields.push({ name: '✍️ 記録者', value: reporterMention, inline: true });

    const embed = {
        title: `🀄 ${first.tournament_type}　${matchType}${first.game_type ? `（${first.game_type}）` : ''}　結果`,
        description: scoreDisplay + '\n━━━━━━━━━━━━━━━━',
        color: 0x2ecc71, // 鮮やかな緑色
        fields,
        timestamp: new Date().toISOString(),
        footer: { text: "かに鯖麻雀大会システム" }
    };

    try {
        const { error } = await supabaseClient.functions.invoke('notify-discord', {
            body: {
                target: 'mahjong',
                // 通知を飛ばすために本文にプレイヤー全員のメンションを入れる（表示はEmbedが主役）
                content: matchData.map(p => discordMention(p.discord_user_id)).filter(Boolean).join(' '),
                embeds: [embed]
            }
        });
        if (error) throw error;
        console.log('Discord通知送信成功');
    } catch (err) {
        console.error('Discord通知送信エラー:', err);
    }
}

// チーム用ドロップダウン関連
function showTeamDropdown(idx) {
    // 他のドロップダウンを閉じる
    document.querySelectorAll('.custom-dropdown-list').forEach(list => {
        list.style.display = 'none';
    });

    const list = document.getElementById(`team-dropdown-list-${idx}`);
    renderTeamDropdownItems(idx);
    list.style.display = 'block';

    // 別クリックで閉じる
    setTimeout(() => {
        const h = (e) => {
            // クリックターゲットがドロップダウンリスト内でもなく、トリガーとなる入力欄(の親要素等)でもない場合
            if (!list.contains(e.target) && !e.target.closest('.custom-dropdown-container')) {
                list.style.display = 'none';
                document.removeEventListener('mousedown', h);
            }
        };
        document.addEventListener('mousedown', h);
    }, 10);
}

function renderTeamDropdownItems(idx) {
    const list = document.getElementById(`team-dropdown-list-${idx}`);
    const usedTeamIds = getUsedTeamIds(idx);
    const availableTeams = allTeams.filter(t => !usedTeamIds.has(t.id));
    if (availableTeams.length === 0) {
        list.innerHTML = '<div class="p-2 small text-muted">チームなし</div>';
        return;
    }

    list.innerHTML = availableTeams.map(t => {
        const logoUrl = (t.logo_badge && t.logo_badge.image_url) ? t.logo_badge.image_url : null;
        const logoHtml = logoUrl
            ? `<img src="${logoUrl}" style="width: 24px; height: 24px; object-fit: contain; margin-right: 8px;">`
            : `<span style="width: 24px; text-align: center; margin-right: 8px;">🏅</span>`;

        return `
            <div class="dropdown-item-flex" onclick="selectTeam(${idx}, '${t.id}', '${t.team_name.replace(/'/g, "\\'")}', '${logoUrl || ''}')">
                ${logoHtml}
                <span class="small">${t.team_name}</span>
            </div>
        `;
    }).join('');

    // クリアオプションも追加
    list.innerHTML = `
        <div class="dropdown-item-flex" onclick="clearTeam(${idx})">
            <span class="small text-muted">選択解除</span>
        </div>
    ` + list.innerHTML;
}

function selectTeam(idx, teamId, teamName, logoUrl, clearAccount = true) {
    const input = document.getElementById(`player-team-input-${idx}`);
    const display = document.getElementById(`selected-team-display-${idx}`);

    input.value = teamId;

    let logoHtml = '';
    if (logoUrl) {
        logoHtml = `<img src="${logoUrl}" style="width: 20px; height: 20px; object-fit: contain;">`;
    } else {
        logoHtml = `<span>🏅</span>`;
    }

    display.innerHTML = `${logoHtml}<span style="font-weight: bold;">${teamName}</span>`;
    document.getElementById(`team-dropdown-list-${idx}`).style.display = 'none';

    if (clearAccount) {
        // チームを手動で選び直した場合、所属が変わるため選択済みプレイヤーをクリア
        filterAccountsByTeam(idx);
    }
}

function clearTeam(idx) {
    const input = document.getElementById(`player-team-input-${idx}`);
    const display = document.getElementById(`selected-team-display-${idx}`);

    input.value = '';
    display.innerHTML = '<span class="text-muted small">チームを選択</span>';
    document.getElementById(`team-dropdown-list-${idx}`).style.display = 'none';

    // フィルタリング解除
    filterAccountsByTeam(idx);
}

// ルール設定の開閉切り替え
function toggleRuleSettings() {
    const content = document.getElementById('rule-settings-content');
    const icon = document.getElementById('rule-toggle-icon');
    if (!content) return;

    if (content.style.display === 'none') {
        content.style.display = 'block';
        icon.textContent = '▲';
    } else {
        content.style.display = 'none';
        icon.textContent = '▼';
    }
}

/**
 * 検索用に文字列を正規化する（小文字化 + ひらがな→カタカナ変換）
 */
function normalizeSearchString(str) {
    if (!str) return '';
    return str.toLowerCase().replace(/[\u3041-\u3096]/g, function (match) {
        return String.fromCharCode(match.charCodeAt(0) + 0x60);
    });
}
