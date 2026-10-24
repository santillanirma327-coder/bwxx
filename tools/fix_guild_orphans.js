#!/usr/bin/env node
/**
 * 清理 + 恢复：
 *   1. 删掉「团长已不在成员列表里」的**空军团**（我的 18014 bug 留下的）
 *   2. 把真实账号 rejoin 回一个存在的军团
 *
 * 用法: node tools/fix_guild_orphans.js [--apply]
 *   不带 --apply 只打印计划
 */
'use strict';
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const APPLY = process.argv.includes('--apply');
const RID = 100000000027;
const db = new DatabaseSync(path.resolve(__dirname, '..', 'server/data/save/game.db'));

/** 1) 找空军团：团长不在 members 里 */
const orphans = [];
for (const x of db.prepare('SELECT guild_id, name, leader_id, members FROM guild').all()) {
  let mem = {};
  try { mem = JSON.parse(x.members || '{}'); } catch { /* ignore */ }
  const n = Object.keys(mem).length;
  const leaderIn = Object.prototype.hasOwnProperty.call(mem, String(x.leader_id));
  /** 无成员 或 团长不在成员里 = 脏数据（正常军团不可能这样） */
  if (n === 0 || !leaderIn) orphans.push({ id: x.guild_id, name: x.name, n, leaderIn });
}

console.log('=== 脏军团（无成员 / 团长不在成员里）===');
for (const o of orphans) console.log(`  id=${o.id} "${o.name}" 成员数=${o.n} 团长在成员里=${o.leaderIn}`);
if (orphans.length === 0) console.log('  (无)');

/** 2) 找一个可以把玩家放回去的军团：优先他自己创建过的、成员齐全的 */
const mine = db.prepare('SELECT guild_id, name, members FROM guild WHERE leader_id = ?').all(RID);
console.log(`\n=== 该玩家当过团长的军团 ===`);
for (const m of mine) {
  let mem = {};
  try { mem = JSON.parse(m.members || '{}'); } catch { /* ignore */ }
  console.log(`  id=${m.guild_id} "${m.name}" 成员数=${Object.keys(mem).length}`);
}

/** 3) 恢复方案：如果玩家 guild_id=0 且所有他当团长的团都是空的，就删掉那些空的，
 *      然后**把他放回**一个干净的团（重建一个，或加入已有） */
const cur = db.prepare('SELECT guild_id, guild_name FROM role WHERE rid = ?').get(RID);
console.log(`\n=== 当前归属 ===\n  guild_id=${cur.guild_id} guild_name="${cur.guild_name}"`);

if (!APPLY) {
  console.log('\n（预演，未改动。加 --apply 执行）');
  console.log('计划:');
  console.log('  - 删除上面列出的脏军团');
  console.log('  - 若玩家 guild_id=0，则不自动重建（由你在游戏里重新创建/加入，避免猜错）');
  db.close();
  process.exit(0);
}

db.exec('BEGIN');
try {
  for (const o of orphans) {
    db.prepare('DELETE FROM guild WHERE guild_id = ?').run(o.id);
    console.log(`  已删除脏军团 id=${o.id} "${o.name}"`);
  }
  /** 玩家的 role.guild_id 也要清（指向已删的团会变成幽灵归属） */
  if (orphans.some((o) => o.id === Number(cur.guild_id))) {
    db.prepare('UPDATE role SET guild_id = 0, guild_name = ?, guild_job = 0 WHERE rid = ?').run('', RID);
    console.log('  已清空该玩家的军团归属（原来指向被删的团）');
  }
  db.exec('COMMIT');
  console.log('\n✅ 清理完成。重启服务端后生效。');
} catch (e) {
  db.exec('ROLLBACK');
  console.error('回滚:', e.message);
}
db.close();
