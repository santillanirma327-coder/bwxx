// Exercise the real client, then stop the server and repeat against the same saved database.
// Fixed ports match the existing browser acceptance guards; refuse to use occupied ports.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');

const serverRoot = path.resolve(__dirname, '..');
assert.ok(process.argv.slice(2).every(arg => ['--rank', '--arena', '--titles', '--idle', '--access', '--modules', '--legacy', '--cycles', '--arena-week', '--tax-state'].includes(arg)), 'Choose --rank, --arena, --titles, --idle, --access, --modules, --legacy --cycles --arena-week or --tax-state');
const taxState = process.argv.includes('--tax-state');
const arenaWeek = process.argv.includes('--arena-week');
const rank = process.argv.includes('--rank');
const arena = process.argv.includes('--arena');
const titles = process.argv.includes('--titles');
const idle = process.argv.includes('--idle');
const access = process.argv.includes('--access');
const cycles = process.argv.includes('--cycles');
const legacy = process.argv.includes('--legacy');
const moduleSuite = process.argv.includes('--modules');
assert.ok([rank, arena, titles, idle, access, moduleSuite, legacy, cycles, arenaWeek, taxState].filter(Boolean).length <= 1, 'Choose one acceptance suite');
const stamp = Date.now();
const ports = taxState ? [19790, 19791] : arenaWeek ? [19780, 19781] : cycles ? [19770, 19771] : legacy ? [19760, 19761] : moduleSuite ? [19750, 19751] : access ? [19740, 19741] : idle ? [19730, 19731] : titles ? [29690, 29691] : arena ? [19720, 19721] : rank ? [19510, 19511] : [29780, 29781];
const browserTool = taxState ? 'tools/taxStateBrowserAcceptance.cjs' : arenaWeek ? 'tools/arenaWeekBrowserAcceptance.cjs' : cycles ? 'tools/cycleRewardsBrowserAcceptance.cjs' : legacy ? 'tools/legacyFixesBrowserAcceptance.cjs' : moduleSuite ? 'tools/moduleBrowserAcceptance.cjs' : access ? 'tools/accessBrowserAcceptance.cjs' : idle ? 'tools/idleBrowserAcceptance.cjs' : titles ? 'tools/rankTitleBrowserAcceptance.cjs' : arena ? 'tools/arenaBrowserAcceptance.cjs' : rank ? 'tools/rankQueryBrowserAcceptance.cjs' : 'tools/hangupStageBrowserAcceptance.cjs';
const base = path.join(serverRoot, 'data/runtime-verification', taxState ? 'tax-state-validation' : arenaWeek ? 'arena-week-migration' : cycles ? 'cycles-and-rewards-audit' : legacy ? 'collaborator-fixes-audit' : moduleSuite ? 'module-responsibilities' : access ? 'access-policy' : idle ? 'idle-session' : titles ? 'rank-title-settlement' : arena ? 'arena-rank' : rank ? 'rank-query' : 'hangup-stage-award-audit', `optimization-${stamp}`);
fs.mkdirSync(base, { recursive: true });
const env = {
  ...process.env,
  HTTP_PORT: String(ports[0]),
  WS_PORT: String(ports[1]),
  BROWSER_ORIGIN: `http://127.0.0.1:${ports[0]}`,
  DB_FILE: path.join(base, 'game.db'),
  LOG_DIR: path.join(base, 'logs'),
  GAME_OVERRIDE_ROOT: path.join(base, 'client'),
  ACCEPTANCE_OUTPUT: base,
  ...(rank || titles ? { WORLD_LEVEL: '108' } : {}),
  ...(arena ? { BROWSER_ACCOUNT: `arena-rank-${stamp}` } : {}),
  ...(idle ? { IDLE_TIMEOUT_MS: '6000' } : {}),
  ...(access ? {AUTH_MODE: 'ticket', AUTH_SECRET: randomBytes(32).toString('hex'), GM_ACCESS_MODE: 'admin', GM_ACCOUNTS: 'access_admin', SIMULATED_CHARGE_MODE: 'disabled'} : {}),
};

function run(file, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], {
      cwd: serverRoot, env, stdio: 'inherit', windowsHide: true,
    });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${file} exited ${code}`)));
  });
}

let server;
async function start() {
  for (const port of ports) {
    await new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.once('error', reject);
      probe.listen(port, '0.0.0.0', () => probe.close(resolve));
    });
  }
  const log = fs.createWriteStream(path.join(base, 'server.log'), { flags: 'a' });
  // Windows does not deliver POSIX SIGTERM. IPC invokes the same graceful shutdown handler.
  server = spawn(process.execPath, ['--input-type=module', '-e',
    "process.on('message', () => process.emit('SIGTERM')); await import('./src/start.mjs');"], {
    cwd: serverRoot, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  });
  let spawnError;
  server.once('error', error => { spawnError = error; log.end(); });
  server.stdout.pipe(log, { end: false });
  server.stderr.pipe(log, { end: false });
  server.once('close', () => log.end());
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    assert.equal(server.exitCode, null, 'server exited before becoming ready');
    try {
      const response = await fetch(`${env.BROWSER_ORIGIN}/health`, { signal: AbortSignal.timeout(1000) });
      await response.arrayBuffer();
      if (response.ok) return;
    } catch { /* The listener may not be ready yet. */ }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('startup timeout');
}

async function stop() {
  const child = server;
  server = undefined;
  if (!child || child.exitCode !== null || !child.pid) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('shutdown timeout'));
    }, 10_000);
    child.once('exit', code => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(`server exit ${code}`));
    });
    child.send('stop', error => {
      if (error) { clearTimeout(timer); child.kill(); reject(error); }
    });
  });
}

async function main() {
  try {
    await run('tools/prepareAcceptanceClient.mjs', ['--offline']);
    await start();
    await run('tools/prepareAcceptanceClient.mjs');
    await run(browserTool);
    await stop();
    await start();
    await run(browserTool, [arena ? '--reenter-only' : '--cold']);
    await stop();
    console.log(`NATIVE_OK ${base}`);
  } finally {
    await stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
