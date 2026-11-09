// Local measurement only. Reads a completed isolated benchmark, then uses its own DB copy.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';

assert.equal(typeof global.gc, 'function', 'Run with node --expose-gc');
const root = process.cwd(), source = path.resolve(process.argv[2] ?? '');
const allowed = path.join(root, 'data/runtime-verification/mixed-capacity') + path.sep;
assert.ok(source.startsWith(allowed) && path.basename(source) === 'game.db', 'Only isolated mixed-capacity databases are accepted');
const sourceReport = JSON.parse(fs.readFileSync(path.join(path.dirname(source), 'report.json'), 'utf8'));
assert.ok(sourceReport.passed && sourceReport.finishedAt && sourceReport.fixture.kind === 'cultivated', 'Source run must be complete and passed');
const output = path.join(root, 'data/runtime-verification/rank-memory', `run-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const target = path.join(output, 'game.db');
assert.ok(!fs.existsSync(source + '-wal') || fs.statSync(source + '-wal').size === 0, 'Source must not have a live WAL');
fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
const db = new Db(target), repo = new Repo(db), data = new GameData('data/config');
const config = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const world = new World({ data, repo, config, protocol: { name: String } });
const report = { source, output, commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  node: process.version, unit: 'MiB', fixtureSourceSha256: sourceReport.sources.sha256,
  auditSha256: createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex'),
  samples: [], passed: false };
function memory(label, extra = {}) {
  for (let i = 0; i < 3; i++) global.gc();
  const value = process.memoryUsage();
  report.samples.push({ label, ...Object.fromEntries(Object.entries(value).map(([key, n]) => [key, Math.round(n / 10485.76) / 100])), ...extra });
}
try {
  const rows = repo.allRoles(config.zoneId ?? 1); assert.equal(rows.length, sourceReport.persistence.roles);
  for (const row of rows) {
    const player = new Player(repo, row);
    player.readMany(repo.listModules(player.rid));
    world.onlineByRid.set(player.rid, { player });
  }
  report.roles = rows.length;
  // Warm config and module defaults before taking retained-heap measurements.
  for (const scope of ['fc', 'titles', 'full']) assert.equal(world.rankEntries(scope).length, rows.length);
  world.invalidateRank();
  memory('hydrated-players-config-warm-no-rank-cache');
  for (const scope of ['fc', 'titles', 'full']) {
    const start = performance.now();
    assert.equal(world.rankEntries(scope).length, rows.length);
    memory(`cached-${scope}`, { elapsedMs: Math.round((performance.now() - start) * 100) / 100 });
  }
  world.invalidateRank();
  memory('rank-caches-invalidated');
  assert.equal(db.get('PRAGMA quick_check').quick_check, 'ok');
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error); throw error;
} finally {
  world.onlineByRid.clear(); world.stop(); db.close();
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report, null, 2));
