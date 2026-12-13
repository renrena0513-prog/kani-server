// =====================================================================
// 自動プレイ（ボット）と一括シミュレーション
// =====================================================================
import { compile, newGame, dispatch } from './engine.js';

// スキルの大まかな価値（自動選択用）
// 役割分担の初期値：物理×2・回復×1・状態異常×1（プレイヤー番号順）
export const DEFAULT_ROLES = ['phys', 'phys', 'heal', 'status'];

export function skillScore(skill) {
    let s = 0;
    for (const e of skill.effects) {
        switch (e.type) {
            case 'phys': s += e.v; break;
            case 'magic': s += e.v * 1.1; break;
            case 'selfdmg': s -= e.v * 0.3; break;
            case 'heal': s += e.target === 'allies' ? e.v * 1.6 : e.v * 0.7; break;
            case 'buff': s += (e.target === 'allies' ? 30 : 14) * e.v; break;
            case 'debuff': s += 16 * e.v; break;
            case 'reroll': s += 18; break;
            case 'revive': s += 45; break;
            case 'doublecast': s += 45; break;
            case 'cleardebuff': s += e.target === 'allies' ? 12 : 8; break;
            case 'clearbuff': s += 8; break;
            case 'steal': s += 40; break;
            default: break;
        }
    }
    return s;
}

// 現在の入力待ちに対するボットの行動
export function botAction(ctx, st, policy = {}) {
    const p = st.pending;
    const pl = st.players[p.player];
    // 役割分担：policy.genre === 'roles' のとき、プレイヤーごとに担当ジャンルを持つ
    //   担当ジャンルのスキルは roleBias 倍に評価（初期作成・強化の選択・交換する面の判断）
    const mode = policy.genre ?? 'roles';
    const roles = policy.roles ?? DEFAULT_ROLES;
    const role = mode === 'roles' && p.player != null ? roles[p.player % roles.length] : null;
    const bias = policy.roleBias ?? 1.6;
    const sc = (id) => skillScore(ctx.skills[id]) * (role && ctx.skills[id].genre === role ? bias : 1);
    switch (p.kind) {
        case 'build': {
            const best = p.options.map((id, i) => [sc(id), i]).sort((a, b) => b[0] - a[0])[0][1];
            return { type: 'build', choice: best };
        }
        case 'roll': {
            if (p.mod === 'move_choose') {
                const d = ctx.map.distToBoss[pl.pos];
                return { type: 'roll', value: d >= 1 && d <= 6 ? d : 6 };
            }
            return { type: 'roll' };
        }
        case 'rerollConfirm': {
            const d = ctx.map.distToBoss[pl.pos];
            if (d === p.value) return { type: 'rerollConfirm', reroll: false };
            return { type: 'rerollConfirm', reroll: p.value <= 3 };
        }
        case 'branch': {
            const late = st.level >= (policy.rushLevel ?? 4) || st.turn >= (policy.rushTurn ?? 6);
            const opts = p.options.slice().sort((a, b) => ctx.map.distToBoss[a] - ctx.map.distToBoss[b]);
            if (late) return { type: 'branch', to: opts[0] };
            // 序盤は寄り道も混ぜる
            const r = rand01(st);
            return { type: 'branch', to: r < (policy.explore ?? 0.5) ? opts[opts.length - 1] : opts[0] };
        }
        case 'upgradeGenre': {
            // policy.genre: 'roles'（担当ジャンル）/ 'focus'（自分のサイコロで一番多いジャンル）/ 'none'（指定しない）/ ジャンル名で固定
            if (role) return { type: 'upgradeGenre', genre: role };
            if (mode === 'none') return { type: 'upgradeGenre', genre: null };
            if (mode !== 'focus') return { type: 'upgradeGenre', genre: mode };
            const cnt = {};
            pl.dice.forEach(id => { const g = ctx.skills[id].genre; cnt[g] = (cnt[g] || 0) + 1; });
            const best = p.genres.slice().sort((a, b) => (cnt[b] || 0) - (cnt[a] || 0))[0];
            return { type: 'upgradeGenre', genre: best };
        }
        case 'upgrade': {
            const best = p.options.map((id, i) => [sc(id), i]).sort((a, b) => b[0] - a[0])[0];
            const worst = pl.dice.map((id, i) => [sc(id), i]).sort((a, b) => a[0] - b[0])[0];
            if (best[0] <= worst[0]) return { type: 'upgrade', skip: true };
            return { type: 'upgrade', choice: best[1], face: worst[1] };
        }
        case 'battleRoll':
            return { type: 'battleRoll' };
        case 'battleTarget': {
            const skill = ctx.skills[p.skillId];
            const players = p.options.map(i => st.players[i]);
            let t;
            if (skill.effects.some(e => e.type === 'heal')) t = players.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
            else if (skill.effects.some(e => e.type === 'buff' && e.stat === 'atk')) t = players.sort((a, b) => strongest(ctx, b) - strongest(ctx, a))[0];
            else if (skill.effects.some(e => e.type === 'buff' && e.stat === 'def')) t = players.sort((a, b) => a.hp - b.hp)[0];
            else t = players[0];
            return { type: 'battleTarget', target: t.idx };
        }
        default:
            return null;
    }
}

function strongest(ctx, pl) {
    return pl.dice.reduce((a, id) => a + ctx.skills[id].effects.filter(e => e.type === 'phys').reduce((x, e) => x + e.v, 0), 0);
}

// ボットの選択用（ゲームの乱数とは独立）
let botSeed = 12345;
function rand01() {
    botSeed = (botSeed * 1103515245 + 12345) & 0x7fffffff;
    return botSeed / 0x7fffffff;
}

// 1ゲームを最後まで自動で進める
export function runGame(ctx, opts = {}) {
    const st = newGame(ctx, { quiet: true, ...opts });
    let guard = 0;
    while (st.pending && st.pending.kind !== 'finished' && guard++ < (opts.maxSteps ?? 50000)) {
        dispatch(ctx, st, botAction(ctx, st, opts.policy));
    }
    return st;
}

// 一括シミュレーション
export function simulate(cfg, n = 1000, { seed = 1, policy } = {}) {
    const ctx = compile(cfg);
    const fee = cfg.game.entryFee;
    const agg = {
        games: n, clear: 0, timeup: 0, clearTurns: [], levels: [], battles: 0, wins: 0, losses: 0,
        ko: 0, rounds: 0, upgrades: 0, bossFights: 0, bossClears: 0, payout: 0, moneyOnly: 0, chestTotal: 0,
        turnHist: {}, stuck: 0,
    };
    for (let i = 0; i < n; i++) {
        const st = runGame(ctx, { seed: seed + i * 7919, policy });
        if (!st.result) { agg.stuck++; continue; } // 戦闘が終わらない（攻撃手段がない等）
        const r = st.result;
        if (r.outcome === 'clear') {
            agg.clear++;
            agg.clearTurns.push(r.turn);
            agg.turnHist[r.turn] = (agg.turnHist[r.turn] || 0) + 1;
        } else agg.timeup++;
        agg.levels.push(st.level);
        agg.battles += st.stats.battles;
        agg.wins += st.stats.wins;
        agg.losses += st.stats.losses;
        agg.ko += st.stats.ko;
        agg.rounds += st.stats.rounds;
        agg.upgrades += st.stats.upgrades.reduce((a, x) => a + x, 0) / st.players.length;
        agg.bossFights += st.stats.bossFights;
        agg.payout += r.payouts.reduce((a, x) => a + x.total, 0) / st.players.length;
        agg.moneyOnly += r.payouts.reduce((a, x) => a + x.money, 0) / st.players.length;
        agg.chestTotal += r.chestTotal;
    }
    const done = n - agg.stuck;
    const avg = (arr) => arr.length ? arr.reduce((a, x) => a + x, 0) / arr.length : 0;
    return {
        games: n,
        stuck: agg.stuck,
        clearRate: agg.clear / n,
        avgClearTurn: avg(agg.clearTurns),
        turnHist: agg.turnHist,
        avgLevel: avg(agg.levels),
        levelHist: agg.levels.reduce((h, l) => (h[l] = (h[l] || 0) + 1, h), {}),
        battlesPerGame: agg.battles / n,
        winRate: agg.wins / Math.max(1, agg.battles),
        lossesPerGame: agg.losses / n,
        koPerGame: agg.ko / n,
        roundsPerBattle: agg.rounds / Math.max(1, agg.battles),
        upgradesPerPlayer: agg.upgrades / n,
        bossFightsPerGame: agg.bossFights / n,
        bossWinRate: agg.clear / Math.max(1, agg.bossFights),
        avgPayoutPerPlayer: agg.payout / n,
        avgMoneyPerPlayer: agg.moneyOnly / n,
        returnRate: agg.payout / n / fee,
    };
}

// 魔王戦だけを検証（指定サイコロ・指定レベルで戦わせる）
export function simulateBoss(cfg, n = 1000, { level = 5, dice, tiers = [2, 2, 3, 3, 4, 5], seed = 1 } = {}) {
    const ctx = compile(cfg);
    const lvRow = cfg.levels[level - 1];
    const defaultDice = defaultBossTestDice(ctx, tiers);
    let wins = 0, rounds = 0, ko = 0;
    const winRounds = [];
    for (let i = 0; i < n; i++) {
        const st = newGame(ctx, { quiet: true, seed: seed + i * 104729, presetDice: dice || defaultDice(i) });
        st.level = level;
        st.exp = lvRow.exp;
        st.players.forEach(p => { p.maxHp = lvRow.maxHp; p.hp = lvRow.maxHp; });
        // 誰かを魔王マスに置いて戦闘開始
        st.turn = 1;
        const bossTile = ctx.map.bossId;
        // 直接戦闘を開始するため、1つ手前のマスから1マス移動させる
        const prev = ctx.map.edges.find(([, b]) => b === bossTile)[0];
        const first = st.players[st.order[0]];
        first.pos = prev;
        first.nextMove = 'move_fix1';
        dispatch(ctx, st, { type: 'roll' });
        let guard = 0;
        while (st.battle && guard++ < 100000) dispatch(ctx, st, botAction(ctx, st));
        const r0 = st.stats.rounds;
        rounds += r0;
        ko += st.stats.ko;
        if (st.result?.outcome === 'clear') { wins++; winRounds.push(r0 + 1); }
    }
    return {
        games: n, level,
        winRate: wins / n,
        avgRounds: rounds / n,
        avgWinRounds: winRounds.length ? winRounds.reduce((a, x) => a + x, 0) / winRounds.length : 0,
        koPerFight: ko / n,
    };
}

// 検証用構成（初期値は仕様書の T2×2・T3×2・T4×1・T5×1）。スキルは各Tier内からランダム
function defaultBossTestDice(ctx, tiers) {
    return (i) => {
        let s = (i + 1) * 2654435761 >>> 0;
        const r = (arr) => { s = (s * 1664525 + 1013904223) >>> 0; return arr[s % arr.length]; };
        const T = ctx.skillsByTier;
        return Array.from({ length: ctx.cfg.game.players }, () => tiers.map(t => r(T[t])));
    };
}
