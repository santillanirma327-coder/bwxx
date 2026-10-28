// Repeatable, isolated server/HTTP/SQLite benchmark. Never opens the production database.
// node tools/performanceBench.mjs --root <repository> --output <report.json>
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';

const here = fileURLToPath(import.meta.url), args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const root = path.resolve(option('--root', path.join(path.dirname(here), '../..')));
const server = path.join(root, 'server');
const load = rel => import(pathToFileURL(path.join(server, rel)).href);
const round = n => Math.round(n * 100) / 100;
const distribution = values => {
  const sorted = values.toSorted((a, b) => a - b);
  return { count: sorted.length, median: round(sorted[Math.floor(sorted.length / 2)] ?? 0),
    min: round(sorted[0] ?? 0), max: round(sorted.at(-1) ?? 0) };
};

if (args.includes('--worker')) {
  const mode = option('--worker');
  const { initLog } = await load('src/core/log.ts'); initLog(mode === 'boot' ? 'info' : 'silent');
  if (mode === 'boot') {
    process.on('message', () => process.emit('SIGTERM'));
    const entry = existsSync(path.join(server, 'src/start.mjs')) ? 'src/start.mjs' : 'src/main.ts';
    await load(entry);
  } else if (mode === 'db') {
    const { Db } = await load('src/db/db.ts'), { GameData } = await load('src/data/configLoader.ts');
    const db = new Db(':memory:');
    db.raw.exec('CREATE TABLE benchmark (id INTEGER PRIMARY KEY, v TEXT)');
    db.run('INSERT INTO benchmark VALUES (?, ?)', 1, 'value');
    const values = [], data = new GameData(path.join(server, 'data/config'));
    for (let pass = 0; pass < 6; pass++) {
      const start = performance.now();
      for (let i = 0; i < 50000; i++) assert.equal(db.get('SELECT v FROM benchmark WHERE id = ?', 1).v, 'value');
      values.push(performance.now() - start);
    }
    data.sheet('hero_data', 'heroBase');
    const start = performance.now();
    for (let i = 0; i < 100000; i++) data.sheet('hero_data', 'heroBase');
    process.send({ dbRead50000Ms: distribution(values.slice(1)), configLookup100000Ms: round(performance.now() - start) });
    db.close(); process.disconnect();
  } else {
    const { HttpApi } = await load('src/http/httpServer.ts');
    const { loadConfig } = await load('src/core/config.ts');
    const api = new HttpApi({ config: loadConfig(), world: { onlineCount: 0, sessions: new Map(), startedAt: Date.now() },
      data: { sizeInfo: () => ({ tables: 678, cached: 0 }) }, repo: {} });
    const lag = monitorEventLoopDelay({ resolution: 10 }); lag.enable();
    const cpu = process.cpuUsage(); let peakRss = process.memoryUsage().rss;
    const memory = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 10);
    api.listen(0, '127.0.0.1', () => process.send({ port: api.address().port }));
    process.on('message', () => {
      clearInterval(memory); lag.disable();
      process.send({ loopP95Ms: round(lag.percentile(95) / 1e6), loopMaxMs: round(lag.max / 1e6),
        peakRssMB: round(peakRss / 1048576), cpu: process.cpuUsage(cpu) });
      api.close(() => process.disconnect());
    });
  }
} else {
  const output = path.resolve(option('--output', path.join(server, 'data/runtime-verification/project-optimization/benchmark.json')));
  await mkdir(path.dirname(output), { recursive: true });
  const temporary = await mkdtemp(path.join(tmpdir(), 'bwxx-benchmark-'));
  const children = new Set();
  function worker(mode, name) {
    const env = { ...process.env, HTTP_PORT: '0', WS_PORT: '0', DB_FILE: path.join(temporary, name + '.db'),
      LOG_DIR: path.join(temporary, 'logs') };
    if (existsSync(path.join(server, 'src/start.mjs'))) env.NODE_COMPILE_CACHE = path.join(temporary, 'compile-cache');
    else delete env.NODE_COMPILE_CACHE;
    const child = fork(here, ['--root', root, '--worker', mode], { cwd: server, silent: true,
      env });
    children.add(child); child.on('exit', () => children.delete(child)); return child;
  }
  function message(child) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Worker timeout')), 30000);
      child.once('message', value => { clearTimeout(timer); resolve(value); });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { if (code) { clearTimeout(timer); reject(Error('Worker failed: ' + code)); } });
    });
  }
  async function stop(child) {
    await new Promise((resolve, reject) => { child.once('exit', code => code ? reject(Error('Worker exit ' + code)) : resolve()); child.send('stop'); });
  }
  function request(port, route, encoding = 'identity') {
    return new Promise((resolve, reject) => {
      const start = performance.now();
      const req = http.get({ hostname: '127.0.0.1', port, path: route, headers: { 'accept-encoding': encoding }, agent: false }, res => {
        let bytes = 0; res.on('data', b => { bytes += b.length; }); res.on('error', reject);
        res.on('end', () => { try { assert.equal(res.statusCode, 200); resolve({ ms: performance.now() - start, bytes }); } catch (error) { reject(error); } });
      }); req.setTimeout(30000, () => req.destroy(Error('HTTP timeout'))); req.on('error', reject);
    });
  }
  const report = { root, node: process.version, temporary, startedAt: new Date().toISOString(), bootMs: [], static: [] };
  try {
    for (let run = 0; run < 6; run++) {
      const start = performance.now(), child = worker('boot', 'boot-' + run);
      await new Promise((resolve, reject) => {
        let output = ''; const timer = setTimeout(() => reject(Error('Boot timeout: ' + output.slice(-800))), 30000);
        child.stdout.on('data', data => { output += data; if (output.includes('HTTP 接口监听') && output.includes('WebSocket')) { clearTimeout(timer); resolve(); } });
        child.once('exit', code => { if (code) { clearTimeout(timer); reject(Error('Boot failed: ' + code)); } });
      });
      report.bootMs.push(round(performance.now() - start)); await stop(child);
    }
    report.warmBootMs = distribution(report.bootMs.slice(1));
    for (const encoding of ['identity', 'gzip']) {
      const child = worker('static', 'static'), { port } = await message(child);
      const health = []; let active = true;
      const probe = (async () => { while (active) { health.push((await request(port, '/health')).ms); await new Promise(r => setTimeout(r, 10)); } })();
      const started = performance.now(), assets = [];
      await Promise.all(Array.from({ length: 8 }, async () => {
        for (let i = 0; i < 6; i++) assets.push(await request(port, '/sgh5/formal/mling/mini/js/main.min_e2686cb9.js', encoding));
      }));
      active = false; await probe;
      const stats = message(child); child.send('stats'); const serverStats = await stats;
      report.static.push({ encoding, requests: assets.length, totalMs: round(performance.now() - started),
        bytesPerAsset: assets[0].bytes, requestMs: distribution(assets.map(x => x.ms)), healthMs: distribution(health), ...serverStats });
      await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    }
    const child = worker('db', 'db'); Object.assign(report, await message(child));
    await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    await writeFile(output, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  } finally { for (const child of children) child.kill(); }
}
