// コマンドラインでのシミュレーション
//   node sugoroku-lab/engine/cli.js [ゲーム数]
import { DEFAULT_CONFIG } from './master.js';
import { compile, mapStats } from './engine.js';
import { simulate, simulateBoss } from './bot.js';

const n = Number(process.argv[2] || 2000);
const ctx = compile(DEFAULT_CONFIG);
console.log('マップ', mapStats(ctx));
console.time('simulate');
console.log('通しプレイ', simulate(DEFAULT_CONFIG, n));
console.timeEnd('simulate');
console.log('魔王戦（Lv5・T2×2/T3×2/T4/T5）', simulateBoss(DEFAULT_CONFIG, n));
