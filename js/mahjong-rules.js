// 麻雀の記録ページと管理画面で共通の、スコア計算・順位報酬・Discord通知

// 記録時に順位に応じて自動配布するマネー報酬（賭け麻雀の収支とは別枠で加算）。配布する supabase/SQL/mahjong_rank_rewards.sql と同じ額にすること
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

/** 人数・配給原点・返し点。合計点は start × players になる */
function getMahjongBase(mode) {
    return mode === '三麻' ? { players: 3, start: 35000, back: 40000 } : { players: 4, start: 25000, back: 30000 };
}

/**
 * 順位とスコアを計算する。同点は tie（小さいほうが上位）で決める
 * @param {{mode:string, gameType:?string, tobi:boolean, yakitori:boolean}} rule
 * @param {{raw:number, wins:number, tie:number}[]} players
 * @returns {{rank:number, score:number}[]} players と同じ並び
 */
function scoreMahjongMatch(rule, players) {
    const { start, back } = getMahjongBase(rule.mode);
    const uma = getUma(rule.mode, rule.gameType).byRank;
    const order = players.map((_, i) => i).sort((a, b) => players[b].raw - players[a].raw || players[a].tie - players[b].tie || a - b);
    let pool = (back - start) * players.length / 1000; // 1位がまとめて受け取るオカと罰符
    const result = players.map((p, i) => {
        const rank = order.indexOf(i) + 1;
        const penalty = (rule.tobi && p.raw < 0 ? 10 : 0) + (rule.yakitori && !p.wins ? 10 : 0);
        pool += penalty;
        return { rank, score: (p.raw - back) / 1000 + (uma[rank] || 0) - penalty };
    });
    result.forEach(r => { r.score = Math.round((r.score + (r.rank === 1 ? pool : 0)) * 10) / 10; });
    return result;
}

const signedNumber = (n, digits = 0) =>
    (n > 0 ? '+' : '') + Number(n).toLocaleString('ja-JP', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const mahjongMedal = (rank) => ['🥇', '🥈', '🥉'][rank - 1] || '🔹';
/** 名前の中の記号がDiscordの太字や取り消し線として扱われないようにする */
const escapeDiscord = (s) => String(s ?? '').replace(/([\\*_~`|>])/g, '\\$1');

/**
 * 対局結果のDiscord埋め込み。見出しに順位と得点（持ち点との差）を大きく出し、細かい数字は下の行にまとめる
 * @param {Array} rows match_results の行
 * @param {{title?:string, color?:number, yakumanMap?:Object, rewards?:Object, reporter?:string}} options
 *        rewards は実際に配布できた順位報酬 { discordUserId: 金額 }
 */
function buildMahjongResultEmbed(rows, { title = '🀄 対局結果', color = 0x2ecc71, yakumanMap = {}, rewards = {}, reporter = '' } = {}) {
    const first = rows[0];
    const { start, back } = getMahjongBase(first.mahjong_mode);
    const fields = [...rows].sort((a, b) => a.rank - b.rank).map(p => {
        const team = p.team_name ? `　${escapeDiscord(p.team_name)}` : '';
        const lines = [
            `${discordMention(p.discord_user_id) || `**${escapeDiscord(p.account_name)}**`}${team}`,
            `スコア **${signedNumber(p.final_score, 1)}**　持ち点 ${p.raw_points.toLocaleString('ja-JP')}`,
            `和了 ${p.win_count || 0}　放銃 ${p.deal_in_count || 0}`
        ];
        const money = [];
        if (rewards[p.discord_user_id]) money.push(`🎁 順位報酬 ${signedNumber(rewards[p.discord_user_id])}`);
        if (p.betting_amount !== null && p.betting_amount !== undefined) {
            money.push(`💰 収支 ${signedNumber(p.betting_amount)}（${p.betting_payment_method}）`);
            if (p.chip_count > 0) money.push(`祝儀 ${p.chip_count}枚`);
        }
        if (money.length) lines.push(money.join('　'));
        const yakuman = yakumanMap[p.discord_user_id] || [];
        if (yakuman.length) lines.push(`🎉 **役満　${yakuman.join('・')}**`);
        return {
            name: `${mahjongMedal(p.rank)} ${p.rank}位　${signedNumber(p.raw_points - start)}点`,
            value: lines.join('\n'),
            inline: false
        };
    });

    const bet = rows.find(p => p.betting_rate !== null && p.betting_rate !== undefined);
    const notes = [];
    if (bet) notes.push(`🎰 1,000点 ${Number(bet.betting_rate).toLocaleString('ja-JP')}　祝儀 ${Number(bet.betting_chip_price || 0).toLocaleString('ja-JP')}（${bet.betting_payment_method}）`);
    if (reporter) notes.push(`✍️ 記録 ${reporter}`);
    if (notes.length) fields.push({ name: '\u200b', value: notes.join('\n'), inline: false });

    return {
        title,
        description: `**${mahjongMatchLabel(first)}**`,
        color,
        fields,
        timestamp: new Date(first.event_datetime).toISOString(),
        footer: { text: `配給 ${start.toLocaleString('ja-JP')}・返し ${back.toLocaleString('ja-JP')}・ウマ ${getUma(first.mahjong_mode, first.game_type).label}` }
    };
}

/** 例: 第三回麻雀大会・チーム戦・四麻 半荘戦・9局 */
function mahjongMatchLabel(r) {
    return [r.tournament_type, r.match_mode, `${r.mahjong_mode} ${r.game_type || ''}`.trim(), r.hand_count ? `${r.hand_count}局` : '']
        .filter(Boolean).join('・');
}
