// =====================================================================
// すごろくダンジョン 試作ラボ ― 画面
// ・1人で4人分を操作する（すべての入力をこの画面から行う）
// ・設定はブラウザ(localStorage)に保存。サーバーには送らない
// =====================================================================
import { DEFAULT_CONFIG } from './engine/master.js';
import { compile, newGame, dispatch, mapStats, skillText } from './engine/engine.js';
import { botAction, simulate, simulateBoss } from './engine/bot.js';

const CFG_KEY = 'sugoroku_lab_config';
const SAVE_KEY = 'sugoroku_lab_game';
const CELL = 52;
const TILE = 40;
const TILE_STYLE = {
    start: { color: '#6c757d', icon: '🏁', name: 'スタート' },
    battle: { color: '#a83a4a', icon: '⚔', name: '戦闘' },
    upgrade: { color: '#3a6ea8', icon: '⬆', name: '強化' },
    event: { color: '#2f8a7a', icon: '？', name: 'イベント' },
    heal: { color: '#3a9a55', icon: '✚', name: '回復' },
    money: { color: '#b08a20', icon: '💰', name: 'お金' },
    boss: { color: '#4a1a5a', icon: '👑', name: '魔王' },
};
const PLAYER_COLORS = ['var(--p0)', 'var(--p1)', 'var(--p2)', 'var(--p3)'];
const PLAYER_HEX = ['#ff6b6b', '#4dabf7', '#51cf66', '#fcc419'];
const TIER_COLOR = (t) => `var(--t${t})`;
const ZONE_BG = { 1: '#1c2a1f', 2: '#1f2433', 3: '#2b1f33', 4: '#331c1f' };

let cfg = loadConfig();
let ctx = compile(cfg);
let st = null;
let history = [];
let autoTimer = null;
let pendingUpgradeChoice = null;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n).toLocaleString();

// ---------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------
function loadConfig() {
    try {
        const raw = localStorage.getItem(CFG_KEY);
        if (raw) {
            const c = JSON.parse(raw);
            if (c.version !== DEFAULT_CONFIG.version) {
                // 初期設定の版が変わったら、古い保存設定は退避して初期値を使う
                localStorage.setItem(CFG_KEY + '_old_' + (c.version || 'unknown'), raw);
                localStorage.removeItem(CFG_KEY);
                return structuredClone(DEFAULT_CONFIG);
            }
            compile(c);
            return c;
        }
    } catch (e) { console.warn('保存された設定を読み込めませんでした', e); }
    return structuredClone(DEFAULT_CONFIG);
}
function setConfigText() {
    $('cfg-text').value = JSON.stringify(cfg, null, 2);
}
function applyConfig(text) {
    try {
        const c = JSON.parse(text);
        const newCtx = compile(c);
        const ms = mapStats(newCtx);
        cfg = c; ctx = newCtx;
        localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
        cfgStatus(`適用しました（マス ${ms.total}・最短 ${ms.shortest}・分岐 ${ms.branches}）。新しいゲームから反映されます`, 'ok');
        newGameFromUI();
    } catch (e) {
        cfgStatus('エラー：' + e.message, 'err');
    }
}
function cfgStatus(msg, cls) { const el = $('cfg-status'); el.textContent = msg; el.className = 'cfg-status ' + cls; }

// ---------------------------------------------------------------------
// ゲーム進行
// ---------------------------------------------------------------------
function newGameFromUI() {
    stopAuto();
    const seedVal = $('seed-input').value;
    const seed = seedVal === '' ? undefined : Number(seedVal);
    st = newGame(ctx, { seed });
    history = [];
    pendingUpgradeChoice = null;
    save();
    render();
}

function act(action) {
    if (!st || !st.pending || st.pending.kind === 'finished') return;
    try {
        history.push(JSON.stringify(st));
        if (history.length > 300) history.shift();
        dispatch(ctx, st, action);
        pendingUpgradeChoice = null;
        save();
    } catch (e) {
        history.pop();
        alert(e.message);
    }
    render();
}

function undo() {
    if (!history.length) return;
    stopAuto();
    st = JSON.parse(history.pop());
    pendingUpgradeChoice = null;
    save();
    render();
}

function save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ st, cfgVersion: JSON.stringify(cfg).length })); } catch { /* 容量超過は無視 */ }
}
function restore() {
    try {
        const raw = localStorage.getItem(SAVE_KEY);
        if (!raw) return false;
        const data = JSON.parse(raw);
        if (data.cfgVersion !== JSON.stringify(cfg).length || !data.st) return false;
        st = data.st;
        return true;
    } catch { return false; }
}

function botStep() {
    if (!st?.pending || st.pending.kind === 'finished') { stopAuto(); return false; }
    const a = botAction(ctx, st);
    if (!a) { stopAuto(); return false; }
    act(a);
    return true;
}

function toggleAuto() {
    if (autoTimer) { stopAuto(); return; }
    $('btn-auto').textContent = '■ 停止';
    const loop = () => {
        const speed = Number($('auto-speed').value);
        if (speed === 0) {
            // 一瞬：描画を間引いて最後まで
            let guard = 0;
            while (st?.pending && st.pending.kind !== 'finished' && guard++ < 50000) {
                history.push(JSON.stringify(st));
                if (history.length > 300) history.shift();
                dispatch(ctx, st, botAction(ctx, st));
            }
            save(); render(); stopAuto();
            return;
        }
        if (!botStep()) return;
        autoTimer = setTimeout(loop, speed);
    };
    autoTimer = setTimeout(loop, 0);
}
function stopAuto() {
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = null;
    $('btn-auto').textContent = '▶ オート';
}

// 戦闘はオート：戦闘中の入力を自動で進める
function maybeAutoBattle() {
    if (autoTimer || !$('auto-battle').checked) return;
    if (!st?.pending) return;
    const k = st.pending.kind;
    if (k === 'battleRoll' || k === 'battleTarget') {
        setTimeout(() => {
            if (autoTimer || !st?.pending) return;
            const kk = st.pending.kind;
            if (kk === 'battleRoll' || kk === 'battleTarget') act(botAction(ctx, st));
        }, Math.max(80, Number($('auto-speed').value)));
    }
}

// ---------------------------------------------------------------------
// 描画
// ---------------------------------------------------------------------
function render() {
    if (!st) return;
    renderHud();
    renderMap();
    renderBattle();
    renderAction();
    renderPlayers();
    renderLog();
    $('btn-undo').disabled = history.length === 0;
    maybeAutoBattle();
}

function renderHud() {
    const lv = st.level;
    const levels = cfg.levels;
    const cur = levels[lv - 1].exp;
    const next = levels[lv] ? levels[lv].exp : null;
    const pct = next ? Math.min(100, (st.exp - cur) / (next - cur) * 100) : 100;
    const p = st.pending;
    const actor = p && p.player != null ? st.players[p.player] : null;
    const money = st.players[0]?.money ?? 0;
    $('hud').innerHTML = `
        <div class="hud-item"><div class="k">ターン</div><div class="v">${st.turn} / ${cfg.game.turnLimit}</div></div>
        <div class="hud-item"><div class="k">パーティー</div><div class="v">Lv${lv} <small style="font-size:12px;color:var(--muted)">EXP ${st.exp}${next ? ' / ' + next : '（最大）'}</small></div><div class="expbar"><div style="width:${pct}%"></div></div></div>
        <div class="hud-item"><div class="k">手番</div><div class="v" style="color:${actor ? PLAYER_COLORS[actor.idx] : 'inherit'}">${actor ? esc(actor.name) : '—'}</div></div>
        <div class="hud-item"><div class="k">獲得金額（1人あたり）</div><div class="v">${fmt(money)}</div></div>
        <div class="hud-item"><div class="k">行動順</div><div class="v" style="font-size:13px">${st.order.length ? st.order.map(i => `<span style="color:${PLAYER_COLORS[i]}">${i + 1}</span>`).join(' → ') : '未決定'}</div></div>
        <div class="hud-item"><div class="k">シード</div><div class="v" style="font-size:13px">${st.seed}</div></div>`;
}

function renderMap() {
    const svg = $('map');
    const { tiles, edges } = ctx.map;
    const maxX = Math.max(...tiles.map(t => t.x)) + 1;
    const maxY = Math.max(...tiles.map(t => t.y)) + 1;
    const minX = Math.min(...tiles.map(t => t.x)) - 1;
    const minY = Math.min(...tiles.map(t => t.y)) - 1;
    const W = (maxX - minX + 1) * CELL, H = (maxY - minY + 1) * CELL;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const cx = (t) => (t.x - minX + 0.5) * CELL;
    const cy = (t) => (t.y - minY + 0.5) * CELL;
    const p = st.pending;
    const options = p?.kind === 'branch' ? new Set(p.options) : new Set();
    let html = `<defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#8a80b0"/></marker></defs>`;
    // ゾーン背景
    for (const t of tiles) {
        html += `<rect x="${cx(t) - CELL / 2}" y="${cy(t) - CELL / 2}" width="${CELL}" height="${CELL}" fill="${ZONE_BG[t.zone] || '#1a1a24'}" opacity=".55"/>`;
    }
    // 辺
    for (const [a, b] of edges) {
        const A = tiles[a], B = tiles[b];
        const dx = cx(B) - cx(A), dy = cy(B) - cy(A);
        const len = Math.hypot(dx, dy) || 1;
        const off = TILE / 2 + 2;
        const x1 = cx(A) + dx / len * off, y1 = cy(A) + dy / len * off;
        const x2 = cx(B) - dx / len * off, y2 = cy(B) - dy / len * off;
        html += `<line class="edge" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" marker-end="url(#arr)"/>`;
    }
    // マス
    for (const t of tiles) {
        const s = TILE_STYLE[t.type];
        const opt = options.has(t.id);
        const label = t.type === 'battle' ? `⚔${t.monsterTier}` : s.icon;
        html += `<g class="tile${opt ? ' option' : ''}" data-id="${t.id}">
            <rect x="${cx(t) - TILE / 2}" y="${cy(t) - TILE / 2}" width="${TILE}" height="${TILE}" rx="9" fill="${s.color}"/>
            <text x="${cx(t)}" y="${cy(t) + 5}" text-anchor="middle" font-size="${t.type === 'boss' ? 20 : 15}" fill="#fff" font-weight="700">${label}</text>
            ${(t.type === 'upgrade' || t.type === 'event') ? `<text x="${cx(t) + TILE / 2 - 3}" y="${cy(t) + TILE / 2 - 3}" text-anchor="end" font-size="9" fill="#fffc">T${t.maxTier}</text>` : ''}
        </g>`;
    }
    // コマ
    const byTile = {};
    st.players.forEach(pl => (byTile[pl.pos] ||= []).push(pl));
    const offs = [[-11, -11], [11, -11], [-11, 11], [11, 11]];
    const curIdx = p?.player;
    for (const [tid, pls] of Object.entries(byTile)) {
        const t = tiles[tid];
        pls.forEach((pl, i) => {
            const [ox, oy] = offs[i % 4];
            html += `<circle class="token${pl.idx === curIdx ? ' current' : ''}" cx="${cx(t) + ox}" cy="${cy(t) + oy}" r="9" fill="${PLAYER_HEX[pl.idx % 4]}"/>
                <text x="${cx(t) + ox}" y="${cy(t) + oy + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#000" pointer-events="none">${pl.idx + 1}</text>`;
        });
    }
    svg.innerHTML = html;
    svg.querySelectorAll('.tile').forEach(g => {
        const id = Number(g.dataset.id);
        if (options.has(id)) g.addEventListener('click', () => act({ type: 'branch', to: id }));
        g.addEventListener('mousemove', (e) => showTip(e, tileTip(tiles[id])));
        g.addEventListener('mouseleave', hideTip);
    });
    if (!$('map-legend').innerHTML) {
        $('map-legend').innerHTML = Object.values(TILE_STYLE).map(s => `<span><b style="background:${s.color}"></b>${s.icon} ${s.name}</span>`).join('') +
            '<span>⚔数字＝敵のTier ／ T数字＝強化の最大Tier ／ マウスを乗せると詳細</span>';
    }
}

function tileTip(t) {
    const s = TILE_STYLE[t.type];
    const z = cfg.zones[t.zone];
    const lines = [`<b>${s.icon} ${s.name}マス</b>（#${t.id}・${z?.name || ''}）`];
    if (t.type === 'battle') lines.push(`Tier${t.monsterTier} のモンスターと戦闘：${(ctx.monstersByTier[t.monsterTier] || []).map(m => m.name).join('・')}`);
    if (t.type === 'upgrade') lines.push(`止まった人がサイコロを強化（最大 Tier${t.maxTier}）`);
    if (t.type === 'event') lines.push(`ランダムイベント（強化は最大 Tier${t.maxTier}）`);
    if (t.type === 'heal') lines.push('止まると全員HP全回復。通過でも復帰地点になる');
    if (t.type === 'money') lines.push('止まると全員がお金を獲得');
    if (t.type === 'boss') lines.push(`${cfg.boss.name}（HP ${cfg.boss.hp}）。ぴったり止まると魔王戦`);
    lines.push(`魔王まで最短 ${ctx.map.distToBoss[t.id]} マス`);
    const here = st.players.filter(p => p.pos === t.id).map(p => p.name);
    if (here.length) lines.push('ここにいる：' + here.join('・'));
    return lines.join('<br>');
}
let tipEl = null;
function showTip(e, html) {
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'tile-tip'; document.body.appendChild(tipEl); }
    tipEl.innerHTML = html;
    tipEl.style.display = 'block';
    tipEl.style.left = (e.clientX + 14) + 'px';
    tipEl.style.top = (e.clientY + 14) + 'px';
}
function hideTip() { if (tipEl) tipEl.style.display = 'none'; }

function statusChips(ch, dc) {
    const out = [];
    const nm = { atkUp: ['攻', '▲', 'up'], atkDown: ['攻', '▼', 'down'], defUp: ['防', '▲', 'up'], defDown: ['防', '▼', 'down'] };
    for (const k of ['atkUp', 'atkDown', 'defUp', 'defDown']) {
        const s = ch.st[k];
        if (s.s > 0) out.push(`<span class="stt ${nm[k][2]}">${nm[k][0]}${nm[k][1].repeat(s.s)} ${s.r}R</span>`);
    }
    if (dc > 0) out.push(`<span class="stt dc">二重詠唱 ${dc}R</span>`);
    return out.join('');
}

function renderBattle() {
    const el = $('battle-view');
    const b = st.battle;
    if (!b) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    el.classList.remove('hidden');
    const e = b.enemy;
    const recent = [];
    for (let i = st.log.length - 1; i >= 0 && recent.length < 6; i--) {
        const l = st.log[i];
        recent.unshift(l);
        if (l.type === 'roll' || (l.type === 'enemy' && recent.length > 2)) break;
    }
    const aiName = e.ai ? `（${cfg.monsterAI[e.ai]?.name}型）` : '';
    el.innerHTML = `
        <div class="enemy-box">
            <div class="battle-round">${b.isBoss ? '魔王戦' : '戦闘'}・ラウンド ${b.round}</div>
            <div class="enemy-name">${b.isBoss ? '👑' : '👾'} ${esc(e.name)}<span class="tier">Tier${e.tier}${aiName}</span></div>
            <div class="enemy-hp"><div style="width:${e.hp / e.maxHp * 100}%"></div></div>
            <div>HP ${fmt(e.hp)} / ${fmt(e.maxHp)}</div>
            <div class="statuses" style="justify-content:center">${statusChips(e, 0)}</div>
            <div class="battle-last">${recent.map(l => `<div class="${l.type}">${esc(l.text)}</div>`).join('')}</div>
        </div>`;
}

function skillCard(id, opts = {}) {
    const s = ctx.skills[id];
    return `<div class="skill-card${opts.sel ? ' sel' : ''}" style="--tc:${TIER_COLOR(s.tier)}" data-i="${opts.i ?? ''}">
        <div class="sn">${esc(s.name)}</div>
        <div class="sm">Tier${s.tier}・${cfg.genres[s.genre] || s.genre}</div>
        <div class="se">${esc(skillText(ctx, s))}</div>
    </div>`;
}

function renderAction() {
    const el = $('action-panel');
    const p = st.pending;
    if (!p) { el.innerHTML = ''; return; }
    const pl = p.player != null ? st.players[p.player] : null;
    const who = pl ? `<div class="who">操作：<b style="color:${PLAYER_COLORS[pl.idx]}">${esc(pl.name)}</b></div>` : '';
    let html = '';
    switch (p.kind) {
        case 'build':
            html = `${who}<div class="title">初期サイコロ作成（${p.face + 1} / ${cfg.game.initialFaces}面目）</div>
                <div class="note">どちらかを選んで ${p.face + 1} 面目に登録します</div>
                ${p.options.map((id, i) => skillCard(id, { i })).join('')}`;
            break;
        case 'roll': {
            const modName = p.mod ? (cfg.events.find(e => e.key === p.mod)?.name || p.mod) : null;
            const tile = ctx.map.tiles[pl.pos];
            html = `${who}<div class="title">移動サイコロ</div>
                <div class="note">現在地：${TILE_STYLE[tile.type].name}マス（魔王まで最短 ${ctx.map.distToBoss[pl.pos]} マス）</div>
                ${modName ? `<div class="note" style="color:var(--accent)">効果中：${esc(modName)}</div>` : ''}
                ${p.mod === 'move_choose'
                    ? `<div class="btn-row">${[1, 2, 3, 4, 5, 6].map(n => `<button class="btn" data-move="${n}">${n}</button>`).join('')}</div>`
                    : `<div class="btn-row"><button class="btn big" id="btn-roll">🎲 サイコロを振る</button></div>`}`;
            break;
        }
        case 'rerollConfirm':
            html = `${who}<div class="title">出目：${p.value}</div><div class="dice-big">${'⚀⚁⚂⚃⚄⚅'[p.value - 1]}</div>
                <div class="btn-row"><button class="btn" id="btn-accept">このまま進む</button><button class="btn ghost" id="btn-reroll">振り直す</button></div>`;
            break;
        case 'branch':
            html = `${who}<div class="title">分岐（残り ${p.remaining} マス）</div>
                <div class="note">マップの光っているマスをクリックするか、ボタンで選んでください</div>
                <div class="btn-row">${p.options.map(id => {
                    const t = ctx.map.tiles[id];
                    return `<button class="btn ghost" data-branch="${id}">${TILE_STYLE[t.type].icon} ${TILE_STYLE[t.type].name}方面（魔王まで ${ctx.map.distToBoss[id]}）</button>`;
                }).join('')}</div>`;
            break;
        case 'upgradeGenre': {
            const srcName = { event: '（イベント）', levelup: '（レベルアップ報酬）' }[p.source] || '';
            const cnt = {};
            pl.dice.forEach(id => { const g = ctx.skills[id].genre; cnt[g] = (cnt[g] || 0) + 1; });
            const n = cfg.game.upgradeGenreCount ?? 1;
            html = `${who}<div class="title">サイコロ強化${srcName}：ジャンル選択</div>
                <div class="note">選んだジャンルから候補を${n}つ必ず抽選し、残り${cfg.game.candidateCount - n}つは全ジャンルからランダムです。${p.source === 'levelup' ? `Lv${st.level} の確率で抽選` : `このマスの最大 Tier${p.maxTier}`}</div>
                <div class="btn-row">${p.genres.map(g => `<button class="btn ghost" data-genre="${g}">${esc(cfg.genres[g])}<small style="color:var(--muted)">（今${cnt[g] || 0}面）</small></button>`).join('')}</div>
                <div class="btn-row"><button class="btn ghost" data-genre="">おまかせ（指定なし）</button><button class="btn ghost danger" id="btn-skip-genre">強化を見送る</button></div>
                <div class="note">現在のサイコロ：</div>
                <div class="faces">${pl.dice.map((id, f) => faceHtml(id, f)).join('')}</div>`;
            break;
        }
        case 'upgrade': {
            const sel = pendingUpgradeChoice;
            html = `${who}<div class="title">サイコロ強化${{ event: '（イベント）', levelup: '（レベルアップ報酬）' }[p.source] || ''}</div>
                <div class="note">${p.source === 'levelup' ? `Lv${st.level} の確率で抽選` : `このマスの最大 Tier${p.maxTier}`}。スキルを選び、交換する面をクリック${st.upgradeQueue?.length ? `（このあと強化待ち ${st.upgradeQueue.length} 件）` : ''}</div>
                ${p.genre ? `<div class="note" style="color:var(--accent)">「${esc(cfg.genres[p.genre])}」指定：上から${p.genreCount}つがそのジャンル</div>` : ''}
                ${p.options.map((id, i) => skillCard(id, { i, sel: sel === i })).join('')}
                <div class="note">交換する面：</div>
                <div class="faces">${pl.dice.map((id, f) => faceHtml(id, f, { pickable: sel != null })).join('')}</div>
                <div class="btn-row"><button class="btn ghost" id="btn-skip">強化を見送る</button></div>`;
            break;
        }
        case 'battleRoll':
            html = `${who}<div class="title">戦闘サイコロ</div>
                <div class="note">出た面のスキルが発動します</div>
                <div class="btn-row"><button class="btn big" id="btn-broll">🎲 戦闘サイコロを振る</button></div>`;
            break;
        case 'battleTarget': {
            const s = ctx.skills[p.skillId];
            html = `${who}<div class="title">「${esc(s.name)}」の対象</div>
                <div class="note">${esc(skillText(ctx, s))}</div>
                <div class="btn-row">${p.options.map(i => {
                    const t = st.players[i];
                    return `<button class="btn ghost" data-target="${i}" style="border-color:${PLAYER_COLORS[i]}">${esc(t.name)}（${t.hp}/${t.maxHp}）</button>`;
                }).join('')}</div>`;
            break;
        }
        case 'finished':
            html = resultHtml();
            break;
        default:
            html = `<div class="note">${esc(p.kind)}</div>`;
    }
    el.innerHTML = html;
    // イベント登録
    el.querySelectorAll('.skill-card[data-i]').forEach(c => c.addEventListener('click', () => {
        const i = Number(c.dataset.i);
        if (p.kind === 'build') act({ type: 'build', choice: i });
        if (p.kind === 'upgrade') { pendingUpgradeChoice = i; renderAction(); }
    }));
    el.querySelectorAll('[data-move]').forEach(b => b.addEventListener('click', () => act({ type: 'roll', value: Number(b.dataset.move) })));
    el.querySelectorAll('[data-branch]').forEach(b => b.addEventListener('click', () => act({ type: 'branch', to: Number(b.dataset.branch) })));
    el.querySelectorAll('[data-target]').forEach(b => b.addEventListener('click', () => act({ type: 'battleTarget', target: Number(b.dataset.target) })));
    el.querySelectorAll('.face.pickable').forEach(f => f.addEventListener('click', () => act({ type: 'upgrade', choice: pendingUpgradeChoice, face: Number(f.dataset.f) })));
    $('btn-roll')?.addEventListener('click', () => act({ type: 'roll' }));
    $('btn-accept')?.addEventListener('click', () => act({ type: 'rerollConfirm', reroll: false }));
    $('btn-reroll')?.addEventListener('click', () => act({ type: 'rerollConfirm', reroll: true }));
    $('btn-skip')?.addEventListener('click', () => act({ type: 'upgrade', skip: true }));
    el.querySelectorAll('[data-genre]').forEach(b => b.addEventListener('click', () => act({ type: 'upgradeGenre', genre: b.dataset.genre || null })));
    $('btn-skip-genre')?.addEventListener('click', () => act({ type: 'upgradeGenre', skip: true }));
    $('btn-broll')?.addEventListener('click', () => act({ type: 'battleRoll' }));
    $('btn-again')?.addEventListener('click', newGameFromUI);
}

function resultHtml() {
    const r = st.result;
    const label = { clear: '🎉 魔王討伐！クリア', timeup: '⌛ 時間切れ', retire: '🏳 リタイア' }[r.outcome];
    const s = st.stats;
    const fee = cfg.game.entryFee;
    return `<div class="result-box">
        <h3>${label}</h3>
        <div class="note">経過ターン ${r.turn}・最終 Lv${r.level}（EXP ${r.exp}）</div>
        ${r.outcome === 'clear' ? `<div>宝箱 ${r.chests.length} 個：${r.chests.map(fmt).join(' / ') || 'なし'}<br>合計 ${fmt(r.chestTotal)} → 1人 ${fmt(r.chestShare)}</div>` : ''}
        <table class="result-table">
            <tr><th>プレイヤー</th><th>ゲーム内</th><th>宝箱</th><th>受取</th><th>収支(参加費${fmt(fee)})</th></tr>
            ${r.payouts.map(x => `<tr><td style="color:${PLAYER_COLORS[x.idx]}">${esc(st.players[x.idx].name)}</td><td>${fmt(x.money)}</td><td>${fmt(x.chest)}</td><td>${fmt(x.total)}</td><td style="color:${x.net >= 0 ? 'var(--ok)' : 'var(--danger)'}">${x.net >= 0 ? '+' : ''}${fmt(x.net)}</td></tr>`).join('')}
        </table>
        <div class="note" style="margin-top:6px">戦闘 ${s.battles}回（勝利 ${s.wins}・全滅 ${s.losses}・魔王戦 ${s.bossFights}）／戦闘不能 ${s.ko}回／平均 ${(s.rounds / Math.max(1, s.battles)).toFixed(1)}R／強化 ${s.upgrades.join('・')}回（うちレベルアップ ${(s.levelUpgrades || []).join('・')}）</div>
        <div class="btn-row"><button class="btn" id="btn-again">もう一度</button></div>
    </div>`;
}

function faceHtml(id, f, { hit = false, pickable = false } = {}) {
    const s = ctx.skills[id];
    return `<div class="face${hit ? ' hit' : ''}${pickable ? ' pickable' : ''}" data-f="${f}" style="--tc:${TIER_COLOR(s.tier)}" title="${esc(s.name)}：Tier${s.tier}・${esc(cfg.genres[s.genre] || '')}・${esc(skillText(ctx, s))}">
        <div class="n">${f + 1}</div>${esc(s.name)}</div>`;
}

function renderPlayers() {
    const p = st.pending;
    const last = st.battle?.lastAction;
    const order = st.order.length ? st.order : st.players.map(x => x.idx);
    $('players').innerHTML = order.map(i => {
        const pl = st.players[i];
        const tile = ctx.map.tiles[pl.pos];
        const low = pl.hp / pl.maxHp < 0.3;
        const mods = [];
        if (pl.nextMove) mods.push(cfg.events.find(e => e.key === pl.nextMove)?.name || pl.nextMove);
        if (pl.skipNext) mods.push('次回休み');
        return `<div class="pcard${p?.player === i ? ' current' : ''}${pl.dead ? ' dead' : ''}" style="--pc:${PLAYER_COLORS[i]}">
            <div class="row"><span class="name">${i + 1}. ${esc(pl.name)}${pl.dead ? '（戦闘不能）' : ''}</span>
                <span class="meta">${TILE_STYLE[tile.type].icon} #${pl.pos}・残り${ctx.map.distToBoss[pl.pos]}</span></div>
            <div class="row"><span class="meta">HP ${pl.hp} / ${pl.maxHp}</span><span class="meta">💰${fmt(pl.money)}</span></div>
            <div class="hpbar${low ? ' low' : ''}"><div style="width:${pl.hp / pl.maxHp * 100}%"></div></div>
            ${mods.length ? `<div class="meta" style="color:var(--accent)">${mods.map(esc).join('・')}</div>` : ''}
            ${st.battle ? `<div class="statuses">${statusChips(pl, pl.dc)}</div>` : ''}
            <div class="faces">${pl.dice.length ? pl.dice.map((id, f) => faceHtml(id, f, { hit: last && last.player === i && last.face === f })).join('') : '<span class="meta">（未作成）</span>'}</div>
        </div>`;
    }).join('');
}

function renderLog() {
    const el = $('log');
    el.innerHTML = st.log.slice().reverse().map(l => `<div class="${l.type}"><span class="t">T${l.turn}</span>${esc(l.text)}</div>`).join('');
}

// ---------------------------------------------------------------------
// シミュレーション
// ---------------------------------------------------------------------
const TARGETS = {
    clearRate: [0.5, 0.65], avgClearTurn: [7, 9], avgLevel: [4, 5], upgradesPerPlayer: [2, 4],
    battlesPerGame: [10, 15], koPerGame: [0, 3], returnRate: [0.9, 1.0],
};
function judge(key, v) {
    const t = TARGETS[key];
    if (!t) return '';
    return v >= t[0] && v <= t[1] ? 'good' : 'bad';
}
function runSim() {
    const n = Number($('sim-n').value) || 1000;
    const policy = { explore: Number($('sim-explore').value), rushLevel: Number($('sim-rushlv').value), rushTurn: Number($('sim-rushturn').value), genre: $('sim-genre').value, roles: $('sim-roles').value.split(',').map(x => x.trim()).filter(x => cfg.genres[x]), roleBias: Number($('sim-rolebias').value) || 1 };
    if (policy.genre === 'roles' && !policy.roles.length) { $('sim-result').innerHTML = '<div class="cfg-status err">役割のジャンル名が不正です（phys / magic / heal / status）</div>'; return; }
    $('sim-result').innerHTML = '<div class="note">計算中…</div>';
    setTimeout(() => {
        try {
            const t0 = performance.now();
            const r = simulate(cfg, n, { seed: Number($('sim-seed').value) || 1, policy });
            const ms = performance.now() - t0;
            const rows = [
                ['クリア率', 'clearRate', (r.clearRate * 100).toFixed(1) + '%', '50～65%'],
                ['平均クリアターン', 'avgClearTurn', r.avgClearTurn ? r.avgClearTurn.toFixed(2) : '—', '7～9'],
                ['終了時の平均レベル', 'avgLevel', r.avgLevel.toFixed(2), 'Lv4～5'],
                ['1人あたり強化回数', 'upgradesPerPlayer', r.upgradesPerPlayer.toFixed(2), '2～4'],
                ['戦闘回数/ゲーム', 'battlesPerGame', r.battlesPerGame.toFixed(1), '10～15'],
                ['戦闘不能回数/ゲーム', 'koPerGame', r.koPerGame.toFixed(2), '0～3'],
                ['金銭還元率', 'returnRate', (r.returnRate * 100).toFixed(1) + '%', '90～100%'],
                ['戦闘勝率（通常+魔王）', '', (r.winRate * 100).toFixed(1) + '%', ''],
                ['全滅回数/ゲーム', '', r.lossesPerGame.toFixed(2), ''],
                ['平均ラウンド/戦闘', '', r.roundsPerBattle.toFixed(2), ''],
                ['魔王戦の回数/ゲーム', '', r.bossFightsPerGame.toFixed(2), ''],
                ['魔王戦の勝率', '', (r.bossWinRate * 100).toFixed(1) + '%', ''],
                ['1人あたり平均受取', '', fmt(Math.round(r.avgPayoutPerPlayer)), ''],
            ];
            const raw = { clearRate: r.clearRate, avgClearTurn: r.avgClearTurn, avgLevel: r.avgLevel, upgradesPerPlayer: r.upgradesPerPlayer, battlesPerGame: r.battlesPerGame, koPerGame: r.koPerGame, returnRate: r.returnRate };
            const hist = Object.entries(r.turnHist);
            const maxH = Math.max(1, ...hist.map(([, v]) => v));
            $('sim-result').innerHTML = `
                <table class="metrics"><tr><th>項目</th><th style="text-align:right">結果</th><th>目標</th></tr>
                ${rows.map(([name, key, val, target]) => `<tr><td>${name}</td><td class="v ${key ? judge(key, raw[key]) : ''}">${val}</td><td class="note">${target}</td></tr>`).join('')}
                </table>
                ${r.stuck ? `<div class="cfg-status err">決着がつかなかったゲーム：${r.stuck}（攻撃手段がなく戦闘が終わらない等。クリア扱いにはしていません）</div>` : ''}
                <div class="note">${n}ゲーム・${ms.toFixed(0)}ms。レベル分布：${Object.entries(r.levelHist).map(([k, v]) => `Lv${k} ${(v / n * 100).toFixed(1)}%`).join('／')}</div>
                ${hist.length ? `<div class="note" style="margin-top:8px">クリアターン分布</div><div class="hist">${hist.map(([k, v]) => `<div style="height:${v / maxH * 100}%" title="${v}"><span>${k}T</span></div>`).join('')}</div><div style="height:18px"></div>` : ''}`;
        } catch (e) {
            $('sim-result').innerHTML = `<div class="cfg-status err">エラー：${esc(e.message)}</div>`;
        }
    }, 20);
}
function runBossSim() {
    const n = Number($('boss-n').value) || 1000;
    const level = Number($('boss-lv').value);
    const tiers = $('boss-tiers').value.split(',').map(x => Number(x.trim())).filter(x => x >= 1 && x <= 5);
    $('boss-result').innerHTML = '<div class="note">計算中…</div>';
    setTimeout(() => {
        try {
            const r = simulateBoss(cfg, n, { level, tiers });
            $('boss-result').innerHTML = `<table class="metrics">
                <tr><td>勝率</td><td class="v">${(r.winRate * 100).toFixed(1)}%</td></tr>
                <tr><td>平均ラウンド数（全戦闘）</td><td class="v">${r.avgRounds.toFixed(1)}</td></tr>
                <tr><td>勝利時の平均ラウンド数</td><td class="v">${r.avgWinRounds.toFixed(1)}</td></tr>
                <tr><td>戦闘不能回数/戦闘</td><td class="v">${r.koPerFight.toFixed(2)}</td></tr>
            </table><div class="note">Lv${level}・各面Tier [${tiers.join(', ')}]・${n}戦</div>`;
        } catch (e) {
            $('boss-result').innerHTML = `<div class="cfg-status err">エラー：${esc(e.message)}</div>`;
        }
    }, 20);
}

// ---------------------------------------------------------------------
// 初期化
// ---------------------------------------------------------------------
function init() {
    document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
        document.querySelectorAll('.tab-page').forEach(x => x.classList.toggle('active', x.id === 'tab-' + t.dataset.tab));
    }));
    $('btn-new').addEventListener('click', newGameFromUI);
    $('btn-undo').addEventListener('click', undo);
    $('btn-step').addEventListener('click', () => { stopAuto(); botStep(); });
    $('btn-auto').addEventListener('click', toggleAuto);
    $('btn-retire').addEventListener('click', () => { if (confirm('リタイアしますか？（報酬なし）')) act({ type: 'retire' }); });
    $('auto-battle').addEventListener('change', render);
    $('btn-sim').addEventListener('click', runSim);
    $('btn-boss').addEventListener('click', runBossSim);
    $('btn-cfg-apply').addEventListener('click', () => applyConfig($('cfg-text').value));
    $('btn-cfg-reset').addEventListener('click', () => {
        if (!confirm('設定を初期値に戻しますか？')) return;
        cfg = structuredClone(DEFAULT_CONFIG);
        localStorage.removeItem(CFG_KEY);
        ctx = compile(cfg);
        setConfigText();
        cfgStatus('初期値に戻しました', 'ok');
        newGameFromUI();
    });
    $('btn-cfg-download').addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `sugoroku-config-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
    });
    $('cfg-file').addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        $('cfg-text').value = await f.text();
        applyConfig($('cfg-text').value);
        e.target.value = '';
    });
    setConfigText();
    if (!restore()) newGameFromUI();
    else render();
}
init();
