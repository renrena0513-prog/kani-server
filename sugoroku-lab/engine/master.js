// =====================================================================
// すごろくダンジョン 試作版 ― 設定データ（マスターデータ）
// ここにある数値・スキル・モンスター・マップはすべて画面の「設定」から
// JSON で書き換えられる。ゲームのロジックはこのデータだけを見て動く。
// =====================================================================
//
// ■ スキル効果 effects の書き方（上から順に処理）
//   { type, target, v, stat, dur, hits }
//   type:
//     phys      物理ダメージ v（バフ・デバフの影響を受ける）
//     magic     魔法の固定ダメージ v（二重詠唱中は2回発動）
//     selfdmg   自身へ v ダメージ
//     heal      v 回復
//     healpct   最大HPの v% 回復
//     buff      stat(atk/def) を v 段階上昇
//     debuff    stat(atk/def) を v 段階下降
//     reroll    再行動（1R最大3行動）
//     revive    戦闘不能者を最大HPの v% で蘇生
//     doublecast 二重詠唱（dur ラウンド）
//     cleardebuff stat(atk/def/all) のデバフ解除
//     clearbuff   stat(atk/def/all) のバフ解除
//     steal     敵の全バフを奪って自身に付与
//     void      魔王専用：自身の全デバフ解除 or プレイヤー全員の全バフ解除
//     none      何もしない
//   target（プレイヤー側）:
//     enemy 敵 / self 自身 / ally 味方単体を選択 / allies 生存味方全員
//     deadAlly 戦闘不能の味方を選択 / chosen 直前に選んだ対象
//   target（モンスター側）:
//     one ランダム1人 / two 異なる2人 / all 全員 / each 1回ごとに抽選（hits回）/ self 自身
//   モンスターの v は数値のほか ref: 'normal'|'strong'|'all'（Tier別基礎ダメージ）と mul（倍率）でも指定可

export const DEFAULT_CONFIG = {
    version: 'proto-4',

    game: {
        players: 4,
        entryFee: 10000,
        turnLimit: 10,
        chestBase: 11,            // 宝箱数 = chestBase − クリアターン
        maxStage: 3,              // バフ・デバフ最大段階
        statusDuration: 3,        // バフ・デバフ持続ラウンド
        maxActionsPerRound: 3,    // 再行動込みの1R最大行動数
        initialFaces: 6,          // 初期サイコロ面数
        candidateCount: 2,        // 抽選で提示する候補数
        eventDamageMinHp: 1,      // イベントダメージで減るHPの下限
        levelUpUpgrade: true,     // レベルアップ時に全員がサイコロ強化（上がったレベル数ぶん）
        levelUpUpgradeMaxTier: 5, // レベルアップ強化の最大Tier（Tierはレベル別確率で抽選）
        upgradeGenrePick: true,   // 強化時にジャンルを選べる（候補の一部をそのジャンルから必ず抽選）
        upgradeGenreCount: 1,     // 選んだジャンルから出す候補の数（残りは全ジャンルからランダム）
    },

    levels: [
        { lv: 1, exp: 0, maxHp: 150 },
        { lv: 2, exp: 100, maxHp: 200 },
        { lv: 3, exp: 250, maxHp: 250 },
        { lv: 4, exp: 450, maxHp: 300 },
        { lv: 5, exp: 700, maxHp: 350 },
    ],

    // レベル別 Tier 抽選確率 [T1, T2, T3, T4, T5]（%）
    tierRates: {
        1: [100, 0, 0, 0, 0],
        2: [40, 60, 0, 0, 0],
        3: [15, 35, 50, 0, 0],
        4: [5, 15, 30, 50, 0],
        5: [0, 5, 15, 30, 50],
    },

    // 有効段階ごとの倍率
    stageMult: {
        '3': { atk: 3.0, def: 0.5 },
        '2': { atk: 2.0, def: 0.7 },
        '1': { atk: 1.5, def: 0.9 },
        '0': { atk: 1.0, def: 1.0 },
        '-1': { atk: 0.9, def: 1.1 },
        '-2': { atk: 0.7, def: 1.3 },
        '-3': { atk: 0.5, def: 1.5 },
    },

    genres: { phys: '物理', magic: '魔法', heal: '回復', status: '状態異常' },

    skills: [
        // ---- Tier1 ----
        { id: 'S001', name: '攻撃', tier: 1, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 10 }] },
        { id: 'S002', name: '斬撃', tier: 1, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 15 }] },
        { id: 'S003', name: '強斬撃', tier: 1, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 20 }] },
        { id: 'S008', name: '捨て身', tier: 1, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 30 }, { type: 'selfdmg', target: 'self', v: 10 }] },
        { id: 'S007', name: '吸血', tier: 1, genre: 'magic', effects: [{ type: 'magic', target: 'enemy', v: 10 }, { type: 'heal', target: 'self', v: 10 }] },
        { id: 'S016', name: 'ファイア', tier: 1, genre: 'magic', effects: [{ type: 'magic', target: 'enemy', v: 30 }] },
        { id: 'S004', name: '応急手当', tier: 1, genre: 'heal', effects: [{ type: 'heal', target: 'ally', v: 30 }] },
        { id: 'S006', name: 'ヒール', tier: 1, genre: 'heal', effects: [{ type: 'heal', target: 'allies', v: 10 }] },
        { id: 'S010', name: '激励', tier: 1, genre: 'status', effects: [{ type: 'buff', target: 'ally', stat: 'atk', v: 1 }] },
        { id: 'S011', name: '加護', tier: 1, genre: 'status', effects: [{ type: 'buff', target: 'ally', stat: 'def', v: 1 }] },
        { id: 'S012', name: '威嚇', tier: 1, genre: 'status', effects: [{ type: 'debuff', target: 'enemy', stat: 'atk', v: 1 }] },
        { id: 'S013', name: '崩し', tier: 1, genre: 'status', effects: [{ type: 'debuff', target: 'enemy', stat: 'def', v: 1 }] },
        // ---- Tier2 ----
        { id: 'S017', name: '強打', tier: 2, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 25 }] },
        { id: 'S018', name: '重斬撃', tier: 2, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 30 }] },
        { id: 'S022', name: '狂戦士', tier: 2, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 45 }, { type: 'selfdmg', target: 'self', v: 15 }] },
        { id: 'S030', name: '追撃', tier: 2, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 15 }, { type: 'reroll', target: 'self' }] },
        { id: 'S021', name: '吸血斬り', tier: 2, genre: 'magic', effects: [{ type: 'magic', target: 'enemy', v: 20 }, { type: 'heal', target: 'self', v: 25 }] },
        { id: 'S032', name: 'ファイアボール', tier: 2, genre: 'magic', effects: [{ type: 'magic', target: 'enemy', v: 50 }] },
        { id: 'S005', name: '治癒', tier: 2, genre: 'heal', effects: [{ type: 'heal', target: 'ally', v: 50 }] },
        { id: 'S020', name: '全体ヒール', tier: 2, genre: 'heal', effects: [{ type: 'heal', target: 'allies', v: 30 }] },
        { id: 'S086', name: '浄化', tier: 2, genre: 'heal', effects: [{ type: 'cleardebuff', target: 'ally', stat: 'all' }] },
        { id: 'S024', name: '戦士の祝福', tier: 2, genre: 'status', effects: [{ type: 'buff', target: 'ally', stat: 'atk', v: 2 }] },
        { id: 'S025', name: '守護の祝福', tier: 2, genre: 'status', effects: [{ type: 'buff', target: 'ally', stat: 'def', v: 2 }] },
        { id: 'S026', name: '戦いの歌', tier: 2, genre: 'status', effects: [{ type: 'buff', target: 'allies', stat: 'atk', v: 1 }] },
        { id: 'S027', name: '守りの歌', tier: 2, genre: 'status', effects: [{ type: 'buff', target: 'allies', stat: 'def', v: 1 }] },
        { id: 'S044', name: '呪縛', tier: 2, genre: 'status', effects: [{ type: 'debuff', target: 'enemy', stat: 'atk', v: 2 }] },
        { id: 'S045', name: '装甲破壊', tier: 2, genre: 'status', effects: [{ type: 'debuff', target: 'enemy', stat: 'def', v: 2 }] },
        { id: 'S090', name: '破気', tier: 2, genre: 'status', effects: [{ type: 'clearbuff', target: 'enemy', stat: 'atk' }] },
        { id: 'S091', name: '破壁', tier: 2, genre: 'status', effects: [{ type: 'clearbuff', target: 'enemy', stat: 'def' }] },
        // ---- Tier3 ----
        { id: 'S033', name: '剛斬', tier: 3, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 40 }] },
        { id: 'S034', name: '粉砕', tier: 3, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 50 }] },
        { id: 'S038', name: '決死の一撃', tier: 3, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 75 }, { type: 'selfdmg', target: 'self', v: 25 }] },
        { id: 'S046', name: '猛攻', tier: 3, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 25 }, { type: 'reroll', target: 'self' }] },
        { id: 'S037', name: '生命吸収', tier: 3, genre: 'magic', effects: [{ type: 'magic', target: 'enemy', v: 35 }, { type: 'heal', target: 'self', v: 45 }] },
        { id: 'S048', name: 'フレイム', tier: 3, genre: 'magic', effects: [{ type: 'magic', target: 'enemy', v: 100 }] },
        { id: 'S085', name: '二重詠唱', tier: 3, genre: 'magic', effects: [{ type: 'doublecast', target: 'self', dur: 3 }] },
        { id: 'S035', name: '大治癒', tier: 3, genre: 'heal', effects: [{ type: 'heal', target: 'ally', v: 90 }] },
        { id: 'S036', name: '大ヒール', tier: 3, genre: 'heal', effects: [{ type: 'heal', target: 'allies', v: 45 }] },
        { id: 'S039', name: '復活の光', tier: 3, genre: 'heal', effects: [{ type: 'revive', target: 'deadAlly', v: 50 }] },
        { id: 'S087', name: '癒やしの波動', tier: 3, genre: 'heal', effects: [{ type: 'heal', target: 'allies', v: 30 }, { type: 'cleardebuff', target: 'allies', stat: 'atk' }] },
        { id: 'S093', name: '守護の波動', tier: 3, genre: 'heal', effects: [{ type: 'heal', target: 'allies', v: 30 }, { type: 'cleardebuff', target: 'allies', stat: 'def' }] },
        { id: 'S081', name: '勇気の歌', tier: 3, genre: 'status', effects: [{ type: 'buff', target: 'allies', stat: 'atk', v: 1 }, { type: 'buff', target: 'allies', stat: 'def', v: 1 }] },
        { id: 'S082', name: '弱体の呪い', tier: 3, genre: 'status', effects: [{ type: 'debuff', target: 'enemy', stat: 'atk', v: 1 }, { type: 'debuff', target: 'enemy', stat: 'def', v: 1 }] },
        { id: 'S092', name: 'ディスペル', tier: 3, genre: 'status', effects: [{ type: 'clearbuff', target: 'enemy', stat: 'all' }] },
        // ---- Tier4 ----
        { id: 'S049', name: '破壊斬', tier: 4, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 60 }] },
        { id: 'S050', name: '極斬', tier: 4, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 80 }] },
        { id: 'S054', name: '命の代償', tier: 4, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 120 }, { type: 'selfdmg', target: 'self', v: 40 }] },
        { id: 'S062', name: '連続猛攻', tier: 4, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 40 }, { type: 'reroll', target: 'self' }] },
        { id: 'S053', name: '吸命撃', tier: 4, genre: 'magic', effects: [{ type: 'magic', target: 'enemy', v: 60 }, { type: 'heal', target: 'self', v: 75 }] },
        { id: 'S064', name: 'インフェルノ', tier: 4, genre: 'magic', effects: [{ type: 'magic', target: 'enemy', v: 150 }] },
        { id: 'S051', name: '超治癒', tier: 4, genre: 'heal', effects: [{ type: 'heal', target: 'ally', v: 120 }] },
        { id: 'S052', name: '超ヒール', tier: 4, genre: 'heal', effects: [{ type: 'heal', target: 'allies', v: 75 }] },
        { id: 'S055', name: '守護の復活', tier: 4, genre: 'heal', effects: [{ type: 'revive', target: 'deadAlly', v: 50 }, { type: 'buff', target: 'chosen', stat: 'def', v: 2 }] },
        { id: 'S088', name: '聖なる祈り', tier: 4, genre: 'heal', effects: [{ type: 'heal', target: 'allies', v: 60 }, { type: 'cleardebuff', target: 'allies', stat: 'all' }] },
        { id: 'S058', name: '英雄の号令', tier: 4, genre: 'status', effects: [{ type: 'buff', target: 'allies', stat: 'atk', v: 2 }] },
        { id: 'S059', name: '鉄壁の陣', tier: 4, genre: 'status', effects: [{ type: 'buff', target: 'allies', stat: 'def', v: 2 }] },
        { id: 'S076', name: '神罰', tier: 4, genre: 'status', effects: [{ type: 'phys', target: 'enemy', v: 60 }, { type: 'debuff', target: 'enemy', stat: 'def', v: 2 }] },
        { id: 'S077', name: '絶望', tier: 4, genre: 'status', effects: [{ type: 'phys', target: 'enemy', v: 60 }, { type: 'debuff', target: 'enemy', stat: 'atk', v: 2 }] },
        // ---- Tier5 ----
        { id: 'S065', name: '神撃', tier: 5, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 100 }] },
        { id: 'S066', name: '終焉の刃', tier: 5, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 120 }] },
        { id: 'S078', name: '無双', tier: 5, genre: 'phys', effects: [{ type: 'phys', target: 'enemy', v: 70 }, { type: 'reroll', target: 'self' }] },
        { id: 'S069', name: '魂の捕食', tier: 5, genre: 'magic', effects: [{ type: 'magic', target: 'enemy', v: 100 }, { type: 'heal', target: 'self', v: 120 }] },
        { id: 'S080', name: 'メテオ', tier: 5, genre: 'magic', effects: [{ type: 'magic', target: 'enemy', v: 200 }] },
        { id: 'S067', name: '完全治癒', tier: 5, genre: 'heal', effects: [{ type: 'heal', target: 'ally', v: 180 }] },
        { id: 'S068', name: '聖域', tier: 5, genre: 'heal', effects: [{ type: 'heal', target: 'allies', v: 100 }] },
        { id: 'S071', name: '奇跡の復活', tier: 5, genre: 'heal', effects: [{ type: 'revive', target: 'deadAlly', v: 50 }, { type: 'buff', target: 'chosen', stat: 'def', v: 3 }] },
        { id: 'S094', name: '女神の祝福', tier: 5, genre: 'heal', effects: [{ type: 'heal', target: 'allies', v: 100 }, { type: 'cleardebuff', target: 'allies', stat: 'all' }] },
        { id: 'S074', name: '神の祝福', tier: 5, genre: 'status', effects: [{ type: 'buff', target: 'allies', stat: 'atk', v: 2 }, { type: 'buff', target: 'allies', stat: 'def', v: 2 }] },
        { id: 'S075', name: '深淵の呪い', tier: 5, genre: 'status', effects: [{ type: 'debuff', target: 'enemy', stat: 'atk', v: 2 }, { type: 'debuff', target: 'enemy', stat: 'def', v: 2 }] },
        { id: 'S089', name: '強奪', tier: 5, genre: 'status', effects: [{ type: 'steal', target: 'enemy' }] },
    ],

    // Tier別基礎ダメージ
    tierDamage: {
        1: { normal: 10, strong: 20, all: 5 },
        2: { normal: 20, strong: 35, all: 10 },
        3: { normal: 30, strong: 50, all: 20 },
        4: { normal: 45, strong: 70, all: 30 },
        5: { normal: 60, strong: 100, all: 40 },
    },

    monsters: [
        { id: 'M01', name: 'スライム', tier: 1, hp: 80, exp: 25, ai: 'standard' },
        { id: 'M02', name: 'ゴブリン', tier: 1, hp: 100, exp: 30, ai: 'attack' },
        { id: 'M03', name: 'コウモリ', tier: 1, hp: 90, exp: 25, ai: 'magic' },
        { id: 'M04', name: 'キノコモンスター', tier: 1, hp: 110, exp: 30, ai: 'tank' },
        { id: 'M05', name: 'スケルトン', tier: 1, hp: 120, exp: 35, ai: 'gamble' },
        { id: 'M06', name: 'オーク', tier: 2, hp: 180, exp: 45, ai: 'standard' },
        { id: 'M07', name: 'ウルフ', tier: 2, hp: 160, exp: 40, ai: 'attack' },
        { id: 'M08', name: 'ゴーレム', tier: 2, hp: 250, exp: 55, ai: 'tank' },
        { id: 'M09', name: 'ダークメイジ', tier: 2, hp: 150, exp: 45, ai: 'magic' },
        { id: 'M10', name: 'ミミック', tier: 2, hp: 200, exp: 60, ai: 'gamble' },
        { id: 'M11', name: 'ミノタウロス', tier: 3, hp: 350, exp: 75, ai: 'attack' },
        { id: 'M12', name: 'ワイバーン', tier: 3, hp: 320, exp: 70, ai: 'standard' },
        { id: 'M13', name: 'リッチ', tier: 3, hp: 300, exp: 80, ai: 'magic' },
        { id: 'M14', name: 'デスナイト', tier: 3, hp: 400, exp: 85, ai: 'gamble' },
        { id: 'M15', name: 'キングスライム', tier: 3, hp: 450, exp: 90, ai: 'tank' },
        { id: 'M16', name: 'デーモン', tier: 4, hp: 550, exp: 100, ai: 'standard' },
        { id: 'M17', name: 'ヒュドラ', tier: 4, hp: 650, exp: 110, ai: 'attack' },
        { id: 'M18', name: 'アークメイジ', tier: 4, hp: 500, exp: 100, ai: 'magic' },
        { id: 'M19', name: 'アイアンゴーレム', tier: 4, hp: 700, exp: 120, ai: 'tank' },
        { id: 'M20', name: 'ダークドラゴン', tier: 4, hp: 600, exp: 115, ai: 'gamble' },
        { id: 'M21', name: '魔王の騎士', tier: 5, hp: 850, exp: 150, ai: 'standard' },
        { id: 'M22', name: 'エンシェントドラゴン', tier: 5, hp: 1000, exp: 180, ai: 'attack' },
        { id: 'M23', name: '深淵の悪魔', tier: 5, hp: 900, exp: 160, ai: 'magic' },
        { id: 'M24', name: '死神', tier: 5, hp: 800, exp: 150, ai: 'gamble' },
        { id: 'M25', name: '混沌の巨神', tier: 5, hp: 1100, exp: 200, ai: 'tank' },
    ],

    // モンスターの6面サイコロ（行動タイプ別）
    monsterAI: {
        standard: {
            name: '標準',
            faces: [
                { name: '通常攻撃', effects: [{ type: 'phys', target: 'one', ref: 'normal' }] },
                { name: '通常攻撃', effects: [{ type: 'phys', target: 'one', ref: 'normal' }] },
                { name: '強攻撃', effects: [{ type: 'phys', target: 'one', ref: 'strong' }] },
                { name: '全体攻撃', effects: [{ type: 'phys', target: 'all', ref: 'all' }] },
                { name: '攻撃力アップ', effects: [{ type: 'buff', target: 'self', stat: 'atk', v: 1 }] },
                { name: '様子を見ている', effects: [{ type: 'none' }] },
            ],
        },
        attack: {
            name: '攻撃',
            faces: [
                { name: '通常攻撃', effects: [{ type: 'phys', target: 'one', ref: 'normal' }] },
                { name: '通常攻撃', effects: [{ type: 'phys', target: 'one', ref: 'normal' }] },
                { name: '強攻撃', effects: [{ type: 'phys', target: 'one', ref: 'strong' }] },
                { name: '強攻撃', effects: [{ type: 'phys', target: 'one', ref: 'strong' }] },
                { name: '全体攻撃', effects: [{ type: 'phys', target: 'all', ref: 'all' }] },
                { name: '攻撃力大アップ', effects: [{ type: 'buff', target: 'self', stat: 'atk', v: 2 }] },
            ],
        },
        magic: {
            name: '魔法',
            faces: [
                { name: '単体魔法', effects: [{ type: 'magic', target: 'one', ref: 'normal' }] },
                { name: '全体魔法', effects: [{ type: 'magic', target: 'all', ref: 'all' }] },
                { name: '全体魔法', effects: [{ type: 'magic', target: 'all', ref: 'all' }] },
                { name: '強魔法', effects: [{ type: 'magic', target: 'one', ref: 'strong' }] },
                { name: '弱体の呪文', effects: [{ type: 'debuff', target: 'one', stat: 'atk', v: 1 }, { type: 'debuff', target: 'one', stat: 'def', v: 1 }] },
                { name: '様子を見ている', effects: [{ type: 'none' }] },
            ],
        },
        tank: {
            name: '耐久',
            faces: [
                { name: '通常攻撃', effects: [{ type: 'phys', target: 'one', ref: 'normal' }] },
                { name: '通常攻撃', effects: [{ type: 'phys', target: 'one', ref: 'normal' }] },
                { name: '強攻撃', effects: [{ type: 'phys', target: 'one', ref: 'strong' }] },
                { name: '全体攻撃', effects: [{ type: 'phys', target: 'all', ref: 'all' }] },
                { name: '守備力大アップ', effects: [{ type: 'buff', target: 'self', stat: 'def', v: 2 }] },
                { name: '自己再生', effects: [{ type: 'healpct', target: 'self', v: 10 }] },
            ],
        },
        gamble: {
            name: 'ギャンブル',
            faces: [
                { name: '様子を見ている', effects: [{ type: 'none' }] },
                { name: '様子を見ている', effects: [{ type: 'none' }] },
                { name: '強攻撃', effects: [{ type: 'phys', target: 'one', ref: 'strong' }] },
                { name: '強攻撃', effects: [{ type: 'phys', target: 'one', ref: 'strong' }] },
                { name: '全体攻撃', effects: [{ type: 'phys', target: 'all', ref: 'all' }] },
                { name: '渾身の一撃', effects: [{ type: 'phys', target: 'one', ref: 'strong', mul: 2 }] },
            ],
        },
    },

    boss: {
        // hp: 仕様書は2500。シミュレーションで勝率が低すぎたため2000に弱体化
        id: 'BOSS', name: '深淵の魔王', hp: 2000, exp: 0, tier: 5,
        doubleActionRate: 50, // 2回行動の確率(%)
        faces: [
            { name: '魔王の剛撃', effects: [{ type: 'phys', target: 'one', v: 100 }, { type: 'buff', target: 'self', stat: 'atk', v: 2 }] },
            { name: '魔王の守撃', effects: [{ type: 'phys', target: 'one', v: 100 }, { type: 'buff', target: 'self', stat: 'def', v: 2 }] },
            { name: '暗黒波動', effects: [{ type: 'magic', target: 'all', v: 40 }] },
            { name: '混沌の乱撃', effects: [{ type: 'phys', target: 'each', v: 30, hits: 5 }] },
            { name: '虚無の波動', effects: [{ type: 'void' }] },
            { name: '衰弱の双撃', effects: [{ type: 'phys', target: 'two', v: 50 }, { type: 'debuff', target: 'two', stat: 'atk', v: 2 }, { type: 'debuff', target: 'two', stat: 'def', v: 2 }] },
        ],
    },

    // イベント（weight は合計に対する比率。key の意味はエンジン側で固定）
    events: [
        { key: 'move_dice2', name: '次回移動サイコロ2個', weight: 12 },
        { key: 'move_dice3', name: '次回移動サイコロ3個', weight: 3 },
        { key: 'move_choose', name: '次回移動数を1～6から選択', weight: 8 },
        { key: 'move_low', name: '次回移動サイコロ1～3', weight: 10 },
        { key: 'move_high', name: '次回移動サイコロ4～6', weight: 8 },
        { key: 'move_reroll', name: '次回移動サイコロ振り直し可', weight: 7 },
        { key: 'move_fix1', name: '次回移動数1固定', weight: 5 },
        { key: 'move_fix6', name: '次回移動数6固定', weight: 5 },
        { key: 'money', name: '全員1,000獲得', weight: 5, v: 1000 },
        { key: 'money', name: '全員5,000獲得', weight: 1, v: 5000 },
        { key: 'upgrade', name: 'サイコロ強化', weight: 5 },
        { key: 'heal_all', name: '全員HP全回復', weight: 5 },
        { key: 'heal_self', name: '自身HP全回復', weight: 5 },
        { key: 'dmg_self', name: '自身30ダメージ', weight: 6, v: 30 },
        { key: 'dmg_all', name: '全員20ダメージ', weight: 4, v: 20 },
        { key: 'skip', name: '次回移動休み', weight: 4 },
        { key: 'exp', name: '共通EXP50獲得', weight: 4, v: 50 },
        { key: 'nothing', name: '何も起こらない', weight: 3 },
    ],

    moneyTable: [
        { amount: 100, weight: 40 },
        { amount: 300, weight: 30 },
        { amount: 500, weight: 20 },
        { amount: 1000, weight: 9 },
        { amount: 5000, weight: 1 },
    ],

    chestTable: [
        { amount: 5000, weight: 40 },
        { amount: 10000, weight: 30 },
        { amount: 30000, weight: 20 },
        { amount: 80000, weight: 9 },
        { amount: 500000, weight: 1 },
    ],

    // マップのゾーン：戦闘マスの敵Tier と 強化/イベントマスの最大Tier
    zones: {
        1: { name: '序盤', monsterTier: 1, maxTier: 2 },
        2: { name: '中盤', monsterTier: 2, maxTier: 3 },
        3: { name: '中盤以降', monsterTier: 3, maxTier: 4 },
        4: { name: '終盤', monsterTier: 4, maxTier: 5 },
    },

    // マップ：区間（segment）の連結で記述する
    //   from: 'S'（スタート）または '区間名.番号'（0始まり、-1 で最後）
    //   dirs: 1文字1マスの方向 R/L/U/D（グリッド座標）
    //   codes: 1文字1マスの種類 B=戦闘 b=戦闘(Tier+1) U=強化 E=イベント H=回復 M=お金 X=魔王
    //   to: 最後のマスから接続する先（合流・周回）。省略で行き止まり（次の区間の from に使う）
    //   at: [x, y] を書くと最初のマスをその座標に置く（離れた場所へ線でつなぐ。dirs の1文字目は無視）
    // 最短ルート：スタート→a0→a1→b0→b1→c0→c1→d0→ring（魔王まで21マス）
    map: {
        start: [1, 12],
        segments: [
            // 序盤（ゾーン1）
            { id: 'a0', zone: 1, from: 'S', dirs: 'RRR', codes: 'BUB' },
            { id: 'a1', zone: 1, from: 'a0.-1', dirs: 'RRR', codes: 'bEH' },                    // 近道
            { id: 'a2', zone: 1, from: 'a0.-1', dirs: 'UUURRRDD', codes: 'UBUMEUBU', to: 'a1.-1' }, // 遠回り
            { id: 'aX', zone: 1, from: 'a2.1', dirs: 'LLUURR', codes: 'EBUMBU', to: 'a2.2' },     // 寄り道
            { id: 'aL', zone: 1, from: 'a1.-1', dirs: 'DDLLLU', codes: 'BUEMHB', to: 'a0.-1' },   // 周回
            // 中盤（ゾーン2）
            { id: 'b0', zone: 2, from: 'a1.-1', dirs: 'RR', codes: 'UB' },
            { id: 'b1', zone: 2, from: 'b0.-1', dirs: 'UUUU', codes: 'BEbH' },                   // 近道
            { id: 'bX', zone: 2, from: 'b1.1', dirs: 'RRDL', codes: 'BUEB', to: 'b1.0' },         // 周回
            { id: 'b2', zone: 2, from: 'b0.-1', dirs: 'RRRUUUULL', codes: 'UBMEUHBUE', to: 'b1.-1' }, // 遠回り
            { id: 'bY', zone: 2, from: 'b2.3', dirs: 'RRUUUL', codes: 'EBUHBU', to: 'b2.6' },     // 寄り道
            // 中盤以降（ゾーン3）
            { id: 'c0', zone: 3, from: 'b1.-1', dirs: 'U', codes: 'E' },
            { id: 'c1', zone: 3, from: 'c0.-1', dirs: 'UUUU', codes: 'BUbH' },                   // 近道
            { id: 'c2', zone: 3, from: 'c0.-1', dirs: 'LLLUUUURR', codes: 'BUHEUBMUB', to: 'c1.-1' }, // 遠回り
            { id: 'c3', zone: 3, from: 'c2.4', dirs: 'LLUUR', codes: 'EBUBE', to: 'c2.6' },       // 寄り道
            { id: 'cL', zone: 3, from: 'c1.-1', dirs: 'RRDDDDL', codes: 'BEUHBUE', to: 'c0.0' },  // 周回
            // 終盤（ゾーン4）
            { id: 'd0', zone: 4, from: 'c1.-1', dirs: 'U', codes: 'B' },
            { id: 'ring', zone: 4, from: 'd0.-1', dirs: 'RUURRRDDLL', codes: 'HBXbUEBUMb', to: 'ring.0' }, // 魔王周辺の周回
            { id: 'd2', zone: 4, from: 'd0.-1', dirs: 'LLLURRR', codes: 'UBHEUBM', to: 'ring.1' },  // 遠回り
        ],
    },
};
