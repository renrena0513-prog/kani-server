// ほりほりドリル - ゲームロジック

// ============================================================
// 定数
// ============================================================

const MAP_W = 256;
const MAP_H = 300;
const VP_W = 9;   // ビューポート幅
const VP_H = 15;  // ビューポート高さ
let START_X = 128; // 管理画面から変更可
const START_Y = 0;
const MINE_TICK_MS = 500;
const LOCK_TTL_MS = 4000;

const MATS = {
  dirt:    { name: '土',   hp: 3,   color: '#5c3d11', cls: 'mc-dirt' },
  stone:   { name: '石',   hp: 10,  color: '#4a4a5a', cls: 'mc-stone' },
  copper:  { name: '銅',   hp: 20,  color: '#7a4520', cls: 'mc-copper' },
  iron:    { name: '鉄',   hp: 50,  color: '#5a606a', cls: 'mc-iron' },
  silver:  { name: '銀',   hp: 200, color: '#7a8090', cls: 'mc-silver' },
  gold:    { name: '金',   hp: 50,  color: '#7a6010', cls: 'mc-gold' },
  treasure:{ name: '宝箱', hp: 30,  color: '#6a5000', cls: 'mc-treasure' },
};

const ITEM_NAMES = {
  dirt: '土', stone: '石', copper: '銅', iron: '鉄',
  silver: '銀', gold: '金', return_stone: '帰還石',
  drill_apprentice: '見習いのドリル', drill_stone: '石ドリル',
  drill_copper: '銅ドリル', drill_iron: '鉄ドリル', drill_silver: '銀のドリル',
};

// 層ごとの掘削済みマス背景定義
const LAYER_BG = [
  { color: '#15100a', image: `./img/bg_layer1.png` }, // 第1層 0-99m
  { color: '#1a0808' },                                // 第2層 100-199m
  { color: '#0a0818' },                                // 第3層 200-299m
];

// 10Mごとの素材重み（30スロット: 0-9m, 10-19m, ..., 290-299m）
const _LW_BASE = [
  [['dirt',0.65],['stone',0.93],['copper',1.00]],
  [['dirt',0.15],['stone',0.50],['copper',0.79],['iron',0.995],['silver',1.00]],
  [['dirt',0.05],['stone',0.25],['copper',0.40],['iron',0.75],['silver',0.95],['gold',1.00]],
];
let LAYER_W = Array.from({length: 30}, (_, i) =>
  _LW_BASE[Math.min(2, Math.floor(i / 10))].map(e => [...e])
);

// 宝箱種類設定
let TREASURE_TYPES = {
  wood: {
    name: '木の宝箱',
    imageUrl: null,
    loot: [
      { type: 'gold', min: 50, max: 200, weight: 40 },
      { type: 'item', itemId: 'stone',  qty: 30, weight: 30 },
      { type: 'item', itemId: 'copper', qty: 10, weight: 20 },
      { type: 'item', itemId: 'iron',   qty: 5,  weight: 10 },
    ],
  },
};
// 宝箱配置設定: 10Mごと30スロット。{ typeId: count, ... }
let TREASURE_SLOTS = Array.from({length: 30}, () => ({ wood: 1 }));

const DRILLS = {
  beginner:    { name:'初心者ドリル',    power:1,   dur:null,  cost:null, recipe:null },
  apprentice:  { name:'見習いのドリル',  power:3,   dur:300,   cost:100,  recipe:null },
  stone_drill: { name:'石ドリル',        power:5,   dur:1000,  cost:null, recipe:{stone:50} },
  copper_drill:{ name:'銅ドリル',        power:10,  dur:2000,  cost:null, recipe:{copper:50} },
  journeyman:  { name:'一人前のドリル',  power:10,  dur:3000,  cost:2000, recipe:null },
  iron_drill:  { name:'鉄ドリル',        power:25,  dur:4000,  cost:null, recipe:{iron:50} },
  mass_drill:  { name:'量産型ドリル',    power:25,  dur:3000,  cost:null, recipe:{stone:20,copper:20,iron:20} },
  veteran:     { name:'熟練のドリル',    power:50,  dur:10000, cost:10000,recipe:null },
  silver_drill:{ name:'銀のドリル',      power:50,  dur:20000, cost:null, recipe:{silver:30} },
  allpurpose:  { name:'万能ドリル',      power:100, dur:50000, cost:null, recipe:{copper:20,iron:20,silver:20} },
};

// ショップ掲載エントリ（管理画面「ショップ」タブで追加・削除・価格設定が可能）
// type: 'drill'   refId: DRILLS のキー
// 名前等は表示時に DRILLS[refId] から解決する（ここでは持たない）
let SHOP_ENTRIES = [
  { type:'drill', refId:'apprentice',   cost:100 },
  { type:'drill', refId:'journeyman',   cost:2000 },
  { type:'drill', refId:'veteran',      cost:10000 },
];

// 永続アイテム。ショップ購入・クラフト不可（宝箱/モンスタードロップ等での入手を予定）
const PERMITS = {
  permit_100: { name:'100m入坑許可証', yMin:100 },
  permit_200: { name:'200m入坑許可証', yMin:200 },
};

const SELL_PRICES = {
  dirt: 1, stone: 3, copper: 15, iron: 50, silver: 200, gold: 500,
};

// アイテム定義（admin設定で上書き可能）
let ITEMS = {
  return_stone: { name: '帰還石',     weight: 10, cost: null, effectText: '地上に帰還する',    imageUrl: null },
  potion:       { name: 'ポーション', weight: 10, cost: 100,  effectText: '体力を100回復する', imageUrl: null, healHp: 100 },
};
const MATERIAL_IDS = new Set(['dirt','stone','copper','iron','silver','gold']);
function isMaterial(id) { return MATERIAL_IDS.has(id); }
function getItemName(id) { return ITEMS[id]?.name || ITEM_NAMES[id] || id; }

// アイテム重量（デフォルト1）
const ITEM_WEIGHTS = {};
function itemWeight(id) {
  if (ITEMS[id]?.weight != null) return ITEMS[id].weight;
  return ITEM_WEIGHTS[id] ?? 1;
}

// 体力
let BASE_HP = 1000;

// ブロック破壊イベント（各層の確率テーブル）
// type: nothing / gold / damage / pitfall
let EVENTS = [
  // 第1層 0-99m
  [
    { type:'nothing', weight:80 },
    { type:'gold',    weight:10, min:5,   max:20  },
    { type:'damage',  weight:5,  min:10,  max:30  },
    { type:'pitfall', weight:3  },
  ],
  // 第2層 100-199m
  [
    { type:'nothing', weight:70 },
    { type:'gold',    weight:10, min:20,  max:80  },
    { type:'damage',  weight:8,  min:20,  max:60  },
    { type:'pitfall', weight:8  },
  ],
  // 第3層 200-299m
  [
    { type:'nothing', weight:60 },
    { type:'gold',    weight:10, min:50,  max:200 },
    { type:'damage',  weight:12, min:50,  max:100 },
    { type:'pitfall', weight:12 },
  ],
];

// 移動エンカウント確率（10Mごと30スロット、1マス移動ごとの %）
let ENCOUNTER = Array.from({length: 30}, (_, i) => ({
  chance: [2, 4, 6][Math.min(2, Math.floor(i / 10))]
}));

// 深度スロット(10Mごと30スロット)ごとの出現モンスター＋重み [{monsterId, weight}, ...]
let ENCOUNTER_MONSTERS = Array.from({length: 30}, () => []);

// 呪いダメージ（上移動1マスごと、各層）
let CURSE = [
  { min:1,  max:10 }, // 第1層
  { min:3,  max:20 }, // 第2層
  { min:8,  max:40 }, // 第3層
];

// カード定義（拡張用）
let CARDS = {
  fist_d: { id:'fist_d', name:'拳で', desc:'基本攻撃', icon:'👊', imageUrl:null, ap_cost:10, base_attack:0, mult_min:0.9, mult_max:1.0 },
};

// カードバトル：キャラ基礎ステータス（管理画面 combatStats で上書き可）
const DEF_COEF = 200; // 防御係数
let COMBAT_STATS = {
  attack: 50, defense: 50, critRate: 10, critDmg: 1.5, maxAp: 100, apRegen: 10, digPower: 0,
};
let COMBAT_STATS_BASE = null; // メモリ適用前の素の値（applyMemoryBonusesで初回キャプチャ）

const TARGET_LABELS = {
  SINGLE:       '単体（敵）',
  ALL:          '全体（敵）',
  RANDOM_ENEMY: 'ランダム（敵）',
  RANDOM_ANY:   'ランダム（敵味方）',
  ALLY_SINGLE:  '味方単体',
  ALLY_ALL:     '味方全体',
  SELF:         '自分',
  // DB(drill_cards.target)は小文字表記のため合わせて用意
  enemy_single: '単体（敵）',
  enemy_all:    '全体（敵）',
  enemy_random: 'ランダム（敵）',
  self:         '自分',
  ally_single:  '味方単体',
  ally_all:     '味方全体',
  ally_random:  '味方ランダム',
  all:          '全体',
  all_random:   '全体ランダム',
};

// カードのリッチ攻撃力を計算（1枚使用時の合計ダメージ）
// リッチフィールド(base_attack/mult_min...)が無いカードは従来どおり固定damage
// { total, crits } を返す。リッチフィールドなしのカードは固定damage
function computeCardDamage(cardDef, enemyDefense = null) {
  if (!cardDef) return { total: 0, crits: 0, hits: [] };
  const hasRich = cardDef.base_attack != null || cardDef.mult_max != null;
  if (!hasRich) {
    const dmg = cardDef.damage || 0;
    return { total: dmg, crits: 0, hits: dmg > 0 ? [{ dmg, crit: false }] : [] };
  }

  const def = enemyDefense != null ? enemyDefense : (C?.monster?.defense ?? 0);
  const hitCount = Math.max(1, Number(cardDef.hit_count) || 1);
  const min = Number(cardDef.mult_min ?? 1);
  const max = Number(cardDef.mult_max ?? min);
  const wtypeBonus = MEMORY_SPECIAL_EFFECTS.weaponDmgBonus[cardDef.weapon_type] || 0;
  const totalAtk = COMBAT_STATS.attack + (Number(cardDef.base_attack) || 0) + wtypeBonus;
  const critRate = (COMBAT_STATS.critRate + (Number(cardDef.crit_rate_bonus) || 0)) / 100;
  const critDmg  = COMBAT_STATS.critDmg + (Number(cardDef.crit_dmg_bonus) || 0);

  let total = 0, crits = 0;
  const hits = [];
  for (let h = 0; h < hitCount; h++) {
    const mult = min + Math.random() * (max - min);
    let dmg = Math.max(1, totalAtk * mult * (DEF_COEF / (DEF_COEF + def)));
    let isCrit = false;
    if (Math.random() < critRate) { dmg *= critDmg; crits++; isCrit = true; }
    dmg = Math.floor(dmg);
    total += dmg;
    hits.push({ dmg, crit: isCrit });
  }
  return { total, crits, hits };
}

// モンスター定義（admin設定のcfg.monstersから読み込まれる。ここでは空で初期化する）
let MONSTERS = {};

// メモリ定義（モンスター討伐時にドロップし、編成画面で最大3種類まで装備できるステータス強化アイテム）
let MEMORIES = {};
let MEMORY_RANK_WEIGHTS = { d:50, c:30, b:15, a:4, s:1 }; // メモリドロップ時のランク抽選比率（全モンスター共通）

// 装備中メモリの特殊効果（special_id）を集計した結果。applyMemoryBonuses()で再計算される。
// 命名規則（今後の特殊メモリもこのIDパターンを増やして対応する）:
//   WTYPE_DMG_<武器種>_<加算値>   … その武器種のカードのダメージに加算（例: WTYPE_DMG_剣_10）
//   DROP_MULT_<素材ID>_<倍率>    … その素材の採掘ドロップ数に乗算（例: DROP_MULT_dirt_2、複数所持時は乗算で重ねがけ）
let MEMORY_SPECIAL_EFFECTS = { weaponDmgBonus: {}, dropMult: {} };

function _applyMemorySpecial(specialId) {
  let m;
  if ((m = /^WTYPE_DMG_(.+)_(-?\d+(?:\.\d+)?)$/.exec(specialId))) {
    const [, wtype, amt] = m;
    MEMORY_SPECIAL_EFFECTS.weaponDmgBonus[wtype] = (MEMORY_SPECIAL_EFFECTS.weaponDmgBonus[wtype] || 0) + Number(amt);
  } else if ((m = /^DROP_MULT_(.+)_(\d+(?:\.\d+)?)$/.exec(specialId))) {
    const [, mat, mult] = m;
    MEMORY_SPECIAL_EFFECTS.dropMult[mat] = (MEMORY_SPECIAL_EFFECTS.dropMult[mat] || 1) * Number(mult);
  }
}

// 装備中メモリの効果をベースステータスに適用する（loadGameConfig/loadAll完了後に1回呼ぶ）
function applyMemoryBonuses() {
  if (COMBAT_STATS_BASE == null) COMBAT_STATS_BASE = { ...COMBAT_STATS };
  if (G._baseMaxHp == null) G._baseMaxHp = G.maxHp;
  if (G._baseMaxBpWeight == null) G._baseMaxBpWeight = G.maxBpWeight;

  Object.assign(COMBAT_STATS, COMBAT_STATS_BASE);
  G.maxHp = G._baseMaxHp;
  G.maxBpWeight = G._baseMaxBpWeight;
  MEMORY_SPECIAL_EFFECTS = { weaponDmgBonus: {}, dropMult: {} };

  for (const m of G.memories) {
    if (!m.equipped) continue;
    const def = MEMORIES[m.memory_id];
    if (!def) continue;
    if (def.special_id) _applyMemorySpecial(def.special_id);
    if (!def.bonuses) continue;
    for (const [stat, amount] of Object.entries(def.bonuses)) {
      const amt = Number(amount) || 0;
      if (amt === 0) continue;
      switch (stat) {
        case 'hp':        G.maxHp += amt; break;
        case 'maxAp':     COMBAT_STATS.maxAp += amt; break;
        case 'apRegen':   COMBAT_STATS.apRegen += amt; break;
        case 'attack':    COMBAT_STATS.attack += amt; break;
        case 'defense':   COMBAT_STATS.defense += amt; break;
        case 'critRate':  COMBAT_STATS.critRate += amt; break;
        case 'critDmg':   COMBAT_STATS.critDmg += amt; break;
        case 'digPower':  COMBAT_STATS.digPower += amt; break;
        case 'maxWeight': G.maxBpWeight += amt; break;
      }
    }
  }
  G.hp = Math.min(G.hp, G.maxHp);
}

// 採掘で素材1ブロックあたりに実際に付与する個数（DROP_MULT特殊メモリを考慮）
function matDropQty(mat) {
  const mult = MEMORY_SPECIAL_EFFECTS.dropMult[mat] || 1;
  return Math.max(1, Math.round(mult));
}

// 指定の系統・ランクに該当するメモリIDを探す（同じ系統+ランクは1つのみを想定）
function _findMemoryByGroupRank(group, rank) {
  const found = Object.entries(MEMORIES).find(([, def]) => def.group === group && def.rarity === rank);
  return found ? found[0] : null;
}

// モンスター討伐時のメモリドロップ抽選（成功したら付与してmemory_idを返す）
// dropRate: そのモンスター固有のドロップ率(%)、group: そのモンスターがドロップするメモリの系統
async function grantMemoryDrop(dropRate, group) {
  if (!dropRate || Math.random() * 100 >= dropRate) return null;
  if (!group) return null;

  // その系統に実在するランクだけで抽選する（系統内に無いランクは対象外）
  const rankTable = {};
  for (const [rank, weight] of Object.entries(MEMORY_RANK_WEIGHTS)) {
    if (weight <= 0) continue;
    if (_findMemoryByGroupRank(group, rank)) rankTable[rank] = weight;
  }
  if (Object.keys(rankTable).length === 0) return null;
  const rank = _weightedRandom(rankTable);
  const memoryId = _findMemoryByGroupRank(group, rank);
  if (!memoryId) return null;

  // 戦利品として付与（is_loot:true）。地上帰還まで確定しない
  const { data } = await supabaseClient.from('drill_player_memories')
    .insert({ user_id: G.userId, memory_id: memoryId, equipped: false, is_loot: true })
    .select().single();
  if (data) { G.memories.push(data); G.lootMemories.push(data); }
  return memoryId;
}

// モンスターのノーマルドロップ（重み付き抽選で1つ）と固定ドロップ（毎回すべて）を解決する
function resolveMonsterDrops(monster) {
  const drops = [];
  for (const d of monster?.fixedDrops ?? []) {
    if (d.itemId) drops.push({ itemId: d.itemId, qty: d.qty ?? 1 });
  }
  const normalDrops = monster?.normalDrops ?? [];
  if (normalDrops.length > 0) {
    const table = {};
    normalDrops.forEach((d, i) => { table[i] = d.weight ?? 0; });
    if (Object.values(table).some(w => w > 0)) {
      const picked = normalDrops[Number(_weightedRandom(table))];
      if (picked?.itemId) drops.push({ itemId: picked.itemId, qty: picked.qty ?? 1 });
    }
  }
  return drops;
}

// ドロップを実際に付与する（お金は戦利品ゴールドへ、素材/アイテムはリュックへ。入らなければ足元に落とす）
async function grantMonsterDrops(drops) {
  const granted = [];
  for (const { itemId, qty } of drops) {
    if (itemId === 'money') {
      await addLootGold(qty);
      granted.push(`💰${qty}G`);
      continue;
    }
    const name = getItemName(itemId);
    if (bpWeight() + itemWeight(itemId) * qty <= G.maxBpWeight) {
      G.backpack[itemId] = (G.backpack[itemId] || 0) + qty;
      await saveBpItem(itemId, G.backpack[itemId]);
      granted.push(`${name}×${qty}`);
    } else {
      await dropAtCurrentPos([{ item_id: itemId, quantity: qty }]);
      granted.push(`${name}×${qty}（足元へ）`);
    }
  }
  return granted;
}

// ============================================================
// ゲーム状態
// ============================================================

const G = {
  userId: null,
  discordId: null,
  avatarUrl: null,
  mapDate: null,
  seed: 0,
  px: START_X,
  py: START_Y,
  surfaceMode: true,     // true=地上ホーム表示, false=マップ表示
  backpack: {},
  inventory: {},
  drillGold: 0,
  equippedDrillRowId: null,
  equippedDrillId: 'beginner',
  drillDur: null,
  permits: new Set(),
  dugCells: new Set(),   // 'x,y'
  digLocks: new Map(),   // 'x,y' -> {by, exp}
  treasureMap: new Map(), // 'x,y' -> typeId
  otherPlayers: new Map(), // userId -> {x,y}
  isAdmin: false,
  drills: [],            // 所持ドリル一覧
  playerDeckSlots: ['fist_d','fist_d','fist_d','fist_d','fist_d','fist_d','fist_d','fist_d','fist_d','fist_d'],
  ownedCards: {},            // drill_player_cards から読み込む {card_id: quantity}
  mineTarget: null,      // {x,y}
  mineTimer: null,
  mineHP: {},            // 'x,y' -> remaining hp
  logs: [],
  hp: 1000,             // 現在HP
  maxHp: 1000,          // 最大HP
  persistedAp: null,    // 戦闘間で持続するAP（DB同期）
  droppedItems: new Map(), // 'x,y' -> [{id, items:[{item_id,quantity}]}]
  maxBpWeight: 100,
  lootGold: 0,   // 今回の探索で得た未確定ゴールド（地上帰還で確定、死亡で消失）
  lootDrills: [], // 今回の探索で拾った未確定ドリル [{id, drill_id, durability}]（死亡でその場に落とす）
  lootCards: {}, // 今回の探索で得た未確定カード（現状は入手経路なし。将来の受け皿）
  memories: [], // 所持メモリ一覧 [{id, memory_id, equipped, is_loot}]（drill_player_memoriesから読み込む。loot分も含む）
  lootMemories: [], // 今回の探索で得た未確定メモリ（地上帰還で確定、死亡で消失）
};

let _drillChannel = null; // Realtimeチャンネル参照（Broadcastに使用）
let _moveSaveTimer = null; // 移動後のDB保存デバウンス用
let _hpDirty = false;      // 呪いダメージでHP変化した際のフラグ
let _renderRafId = null;   // RAF描画バッチ用
let _moveActive = false;   // 移動処理の多重実行防止
let _lastMoveTime = 0;     // 最後に移動した時刻（Realtimeエコー無視判定用）

// 戦闘状態
const C = {
  active: false, monster: null, monsterHp: 0,
  hand: [], deck: [], discard: [], logs: [], nextAction: null,
  ap: 0,
  enemies: [],    // 将来の複数敵対応（現在は monster のみ）
  targetIdx: 0,   // 選択中の敵インデックス
  // マルチプレイヤー
  sessionId: null, cx: null, cy: null,
  participants: [], currentRound: 1, myActedRound: 0,
};
let _combatChannel = null; // 戦闘Realtimeチャンネル

// 多重接続防止：ページロード時に一意のセッションIDを生成
const _mySessionId = crypto.randomUUID();

let _draggedCardIdx = null;
let _touchCardIdx   = null;
let _touchGhost     = null;
let _touchStartPos  = { x: 0, y: 0 };
let _touchLpTimer   = null;
let _cbMouseLpTimer = null;
let _cbMouseDown    = false;
let _pendingMaterial = null; // { mat, x, y } — リュック満杯時に保留中の素材

// ============================================================
// 乱数（mulberry32）
// ============================================================

function mkRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cellRng(seed, x, y) {
  const s = (seed ^ (x * 73856093) ^ (y * 19349663)) >>> 0;
  return mkRng(s);
}

function pickW(rng, table) {
  const r = rng();
  for (const [mat, cum] of table) if (r < cum) return mat;
  return table[table.length - 1][0];
}

// ============================================================
// マップ生成
// ============================================================

function cellMat(x, y) {
  if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H) return null;
  if (G.treasureMap.has(`${x},${y}`)) return 'treasure';
  if (y === 0) return null; // 地上行はマスなし
  const slot = Math.min(LAYER_W.length - 1, Math.floor(y / 10));
  return pickW(cellRng(G.seed, x, y), LAYER_W[slot]);
}

function genTreasures(seed) {
  const map = new Map();
  TREASURE_SLOTS.forEach((slot, s) => {
    const yStart = s * 10 + 1;
    const yEnd   = s * 10 + 9;
    for (const [typeId, count] of Object.entries(slot)) {
      if (!count || count <= 0) continue;
      const rng = mkRng((seed ^ ((s * 7919 + typeId.length * 997) & 0xFFFFFFFF)) >>> 0);
      for (let i = 0; i < count; i++) {
        let att = 0;
        while (att++ < 5000) {
          const x = Math.floor(rng() * MAP_W);
          const y = yStart + Math.floor(rng() * (yEnd - yStart + 1));
          const k = `${x},${y}`;
          if (!map.has(k)) { map.set(k, typeId); break; }
        }
      }
    }
  });
  G.treasureMap = map;
}

// ============================================================
// 視界判定（霧）
// ============================================================

function isVisible(wx, wy) {
  if (wy === 0) return true;
  if (G.dugCells.has(`${wx},${wy}`)) return true;
  // 掘削済みまたは地上に隣接しているマスのみ表示
  const adj = [[0,-1],[0,1],[-1,0],[1,0]];
  for (const [dx, dy] of adj) {
    const nx = wx + dx, ny = wy + dy;
    if (ny === 0) return true;
    if (G.dugCells.has(`${nx},${ny}`)) return true;
  }
  return false;
}

// ============================================================
// 日付・シード
// ============================================================

function gameDate() {
  const now = new Date();
  const jst = new Date(now.getTime() + 9 * 3600000);
  if (jst.getUTCHours() < 5) jst.setUTCDate(jst.getUTCDate() - 1);
  return jst.toISOString().slice(0, 10);
}

async function loadStartX() {
  try {
    const { data } = await supabaseClient
      .from('drill_page_settings')
      .select('setting_value')
      .eq('setting_key', 'start_x')
      .maybeSingle();
    if (data?.setting_value != null) {
      const v = parseInt(data.setting_value, 10);
      if (!isNaN(v) && v >= 0 && v < MAP_W) START_X = v;
    }
  } catch {}
}

async function loadGameConfig() {
  try {
    const { data } = await supabaseClient
      .from('drill_page_settings')
      .select('setting_value')
      .eq('setting_key', 'game_config')
      .maybeSingle();
    if (!data?.setting_value) return;
    const cfg = JSON.parse(data.setting_value);

    if (cfg.mats) {
      for (const [id, v] of Object.entries(cfg.mats)) {
        if (MATS[id] && v.hp != null) MATS[id].hp = v.hp;
      }
    }
    if (cfg.drills) {
      for (const [id, v] of Object.entries(cfg.drills)) {
        if (DRILLS[id]) {
          if (v.power != null)  DRILLS[id].power  = v.power;
          if ('dur'    in v)    DRILLS[id].dur     = v.dur;
          if ('cost'   in v)    DRILLS[id].cost    = v.cost;
          if ('recipe' in v)    DRILLS[id].recipe  = v.recipe;
        }
      }
    }
    // layerWeights は %形式で保存 → 累積確率に変換
    // 旧3層形式（length<=3）との互換性あり
    if (cfg.layerWeights) {
      const lw = cfg.layerWeights;
      const applySlot = (layer, slot) => {
        if (slot >= LAYER_W.length) return;
        let cum = 0;
        LAYER_W[slot] = layer.map(([mat, pct]) => {
          cum += (pct || 0) / 100;
          return [mat, Math.round(cum * 100000) / 100000];
        });
      };
      if (lw.length <= 3) {
        lw.forEach((layer, li) => {
          for (let s = li * 10; s < (li + 1) * 10; s++) applySlot(layer, s);
        });
      } else {
        lw.forEach((layer, i) => applySlot(layer, i));
      }
    }
    if (cfg.shopEntries && Array.isArray(cfg.shopEntries)) {
      // 新形式：管理画面で追加・削除・価格設定した完全なショップ一覧
      SHOP_ENTRIES = cfg.shopEntries
        .filter(e => e && e.refId && e.type === 'drill')
        .map(e => ({ type: e.type, refId: e.refId, cost: Number(e.cost) || 1 }));
    } else if (cfg.shop) {
      // 旧形式との後方互換：ドリルの価格のみ上書き可能
      cfg.shop.forEach(s => {
        const entry = SHOP_ENTRIES.find(x => x.type === 'drill' && x.refId === s.id);
        if (entry && s.cost != null) entry.cost = s.cost;
      });
    }
    if (cfg.sellPrices) Object.assign(SELL_PRICES, cfg.sellPrices);
    if (cfg.permits) {
      for (const [id, v] of Object.entries(cfg.permits)) {
        if (PERMITS[id] && v.name) PERMITS[id].name = v.name;
      }
    }
    if (cfg.events && Array.isArray(cfg.events)) {
      cfg.events.forEach((layer, i) => { if (Array.isArray(layer)) EVENTS[i] = layer; });
    }
    if (cfg.encounter && Array.isArray(cfg.encounter)) {
      const enc = cfg.encounter;
      if (enc.length <= 3) {
        enc.forEach((e, li) => {
          for (let s = li * 10; s < (li + 1) * 10 && s < ENCOUNTER.length; s++)
            if (e?.chance != null) ENCOUNTER[s] = { ...e };
        });
      } else {
        enc.forEach((e, i) => { if (i < ENCOUNTER.length && e?.chance != null) ENCOUNTER[i] = e; });
      }
    }
    if (cfg.encounterMonsters && Array.isArray(cfg.encounterMonsters)) {
      cfg.encounterMonsters.forEach((entries, i) => {
        if (i < ENCOUNTER_MONSTERS.length && Array.isArray(entries)) ENCOUNTER_MONSTERS[i] = entries;
      });
    }
    if (cfg.curse && Array.isArray(cfg.curse)) {
      cfg.curse.forEach((c, i) => { if (c) CURSE[i] = c; });
    }
    if (cfg.baseHp != null) BASE_HP = cfg.baseHp;
    if (cfg.monsters) {
      for (const [id, v] of Object.entries(cfg.monsters)) {
        MONSTERS[id] = {
          id,
          name: v.name ?? MONSTERS[id]?.name ?? id,
          icon: v.icon ?? MONSTERS[id]?.icon ?? '👾',
          imageUrl: v.imageUrl ?? null,
          maxHp: v.maxHp ?? MONSTERS[id]?.maxHp ?? 100,
          defense: v.defense ?? MONSTERS[id]?.defense ?? 0,
          actions: (v.actions ?? MONSTERS[id]?.actions ?? []).map(a => ({
            name: a.name ?? '', damage: a.damage ?? 0, weight: a.weight ?? 1,
          })),
          memoryDropRate: v.memoryDropRate ?? MONSTERS[id]?.memoryDropRate ?? 0,
          normalDrops: (v.normalDrops ?? MONSTERS[id]?.normalDrops ?? []).map(d => ({
            itemId: d.itemId, qty: d.qty ?? 1, weight: d.weight ?? 1,
          })),
          fixedDrops: (v.fixedDrops ?? MONSTERS[id]?.fixedDrops ?? []).map(d => ({
            itemId: d.itemId, qty: d.qty ?? 1,
          })),
        };
      }
    }
    if (cfg.cards) {
      // drill_cards（loadCardDefsで読み込み済み）が正データ。cfg.cardsはimageUrl/descの上書き専用で、
      // drill_cards未登録のカード（保存前の新規追加カード等）にのみ他フィールドのフォールバックとして使う
      for (const [id, v] of Object.entries(cfg.cards)) {
        const ex = CARDS[id] ?? {};
        CARDS[id] = {
          ...ex, // weapon_type/material/no等、drill_cards由来でここに列挙されないフィールドを保持
          id,
          name:            ex.name       ?? v.name       ?? id,
          desc:            v.desc       ?? ex.desc       ?? '',
          icon:            ex.icon       ?? v.icon       ?? '⚔️',
          imageUrl:        v.imageUrl   ?? null,
          damage:          ex.damage     ?? v.damage     ?? 0,
          rarity:          ex.rarity          ?? v.rarity          ?? null,
          ap_cost:         ex.ap_cost         ?? v.ap_cost         ?? null,
          base_attack:     ex.base_attack     ?? v.base_attack     ?? null,
          mult_min:        ex.mult_min        ?? v.mult_min        ?? null,
          mult_max:        ex.mult_max        ?? v.mult_max        ?? null,
          crit_rate_bonus: ex.crit_rate_bonus ?? v.crit_rate_bonus ?? null,
          crit_dmg_bonus:  ex.crit_dmg_bonus  ?? v.crit_dmg_bonus  ?? null,
          hit_count:       ex.hit_count       ?? v.hit_count       ?? null,
          target:          ex.target          ?? v.target          ?? 'SINGLE',
          heal:            ex.heal            ?? v.heal            ?? null,
          special_id:      ex.special_id      ?? v.special_id      ?? null,
        };
      }
    }
    if (cfg.alchemy) {
      if (cfg.alchemy.weaponWeights) ALCHEMY_WEAPON_WEIGHTS = cfg.alchemy.weaponWeights;
      if (cfg.alchemy.rarityWeights) Object.assign(ALCHEMY_RARITY_WEIGHTS, cfg.alchemy.rarityWeights);
    }
    if (cfg.combatStats) {
      Object.assign(COMBAT_STATS, cfg.combatStats);
    }
    if (cfg.memoryRankWeights) Object.assign(MEMORY_RANK_WEIGHTS, cfg.memoryRankWeights);
    if (cfg.memories) {
      for (const [id, v] of Object.entries(cfg.memories)) {
        // 旧形式（単一ステータスのみ強化: stat/amount）との互換のためフォールバックする
        const bonuses = v.bonuses ?? MEMORIES[id]?.bonuses ?? {};
        if (!v.bonuses && v.stat && v.amount != null) bonuses[v.stat] = v.amount;
        MEMORIES[id] = {
          name:     v.name     ?? MEMORIES[id]?.name     ?? id,
          desc:     v.desc     ?? MEMORIES[id]?.desc     ?? '',
          icon:     v.icon     ?? MEMORIES[id]?.icon     ?? '🧠',
          imageUrl:   v.imageUrl   ?? null,
          group:      v.group      ?? MEMORIES[id]?.group      ?? null,
          rarity:     v.rarity     ?? MEMORIES[id]?.rarity     ?? null,
          special_id: v.special_id ?? MEMORIES[id]?.special_id ?? null,
          bonuses,
        };
      }
    }
    if (cfg.items) {
      for (const [id, v] of Object.entries(cfg.items)) {
        ITEMS[id] = {
          name:       v.name       ?? ITEMS[id]?.name       ?? id,
          weight:     v.weight     ?? ITEMS[id]?.weight     ?? 1,
          cost:       v.cost       ?? ITEMS[id]?.cost       ?? null,
          effectText: v.effectText ?? ITEMS[id]?.effectText ?? '',
          imageUrl:   v.imageUrl   ?? null,
          healHp:     v.healHp     ?? ITEMS[id]?.healHp     ?? null,
        };
      }
    }
    if (cfg.treasureTypes) {
      TREASURE_TYPES = {};
      for (const [id, v] of Object.entries(cfg.treasureTypes)) {
        TREASURE_TYPES[id] = {
          name: v.name ?? '宝箱',
          imageUrl: v.imageUrl ?? null,
          loot: Array.isArray(v.loot) ? v.loot : [],
        };
      }
    }
    if (cfg.treasureSlots && Array.isArray(cfg.treasureSlots) && cfg.treasureSlots.length > 0) {
      if (cfg.treasureSlots.length >= 30) {
        TREASURE_SLOTS = cfg.treasureSlots;
      } else {
        TREASURE_SLOTS = Array.from({length: 30}, (_, i) =>
          cfg.treasureSlots[Math.min(cfg.treasureSlots.length - 1, Math.floor(i / 10))] ?? {}
        );
      }
    }
  } catch {}
}

async function loadCardDefs() {
  try {
    const { data } = await supabaseClient.from('drill_cards').select('*').order('no');
    if (!data) return;
    data.forEach(r => {
      const id = r.id === 'fist' ? 'fist_d' : r.id;
      const rarity = (r.rarity && ['D','C','B','A','S'].includes(r.rarity)) ? r.rarity : null;
      CARDS[id] = {
        id,
        no: r.no,
        material: r.material,
        rarity,
        weapon_type: r.weapon_type,
        name: r.name || CARDS[id]?.name || id,
        desc: CARDS[id]?.desc || '',
        icon: r.icon || CARDS[id]?.icon || '⚔️',
        imageUrl: CARDS[id]?.imageUrl || null,
        ap_cost: r.ap_cost ?? CARDS[id]?.ap_cost ?? null,
        base_attack: r.base_attack ?? CARDS[id]?.base_attack ?? null,
        mult_min: r.mult_min != null ? Number(r.mult_min) : (CARDS[id]?.mult_min ?? null),
        mult_max: r.mult_max != null ? Number(r.mult_max) : (CARDS[id]?.mult_max ?? null),
        crit_rate_bonus: r.crit_rate_bonus != null ? Number(r.crit_rate_bonus) : (CARDS[id]?.crit_rate_bonus ?? null),
        crit_dmg_bonus: r.crit_dmg_bonus != null ? Number(r.crit_dmg_bonus) : (CARDS[id]?.crit_dmg_bonus ?? null),
        hit_count: r.hit_count ?? CARDS[id]?.hit_count ?? null,
        target: r.target ?? CARDS[id]?.target ?? 'SINGLE',
        heal: r.heal_power ?? CARDS[id]?.heal ?? null,
        special_id: r.special_id ?? CARDS[id]?.special_id ?? null,
      };
    });
  } catch {}
}

async function ensureSeed() {
  G.mapDate = gameDate();
  const { data } = await supabaseClient
    .from('drill_maps').select('seed').eq('map_date', G.mapDate).maybeSingle();
  if (data) { G.seed = data.seed; return; }

  const seed = Math.floor(Math.random() * 2147483647);
  const { error } = await supabaseClient
    .from('drill_maps').insert({ map_date: G.mapDate, seed });
  if (error) {
    const { data: d2 } = await supabaseClient
      .from('drill_maps').select('seed').eq('map_date', G.mapDate).single();
    G.seed = d2.seed;
  } else {
    G.seed = seed;
  }
}

// ============================================================
// DB 読み込み
// ============================================================

async function loadAll() {
  const uid = G.userId;
  const date = G.mapDate;

  const [dugRes, lockRes, posRes, bpRes, invRes, drillRes, permRes, profRes, othRes, dropRes, deckRes, cardsRes, memRes] =
    await Promise.all([
      supabaseClient.from('drill_dug_cells').select('x,y').eq('map_date', date),
      supabaseClient.from('drill_dig_locks').select('x,y,locked_by,expires_at')
        .eq('map_date', date).gt('expires_at', new Date().toISOString()),
      supabaseClient.from('drill_player_positions').select('x,y,map_date').eq('user_id', uid).maybeSingle(),
      supabaseClient.from('drill_backpack').select('item_id,quantity').eq('user_id', uid),
      supabaseClient.from('drill_inventory').select('item_id,quantity').eq('user_id', uid),
      supabaseClient.from('drill_player_drills').select('*').eq('user_id', uid),
      supabaseClient.from('drill_player_permits').select('permit_id').eq('user_id', uid),
      supabaseClient.from('profiles').select('drill_gold,drill_hp,drill_ap,drill_loot_gold').eq('discord_user_id', G.discordId).maybeSingle(),
      supabaseClient.from('drill_player_positions').select('user_id,x,y,avatar_url').eq('map_date', date).neq('user_id', uid),
      supabaseClient.from('drill_dropped_items').select('id,pos_x,pos_y,items,dropper_name,cause_of_death,dropped_at,locked_by,locked_until').eq('map_date', date),
      supabaseClient.from('drill_player_deck').select('slots').eq('user_id', uid).maybeSingle(),
      supabaseClient.from('drill_player_cards').select('card_id,quantity').eq('user_id', uid),
      supabaseClient.from('drill_player_memories').select('id,memory_id,equipped,is_loot').eq('user_id', uid),
    ]);

  G.dugCells = new Set((dugRes.data || []).map(r => `${r.x},${r.y}`));

  G.digLocks = new Map();
  (lockRes.data || []).forEach(r => G.digLocks.set(`${r.x},${r.y}`, { by: r.locked_by, exp: r.expires_at }));

  // 位置
  if (posRes.data && posRes.data.map_date === date) {
    G.px = posRes.data.x;
    G.py = posRes.data.y;
  } else {
    G.px = START_X; G.py = START_Y;
    await savePos();
  }
  G.surfaceMode = (G.py === START_Y);

  // リュック
  G.backpack = {};
  (bpRes.data || []).forEach(r => { if (r.quantity > 0) G.backpack[r.item_id] = r.quantity; });

  // 倉庫
  G.inventory = {};
  (invRes.data || []).forEach(r => { if (r.quantity > 0) G.inventory[r.item_id] = r.quantity; });

  // ドリル
  const drills = drillRes.data || [];
  let equipped = drills.find(d => d.equipped);
  if (!equipped && drills.length > 0) equipped = drills[0];
  if (!equipped) {
    // 初心者ドリルを付与
    const { data: nd } = await supabaseClient.from('drill_player_drills')
      .insert({ user_id: uid, drill_id: 'beginner', durability: null, equipped: true })
      .select().single();
    equipped = nd;
    if (nd) drills.push(nd);
  }
  if (equipped) {
    G.equippedDrillRowId = equipped.id;
    G.equippedDrillId = equipped.drill_id;
    G.drillDur = equipped.durability;
  }
  G.drills = drills;
  G.lootDrills = drills.filter(d => d.is_loot);

  // 許可証
  G.permits = new Set((permRes.data || []).map(r => r.permit_id));

  // デッキスロット
  if (deckRes.data) {
    G.playerDeckSlots = (deckRes.data.slots ?? G.playerDeckSlots)
      .map(s => (s === 'attack' || s === 'fist') ? 'fist_d' : s);
  } else {
    // 初回：デフォルトデッキをDBに保存
    await supabaseClient.from('drill_player_deck').upsert({ user_id: uid, slots: G.playerDeckSlots });
  }
  // 所持カード（drill_player_cards から読み込み）
  G.ownedCards = {};
  (cardsRes.data || []).forEach(r => { if (r.quantity > 0) G.ownedCards[r.card_id] = r.quantity; });

  // 所持メモリ（loot分も含む。未確定分はG.lootMemoriesで別途追跡）
  G.memories = memRes.data || [];
  G.lootMemories = G.memories.filter(m => m.is_loot);

  // ゴールド・HP・AP
  G.drillGold   = profRes.data?.drill_gold || 0;
  G.lootGold    = profRes.data?.drill_loot_gold || 0;
  G.hp          = profRes.data?.drill_hp   ?? G.maxHp;
  if (profRes.data?.drill_ap != null) G.persistedAp = profRes.data.drill_ap;

  // 他プレイヤー
  G.otherPlayers = new Map();
  (othRes.data || []).forEach(r => G.otherPlayers.set(r.user_id, { x: r.x, y: r.y, avatarUrl: r.avatar_url || null }));

  // 落下アイテム（今日のマップのみ）
  G.droppedItems = new Map();
  (dropRes.data || []).forEach(r => {
    const key = `${r.pos_x},${r.pos_y}`;
    if (!G.droppedItems.has(key)) G.droppedItems.set(key, []);
    G.droppedItems.get(key).push({
      id: r.id, items: r.items || [],
      dropper_name: r.dropper_name || '???',
      cause_of_death: r.cause_of_death || null,
      dropped_at: r.dropped_at,
      locked_by: r.locked_by || null,
      locked_until: r.locked_until || null,
    });
  });

  // アクティブ戦闘セッションを読み込む
  await loadActiveCombatSessions();
}

// ============================================================
// DB 書き込み
// ============================================================

async function savePos() {
  await supabaseClient.from('drill_player_positions').upsert({
    user_id: G.userId, map_date: G.mapDate, x: G.px, y: G.py,
    avatar_url: G.avatarUrl,
    updated_at: new Date().toISOString(),
  });
  // Broadcastで全端末に即時配信
  _drillChannel?.send({
    type: 'broadcast', event: 'pos',
    payload: { uid: G.userId, x: G.px, y: G.py, date: G.mapDate, av: G.avatarUrl },
  }).catch(() => {});
}

async function saveHp() {
  await supabaseClient.from('profiles').update({ drill_hp: G.hp }).eq('discord_user_id', G.discordId);
}

// 探索中に得たゴールドは「戦利品」として未確定で加算する（地上帰還で確定、死亡で消失）
async function addLootGold(amount) {
  G.lootGold += amount;
  await supabaseClient.from('profiles').update({ drill_loot_gold: G.lootGold }).eq('discord_user_id', G.discordId);
}

function bpWeight() {
  let w = 0;
  for (const [id, qty] of Object.entries(G.backpack)) w += itemWeight(id) * (qty || 0);
  return w;
}

async function saveBpItem(itemId, qty) {
  if (qty <= 0) {
    await supabaseClient.from('drill_backpack')
      .delete().eq('user_id', G.userId).eq('item_id', itemId);
  } else {
    await supabaseClient.from('drill_backpack')
      .upsert({ user_id: G.userId, item_id: itemId, quantity: qty });
  }
}

async function upsertInv(itemId, delta) {
  const cur = G.inventory[itemId] || 0;
  const next = Math.max(0, cur + delta);
  G.inventory[itemId] = next;
  if (next === 0) {
    await supabaseClient.from('drill_inventory')
      .delete().eq('user_id', G.userId).eq('item_id', itemId);
  } else {
    await supabaseClient.from('drill_inventory')
      .upsert({ user_id: G.userId, item_id: itemId, quantity: next });
  }
}

async function acquireLock(x, y) {
  const exp = new Date(Date.now() + LOCK_TTL_MS).toISOString();
  await supabaseClient.from('drill_dig_locks').upsert({
    map_date: G.mapDate, x, y, locked_by: G.userId, expires_at: exp,
  });
  G.digLocks.set(`${x},${y}`, { by: G.userId, exp });
}

async function releaseLock(x, y) {
  await supabaseClient.from('drill_dig_locks')
    .delete().eq('map_date', G.mapDate).eq('x', x).eq('y', y).eq('locked_by', G.userId);
  G.digLocks.delete(`${x},${y}`);
}

// ============================================================
// 移動
// ============================================================

async function move(dx, dy) {
  if (_moveActive || G.mineTarget) return;
  _moveActive = true;
  const nx = G.px + dx, ny = G.py + dy;
  if (nx < 0 || nx >= MAP_W || ny < 0 || ny >= MAP_H) { _moveActive = false; return; }

  const isDug = G.dugCells.has(`${nx},${ny}`) || ny === 0;

  // モンスターセルへの移動 → 参加プロンプト
  const combatHere = G.activeCombats?.get(`${nx},${ny}`);
  if (combatHere && combatHere.id !== C.sessionId) {
    await showJoinCombatPrompt(combatHere, nx, ny);
    _moveActive = false;
    return;
  }

  if (!isDug) {
    if (Math.abs(dx) + Math.abs(dy) === 1) {
      if (cellMat(nx, ny) === 'treasure') {
        await collectTreasure(nx, ny);
      } else {
        startMine(nx, ny);
      }
    }
    _moveActive = false;
    return;
  }

  // ── 即座に位置更新・描画（DB保存を待たない）──
  _lastMoveTime = Date.now();
  G.px = nx; G.py = ny;
  if (ny === START_Y) {
    G.surfaceMode = true;
    if (G.hp < G.maxHp) { G.hp = G.maxHp; _hpDirty = true; }
    // 地上到達：AP全回復
    if (!C.active) { C.ap = COMBAT_STATS.maxAp; savePersistedAp(COMBAT_STATS.maxAp).catch(() => {}); }
    // 地上到達：素材を自動倉庫預け
    const matsToStore = Object.entries(G.backpack).filter(([id, v]) => v > 0 && isMaterial(id));
    for (const [item, qty] of matsToStore) {
      await upsertInv(item, qty);
      G.backpack[item] = 0;
      await saveBpItem(item, 0);
    }
    // 地上到達：戦利品（ゴールド・ドリル・メモリ）を確定
    const { confirmedGold, confirmedDrills, confirmedMemories } = await confirmLoot();
    const lootMsgs = [];
    if (matsToStore.length > 0) lootMsgs.push(`素材${matsToStore.length}種`);
    if (confirmedGold > 0) lootMsgs.push(`💰${confirmedGold}G`);
    if (confirmedDrills > 0) lootMsgs.push(`ドリル${confirmedDrills}台`);
    if (confirmedMemories > 0) lootMsgs.push(`メモリ${confirmedMemories}個`);
    if (lootMsgs.length > 0) log(`↩️ 地上到達！${lootMsgs.join('・')}を確定`);
  }

  // 呪い：ローカルにHP即適用（死亡のみ await）
  // 許可証なしで該当層にいる場合はダメージ10倍
  if (dy < 0 && ny > START_Y) {
    const li = Math.min(CURSE.length - 1, Math.floor(ny / 100));
    const c  = CURSE[li];
    const noPermit = (ny >= 100 && ny < 200 && !G.permits.has('permit_100'))
                  || (ny >= 200 && !G.permits.has('permit_200'));
    const base = Math.floor(Math.random() * (c.max - c.min + 1)) + c.min;
    const dmg  = noPermit ? base * 10 : base;
    showCurseOverlay(noPermit ? 'strong' : 'weak');
    G.hp = Math.max(0, G.hp - dmg);
    _hpDirty = true;
    if (G.hp <= 0) {
      clearTimeout(_moveSaveTimer);
      _hpDirty = false;
      _moveActive = false;
      await handleDeath('呪い');
      return;
    }
  }

  scheduleRender();

  // 落下アイテム確認（移動をブロックしない、モーダル表示中はスキップ）
  if (!G.surfaceMode && !_lockedDropId) collectDroppedItems(nx, ny).catch(() => {});

  // エンカウントチェック（地下の掘り済みマスのみ・戦闘中は除外）
  if (!C.active && !G.surfaceMode && ny > START_Y) {
    const li  = Math.min(ENCOUNTER.length - 1, Math.floor(ny / 10));
    const enc = ENCOUNTER[li];
    if (enc && Math.random() * 100 < enc.chance) {
      log('⚔️ 敵と遭遇！');
      const monsterId = pickCombatMonster(li);
      if (monsterId) await startCombat(monsterId, nx, ny);
    }
  }

  _moveActive = false;

  // ── DB保存はデバウンス：連打中は最後の位置だけ書き込む ──
  clearTimeout(_moveSaveTimer);
  _moveSaveTimer = setTimeout(async () => {
    if (_hpDirty) { _hpDirty = false; saveHp().catch(() => {}); }
    await savePos();
  }, 200);
}

// ============================================================
// 採掘
// ============================================================

function startMine(x, y) {
  const key = `${x},${y}`;
  if (G.dugCells.has(key)) return;
  if (G.digLocks.has(key) && G.digLocks.get(key).by !== G.userId) {
    log('⚠️ 他のプレイヤーが掘削中です'); return;
  }

  stopMine(false);

  const mat = cellMat(x, y);
  if (!mat) return;

  G.mineTarget = { x, y };
  G.mineHP[key] = MATS[mat].hp;
  acquireLock(x, y);
  G.mineTimer = setInterval(mineTick, MINE_TICK_MS);
  log(`⛏️ ${MATS[mat].name}を掘削中...`);
  render();
}

async function mineTick() {
  if (!G.mineTarget) return;
  const { x, y } = G.mineTarget;
  const key = `${x},${y}`;
  const mat = cellMat(x, y);
  if (!mat) { stopMine(); return; }

  const drill = DRILLS[G.equippedDrillId] || DRILLS.beginner;
  const prevHP = G.mineHP[key] ?? MATS[mat].hp;
  const dmg = Math.min(drill.power + COMBAT_STATS.digPower, prevHP);  // 実際に与えたダメージ
  G.mineHP[key] = prevHP - dmg;

  // ロック延長
  acquireLock(x, y);

  // ドリル耐久消費（実ダメージ分のみ）
  if (G.drillDur !== null) {
    G.drillDur -= dmg;
    if (G.drillDur <= 0) {
      await breakDrill();
      stopMine();
      return;
    }
    await supabaseClient.from('drill_player_drills')
      .update({ durability: Math.max(0, G.drillDur) }).eq('id', G.equippedDrillRowId);
  }

  if (G.mineHP[key] <= 0) {
    G.mineHP[key] = 0;  // 100%表示してから破壊
    renderMap();
    await finishMine(x, y, mat);
  } else {
    renderMap();
  }
}

async function finishMine(x, y, mat) {
  if (!G.mineTarget) return;
  clearInterval(G.mineTimer);
  G.mineTimer = null;
  const key = `${x},${y}`;
  delete G.mineHP[key];
  G.mineTarget = null;

  const { error: dugErr } = await supabaseClient.from('drill_dug_cells')
    .insert({ map_date: G.mapDate, x, y, dug_by: G.userId });
  G.dugCells.add(key);
  await releaseLock(x, y);

  if (dugErr) {
    // 別端末が先に採掘済み → アイテム付与しない
    log('⚠️ 別端末と採掘が競合しました（アイテムなし）');
    render();
    return;
  }

  if (mat === 'treasure') {
    await openTreasure(x, y);
  } else {
    const qty = matDropQty(mat);
    if (bpWeight() + itemWeight(mat) * qty > G.maxBpWeight) {
      _pendingMaterial = { mat, x, y };
      showBagFullModal();
      render();
      return;
    }
    G.backpack[mat] = (G.backpack[mat] || 0) + qty;
    await saveBpItem(mat, G.backpack[mat]);
    log(`✅ ${MATS[mat].name}を採掘${qty > 1 ? ` ×${qty}` : ''}`);
  }
  render();

  // ブロック破壊イベント（宝箱は除外）
  if (mat !== 'treasure') await triggerBlockEvent(x, y);
}

function stopMine(release = true) {
  if (G.mineTimer) { clearInterval(G.mineTimer); G.mineTimer = null; }
  if (G.mineTarget && release) releaseLock(G.mineTarget.x, G.mineTarget.y);
  if (G.mineTarget) { delete G.mineHP[`${G.mineTarget.x},${G.mineTarget.y}`]; }
  G.mineTarget = null;
}

async function breakDrill() {
  await supabaseClient.from('drill_player_drills').delete().eq('id', G.equippedDrillRowId);
  G.drills = G.drills.filter(d => d.id !== G.equippedDrillRowId);
  G.equippedDrillRowId = null;
  G.equippedDrillId = 'beginner';
  G.drillDur = null;
  log('⚠️ ドリルが壊れました！初心者ドリルに切り替え');
}

// ============================================================
// イベントシステム
// ============================================================

function pickEvent(layerIdx) {
  const evs = EVENTS[Math.min(layerIdx, EVENTS.length - 1)];
  const total = evs.reduce((s, e) => s + e.weight, 0);
  let r = Math.random() * total;
  for (const ev of evs) { r -= ev.weight; if (r <= 0) return ev; }
  return evs[evs.length - 1];
}

async function triggerBlockEvent(x, y) {
  const li  = Math.min(EVENTS.length - 1, Math.floor(y / 100));
  const ev  = pickEvent(li);
  if (ev.type === 'nothing') return;

  if (ev.type === 'gold') {
    const amount = Math.floor(Math.random() * (ev.max - ev.min + 1)) + ev.min;
    await addLootGold(amount);
    log(`✨ イベント: お金発見！ +${amount}G（戦利品・帰還で確定）`);
    renderSide(); renderMap();
    showEventModal('💰', `<span style="color:#f0c060;font-size:1.5rem;font-weight:700;">+${amount}G</span><br><span style="opacity:.75;">お金を発見！</span>`);

  } else if (ev.type === 'damage') {
    const dmg = Math.floor(Math.random() * (ev.max - ev.min + 1)) + ev.min;
    G.hp = Math.max(0, G.hp - dmg);
    await saveHp();
    log(`💥 イベント: ダメージ！ -${dmg}HP（残り ${G.hp}）`);
    renderSide();
    if (G.hp <= 0) {
      await handleDeath('ダメージイベント');
    } else {
      showEventModal('💥', `<span style="color:#ff5555;font-size:1.4rem;font-weight:700;">-${dmg}HP</span><br><span style="opacity:.75;">ダメージを受けた！</span><br><span style="font-size:.8rem;opacity:.55;">残りHP: ${G.hp} / ${G.maxHp}</span>`);
    }

  } else if (ev.type === 'pitfall') {
    log('🕳️ イベント: 落とし穴！');
    showEventModal('🕳️', '<span style="font-size:1rem;font-weight:700;">落とし穴！</span><br><span style="opacity:.7;font-size:.9rem;">30m落下します...</span>', () => teleportPitfall());

  }
}

async function teleportPitfall() {
  const FALL = 30;
  const newY = Math.min(MAP_H - 1, G.py + FALL);
  const newX = Math.floor(Math.random() * MAP_W);
  const key  = `${newX},${newY}`;

  // 転移先にブロックがあれば無音で消去（ドロップなし、イベントなし）
  if (!G.dugCells.has(key) && cellMat(newX, newY)) {
    const { error } = await supabaseClient.from('drill_dug_cells')
      .insert({ map_date: G.mapDate, x: newX, y: newY, dug_by: G.userId });
    if (!error) G.dugCells.add(key);
  }

  G.px = newX; G.py = newY;
  await savePos();
  log(`🕳️ ${FALL}m落下！ → (${newX}, ${newY}m)`);
  render();
}

async function handleDeath(cause = '不明') {
  stopMine();
  closeModal();
  G.hp = 0;
  renderSide();

  // 素材のみその場に落とす（アイテムはbackpackに残す）
  const bpMats = Object.entries(G.backpack).filter(([id, v]) => v > 0 && isMaterial(id));
  const matItems = bpMats.map(([item_id, quantity]) => ({ item_id, quantity }));

  // 戦利品（今回の探索で拾った未確定のドリル）は装備中でもその場に落とす
  const lootDrillItems = G.lootDrills.map(d => ({ item_id: d.drill_id, quantity: 1, durability: d.durability }));
  const items = [...matItems, ...lootDrillItems];

  if (items.length > 0) {
    const { data: drop } = await supabaseClient.from('drill_dropped_items').insert({
      map_date: G.mapDate, pos_x: G.px, pos_y: G.py,
      dropper_user_id: G.userId,
      dropper_name: G.displayName || '名無し',
      cause_of_death: cause,
      items,
    }).select().single();
    if (drop) {
      const dkey = `${G.px},${G.py}`;
      if (!G.droppedItems.has(dkey)) G.droppedItems.set(dkey, []);
      G.droppedItems.get(dkey).push({
        id: drop.id, items,
        dropper_name: G.displayName || '名無し',
        cause_of_death: cause,
        dropped_at: drop.dropped_at,
      });
    }
    for (const [id] of bpMats) {
      G.backpack[id] = 0;
      await saveBpItem(id, 0);
    }
  }

  // 戦利品ドリルをプレイヤーから削除（装備中でも失う。他に持っていれば再装備、無ければ初心者ドリルを付与）
  let requippedMsg = '';
  if (G.lootDrills.length > 0) {
    const lootIds = new Set(G.lootDrills.map(d => d.id));
    const lostEquipped = lootIds.has(G.equippedDrillRowId);
    await supabaseClient.from('drill_player_drills').delete().in('id', Array.from(lootIds));
    G.drills = G.drills.filter(d => !lootIds.has(d.id));
    G.lootDrills = [];

    if (lostEquipped) {
      let next = G.drills[0];
      if (!next) {
        const { data: nd } = await supabaseClient.from('drill_player_drills')
          .insert({ user_id: G.userId, drill_id: 'beginner', durability: null, equipped: true }).select().single();
        next = nd;
        if (next) G.drills.push(next);
      }
      if (next) {
        await supabaseClient.from('drill_player_drills').update({ equipped: true }).eq('id', next.id);
        G.equippedDrillRowId = next.id;
        G.equippedDrillId = next.drill_id;
        G.drillDur = next.durability;
        requippedMsg = `${DRILLS[next.drill_id]?.name || next.drill_id}を再装備`;
      }
    }
  }

  // 戦利品ゴールドは死亡ですべて失う
  const lostGold = G.lootGold;
  if (G.lootGold > 0) {
    G.lootGold = 0;
    await supabaseClient.from('profiles').update({ drill_loot_gold: 0 }).eq('discord_user_id', G.discordId);
  }

  // 戦利品メモリも死亡ですべて失う
  const lostMemories = G.lootMemories.length;
  if (G.lootMemories.length > 0) {
    const lootIds = new Set(G.lootMemories.map(m => m.id));
    await supabaseClient.from('drill_player_memories').delete().in('id', Array.from(lootIds));
    G.memories = G.memories.filter(m => !lootIds.has(m.id));
    G.lootMemories = [];
  }

  const lostParts = [];
  if (bpMats.length > 0) lostParts.push(`素材${bpMats.length}種`);
  if (lootDrillItems.length > 0) lostParts.push(`ドリル${lootDrillItems.length}台`);
  if (lostGold > 0) lostParts.push(`💰${lostGold}G`);
  if (lostMemories > 0) lostParts.push(`メモリ${lostMemories}個`);
  const lostMsg = lostParts.length > 0
    ? `${lostParts.join('・')}を失った${requippedMsg ? `（${requippedMsg}）` : ''}`
    : '何も落とさなかった';
  log(`💀 HP が尽きた！死因: ${cause}。${lostMsg}`);

  // 死亡画面を表示してユーザーが閉じるまで待機
  await new Promise(resolve => {
    document.getElementById('modal-inner').innerHTML = `
      <div style="text-align:center;padding:10px 0 20px;">
        <div style="font-size:3.5rem;margin-bottom:14px;">💀</div>
        <div style="font-size:1.15rem;font-weight:700;color:#ff5555;margin-bottom:14px;">力尽きた...</div>
        <div style="font-size:.85rem;opacity:.7;margin-bottom:4px;">死因: ${escHtml(cause)}</div>
        <div style="font-size:.85rem;opacity:.7;">${lostMsg}</div>
      </div>
      <button class="btn-modal-close" id="death-ok-btn">地上へ戻る ↩️</button>`;
    document.getElementById('modal-overlay').style.display = 'flex';
    document.getElementById('death-ok-btn').addEventListener('click', resolve, { once: true });
  });
  closeModal();

  // HP・AP全回復して地上へ
  G.hp = G.maxHp;
  await saveHp();
  C.ap = COMBAT_STATS.maxAp;
  savePersistedAp(COMBAT_STATS.maxAp).catch(() => {});
  G.px = START_X; G.py = START_Y;
  G.surfaceMode = true;
  await savePos();
  render();
}

async function collectDroppedItems(x, y) {
  const key   = `${x},${y}`;
  const drops = G.droppedItems.get(key);
  if (!drops || drops.length === 0) return;
  const drop = drops[0];
  if (isDropLocked(drop)) {
    log('🔒 他のプレイヤーが確認中です...');
    return;
  }
  const got = await acquireDropLock(drop.id);
  if (!got) {
    log('🔒 他のプレイヤーが確認中です...');
    return;
  }
  showDropModal(x, y, drop);
}

// ============================================================
// 宝箱
// ============================================================

// 宝箱を即時開封（採掘なし）
async function collectTreasure(x, y) {
  const key = `${x},${y}`;

  if (G.dugCells.has(key)) {
    // 開封済み — 残りアイテムがあれば再表示
    const drops = G.droppedItems.get(key);
    const td = drops?.find(d => d.cause_of_death === 'treasure' && !isDropLocked(d));
    if (td) {
      const got = await acquireDropLock(td.id);
      if (got) showDropModal(x, y, td);
    }
    return;
  }

  if (G.digLocks.has(key) && G.digLocks.get(key).by !== G.userId) {
    log('⚠️ 他のプレイヤーが開封中です');
    return;
  }

  const { error } = await supabaseClient.from('drill_dug_cells')
    .insert({ map_date: G.mapDate, x, y, dug_by: G.userId });
  G.dugCells.add(key);
  if (error) { scheduleRender(); return; }

  await openTreasure(x, y);
  scheduleRender();
}

async function openTreasure(x, y) {
  const key     = `${x},${y}`;
  const typeId  = G.treasureMap.get(key);
  const typeDef = TREASURE_TYPES[typeId];
  if (!typeDef) { log('⚠️ 宝箱の設定が見つかりません'); return; }

  const chestIcon = typeDef.imageUrl
    ? `<img src="${escHtml(typeDef.imageUrl)}" style="width:56px;height:56px;object-fit:contain;">`
    : '📦';

  const loot = typeDef.loot ?? [];
  if (loot.length === 0) {
    showEventModal(chestIcon, `<strong>${escHtml(typeDef.name)}</strong><br><span style="opacity:.7;">中身が空だった…</span>`);
    return;
  }

  const rng = cellRng(G.seed + 99, x, y);
  const r   = rng();
  const total = loot.reduce((s, l) => s + (l.weight ?? 1), 0);
  let pick = r * total;
  let chosen = loot[loot.length - 1];
  for (const l of loot) { pick -= (l.weight ?? 1); if (pick <= 0) { chosen = l; break; } }

  if (chosen.type === 'gold') {
    const amount = Math.floor(Math.random() * ((chosen.max ?? 100) - (chosen.min ?? 0) + 1)) + (chosen.min ?? 0);
    await addLootGold(amount);
    log(`🎁 ${typeDef.name} → 💰 ${amount}G（戦利品・帰還で確定）`);
    showEventModal(chestIcon, `<span style="opacity:.7;font-size:.85rem;">${escHtml(typeDef.name)}</span><br><span style="color:#f0c060;font-size:1.6rem;font-weight:700;">💰 ${amount}G</span>`);
    return;
  }

  if (chosen.type === 'item') {
    const items = [{ item_id: chosen.itemId, quantity: chosen.qty ?? 1 }];
    const { data: drop } = await supabaseClient.from('drill_dropped_items').insert({
      map_date: G.mapDate, pos_x: x, pos_y: y,
      items,
      dropper_user_id: G.userId,
      dropper_name: typeDef.name,
      cause_of_death: 'treasure',
      dropped_at: new Date().toISOString(),
    }).select().single();

    if (drop) {
      if (!G.droppedItems.has(key)) G.droppedItems.set(key, []);
      const entry = { id: drop.id, items, dropper_name: typeDef.name, cause_of_death: 'treasure', dropped_at: drop.dropped_at };
      G.droppedItems.get(key).push(entry);
      const got = await acquireDropLock(drop.id);
      if (got) showDropModal(x, y, entry);
    }
  }
}

// ============================================================
// 戦利品（今回の探索で得た未確定のゴールド・ドリル・カード）
// ============================================================

function showLoot() {
  const rows = [];

  if (G.lootGold > 0) {
    rows.push(`<div class="modal-row">
      <div class="modal-row-label">💰 ゴールド</div>
      <span style="font-size:.9rem;font-weight:700;color:#f0c060;">+${G.lootGold}G</span>
    </div>`);
  }

  if (G.lootDrills.length > 0) {
    for (const d of G.lootDrills) {
      const def = DRILLS[d.drill_id] || {};
      const durStr = d.durability == null ? '∞' : d.durability;
      const equippedTag = d.id === G.equippedDrillRowId ? ' <span style="color:#ffc107;font-size:.7rem;">（装備中）</span>' : '';
      rows.push(`<div class="modal-row">
        <div>
          <div class="modal-row-label">⛏️ ${escHtml(def.name || d.drill_id)}${equippedTag}</div>
          <div class="modal-row-sub">耐久: ${durStr}</div>
        </div>
      </div>`);
    }
  }

  const hasCards = Object.keys(G.lootCards || {}).length > 0;
  if (hasCards) {
    for (const [cardId, qty] of Object.entries(G.lootCards)) {
      const def = CARDS[cardId] || {};
      rows.push(`<div class="modal-row">
        <div class="modal-row-label">🃏 ${escHtml(def.name || cardId)}</div>
        <span style="font-size:.85rem;">×${qty}</span>
      </div>`);
    }
  }

  if (G.lootMemories.length > 0) {
    for (const m of G.lootMemories) {
      const def = MEMORIES[m.memory_id] || {};
      rows.push(`<div class="modal-row" style="align-items:center;">
        <div style="display:flex;align-items:center;gap:10px;">
          ${memoryCircleHtml(m.memory_id, 44)}
          <div class="modal-row-label">${escHtml(def.name || m.memory_id)}</div>
        </div>
      </div>`);
    }
  }

  const isEmpty = rows.length === 0;
  openModal(`
    <div class="modal-title">🏆 戦利品</div>
    <div class="info-box" style="margin-bottom:10px;">
      今回の探索で得たものです。地上に帰還するまで確定しません。<br>
      <strong style="color:#ff8866;">死亡するとすべてその場に落として失います</strong>（ドリルは装備中でも対象）。
    </div>
    ${isEmpty ? '<div style="opacity:.5;font-size:.85rem;padding:12px 0;text-align:center;">まだ戦利品はありません</div>' : rows.join('')}
    <button class="btn-modal-close" onclick="closeModal()">閉じる</button>
  `);
}

// ============================================================
// 帰還
// ============================================================

// 戦利品（ゴールド・今回拾ったドリル・メモリ）を確定する。地上到達時に呼ぶ（帰還石経由・徒歩経由どちらも共通）
async function confirmLoot() {
  const confirmedGold = G.lootGold;
  const confirmedDrills = G.lootDrills.length;
  const confirmedMemories = G.lootMemories.length;

  if (G.lootGold > 0) {
    G.drillGold += G.lootGold;
    G.lootGold = 0;
    await supabaseClient.from('profiles')
      .update({ drill_gold: G.drillGold, drill_loot_gold: 0 }).eq('discord_user_id', G.discordId);
  }
  if (G.lootDrills.length > 0) {
    const ids = G.lootDrills.map(d => d.id);
    G.lootDrills.forEach(d => { d.is_loot = false; });
    G.lootDrills = [];
    await supabaseClient.from('drill_player_drills').update({ is_loot: false }).in('id', ids);
  }
  if (G.lootMemories.length > 0) {
    const ids = G.lootMemories.map(m => m.id);
    G.lootMemories.forEach(m => { m.is_loot = false; });
    G.lootMemories = [];
    await supabaseClient.from('drill_player_memories').update({ is_loot: false }).in('id', ids);
  }

  return { confirmedGold, confirmedDrills, confirmedMemories };
}

async function returnSurface(useStone = false) {
  if (useStone) {
    if ((G.backpack['return_stone'] || 0) <= 0 && (G.inventory['return_stone'] || 0) <= 0) {
      log('⚠️ 帰還石がありません'); return;
    }
    // リュックから優先消費
    if ((G.backpack['return_stone'] || 0) > 0) {
      G.backpack['return_stone']--;
      await saveBpItem('return_stone', G.backpack['return_stone']);
    } else {
      await upsertInv('return_stone', -1);
    }
  }

  stopMine();
  closeModal();

  // 素材のみ倉庫へ転送（アイテムはbackpackのまま）
  const matsToStore = Object.entries(G.backpack).filter(([id, v]) => v > 0 && isMaterial(id));
  for (const [item, qty] of matsToStore) {
    await upsertInv(item, qty);
    G.backpack[item] = 0;
    await saveBpItem(item, 0);
  }

  // 戦利品（ゴールド・今回拾ったドリル・メモリ）を確定
  const { confirmedGold, confirmedDrills, confirmedMemories } = await confirmLoot();

  G.px = START_X; G.py = START_Y;
  G.surfaceMode = true;
  await savePos();

  // 地上帰還でHP・AP全回復
  G.hp = G.maxHp;
  await saveHp();
  C.ap = COMBAT_STATS.maxAp;
  savePersistedAp(COMBAT_STATS.maxAp).catch(() => {});

  const lootMsgs = [];
  if (matsToStore.length > 0) lootMsgs.push(`${matsToStore.length}種類の素材`);
  if (confirmedGold > 0) lootMsgs.push(`💰${confirmedGold}G`);
  if (confirmedDrills > 0) lootMsgs.push(`ドリル${confirmedDrills}台`);
  if (confirmedMemories > 0) lootMsgs.push(`メモリ${confirmedMemories}個`);
  log(`↩️ 帰還完了！${lootMsgs.length > 0 ? `${lootMsgs.join('・')}を確定` : '手ぶら'}（HP全回復）`);
  render();
}

// ============================================================
// ショップ
// ============================================================

function showShop(tab = 'drill') {
  if (G.py !== 0) { log('⚠️ ショップは地上のみ'); return; }

  const tabs = ['drill','item','sell'];
  const tabLabels = { drill:'⛏️ ドリル', item:'💊 アイテム', sell:'💰 売却' };

  const tabBar = tabs.map(t => `
    <button onclick="showShop('${t}')"
      style="flex:1;padding:6px 0;border:none;border-bottom:2px solid ${t===tab?'rgba(255,200,80,.9)':'transparent'};
             background:none;color:${t===tab?'rgba(255,200,80,.9)':'rgba(255,255,255,.55)'};
             font-size:.75rem;cursor:pointer;">${tabLabels[t]}</button>`).join('');

  let body = '';

  if (tab === 'drill') {
    const drillEntries = SHOP_ENTRIES.filter(e => e.type === 'drill' && DRILLS[e.refId]);
    if (drillEntries.length) {
      for (const entry of drillEntries) {
        const def = DRILLS[entry.refId];
        const canBuy = G.drillGold >= entry.cost;
        const stats = `<span style="color:rgba(255,200,80,.8);">発掘力 ${def.power ?? '?'}</span> ／ 耐久 ${def.dur ?? '∞'}`;
        body += `<div class="modal-row">
          <div><div class="modal-row-label">${escHtml(def.name)}</div>
          <div class="modal-row-sub">${entry.cost}G　${stats}</div></div>
          <button class="btn-modal-action" onclick="buyShopEntry('drill','${entry.refId}')" ${canBuy?'':'disabled'}>購入</button>
        </div>`;
      }
    } else {
      body = `<div style="opacity:.45;font-size:.82rem;padding:12px 0;">販売中のドリルはありません</div>`;
    }

  } else if (tab === 'item') {
    const shopItems = Object.entries(ITEMS).filter(([, def]) => def.cost > 0);
    if (shopItems.length) {
      for (const [id, def] of shopItems) {
        const canBuy = G.drillGold >= def.cost;
        body += `<div class="modal-row">
          <div><div class="modal-row-label">${escHtml(def.name)}</div>
          <div class="modal-row-sub">${def.cost}G${def.effectText ? ' ／ ' + escHtml(def.effectText) : ''}</div></div>
          <button class="btn-modal-action" onclick="buyGameItem('${id}')" ${canBuy?'':'disabled'}>購入</button>
        </div>`;
      }
    } else {
      body = `<div style="opacity:.45;font-size:.82rem;padding:12px 0;">販売中のアイテムはありません</div>`;
    }

  } else if (tab === 'sell') {
    const sellable = Object.entries(G.inventory)
      .filter(([k, v]) => v > 0 && SELL_PRICES[k])
      .sort((a, b) => (SELL_PRICES[b[0]] || 0) - (SELL_PRICES[a[0]] || 0));
    if (sellable.length === 0) {
      body = `<div style="font-size:.85rem;opacity:.5;padding:10px 0;">売却できる素材がありません<br><span style="font-size:.75rem;">（帰還して素材を確定してください）</span></div>`;
    } else {
      body = `<div style="font-size:.72rem;opacity:.5;margin-bottom:10px;">売却する個数を選んでください（初期値: 0個）</div>`;
      for (const [item, qty] of sellable) {
        const price = SELL_PRICES[item];
        body += `<div class="modal-row" style="flex-wrap:nowrap;gap:6px;align-items:center;">
          <div style="flex:1;min-width:0;">
            <div class="modal-row-label">${MATS[item]?.name || item}</div>
            <div class="modal-row-sub">所持 ${qty}個 ／ 1個 ${price}G</div>
          </div>
          <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
            <input id="sell-qty-${item}" type="number" min="0" max="${qty}" value="0"
              style="width:58px;padding:4px 6px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.25);border-radius:6px;color:#fff;font-size:.82rem;text-align:center;"
              oninput="updateSellTotal()">
            <button class="btn-modal-action" style="font-size:.7rem;padding:4px 9px;white-space:nowrap;" onclick="setSellMax('${item}',${qty})">MAX</button>
          </div>
        </div>`;
      }
      body += `
        <div style="margin-top:14px;padding:10px 12px;background:rgba(255,255,255,.06);border-radius:8px;display:flex;justify-content:space-between;align-items:center;">
          <span style="font-size:.82rem;opacity:.7;">売却合計</span>
          <span id="sell-total-disp" style="font-size:1.05rem;font-weight:700;color:#d4a853;">0G</span>
        </div>
        <button class="btn-modal-action" id="sell-go-btn" style="width:100%;margin-top:10px;opacity:.35;cursor:default;" disabled onclick="showSellConfirm()">💰 売却する</button>`;
    }
  }

  const html = `<div class="modal-title">🛒 ショップ</div>
    <div style="font-size:.82rem;margin-bottom:10px;">所持金: 💰 ${G.drillGold}G</div>
    <div style="display:flex;border-bottom:1px solid rgba(255,255,255,.15);margin-bottom:10px;">${tabBar}</div>
    <div style="min-height:220px;">${body}</div>
    <button class="btn-modal-close" onclick="closeModal()">閉じる</button>`;
  openModal(html);
}

async function buyShopEntry(type, refId) {
  const entry = SHOP_ENTRIES.find(e => e.type === type && e.refId === refId);
  if (!entry || G.drillGold < entry.cost) { log('⚠️ 所持金不足'); return; }

  // type === 'drill'
  const def = DRILLS[refId];
  if (!def) return;
  G.drillGold -= entry.cost;
  await supabaseClient.from('profiles').update({ drill_gold: G.drillGold }).eq('discord_user_id', G.discordId);
  const { data: nd } = await supabaseClient.from('drill_player_drills').insert({
    user_id: G.userId, drill_id: refId,
    durability: def.dur, equipped: false,
  }).select().single();
  if (nd) G.drills.push(nd);
  log(`✅ ${def.name}を購入`);
  showEventModal('⛏️', `<strong>${escHtml(def.name)}</strong>を購入しました！<br><span style="color:#f0c060;font-size:.85rem;">-${entry.cost} G</span>`, () => showShop('drill'));
}

async function buyGameItem(id) {
  const def = ITEMS[id];
  if (!def || !def.cost) return;
  if (G.drillGold < def.cost) { log('⚠️ 所持金不足'); return; }
  if (bpWeight() + itemWeight(id) > G.maxBpWeight) { log('⚠️ リュックが満杯！'); return; }
  G.drillGold -= def.cost;
  await supabaseClient.from('profiles').update({ drill_gold: G.drillGold }).eq('discord_user_id', G.discordId);
  G.backpack[id] = (G.backpack[id] || 0) + 1;
  await saveBpItem(id, G.backpack[id]);
  const img = def.imageUrl ? `<img src="${escHtml(def.imageUrl)}" style="width:40px;height:40px;object-fit:contain;display:block;margin:0 auto 8px;">` : '🛍️';
  showEventModal(img, `<strong>${escHtml(def.name)}</strong>を購入しました！<br><span style="color:#f0c060;font-size:.85rem;">-${def.cost} G</span>`, () => showShop());
}

// ============================================================
// アイテム使用
// ============================================================

async function useItem(id) {
  const def = ITEMS[id];
  if (!def) return;
  const qty = G.backpack[id] || 0;
  if (qty <= 0) { log(`⚠️ ${def.name}がリュックにありません`); showBag('items'); return; }

  if (id === 'return_stone') {
    await returnSurface(true);
    return;
  }

  if (def.healHp) {
    if (G.hp >= G.maxHp) { log('⚠️ HPは既に満タンです'); return; }
    const healed = Math.min(def.healHp, G.maxHp - G.hp);
    G.hp += healed;
    await saveHp();
    G.backpack[id]--;
    await saveBpItem(id, G.backpack[id]);
    log(`💊 ${def.name}使用: HP +${healed} (${G.hp}/${G.maxHp})`);
    showEventModal('💊', `<span style="color:#6bde9b;font-size:1.4rem;font-weight:700;">HP +${healed}</span><br><span style="opacity:.75;">回復した！</span>`);
    renderSide();
    return;
  }

  log(`🎒 ${def.name}を使用`);
}

function showWithdrawDialog(id, maxQty) {
  const def = ITEMS[id] ?? {};
  const canFit = Math.floor((G.maxBpWeight - bpWeight()) / itemWeight(id));
  const limit = Math.min(maxQty, canFit);
  const img = def.imageUrl ? `<img src="${escHtml(def.imageUrl)}" style="width:32px;height:32px;object-fit:contain;vertical-align:middle;margin-right:6px;">` : '';
  const html = `<div class="modal-title">📤 取り出す</div>
    <div style="margin-bottom:10px;display:flex;align-items:center;">${img}<strong>${escHtml(def.name || id)}</strong></div>
    <div style="margin-bottom:12px;font-size:.82rem;opacity:.7;">倉庫: ×${maxQty}　持てる最大: ×${limit > 0 ? limit : 0}</div>
    ${limit > 0 ? `
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;">
      <label style="font-size:.85rem;">個数</label>
      <input id="withdraw-qty" type="number" min="1" max="${limit}" value="1"
        style="width:80px;padding:4px 8px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.22);border-radius:6px;color:#fff;font-size:.9rem;">
      <span style="font-size:.82rem;opacity:.6;">/ ${maxQty}</span>
    </div>
    <div style="display:flex;gap:8px;">
      <button class="btn-modal-action" style="flex:1;" onclick="confirmWithdraw('${id}',${maxQty})">取り出す</button>
      <button class="btn-modal-close" style="flex:1;" onclick="showWarehouse('items')">戻る</button>
    </div>` : `
    <div style="color:#ff8888;font-size:.85rem;margin-bottom:16px;">⚠️ リュックに空きがありません</div>
    <button class="btn-modal-close" style="width:100%;" onclick="showWarehouse('items')">戻る</button>`}`;
  openModal(html);
}

async function confirmWithdraw(id, maxQty) {
  const input = document.getElementById('withdraw-qty');
  const qty = Math.max(1, Math.min(parseInt(input?.value || '1'), maxQty));
  await withdrawItem(id, qty);
}

async function depositItem(id) {
  if (G.py > 0) { log('⚠️ 倉庫は地上でのみ利用できます'); return; }
  const def = ITEMS[id] ?? {};
  const qty = G.backpack[id] || 0;
  if (qty <= 0) return;
  await upsertInv(id, qty);
  G.backpack[id] = 0;
  await saveBpItem(id, 0);
  log(`📦 ${def.name || id} ×${qty} を倉庫に預けた`);
  showBag('items');
}

async function withdrawItem(id, qty) {
  const def = ITEMS[id] ?? {};
  const available = G.inventory[id] || 0;
  const actual = Math.min(qty, available);
  if (actual <= 0) return;
  const canFit = Math.floor((G.maxBpWeight - bpWeight()) / itemWeight(id));
  const take = Math.min(actual, canFit);
  if (take <= 0) { log('⚠️ リュックが満杯です'); return; }
  await upsertInv(id, -take);
  G.backpack[id] = (G.backpack[id] || 0) + take;
  await saveBpItem(id, G.backpack[id]);
  log(`📤 ${def.name || id} ×${take} を倉庫から取り出した`);
  showWarehouse('items');
}

// ============================================================
// クラフト
// ============================================================

function showCraft() {
  if (G.py !== 0) { log('⚠️ クラフトは地上のみ'); return; }

  let html = `<div class="modal-title">🔨 クラフト</div>`;

  // ドリル
  let any = false;
  for (const [did, d] of Object.entries(DRILLS)) {
    if (!d.recipe) continue;
    any = true;
    const can = Object.entries(d.recipe).every(([m, q]) => (G.inventory[m] || 0) >= q);
    const recipe = Object.entries(d.recipe).map(([m, q]) => `${MATS[m]?.name||m}×${q}`).join(', ');
    const statsStr = `<span style="color:rgba(255,200,80,.8);">発掘力 ${d.power ?? '?'}</span> ／ 耐久 ${d.dur ?? '∞'}`;
    html += `<div class="modal-row">
      <div><div class="modal-row-label">${d.name}</div>
      <div class="modal-row-sub">${statsStr}</div>
      <div class="modal-row-sub">${recipe}</div></div>
      <button class="btn-modal-action" onclick="confirmCraft('${did}')" ${can?'':'disabled'}>作成</button>
    </div>`;
  }
  if (!any) html += `<div style="opacity:.45;font-size:.82rem;padding:12px 0;">クラフト可能なドリルはありません</div>`;

  html += `<button class="btn-modal-close" onclick="closeModal()">閉じる</button>`;
  openModal(html);
}

function confirmCraft(id) {
  const d = DRILLS[id];
  if (!d?.recipe) return;
  const recipe = Object.entries(d.recipe).map(([m, q]) => `${MATS[m]?.name||m}×${q}`).join(', ');
  const html = `<div class="modal-title">🔨 クラフト確認</div>
    <div style="margin-bottom:8px;"><strong>${escHtml(d.name)}</strong>を作成しますか？</div>
    <div style="font-size:.82rem;opacity:.7;margin-bottom:16px;">消費素材: ${escHtml(recipe)}</div>
    <div style="display:flex;gap:8px;">
      <button class="btn-modal-action" style="flex:1;" onclick="doCraft('${id}')">作成する</button>
      <button class="btn-modal-close" style="flex:1;" onclick="showCraft()">戻る</button>
    </div>`;
  openModal(html);
}

async function doCraft(id) {
  const d = DRILLS[id];
  if (!d?.recipe) return;
  for (const [m, q] of Object.entries(d.recipe)) {
    if ((G.inventory[m] || 0) < q) { log('⚠️ 素材不足'); return; }
  }
  for (const [m, q] of Object.entries(d.recipe)) await upsertInv(m, -q);
  const { data: nd } = await supabaseClient.from('drill_player_drills').insert({
    user_id: G.userId, drill_id: id, durability: d.dur, equipped: false,
  }).select().single();
  if (nd) G.drills.push(nd);
  log(`✅ ${d.name}を作成`);
  showCraft();
}

// ============================================================
// カード合成
// ============================================================

// D→C→B→A→S の順にランクアップ
const SYNTH_RANK_NEXT = { d: 'c', c: 'b', b: 'a', a: 's' };

function cardDisplayName(cardId) {
  return CARDS[cardId]?.name || cardId;
}

// 小型カードプレビュー（カード合成・錬金窯の結果表示用）
// 長押し（デスクトップ: マウス長押し / モバイル: タッチ長押し）でカード詳細を表示
let _miniLpTimer = null;
let _miniLpMoved = false;
function miniCardLpStart(cardId) {
  _miniLpMoved = false;
  clearTimeout(_miniLpTimer);
  _miniLpTimer = setTimeout(() => {
    _miniLpTimer = null;
    if (!_miniLpMoved) showCardDetail(cardId, CARDS[cardId] || {});
  }, 500);
}
function miniCardLpMove() {
  _miniLpMoved = true;
  clearTimeout(_miniLpTimer);
  _miniLpTimer = null;
}
function miniCardLpEnd() {
  clearTimeout(_miniLpTimer);
  _miniLpTimer = null;
}

function _miniCardInnerHtml(cardId) {
  const def = CARDS[cardId] || {};
  const rank = (def.rarity ?? '').toLowerCase() || rankFromId(cardId);
  const imgHtml = def.imageUrl
    ? `<img src="${escHtml(def.imageUrl)}" style="width:100%;height:100%;object-fit:cover;" onerror="this.outerHTML='<div style=&quot;font-size:1.7rem;line-height:1;&quot;>${escHtml(def.icon || '⚔️')}</div>'">`
    : `<div style="font-size:1.7rem;line-height:1;">${escHtml(def.icon || '⚔️')}</div>`;
  return `
    ${rankBadgeHtml(rank)}
    <div style="position:absolute;top:3px;right:3px;background:rgba(0,20,90,.88);color:#60b4ff;font-size:.64rem;font-weight:900;border-radius:5px;padding:2px 5px;line-height:1.5;z-index:3;">${def.ap_cost ?? 0}</div>
    <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;background:linear-gradient(160deg,#1e3f72 0%,#0d2040 100%);">${imgHtml}</div>
    <div style="flex-shrink:0;background:rgba(0,0,0,.6);font-size:.5rem;font-weight:700;color:#fff;text-align:center;padding:2px 3px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(def.name || cardId)}</div>`;
}

function _miniCardLpAttrs(cardId) {
  return `onmousedown="miniCardLpStart('${cardId}')" onmousemove="miniCardLpMove()" onmouseup="miniCardLpEnd()" onmouseleave="miniCardLpEnd()"
    ontouchstart="miniCardLpStart('${cardId}')" ontouchmove="miniCardLpMove()" ontouchend="miniCardLpEnd()"`;
}

// 固定サイズ（カード合成: 横並び用）
function miniCardHtml(cardId) {
  return `
    <div style="width:60px;height:88px;flex-shrink:0;background:#0d2040;border:1.5px solid rgba(212,168,83,.55);border-radius:9px;overflow:hidden;position:relative;display:flex;flex-direction:column;cursor:pointer;user-select:none;"
        ${_miniCardLpAttrs(cardId)}>
      ${_miniCardInnerHtml(cardId)}
    </div>`;
}

// グリッド用（錬金窯の結果表示: aspect-ratioでセルいっぱいに広がる）
function miniCardGridItemHtml(cardId) {
  return `
    <div style="aspect-ratio:3/4;background:#0d2040;border:1.5px solid rgba(212,168,83,.55);border-radius:9px;overflow:hidden;position:relative;display:flex;flex-direction:column;cursor:pointer;user-select:none;"
        ${_miniCardLpAttrs(cardId)}>
      ${_miniCardInnerHtml(cardId)}
    </div>`;
}

// デッキ編成中のカードID→枚数（合成対象から除外するため）
function _deckCardCounts() {
  const counts = {};
  for (const id of G.playerDeckSlots) {
    if (!id || id === 'fist_d') continue;
    counts[id] = (counts[id] || 0) + 1;
  }
  return counts;
}

// 合成可能なカードの一覧を作る（カードは G.ownedCards＝drill_player_cards に保存されている。
// デッキ編成中の枚数は除外し、編成に使っていない分だけを対象にする）
function _buildSynthList() {
  const deckCounts = _deckCardCounts();
  const synthList = [];
  for (const [itemId, totalQty] of Object.entries(G.ownedCards)) {
    const qty = Math.max(0, totalQty - (deckCounts[itemId] || 0));
    if (qty < 4) continue;
    // 末尾が _d / _c / _b / _a のカードIDにマッチ
    const m = itemId.match(/^(.+)_([dacb])$/);
    if (!m) continue;
    const [, base, rank] = m;
    const nextRank = SYNTH_RANK_NEXT[rank];
    if (!nextRank) continue;
    const toId = `${base}_${nextRank}`;
    if (!CARDS[toId]) continue;
    synthList.push({ fromId: itemId, qty, toId, times: Math.floor(qty / 4) });
  }
  return synthList;
}

function showSynthesize(tab = 'card') {
  if (G.py !== 0) { log('⚠️ 合成は地上のみ'); return; }

  const tabBtn = (s, label) => {
    const active = tab === s;
    return `<button onclick="showSynthesize('${s}')"
      style="flex:1;padding:6px 0;border:none;border-bottom:2px solid ${active?'rgba(255,200,80,.9)':'transparent'};
             background:none;color:${active?'rgba(255,200,80,.9)':'rgba(255,255,255,.55)'};
             font-size:.82rem;cursor:pointer;">${label}</button>`;
  };
  const tabBar = `<div style="display:flex;border-bottom:1px solid rgba(255,255,255,.15);margin-bottom:12px;">
    ${tabBtn('card', '🃏 カード合成')}
    ${tabBtn('memory', '🧠 メモリ合成')}
  </div>`;

  let content = '';
  if (tab === 'memory') {
    const synthList = _buildMemorySynthList();
    content += `<div style="font-size:.78rem;opacity:.6;margin-bottom:14px;">未装備の同じメモリ4個 → 1ランク上のメモリ1個（装備中のメモリは対象外）</div>`;
    if (synthList.length === 0) {
      content += `<div style="font-size:.85rem;opacity:.5;padding:12px 0;">合成できるメモリがありません<br>
        <span style="font-size:.75rem;">未装備の同じメモリを4個集めると合成できます</span></div>`;
    } else {
      content += `<button class="btn-modal-action" style="width:100%;margin-bottom:12px;" onclick="doSynthesizeAllMemory()">⚗️ 一括合成（合成可能な分すべて）</button>`;
      for (const s of synthList) {
        content += `<div class="modal-row" style="align-items:center;">
          <div style="display:flex;align-items:center;gap:8px;">
            ${miniMemoryHtml(s.fromId)}
            <div style="font-size:.8rem;opacity:.6;white-space:nowrap;">×4→</div>
            ${miniMemoryHtml(s.toId)}
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;">
            <div class="modal-row-sub">未装備 ${s.qty}個<br>${s.times}回合成可能</div>
            <button class="btn-modal-action" onclick="doSynthesizeMemory('${s.fromId}','${s.toId}')">合成</button>
          </div>
        </div>`;
      }
    }
  } else {
    const synthList = _buildSynthList();
    content += `<div style="font-size:.78rem;opacity:.6;margin-bottom:14px;">編成に使っていない同じカード4枚 → 1ランク上のカード1枚（デッキ編成中のカードは対象外）</div>`;
    if (synthList.length === 0) {
      content += `<div style="font-size:.85rem;opacity:.5;padding:12px 0;">合成できるカードがありません<br>
        <span style="font-size:.75rem;">同じカードを4枚集めると合成できます</span></div>`;
    } else {
      content += `<button class="btn-modal-action" style="width:100%;margin-bottom:12px;" onclick="doSynthesizeAll()">⚗️ 一括合成（合成可能な分すべて）</button>`;
      for (const s of synthList) {
        content += `<div class="modal-row" style="align-items:center;">
          <div style="display:flex;align-items:center;gap:8px;">
            ${miniCardHtml(s.fromId)}
            <div style="font-size:.8rem;opacity:.6;white-space:nowrap;">×4→</div>
            ${miniCardHtml(s.toId)}
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;">
            <div class="modal-row-sub">未編成 ${s.qty}枚<br>${s.times}回合成可能</div>
            <button class="btn-modal-action" onclick="doSynthesize('${s.fromId}','${s.toId}')">合成</button>
          </div>
        </div>`;
      }
    }
  }

  const html = `<div class="modal-title">⚗️ 合成</div>${tabBar}${content}<button class="btn-modal-close" onclick="closeModal()">閉じる</button>`;
  openModal(html);
}

async function doSynthesize(fromId, toId) {
  const qty = G.ownedCards[fromId] || 0;
  const deckCounts = _deckCardCounts();
  const available = Math.max(0, qty - (deckCounts[fromId] || 0));
  if (available < 4) { log('⚠️ 編成に使っていないカードが4枚必要です'); showSynthesize('card'); return; }

  const newFromQty = qty - 4;
  const newToQty = (G.ownedCards[toId] || 0) + 1;
  if (newFromQty <= 0) delete G.ownedCards[fromId]; else G.ownedCards[fromId] = newFromQty;
  G.ownedCards[toId] = newToQty;
  await supabaseClient.from('drill_player_cards')
    .upsert([
      { user_id: G.userId, card_id: fromId, quantity: newFromQty },
      { user_id: G.userId, card_id: toId,   quantity: newToQty },
    ]);

  log(`⚗️ ${cardDisplayName(fromId)} ×4 → ${cardDisplayName(toId)} に合成！`);
  showSynthesize('card');
}

// メモリ表示名
function memoryDisplayName(memoryId) {
  return MEMORIES[memoryId]?.name || memoryId;
}

// 小型メモリプレビュー（メモリ合成の結果表示用）
function _miniMemoryInnerHtml(memoryId) {
  const def = MEMORIES[memoryId] || {};
  const rank = (def.rarity ?? '').toLowerCase();
  const imgHtml = def.imageUrl
    ? `<img src="${escHtml(def.imageUrl)}" style="width:100%;height:100%;object-fit:cover;" onerror="this.outerHTML='<div style=&quot;font-size:1.7rem;line-height:1;&quot;>${escHtml(def.icon || '🧠')}</div>'">`
    : `<div style="font-size:1.7rem;line-height:1;">${escHtml(def.icon || '🧠')}</div>`;
  return `
    ${rankBadgeHtml(rank)}
    <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;background:linear-gradient(160deg,#1e3f72 0%,#0d2040 100%);">${imgHtml}</div>
    <div style="flex-shrink:0;background:rgba(0,0,0,.6);font-size:.5rem;font-weight:700;color:#fff;text-align:center;padding:2px 3px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(def.name || memoryId)}</div>`;
}

function miniMemoryHtml(memoryId) {
  return `
    <div style="width:60px;height:88px;flex-shrink:0;background:#0d2040;border:1.5px solid rgba(212,168,83,.55);border-radius:9px;overflow:hidden;position:relative;display:flex;flex-direction:column;">
      ${_miniMemoryInnerHtml(memoryId)}
    </div>`;
}

function miniMemoryGridItemHtml(memoryId) {
  return `
    <div style="aspect-ratio:3/4;background:#0d2040;border:1.5px solid rgba(212,168,83,.55);border-radius:9px;overflow:hidden;position:relative;display:flex;flex-direction:column;">
      ${_miniMemoryInnerHtml(memoryId)}
    </div>`;
}

// 合成可能なメモリの一覧を作る（未装備のみ対象。G.memoriesはdrill_player_memoriesの行=1個ずつ）
function _buildMemorySynthList() {
  const counts = {}; // memory_id -> 未装備の所持数
  for (const m of G.memories) {
    if (m.equipped) continue;
    counts[m.memory_id] = (counts[m.memory_id] || 0) + 1;
  }
  const synthList = [];
  for (const [memoryId, qty] of Object.entries(counts)) {
    if (qty < 4) continue;
    const def = MEMORIES[memoryId];
    if (!def?.rarity || !def?.group) continue;
    const nextRank = SYNTH_RANK_NEXT[def.rarity];
    if (!nextRank) continue;
    const toId = _findMemoryByGroupRank(def.group, nextRank);
    if (!toId) continue;
    synthList.push({ fromId: memoryId, qty, toId, times: Math.floor(qty / 4) });
  }
  return synthList;
}

async function doSynthesizeMemory(fromId, toId) {
  const rows = G.memories.filter(m => m.memory_id === fromId && !m.equipped);
  if (rows.length < 4) { log('⚠️ 未装備のメモリが4個必要です'); showSynthesize('memory'); return; }

  const consumeIds = rows.slice(0, 4).map(r => r.id);
  await supabaseClient.from('drill_player_memories').delete().in('id', consumeIds);
  G.memories = G.memories.filter(m => !consumeIds.includes(m.id));
  G.lootMemories = G.lootMemories.filter(m => !consumeIds.includes(m.id));

  const { data } = await supabaseClient.from('drill_player_memories')
    .insert({ user_id: G.userId, memory_id: toId, equipped: false })
    .select().single();
  if (data) G.memories.push(data);

  log(`⚗️ ${memoryDisplayName(fromId)} ×4 → ${memoryDisplayName(toId)} に合成！`);
  showSynthesize('memory');
}

// 合成可能なメモリをすべて一括合成する（カードと同じく単発パス。連鎖はしない）
async function doSynthesizeAllMemory() {
  const synthList = _buildMemorySynthList();
  const deleteIds = [];
  const insertRows = [];
  const producedIds = [];

  for (const s of synthList) {
    if (s.times <= 0) continue;
    const rows = G.memories.filter(m => m.memory_id === s.fromId && !m.equipped);
    const consume = rows.slice(0, s.times * 4);
    for (const r of consume) deleteIds.push(r.id);
    for (let i = 0; i < s.times; i++) {
      insertRows.push({ user_id: G.userId, memory_id: s.toId, equipped: false });
      producedIds.push(s.toId);
    }
  }

  if (producedIds.length === 0) { log('⚠️ 合成できるメモリがありません'); showSynthesize('memory'); return; }

  if (deleteIds.length > 0) await supabaseClient.from('drill_player_memories').delete().in('id', deleteIds);
  G.memories = G.memories.filter(m => !deleteIds.includes(m.id));
  G.lootMemories = G.lootMemories.filter(m => !deleteIds.includes(m.id));

  const { data } = await supabaseClient.from('drill_player_memories').insert(insertRows).select();
  if (data) G.memories.push(...data);

  log(`⚗️ 一括合成: 合計${producedIds.length}回合成しました！`);

  const resultMemoriesHtml = producedIds.map(id => miniMemoryGridItemHtml(id)).join('');
  openModal(`
    <div class="modal-title">⚗️ 一括合成完了！（${producedIds.length}件）</div>
    <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:12px;">${resultMemoriesHtml}</div>
    <button class="btn-modal-action" style="width:100%;margin-bottom:6px;" onclick="showSynthesize('memory')">⚗️ 合成に戻る</button>
    <button class="btn-modal-close" onclick="closeModal()">閉じる</button>
  `);
}

// 合成可能なものをランクが上がる限り連鎖的にすべて合成する
async function doSynthesizeAll() {
  const synthList = _buildSynthList();
  const producedIds = []; // 合成で生成されたカードID（1回の合成につき1件、重複してもまとめない）
  const touched = new Set();

  for (const s of synthList) {
    if (s.times <= 0) continue;
    // s.qty はデッキ編成分を除いた枚数。実際の所持数(G.ownedCards)から減算する
    const totalQty = G.ownedCards[s.fromId] || 0;
    const newFromQty = totalQty - s.times * 4;
    const newToQty = (G.ownedCards[s.toId] || 0) + s.times;
    if (newFromQty <= 0) delete G.ownedCards[s.fromId]; else G.ownedCards[s.fromId] = newFromQty;
    G.ownedCards[s.toId] = newToQty;
    touched.add(s.fromId);
    touched.add(s.toId);
    for (let i = 0; i < s.times; i++) producedIds.push(s.toId);
  }

  if (producedIds.length === 0) { log('⚠️ 合成できるカードがありません'); showSynthesize('card'); return; }

  await supabaseClient.from('drill_player_cards')
    .upsert(Array.from(touched).map(id => ({ user_id: G.userId, card_id: id, quantity: G.ownedCards[id] || 0 })));

  log(`⚗️ 一括合成: 合計${producedIds.length}回合成しました！`);

  const resultCardsHtml = producedIds.map(id => miniCardGridItemHtml(id)).join('');
  openModal(`
    <div class="modal-title">⚗️ 一括合成完了！（${producedIds.length}件）</div>
    <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:12px;">${resultCardsHtml}</div>
    <button class="btn-modal-action" style="width:100%;margin-bottom:6px;" onclick="showSynthesize('card')">⚗️ 合成に戻る</button>
    <button class="btn-modal-close" onclick="closeModal()">閉じる</button>
  `);
}

// ============================================================
// 錬金窯
// ============================================================

const ALCHEMY_WEAPON_NAMES = {
  sword: '剣', dagger: '短剣', axe: '斧', hammer: 'ハンマー',
  boomerang: 'ブーメラン', spear: '槍', staff: '杖', scythe: '鎌',
};

// カードID内の素材表記に対応する日本語名
const ALCHEMY_MATERIAL_NAMES = {
  dirt: '土', stone: '石', copper: '銅', iron: '鉄', silver: '銀', gold: '金',
};

// 素材ごとの武器種重みテーブル（管理画面から変更可能）
let ALCHEMY_WEAPON_WEIGHTS = {
  dirt:   { sword:16, dagger:16, axe:16, hammer:16, boomerang:8, spear:10, staff:8,  scythe:10 },
  stone:  { sword:20, dagger:12, axe:20, hammer:20, boomerang:4, spear:10, staff:4,  scythe:10 },
  copper: { sword:16, dagger:16, axe:16, hammer:16, boomerang:8, spear:10, staff:8,  scythe:10 },
  iron:   { sword:24, dagger:8,  axe:16, hammer:24, boomerang:4, spear:10, staff:4,  scythe:10 },
  silver: { sword:16, dagger:16, axe:12, hammer:12, boomerang:8, spear:10, staff:16, scythe:10 },
  gold:   { sword:12, dagger:12, axe:12, hammer:12, boomerang:12,spear:10, staff:20, scythe:10 },
};

const ALCHEMY_RARITY_WEIGHTS = { d:50, c:30, b:15, a:4, s:1 };

function alchemyCardDisplayName(cardId) {
  if (CARDS[cardId]?.name) return CARDS[cardId].name;
  const m = cardId.match(/^(.+)_(.+)_([dcbas])$/);
  if (!m) return cardId;
  const [, weapon, material, rarity] = m;
  const wn = ALCHEMY_WEAPON_NAMES[weapon] || weapon;
  const mn = ALCHEMY_MATERIAL_NAMES[material] || MATS[material]?.name || material;
  return `${mn}の${wn} ${rarity.toUpperCase()}`;
}

function _weightedRandom(table) {
  const total = Object.values(table).reduce((s, w) => s + w, 0);
  let r = Math.random() * total;
  for (const [key, w] of Object.entries(table)) {
    r -= w;
    if (r <= 0) return key;
  }
  return Object.keys(table).at(-1);
}

function _alchOthersTotal(excludeId) {
  let total = 0;
  document.querySelectorAll('.alch-mat-input').forEach(inp => {
    if (inp.id !== 'alch-' + excludeId) total += Math.max(0, parseInt(inp.value, 10) || 0);
  });
  return total;
}

function alchAdjust(id, delta, maxQty) {
  const i = document.getElementById('alch-' + id);
  if (!i) return;
  i.value = Math.min(maxQty, Math.max(0, (parseInt(i.value, 10) || 0) + delta));
  _alchUpdateTotal();
}

function alchFillMax(id, maxQty) {
  const i = document.getElementById('alch-' + id);
  if (!i) return;
  const remaining = Math.max(0, 100 - _alchOthersTotal(id));
  i.value = Math.min(maxQty, remaining);
  _alchUpdateTotal();
}

function alchAdjustCount(delta) {
  const i = document.getElementById('alch-count');
  if (!i) return;
  i.value = Math.min(10, Math.max(1, (parseInt(i.value, 10) || 1) + delta));
  _alchUpdateTotal();
}

function _alchUpdateTotal() {
  const inputs = document.querySelectorAll('.alch-mat-input');
  let total = 0;
  const perMat = {};
  inputs.forEach(inp => {
    const qty = Math.max(0, parseInt(inp.value, 10) || 0);
    const id = inp.id.replace('alch-', '');
    perMat[id] = qty;
    total += qty;
  });

  const countEl = document.getElementById('alch-count');
  const count = Math.min(10, Math.max(1, parseInt(countEl?.value, 10) || 1));
  if (countEl) countEl.value = count;

  const el = document.getElementById('alch-total');
  let shortage = false;
  for (const [id, qty] of Object.entries(perMat)) {
    if (qty * count > (G.inventory[id] || 0)) shortage = true;
  }

  if (el) {
    const consumeStr = Object.entries(perMat)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => `${MATS[id]?.name || id}${qty * count}`)
      .join('　');
    el.innerHTML = `合計: ${total} / 100${count > 1 ? `　（×${count}回）` : ''}`
      + (consumeStr ? `<br><span style="font-size:.72rem;opacity:.6;">消費予定: ${escHtml(consumeStr)}</span>` : '')
      + (shortage ? `<br><span style="font-size:.72rem;color:#f44336;">⚠️ 素材が不足しています</span>` : '');
    el.style.color = total === 100 ? '#6bde9b' : total > 100 ? '#f44336' : '#d4a853';
  }
  const btn = document.getElementById('alch-do-btn');
  if (btn) {
    btn.disabled = total !== 100 || shortage;
    btn.textContent = count > 1 ? `🔥 錬成する（×${count}）` : '🔥 錬成する';
  }
}

function showAlchemy() {
  if (G.py !== 0) { log('⚠️ 錬金窯は地上のみ'); return; }

  const matOrder = ['dirt','stone','copper','iron','silver','gold'];
  const availableMats = matOrder
    .filter(id => (G.inventory[id] || 0) > 0)
    .map(id => [id, G.inventory[id]]);

  if (availableMats.length === 0) {
    openModal(`
      <div class="modal-title">🔥 錬金窯</div>
      <div style="font-size:.85rem;opacity:.5;padding:16px 0;text-align:center;">
        素材がありません<br><span style="font-size:.75rem;">帰還して素材を確定してください</span>
      </div>
      <button class="btn-modal-close" onclick="closeModal()">閉じる</button>
    `);
    return;
  }

  let matRows = '';
  for (const [id, qty] of availableMats) {
    const name = MATS[id]?.name || id;
    matRows += `
      <div class="modal-row" style="align-items:center;padding:8px 0;">
        <div>
          <div class="modal-row-label">${escHtml(name)}</div>
          <div class="modal-row-sub">所持: ${qty}個</div>
        </div>
        <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:flex-end;">
          <button class="btn-modal-action" style="padding:4px 8px;font-size:.82rem;min-width:0;line-height:1;" onclick="alchAdjust('${id}',-10,${qty})">−10</button>
          <button class="btn-modal-action" style="padding:4px 9px;font-size:.9rem;min-width:0;line-height:1;" onclick="alchAdjust('${id}',-1,${qty})">−</button>
          <input id="alch-${id}" class="alch-mat-input" type="number" min="0" max="${qty}" value="0"
            style="width:52px;text-align:center;font-size:.95rem;padding:4px 2px;border-radius:6px;
                   border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:inherit;"
            oninput="this.value=Math.min(${qty},Math.max(0,parseInt(this.value)||0));_alchUpdateTotal()">
          <button class="btn-modal-action" style="padding:4px 9px;font-size:.9rem;min-width:0;line-height:1;" onclick="alchAdjust('${id}',1,${qty})">＋</button>
          <button class="btn-modal-action" style="padding:4px 8px;font-size:.82rem;min-width:0;line-height:1;" onclick="alchAdjust('${id}',10,${qty})">＋10</button>
          <button class="btn-modal-action" style="padding:4px 8px;font-size:.78rem;min-width:0;line-height:1;background:rgba(212,168,83,.5);" onclick="alchFillMax('${id}',${qty})">残り最大</button>
        </div>
      </div>`;
  }

  openModal(`
    <div class="modal-title">🔥 錬金窯</div>
    <div style="font-size:.78rem;opacity:.6;margin-bottom:12px;">素材を合計100個投入してカードを生成（1回あたりの比率）</div>
    ${matRows}
    <div style="display:flex;align-items:center;justify-content:center;gap:8px;margin:14px 0 4px;">
      <span style="font-size:.82rem;opacity:.7;">錬成回数</span>
      <button class="btn-modal-action" style="padding:4px 10px;min-width:0;line-height:1;" onclick="alchAdjustCount(-1)">−</button>
      <input id="alch-count" type="number" min="1" max="10" value="1"
        style="width:48px;text-align:center;font-size:.95rem;padding:4px 2px;border-radius:6px;
               border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:inherit;"
        oninput="this.value=Math.min(10,Math.max(1,parseInt(this.value)||1));_alchUpdateTotal()">
      <button class="btn-modal-action" style="padding:4px 10px;min-width:0;line-height:1;" onclick="alchAdjustCount(1)">＋</button>
      <span style="font-size:.75rem;opacity:.5;">（最大10）</span>
    </div>
    <div id="alch-total" style="text-align:center;margin:10px 0 6px;font-weight:700;color:#d4a853;font-size:.9rem;">合計: 0 / 100</div>
    <button id="alch-do-btn" class="btn-modal-action" style="width:100%;margin-top:4px;" disabled onclick="doAlchemy()">🔥 錬成する</button>
    <button class="btn-modal-close" onclick="closeModal()">閉じる</button>
  `);
  _alchUpdateTotal();
}

// material+weaponの組み合わせで実在するカードがある武器種のみ返す
function _alchBuildWeaponTable(material) {
  const rawWeights = ALCHEMY_WEAPON_WEIGHTS[material] ?? {};
  const table = {};
  for (const [weapon, w] of Object.entries(rawWeights)) {
    if (w <= 0) continue;
    const hasCard = Object.keys(ALCHEMY_RARITY_WEIGHTS).some(r => !!CARDS[`${weapon}_${material}_${r}`]);
    if (hasCard) table[weapon] = w;
  }
  return table;
}

let _alchemyBusy = false; // 連打による多重実行防止

async function doAlchemy() {
  if (G.py !== 0) return;
  if (_alchemyBusy) return; // 連打防止：処理中は無視
  _alchemyBusy = true;
  const btn = document.getElementById('alch-do-btn');
  if (btn) { btn.disabled = true; btn.textContent = '🔥 錬成中…'; }

  try {
    const inputs = document.querySelectorAll('.alch-mat-input');
    const invest = {};
    let total = 0;
    inputs.forEach(inp => {
      const id = inp.id.replace('alch-', '');
      const qty = Math.max(0, parseInt(inp.value, 10) || 0);
      if (qty > 0) { invest[id] = qty; total += qty; }
    });

    if (total !== 100) { log('⚠️ 素材を合計100個投入してください'); return; }

    const countEl = document.getElementById('alch-count');
    const count = Math.min(10, Math.max(1, parseInt(countEl?.value, 10) || 1));

    for (const [id, qty] of Object.entries(invest)) {
      if ((G.inventory[id] || 0) < qty * count) {
        log(`⚠️ ${MATS[id]?.name || id}が不足しています`);
        return;
      }
    }

    // count回分の抽選をまとめて実行（素材投入・カード付与は最後にまとめて反映）
    const results = [];
    for (let i = 0; i < count; i++) {
      // STEP1: 素材抽選（投入割合で重み付け）
      const material = _weightedRandom(invest);

      // STEP2: 武器種抽選（定義済みカードがある武器種のみ）
      const weaponTable = _alchBuildWeaponTable(material);
      if (Object.keys(weaponTable).length === 0) {
        results.push({ ok: false, material });
        continue;
      }
      const weapon = _weightedRandom(weaponTable);

      // STEP3: レアリティ抽選（そのweapon+materialで実在するレアリティのみ）
      const rarityTable = {};
      for (const [r, w] of Object.entries(ALCHEMY_RARITY_WEIGHTS)) {
        if (CARDS[`${weapon}_${material}_${r}`]) rarityTable[r] = w;
      }
      const rarity = _weightedRandom(rarityTable);
      results.push({ ok: true, cardId: `${weapon}_${material}_${rarity}`, rarity });
    }

    // 素材消費（count分まとめて）
    for (const [id, qty] of Object.entries(invest)) {
      await upsertInv(id, -qty * count);
    }

    // カード付与（まとめて集計してからDBへ反映）
    const grantedCounts = {};
    for (const r of results) {
      if (r.ok) grantedCounts[r.cardId] = (grantedCounts[r.cardId] || 0) + 1;
    }
    for (const [cardId, n] of Object.entries(grantedCounts)) {
      G.ownedCards[cardId] = (G.ownedCards[cardId] || 0) + n;
      await supabaseClient.from('drill_player_cards')
        .upsert({ user_id: G.userId, card_id: cardId, quantity: G.ownedCards[cardId] });
    }

    const successCount = results.filter(r => r.ok).length;
    const failCount = count - successCount;
    if (successCount > 0) log(`🔥 錬金窯: ${successCount}件のカードを生成！`);
    if (failCount > 0) log(`⚠️ ${failCount}回は対応するカードが未登録のため生成されませんでした`);

    const resultCardsHtml = results.filter(r => r.ok).map(r => miniCardGridItemHtml(r.cardId)).join('');

    openModal(`
      <div class="modal-title">🔥 錬成完了！（${successCount}/${count}）</div>
      <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:12px;">${resultCardsHtml}</div>
      ${failCount > 0 ? `<div style="font-size:.72rem;opacity:.5;margin-bottom:10px;">※ 未登録の組み合わせが${failCount}回あり、素材のみ消費されカードは生成されませんでした</div>` : ''}
      <button class="btn-modal-action" style="width:100%;margin-bottom:6px;" onclick="showAlchemy()">🔥 もう一度錬成</button>
      <button class="btn-modal-close" onclick="closeModal()">閉じる</button>
    `);
  } finally {
    _alchemyBusy = false;
  }
}

// ============================================================
// リュックモーダル
// ============================================================

function showInventory(tab = 'bag_mats') {
  let topTab = tab.startsWith('bag_') ? 'bag' : tab.startsWith('wh_') ? 'wh' : 'perm';
  const underground = G.py > 0;
  // 倉庫は地上でのみ利用可能（探索中に開けるのは不自然なため）
  if (topTab === 'wh' && underground) { topTab = 'bag'; tab = 'bag_mats'; }
  const isBag = topTab === 'bag';
  const innerTab = tab.slice(tab.indexOf('_') + 1);

  const topTabBtn = (s, label) => {
    const active = topTab === s;
    return `<button onclick="showInventory('${s === 'perm' ? 'perm_list' : s + '_mats'}')"
      style="flex:1;padding:6px 0;border:none;border-bottom:2px solid ${active?'rgba(255,200,80,.9)':'transparent'};
             background:none;color:${active?'rgba(255,200,80,.9)':'rgba(255,255,255,.55)'};
             font-size:.82rem;cursor:pointer;">${label}</button>`;
  };

  const topTabBar = `<div style="display:flex;border-bottom:1px solid rgba(255,255,255,.15);margin-bottom:12px;">
    ${topTabBtn('bag','🎒 リュック')}
    ${underground ? '' : topTabBtn('wh','🏪 倉庫')}
    ${topTabBtn('perm','🔑 永続')}
  </div>`;

  const subBtn = (prefix, t, label) =>
    `<button onclick="showInventory('${prefix}_${t}')"
      style="flex:1;padding:5px 0;border:none;border-radius:8px;font-size:.78rem;cursor:pointer;
             background:${innerTab===t?'#d4a853':'rgba(255,255,255,.1)'};color:#fff;">${label}</button>`;

  let content = '';
  let footer = '';

  if (topTab === 'perm') {
    const rows = Object.entries(PERMITS).map(([id, def]) => {
      const owned = G.permits.has(id);
      return `<div class="modal-row">
        <div>
          <div class="modal-row-label">${escHtml(def.name)}</div>
          <div class="modal-row-sub">${def.yMin}m以深での採掘に必要</div>
        </div>
        <span style="font-size:.82rem;font-weight:700;color:${owned ? '#6bde9b' : 'rgba(255,255,255,.35)'};">
          ${owned ? '✅ 所持' : '⬜ 未所持'}
        </span>
      </div>`;
    }).join('');
    content = `<div class="info-box" style="margin-bottom:10px;">一度入手すると永続的に有効です。リュック・倉庫を圧迫せず、持ち出す必要もありません。</div>${rows}`;

  } else if (isBag) {
    const w = bpWeight();
    const wPct = Math.min(100, Math.round((w / G.maxBpWeight) * 100));
    const wColor = wPct >= 100 ? '#ff5555' : wPct > 70 ? '#ffc107' : '#6bde9b';
    const weightBar = `<div style="margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;font-size:.78rem;margin-bottom:4px;">
        <span style="opacity:.7;">容量</span>
        <span style="color:${wColor};font-weight:700;">${w} / ${G.maxBpWeight}</span>
      </div>
      <div style="height:6px;background:rgba(255,255,255,.15);border-radius:3px;overflow:hidden;">
        <div style="width:${wPct}%;height:100%;background:${wColor};border-radius:3px;"></div>
      </div>
    </div>`;
    const subTabBar = `<div style="display:flex;gap:6px;margin-bottom:10px;">
      ${subBtn('bag','mats','📦 素材')}
      ${subBtn('bag','items','💊 アイテム')}
    </div>`;
    let body = '';
    if (innerTab === 'mats') {
      const mats = Object.entries(G.backpack).filter(([id, v]) => v > 0 && isMaterial(id));
      body = mats.length === 0
        ? `<div style="font-size:.85rem;color:rgba(255,255,255,.5);padding:10px 0;">素材なし</div>`
        : mats.map(([item, qty]) => {
            const dropBtn = underground ? `<button class="btn-modal-action" style="background:rgba(200,60,60,.7);font-size:.72rem;padding:4px 10px;" onclick="showDiscardItem('${item}',${qty})">落とす</button>` : '';
            return `<div class="modal-row">
              <span class="modal-row-label">${getItemName(item)}</span>
              <div style="display:flex;align-items:center;gap:6px;"><span>×${qty}</span>${dropBtn}</div>
            </div>`;
          }).join('');
    } else {
      const gameItems = Object.entries(G.backpack).filter(([id, v]) => v > 0 && !isMaterial(id));
      body = gameItems.length === 0
        ? `<div style="font-size:.85rem;color:rgba(255,255,255,.5);padding:10px 0;">アイテムなし</div>`
        : gameItems.map(([id, qty]) => {
            const def = ITEMS[id] ?? {};
            const img = def.imageUrl ? `<img src="${escHtml(def.imageUrl)}" style="width:24px;height:24px;object-fit:contain;vertical-align:middle;margin-right:4px;">` : '';
            const useBtn = underground ? `<button class="btn-modal-action" style="font-size:.72rem;padding:4px 10px;" onclick="useItem('${id}')">使用</button>` : '';
            const depositBtn = !underground ? `<button class="btn-modal-action" style="font-size:.72rem;padding:4px 10px;background:rgba(80,180,120,.7);" onclick="depositItem('${id}')">倉庫へ</button>` : '';
            const dropBtn = underground ? `<button class="btn-modal-action" style="font-size:.72rem;padding:4px 10px;background:rgba(200,60,60,.7);" onclick="showDiscardItem('${id}',${qty},'items')">落とす</button>` : '';
            return `<div class="modal-row">
              <div>
                <div class="modal-row-label">${img}${escHtml(def.name || id)}</div>
                ${def.effectText ? `<div class="modal-row-sub">${escHtml(def.effectText)}</div>` : ''}
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <span>×${qty}</span>${useBtn}${depositBtn}${dropBtn}
              </div>
            </div>`;
          }).join('');
    }
    if (!underground) {
      footer = `<button class="btn-modal-action" style="width:100%;margin-top:10px;" onclick="returnSurface(false)">📦 素材を倉庫に確定</button>`;
    } else if ((G.backpack['return_stone'] || 0) > 0) {
      footer = `<button class="btn-modal-action" style="width:100%;margin-top:10px;" onclick="useItem('return_stone')">🪨 帰還石で帰還</button>`;
    }
    content = weightBar + subTabBar + `<div style="min-height:160px;">${body}</div>`;

  } else {
    const mats = Object.entries(G.inventory)
      .filter(([id, v]) => v > 0 && isMaterial(id))
      .sort((a, b) => {
        const order = ['gold','silver','iron','copper','stone','dirt'];
        return (order.indexOf(a[0]) === -1 ? 99 : order.indexOf(a[0])) -
               (order.indexOf(b[0]) === -1 ? 99 : order.indexOf(b[0]));
      });
    const subTabBar = `<div style="display:flex;gap:6px;margin-bottom:10px;">
      ${subBtn('wh','mats','📦 素材')}
      ${subBtn('wh','items','💊 アイテム')}
    </div>`;
    let body = '';
    if (innerTab === 'items') {
      const invItems = Object.entries(G.inventory).filter(([id, v]) => v > 0 && !isMaterial(id));
      body = invItems.length === 0
        ? `<div style="font-size:.85rem;opacity:.5;padding:14px 0;text-align:center;">アイテムがありません</div>`
        : invItems.map(([id, qty]) => {
            const def = ITEMS[id] ?? {};
            const img = def.imageUrl ? `<img src="${escHtml(def.imageUrl)}" style="width:24px;height:24px;object-fit:contain;vertical-align:middle;margin-right:4px;">` : '';
            return `<div class="modal-row">
              <div>
                <div class="modal-row-label">${img}${escHtml(def.name || id)}</div>
                ${def.effectText ? `<div class="modal-row-sub">${escHtml(def.effectText)}</div>` : ''}
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <span>×${qty}</span>
                <button class="btn-modal-action" style="font-size:.72rem;padding:4px 10px;" onclick="showWithdrawDialog('${id}',${qty})">取り出す</button>
              </div>
            </div>`;
          }).join('');
    } else {
      body = mats.length === 0
        ? `<div style="font-size:.85rem;opacity:.5;padding:14px 0;text-align:center;">素材がありません</div>`
        : mats.map(([item, qty]) => {
            const price = SELL_PRICES[item];
            const valStr = price ? `<span style="font-size:.72rem;color:rgba(255,200,80,.8);">💰${price}G/個</span>` : '';
            return `<div class="modal-row">
              <div><div class="modal-row-label">${MATS[item]?.name || item}</div>${valStr}</div>
              <div style="font-size:.95rem;font-weight:700;">×${qty}</div>
            </div>`;
          }).join('');
    }
    content = subTabBar + `<div style="min-height:160px;">${body}</div>`;
  }

  const html = `<div class="modal-title">📦 アイテム</div>
    ${topTabBar}
    ${content}
    ${footer}
    <button class="btn-modal-close" onclick="closeModal()">閉じる</button>`;
  openModal(html);
}

function showBag(tab = 'mats') { showInventory('bag_' + tab); }

function showBagFullModal() {
  if (!_pendingMaterial) return;
  const { mat } = _pendingMaterial;
  const matName = escHtml(MATS[mat]?.name || mat);
  const bpEntries = Object.entries(G.backpack).filter(([, v]) => v > 0);

  const itemsHtml = bpEntries.map(([id, qty]) => {
    const name = escHtml(getItemName(id));
    const w = itemWeight(id);
    return `<div class="modal-row">
      <div>
        <div class="modal-row-label">${name}</div>
        <div class="modal-row-sub">×${qty}　重量${w}/個</div>
      </div>
      <button class="btn-modal-action" style="background:rgba(200,60,60,.7);font-size:.72rem;padding:4px 10px;flex-shrink:0;"
        onclick="discardForPendingMat('${id}')">1個落とす</button>
    </div>`;
  }).join('');

  openModal(`
    <div class="modal-title">⚠️ リュックが満杯</div>
    <div style="font-size:.84rem;margin-bottom:12px;line-height:1.6;">
      <strong>${matName}</strong>を採掘しましたが、リュックに空きがありません。<br>
      アイテムを1個落として受け取りますか？
    </div>
    ${itemsHtml || '<div style="opacity:.5;font-size:.82rem;">リュックに何もありません</div>'}
    <button class="btn-modal-close" style="width:100%;margin-top:10px;background:rgba(100,100,100,.4);"
      onclick="dropPendingMaterial()">落とさず閉じる（素材を足元にドロップ）</button>
  `);
}

async function discardForPendingMat(id) {
  if (!_pendingMaterial) { closeModal(); return; }
  const { mat, x, y } = _pendingMaterial;

  const newQty = Math.max(0, (G.backpack[id] || 0) - 1);
  G.backpack[id] = newQty;
  await saveBpItem(id, newQty);
  await dropAtCurrentPos([{ item_id: id, quantity: 1 }]);
  log(`📦 ${getItemName(id)} ×1 を落とした`);

  const qty = matDropQty(mat);
  if (bpWeight() + itemWeight(mat) * qty <= G.maxBpWeight) {
    _pendingMaterial = null;
    G.backpack[mat] = (G.backpack[mat] || 0) + qty;
    await saveBpItem(mat, G.backpack[mat]);
    log(`✅ ${MATS[mat].name}を採掘${qty > 1 ? ` ×${qty}` : ''}`);
    closeModal();
    render();
    await triggerBlockEvent(x, y);
  } else {
    showBagFullModal();
  }
}

async function dropPendingMaterial() {
  if (!_pendingMaterial) { closeModal(); return; }
  const { mat, x, y } = _pendingMaterial;
  _pendingMaterial = null;
  const qty = matDropQty(mat);
  await dropAtCurrentPos([{ item_id: mat, quantity: qty }]);
  log(`📦 ${MATS[mat]?.name || mat} ×${qty} を足元に落とした`);
  closeModal();
  renderMap();
  await triggerBlockEvent(x, y);
}

// 足元にアイテムをドロップする共通ヘルパー
async function dropAtCurrentPos(itemsToAdd) {
  const dkey = `${G.px},${G.py}`;
  const existing = (G.droppedItems.get(dkey) || []).find(d => !isDropLocked(d) && d.cause_of_death !== 'treasure');
  if (existing) {
    const merged = [...existing.items];
    for (const { item_id, quantity } of itemsToAdd) {
      const idx = merged.findIndex(i => i.item_id === item_id);
      if (idx >= 0) merged[idx] = { item_id, quantity: merged[idx].quantity + quantity };
      else merged.push({ item_id, quantity });
    }
    await supabaseClient.from('drill_dropped_items').update({ items: merged }).eq('id', existing.id);
    existing.items = merged;
  } else {
    const { data: drop } = await supabaseClient.from('drill_dropped_items').insert({
      map_date: G.mapDate, pos_x: G.px, pos_y: G.py,
      dropper_user_id: G.userId,
      dropper_name: G.displayName || '名無し',
      cause_of_death: '投棄',
      items: itemsToAdd,
    }).select().single();
    if (drop) {
      if (!G.droppedItems.has(dkey)) G.droppedItems.set(dkey, []);
      G.droppedItems.get(dkey).push({
        id: drop.id, items: itemsToAdd,
        dropper_name: G.displayName || '名無し',
        cause_of_death: '投棄',
        dropped_at: drop.dropped_at,
        locked_by: null, locked_until: null,
      });
    }
  }
}

function showDiscardItem(itemId, maxQty, backTab = 'mats') {
  const name = escHtml(getItemName(itemId));
  openModal(`
    <div class="modal-title">📦 ${name}を落とす</div>
    <div style="font-size:.83rem;opacity:.65;margin-bottom:14px;line-height:1.6;">現在の場所に落とします。<br>他のプレイヤーが拾えます。</div>
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;">
      <span style="flex:1;font-size:.9rem;">${name}</span>
      <input id="discard-qty" type="number" min="1" max="${maxQty}" value="1"
        style="width:72px;padding:5px 8px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.25);border-radius:6px;color:#fff;font-size:.9rem;text-align:center;">
      <span style="opacity:.5;font-size:.82rem;">/ ${maxQty}</span>
    </div>
    <button class="btn-modal-action" style="width:100%;background:rgba(210,50,50,.75);" onclick="doDiscardItem('${escHtml(itemId)}',${maxQty},'${backTab}')">📦 落とす</button>
    <button class="btn-modal-close" onclick="showBag('${backTab}')">← 戻る</button>
  `);
}

async function doDiscardItem(itemId, maxQty, backTab = 'mats') {
  const input = document.getElementById('discard-qty');
  const qty = input ? Math.min(maxQty, Math.max(1, parseInt(input.value, 10) || 1)) : 1;
  const actual = Math.min(qty, G.backpack[itemId] || 0);
  if (actual <= 0) { showBag(backTab); return; }

  G.backpack[itemId] = (G.backpack[itemId] || 0) - actual;
  await saveBpItem(itemId, G.backpack[itemId]);
  await dropAtCurrentPos([{ item_id: itemId, quantity: actual }]);

  log(`📦 ${getItemName(itemId)} ×${actual} を落とした`);
  renderSide(); renderMap();
  showBag(backTab);
}

async function dropDrillAtCurrentPos(items) {
  const { data: drop } = await supabaseClient.from('drill_dropped_items').insert({
    map_date: G.mapDate, pos_x: G.px, pos_y: G.py,
    dropper_user_id: G.userId,
    dropper_name: G.displayName || '名無し',
    cause_of_death: '投棄',
    items,
  }).select().single();
  if (drop) {
    const dkey = `${G.px},${G.py}`;
    if (!G.droppedItems.has(dkey)) G.droppedItems.set(dkey, []);
    G.droppedItems.get(dkey).push({
      id: drop.id, items,
      dropper_name: G.displayName || '名無し',
      cause_of_death: '投棄',
      dropped_at: drop.dropped_at,
      locked_by: null, locked_until: null,
    });
  }
}

async function dropDrillFromWarehouse(rowId) {
  const d = G.drills.find(x => x.id === rowId);
  if (!d) return;
  if (d.drill_id === 'beginner') { log('⚠️ 初心者ドリルは落とせません'); return; }
  if (d.id === G.equippedDrillRowId) { log('⚠️ 装備中のドリルは落とせません'); return; }
  await supabaseClient.from('drill_player_drills').delete().eq('id', rowId);
  G.drills = G.drills.filter(x => x.id !== rowId);
  const dur = d.durability ?? DRILLS[d.drill_id]?.dur;
  await dropDrillAtCurrentPos([{ item_id: d.drill_id, quantity: 1, durability: dur }]);
  log(`📦 ${DRILLS[d.drill_id]?.name || d.drill_id} を落とした`);
  renderSide(); renderMap();
  showWarehouse('drills');
}

// ============================================================
// ドリル管理
// ============================================================

function showDrills() {
  let html = `<div class="modal-title">⛏️ ドリル管理</div>`;

  if (G.drills.length === 0) {
    html += `<div style="font-size:.85rem;opacity:.5;padding:8px 0;">ドリルがありません</div>`;
  } else {
    for (const d of G.drills) {
      const info = DRILLS[d.drill_id] || {};
      const isEquipped = d.id === G.equippedDrillRowId;
      const durStr = d.durability === null ? '∞' : d.durability;
      html += `<div class="modal-row">
        <div>
          <div class="modal-row-label">${info.name || d.drill_id}${isEquipped ? ' ✅' : ''}</div>
          <div class="modal-row-sub">威力: ${info.power ?? '-'} / 耐久: ${durStr}</div>
        </div>
        ${isEquipped
          ? `<span style="font-size:.75rem;opacity:.5;">装備中</span>`
          : `<div style="display:flex;gap:6px;">
               <button class="btn-modal-action" onclick="equipDrill('${d.id}').then(showDrills)">装備</button>
               ${G.py > 0 && d.drill_id !== 'beginner' ? `<button class="btn-modal-action" style="background:rgba(200,60,60,.7);" onclick="dropDrillFromWarehouse('${d.id}')">落とす</button>` : ''}
             </div>`}
      </div>`;
    }
  }
  html += `<button class="btn-modal-close" onclick="closeModal()">閉じる</button>`;
  openModal(html);
}

function showDrillDetail(rowId) {
  const d = G.drills.find(x => x.id === rowId);
  if (!d) return;
  const def = DRILLS[d.drill_id] || {};
  const isEquipped = d.id === G.equippedDrillRowId;
  const durMax = def.dur ?? null;
  const durVal = d.durability ?? durMax;
  const durPct = durMax ? Math.max(0, Math.round((durVal / durMax) * 100)) : null;
  const durColor = durPct === null ? '#aaa' : durPct > 50 ? '#4caf50' : durPct > 20 ? '#ff9800' : '#f44336';
  const durDisp = durVal === null ? '∞' : `${durVal} / ${durMax}`;
  const durBar = durMax
    ? `<div style="margin-top:6px;height:8px;background:rgba(255,255,255,.15);border-radius:4px;overflow:hidden;">
         <div style="height:100%;width:${durPct}%;background:${durColor};border-radius:4px;transition:width .3s;"></div>
       </div>`
    : '';
  const html = `<div class="modal-title">⛏️ ${escHtml(def.name || d.drill_id)}</div>
    <div style="display:flex;flex-direction:column;gap:12px;margin-bottom:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="opacity:.7;font-size:.85rem;">発掘力</span>
        <span style="font-size:1.1rem;font-weight:700;color:#f0c060;">${def.power ?? '?'}</span>
      </div>
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="opacity:.7;font-size:.85rem;">耐久値</span>
          <span style="font-size:1rem;font-weight:700;color:${durColor};">${durDisp}</span>
        </div>
        ${durBar}
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="opacity:.7;font-size:.85rem;">状態</span>
        <span style="font-size:.85rem;">${isEquipped ? '<span style="color:#d4a853;">装備中</span>' : '未装備'}</span>
      </div>
    </div>
    <div style="display:flex;gap:8px;">
      ${isEquipped ? '' : `<button class="btn-modal-action" style="flex:1;" onclick="equipDrill('${rowId}').then(()=>showWarehouse('drills'))">装備する</button>`}
      <button class="btn-modal-close" style="flex:1;" onclick="showWarehouse('drills')">戻る</button>
    </div>`;
  openModal(html);
}

async function equipDrill(rowId) {
  const d = G.drills.find(x => x.id === rowId);
  if (!d) return;

  await supabaseClient.from('drill_player_drills')
    .update({ equipped: false }).eq('user_id', G.userId);
  await supabaseClient.from('drill_player_drills')
    .update({ equipped: true }).eq('id', rowId);

  G.drills.forEach(x => { x.equipped = (x.id === rowId); });
  G.equippedDrillRowId = rowId;
  G.equippedDrillId = d.drill_id;
  G.drillDur = d.durability;

  log(`⛏️ ${DRILLS[d.drill_id]?.name || d.drill_id} を装備`);
  renderSide();
}

// ============================================================
// アイテムモーダル（モバイル統合UI）
// ============================================================

function showItems() {
  let html = `<div class="modal-title">⚙️ 装備</div>`;

  // ── ドリル ──
  html += `<div class="items-section-label">⛏️ ドリル</div>`;
  if (G.drills.length === 0) {
    html += `<div style="font-size:.85rem;opacity:.5;padding:6px 0;">ドリルがありません</div>`;
  } else {
    for (const d of G.drills) {
      const info = DRILLS[d.drill_id] || {};
      const isEq  = d.id === G.equippedDrillRowId;
      const dur   = d.durability === null ? '∞' : d.durability;
      html += `<div class="modal-row">
        <div>
          <div class="modal-row-label">${info.name || d.drill_id}${isEq ? ' ✅' : ''}</div>
          <div class="modal-row-sub">威力: ${info.power ?? '-'} ／ 耐久: ${dur}</div>
        </div>
        ${isEq
          ? `<span style="font-size:.75rem;opacity:.5;">装備中</span>`
          : `<div style="display:flex;gap:6px;">
               <button class="btn-modal-action" onclick="equipDrill('${d.id}').then(showItems)">装備</button>
               ${G.py > 0 && d.drill_id !== 'beginner' ? `<button class="btn-modal-action" style="background:rgba(200,60,60,.7);" onclick="dropDrillFromWarehouse('${d.id}')">落とす</button>` : ''}
             </div>`}
      </div>`;
    }
  }

  html += `<button class="btn-modal-close" onclick="closeModal()">閉じる</button>`;
  openModal(html);
}

// ============================================================
// ログモーダル（モバイル用）
// ============================================================

function showLogModal() {
  const rows = G.logs.length === 0
    ? `<div style="font-size:.82rem;opacity:.45;">ログはまだありません</div>`
    : G.logs.map(l => `<div class="log-modal-row">${l}</div>`).join('');

  openModal(`
    <div class="modal-title">📜 ログ</div>
    <div style="max-height:62vh;overflow-y:auto;">${rows}</div>
    <button class="btn-modal-close" onclick="closeModal()">閉じる</button>
  `);
}

// ============================================================
// 素材売却
// ============================================================

function showSell() { showShop('sell'); }

function setSellMax(itemId, maxQty) {
  const input = document.getElementById(`sell-qty-${itemId}`);
  if (input) { input.value = maxQty; updateSellTotal(); }
}

function updateSellTotal() {
  let total = 0;
  document.querySelectorAll('[id^="sell-qty-"]').forEach(input => {
    const itemId = input.id.slice(9); // 'sell-qty-'.length = 9
    const qty = Math.min(G.inventory[itemId] || 0, Math.max(0, parseInt(input.value, 10) || 0));
    total += qty * (SELL_PRICES[itemId] || 0);
  });
  const disp = document.getElementById('sell-total-disp');
  if (disp) disp.textContent = `${total.toLocaleString()}G`;
  const btn = document.getElementById('sell-go-btn');
  if (btn) {
    btn.disabled = total <= 0;
    btn.style.opacity = total > 0 ? '1' : '.35';
    btn.style.cursor = total > 0 ? 'pointer' : 'default';
  }
}

function showSellConfirm() {
  const toSell = [];
  let total = 0;
  document.querySelectorAll('[id^="sell-qty-"]').forEach(input => {
    const itemId = input.id.slice(9);
    const maxQty = G.inventory[itemId] || 0;
    const qty = Math.min(maxQty, Math.max(0, parseInt(input.value, 10) || 0));
    if (qty > 0) {
      toSell.push({ item: itemId, qty, price: SELL_PRICES[itemId] || 0 });
      total += qty * (SELL_PRICES[itemId] || 0);
    }
  });
  if (toSell.length === 0 || total <= 0) return;
  _pendingSell = toSell;

  const rows = toSell.map(({ item, qty, price }) =>
    `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.06);">
      <span style="font-size:.85rem;">${MATS[item]?.name || item} ×${qty}</span>
      <span style="font-size:.85rem;color:#d4a853;">${(price * qty).toLocaleString()}G</span>
    </div>`
  ).join('');

  openModal(`
    <div class="modal-title">💰 売却確認</div>
    <div style="max-height:36vh;overflow-y:auto;margin-bottom:12px;">${rows}</div>
    <div style="padding:12px 14px;background:rgba(212,168,83,.12);border:1px solid rgba(212,168,83,.4);border-radius:10px;margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <span style="font-size:.85rem;opacity:.8;">受取金額</span>
        <span style="font-size:1.25rem;font-weight:700;color:#d4a853;">💰 ${total.toLocaleString()}G</span>
      </div>
      <div style="font-size:.75rem;color:rgba(255,160,60,.9);">⚠️ この操作は取り消せません</div>
    </div>
    <button class="btn-modal-action" style="width:100%;margin-bottom:8px;font-size:.95rem;padding:11px;" onclick="doSellAll()">✅ 確認して売却</button>
    <button class="btn-modal-close" onclick="showSell()">← キャンセルして戻る</button>
  `);
}

async function doSellAll() {
  const toSell = _pendingSell;
  _pendingSell = null;
  if (!toSell || toSell.length === 0) return;
  closeModal();

  let totalEarned = 0;
  for (const { item, qty } of toSell) {
    const price = SELL_PRICES[item];
    if (!price) continue;
    const actual = Math.min(qty, G.inventory[item] || 0);
    if (actual <= 0) continue;
    await upsertInv(item, -actual);
    totalEarned += price * actual;
    log(`💰 ${MATS[item]?.name || item} ×${actual} → ${(price * actual).toLocaleString()}G`);
  }
  if (totalEarned > 0) {
    G.drillGold += totalEarned;
    await supabaseClient.from('profiles').update({ drill_gold: G.drillGold }).eq('discord_user_id', G.discordId);
    log(`💰 合計 ${totalEarned.toLocaleString()}G 受け取り（所持金: ${G.drillGold.toLocaleString()}G）`);
  }
  renderSide();
  showSell();
}

// ============================================================
// 倉庫
// ============================================================

function showWarehouse(tab = 'mats') { showInventory('wh_' + tab); }

// ============================================================
// イベント・落下アイテムUI
// ============================================================

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
}

// カードID末尾のランク文字を返す (sword_stone_d → 'd', attack → null)
function rankFromId(cardId) {
  return cardId?.match(/_([dcbas])$/)?.[1] ?? null;
}

// ランクバッジ HTML（position:absolute で左上に表示）
function rankBadgeHtml(rank) {
  if (!rank) return '';
  return `<div class="rank-badge rank-badge-${rank}">${rank.toUpperCase()}</div>`;
}

// メモリの円形アイコン表示（編成画面と同じ見た目。戦利品・戦闘勝利画面用）
function memoryCircleHtml(memoryId, size = 64) {
  const def = MEMORIES[memoryId] || {};
  const rank = (def.rarity ?? '').toLowerCase();
  const visual = def.imageUrl
    ? `<img src="${escHtml(def.imageUrl)}" style="width:100%;height:100%;object-fit:cover;">`
    : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:${Math.round(size*0.42)}px;">${escHtml(def.icon || '🧠')}</div>`;
  return `
    <div style="position:relative;width:${size}px;height:${size}px;flex-shrink:0;">
      ${rankBadgeHtml(rank)}
      <div style="width:100%;height:100%;border-radius:50%;overflow:hidden;background:linear-gradient(160deg,#1e3f72 0%,#0d2040 100%);border:2px solid rgba(255,255,255,.2);">
        ${visual}
      </div>
    </div>`;
}

function showEventModal(icon, body, afterClose) {
  const inner = document.getElementById('modal-inner');
  if (!inner) return;
  inner.innerHTML = `
    <div style="text-align:center;padding:20px 0 18px;">
      <div style="font-size:3.5rem;margin-bottom:14px;">${icon}</div>
      <div style="font-size:.95rem;line-height:1.75;">${body}</div>
    </div>
    <button class="btn-modal-close" id="ev-ok-btn" disabled style="opacity:.35;cursor:default;">OK</button>`;
  const overlay = document.getElementById('modal-overlay');
  overlay.style.display = 'flex';
  overlay.dataset.eventModal = '1';
  // 誤タップ防止：一定時間後にのみOKを有効化
  setTimeout(() => {
    const btn = document.getElementById('ev-ok-btn');
    if (!btn) return;
    btn.disabled = false;
    btn.style.opacity = '';
    btn.style.cursor = '';
    btn.addEventListener('click', () => {
      overlay.dataset.eventModal = '';
      closeModal();
      if (afterClose) afterClose();
    }, { once: true });
  }, 800);
}

let _currentDrop = null;
let _pendingSell = null;
let _lockedDropId = null;

function isDropLocked(drop) {
  if (!drop.locked_by || drop.locked_by === G.userId) return false;
  return drop.locked_until && new Date(drop.locked_until) > new Date();
}

async function acquireDropLock(dropId) {
  const { data } = await supabaseClient.rpc('try_lock_drop', {
    p_drop_id: dropId, p_user_id: G.userId,
  });
  if (data) _lockedDropId = dropId;
  return !!data;
}

async function releaseDropLock() {
  if (!_lockedDropId) return;
  const id = _lockedDropId;
  _lockedDropId = null;
  await supabaseClient.rpc('release_drop_lock', { p_drop_id: id, p_user_id: G.userId });
}

function showDropModal(x, y, drop) {
  _currentDrop = { x, y, drop };
  const at = drop.dropped_at ? new Date(drop.dropped_at) : null;
  const dateStr = at
    ? `${at.getMonth()+1}月${at.getDate()}日 ${String(at.getHours()).padStart(2,'0')}:${String(at.getMinutes()).padStart(2,'0')}`
    : '';

  const itemRows = (drop.items || []).map((item, i) => {
    const name = ITEM_NAMES[item.item_id] || item.item_id;
    return `<div class="modal-row" style="align-items:center;gap:8px;">
      <div style="flex:1;">
        <div class="modal-row-label">${escHtml(name)}</div>
        <div class="modal-row-sub">${item.quantity}個</div>
      </div>
      <input type="number" id="dc-qty-${i}" min="0" max="${item.quantity}" value="${item.quantity}"
        style="width:72px;padding:4px 6px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.22);
               border-radius:6px;color:#fff;font-size:.85rem;text-align:right;">
    </div>`;
  }).join('');

  const isTreasure = drop.cause_of_death === 'treasure';
  const isDiscard  = drop.cause_of_death === '投棄';
  const modalTitle = isTreasure
    ? `🎁 ${escHtml(drop.dropper_name || '宝箱')}の中身`
    : isDiscard
      ? `📦 ${escHtml(drop.dropper_name || '???')}が落としたアイテム`
      : `📦 ${escHtml(drop.dropper_name || '???')}のリュックサック`;
  const subInfo = isTreasure
    ? ''
    : isDiscard
      ? `<div style="font-size:.75rem;opacity:.6;margin-bottom:14px;">${escHtml(dateStr)}</div>`
      : `<div style="font-size:.75rem;opacity:.6;margin-bottom:14px;">死亡 ${escHtml(dateStr)}&ensp;死因 ${escHtml(drop.cause_of_death || '不明')}</div>`;

  openModal(`
    <div class="modal-title">${modalTitle}</div>
    ${subInfo}
    <div style="font-size:.78rem;font-weight:600;opacity:.55;margin-bottom:8px;">持ち物</div>
    <div style="max-height:38vh;overflow-y:auto;">${itemRows}</div>
    <div style="display:flex;gap:8px;margin-top:14px;">
      <button class="btn-modal-action" style="flex:1;" onclick="takeSelected()">選択した分をとる</button>
      <button class="btn-modal-action" style="flex:1;" onclick="takeAll()">全部取る</button>
    </div>
    <button class="btn-modal-close" style="margin-top:8px;" onclick="closeModal()">閉じる</button>
  `);
}

async function takeSelected() {
  if (!_currentDrop) return;
  const { x, y, drop } = _currentDrop;
  const toCollect = (drop.items || [])
    .map((item, i) => ({
      item_id: item.item_id,
      quantity: Math.min(Math.max(0, parseInt(document.getElementById(`dc-qty-${i}`)?.value || '0')), item.quantity),
    }))
    .filter(i => i.quantity > 0);
  if (toCollect.length === 0) { closeModal(); _currentDrop = null; return; }
  await doDropCollect(x, y, drop, toCollect);
}

async function takeAll() {
  if (!_currentDrop) return;
  const { x, y, drop } = _currentDrop;
  await doDropCollect(x, y, drop, (drop.items || []).map(i => ({ ...i })));
}

async function doDropCollect(x, y, drop, toCollect) {
  // ロックは collect RPC まで保持する：先に _lockedDropId をクリアして
  // closeModal() 内の releaseDropLock() を無効化（解放は RPC 側で行われる）
  const heldLockId = _lockedDropId;
  _lockedDropId = null;
  closeModal();
  _currentDrop = null;

  // ドリルと通常アイテムを分離（ドリルは容量制限なしでdrill_player_drillsへ）
  const drillItems = toCollect.filter(i => DRILLS[i.item_id]);
  const regularItems = toCollect.filter(i => !DRILLS[i.item_id]);

  // 容量チェック：通常アイテムのみ
  let cap = G.maxBpWeight - bpWeight();
  const fitted = [];
  for (const item of regularItems) {
    const w = itemWeight(item.item_id);
    const canTake = w > 0 ? Math.min(item.quantity, Math.floor(cap / w)) : item.quantity;
    if (canTake > 0) { fitted.push({ ...item, quantity: canTake }); cap -= w * canTake; }
  }
  if (fitted.length === 0 && drillItems.length === 0) {
    log('⚠️ リュックが満杯で回収できません');
    if (heldLockId) await supabaseClient.rpc('release_drop_lock', { p_drop_id: heldLockId, p_user_id: G.userId });
    renderSide();
    return;
  }
  const skipped = regularItems.reduce((s, i) => s + i.quantity, 0) - fitted.reduce((s, i) => s + i.quantity, 0);
  if (skipped > 0) log(`⚠️ 容量不足で ${skipped} 個は回収できませんでした`);

  // DB側で原子的に回収（他プレイヤーと競合しても実際に取れた分だけが返る）
  // ロックはRPC内で解決される（更新時はクリア、全回収時は行ごと削除）
  const want = [...fitted, ...drillItems].map(i => ({ item_id: i.item_id, quantity: i.quantity }));
  const { data: res, error } = await supabaseClient.rpc('collect_drop_items', {
    p_drop_id: drop.id, p_user_id: G.userId, p_items: want,
  });
  if (error || !res) {
    log('⚠️ 回収に失敗しました');
    await supabaseClient.rpc('release_drop_lock', { p_drop_id: drop.id, p_user_id: G.userId });
    renderSide();
    return;
  }

  const taken = res.taken || [];
  const remaining = res.remaining || [];

  // ローカルキャッシュをDBの結果で更新
  const key = `${x},${y}`;
  const list = G.droppedItems.get(key);
  if (res.deleted) {
    if (list) {
      const idx = list.findIndex(d => d.id === drop.id);
      if (idx >= 0) list.splice(idx, 1);
      if (list.length === 0) G.droppedItems.delete(key);
    }
  } else if (list) {
    const d = list.find(d => d.id === drop.id);
    if (d) { d.items = remaining; d.locked_by = null; d.locked_until = null; }
  }

  if (taken.length === 0) {
    log('⚠️ 落とし物は先に他のプレイヤーに回収されました');
    renderSide(); renderMap();
    return;
  }

  // 実際に取れた分だけを加算
  const takenDrills  = taken.filter(i => DRILLS[i.item_id]);
  const takenRegular = taken.filter(i => !DRILLS[i.item_id]);

  for (const { item_id, quantity } of takenRegular) {
    G.backpack[item_id] = (G.backpack[item_id] || 0) + quantity;
    await saveBpItem(item_id, G.backpack[item_id]);
  }

  // ドリル回収：drill_player_drillsに追加（耐久値を保持）。今回の探索で拾った分は
  // is_loot=true の「戦利品」扱いとし、地上帰還まで確定しない（死亡でその場に落とす）
  for (const { item_id, quantity, durability } of takenDrills) {
    const def = DRILLS[item_id] || {};
    for (let i = 0; i < quantity; i++) {
      const { data: nd } = await supabaseClient.from('drill_player_drills').insert({
        user_id: G.userId, drill_id: item_id,
        durability: durability ?? def.dur,
        equipped: false,
        is_loot: true,
      }).select().single();
      if (nd) { G.drills.push(nd); G.lootDrills.push(nd); }
    }
  }

  const names = taken.map(i => `${DRILLS[i.item_id]?.name || ITEM_NAMES[i.item_id] || i.item_id}×${i.quantity}`).join(', ');
  log(`📦 落とし物を回収！ ${names}`);
  renderSide(); renderMap();

  const nextDrops = G.droppedItems.get(key);
  if (nextDrops && nextDrops.length > 0) showDropModal(x, y, nextDrops[0]);
}

// ============================================================
// 戦闘システム
// ============================================================

function buildPlayerDeck() {
  return [...G.playerDeckSlots].filter(id => CARDS[id]);
}

function shuffleArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function drawCombatCards(n = 3) {
  const toDraw = Math.max(0, n - C.hand.length); // 手札がすでにある分は引かない
  for (let i = 0; i < toDraw; i++) {
    if (C.deck.length === 0) {
      if (C.discard.length === 0) break;
      C.deck = shuffleArray(C.discard);
      C.discard = [];
    }
    C.hand.push(C.deck.pop());
  }
}

function getMonsterNextAction() {
  const acts = C.monster?.actions;
  if (!acts || acts.length === 0) return null;
  const total = acts.reduce((s, a) => s + (a.weight ?? 1), 0);
  let r = Math.random() * total;
  for (const act of acts) { r -= (act.weight ?? 1); if (r <= 0) return act; }
  return acts[acts.length - 1];
}

function pickCombatMonster(layerIdx) {
  const entries = ENCOUNTER_MONSTERS[layerIdx] ?? [];
  const eligible = entries
    .map(e => ({ id: e.monsterId, w: Number(e.weight) || 0 }))
    .filter(x => x.w > 0 && MONSTERS[x.id]);
  if (eligible.length === 0) return Object.keys(MONSTERS)[0] ?? null;
  const total = eligible.reduce((s, x) => s + x.w, 0);
  let r = Math.random() * total;
  for (const { id, w } of eligible) { r -= w; if (r <= 0) return id; }
  return eligible[eligible.length - 1].id;
}

function combatAddLog(msg) {
  C.logs.unshift(msg);
  if (C.logs.length > 20) C.logs.pop();
}

// ── ダメージフロート演出 ──
(function injectDmgStyle() {
  if (document.getElementById('dmg-float-style')) return;
  const s = document.createElement('style');
  s.id = 'dmg-float-style';
  s.textContent = `
    @keyframes dmgFloat {
      0%   { opacity:1; transform:translate(-50%,-50%) scale(1.4); }
      15%  { transform:translate(-50%,-120%) scale(1.1); }
      65%  { opacity:1; transform:translate(-50%,-220%) scale(0.9); }
      100% { opacity:0; transform:translate(-50%,-300%) scale(0.8); }
    }
    @keyframes dmgFloatCrit {
      0%   { opacity:1; transform:translate(-50%,-50%) scale(1.8) rotate(-4deg); }
      12%  { transform:translate(-50%,-140%) scale(1.3) rotate(2deg); }
      65%  { opacity:1; transform:translate(-50%,-260%) scale(1.0) rotate(0deg); }
      100% { opacity:0; transform:translate(-50%,-340%) scale(0.85); }
    }`;
  document.head.appendChild(s);
})();

function spawnDamageNumber(amount, isCrit = false) {
  const area = document.getElementById('enemy-area');
  if (!area || amount <= 0) return;

  const rect = area.getBoundingClientRect();
  const x = rect.left + rect.width  * (0.35 + Math.random() * 0.3);
  const y = rect.top  + rect.height * (0.25 + Math.random() * 0.2);

  const el = document.createElement('div');
  el.style.cssText = `
    position:fixed;
    left:${x}px; top:${y}px;
    font-size:${isCrit ? '2.6' : '2rem'};
    font-weight:900;
    color:${isCrit ? '#ff4466' : '#ffe050'};
    text-shadow:0 2px 10px rgba(0,0,0,.95),0 0 22px ${isCrit ? 'rgba(255,60,80,.7)' : 'rgba(255,210,0,.6)'};
    pointer-events:none;
    z-index:30000;
    animation:${isCrit ? 'dmgFloatCrit' : 'dmgFloat'} 1.5s ease-out forwards;
    white-space:nowrap;
    user-select:none;
  `;
  el.textContent = isCrit ? `${amount}!!` : `-${amount}`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1600);
}

function spawnHealNumber(amount) {
  const area = document.getElementById('ally-area');
  if (!area || amount <= 0) return;

  const rect = area.getBoundingClientRect();
  const x = rect.left + rect.width  * (0.35 + Math.random() * 0.3);
  const y = rect.top  + rect.height * (0.25 + Math.random() * 0.2);

  const el = document.createElement('div');
  el.style.cssText = `
    position:fixed;
    left:${x}px; top:${y}px;
    font-size:2rem;
    font-weight:900;
    color:#6bde9b;
    text-shadow:0 2px 10px rgba(0,0,0,.95),0 0 22px rgba(107,222,155,.65);
    pointer-events:none;
    z-index:30000;
    animation:dmgFloat 1.5s ease-out forwards;
    white-space:nowrap;
    user-select:none;
  `;
  el.textContent = `+${amount}`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1600);
}

const COMBAT_STORAGE_KEY = 'drill_combat_v1';

function saveCombatState() {
  if (!C.active) return;
  try {
    localStorage.setItem(COMBAT_STORAGE_KEY, JSON.stringify({
      monster:      C.monster,
      monsterHp:    C.monsterHp,
      hand:         C.hand,
      deck:         C.deck,
      discard:      C.discard,
      logs:         C.logs,
      nextAction:   C.nextAction,
      ap:           C.ap,
      roundDamage:  C.roundDamage,
      sessionId:    C.sessionId,
      cx:           C.cx,
      cy:           C.cy,
      currentRound: C.currentRound,
      myActedRound: C.myActedRound,
    }));
  } catch {}
}

function clearCombatState() {
  localStorage.removeItem(COMBAT_STORAGE_KEY);
}

function restoreCombatState() {
  try {
    const raw = localStorage.getItem(COMBAT_STORAGE_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (!s?.monster) { clearCombatState(); return; }
    C.active       = true;
    C.monster      = s.monster;
    C.monsterHp    = s.monsterHp ?? s.monster.maxHp;
    C.hand         = s.hand    ?? [];
    C.deck         = s.deck    ?? [];
    C.discard      = s.discard ?? [];
    C.logs         = s.logs    ?? [];
    C.nextAction   = s.nextAction ?? null;
    C.sessionId    = s.sessionId  ?? null;
    C.cx           = s.cx ?? null;
    C.cy           = s.cy ?? null;
    C.currentRound = s.currentRound ?? 1;
    C.myActedRound = s.myActedRound ?? 0;
    C.ap           = s.ap ?? COMBAT_STATS.maxAp;
    C.roundDamage  = s.roundDamage ?? 0;
    C.participants = [];
    if (C.hand.length === 0) drawCombatCards(3);
    C.logs.unshift('🔄 戦闘を再開しました');
    if (C.sessionId) {
      setupCombatRealtime(C.sessionId);
      refreshCombatParticipants(C.sessionId);
      supabaseClient.from('drill_combat_sessions').select('*')
        .eq('id', C.sessionId).single()
        .then(({ data }) => { if (data) syncCombatFromDb(data); });
    }
    showCombatModal();
  } catch { clearCombatState(); }
}

// 既存の進行中セッションから離脱（二重参加防止）
async function abandonActiveCombatSessions(exceptSessionId = null) {
  if (!G.userId) return;
  try {
    const { data: myParts } = await supabaseClient
      .from('drill_combat_participants')
      .select('session_id')
      .eq('user_id', G.userId);
    if (!myParts?.length) return;

    const ids = myParts.map(p => p.session_id).filter(id => id !== exceptSessionId);
    if (!ids.length) return;

    const { data: active } = await supabaseClient
      .from('drill_combat_sessions')
      .select('id')
      .in('id', ids)
      .eq('status', 'active');
    if (!active?.length) return;

    for (const sess of active) {
      await supabaseClient
        .from('drill_combat_participants')
        .delete()
        .eq('session_id', sess.id)
        .eq('user_id', G.userId);
      const { count } = await supabaseClient
        .from('drill_combat_participants')
        .select('user_id', { count: 'exact', head: true })
        .eq('session_id', sess.id);
      if (!count) {
        await supabaseClient
          .from('drill_combat_sessions')
          .update({ status: 'ended' })
          .eq('id', sess.id);
      }
    }
  } catch {}
}

// AP を永続保存（localStorage + profiles.drill_ap）
async function savePersistedAp(ap) {
  G.persistedAp = ap;
  localStorage.setItem('drill_persisted_ap', String(ap));
  if (!G.discordId) return;
  try {
    await supabaseClient.from('profiles')
      .update({ drill_ap: ap })
      .eq('discord_user_id', G.discordId);
  } catch {}
}

// 現在の AP を DB に保存（クロスデバイス同期用）
async function syncApToDb() {
  if (!C.sessionId || !G.userId) return;
  try {
    await supabaseClient
      .from('drill_combat_participants')
      .update({ ap: C.ap })
      .eq('session_id', C.sessionId)
      .eq('user_id', G.userId);
  } catch {}
}

async function syncCardsToDb() {
  if (!C.sessionId || !G.userId) return;
  try {
    await supabaseClient
      .from('drill_combat_participants')
      .update({ hand: C.hand, deck: C.deck, discard: C.discard })
      .eq('session_id', C.sessionId)
      .eq('user_id', G.userId);
  } catch {}
}

// DB のアクティブセッションから戦闘状態を復元（クロスデバイス引き継ぎ）
async function restoreCombatFromDb() {
  try {
    const { data: myParts } = await supabaseClient
      .from('drill_combat_participants')
      .select('session_id, hp, max_hp, hand, deck, discard, acted_round, ap')
      .eq('user_id', G.userId);
    if (!myParts?.length) return false;

    const ids = myParts.map(p => p.session_id);
    const { data: sessions } = await supabaseClient
      .from('drill_combat_sessions')
      .select('id, monster_def, monster_hp, status, next_action, logs, round_num, cx, cy')
      .in('id', ids)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1);
    if (!sessions?.length) return false;

    const sess   = sessions[0];
    const myPart = myParts.find(p => p.session_id === sess.id);
    if (!myPart) return false;

    const monDef    = sess.monster_def ?? {};
    C.active        = true;
    C.sessionId     = sess.id;
    C.monster       = { ...monDef };
    C.monsterHp     = sess.monster_hp;
    C.hand          = (myPart.hand    ?? []).slice();
    C.deck          = (myPart.deck    ?? []).slice();
    C.discard       = (myPart.discard ?? []).slice();
    C.logs          = (sess.logs      ?? []).slice();
    C.nextAction    = sess.next_action ?? null;
    C.currentRound  = sess.round_num  ?? 1;
    C.myActedRound  = myPart.acted_round ?? 0;
    C.cx            = sess.cx;
    C.cy            = sess.cy;
    C.participants  = [];
    C.ap            = myPart.ap ?? COMBAT_STATS.maxAp;
    C.roundDamage   = 0;
    C.targetIdx     = 0;
    C.enemies       = [];

    if (C.hand.length === 0) drawCombatCards(3);
    C.logs.unshift('🔄 別端末から戦闘を引き継ぎました');

    saveCombatState();
    setupCombatRealtime(sess.id);
    await refreshCombatParticipants(sess.id);
    showCombatModal();
    return true;
  } catch { return false; }
}

async function startCombat(monsterId, cx, cy) {
  const def = MONSTERS[monsterId];
  if (!def) return;

  await abandonActiveCombatSessions(); // 旧セッションのゴミを先にクリーンアップ

  C.active       = true;
  C.monster      = { ...def };
  C.monsterHp    = def.maxHp;
  C.deck         = shuffleArray(buildPlayerDeck());
  C.hand         = [];
  C.discard      = [];
  C.logs         = [`⚔️ ${def.name}が現れた！`];
  C.nextAction   = getMonsterNextAction();
  C.sessionId    = null;
  C.cx           = cx ?? G.px;
  C.cy           = cy ?? G.py;
  C.currentRound = 1;
  C.myActedRound = 0;
  C.participants = [];
  // APは戦闘間で持続（全回復しない）。DB値 > localStorage の優先順位
  const _lsAp  = parseInt(localStorage.getItem('drill_persisted_ap') ?? '', 10);
  const _initAp = G.persistedAp ?? (!isNaN(_lsAp) ? _lsAp : null);
  C.ap           = _initAp != null ? Math.min(COMBAT_STATS.maxAp, _initAp) : COMBAT_STATS.maxAp;
  C.roundDamage  = 0;
  C.targetIdx    = 0;
  C.enemies      = [];

  drawCombatCards(3);

  // DBにセッション作成・参加
  try {
    const nextAct = getMonsterNextAction();
    const { data: sessData, error: sessErr } = await supabaseClient
      .from('drill_combat_sessions')
      .insert({
        map_date: G.mapDate, cx: C.cx, cy: C.cy,
        monster_def: def, monster_hp: def.maxHp, status: 'active',
        next_action: nextAct,
      })
      .select('id').single();
    if (!sessErr && sessData) {
      C.sessionId = sessData.id;
      await supabaseClient.rpc('drill_join_combat', {
        p_session_id:   C.sessionId,
        p_user_id:      G.userId,
        p_display_name: G.displayName || '名無し',
        p_avatar_url:   G.avatarUrl,
        p_hp: G.hp, p_max_hp: G.maxHp,
        p_hand: C.hand, p_deck: C.deck, p_discard: C.discard,
      });
      setupCombatRealtime(C.sessionId);
      syncApToDb().catch(() => {});
      if (!G.activeCombats) G.activeCombats = new Map();
      G.activeCombats.set(`${C.cx},${C.cy}`,
        { id: C.sessionId, monster_def: def, monster_hp: def.maxHp });
      renderMap();
    }
  } catch {}

  showCombatModal();
}

// HPを回復し、演出・各種保存をまとめて行う（杖の回復・鎌のライフスティール共通）
async function applyHeal(amount) {
  const healed = Math.max(0, Math.min(Math.round(amount), G.maxHp - G.hp));
  if (healed <= 0) return 0;
  G.hp += healed;
  spawnHealNumber(healed);
  await saveHp();
  if (C.sessionId) {
    // マルチ: 自分の参加者行のHPも直接更新（他プレイヤーにリアルタイム反映）
    await supabaseClient.from('drill_combat_participants')
      .update({ hp: G.hp }).eq('session_id', C.sessionId).eq('user_id', G.userId);
  }
  renderSide();
  return healed;
}

// カードを1枚使う（ラウンドは終了しない）
// dropZone: カードをドロップした場所（'enemy' | 'ally'）。対象が味方専用のカードは 'ally' でのみ使用可
async function playCard(cardIdx, dropZone = 'enemy') {
  if (!C.active || cardIdx < 0 || cardIdx >= C.hand.length) return;
  if (C.sessionId && C.myActedRound >= C.currentRound) return;

  const cardId  = C.hand[cardIdx];
  const cardDef = CARDS[cardId];
  if (!cardDef) return;

  const targetType = (cardDef.target || 'enemy_single').toLowerCase();
  const isAllyTarget = targetType === 'self' || targetType === 'ally_single' || targetType === 'ally_all';
  if (isAllyTarget !== (dropZone === 'ally')) {
    combatAddLog(isAllyTarget
      ? `⚠️ ${cardDef.name}は味方にドラッグして使ってください`
      : `⚠️ ${cardDef.name}は敵にドラッグして使ってください`);
    showCombatModal();
    return;
  }

  const apCost = cardDef.ap_cost ?? 0;
  if (apCost > 0 && C.ap < apCost) {
    combatAddLog(`⚡ AP 不足！（必要: ${apCost} / 現在: ${C.ap}）`);
    showCombatModal();
    return;
  }
  C.ap = Math.max(0, C.ap - apCost);
  syncApToDb().catch(() => {});

  // このカードだけ捨て札へ
  C.hand.splice(cardIdx, 1);
  C.discard.push(cardId);
  syncCardsToDb().catch(() => {});

  let damage = 0, crits = 0, hits = [];
  if (isAllyTarget) {
    // 回復カード（杖など）：モンスターへのダメージはなし
    const healed = await applyHeal(Number(cardDef.heal) || 0);
    combatAddLog(healed > 0
      ? `✨ ${cardDef.name}！ HP +${healed} 回復`
      : `✨ ${cardDef.name}を使った（HPは満タン）`);
  } else {
    const computed = computeCardDamage(cardDef);
    damage = computed.total; crits = computed.crits; hits = computed.hits;
    if (damage > 0) {
      const critLabel = crits > 0 ? ' 💥CRIT!' : '';
      combatAddLog(`⚔️ ${cardDef.name}！ ${damage} ダメージ${critLabel}`);
    }
    if (hits.length > 1) {
      hits.forEach((h, i) => setTimeout(() => spawnDamageNumber(h.dmg, h.crit), i * 220));
    } else {
      spawnDamageNumber(damage, crits > 0);
    }

    // ライフスティール（例: special_id "LIFE_STEAL_10" → ダメージの10%を回復）
    const lsMatch = /^LIFE_STEAL_(\d+)$/i.exec(cardDef.special_id || '');
    if (lsMatch && damage > 0) {
      const healed = await applyHeal(damage * Number(lsMatch[1]) / 100);
      if (healed > 0) combatAddLog(`🩸 ライフスティール！ HP +${healed}`);
    }
  }

  if (C.sessionId) {
    // マルチ: 蓄積してターン終了時にサーバーへ送信（即時視覚反映）
    C.roundDamage += damage;
    C.monsterHp = Math.max(0, C.monsterHp - damage);
  } else {
    // ソロ: HPに即時反映 → 0以下で即勝利
    C.monsterHp = Math.max(0, C.monsterHp - damage);
    if (C.monsterHp <= 0) {
      combatAddLog(`✨ ${C.monster.name}を倒した！`);
      showCombatModal();
      await endCombat(true);
      return;
    }
    // モンスターの反撃を即時実行
    const action = C.nextAction;
    C.nextAction = getMonsterNextAction();
    if (action) {
      combatAddLog(`👾 ${C.monster.name}: ${action.name}`);
      if (action.damage > 0) {
        const mitigated = Math.max(1, Math.floor(action.damage * (DEF_COEF / (DEF_COEF + COMBAT_STATS.defense))));
        G.hp = Math.max(0, G.hp - mitigated);
        combatAddLog(`💥 ${mitigated} ダメージを受けた！（残り HP: ${G.hp}）`);
        await saveHp();
        renderSide();
      }
    }
    if (G.hp <= 0) { showCombatModal(); await endCombat(false); return; }
  }
  showCombatModal();
}

// ターン終了：残り手札を捨て→モンスター攻撃→次ターン
async function endTurn() {
  if (!C.active) return;
  if (C.sessionId && C.myActedRound >= C.currentRound) return;

  // 残り手札を全て捨て札へ
  C.discard.push(...C.hand);
  C.hand = [];

  const totalDamage = C.roundDamage;
  C.roundDamage = 0;

  if (totalDamage > 0) combatAddLog(`📊 ターン合計: ${totalDamage} ダメージ`);

  // ── マルチプレイヤー ──
  if (C.sessionId) {
    C.myActedRound = C.currentRound;
    showCombatModal();

    const { data, error } = await supabaseClient.rpc('drill_submit_action', {
      p_session_id: C.sessionId, p_user_id: G.userId,
      p_damage:     totalDamage,
      p_new_hand:   [], p_new_deck: C.deck, p_new_discard: C.discard,
    });

    if (error || !data?.ok) {
      combatAddLog('❌ エラーが発生しました');
      showCombatModal();
      return;
    }

    if (data.result === 'monster_dead') {
      C.monsterHp = 0;
      combatAddLog(`✨ ${C.monster.name}を倒した！`);
      G.activeCombats?.delete(`${C.cx},${C.cy}`);
      showCombatModal();
      await endCombat(true);
      return;
    }

    if (data.result === 'round_end' || data.result === 'party_dead') {
      C.monsterHp    = data.monster_hp;
      C.currentRound = C.currentRound + 1;
      C.myActedRound = C.currentRound - 1;
      C.nextAction   = data.next_action ?? getMonsterNextAction();
      const act = data.monster_action;
      if (act) {
        combatAddLog(`👾 ${C.monster.name}: ${act.name}`);
        const dmg = data.monster_damage || 0;
        if (dmg > 0) {
          G.hp = Math.max(0, G.hp - dmg);
          combatAddLog(`💥 ${dmg} ダメージを受けた！（残り HP: ${G.hp}）`);
          await saveHp();
          renderSide();
        }
      }
      if (data.result === 'party_dead' || G.hp <= 0) {
        G.activeCombats?.delete(`${C.cx},${C.cy}`);
        showCombatModal();
        await endCombat(false);
        return;
      }
      C.ap = Math.min(COMBAT_STATS.maxAp, C.ap + COMBAT_STATS.apRegen);
      drawCombatCards(3);
      syncApToDb().catch(() => {});
      showCombatModal();
      return;
    }
    // 'waiting': 他プレイヤーを待つ
    syncApToDb().catch(() => {});
    return;
  }

  // ── ソロ（モンスター攻撃は playCard で即時実行済み） ──
  C.ap = Math.min(COMBAT_STATS.maxAp, C.ap + COMBAT_STATS.apRegen);
  drawCombatCards(3);
  C.nextAction = getMonsterNextAction();
  showCombatModal();
}

async function endCombat(win) {
  C.active = false;
  // 戦闘終了時のAPをローカルのみ保存（DB書き込みは地上帰還時のみ、競合防止）
  G.persistedAp = C.ap;
  localStorage.setItem('drill_persisted_ap', String(C.ap));
  clearCombatState();
  const monName = C.monster?.name || '???';
  if (_combatChannel) { supabaseClient.removeChannel(_combatChannel); _combatChannel = null; }
  if (C.sessionId) {
    // 逃走時は自分だけ参加枠から抜ける（他プレイヤーの待機を残さない）
    if (win === 'flee') {
      try {
        await supabaseClient.from('drill_combat_participants')
          .delete().eq('session_id', C.sessionId).eq('user_id', G.userId);
      } catch {}
    }
    G.activeCombats?.delete(`${C.cx},${C.cy}`);
    renderMap();
  }

  if (win === true) {
    const droppedMemoryId = await grantMemoryDrop(C.monster?.memoryDropRate, C.monster?.id);
    const memDef = droppedMemoryId ? MEMORIES[droppedMemoryId] : null;
    const itemDrops = resolveMonsterDrops(C.monster);
    const grantedItems = itemDrops.length > 0 ? await grantMonsterDrops(itemDrops) : [];
    await new Promise(resolve => {
      document.getElementById('modal-inner').innerHTML = `
        <div style="text-align:center;padding:24px 0 18px;">
          <div style="font-size:3rem;margin-bottom:12px;">🎉</div>
          <div style="font-size:1.1rem;font-weight:700;color:#6bde9b;">${escHtml(monName)}を倒した！</div>
          ${grantedItems.length > 0 ? `<div style="margin-top:10px;font-size:.85rem;color:#f0c060;">${grantedItems.map(escHtml).join('　')}</div>` : ''}
          ${memDef ? `
            <div style="margin-top:14px;display:flex;flex-direction:column;align-items:center;gap:6px;">
              ${memoryCircleHtml(droppedMemoryId, 64)}
              <div style="font-size:.88rem;color:#c9a0ff;">🧠 メモリ「${escHtml(memDef.name)}」を入手！<br><span style="font-size:.7rem;opacity:.7;">（戦利品・帰還で確定）</span></div>
            </div>` : ''}
        </div>
        <button class="btn-modal-close" id="combat-end-btn">閉じる</button>`;
      document.getElementById('combat-end-btn').addEventListener('click', resolve, { once: true });
    });
    document.getElementById('modal-overlay').dataset.combatModal = '';
    document.getElementById('modal-inner').classList.remove('combat-modal');
    document.getElementById('combat-log-overlay')?.remove();
    closeModal();
    const extraMsgs = [...grantedItems, ...(memDef ? [`🧠メモリ「${memDef.name}」を入手（戦利品）`] : [])];
    log(`⚔️ ${monName}を倒した！${extraMsgs.length > 0 ? ' ' + extraMsgs.join(' ') : ''}`);
  } else if (win === 'flee') {
    document.getElementById('modal-overlay').dataset.combatModal = '';
    document.getElementById('modal-inner').classList.remove('combat-modal');
    document.getElementById('combat-log-overlay')?.remove();
    closeModal();
    log(`💨 ${monName}から逃げ出した`);
  } else {
    document.getElementById('modal-overlay').dataset.combatModal = '';
    document.getElementById('modal-inner').classList.remove('combat-modal');
    document.getElementById('combat-log-overlay')?.remove();
    closeModal();
    await handleDeath(`${monName}との戦闘`);
  }
}

// 逃げるコマンド：成功率25%固定。成功で即座に戦闘終了（報酬なし）、失敗でターン終了（モンスターが行動）
async function fleeCombat() {
  if (!C.active) return;
  if (C.sessionId && C.myActedRound >= C.currentRound) return;

  const success = Math.random() < 0.25;

  if (success) {
    combatAddLog('💨 うまく逃げ出した！');
    showCombatModal();
    await endCombat('flee');
    return;
  }

  combatAddLog('💨 逃げるのに失敗した…');

  if (!C.sessionId) {
    // ソロ：何もしなかった扱いでモンスターの反撃だけ即時実行してからターン終了処理へ
    const action = C.nextAction;
    C.nextAction = getMonsterNextAction();
    if (action) {
      combatAddLog(`👾 ${C.monster.name}: ${action.name}`);
      if (action.damage > 0) {
        const mitigated = Math.max(1, Math.floor(action.damage * (DEF_COEF / (DEF_COEF + COMBAT_STATS.defense))));
        G.hp = Math.max(0, G.hp - mitigated);
        combatAddLog(`💥 ${mitigated} ダメージを受けた！（残り HP: ${G.hp}）`);
        await saveHp();
        renderSide();
      }
    }
    if (G.hp <= 0) { showCombatModal(); await endCombat(false); return; }
  }

  await endTurn();
}

// スロット番号 → エンティティ番号（中央始まり配置）
// 1体: [-, 0, -]  2体: [0, 1, -]  3体: [0, 1, 2]
function entityAtSlot(slotIdx, total) {
  if (total === 1) return slotIdx === 1 ? 0 : -1;
  if (total === 2) return slotIdx <= 1 ? slotIdx : -1;
  return slotIdx;
}

function showCombatModal() {
  saveCombatState();
  const mon = C.monster;
  if (!mon) return;

  const apPct   = COMBAT_STATS.maxAp > 0 ? Math.round((C.ap / COMBAT_STATS.maxAp) * 100) : 100;
  const apColor = apPct > 50 ? '#60b4ff' : apPct > 20 ? '#ffc107' : '#ff5555';

  // ── 敵スロット（中央始まり配置） ──
  const enemies = C.enemies?.length ? C.enemies : [mon];
  const tgt = C.targetIdx ?? 0;
  const enemySlotsHtml = Array.from({length: 3}, (_, slotIdx) => {
    const eIdx = entityAtSlot(slotIdx, enemies.length);
    if (eIdx < 0) return `<div class="cb-enemy-card cb-slot-empty"></div>`;
    const enemy  = enemies[eIdx];
    const curHp  = eIdx === 0 ? C.monsterHp : (enemy.currentHp ?? enemy.maxHp);
    const hpPct  = Math.max(0, Math.round(curHp / enemy.maxHp * 100));
    const hpCol  = hpPct > 50 ? '#6bde9b' : hpPct > 20 ? '#ffc107' : '#ff5555';
    // マルチ: まだサーバー未反映の分を予測表示
    const projDmg = (!C.sessionId || eIdx === tgt) ? 0
      : Math.min(C.roundDamage, curHp);
    const dispHp  = C.sessionId ? Math.max(0, curHp - projDmg) : curHp;
    const dispPct = Math.max(0, Math.round(dispHp / enemy.maxHp * 100));
    const imgHtml = enemy.imageUrl
      ? `<img src="${enemy.imageUrl}" style="width:58px;height:58px;object-fit:contain;image-rendering:pixelated;border-radius:8px;" onerror="this.style.display='none';this.nextElementSibling.style.display='block'"><div style="display:none;font-size:2.8rem;line-height:1;">${enemy.icon || '👾'}</div>`
      : `<div style="font-size:2.8rem;line-height:1;">${enemy.icon || '👾'}</div>`;
    const nextActHtml = (eIdx === 0 && C.nextAction)
      ? `<div style="font-size:.58rem;color:rgba(255,130,70,.9);margin-top:3px;line-height:1.3;">${escHtml(C.nextAction.name)}${C.nextAction.damage > 0 ? `<span style="color:#ff8866;"> -${C.nextAction.damage}</span>` : ''}</div>`
      : '';
    return `<div class="cb-enemy-card${eIdx === tgt ? ' cb-selected' : ''}"
        ondragover="event.preventDefault();this.classList.add('cb-drag-over')"
        ondragleave="this.classList.remove('cb-drag-over')"
        ondrop="this.classList.remove('cb-drag-over');combatDrop(event)"
        onclick="combatSelectEnemy(${eIdx})">
      ${imgHtml}
      <div style="font-size:.68rem;font-weight:700;margin-top:4px;line-height:1.2;word-break:break-all;">${escHtml(enemy.name)}</div>
      <div style="font-size:.6rem;color:${hpCol};margin-top:1px;">${dispHp}/${enemy.maxHp}</div>
      <div style="width:100%;height:4px;background:rgba(255,255,255,.15);border-radius:2px;overflow:hidden;margin-top:2px;">
        <div style="width:${dispPct}%;height:100%;background:${hpCol};border-radius:2px;transition:width .4s;"></div>
      </div>
      ${nextActHtml}
    </div>`;
  }).join('');

  // ── 味方スロット（中央始まり配置） ──
  const otherParticipants = C.participants.filter(p => p.user_id !== G.userId);
  const allParticipants = [
    { user_id: G.userId, display_name: G.displayName || 'あなた',
      avatar_url: G.avatarUrl, hp: G.hp, max_hp: G.maxHp, acted_round: C.myActedRound },
    ...otherParticipants,
  ];
  const allySlotsHtml = Array.from({length: 3}, (_, slotIdx) => {
    const pIdx = entityAtSlot(slotIdx, allParticipants.length);
    if (pIdx < 0) return `<div class="cb-ally-card cb-slot-empty"></div>`;
    const p = allParticipants[pIdx];
    const hpPct = Math.max(0, Math.round(p.hp / p.max_hp * 100));
    const hpCol = hpPct > 50 ? '#6bde9b' : hpPct > 20 ? '#ffc107' : '#ff5555';
    const acted = C.sessionId && p.acted_round >= C.currentRound;
    const isSelf = p.user_id === G.userId;
    const avHtml = p.avatar_url
      ? `<img src="${p.avatar_url}" style="width:42px;height:42px;border-radius:50%;object-fit:cover;border:2px solid ${acted ? '#ffc107' : 'rgba(107,222,155,.5)'};">`
      : `<div style="font-size:1.9rem;line-height:1;">⛏️</div>`;
    const apHtml = isSelf ? `
      <div style="width:100%;height:3px;background:rgba(255,255,255,.12);border-radius:2px;overflow:hidden;margin-top:3px;">
        <div style="width:${apPct}%;height:100%;background:${apColor};border-radius:2px;transition:width .3s;"></div>
      </div>
      <div style="font-size:.58rem;color:${apColor};margin-top:1px;">⚡${C.ap}/${COMBAT_STATS.maxAp}</div>` : '';
    return `<div class="cb-ally-card${acted ? ' cb-acted' : ''}"
        ondragover="event.preventDefault();this.classList.add('cb-drag-over')"
        ondragleave="this.classList.remove('cb-drag-over')"
        ondrop="this.classList.remove('cb-drag-over');combatDropAlly(event)">
      ${avHtml}
      <div style="font-size:.65rem;font-weight:700;margin-top:3px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
        ${escHtml(p.display_name)}${acted ? ' <span style="color:#ffc107;font-size:.6rem;">✓</span>' : ''}
      </div>
      <div style="font-size:.6rem;color:${hpCol};">${p.hp}/${p.max_hp}</div>
      <div style="width:100%;height:4px;background:rgba(255,255,255,.15);border-radius:2px;overflow:hidden;margin-top:2px;">
        <div style="width:${hpPct}%;height:100%;background:${hpCol};border-radius:2px;transition:width .3s;"></div>
      </div>
      ${apHtml}
    </div>`;
  }).join('');

  // ── カード列（ドラッグのみ、タップ不可） ──
  const isWaiting = C.sessionId && C.myActedRound >= C.currentRound;
  const cardHtml = C.hand.map((cardId, i) => {
    const def    = CARDS[cardId] || {};
    const apCost = def.ap_cost ?? 0;
    const canUse = C.ap >= apCost;
    const rank   = (def.rarity ?? '').toLowerCase() || rankFromId(cardId);
    const cardImgHtml = def.imageUrl
      ? `<img class="combat-card-img" src="${def.imageUrl}" onerror="this.outerHTML='<div class=&quot;combat-card-icon&quot;>${escHtml(def.icon || '⚔️')}</div>'">`
      : `<div class="combat-card-icon">${def.icon || '⚔️'}</div>`;
    const apColor = canUse ? '#60b4ff' : '#ff6666';
    return `<div class="combat-card${canUse ? '' : ' combat-card-disabled'}${rank ? ` rank-${rank}` : ''}"
        style="${canUse ? '' : 'opacity:.42;cursor:not-allowed;'}"
        draggable="${canUse}"
        ondragstart="${canUse ? `combatDragStart(event,${i})` : 'event.preventDefault()'}"
        ondragend="combatDragEnd(event)"
        onmousedown="combatMouseDown(event,${i})"
        onmousemove="combatMouseMove()"
        onmouseup="combatMouseUp()"
        ontouchstart="combatTouchStart(event,${i})"
        ontouchmove="combatTouchMove(event)"
        ontouchend="combatTouchEnd(event)">
      ${rankBadgeHtml(rank)}
      <div class="combat-card-ap" style="color:${apColor};">${apCost}</div>
      <div class="combat-card-img-area">${cardImgHtml}</div>
      <div class="combat-card-name-bar">${escHtml(def.name || cardId)}</div>
    </div>`;
  }).join('');

  const ov = document.getElementById('modal-overlay');
  ov.style.display = 'flex';
  ov.dataset.combatModal = '1';
  const inner = document.getElementById('modal-inner');
  inner.classList.add('combat-modal');

  inner.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <div style="font-size:.7rem;color:rgba(255,255,255,.4);">Round ${C.currentRound}</div>
      <button onclick="showCombatLog()" style="padding:3px 10px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.18);border-radius:8px;color:rgba(255,255,255,.7);cursor:pointer;font-size:.7rem;">📜 ログ</button>
    </div>

    <div id="enemy-area" class="cb-row">${enemySlotsHtml}</div>

    <div class="cb-vs">⚔️ ─── VS ─── ⚔️</div>

    <div id="ally-area" class="cb-row">${allySlotsHtml}</div>

    ${isWaiting ? `
      <div style="text-align:center;padding:16px;font-size:.82rem;color:rgba(255,193,7,.65);">
        ⏳ 他プレイヤーの行動を待っています...
      </div>` : `
      <div style="margin:6px 0 4px;font-size:.66rem;color:rgba(255,255,255,.32);">
        カードを敵にドラッグして使用
      </div>
      <div class="cb-cards-row">${cardHtml}</div>
      <div style="display:flex;gap:8px;align-items:center;margin-top:8px;">
        <button onclick="fleeCombat()" style="flex:1;background:linear-gradient(135deg,#4a4a52,#26262b);border:none;padding:11px 14px;border-radius:10px;color:#fff;font-size:.88rem;font-weight:700;cursor:pointer;letter-spacing:.04em;">🏃 逃げる（25%）</button>
        <button onclick="endTurn()" style="flex:1;background:linear-gradient(135deg,#c0392b,#7b241c);border:none;padding:11px 14px;border-radius:10px;color:#fff;font-size:.88rem;font-weight:700;cursor:pointer;letter-spacing:.04em;">ターン終了 →</button>
      </div>`}
  `;
}

function showCombatLog() {
  const existing = document.getElementById('combat-log-overlay');
  if (existing) existing.remove();
  const logHtml = C.logs.length
    ? C.logs.slice().reverse().map(l =>
        `<div style="font-size:.82rem;padding:4px 0;color:rgba(255,255,255,.8);border-bottom:1px solid rgba(255,255,255,.07);line-height:1.5;">${escHtml(l)}</div>`
      ).join('')
    : '<div style="opacity:.4;font-size:.82rem;padding:8px 0;">ログなし</div>';
  const overlay = document.createElement('div');
  overlay.id = 'combat-log-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:20000;display:flex;align-items:center;justify-content:center;padding:20px;';
  overlay.innerHTML = `
    <div style="background:#0d2447;border:1px solid rgba(255,255,255,.15);border-radius:16px;padding:20px;width:min(92vw,420px);max-height:80vh;display:flex;flex-direction:column;color:#fff;">
      <div style="font-weight:700;font-size:1rem;margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid rgba(255,255,255,.15);">📜 戦闘ログ</div>
      <div style="flex:1;overflow-y:auto;">${logHtml}</div>
      <button onclick="document.getElementById('combat-log-overlay').remove()" style="margin-top:14px;padding:8px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.18);border-radius:8px;color:#fff;cursor:pointer;font-size:.85rem;width:100%;">✕ 閉じる</button>
    </div>`;
  document.body.appendChild(overlay);
}

// ============================================================
// マルチプレイヤー戦闘: Realtime・参加管理
// ============================================================

function setupCombatRealtime(sessionId) {
  if (_combatChannel) { supabaseClient.removeChannel(_combatChannel); _combatChannel = null; }
  _combatChannel = supabaseClient.channel('combat_' + sessionId)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public',
        table: 'drill_combat_sessions', filter: `id=eq.${sessionId}` },
      async payload => { if (C.active && C.sessionId === sessionId) await syncCombatFromDb(payload.new); })
    .on('postgres_changes', { event: 'INSERT', schema: 'public',
        table: 'drill_combat_participants', filter: `session_id=eq.${sessionId}` },
      async () => { if (C.active) await refreshCombatParticipants(sessionId); })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public',
        table: 'drill_combat_participants', filter: `session_id=eq.${sessionId}` },
      async payload => {
        if (!C.active) return;
        if (payload.new.user_id === G.userId) {
          // 自分のHP同期（モンスター全体攻撃後）
          const newHp = payload.new.hp;
          if (newHp !== G.hp) {
            G.hp = newHp;
            renderSide();
            if (G.hp <= 0 && C.active) { await endCombat(false); return; }
          }
        }
        await refreshCombatParticipants(sessionId);
      })
    .subscribe();
}

async function syncCombatFromDb(row) {
  if (!C.active) return;
  C.monsterHp = row.monster_hp;
  if (row.round_num !== C.currentRound) {
    C.currentRound = row.round_num;
    C.roundDamage  = 0; // 新ラウンドに入ったのでリセット
  }
  if (row.next_action) C.nextAction = row.next_action;
  if (row.logs?.length) C.logs = row.logs;
  if (row.status === 'ended') {
    G.activeCombats?.delete(`${C.cx},${C.cy}`);
    renderMap();
    if (C.monsterHp <= 0) { await endCombat(true); }
    else                   { await endCombat(false); }
    return;
  }
  if (C.myActedRound < C.currentRound && C.hand.length === 0) drawCombatCards(3);
  showCombatModal();
}

async function refreshCombatParticipants(sessionId) {
  const { data } = await supabaseClient
    .from('drill_combat_participants')
    .select('user_id, display_name, avatar_url, hp, max_hp, acted_round')
    .eq('session_id', sessionId);
  if (data) { C.participants = data; if (C.active) showCombatModal(); }
}

async function loadActiveCombatSessions() {
  if (!G.mapDate) return;
  G.activeCombats = new Map();
  const { data } = await supabaseClient
    .from('drill_combat_sessions')
    .select('id, cx, cy, monster_def, monster_hp')
    .eq('map_date', G.mapDate)
    .eq('status', 'active');
  (data || []).forEach(s => G.activeCombats.set(`${s.cx},${s.cy}`, s));
}

function setupGlobalCombatRealtime() {
  supabaseClient.channel('global_combat_' + G.mapDate)
    .on('postgres_changes', { event: 'INSERT', schema: 'public',
        table: 'drill_combat_sessions', filter: `map_date=eq.${G.mapDate}` },
      payload => {
        const s = payload.new;
        G.activeCombats?.set(`${s.cx},${s.cy}`, s);
        renderMap();
      })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public',
        table: 'drill_combat_sessions', filter: `map_date=eq.${G.mapDate}` },
      payload => {
        const s = payload.new;
        if (s.status === 'ended') G.activeCombats?.delete(`${s.cx},${s.cy}`);
        else G.activeCombats?.set(`${s.cx},${s.cy}`, s);
        renderMap();
      })
    .subscribe();
}

async function showJoinCombatPrompt(session, cx, cy) {
  const monDef = session.monster_def ?? {};
  const { data: parts } = await supabaseClient
    .from('drill_combat_participants')
    .select('user_id, display_name, avatar_url, hp, max_hp')
    .eq('session_id', session.id);
  const partCount = parts?.length ?? 0;
  const isFull = partCount >= 3;

  const partListHtml = (parts || []).map(p => `
    <div style="display:flex;align-items:center;gap:6px;font-size:.8rem;margin-bottom:4px;">
      ${p.avatar_url ? `<img src="${p.avatar_url}" style="width:22px;height:22px;border-radius:50%;">` : '👤'}
      <span>${escHtml(p.display_name)}</span>
      <span style="color:#6bde9b;font-size:.72rem;opacity:.8;">HP ${p.hp}/${p.max_hp}</span>
    </div>`).join('');

  return new Promise(resolve => {
    const ov = document.getElementById('modal-overlay');
    ov.style.display = 'flex';
    ov.dataset.combatModal = '1';
    document.getElementById('modal-inner').innerHTML = `
      <div style="text-align:center;margin-bottom:14px;">
        ${monDef.imageUrl
          ? `<img src="${monDef.imageUrl}" style="width:80px;height:80px;object-fit:contain;border-radius:8px;">`
          : `<div style="font-size:3.5rem;line-height:1;">${monDef.icon || '👾'}</div>`}
        <div style="font-weight:700;font-size:1rem;margin-top:8px;">${escHtml(monDef.name || '???')}</div>
        <div style="font-size:.78rem;color:#ff8866;margin-top:4px;">HP ${session.monster_hp} / ${monDef.maxHp ?? '?'}</div>
      </div>
      <div style="margin-bottom:14px;">
        <div style="font-size:.75rem;opacity:.55;margin-bottom:6px;">参加中 (${partCount}/3)</div>
        ${partListHtml}
      </div>
      ${isFull
        ? `<div style="text-align:center;font-size:.85rem;color:rgba(255,255,255,.45);padding:8px 0;">満員です</div>
           <button class="btn-modal-close" onclick="document.getElementById('modal-overlay').style.display='none';document.getElementById('modal-overlay').dataset.combatModal=''" style="width:100%;margin-top:8px;">閉じる</button>`
        : `<div style="display:flex;gap:10px;margin-top:4px;">
             <button id="join-combat-yes" class="btn-modal-close" style="flex:1;background:rgba(212,168,83,.5);">⚔️ 参加する</button>
             <button id="join-combat-no"  class="btn-modal-close" style="flex:1;">見送る</button>
           </div>`}
    `;
    document.getElementById('join-combat-no')?.addEventListener('click', () => {
      document.getElementById('modal-overlay').style.display = 'none';
      document.getElementById('modal-overlay').dataset.combatModal = '';
      resolve(false);
    }, { once: true });
    document.getElementById('join-combat-yes')?.addEventListener('click', async () => {
      document.getElementById('modal-overlay').style.display = 'none';
      document.getElementById('modal-overlay').dataset.combatModal = '';
      resolve(true);
      await joinExistingCombat(session, cx, cy);
    }, { once: true });
  });
}

async function joinExistingCombat(session, cx, cy) {
  await abandonActiveCombatSessions(session.id); // 参加先以外の旧セッションをクリーンアップ
  const { data: fullSession } = await supabaseClient
    .from('drill_combat_sessions').select('*').eq('id', session.id).single();
  if (!fullSession || fullSession.status !== 'active') {
    log('⚔️ その戦闘はすでに終了しています'); return;
  }
  const monDef = fullSession.monster_def;
  const deck = shuffleArray(buildPlayerDeck());
  const hand = [];
  for (let i = 0; i < 3 && deck.length > 0; i++) hand.push(deck.pop());

  const { data, error } = await supabaseClient.rpc('drill_join_combat', {
    p_session_id:   fullSession.id,
    p_user_id:      G.userId,
    p_display_name: G.displayName || '名無し',
    p_avatar_url:   G.avatarUrl,
    p_hp: G.hp, p_max_hp: G.maxHp,
    p_hand: hand, p_deck: deck, p_discard: [],
  });
  if (error || !data?.ok) {
    log('⚔️ 参加できませんでした: ' + (data?.error || error?.message)); return;
  }
  log('⚔️ 戦闘に参加しました！');
  C.active       = true;
  C.sessionId    = fullSession.id;
  C.cx           = cx;
  C.cy           = cy;
  C.monster      = { ...monDef };
  C.monsterHp    = fullSession.monster_hp;
  C.deck         = deck;
  C.hand         = hand;
  C.discard      = [];
  C.logs         = (fullSession.logs || []).slice();
  C.currentRound = data.round_num;
  C.myActedRound = data.round_num - 1;
  C.nextAction   = data.next_action ?? getMonsterNextAction();
  C.participants = [];
  setupCombatRealtime(fullSession.id);
  await refreshCombatParticipants(fullSession.id);
  syncApToDb().catch(() => {});
  showCombatModal();
}

// ドラッグ＆ドロップ（デスクトップ）
function combatDragStart(e, idx) {
  _draggedCardIdx = idx;
  e.dataTransfer.effectAllowed = 'move';
}

function combatDragEnd(e) {
  _draggedCardIdx = null;
  document.querySelectorAll('.cb-drag-over').forEach(el => el.classList.remove('cb-drag-over'));
}

function combatDrop(e) {
  e.preventDefault();
  document.querySelectorAll('.cb-drag-over').forEach(el => el.classList.remove('cb-drag-over'));
  if (_draggedCardIdx !== null) {
    const idx = _draggedCardIdx;
    _draggedCardIdx = null;
    playCard(idx, 'enemy');
  }
}

function combatDropAlly(e) {
  e.preventDefault();
  document.querySelectorAll('.cb-drag-over').forEach(el => el.classList.remove('cb-drag-over'));
  if (_draggedCardIdx !== null) {
    const idx = _draggedCardIdx;
    _draggedCardIdx = null;
    playCard(idx, 'ally');
  }
}

function combatSelectEnemy(idx) {
  const enemies = C.enemies?.length ? C.enemies : [C.monster];
  if (idx < enemies.length && enemies[idx]) {
    C.targetIdx = idx;
    showCombatModal();
  }
}

// ── デスクトップ長押し ──
function combatMouseDown(e, idx) {
  if (e.button !== 0) return;
  _cbMouseDown = true;
  clearTimeout(_cbMouseLpTimer);
  _cbMouseLpTimer = setTimeout(() => {
    _cbMouseLpTimer = null;
    _cbMouseDown = false;
    const cardId = C.hand?.[idx];
    if (cardId) showCardDetail(cardId, CARDS[cardId] || {});
  }, 500);
}
function combatMouseMove() {
  if (_cbMouseDown) {
    clearTimeout(_cbMouseLpTimer);
    _cbMouseLpTimer = null;
    _cbMouseDown = false;
  }
}
function combatMouseUp() {
  clearTimeout(_cbMouseLpTimer);
  _cbMouseLpTimer = null;
  _cbMouseDown = false;
}

// ── タッチドラッグ（モバイル） + 長押し ──
function combatTouchStart(e, idx) {
  _touchCardIdx = idx;
  _touchGhost = null;
  const t0 = e.touches[0];
  _touchStartPos = { x: t0.clientX, y: t0.clientY };
  clearTimeout(_touchLpTimer);
  _touchLpTimer = setTimeout(() => {
    if (_touchCardIdx !== idx) return;
    _touchCardIdx = null;
    const cardId = C.hand?.[idx];
    if (cardId) showCardDetail(cardId, CARDS[cardId] || {});
  }, 500);
}

function combatTouchMove(e) {
  const t = e.touches[0];
  if (_touchGhost) {
    e.preventDefault();
    _touchGhost.style.left = (t.clientX - _touchGhost.offsetWidth  / 2) + 'px';
    _touchGhost.style.top  = (t.clientY - _touchGhost.offsetHeight / 2) + 'px';
    const inRect = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return t.clientX >= r.left && t.clientX <= r.right && t.clientY >= r.top && t.clientY <= r.bottom;
    };
    const enemyZone = document.getElementById('enemy-area');
    const allyZone  = document.getElementById('ally-area');
    enemyZone?.classList.toggle('enemy-area--active', inRect(enemyZone));
    allyZone?.classList.toggle('enemy-area--active', inRect(allyZone));
    return;
  }
  if (_touchCardIdx === null) return;
  const dx = t.clientX - _touchStartPos.x;
  const dy = t.clientY - _touchStartPos.y;
  if (Math.hypot(dx, dy) > 10) {
    clearTimeout(_touchLpTimer);
    _touchLpTimer = null;
    const card = e.currentTarget;
    const rect = card.getBoundingClientRect();
    _touchGhost = card.cloneNode(true);
    Object.assign(_touchGhost.style, {
      position: 'fixed', zIndex: '99999', opacity: '.85', pointerEvents: 'none',
      width: rect.width + 'px', height: rect.height + 'px',
      left: (t.clientX - rect.width  / 2) + 'px',
      top:  (t.clientY - rect.height / 2) + 'px',
      transform: 'scale(1.1)', transition: 'none',
    });
    document.body.appendChild(_touchGhost);
    e.preventDefault();
  }
}

function combatTouchEnd(e) {
  clearTimeout(_touchLpTimer);
  _touchLpTimer = null;
  if (_touchGhost) { _touchGhost.remove(); _touchGhost = null; }
  document.getElementById('enemy-area')?.classList.remove('enemy-area--active');
  document.getElementById('ally-area')?.classList.remove('enemy-area--active');
  if (_touchCardIdx === null) return;
  const idx = _touchCardIdx;
  _touchCardIdx = null;
  const t = e.changedTouches[0];
  const inRect = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return t.clientX >= r.left && t.clientX <= r.right && t.clientY >= r.top && t.clientY <= r.bottom;
  };
  const enemyZone = document.getElementById('enemy-area');
  const allyZone  = document.getElementById('ally-area');
  if (inRect(enemyZone)) playCard(idx, 'enemy');
  else if (inRect(allyZone)) playCard(idx, 'ally');
}

// ============================================================
// 多重接続防止（シングルセッション強制）
// ============================================================

async function claimSession() {
  await supabaseClient
    .from('profiles')
    .update({ active_session_id: _mySessionId })
    .eq('discord_user_id', G.discordId);
}

function showKickedScreen() {
  if (document.getElementById('kicked-overlay')) return;
  const el = document.createElement('div');
  el.id = 'kicked-overlay';
  el.innerHTML = `
    <div class="kicked-box">
      <div class="kicked-icon">📵</div>
      <div class="kicked-title">別の端末からログインされました</div>
      <div class="kicked-msg">
        別のデバイスでセッションが開始されたため<br>
        このセッションは切断されました。
      </div>
      <button class="kicked-btn-reconnect" onclick="reconnectSession()">
        このデバイスで再接続
      </button>
      <button class="kicked-btn-logout" onclick="window.location.href='../login/index.html'">
        ログアウト
      </button>
    </div>`;
  document.body.appendChild(el);
}

async function reconnectSession() {
  await claimSession();
  document.getElementById('kicked-overlay')?.remove();
  // 再接続時：DB から最新の戦闘状態を同期
  if (C.active && C.sessionId) {
    const { data } = await supabaseClient
      .from('drill_combat_sessions')
      .select('*').eq('id', C.sessionId).single();
    if (data) await syncCombatFromDb(data);
  } else {
    await restoreCombatFromDb();
  }
}

// ============================================================
// カード詳細ポップアップ
// ============================================================

const _RANK_BG = {
  d: '#60637a', c: '#2a9e5c', b: '#1870d4',
  a: 'linear-gradient(135deg,#8820e8,#cc30b8)',
  s: 'linear-gradient(135deg,#ff4000,#ffcc00)',
};

function showCardDetail(cardId, def) {
  hideCardDetail();
  const rank = (def?.rarity ?? '').toLowerCase() || rankFromId(cardId);
  const imgHtml = def.imageUrl
    ? `<img src="${escHtml(def.imageUrl)}" style="width:100%;height:100%;object-fit:contain;">`
    : `<div class="cd-icon">${escHtml(def.icon || '⚔️')}</div>`;
  const row = (label, val) =>
    `<div class="cd-stat-label">${label}</div><div class="cd-stat-val">${val}</div>`;
  const bd = document.createElement('div');
  bd.id = 'card-detail-backdrop';
  bd.addEventListener('click', hideCardDetail);
  const pop = document.createElement('div');
  pop.id = 'card-detail-popup';
  pop.innerHTML = `
    <div class="cd-img">${imgHtml}</div>
    <div class="cd-header">
      ${rank ? `<div class="cd-rank-badge" style="background:${_RANK_BG[rank]};">${rank.toUpperCase()}</div>` : ''}
      <div class="cd-name">${escHtml(def.name || cardId)}</div>
    </div>
    ${def.desc ? `<div class="cd-desc">${escHtml(def.desc)}</div>` : ''}
    <div class="cd-stats">
      ${row('APコスト', def.ap_cost ?? 0)}
      ${def.base_attack != null ? row('カード攻撃力', `+${def.base_attack}`) : ''}
      ${def.mult_min != null || def.mult_max != null
        ? row('倍率', `${def.mult_min ?? '?'} ～ ${def.mult_max ?? '?'}`) : ''}
      ${def.crit_rate_bonus != null ? row('クリ率補正', `+${def.crit_rate_bonus}%`) : ''}
      ${def.crit_dmg_bonus  != null ? row('クリダメ補正', `+${def.crit_dmg_bonus}`) : ''}
      ${row('攻撃回数', def.hit_count ?? 1)}
      ${row('対象', TARGET_LABELS[def.target ?? 'SINGLE'] ?? (def.target || '単体（敵）'))}
      ${def.heal != null ? row('回復力', def.heal) : ''}
    </div>
    <button class="cd-close" onclick="hideCardDetail()">閉じる</button>`;
  document.body.appendChild(bd);
  document.body.appendChild(pop);
}

function hideCardDetail() {
  document.getElementById('card-detail-backdrop')?.remove();
  document.getElementById('card-detail-popup')?.remove();
}

// ============================================================
// モーダルユーティリティ
// ============================================================

function openModal(html) {
  document.getElementById('modal-inner').innerHTML = html;
  document.getElementById('modal-overlay').style.display = 'flex';
}

function closeModal() {
  releaseDropLock(); // ドロップロック解放（保持中のみ）
  document.getElementById('modal-overlay').style.display = 'none';
}

// ============================================================
// Realtime
// ============================================================

function setupRealtime() {
  // filter なしで全変更を受信し、クライアント側で map_date を判定（filter 付きは不安定なため）
  _drillChannel = supabaseClient.channel('drill_rt', {
    config: { broadcast: { self: false } },
  })
    .on('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'drill_dug_cells',
    }, ({ new: r }) => {
      if (!r || r.map_date !== G.mapDate) return;
      G.dugCells.add(`${r.x},${r.y}`);
      G.digLocks.delete(`${r.x},${r.y}`);
      scheduleRender();
    })
    .on('postgres_changes', {
      event: '*', schema: 'public', table: 'drill_dig_locks',
    }, ({ new: r, old: o, eventType }) => {
      if (eventType === 'DELETE') {
        const key = o ? `${o.x},${o.y}` : null;
        if (key && G.digLocks.get(key)?.by !== G.userId) G.digLocks.delete(key);
      } else if (r && r.map_date === G.mapDate) {
        if (r.locked_by !== G.userId)
          G.digLocks.set(`${r.x},${r.y}`, { by: r.locked_by, exp: r.expires_at });
      }
      scheduleRender();
    })
    .on('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'drill_dropped_items',
    }, ({ new: r }) => {
      if (!r || r.map_date !== G.mapDate || r.dropper_user_id === G.userId) return;
      const key = `${r.pos_x},${r.pos_y}`;
      if (!G.droppedItems.has(key)) G.droppedItems.set(key, []);
      G.droppedItems.get(key).push({
        id: r.id, items: r.items || [],
        dropper_name: r.dropper_name || '???',
        cause_of_death: r.cause_of_death || null,
        dropped_at: r.dropped_at,
        locked_by: r.locked_by || null,
        locked_until: r.locked_until || null,
      });
      scheduleRender();
    })
    .on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'drill_dropped_items',
    }, ({ new: r }) => {
      if (!r) return;
      const key = `${r.pos_x},${r.pos_y}`;
      const list = G.droppedItems.get(key);
      if (list) {
        const d = list.find(x => x.id === r.id);
        if (d) {
          d.items = r.items || [];
          d.locked_by = r.locked_by || null;
          d.locked_until = r.locked_until || null;
        }
      }
      if (_currentDrop?.drop?.id === r.id) {
        _currentDrop.drop.items = r.items || [];
      }
      scheduleRender();
    })
    .on('postgres_changes', {
      event: 'DELETE', schema: 'public', table: 'drill_dropped_items',
    }, ({ old: r }) => {
      if (!r) return;
      // REPLICA IDENTITY FULL があれば pos_x/pos_y が取れる。なければ全スキャン
      const key = (r.pos_x != null && r.pos_y != null) ? `${r.pos_x},${r.pos_y}` : null;
      if (key) {
        const list = G.droppedItems.get(key);
        if (list) {
          const idx = list.findIndex(d => d.id === r.id);
          if (idx >= 0) list.splice(idx, 1);
          if (list.length === 0) G.droppedItems.delete(key);
        }
      } else {
        for (const [k, list] of G.droppedItems) {
          const idx = list.findIndex(d => d.id === r.id);
          if (idx >= 0) {
            list.splice(idx, 1);
            if (list.length === 0) G.droppedItems.delete(k);
            break;
          }
        }
      }
      if (_currentDrop?.drop?.id === r.id) { closeModal(); _currentDrop = null; }
      scheduleRender();
    })
    .on('postgres_changes', {
      event: '*', schema: 'public', table: 'drill_player_positions',
    }, ({ new: r }) => {
      if (!r || r.map_date !== G.mapDate) return;
      if (r.user_id !== G.userId) {
        G.otherPlayers.set(r.user_id, { x: r.x, y: r.y, avatarUrl: r.avatar_url || null });
        scheduleRender();
      } else if ((r.x !== G.px || r.y !== G.py) && Date.now() - _lastMoveTime > 2000) {
        // 2秒以内に動いていれば自分の位置エコーを無視（連打時のスナップバック防止）
        _applyRemotePos(r.x, r.y);
      }
    })
    .on('broadcast', { event: 'pos' }, ({ payload: p }) => {
      if (!p || p.date !== G.mapDate) return;
      if (p.uid !== G.userId) {
        G.otherPlayers.set(p.uid, { x: p.x, y: p.y, avatarUrl: p.av || G.otherPlayers.get(p.uid)?.avatarUrl || null });
        scheduleRender();
      } else if ((p.x !== G.px || p.y !== G.py) && Date.now() - _lastMoveTime > 2000) {
        _applyRemotePos(p.x, p.y);
      }
    })
    .subscribe((status, err) => {
      if (err) console.warn('[DrillRT]', status, err);
    });

  // ページ停止を即時検知して追い出す
  supabaseClient.channel('page_access_rt')
    .on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'page_settings',
    }, ({ new: r }) => {
      if (!r) return;
      const path = (r.path || '').replace(/\/$/, '');
      if (path === '/drill' && r.is_active === false && !G.isAdmin) {
        window.location.href = '/';
      }
    })
    .subscribe();

  // セッション監視チャンネル（別端末ログインを即時検知）
  supabaseClient
    .channel('session-guard')
    .on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'profiles',
    }, ({ new: r }) => {
      if (!r || r.discord_user_id !== G.discordId) return;
      if (r.active_session_id && r.active_session_id !== _mySessionId) {
        showKickedScreen();
      }
    })
    .subscribe();

  setupGlobalCombatRealtime();
}

// 別端末の位置を適用し、全状態をバックグラウンドで再ロード
function _applyRemotePos(x, y) {
  stopMine();
  G.px = x; G.py = y;
  G.surfaceMode = (y === START_Y);
  render();
  loadAll().then(render).catch(console.error);
}

// ============================================================
// 描画
// ============================================================

function scheduleRender() {
  if (_renderRafId !== null) return;
  _renderRafId = requestAnimationFrame(() => { _renderRafId = null; render(); });
}

function render() {
  renderView();
  renderSurfaceHome();
  renderMap();
  renderSide();
}

function showCurseOverlay(intensity = 'strong') {
  const existing = document.getElementById('curse-overlay');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.id = 'curse-overlay';
  el.dataset.intensity = intensity;
  document.body.appendChild(el);
  el.addEventListener('animationend', () => el.remove(), { once: true });
}

function renderView() {
  const sh = document.getElementById('surface-home');
  const gw = document.getElementById('game-wrap');
  if (sh) sh.style.display = G.surfaceMode ? 'flex' : 'none';
  if (gw) gw.style.display = G.surfaceMode ? 'none' : '';
}

function renderSurfaceHome() {
  const el = document.getElementById('surface-home');
  if (!el || !G.surfaceMode) return;

  const drill = DRILLS[G.equippedDrillId] || DRILLS.beginner;
  const durStr = G.drillDur === null ? '∞' : G.drillDur;
  const bpKeys = Object.keys(G.backpack).filter(k => G.backpack[k] > 0);
  const surfBw = bpWeight();
  const surfBwPct = Math.min(100, Math.round((surfBw / G.maxBpWeight) * 100));
  const surfBwColor = surfBwPct >= 90 ? '#f44336' : surfBwPct >= 60 ? '#ff9800' : '#4caf50';

  el.innerHTML = `
    <div class="sh-card">
      <div class="sh-title">⛏️ ほりほりドリル</div>
      <div class="sh-stats">
        <span>💰 ${G.drillGold}G</span>
        <span>📍 地上 (0m)</span>
      </div>
      <div class="sh-drill-info">装備: ${drill.name} ／ 耐久: ${durStr}</div>
      <div style="margin-top:8px;">
        <div style="display:flex;justify-content:space-between;font-size:.72rem;opacity:.6;margin-bottom:3px;">
          <span>🎒 リュック</span><span style="color:${surfBwColor};">${surfBw} / ${G.maxBpWeight}</span>
        </div>
        <div style="height:6px;background:rgba(255,255,255,.12);border-radius:3px;overflow:hidden;">
          <div style="height:100%;width:${surfBwPct}%;background:${surfBwColor};border-radius:3px;transition:width .3s;"></div>
        </div>
      </div>
    </div>
    <div class="sh-menu">
      <button class="sh-btn" onclick="showShop()">🛒&ensp;ショップ</button>
      <button class="sh-btn" onclick="showCraft()">🔨&ensp;クラフト</button>
      <button class="sh-btn" onclick="showSynthesize()">⚗️&ensp;合成</button>
      <button class="sh-btn" onclick="showAlchemy()">🔥&ensp;錬金窯</button>
      <button class="sh-btn" onclick="showInventory()">📦&ensp;アイテム${bpKeys.length > 0 ? `<span class="sh-badge">${bpKeys.length}</span>` : ''}</button>
      <a class="sh-btn" href="../market/index.html" style="text-decoration:none;text-align:center;">🏪&ensp;マーケット</a>
      <a class="sh-btn" href="formation.html" style="text-decoration:none;text-align:center;">⚔️&ensp;編成</a>
    </div>
    <div class="sh-dive-wrap">
      <button class="sh-dive-btn" onclick="startDive()">⛏️&ensp;地下に潜る</button>
      ${G.isAdmin ? `<a href="admin.html" style="display:block;margin-top:10px;text-align:center;font-size:.75rem;color:rgba(255,255,255,.4);text-decoration:none;">⚙️ 管理画面</a>` : ''}
    </div>
  `;
}

function startDive() {
  showDiveModal();
}

function showDiveModal() {
  const x = G.px;
  openModal(`
    <div class="modal-title">⛏️ 潜る場所を選ぶ</div>
    <div style="text-align:center;font-size:2.4rem;font-weight:700;color:#d4a853;margin:14px 0 4px;letter-spacing:.04em;" id="dive-x-disp">${x}</div>
    <div style="font-size:.72rem;opacity:.45;text-align:center;margin-bottom:14px;">X 座標</div>
    <input type="range" min="0" max="255" value="${x}" id="dive-x-slider"
      style="width:100%;accent-color:#d4a853;height:6px;margin-bottom:6px;cursor:pointer;"
      oninput="document.getElementById('dive-x-disp').textContent=this.value">
    <div style="display:flex;justify-content:space-between;font-size:.7rem;opacity:.4;margin-bottom:20px;">
      <span>0</span><span>128</span><span>255</span>
    </div>
    <button class="btn-modal-action" style="width:100%;font-size:1rem;padding:12px;" onclick="confirmDive()">⛏️ ここから潜る</button>
    <button class="btn-modal-close" onclick="closeModal()">キャンセル</button>
  `);
}

async function confirmDive() {
  const slider = document.getElementById('dive-x-slider');
  if (!slider) return;
  const x = Math.min(MAP_W - 1, Math.max(0, parseInt(slider.value, 10)));
  closeModal();
  G.px = x;
  await savePos();
  G.surfaceMode = false;
  render();
  move(0, 1);
}

function renderMap() {
  const grid = document.getElementById('map-grid');
  if (!grid) return;

  const halfW = (VP_W - 1) >> 1;
  const halfH = (VP_H - 1) >> 1;
  // O(1)ルックアップ用マップを事前構築（セルごとのO(n)線形探索を回避）
  const otherByPos = new Map();
  for (const p of G.otherPlayers.values()) otherByPos.set(`${p.x},${p.y}`, p);

  const cells = [];

  for (let vy = 0; vy < VP_H; vy++) {
    for (let vx = 0; vx < VP_W; vx++) {
      const wx = G.px - halfW + vx;
      const wy = G.py - halfH + vy;
      cells.push(buildCell(wx, wy, vx, vy, otherByPos));
    }
  }

  grid.innerHTML = cells.join('');

  document.getElementById('coord-disp').textContent = `📍 ${G.px}, ${G.py}`;
  const lyr = Math.floor(G.py / 100) + 1;
  document.getElementById('layer-disp').textContent = `第${lyr}層 (${G.py}m)`;
  document.getElementById('gold-disp').textContent = `💰 ${G.drillGold}G` + (G.lootGold > 0 ? ` (+${G.lootGold})` : '');
}

function buildCell(wx, wy, vx = 0, vy = 0, otherByPos = null) {
  // 地図外（横・下）は void
  if (wx < 0 || wx >= MAP_W || wy >= MAP_H) {
    return `<div class="mc mc-void"></div>`;
  }

  // 地上より上（空エリア）または地表行のみ skyStyle を計算（深地下では不要）
  let skyStyle = '';
  if (wy <= 0) {
    const halfH_c = (VP_H - 1) >> 1;
    const vySurf  = halfH_c - G.py;
    const skyN    = Math.max(1, vySurf + 1);
    const bgX     = `${vx / (VP_W - 1) * 100}%`;
    const bgY     = skyN > 1 ? `${vy / (skyN - 1) * 100}%` : '100%';
    skyStyle = `background:#1a3a1a url('./img/surface.png') ${bgX} ${bgY} / ${VP_W * 100}% ${skyN * 100}% no-repeat;image-rendering:pixelated;`;
  }

  if (wy < 0) {
    return `<div class="mc" style="${skyStyle}"></div>`;
  }

  // 霧：視界外は暗闇
  if (!isVisible(wx, wy)) {
    return `<div class="mc mc-fog"></div>`;
  }

  // 層ごとの背景（地下のみ）。画像ありの場合は地上と同様にVP全体で一枚展開
  let layerBg = '';
  if (wy > 0) {
    const lyr = LAYER_BG[Math.min(LAYER_BG.length - 1, Math.floor(wy / 100))];
    if (lyr.image) {
      const bgX = VP_W > 1 ? `${vx / (VP_W - 1) * 100}%` : '0%';
      const bgY = VP_H > 1 ? `${vy / (VP_H - 1) * 100}%` : '0%';
      layerBg = `background:${lyr.color} url('${lyr.image}') ${bgX} ${bgY} / ${VP_W * 100}% ${VP_H * 100}% no-repeat;image-rendering:pixelated`;
    } else {
      layerBg = `background:${lyr.color}`;
    }
  }

  const isPlayer = wx === G.px && wy === G.py;
  if (isPlayer) {
    const icon = G.avatarUrl
      ? `<img class="player-icon" src="${G.avatarUrl}" alt="" />`
      : `<div class="player-icon">⛏️</div>`;
    return `<div class="mc mc-player" style="${layerBg}">${icon}</div>`;
  }

  const key = `${wx},${wy}`;
  const otherAt = otherByPos ? otherByPos.get(key) : [...G.otherPlayers.values()].find(p => p.x === wx && p.y === wy);
  const isOther = !!otherAt;
  const isDug = G.dugCells.has(key) || wy === 0;
  const isLocked = G.digLocks.has(key) && G.digLocks.get(key).by !== G.userId;
  const isMining = G.mineTarget?.x === wx && G.mineTarget?.y === wy;

  if (isDug) {
    // 宝箱が開封済みでも残りアイテムがあれば宝箱として描画
    const hasTreasureDrop = wy > 0 && G.treasureMap?.has(key) &&
      G.droppedItems?.get(key)?.some(d => d.cause_of_death === 'treasure');
    if (hasTreasureDrop) {
      const typeId  = G.treasureMap.get(key);
      const typeDef = TREASURE_TYPES[typeId] ?? {};
      const chestName = typeDef.name ?? '宝箱';
      const imgEl = typeDef.imageUrl ? `<img class="cell-chest-icon" src="${typeDef.imageUrl}" alt="">` : '';
      return `<div class="mc mc-treasure" style="${layerBg}" title="${escHtml(chestName)}（残りあり）">${imgEl}</div>`;
    }

    const base = wy === 0 ? 'mc-surf' : 'mc-dug';
    let inner = '';
    // モンスターオーバーレイ
    const combatAtCell = G.activeCombats?.get(key);
    if (combatAtCell) {
      const mDef = combatAtCell.monster_def ?? {};
      inner += mDef.imageUrl
        ? `<img class="cell-monster-icon" src="${mDef.imageUrl}" alt="${escHtml(mDef.name||'')}" title="${escHtml(mDef.name||'モンスター')}">`
        : `<div class="cell-monster-icon" title="${escHtml(mDef.name||'モンスター')}">${mDef.icon || '👾'}</div>`;
    }
    if (isOther) {
      inner += otherAt.avatarUrl
        ? `<img class="player-icon other-icon" src="${otherAt.avatarUrl}" alt="" />`
        : `<div class="player-icon other-icon">🧑</div>`;
    }
    if (G.droppedItems?.has(`${wx},${wy}`)) {
      inner += `<div class="player-icon other-icon" style="font-size:.85rem;" title="落とし物あり">📦</div>`;
    }
    // 地表行は sky style、地下は層別背景色
    const cellStyle = wy === 0 ? ` style="${skyStyle}"` : ` style="${layerBg}"`;
    return `<div class="mc ${base}"${cellStyle}>${inner}</div>`;
  }

  const mat = cellMat(wx, wy);
  if (!mat) return `<div class="mc mc-void"></div>`;

  const m = MATS[mat];
  let extra = '';
  if (isMining) {
    const prog = Math.round(((m.hp - (G.mineHP[key] ?? m.hp)) / m.hp) * 100);
    extra = `<div class="mine-bar" style="width:${prog}%"></div>`;
  }
  const lockCls = isLocked ? ' mc-lock' : '';
  const mineCls = isMining ? ' mc-mining' : '';
  const lockIcon = isLocked && !isMining ? '🔒' : '';

  if (mat === 'treasure') {
    const typeId  = G.treasureMap.get(key);
    const typeDef = TREASURE_TYPES[typeId] ?? {};
    const chestName = typeDef.name ?? '宝箱';
    const imgEl = typeDef.imageUrl
      ? `<img class="cell-chest-icon" src="${typeDef.imageUrl}" alt="">`
      : '';
    return `<div class="mc mc-treasure${lockCls}${mineCls}" title="${escHtml(chestName)}">${lockIcon}${extra}${imgEl}</div>`;
  }

  return `<div class="mc ${m.cls}${lockCls}${mineCls}" title="${m.name}">${lockIcon}${extra}</div>`;
}

function renderSide() {
  // ドリル情報
  const drill = DRILLS[G.equippedDrillId] || DRILLS.beginner;
  const durStr = G.drillDur === null ? '∞' : G.drillDur;
  setHTML('drill-info', `
    <div>${drill.name}</div>
    <div>威力: ${drill.power}</div>
    <div>耐久: ${durStr}</div>
  `);

  // HP表示
  const hpPct   = Math.max(0, Math.round((G.hp / G.maxHp) * 100));
  const hpColor = hpPct > 50 ? '#6bde9b' : hpPct > 20 ? '#ffc107' : '#ff5555';
  const hpBar   = `<div class="mob-dur-wrap" style="min-width:90px;">
    <span style="font-size:.72rem;opacity:.7;">❤️ HP</span>
    <div class="mob-dur-bar"><div class="mob-dur-fill" style="width:${hpPct}%;background:${hpColor};"></div></div>
    <span style="color:${hpColor};font-size:.78rem;">${G.hp}</span>
  </div>`;

  // モバイル用ドリルバー
  let durHtml;
  if (G.drillDur === null) {
    durHtml = `<span style="opacity:.6;">耐久 ∞</span>`;
  } else {
    const pct = Math.max(0, Math.round((G.drillDur / (drill.dur || 1)) * 100));
    const color = pct > 50 ? '#6bde9b' : pct > 20 ? '#ffc107' : '#ff5555';
    durHtml = `
      <span>耐久</span>
      <div class="mob-dur-bar"><div class="mob-dur-fill" style="width:${pct}%;background:${color};"></div></div>
      <span style="color:${color};">${G.drillDur}</span>
    `;
  }
  const mbw = bpWeight();
  const mbwPct = Math.min(100, Math.round((mbw / G.maxBpWeight) * 100));
  const mbwColor = mbwPct >= 100 ? '#ff5555' : mbwPct > 70 ? '#ffc107' : '#6bde9b';
  const bpBar = `<div class="mob-dur-wrap" style="min-width:70px;">
    <span style="font-size:.68rem;opacity:.6;">🎒</span>
    <div class="mob-dur-bar"><div class="mob-dur-fill" style="width:${mbwPct}%;background:${mbwColor};"></div></div>
    <span style="color:${mbwColor};font-size:.72rem;">${mbw}</span>
  </div>`;
  setHTML('mob-drill-bar', `
    <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">⛏️ ${drill.name}</span>
    <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
      <span style="opacity:.75;white-space:nowrap;">威力 ${drill.power}</span>
      <div class="mob-dur-wrap" style="margin-left:0;">${durHtml}</div>
      ${hpBar}
      ${bpBar}
    </div>
  `);

  // ステータス
  const lyr = Math.floor(G.py / 100) + 1;
  setHTML('status-info', `
    <div>📍 ${G.px}, ${G.py}</div>
    <div>第${lyr}層</div>
    <div>💰 ${G.drillGold}G${G.lootGold > 0 ? ` <span style="color:#f0c060;">(+${G.lootGold} 戦利品)</span>` : ''}</div>
    <div style="margin-top:4px;">
      <div style="font-size:.75rem;opacity:.65;margin-bottom:2px;">❤️ HP ${G.hp} / ${G.maxHp}</div>
      <div style="height:6px;background:rgba(255,255,255,.15);border-radius:3px;overflow:hidden;">
        <div style="width:${hpPct}%;height:100%;background:${hpColor};transition:width .3s;"></div>
      </div>
    </div>
    ${G.mineTarget ? '<div style="margin-top:4px;">⛏️ 掘削中...</div>' : ''}
  `);

  // リュック
  const bpItems = Object.entries(G.backpack).filter(([, v]) => v > 0);
  const bw = bpWeight();
  const bwPct = Math.min(100, Math.round((bw / G.maxBpWeight) * 100));
  const bwColor = bwPct >= 100 ? '#ff5555' : bwPct > 70 ? '#ffc107' : '#6bde9b';
  setHTML('backpack-disp', `
    <div style="margin-bottom:5px;">
      <div style="display:flex;justify-content:space-between;font-size:.7rem;margin-bottom:2px;">
        <span style="opacity:.55;">容量</span>
        <span style="color:${bwColor};">${bw}/${G.maxBpWeight}</span>
      </div>
      <div style="height:4px;background:rgba(255,255,255,.15);border-radius:2px;overflow:hidden;">
        <div style="width:${bwPct}%;height:100%;background:${bwColor};border-radius:2px;"></div>
      </div>
    </div>
    ${bpItems.length === 0 ? '<div style="opacity:.5;font-size:.78rem;">空</div>' : bpItems.map(([k, v]) => `<div>${ITEM_NAMES[k]||k}: ${v}</div>`).join('')}
  `);
}

function setHTML(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

// ============================================================
// ログ
// ============================================================

function log(msg) {
  const entry = `<div>${msg}</div>`;
  G.logs.unshift(msg);
  if (G.logs.length > 60) G.logs.pop();

  const logDisp = document.getElementById('log-disp');
  if (logDisp) logDisp.innerHTML = G.logs.slice(0, 30).map(l => `<div>${l}</div>`).join('');

  const logMob = document.getElementById('log-mobile-inner');
  if (logMob) logMob.innerHTML = G.logs.slice(0, 4).map(l => `<div>${l}</div>`).join('');
}

// ============================================================
// 入力
// ============================================================

function handleClick(wx, wy) {
  const dx = wx - G.px, dy = wy - G.py;
  if (dx === 0 && dy === 0) return;
  if (Math.abs(dx) >= Math.abs(dy)) move(dx > 0 ? 1 : -1, 0);
  else move(0, dy > 0 ? 1 : -1);
}

function setupInput() {
  // モバイルアクションボタン（地下専用: アイテム・リュック・戦利品・ログ）
  document.getElementById('btn-items')?.addEventListener('click', showItems);
  document.getElementById('btn-bag')?.addEventListener('click', () => showInventory('bag_mats'));
  document.getElementById('btn-loot')?.addEventListener('click', showLoot);
  document.getElementById('btn-log')?.addEventListener('click', showLogModal);

  // PC 左パネルボタン
  document.getElementById('btn-drills-pc')?.addEventListener('click', showDrills);
  document.getElementById('btn-bag-pc')?.addEventListener('click', () => showInventory('bag_mats'));
  document.getElementById('btn-loot-pc')?.addEventListener('click', showLoot);

  // キーボード（リピートは無視して1押し1歩）
  document.addEventListener('keydown', e => {
    if (e.repeat) return;
    if (document.getElementById('modal-overlay').style.display !== 'none') {
      const ov = document.getElementById('modal-overlay');
      if (e.key === 'Escape' && !ov.dataset.eventModal && !ov.dataset.combatModal) closeModal();
      return;
    }
    switch (e.key) {
      case 'ArrowUp': case 'w': case 'W': e.preventDefault(); move(0, -1); break;
      case 'ArrowDown': case 's': case 'S': e.preventDefault(); move(0, 1); break;
      case 'ArrowLeft': case 'a': case 'A': e.preventDefault(); move(-1, 0); break;
      case 'ArrowRight': case 'd': case 'D': e.preventDefault(); move(1, 0); break;
      case 'Escape': stopMine(); break;
    }
  });

  // PC マウスクリック（viewport全体で拾い、クリック先へ1歩進む）
  const vp = document.getElementById('map-viewport');
  vp?.addEventListener('click', e => {
    if (G.surfaceMode) return;
    if (G.mineTarget) { stopMine(); render(); return; }
    const rect = vp.getBoundingClientRect();
    const vx = Math.floor((e.clientX - rect.left) / (rect.width  / VP_W));
    const vy = Math.floor((e.clientY - rect.top)  / (rect.height / VP_H));
    handleClick(G.px - ((VP_W - 1) >> 1) + vx, G.py - ((VP_H - 1) >> 1) + vy);
  });

  // タブ復帰・アプリ再表示時に最新状態を強制取得（別端末操作への追従）
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && G.userId) {
      loadAll().then(render).catch(console.error);
    }
  });

  // タッチ方向入力（マップを×字で4分割: 中心からの相対位置で上下左右判定）
  vp?.addEventListener('touchstart', e => {
    e.preventDefault();
    const rect = vp.getBoundingClientRect();
    const relX = e.touches[0].clientX - rect.left - rect.width / 2;
    const relY = e.touches[0].clientY - rect.top - rect.height / 2;
    if (G.mineTarget) { stopMine(); render(); return; }
    if (Math.abs(relX) > Math.abs(relY)) move(relX > 0 ? 1 : -1, 0);
    else move(0, relY > 0 ? 1 : -1);
  }, { passive: false });

  // オーバーレイ外クリックで閉じる（イベント・戦闘モーダル中は無視）
  document.getElementById('modal-overlay')?.addEventListener('click', e => {
    const ov = document.getElementById('modal-overlay');
    if (e.target === ov && !ov.dataset.eventModal && !ov.dataset.combatModal) closeModal();
  });
}

// ============================================================
// 定期メンテナンス
// ============================================================

function periodicCleanup() {
  const now = Date.now();
  for (const [key, lock] of G.digLocks) {
    if (lock.by !== G.userId && new Date(lock.exp).getTime() < now) {
      G.digLocks.delete(key);
    }
  }
}

async function handleMapReset() {
  const oldX = G.px, oldY = G.py;
  stopMine();
  closeModal();
  clearCombatState();
  C.active = false;
  log('🌅 マップがリセットされました。新しいマップへ移行中...');

  await ensureSeed();
  genTreasures(G.seed);

  if (oldY > 0) {
    // 旧位置のブロックを新マップで消去（競合失敗は無視）
    await supabaseClient.from('drill_dug_cells')
      .insert({ map_date: G.mapDate, x: oldX, y: oldY, dug_by: G.userId });
    // 位置を新マップ日付で先に保存（loadAll が正しく拾えるよう）
    await supabaseClient.from('drill_player_positions').upsert({
      user_id: G.userId, map_date: G.mapDate, x: oldX, y: oldY,
      avatar_url: G.avatarUrl, updated_at: new Date().toISOString(),
    });
  }

  await loadAll();
  log('✅ 新しいマップへ移行しました');
  render();
}

// HP・ゴールド・リュックを10秒ごとにDBから再取得（Realtime取りこぼし補完）
async function periodicStateSync() {
  if (gameDate() !== G.mapDate) { await handleMapReset(); return; }
  if (G.surfaceMode) return;
  try {
    const [profRes, bpRes] = await Promise.all([
      supabaseClient.from('profiles').select('drill_gold,drill_hp,drill_ap,drill_loot_gold,active_session_id').eq('discord_user_id', G.discordId).single(),
      supabaseClient.from('drill_backpack').select('item_id,quantity').eq('user_id', G.userId),
    ]);
    let changed = false;
    if (profRes.data) {
      const p = profRes.data;
      // 多重接続チェック：DB上のセッションIDが自分と違えばキック
      if (p.active_session_id && p.active_session_id !== _mySessionId) {
        showKickedScreen();
        return;
      }
      if (p.drill_gold != null && p.drill_gold !== G.drillGold)  { G.drillGold    = p.drill_gold; changed = true; }
      if (p.drill_loot_gold != null && p.drill_loot_gold !== G.lootGold) { G.lootGold = p.drill_loot_gold; changed = true; }
      if (p.drill_hp   != null && p.drill_hp   !== G.hp)         { G.hp           = p.drill_hp;   changed = true; }
      if (p.drill_ap   != null && p.drill_ap   !== G.persistedAp){ G.persistedAp  = p.drill_ap; }
    }
    if (bpRes.data) {
      const bp = {};
      for (const r of bpRes.data) if ((r.quantity ?? 0) > 0) bp[r.item_id] = r.quantity;
      const bpStr = JSON.stringify(bp);
      if (bpStr !== JSON.stringify(G.backpack)) { G.backpack = bp; changed = true; }
    }
    if (changed) renderSide();
  } catch (e) { /* ignore */ }
}

// ============================================================
// 初期化
// ============================================================

async function initDrillGame() {
  const { data: { user } } = await supabaseClient.auth.getUser();
  if (!user) { window.location.href = '../login/index.html'; return; }
  G.userId = user.id;
  G.discordId = user.user_metadata?.provider_id || null;
  G.avatarUrl = user.user_metadata?.avatar_url || null;
  G.displayName = user.user_metadata?.name || user.user_metadata?.full_name || '名無し';

  if (typeof ADMIN_DISCORD_IDS !== 'undefined' && ADMIN_DISCORD_IDS.includes(G.discordId)) {
    G.isAdmin = true;
  }

  await claimSession(); // 多重接続防止：このデバイスのセッションを確保
  await loadCardDefs();
  await loadGameConfig();
  G.maxHp = BASE_HP;  // loadGameConfig後にBASE_HPが確定するので here
  G.hp = G.maxHp;
  await loadStartX();
  await ensureSeed();
  genTreasures(G.seed);
  await loadAll();
  applyMemoryBonuses();
  setupInput();
  setupRealtime();
  render();
  const _dbRestored = await restoreCombatFromDb();
  if (!_dbRestored) restoreCombatState();
  log('⛏️ ほりほりドリルへようこそ！');
  setInterval(periodicCleanup, 15000);
  setInterval(periodicStateSync, 10000);
}
