// Starts ONLY its own isolated server/database; never connects to a supplied production URL.
// node tools/mixedCapacityBench.mjs --levels 50,100,300 --seconds 30 [--profile] [--fixture cultivated] [--rank-type 2|3|5|6|10|25|26]
// --simulate-activity explicitly models active bots; default clients send no synthetic user-activity signals.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { fork, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { getHeapStatistics } from 'node:v8';
import { CapacityClient } from './capacityClient.mjs';
import { seedCultivatedFixture, assertCultivatedLogin, verifyCultivatedPersistence, cultivatedYanshanScore, readCultivatedGuildPowers } from './capacityFixture.mjs';
import { withLoginKeepAlive } from './capacityLoginGroup.mjs';
import { createCapacityMemorySeries } from './capacityMemory.mjs';

const here = fileURLToPath(import.meta.url), root = path.resolve(path.dirname(here), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const round = n => Math.round(n * 100) / 100;
const runtimeIdentity = () => ({ execArgv: [...process.execArgv], heapLimitMB: round(getHeapStatistics().heap_size_limit / 1048576) });
function distribution(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = p => round(sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? 0);
  return { count: values.length, p50: at(.5), p95: at(.95), p99: at(.99), max: at(1) };
}

function sourceIdentity() {
  const files = {};
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(?:ts|mjs|js|json)$/.test(entry.name)) {
        files[path.relative(root, file).replaceAll('\\', '/')] = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      }
    }
  }
  walk(path.join(root, 'src'));
  walk(path.join(root, 'data/config'));
  walk(path.join(root, 'data/protocol'));
  for (const relative of ['config.json', 'tools/mixedCapacityBench.mjs', 'tools/capacityClient.mjs', 'tools/capacityFixture.mjs', 'tools/capacityLoginGroup.mjs', 'tools/capacityMemory.mjs']) {
    files[relative] = createHash('sha256').update(fs.readFileSync(path.join(root, relative))).digest('hex');
  }
  const manifest = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  return { sha256: createHash('sha256').update(JSON.stringify(manifest)).digest('hex'), files: manifest };
}

if (args.includes('--worker')) {
  const { enableCompileCache } = await import('node:module');
  enableCompileCache(path.join(process.env.CAPACITY_OUTPUT, 'compile-cache'));
  const { world } = await import('../src/main.ts');
  const lag = monitorEventLoopDelay({ resolution: 10 }); lag.enable();
  let cpu = process.cpuUsage(), peak = process.memoryUsage().rss, started = performance.now();
  const memorySeries = createCapacityMemorySeries(); memorySeries.reset(started, process.memoryUsage());
  const memory = setInterval(() => {
    const usage = process.memoryUsage(); peak = Math.max(peak, usage.rss);
    memorySeries.observe(performance.now(), usage);
  }, 100);
  let inspector;
  async function profile(method) {
    return new Promise((resolve, reject) => inspector.post(method, (error, result) => error ? reject(error) : resolve(result)));
  }
  process.on('message', async message => {
    try {
      if (message.type === 'stop') { clearInterval(memory); process.emit('SIGTERM'); return; }
      if (message.type === 'startMetrics') {
        if (args.includes('--profile')) {
          const { Session } = await import('node:inspector'); inspector = new Session(); inspector.connect();
          await profile('Profiler.enable'); await profile('Profiler.start');
        }
        lag.reset(); cpu = process.cpuUsage(); peak = process.memoryUsage().rss; started = performance.now();
        memorySeries.reset(started, process.memoryUsage());
        process.send({ id: message.id, ok: true });
      } else if (message.type === 'metrics') {
        const observedAt = performance.now(), usage = process.memoryUsage();
        const result = { elapsedMs: round(observedAt - started), loopP95Ms: round(lag.percentile(95) / 1e6),
          loopP99Ms: round(lag.percentile(99) / 1e6), loopMaxMs: round(lag.max / 1e6),
          rssMB: round(usage.rss / 1048576), peakRssMB: round(Math.max(peak, usage.rss) / 1048576),
          memory: memorySeries.snapshot(observedAt, usage),
          cpu: process.cpuUsage(cpu), online: world.onlineCount, sessions: world.sessions.size };
        if (inspector) {
          const data = await profile('Profiler.stop');
          result.cpuProfile = `cpu-${message.label}.cpuprofile`;
          fs.writeFileSync(path.join(process.env.CAPACITY_OUTPUT, result.cpuProfile), JSON.stringify(data.profile));
          inspector.disconnect(); inspector = undefined;
        }
        process.send({ id: message.id, ...result });
      }
    } catch (error) { process.send({ id: message.id, error: String(error) }); }
  });
  const { zoneId, logLevel, maxFramesPerSecond, heartbeatTimeoutMs, idleTimeoutMs, openTime, defaultReply, gameWebRoot } = world.deps.config;
  process.send({ ready: true, pid: process.pid, database: world.deps.config.dbFile, runtime: runtimeIdentity(),
    effectiveConfig: { zoneId, logLevel, maxFramesPerSecond, heartbeatTimeoutMs, idleTimeoutMs, openTime, defaultReply, gameWebRoot } });
} else {
  const levels = option('--levels', '50,100,300').split(',').map(Number);
  const seconds = Number(option('--seconds', '30'));
  const fixture = option('--fixture', 'starter');
  const rankType = Number(option('--rank-type', '2'));
  const simulateActivity = args.includes('--simulate-activity'), activityIntervalMs = Number(option('--activity-interval-ms', '30000'));
  assert.ok(Number.isInteger(activityIntervalMs) && activityIntervalMs >= 1000 && activityIntervalMs <= 60000, 'activity interval must be 1000..60000ms');
  assert.ok(simulateActivity || !args.includes('--activity-interval-ms'), 'activity interval requires --simulate-activity');
  assert.ok(['starter', 'cultivated'].includes(fixture), 'fixture must be starter or cultivated');
  assert.ok([2, 3, 5, 6, 10, 21, 22, 23, 24, 25, 26].includes(rankType), 'rank type must be 2 (power), 3 (campaign), 5 (trial), 6 (guild), 10 (quick), 21..24 (country), 25 (hard tower) or 26 (flame path)');
  assert.ok(![5, 6, 10, 21, 22, 23, 24, 25, 26].includes(rankType) || fixture === 'cultivated', 'trial/guild/quick/country/hard-tower/flame-path ranking requires the cultivated fixture');
  assert.ok(levels.length && levels.every((n, i) => Number.isInteger(n) && n > 0 && n <= 1000 && (!i || n > levels[i - 1])));
  assert.ok(![21, 22, 23, 24].includes(rankType) || levels.at(-1) <= 600, 'country fixture supports configured floors 1..600');
  assert.ok(Number.isFinite(seconds) && seconds >= 3 && seconds <= 600);
  const output = path.join(root, 'data/runtime-verification/mixed-capacity', `run-${Date.now()}`);
  fs.mkdirSync(output, { recursive: true });
  const dbFile = path.join(output, 'game.db');
  const config = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
  const protocol = Object.fromEntries(['send', 'recv'].map(name => [name, JSON.parse(fs.readFileSync(path.join(root, 'data/protocol', `${name}.json`), 'utf8'))]));
  protocol.zoneId = config.zoneId ?? 1;
  const report = { startedAt: new Date().toISOString(), node: process.version, runtime: runtimeIdentity(), instances: [],
    machine: { platform: process.platform, cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, memoryGB: round(os.totalmem() / 1073741824) },
    profiling: args.includes('--profile'),
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    sources: sourceIdentity(),
    output, levels, seconds, rankType, workload: `closed-loop: heartbeat each 2s; hangup/tax each 6s; rank type ${rankType} each 12s; real battle each 10s; gzip JS each 1s`,
    activitySimulation: {enabled: simulateActivity, intervalMs: activityIntervalMs, description: 'Opt-in synthetic S10016 signals during protocol traffic; not trusted browser input; server idle policy remains unchanged.'},
    config: { logLevel: config.logLevel, maxFramesPerSecond: config.maxFramesPerSecond, starter: config.starter }, fixture: { kind: fixture },
    stages: [], failures: [], serverErrors: [], disconnectNotices: [], passed: false };
  let child, port, wsPort, requestId = 0, clients = [], phase = new Map();
  const activityCount = () => clients.reduce((sum, client) => sum + client.syntheticActivitySignals, 0);
  const capturedDisconnects = new Set();
  const captureDisconnects = () => {
    for (const client of clients) if (client.disconnectNotice && !capturedDisconnects.has(client)) {
      capturedDisconnects.add(client);
      report.disconnectNotices.push({index: client.index, rid: client.rid, notice: client.disconnectNotice, close: client.closeInfo});
    }
  };
  let guildOracle;
  const observe = (cmd, ms, ok) => {
    const key = String(cmd), entry = phase.get(key) ?? { ms: [], failures: 0 };
    entry.ms.push(ms); if (!ok) entry.failures++; phase.set(key, entry);
  };
  const summaries = () => Object.fromEntries([...phase].map(([cmd, stats]) => [cmd, { ...distribution(stats.ms), failures: stats.failures }]));
  function verifyRankReply(client, rank, count) {
    assert.equal(rank.type, rankType); assert.ok(rank.list.length > 0);
    if ([5, 21, 22, 23, 24, 25].includes(rankType)) {
      assert.equal(rank.total, report.fixture.roles); assert.equal(Number(rank.self_val1), client.index); assert.equal(rank.self_rank, report.fixture.roles - client.index + 1);
      assert.equal(rank.desc, '');
      for (const row of rank.list) {
        const best = report.fixture.roles - row.rank + 1;
        assert.equal(Number(row.val1), best); assert.equal(row.name, '高养成' + String(best).padStart(4, '0')); assert.equal(row.desc, best + (rankType === 5 ? '关' : '层'));
      }
    } else if (rankType === 6) {
      const groups = report.fixture.guild.groups, own = groups[Math.floor((client.index - 1) / 10)];
      assert.equal(rank.total, groups.length); assert.equal(rank.desc, own.name); assert.equal(rank.self_val3, own.members.length);
      assert.ok(rank.self_rank > 0 && rank.self_rank <= groups.length); assert.ok(Number(rank.self_val1) > 0);
      for (const row of rank.list) {
        const expected = groups.find(group => group.id === Number(row.id)); assert.ok(expected);
        assert.equal(Number(row.role_id), expected.leaderRid); assert.equal(row.desc, expected.name); assert.equal(row.val3, expected.members.length); assert.ok(Number(row.val1) > 0);
        if (guildOracle) assert.equal(Number(row.val1), guildOracle.find(group => group.id === expected.id).power);
      }
      if (guildOracle) {
        const expected = guildOracle.find(group => group.id === own.id);
        assert.equal(Number(rank.self_val1), expected.power); assert.equal(rank.self_rank, expected.rank);
      }
    } else if (rankType === 10) {
      assert.equal(rank.total, Math.min(count, 200)); assert.equal(Number(rank.self_val1), 1); assert.equal(rank.self_rank, client.index);
    } else assert.ok(rank.total >= count);
    if (rankType === 26) {
      const expected = cultivatedYanshanScore(client.index);
      assert.equal(Number(rank.self_val1), expected.difficulty); assert.equal(rank.self_val2, expected.stars); assert.ok(rank.self_rank > 0);
    }
  }
  async function freePort() {
    const server = net.createServer();
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const value = server.address().port;
    await new Promise(resolve => server.close(resolve)); return value;
  }
  function control(type, label) {
    const id = ++requestId;
    return new Promise((resolve, reject) => {
      const current = child;
      const finish = (error, result) => {
        clearTimeout(timer); current.off('message', onMessage); current.off('exit', onExit);
        error ? reject(error) : resolve(result);
      };
      const onMessage = data => { if (data.id === id) finish(data.error ? new Error(data.error) : null, data); };
      const onExit = code => finish(new Error(`server exited ${code}`));
      const timer = setTimeout(() => finish(new Error(`IPC ${type} timeout`)), 60000);
      current.on('message', onMessage); current.once('exit', onExit);
      current.send({ id, type, label });
    });
  }
  async function start() {
    port = await freePort(); do { wsPort = await freePort(); } while (wsPort === port);
    const stream = fs.createWriteStream(path.join(output, 'server-output.log'), { flags: 'a' });
    child = fork(here, ['--worker', ...(args.includes('--profile') ? ['--profile'] : [])], {
      cwd: root, silent: true, env: { ...process.env, HTTP_PORT: String(port), WS_PORT: String(wsPort),
        ZONE_ID: String(protocol.zoneId),
        DB_FILE: dbFile, LOG_DIR: path.join(output, 'logs'), CAPACITY_OUTPUT: output,
        LOG_LEVEL: config.logLevel, GAME_OVERRIDE_ROOT: path.join(output, 'empty-override'),
        ...(rankType === 10 ? { OPEN_TIME: '0' } : {}) },
    });
    let pendingLog = '';
    for (const source of [child.stdout, child.stderr]) source.on('data', data => {
      stream.write(data); pendingLog += data;
      const lines = pendingLog.split('\n'); pendingLog = lines.pop();
      for (const line of lines) if (/\[ERROR\s*\]/.test(line)) report.serverErrors.push(line.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 2000));
    });
    child.once('close', () => stream.end());
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('startup timeout')), 30000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`startup exit ${code}`)); });
      child.on('message', message => {
        if (message.ready) {
          clearTimeout(timer); assert.equal(message.database, dbFile);
          report.instances.push({ pid: message.pid, runtime: message.runtime });
          report.effectiveConfig = message.effectiveConfig; resolve();
        }
      });
    });
    // ESM evaluation can finish before the asynchronous listen callbacks run.
    const deadline = Date.now() + 15000;
    while (true) {
      try { await httpRequest('/health'); break; }
      catch (error) {
        if (Date.now() >= deadline || child.exitCode !== null) throw error;
        await delay(50);
      }
    }
  }
  async function stop() {
    if (!child || child.exitCode !== null) return;
    const current = child;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { current.kill(); reject(new Error('graceful shutdown timeout')); }, 15000);
      current.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`shutdown exit ${code}`)); });
      current.send({ type: 'stop' });
    });
  }
  function httpRequest(route, gzip = false) {
    const started = performance.now();
    return new Promise((resolve, reject) => {
      const req = http.get({ hostname: '127.0.0.1', port, path: route, agent: false,
        headers: { 'accept-encoding': gzip ? 'gzip' : 'identity' } }, res => {
        const chunks = []; let bytes = 0;
        res.on('data', chunk => { bytes += chunk.length; if (!gzip) chunks.push(chunk); });
        res.on('error', reject);
        res.on('end', () => {
          try {
            assert.equal(res.statusCode, 200);
            if (gzip) assert.equal(res.headers['content-encoding'], 'gzip');
            resolve({ ms: performance.now() - started, bytes, ...(gzip ? {} : { body: JSON.parse(Buffer.concat(chunks)) }) });
          } catch (error) { reject(error); }
        });
      });
      // Socket inactivity is not an overall deadline (DNS/queue/trickle bodies).
      const deadline = setTimeout(() => req.destroy(new Error('HTTP absolute deadline exceeded')), 30000);
      req.once('close', () => clearTimeout(deadline));
      req.setTimeout(30000, () => req.destroy(new Error('HTTP timeout'))); req.once('error', reject);
    });
  }
  async function mapLimit(items, limit, work) {
    let next = 0, failed = false;
    const results = await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (!failed && next < items.length) {
        const index = next++;
        try { await work(items[index], index); }
        catch (error) { failed = true; throw error; }
      }
    }));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
  try {
    console.log(`CAPACITY_OUTPUT ${output}`);
    if (fixture === 'cultivated') report.fixture = await seedCultivatedFixture(output, levels.at(-1), config, { rankType });
    await start();
    for (const count of levels) {
      phase = new Map();
      await control('startMetrics');
      const loginStart = performance.now();
      await withLoginKeepAlive(clients, () => mapLimit(Array.from({ length: count - clients.length }), 10, async () => {
        const client = new CapacityClient(`ws://127.0.0.1:${wsPort}`, clients.length + 1, protocol, observe, {simulateActivity, activityIntervalMs});
        clients.push(client); await client.login(fixture === 'cultivated');
        if (fixture === 'cultivated') assertCultivatedLogin(client);
        client.loginReady = true;
      }));
      if (rankType === 10) {
        assert.equal(report.effectiveConfig.openTime, 0);
        await withLoginKeepAlive(clients, () => mapLimit(clients.filter(client => !client.quickReady), 10, async client => {
          assert.equal((await client.request(14105)).res, 1, 'actual free quick battle must succeed');
          assert.equal((await client.request(19043, { activity_id: 1301 })).times, 1, 'actual event participation must be recorded');
          client.quickReady = true;
        }));
        report.fixture.quick = { actual14105: clients.filter(client => client.quickReady).length, timesPerRole: 1, openTime: 0, localWeekly: true };
      }
      const login = { ms: round(performance.now() - loginStart), syntheticActivitySignals: activityCount(), requests: summaries(), server: await control('metrics', `login-${count}`) };
      assert.equal((await httpRequest('/health')).body.online, count);
      phase = new Map();
      await control('startMetrics');
      const startTime = performance.now(), deadline = startTime + seconds * 1000, activityBefore = activityCount();
      const clientLag = monitorEventLoopDelay({ resolution: 10 }); clientLag.enable();
      const clientCpu = process.cpuUsage();
      const httpTimes = [], healthTimes = []; let bytes = 0;
      const guarded = action => action.catch(error => { report.failures.push(String(error)); });
      await Promise.all([
        ...clients.map(client => guarded((async () => {
          await delay((client.index % 20) * 50);
          let cycle = 0;
          while (performance.now() < deadline) {
            const began = performance.now();
            await client.request(10010);
            if (cycle % 3 === 0) { await client.request(14101); await client.request(30701); }
            if (cycle % 6 === 0) {
              const rank = await client.request(15001, { type: rankType, page: 1, num: 20 });
              verifyRankReply(client, rank, count);
            }
            if (cycle % 5 === 0) await client.battle();
            cycle++;
            await delay(Math.max(0, Math.min(deadline - performance.now(), began + 2000 - performance.now())));
          }
        })())),
        guarded((async () => { while (performance.now() < deadline) {
          const r = await httpRequest('/sgh5/formal/mling/mini/js/main.min_e2686cb9.js', true);
          httpTimes.push(r.ms); bytes += r.bytes; await delay(1000);
        } })()),
        guarded((async () => { while (performance.now() < deadline) {
          healthTimes.push((await httpRequest('/health')).ms); await delay(250);
        } })()),
      ]);
      const elapsed = performance.now() - startTime, metrics = await control('metrics', `mixed-${count}`);
      clientLag.disable();
      const requests = summaries();
      report.stages.push({ count, login, mixed: { elapsedMs: round(elapsed), requests, syntheticActivitySignals: activityCount() - activityBefore,
        requestsPerSecond: round(Object.values(requests).reduce((n, r) => n + r.count, 0) / (elapsed / 1000)),
        httpMs: distribution(httpTimes), healthMs: distribution(healthTimes), httpBytes: bytes, server: metrics,
        client: { cpu: process.cpuUsage(clientCpu), loopP95Ms: round(clientLag.percentile(95) / 1e6), loopMaxMs: round(clientLag.max / 1e6) } },
        battles: clients.reduce((n, c) => n + c.battles, 0), wins: clients.reduce((n, c) => n + c.wins, 0) });
      fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify({ count, requestsPerSecond: report.stages.at(-1).mixed.requestsPerSecond, server: metrics, failures: report.failures.length }));
    }
    const expected = clients.map(client => ({ index: client.index, rid: client.rid, stage: client.stage, battles: client.battles }));
    await Promise.all(clients.map(client => client.close()));
    await stop();
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const integrity = db.prepare('PRAGMA quick_check').all();
      assert.equal(Object.values(integrity[0])[0], 'ok');
      assert.equal(db.prepare('SELECT count(*) AS n FROM role').get().n, clients.length);
      const stages = new Map(db.prepare("SELECT rid, data FROM role_module WHERE module='hangup'").all().map(row => [row.rid, JSON.parse(row.data)]));
      for (const client of expected) assert.equal(stages.get(client.rid)?.cur_id, client.stage);
      const battles = db.prepare('SELECT count(*) AS n FROM battle_record').get().n;
      assert.equal(battles, expected.reduce((n, c) => n + c.battles, 0));
      report.persistence = { integrity: 'ok', roles: clients.length, checkedStages: expected.length, battles, bytes: fs.statSync(dbFile).size };
      if (fixture === 'cultivated') report.persistence.fixture = verifyCultivatedPersistence(db, expected, { rankType, zoneId: protocol.zoneId });
      if (rankType === 6) report.persistence.guildPowerOracle = guildOracle = await readCultivatedGuildPowers(db, protocol.zoneId);
    } finally { db.close(); }
    await start();
    captureDisconnects();
    clients = []; phase = new Map();
    await withLoginKeepAlive(clients, () => mapLimit(expected, 10, async previous => {
      const client = new CapacityClient(`ws://127.0.0.1:${wsPort}`, previous.index, protocol, observe, {simulateActivity, activityIntervalMs});
      clients.push(client); await client.login(true);
      if (fixture === 'cultivated') assertCultivatedLogin(client);
      assert.equal(client.rid, previous.rid); assert.equal(client.stage, previous.stage);
      client.loginReady = true;
    }));
    assert.equal((await httpRequest('/health')).body.online, expected.length);
    if ([5, 6, 10, 21, 22, 23, 24, 25, 26].includes(rankType)) await withLoginKeepAlive(clients, () => mapLimit(clients, 10, async client => {
      verifyRankReply(client, await client.request(15001, { type: rankType, page: 1, num: 20 }), expected.length);
    }));
    report.coldRestart = { verified: clients.length, syntheticActivitySignals: activityCount(), requests: summaries(),
      ...([5, 6, 10, 21, 22, 23, 24, 25, 26].includes(rankType) ? { rankType, rankVerified: clients.length } : {}) };
    await Promise.all(clients.map(client => client.close()));
    await stop();
    report.passed = report.failures.length === 0 && report.serverErrors.length === 0;
  } catch (error) {
    report.failures.push(error.stack ?? String(error));
  } finally {
    await Promise.allSettled(clients.map(client => client.close()));
    try { await stop(); } catch (error) { report.failures.push(String(error)); }
    captureDisconnects();
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  }
  console.log(JSON.stringify({ output, passed: report.passed, failures: report.failures, serverErrors: report.serverErrors.length, persistence: report.persistence, coldRestart: report.coldRestart?.verified }));
  if (!report.passed) process.exitCode = 1;
}
