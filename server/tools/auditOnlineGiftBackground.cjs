// Read-only production-code audit using fresh isolated databases, never live roles.
// Reports observed overwrites; this is a reproduction tool, not a passing acceptance suite.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const {Db} = await import('../src/db/db.ts');
  const {Repo} = await import('../src/db/repo.ts');
  const {Player} = await import('../src/game/player.ts');
  const {GameData} = await import('../src/data/configLoader.ts');
  const {OlGiftModule, settleOnlineGift} = await import('../src/game/modules/olgift.ts');
  const {WORLD_DEPS} = await import('./testEnv.ts');
  const {execFileSync} = require('node:child_process');
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: path.join(__dirname, '..'), encoding: 'utf8'}).trim();
  const base = path.join(__dirname, '../data/runtime-verification/online-background-audit', String(Date.now()));
  fs.mkdirSync(base, {recursive: true});
  const data = new GameData(path.join(__dirname, '../data/config'));
  const results = [];
  for (const disconnect of [false, true]) for (const raw of ['{broken', 'null', '[]']) {
    const db = new Db(path.join(base, `case-${results.length + 1}.db`)), repo = new Repo(db);
    try {
      const account = repo.findOrCreateAccount({account: 'online-background-audit', zoneId: 1});
      const player = new Player(repo, repo.createRole({accountId: account.id, zoneId: 1, name: '计时审查', career: 0, sex: 1, realm: 1, lev: 1, gold: 0}));
      let now = 1793592000;
      const packets = [], handlers = new Map();
      const world = {deps: {...WORLD_DEPS(data), repo}, now: () => now, log: {error() {}}};
      const session = {player, world, send: (cmd, payload) => packets.push({cmd, payload})};
      const module = new OlGiftModule();
      module.register({on: (cmd, handler) => handlers.set(cmd, handler)});
      const ctx = {cmd: 0, data: {}, session, world};
      module.onEnter(ctx);
      const original = repo.loadModule(player.rid, 'olGift', undefined);
      if (original?.version !== 2) throw Error('Online initialization fixture did not persist');
      const sql = () => db.get('SELECT data FROM role_module WHERE rid=? AND module=?', player.rid, 'olGift').data;
      db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, player.rid, 'olGift');
      packets.length = 0;
      handlers.get(30110)({...ctx, cmd: 30110});
      const queryPreserved = sql() === raw;
      now += 65;
      settleOnlineGift(player, now, disconnect);
      const saved = player.flush(true), finalRaw = sql();
      results.push({path: disconnect ? 'disconnect-settle-then-flush' : 'background-settle-then-flush',
        injectedRaw: raw, queryPreserved, saved, badRecordOverwritten: finalRaw !== raw, original, finalRaw});
    } finally { db.close(); }
  }
  fs.writeFileSync(path.join(base, 'report.json'), JSON.stringify({revision, results}, null, 2));
  console.log(JSON.stringify({output: base, revision, cases: results.length,
    queryPreserved: results.filter(r => r.queryPreserved).length,
    badRecordOverwritten: results.filter(r => r.badRecordOverwritten).length}));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
