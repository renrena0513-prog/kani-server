// =====================================================================
// すごろくダンジョン ゲームエンジン（試作版）
// ・状態(state)はすべて JSON。乱数もシード付きで state 内に保持する。
// ・入力待ちは state.pending に入る。dispatch(ctx, state, action) で進める。
// ・数値やスキル効果は設定(config)から読み込み、ここには直接書かない。
// =====================================================================

const STAT_KEYS = ['atkUp', 'atkDown', 'defUp', 'defDown'];

// ---------------------------------------------------------------------
// 設定のコンパイル（マップ生成・索引作成）
// ---------------------------------------------------------------------
export function compile(cfg) {
    const map = buildMap(cfg);
    const skills = {};
    const skillsByTier = { 1: [], 2: [], 3: [], 4: [], 5: [] };
    for (const s of cfg.skills) {
        skills[s.id] = s;
        (skillsByTier[s.tier] ||= []).push(s.id);
    }
    const monstersByTier = {};
    for (const m of cfg.monsters) (monstersByTier[m.tier] ||= []).push(m);
    const eventTotal = cfg.events.reduce((a, e) => a + e.weight, 0);
    return { cfg, map, skills, skillsByTier, monstersByTier, eventTotal };
}

export function buildMap(cfg) {
    const D = { R: [1, 0], L: [-1, 0], U: [0, -1], D: [0, 1] };
    const TYPE = { B: 'battle', b: 'battle', U: 'upgrade', E: 'event', H: 'heal', M: 'money', X: 'boss' };
    const tiles = [];
    const edges = [];
    const pos = new Map();
    const segs = {};
    const add = (x, y, type, zone, code) => {
        const k = `${x},${y}`;
        if (pos.has(k)) throw new Error(`マップ座標が重複しています: (${k})`);
        const z = cfg.zones[zone] || {};
        const t = { id: tiles.length, x, y, type, zone, code };
        if (type === 'battle') t.monsterTier = Math.min(5, (z.monsterTier || 1) + (code === 'b' ? 1 : 0));
        if (type === 'upgrade' || type === 'event') t.maxTier = z.maxTier || 5;
        tiles.push(t);
        pos.set(k, t.id);
        return t.id;
    };
    const ref = (r) => {
        if (r === 'S') return 0;
        const [sid, idxStr] = r.split('.');
        const seg = segs[sid];
        if (!seg) throw new Error(`区間 ${sid} が見つかりません（${r}）`);
        const idx = Number(idxStr);
        const id = idx < 0 ? seg[seg.length + idx] : seg[idx];
        if (id === undefined) throw new Error(`参照 ${r} が範囲外です`);
        return id;
    };
    const [sx, sy] = cfg.map.start;
    add(sx, sy, 'start', 1, 'S');
    const pendingTo = [];
    for (const seg of cfg.map.segments) {
        if (seg.dirs.length !== seg.codes.length) throw new Error(`区間 ${seg.id}: dirs と codes の長さが違います`);
        const from = ref(seg.from);
        let { x, y } = tiles[from];
        let prev = from;
        const ids = [];
        for (let i = 0; i < seg.dirs.length; i++) {
            const d = D[seg.dirs[i]];
            if (!d) throw new Error(`区間 ${seg.id}: 不明な方向 ${seg.dirs[i]}`);
            if (i === 0 && seg.at) { x = seg.at[0]; y = seg.at[1]; } // 開始座標を直接指定
            else { x += d[0]; y += d[1]; }
            const code = seg.codes[i];
            const type = TYPE[code];
            if (!type) throw new Error(`区間 ${seg.id}: 不明なマス種類 ${code}`);
            const id = add(x, y, type, seg.zone, code);
            edges.push([prev, id]);
            prev = id;
            ids.push(id);
        }
        segs[seg.id] = ids;
        if (seg.to) pendingTo.push([prev, seg.to]);
    }
    for (const [a, r] of pendingTo) edges.push([a, ref(r)]);
    const next = tiles.map(() => []);
    for (const [a, b] of edges) next[a].push(b);
    const boss = tiles.find(t => t.type === 'boss');
    if (!boss) throw new Error('魔王マス(X)がありません');
    // 魔王までの距離（逆向きBFS）
    const prevs = tiles.map(() => []);
    for (const [a, b] of edges) prevs[b].push(a);
    const distToBoss = tiles.map(() => Infinity);
    distToBoss[boss.id] = 0;
    const q = [boss.id];
    while (q.length) {
        const c = q.shift();
        for (const p of prevs[c]) if (distToBoss[p] === Infinity) { distToBoss[p] = distToBoss[c] + 1; q.push(p); }
    }
    return { tiles, edges, next, bossId: boss.id, distToBoss, segs };
}

export function mapStats(ctx) {
    const { tiles, next, bossId, distToBoss } = ctx.map;
    let longest = 0;
    const seen = new Set([0]);
    const visit = (id, d) => {
        if (id === bossId) { longest = Math.max(longest, d); return; }
        for (const n of next[id]) if (!seen.has(n)) { seen.add(n); visit(n, d + 1); seen.delete(n); }
    };
    visit(0, 0);
    const counts = {};
    tiles.forEach(t => counts[t.type] = (counts[t.type] || 0) + 1);
    return {
        total: tiles.length,
        shortest: distToBoss[0],
        longestSimple: longest,
        branches: tiles.filter(t => next[t.id].length > 1).length,
        counts,
        deadEnds: tiles.filter(t => next[t.id].length === 0).map(t => t.id),
    };
}

// ---------------------------------------------------------------------
// 乱数（mulberry32）
// ---------------------------------------------------------------------
function rand(st) {
    st.rng = (st.rng + 0x6D2B79F5) >>> 0;
    let t = st.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const randInt = (st, n) => Math.floor(rand(st) * n);
const pick = (st, arr) => arr[randInt(st, arr.length)];
function weighted(st, list) {
    const total = list.reduce((a, x) => a + x.weight, 0);
    let r = rand(st) * total;
    for (const x of list) { if ((r -= x.weight) < 0) return x; }
    return list[list.length - 1];
}
function shuffle(st, arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = randInt(st, i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
}

// ---------------------------------------------------------------------
// ゲーム生成
// ---------------------------------------------------------------------
export function newGame(ctx, { seed = (Math.random() * 2 ** 32) >>> 0, names, quiet = false, presetDice = null } = {}) {
    const cfg = ctx.cfg;
    const n = cfg.game.players;
    const lv1 = cfg.levels[0];
    const st = {
        rng: seed >>> 0,
        seed: seed >>> 0,
        quiet,
        turn: 1,
        order: [],
        orderPos: 0,
        exp: 0,
        level: 1,
        players: Array.from({ length: n }, (_, i) => ({
            idx: i,
            name: names?.[i] || `プレイヤー${i + 1}`,
            hp: lv1.maxHp, maxHp: lv1.maxHp,
            pos: 0, lastHeal: 0,
            dice: [],
            nextMove: null, skipNext: false,
            money: 0,
            dead: false,
            st: emptyStatus(), dc: 0,
        })),
        battle: null,
        pending: null,
        upgradeQueue: [],
        log: [],
        bossHp: null,
        stats: {
            battles: 0, wins: 0, losses: 0, bossFights: 0, ko: 0, rounds: 0,
            upgrades: Array(n).fill(0), levelUpgrades: Array(n).fill(0), events: 0, movedTiles: Array(n).fill(0),
            levelUpTurn: {},
        },
        result: null,
    };
    log(st, 'system', `ゲーム開始（シード ${st.seed}）`);
    if (presetDice) {
        st.players.forEach((p, i) => { p.dice = presetDice[i % presetDice.length].slice(); });
        startBoard(ctx, st);
    } else {
        st.pending = { kind: 'build', player: 0, face: 0, options: drawCandidates(ctx, st, () => 1) };
    }
    return st;
}

function emptyStatus() {
    return { atkUp: { s: 0, r: 0 }, atkDown: { s: 0, r: 0 }, defUp: { s: 0, r: 0 }, defDown: { s: 0, r: 0 } };
}

function log(st, type, text, extra) {
    if (st.quiet) return;
    st.log.push({ type, text, turn: st.turn, ...(extra || {}) });
    if (st.log.length > 400) st.log.splice(0, st.log.length - 400);
}

// ---------------------------------------------------------------------
// アクション
// ---------------------------------------------------------------------
export function dispatch(ctx, st, action) {
    const p = st.pending;
    if (!p) throw new Error('入力待ちがありません');
    if (action.type === 'retire') { finish(ctx, st, 'retire'); return st; }
    if (action.type !== p.kind) throw new Error(`今は ${p.kind} の入力待ちです（受け取ったのは ${action.type}）`);
    switch (p.kind) {
        case 'build': return actBuild(ctx, st, action);
        case 'roll': return actRoll(ctx, st, action);
        case 'rerollConfirm': return actRerollConfirm(ctx, st, action);
        case 'branch': return actBranch(ctx, st, action);
        case 'upgradeGenre': return actUpgradeGenre(ctx, st, action);
        case 'upgrade': return actUpgrade(ctx, st, action);
        case 'battleRoll': return actBattleRoll(ctx, st, action);
        case 'battleTarget': return actBattleTarget(ctx, st, action);
        default: throw new Error(`不明な入力待ち ${p.kind}`);
    }
}

// ---- 初期サイコロ作成 ----
function actBuild(ctx, st, { choice }) {
    const p = st.pending;
    const skillId = p.options[choice];
    if (!skillId) throw new Error('選択が不正です');
    const pl = st.players[p.player];
    pl.dice.push(skillId);
    log(st, 'build', `${pl.name} の${p.face + 1}面目：${ctx.skills[skillId].name}`);
    const faces = ctx.cfg.game.initialFaces;
    if (pl.dice.length < faces) {
        st.pending = { kind: 'build', player: p.player, face: pl.dice.length, options: drawCandidates(ctx, st, () => 1) };
    } else if (p.player + 1 < st.players.length) {
        st.pending = { kind: 'build', player: p.player + 1, face: 0, options: drawCandidates(ctx, st, () => 1) };
    } else {
        startBoard(ctx, st);
    }
    return st;
}

function startBoard(ctx, st) {
    st.order = shuffle(st, st.players.map(p => p.idx));
    st.orderPos = 0;
    st.turn = 1;
    log(st, 'system', `行動順：${st.order.map(i => st.players[i].name).join(' → ')}`);
    beginPlayerTurn(ctx, st);
}

// 候補を抽選（同一抽選内で重複なし。tierFn は候補ごとに Tier を返す）
// genre を指定すると、先頭 genreCount 個はそのジャンルから抽選する（残りは全ジャンルからランダム）
function drawCandidates(ctx, st, tierFn, { genre = null, genreCount = 0, maxTier = 5 } = {}) {
    const n = ctx.cfg.game.candidateCount;
    const out = [];
    let guard = 0;
    while (out.length < n && guard++ < 200) {
        const tier = tierFn();
        if (genre && out.length < genreCount) {
            const id = pickGenreSkill(ctx, st, genre, tier, maxTier, out);
            if (id) { out.push(id); continue; }
        }
        const pool = (ctx.skillsByTier[tier] || []).filter(id => !out.includes(id));
        if (!pool.length) continue;
        out.push(pick(st, pool));
    }
    return out;
}

// 指定ジャンルのスキルを抽選。そのTierに無ければ近いTier（下→上）から
function pickGenreSkill(ctx, st, genre, tier, maxTier, exclude) {
    const tiers = [tier];
    for (let d = 1; d < 5; d++) { tiers.push(tier - d); tiers.push(tier + d); }
    for (const t of tiers) {
        if (t < 1 || t > maxTier) continue;
        const pool = (ctx.skillsByTier[t] || []).filter(id => ctx.skills[id].genre === genre && !exclude.includes(id));
        if (pool.length) return pick(st, pool);
    }
    return null;
}

function rollTier(ctx, st, maxTier) {
    const rates = ctx.cfg.tierRates[st.level] || ctx.cfg.tierRates[1];
    // 上限を超える Tier の確率は上限 Tier に合算
    const merged = [0, 0, 0, 0, 0];
    rates.forEach((r, i) => { merged[Math.min(i, maxTier - 1)] += r; });
    const list = merged.map((w, i) => ({ tier: i + 1, weight: w })).filter(x => x.weight > 0);
    return weighted(st, list).tier;
}

// ---- 手番 ----
function currentPlayer(st) { return st.players[st.order[st.orderPos]]; }

function beginPlayerTurn(ctx, st) {
    // 休みの処理
    let guard = 0;
    while (guard++ < 50) {
        const pl = currentPlayer(st);
        if (pl.skipNext) {
            pl.skipNext = false;
            log(st, 'move', `${pl.name} は休み`);
            if (!advanceOrder(ctx, st)) return;
            continue;
        }
        st.pending = { kind: 'roll', player: pl.idx, mod: pl.nextMove };
        return;
    }
}

// 次のプレイヤーへ。時間切れなら false
function advanceOrder(ctx, st) {
    st.orderPos++;
    if (st.orderPos >= st.order.length) {
        st.orderPos = 0;
        st.turn++;
        if (st.turn > ctx.cfg.game.turnLimit) {
            st.turn = ctx.cfg.game.turnLimit;
            finish(ctx, st, 'timeup');
            return false;
        }
        log(st, 'system', `―― ターン ${st.turn} ――`);
    }
    return true;
}

function endPlayerTurn(ctx, st) {
    if (st.result) return;
    // 手番を終える前に、たまっている強化（レベルアップ報酬など）を処理
    if (st.upgradeQueue?.length) {
        const u = st.upgradeQueue.shift();
        startUpgrade(ctx, st, st.players[u.player], u.maxTier, u.source);
        return;
    }
    if (advanceOrder(ctx, st)) beginPlayerTurn(ctx, st);
}

function d6(st) { return 1 + randInt(st, 6); }

function actRoll(ctx, st, { value }) {
    const pl = st.players[st.pending.player];
    const mod = pl.nextMove;
    pl.nextMove = null;
    let steps, detail = '';
    switch (mod) {
        case 'move_dice2': { const a = d6(st), b = d6(st); steps = a + b; detail = `（${a}+${b}）`; break; }
        case 'move_dice3': { const a = d6(st), b = d6(st), c = d6(st); steps = a + b + c; detail = `（${a}+${b}+${c}）`; break; }
        case 'move_low': steps = 1 + randInt(st, 3); break;
        case 'move_high': steps = 4 + randInt(st, 3); break;
        case 'move_fix1': steps = 1; break;
        case 'move_fix6': steps = 6; break;
        case 'move_choose':
            steps = Number(value);
            if (!(steps >= 1 && steps <= 6)) throw new Error('1～6を選んでください');
            detail = '（選択）';
            break;
        case 'move_reroll':
            steps = d6(st);
            st.pending = { kind: 'rerollConfirm', player: pl.idx, value: steps };
            log(st, 'move', `${pl.name} の出目は ${steps}（振り直し可）`);
            return st;
        default: steps = d6(st);
    }
    log(st, 'move', `${pl.name} の移動：${steps}${detail}`, { dice: steps });
    startMove(ctx, st, pl, steps);
    return st;
}

function actRerollConfirm(ctx, st, { reroll }) {
    const pl = st.players[st.pending.player];
    let steps = st.pending.value;
    if (reroll) {
        steps = d6(st);
        log(st, 'move', `${pl.name} は振り直して ${steps}`, { dice: steps });
    }
    startMove(ctx, st, pl, steps);
    return st;
}

function startMove(ctx, st, pl, steps) {
    pl.moving = steps;
    continueMove(ctx, st, pl);
}

function stepTo(ctx, st, pl, to) {
    pl.pos = to;
    pl.moving--;
    st.stats.movedTiles[pl.idx]++;
    if (ctx.map.tiles[to].type === 'heal') pl.lastHeal = to; // 通過でも復帰地点に記録
}

function continueMove(ctx, st, pl) {
    while (pl.moving > 0) {
        const nexts = ctx.map.next[pl.pos];
        if (nexts.length === 0) { pl.moving = 0; break; }
        if (nexts.length > 1) {
            st.pending = { kind: 'branch', player: pl.idx, options: nexts.slice(), remaining: pl.moving };
            return;
        }
        stepTo(ctx, st, pl, nexts[0]);
    }
    delete pl.moving;
    land(ctx, st, pl);
}

function actBranch(ctx, st, { to }) {
    const pl = st.players[st.pending.player];
    if (!st.pending.options.includes(to)) throw new Error('その方向には進めません');
    stepTo(ctx, st, pl, to);
    continueMove(ctx, st, pl);
    return st;
}

// ---- マスの効果 ----
function land(ctx, st, pl) {
    const tile = ctx.map.tiles[pl.pos];
    const cfg = ctx.cfg;
    switch (tile.type) {
        case 'battle': {
            const pool = ctx.monstersByTier[tile.monsterTier] || [];
            const m = pick(st, pool);
            log(st, 'tile', `${pl.name} は戦闘マスに止まった`);
            startBattle(ctx, st, m, false, pl.idx);
            return;
        }
        case 'boss':
            log(st, 'tile', `${pl.name} が魔王の玉座にたどり着いた！`);
            startBattle(ctx, st, cfg.boss, true, pl.idx);
            return;
        case 'upgrade':
            log(st, 'tile', `${pl.name} は強化マスに止まった`);
            startUpgrade(ctx, st, pl, tile.maxTier, 'tile');
            return;
        case 'event':
            st.stats.events++;
            doEvent(ctx, st, pl, tile);
            return;
        case 'heal':
            st.players.forEach(p => { p.hp = p.maxHp; });
            log(st, 'tile', `${pl.name} が回復マスに止まった：全員のHPが全回復`);
            break;
        case 'money': {
            const amt = weighted(st, cfg.moneyTable).amount;
            st.players.forEach(p => { p.money += amt; });
            log(st, 'money', `${pl.name} がお金マスに止まった：全員 ${amt.toLocaleString()} 獲得`);
            break;
        }
        default:
            break;
    }
    endPlayerTurn(ctx, st);
}

function doEvent(ctx, st, pl, tile) {
    const ev = weighted(st, ctx.cfg.events);
    log(st, 'event', `イベント：${ev.name}（${pl.name}）`);
    const minHp = ctx.cfg.game.eventDamageMinHp;
    switch (ev.key) {
        case 'move_dice2': case 'move_dice3': case 'move_choose': case 'move_low':
        case 'move_high': case 'move_reroll': case 'move_fix1': case 'move_fix6':
            pl.nextMove = ev.key; // 後勝ちで上書き
            break;
        case 'money': st.players.forEach(p => { p.money += ev.v; }); break;
        case 'upgrade': startUpgrade(ctx, st, pl, tile.maxTier, 'event'); return;
        case 'heal_all': st.players.forEach(p => { p.hp = p.maxHp; }); break;
        case 'heal_self': pl.hp = pl.maxHp; break;
        case 'dmg_self': pl.hp = Math.max(Math.min(minHp, pl.hp), pl.hp - ev.v); break;
        case 'dmg_all': st.players.forEach(p => { p.hp = Math.max(Math.min(minHp, p.hp), p.hp - ev.v); }); break;
        case 'skip': pl.skipNext = true; break;
        case 'exp': gainExp(ctx, st, ev.v); break;
        default: break;
    }
    endPlayerTurn(ctx, st);
}

// ---- 強化 ----
function startUpgrade(ctx, st, pl, maxTier, source) {
    if (ctx.cfg.game.upgradeGenrePick) {
        // まずジャンルを選ぶ（ビルドの方向性を決められる）
        st.pending = { kind: 'upgradeGenre', player: pl.idx, maxTier, source, genres: Object.keys(ctx.cfg.genres) };
        return;
    }
    drawUpgrade(ctx, st, pl, maxTier, source, null);
}

function drawUpgrade(ctx, st, pl, maxTier, source, genre) {
    const genreCount = genre ? (ctx.cfg.game.upgradeGenreCount ?? 1) : 0;
    const options = drawCandidates(ctx, st, () => rollTier(ctx, st, maxTier), { genre, genreCount, maxTier });
    st.pending = { kind: 'upgrade', player: pl.idx, options, maxTier, source, genre, genreCount };
}

function actUpgradeGenre(ctx, st, { genre, skip }) {
    const p = st.pending;
    const pl = st.players[p.player];
    if (skip) {
        log(st, 'upgrade', `${pl.name} は強化を見送った`);
        endPlayerTurn(ctx, st);
        return st;
    }
    if (genre != null && !p.genres.includes(genre)) throw new Error('ジャンルが不正です');
    if (genre) log(st, 'upgrade', `${pl.name} は「${ctx.cfg.genres[genre]}」を選んだ`);
    drawUpgrade(ctx, st, pl, p.maxTier, p.source, genre || null);
    return st;
}

function actUpgrade(ctx, st, { choice, face, skip }) {
    const pl = st.players[st.pending.player];
    if (skip) {
        log(st, 'upgrade', `${pl.name} は強化を見送った`);
    } else {
        const sid = st.pending.options[choice];
        if (!sid || !(face >= 0 && face < pl.dice.length)) throw new Error('選択が不正です');
        const old = pl.dice[face];
        pl.dice[face] = sid;
        st.stats.upgrades[pl.idx]++;
        if (st.pending.source === 'levelup') st.stats.levelUpgrades[pl.idx]++;
        log(st, 'upgrade', `${pl.name} のサイコロ ${face + 1}面：${ctx.skills[old].name} → ${ctx.skills[sid].name}（T${ctx.skills[sid].tier}）`);
    }
    endPlayerTurn(ctx, st);
    return st;
}

// ---- 経験値・レベル ----
function gainExp(ctx, st, v) {
    st.exp += v;
    const levels = ctx.cfg.levels;
    let lv = st.level;
    while (lv < levels.length && st.exp >= levels[lv].exp) lv++;
    if (lv > st.level) {
        const maxHp = levels[lv - 1].maxHp;
        st.players.forEach(p => { p.maxHp = maxHp; p.hp = maxHp; });
        const gained = lv - st.level;
        st.level = lv;
        st.stats.levelUpTurn[lv] ??= st.turn;
        log(st, 'level', `パーティーが Lv${lv} になった！ 最大HP ${maxHp}・全員全回復`);
        // レベルアップ報酬：上がったレベルの数だけ、行動順に全員がサイコロ強化
        const g = ctx.cfg.game;
        if (g.levelUpUpgrade) {
            const order = st.order.length ? st.order : st.players.map(p => p.idx);
            for (let k = 0; k < gained; k++) {
                for (const i of order) st.upgradeQueue.push({ player: i, maxTier: g.levelUpUpgradeMaxTier ?? 5, source: 'levelup' });
            }
        }
    }
}

// ---------------------------------------------------------------------
// 戦闘
// ---------------------------------------------------------------------
function startBattle(ctx, st, def, isBoss, trigger) {
    st.stats.battles++;
    if (isBoss) st.stats.bossFights++;
    st.players.forEach(p => { p.st = emptyStatus(); p.dc = 0; p.dead = false; });
    st.battle = {
        isBoss, trigger,
        enemy: {
            id: def.id, name: def.name, tier: def.tier, ai: def.ai || null,
            hp: def.hp, maxHp: def.hp, exp: def.exp || 0, st: emptyStatus(),
        },
        round: 1, cursor: 0, actions: 0, revived: [], lastAction: null,
    };
    log(st, 'battle', `${def.name}（HP ${def.hp}）が現れた！`);
    nextActor(ctx, st);
}

function alive(st) { return st.players.filter(p => !p.dead); }

function nextActor(ctx, st) {
    const b = st.battle;
    let guard = 0;
    while (guard++ < 100) {
        while (b.cursor < st.order.length) {
            const pl = st.players[st.order[b.cursor]];
            if (!pl.dead && !b.revived.includes(pl.idx)) {
                b.actions = 0;
                st.pending = { kind: 'battleRoll', player: pl.idx };
                return;
            }
            b.cursor++;
        }
        // 全員行動済み → 敵の行動 → ラウンド終了
        enemyTurn(ctx, st);
        if (!st.battle) return;
        roundEnd(ctx, st);
        b.round++;
        b.cursor = 0;
        b.revived = [];
    }
}

function stageOf(ch, stat) {
    return ch.st[stat + 'Up'].s - ch.st[stat + 'Down'].s;
}
function mult(ctx, stage, kind) {
    const m = ctx.cfg.stageMult[String(Math.max(-3, Math.min(3, stage)))];
    return m ? m[kind] : 1;
}
function physDamage(ctx, attacker, defender, base) {
    return Math.floor(base * mult(ctx, stageOf(attacker, 'atk'), 'atk') * mult(ctx, stageOf(defender, 'def'), 'def'));
}
function applyStage(ctx, ch, key, v) {
    const g = ctx.cfg.game;
    ch.st[key].s = Math.min(g.maxStage, ch.st[key].s + v);
    ch.st[key].r = g.statusDuration;
}
function clearStages(ch, which) {
    for (const k of which) ch.st[k] = { s: 0, r: 0 };
}
const statKeys = (stat, dir) => (stat === 'all' ? ['atk', 'def'] : [stat]).map(s => s + dir);

function damagePlayer(ctx, st, pl, dmg) {
    if (pl.dead) return;
    pl.hp = Math.max(0, pl.hp - dmg);
    if (pl.hp === 0) {
        pl.dead = true;
        pl.st = emptyStatus();
        pl.dc = 0;
        st.stats.ko++;
        log(st, 'ko', `${pl.name} は倒れた…`);
    }
}
function healPlayer(pl, v) {
    if (pl.dead) return 0;
    const before = pl.hp;
    pl.hp = Math.min(pl.maxHp, pl.hp + v);
    return pl.hp - before;
}

// 対象選択が必要なスキルか（選択肢を返す。不要なら null）
function targetNeed(st, skill, actor) {
    for (const e of skill.effects) {
        if (e.target === 'ally') return { kind: 'ally', options: alive(st).map(p => p.idx) };
        if (e.target === 'deadAlly') return { kind: 'deadAlly', options: st.players.filter(p => p.dead).map(p => p.idx) };
    }
    return null;
}

function actBattleRoll(ctx, st) {
    const b = st.battle;
    const pl = st.players[st.pending.player];
    const face = randInt(st, pl.dice.length);
    const skill = ctx.skills[pl.dice[face]];
    b.actions++;
    b.lastAction = { player: pl.idx, face, skillId: skill.id };
    log(st, 'roll', `${pl.name} の戦闘サイコロ：${face + 1}面「${skill.name}」`, { face, player: pl.idx });
    const need = targetNeed(st, skill, pl);
    if (need) {
        if (need.options.length === 0) {
            log(st, 'miss', `対象がいないため不発`);
            afterPlayerAction(ctx, st, pl, false);
            return st;
        }
        if (need.options.length > 1) {
            st.pending = { kind: 'battleTarget', player: pl.idx, skillId: skill.id, face, targetKind: need.kind, options: need.options };
            return st;
        }
        return execAndContinue(ctx, st, pl, skill, need.options[0]);
    }
    return execAndContinue(ctx, st, pl, skill, null);
}

function actBattleTarget(ctx, st, { target }) {
    const pend = st.pending;
    if (!pend.options.includes(target)) throw new Error('その対象は選べません');
    const pl = st.players[pend.player];
    return execAndContinue(ctx, st, pl, ctx.skills[pend.skillId], target);
}

function execAndContinue(ctx, st, pl, skill, chosen) {
    const reroll = execPlayerSkill(ctx, st, pl, skill, chosen);
    if (checkBattleEnd(ctx, st)) return st;
    afterPlayerAction(ctx, st, pl, reroll);
    return st;
}

function afterPlayerAction(ctx, st, pl, reroll) {
    const b = st.battle;
    if (reroll && !pl.dead && b.actions < ctx.cfg.game.maxActionsPerRound) {
        log(st, 'battle', `${pl.name} の再行動！`);
        st.pending = { kind: 'battleRoll', player: pl.idx };
        return;
    }
    b.cursor++;
    nextActor(ctx, st);
}

// プレイヤーのスキル実行。再行動が発生したら true
function execPlayerSkill(ctx, st, pl, skill, chosen) {
    const b = st.battle;
    const enemy = b.enemy;
    const isDoubled = skill.genre === 'magic' && pl.dc > 0 && !skill.effects.some(e => e.type === 'doublecast');
    const reps = isDoubled ? 2 : 1;
    let reroll = false;
    const targetsOf = (t) => {
        if (t === 'self') return [pl];
        if (t === 'allies') return alive(st);
        if (t === 'ally' || t === 'deadAlly' || t === 'chosen') return chosen == null ? [] : [st.players[chosen]];
        return [];
    };
    for (let rep = 0; rep < reps; rep++) {
        if (isDoubled && rep === 1) log(st, 'battle', `二重詠唱でもう一度！`);
        for (const e of skill.effects) {
            switch (e.type) {
                case 'phys': {
                    const dmg = physDamage(ctx, pl, enemy, e.v);
                    enemy.hp = Math.max(0, enemy.hp - dmg);
                    log(st, 'dmg', `${enemy.name} に ${dmg} ダメージ`, { amount: dmg, target: 'enemy' });
                    break;
                }
                case 'magic': {
                    enemy.hp = Math.max(0, enemy.hp - e.v);
                    log(st, 'dmg', `${enemy.name} に ${e.v} ダメージ（魔法）`, { amount: e.v, target: 'enemy' });
                    break;
                }
                case 'selfdmg':
                    log(st, 'dmg', `${pl.name} は反動で ${e.v} ダメージ`, { amount: e.v, target: pl.idx });
                    damagePlayer(ctx, st, pl, e.v);
                    break;
                case 'heal':
                    for (const t of targetsOf(e.target)) {
                        const h = healPlayer(t, e.v);
                        log(st, 'heal', `${t.name} のHPが ${h} 回復`, { amount: h, target: t.idx });
                    }
                    break;
                case 'buff':
                    for (const t of targetsOf(e.target)) if (!t.dead) applyStage(ctx, t, e.stat + 'Up', e.v);
                    log(st, 'buff', `${describeTargets(st, targetsOf(e.target))} の${statName(e.stat)}が ${e.v} 段階上がった`);
                    break;
                case 'debuff':
                    applyStage(ctx, enemy, e.stat + 'Down', e.v);
                    log(st, 'debuff', `${enemy.name} の${statName(e.stat)}が ${e.v} 段階下がった`);
                    break;
                case 'reroll':
                    reroll = true;
                    break;
                case 'revive':
                    for (const t of targetsOf(e.target)) {
                        if (!t.dead) continue;
                        t.dead = false;
                        t.hp = Math.floor(t.maxHp * e.v / 100);
                        b.revived.push(t.idx);
                        log(st, 'heal', `${t.name} が復活した！（HP ${t.hp}）`, { target: t.idx });
                    }
                    break;
                case 'doublecast':
                    pl.dc = e.dur || ctx.cfg.game.statusDuration;
                    log(st, 'buff', `${pl.name} は二重詠唱状態になった（${pl.dc}R）`);
                    break;
                case 'cleardebuff':
                    for (const t of targetsOf(e.target)) clearStages(t, statKeys(e.stat, 'Down'));
                    log(st, 'buff', `${describeTargets(st, targetsOf(e.target))} の${e.stat === 'all' ? '全' : statName(e.stat)}デバフを解除`);
                    break;
                case 'clearbuff':
                    clearStages(enemy, statKeys(e.stat, 'Up'));
                    log(st, 'debuff', `${enemy.name} の${e.stat === 'all' ? '全' : statName(e.stat)}バフを解除`);
                    break;
                case 'steal': {
                    const a = enemy.st.atkUp.s, d = enemy.st.defUp.s;
                    if (!a && !d) { log(st, 'miss', `奪うバフがない！不発`); break; }
                    clearStages(enemy, ['atkUp', 'defUp']);
                    if (a) applyStage(ctx, pl, 'atkUp', a);
                    if (d) applyStage(ctx, pl, 'defUp', d);
                    log(st, 'buff', `${pl.name} は ${enemy.name} のバフを奪った（攻撃+${a} 防御+${d}）`);
                    break;
                }
                default: break;
            }
            if (enemy.hp <= 0) return false;
        }
    }
    return reroll;
}

const statName = (s) => (s === 'atk' ? '攻撃' : s === 'def' ? '防御' : s);
function describeTargets(st, ts) {
    if (ts.length === 0) return '（なし）';
    if (ts.length === alive(st).length && ts.length > 1) return '味方全員';
    return ts.map(t => t.name).join('・');
}

function enemyTurn(ctx, st) {
    const b = st.battle;
    const cfg = ctx.cfg;
    const enemy = b.enemy;
    let faces, times = 1;
    if (b.isBoss) {
        faces = cfg.boss.faces;
        times = rand(st) * 100 < cfg.boss.doubleActionRate ? 2 : 1;
        if (times === 2) log(st, 'battle', `${enemy.name} は2回行動！`);
    } else {
        faces = cfg.monsterAI[enemy.ai].faces;
    }
    const tdmg = cfg.tierDamage[enemy.tier] || cfg.tierDamage[5];
    for (let t = 0; t < times; t++) {
        if (alive(st).length === 0) break;
        const fi = randInt(st, faces.length);
        const face = faces[fi];
        log(st, 'enemy', `${enemy.name} の行動：「${face.name}」`, { face: fi });
        const cache = {};
        const targetsOf = (tt) => {
            const al = alive(st);
            if (tt === 'all') return al;
            if (tt === 'one') return (cache.one ||= al.length ? [pick(st, al)] : []).filter(p => !p.dead);
            if (tt === 'two') return (cache.two ||= shuffle(st, al).slice(0, 2)).filter(p => !p.dead);
            return [];
        };
        for (const e of face.effects) {
            const base = e.v ?? Math.floor((tdmg[e.ref] || 0) * (e.mul || 1));
            switch (e.type) {
                case 'phys':
                case 'magic': {
                    if (e.target === 'each') {
                        for (let h = 0; h < (e.hits || 1); h++) {
                            const al = alive(st);
                            if (!al.length) break;
                            const t = pick(st, al);
                            const dmg = e.type === 'phys' ? physDamage(ctx, enemy, t, base) : base;
                            log(st, 'pdmg', `${t.name} に ${dmg} ダメージ`, { amount: dmg, target: t.idx });
                            damagePlayer(ctx, st, t, dmg);
                        }
                    } else {
                        for (const t of targetsOf(e.target)) {
                            if (t.dead) continue;
                            const dmg = e.type === 'phys' ? physDamage(ctx, enemy, t, base) : base;
                            log(st, 'pdmg', `${t.name} に ${dmg} ダメージ`, { amount: dmg, target: t.idx });
                            damagePlayer(ctx, st, t, dmg);
                        }
                    }
                    break;
                }
                case 'buff':
                    applyStage(ctx, enemy, e.stat + 'Up', e.v);
                    log(st, 'debuff', `${enemy.name} の${statName(e.stat)}が ${e.v} 段階上がった`);
                    break;
                case 'debuff':
                    for (const t of targetsOf(e.target)) if (!t.dead) applyStage(ctx, t, e.stat + 'Down', e.v);
                    log(st, 'debuff', `${describeTargets(st, targetsOf(e.target).filter(p => !p.dead))} の${statName(e.stat)}が ${e.v} 段階下がった`);
                    break;
                case 'healpct': {
                    const h = Math.floor(enemy.maxHp * e.v / 100);
                    enemy.hp = Math.min(enemy.maxHp, enemy.hp + h);
                    log(st, 'debuff', `${enemy.name} のHPが ${h} 回復`);
                    break;
                }
                case 'void': {
                    const opts = [];
                    if (enemy.st.atkDown.s || enemy.st.defDown.s) opts.push('self');
                    if (alive(st).some(p => p.st.atkUp.s || p.st.defUp.s)) opts.push('players');
                    if (!opts.length) { log(st, 'miss', `しかし何も起こらなかった`); break; }
                    if (pick(st, opts) === 'self') {
                        clearStages(enemy, ['atkDown', 'defDown']);
                        log(st, 'debuff', `${enemy.name} の全デバフが消えた`);
                    } else {
                        alive(st).forEach(p => clearStages(p, ['atkUp', 'defUp']));
                        log(st, 'debuff', `プレイヤー全員の全バフが消えた`);
                    }
                    break;
                }
                default: break;
            }
        }
        if (checkBattleEnd(ctx, st)) return;
    }
}

function roundEnd(ctx, st) {
    const tick = (ch) => {
        for (const k of STAT_KEYS) {
            if (ch.st[k].r > 0) { ch.st[k].r--; if (ch.st[k].r === 0) ch.st[k].s = 0; }
            if (ch.st[k].s === 0) ch.st[k].r = 0;
        }
    };
    st.players.forEach(p => { tick(p); if (p.dc > 0) p.dc--; });
    tick(st.battle.enemy);
    st.stats.rounds++;
}

function checkBattleEnd(ctx, st) {
    const b = st.battle;
    if (!b) return true;
    if (b.enemy.hp <= 0) { battleWin(ctx, st); return true; }
    if (alive(st).length === 0) { battleLose(ctx, st); return true; }
    return false;
}

function cleanupAfterBattle(ctx, st) {
    st.players.forEach(p => {
        p.st = emptyStatus(); p.dc = 0;
        if (p.dead) {
            p.dead = false;
            p.hp = p.maxHp;
            p.pos = p.lastHeal;
            log(st, 'system', `${p.name} は ${p.lastHeal === 0 ? 'スタート' : '回復マス'} に戻された（HP全快）`);
        }
    });
    st.battle = null;
}

function battleWin(ctx, st) {
    const b = st.battle;
    st.stats.wins++;
    log(st, 'win', `${b.enemy.name} を倒した！（${b.round}R）`);
    if (b.isBoss) {
        cleanupAfterBattle(ctx, st);
        finish(ctx, st, 'clear');
        return;
    }
    cleanupAfterBattle(ctx, st);
    log(st, 'level', `経験値 ${b.enemy.exp} を獲得`);
    gainExp(ctx, st, b.enemy.exp);
    endPlayerTurn(ctx, st);
}

function battleLose(ctx, st) {
    const b = st.battle;
    st.stats.losses++;
    log(st, 'lose', `全滅した…（${b.enemy.name}）`);
    cleanupAfterBattle(ctx, st);
    endPlayerTurn(ctx, st);
}

// ---------------------------------------------------------------------
// 終了・報酬
// ---------------------------------------------------------------------
function finish(ctx, st, outcome) {
    const g = ctx.cfg.game;
    const n = st.players.length;
    let chests = [];
    if (outcome === 'clear') {
        const count = Math.max(0, g.chestBase - st.turn);
        for (let i = 0; i < count; i++) chests.push(weighted(st, ctx.cfg.chestTable).amount);
    }
    const chestTotal = chests.reduce((a, x) => a + x, 0);
    const chestShare = Math.floor(chestTotal / n);
    const payouts = st.players.map(p => {
        const money = outcome === 'retire' ? 0 : p.money;
        const total = money + chestShare * (outcome === 'clear' ? 1 : 0);
        return { idx: p.idx, money, chest: outcome === 'clear' ? chestShare : 0, total, net: total - g.entryFee };
    });
    st.result = { outcome, turn: st.turn, level: st.level, exp: st.exp, chests, chestTotal, chestShare, payouts };
    st.pending = { kind: 'finished' };
    st.battle = null;
    const label = { clear: 'クリア！', timeup: '時間切れ', retire: 'リタイア' }[outcome];
    log(st, 'system', `ゲーム終了：${label}${outcome === 'clear' ? `（${st.turn}ターン・宝箱${chests.length}個）` : ''}`);
}

export function skillText(ctx, skill) {
    const t = { enemy: '敵', self: '自身', ally: '味方単体', allies: '味方全体', deadAlly: '戦闘不能の味方', chosen: 'その味方' };
    return skill.effects.map(e => {
        switch (e.type) {
            case 'phys': return `物理${e.v}ダメージ`;
            case 'magic': return `固定${e.v}ダメージ`;
            case 'selfdmg': return `自身${e.v}ダメージ`;
            case 'heal': return `${t[e.target]}${e.v}回復`;
            case 'buff': return `${t[e.target]}${statName(e.stat)}${'▲'.repeat(e.v)}`;
            case 'debuff': return `敵${statName(e.stat)}${'▼'.repeat(e.v)}`;
            case 'reroll': return '再行動';
            case 'revive': return `HP${e.v}%で蘇生`;
            case 'doublecast': return `${e.dur}R 魔法2回発動`;
            case 'cleardebuff': return `${t[e.target]}の${e.stat === 'all' ? '全' : statName(e.stat)}デバフ解除`;
            case 'clearbuff': return `敵の${e.stat === 'all' ? '全' : statName(e.stat)}バフ解除`;
            case 'steal': return '敵の全バフを奪う';
            default: return e.type;
        }
    }).join('＋');
}
