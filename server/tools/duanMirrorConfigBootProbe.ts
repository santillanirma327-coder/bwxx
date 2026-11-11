/** Actual default-main process boundaries for explicit scheduling, without accounts or game-clock changes. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {Db} from '../src/db/db.ts';
import {WsClient} from '../src/net/wsClient.ts';
import {ByteReader, ByteWriter, encode, decode, packFrame} from '../src/net/codec.ts';
import type {DuanMirrorEvent} from '../src/core/duanMirrorConfig.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = fs.mkdtempSync(path.join(root, 'data/runtime-verification/duan-mirror-config-'));
const database = path.join(output, 'config.sqlite');
const send = JSON.parse(fs.readFileSync(path.join(root, 'data/protocol/send.json'), 'utf8'));
const recv = JSON.parse(fs.readFileSync(path.join(root, 'data/protocol/recv.json'), 'utf8'));
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function port(): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {const chosen = (socket.address() as net.AddressInfo).port; socket.close(() => resolve(chosen));});
  });
}
async function status(wsPort: number): Promise<any> {
  const client = new WsClient({url: `ws://127.0.0.1:${wsPort}`});
  try {
    await client.connect();
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Missing actual14326 status')), 5000);
      client.on('message', (frame: Buffer) => {
        if (frame.length < 6 || frame.readUInt16LE(4) !== 14326) return;
        try {const value = decode(recv[14326], new ByteReader(frame.subarray(6))); clearTimeout(timer); resolve(value);}
        catch (error) {clearTimeout(timer); reject(error);}
      });
      const writer = new ByteWriter(32); encode(send[14326], {}, writer, {fillDefaults: false});
      client.sendBinary(packFrame(14326, writer.toBuffer()));
    });
  } finally {client.close();}
}
const phases: any[] = [];
async function phase(name: string, event: DuanMirrorEvent | null | string, expected?: number, invalid = false) {
  const httpPort = await port(); let wsPort = await port(); while (wsPort === httpPort) wsPort = await port();
  const dbFile = invalid ? path.join(output, 'invalid.sqlite') : database;
  const child = spawn(process.execPath, ['--input-type=module', '-e', "process.on('message',()=>process.emit('SIGTERM')); await import('./src/main.ts');"], {
    cwd: root, windowsHide: true, stdio: ['ignore','pipe','pipe','ipc'],
    env: {...process.env, AUTH_MODE: 'local', GM_ACCESS_MODE: 'local', SIMULATED_CHARGE_MODE: 'disabled',
      HTTP_PORT: String(httpPort), WS_PORT: String(wsPort), DB_FILE: dbFile, LOG_DIR: path.join(output, 'logs'),
      GAME_OVERRIDE_ROOT: path.join(output, 'client'), WORLD_LEVEL: '160', OPEN_TIME: '0',
      DUAN_MIRROR_EVENT: typeof event === 'string' ? event : JSON.stringify(event)},
  });
  let log = '', ready = false, packet: any;
  child.stdout!.on('data', chunk => {log += chunk;}); child.stderr!.on('data', chunk => {log += chunk;});
  const ended = new Promise<number | null>((resolve, reject) => {child.once('error', reject); child.once('exit', resolve);});
  try {
    const deadline = Date.now() + 15000;
    while (child.exitCode === null && Date.now() < deadline) {
      try {const response = await fetch(`http://127.0.0.1:${httpPort}/health`, {signal: AbortSignal.timeout(500)}); await response.arrayBuffer(); if (response.ok) {ready = true; break;}}
      catch {} await sleep(50);
    }
    if (expected === undefined) {
      assert.equal(ready, false, 'Bad config must fail before listening');
      assert.notEqual(child.exitCode, null, 'Bad config must exit during the startup deadline');
      assert.notEqual(await ended, 0);
      assert.match(log, /镜像.*(?:排期|全局截止)/);
    } else {
      assert.ok(ready, name + ' default server readiness');
      packet = await status(wsPort); assert.equal(packet.status, expected);
      if (event && typeof event !== 'string') {assert.equal(packet.start_time, event.start); assert.equal(packet.end_time, event.end);}
    }
  } finally {
    if (child.exitCode === null) {
      child.send('stop');
      const timer = setTimeout(() => child.kill(), 10000);
      try {assert.equal(await ended, 0);} finally {clearTimeout(timer);}
    }
    fs.writeFileSync(path.join(output, name + '.log'), log);
  }
  phases.push({name, ready, status: packet?.status, start: packet?.start_time, end: packet?.end_time});
}
const globals = () => {const db = new Db(database); try {return db.all('SELECT * FROM global_kv ORDER BY k');} finally {db.close();}};
const now = Math.floor(Date.now() / 1000), active = {id: 'configured-active', start: now - 60, end: now + 3600};
await phase('open', active, 1);
await phase('same-sql-cold-open', active, 1);
const closed = {id: 'configured-closed', start: now - 7200, end: now - 3600};
await phase('closed', closed, 0);
const paid = globals();
await phase('same-sql-cold-closed', closed, 0); assert.deepEqual(globals(), paid);
await phase('rebound-closed-id', {...active, id: closed.id}); assert.deepEqual(globals(), paid);
await phase('disabled', null, 0);
await phase('malformed-before-db', '{broken', undefined, true); assert.equal(fs.existsSync(path.join(output, 'invalid.sqlite')), false);
const db = new Db(database);
try {assert.equal(db.get<any>('PRAGMA integrity_check').integrity_check, 'ok'); assert.equal(db.get<any>('SELECT count(*) n FROM role').n, 0);} finally {db.close();}
const report = {passed: true, processes: phases.length, output, phases};
fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
process.stdout.write(JSON.stringify(report) + '\n');
