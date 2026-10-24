import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const { settings, launchOptions } = require('../tools/browserRuntime.cjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('browser configuration resolves paths relative to server regardless of cwd', () => {
  const env = { HTTP_PORT: '19100', DB_FILE: 'data/runtime-verification/peer.db', ACCEPTANCE_OUTPUT: 'data/runtime-verification/peer' };
  const result = settings(env);
  assert.equal(result.origin, 'http://127.0.0.1:19100');
  assert.equal(result.dbFile, path.join(root, env.DB_FILE));
  assert.equal(result.outputRoot, path.join(root, env.ACCEPTANCE_OUTPUT));
  assert.equal(settings({ BROWSER_ORIGIN: 'http://localhost:19200/index.html' }).origin, 'http://localhost:19200');
});

test('browser selection preserves headless flags and allows local Edge or executable', () => {
  const input = { channel: 'msedge', headless: false, args: ['--disable-background-timer-throttling'] };
  assert.deepEqual(launchOptions(input, {}), input);
  assert.equal(launchOptions(input, { BROWSER_CHANNEL: 'chrome' }).channel, 'chrome');
  const custom = launchOptions(input, { BROWSER_EXECUTABLE: 'local/browser.exe' });
  assert.equal(custom.executablePath, path.join(root, 'local/browser.exe'));
  assert.equal(custom.channel, undefined);
  assert.equal(custom.headless, false);
  assert.equal(launchOptions(input, { BROWSER_CHANNEL: 'chromium' }).channel, undefined);
  assert.equal(input.channel, 'msedge');
});

test('acceptance client supports alternate ports and output directories with spaces', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx acceptance '));
  const sourceFile = path.join(root, '../client/js/main.min_e2686cb9.js');
  const original = fs.readFileSync(sourceFile);
  try {
    const env = { ...process.env, BROWSER_ORIGIN: 'http://127.0.0.1:19100', WS_PORT: '19101', GAME_OVERRIDE_ROOT: path.join(temp, 'client overrides') };
    const run = spawnSync(process.execPath, [path.join(root, 'tools/prepareAcceptanceClient.mjs'), '--offline'], { cwd: temp, env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const js = fs.readFileSync(path.join(env.GAME_OVERRIDE_ROOT, 'js/main.min_e2686cb9.js'), 'utf8');
    assert.equal(js, original.toString('utf8').replaceAll('http://127.0.0.1:9000', env.BROWSER_ORIGIN));
    assert.ok(!js.includes('http://127.0.0.1:9000'));
    const list = JSON.parse(fs.readFileSync(path.join(env.GAME_OVERRIDE_ROOT, 'resource/config/d1d02e59.json'), 'utf8'));
    for (const server of [list.message.default_zone, ...list.message.server_list]) {
      assert.equal(server.ip, '127.0.0.1'); assert.equal(String(server.port2), '19101');
    }
    assert.deepEqual(fs.readFileSync(sourceFile), original);
    const invalid = spawnSync(process.execPath, [path.join(root, 'tools/prepareAcceptanceClient.mjs'), '--offline'], { cwd: temp, env: { ...env, WS_PORT: '0' }, encoding: 'utf8' });
    assert.notEqual(invalid.status, 0);
    const overwrite = spawnSync(process.execPath, [path.join(root, 'tools/prepareAcceptanceClient.mjs'), '--offline'], { cwd: temp, env: { ...env, GAME_OVERRIDE_ROOT: path.join(root, '../client') }, encoding: 'utf8' });
    assert.notEqual(overwrite.status, 0);
    assert.deepEqual(fs.readFileSync(sourceFile), original);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});
