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
 * 対局結果のDiscord埋め込み
 * @param {Array} rows match_results の行
 * @param {{note?:string, yakumanMap?:Object, rewards?:Object, reporter?:string}} options
 *        note は題名の後ろに付ける補足。rewards は実際に配布できた順位報酬 { discordUserId: 金額 }
 */
function buildMahjongResultEmbed(rows, { note = '', yakumanMap = {}, rewards = {}, reporter = '不明' } = {}) {
    const first = rows[0];
    const { start, back } = getMahjongBase(first.mahjong_mode);
    const LINE = '━━━━━━━━━━━━━━━━';
    const INDENT = '　　 ';

    const description = [...rows].sort((a, b) => a.rank - b.rank).map(p => {
        const yakuman = yakumanMap[p.discord_user_id] || [];
        const reward = rewards[p.discord_user_id];
        const lines = [
            `${mahjongMedal(p.rank)} **${p.rank}位**: ${discordMention(p.discord_user_id) || p.account_name}${p.team_name ? ` (${p.team_name})` : ''}`,
            // 得点は持ち点との差（ウマ・オカなし）、括弧内はウマ・オカ込みのスコア
            `${INDENT}${p.raw_points.toLocaleString()}点 ➡ ${signedNumber(p.raw_points - start)}点（${signedNumber(p.final_score, 1)}）`,
            `${INDENT}🀄和了${p.win_count || 0}　🔫放銃${p.deal_in_count || 0}`
        ];
        if (reward) lines.push(`${INDENT}🎁順位報酬: +${reward.toLocaleString()}マネー`);
        if (p.chip_count > 0) lines.push(`${INDENT}🀄祝儀: ${p.chip_count}枚`);
        if (p.betting_amount !== null && p.betting_amount !== undefined) lines.push(`${INDENT}💰収支: ${signedNumber(p.betting_amount)}（${p.betting_payment_method}）`);
        if (yakuman.length) lines.push(`${INDENT}💮🎍✨役満: ${yakuman.join(' / ')}`);
        return lines.join('\n') + '\n';
    }).join('\n') + `\n${LINE}`;

    const fields = [{
        name: '⚙️ ルール設定',
        value: `配給: ${start.toLocaleString()} / 返し: ${back.toLocaleString()} / ウマ: ${getUma(first.mahjong_mode, first.game_type).label}\n合計局数: ${first.hand_count}局\n${LINE}`,
        inline: false
    }];
    const bet = rows.find(p => p.betting_rate !== null && p.betting_rate !== undefined);
    if (bet) fields.push({
        name: '🎰 賭けルール',
        value: `賭けレート: 1000点 ${Number(bet.betting_rate).toLocaleString()} / 祝儀単価: ${Number(bet.betting_chip_price).toLocaleString()}（${bet.betting_payment_method}）\n${LINE}`,
        inline: false
    });
    fields.push({ name: '✍️ 記録者', value: reporter, inline: true });

    return {
        title: `🀄 ${first.tournament_type}　${first.match_mode}${first.game_type ? `（${first.game_type}）` : ''}　結果${note}`,
        description,
        color: 0x2ecc71,
        fields,
        timestamp: new Date().toISOString(),
        footer: { text: 'かに鯖麻雀大会システム' }
    };
}

/** 例: 第三回麻雀大会・チーム戦・四麻 半荘戦・9局 */
function mahjongMatchLabel(r) {
    return [r.tournament_type, r.match_mode, `${r.mahjong_mode} ${r.game_type || ''}`.trim(), r.hand_count ? `${r.hand_count}局` : '']
        .filter(Boolean).join('・');
}
