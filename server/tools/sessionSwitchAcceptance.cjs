// Disposable roles, isolated runtime-verification database and port 19001 only.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
async function main() {
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { WsClient } = await import('../src/net/wsClient.ts');
  const { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification');
  const output = path.join(root, 'session-switch-' + stamp); await fs.mkdir(output, { recursive: true });
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const report = { passed: false, checks: [], accounts: [], errors: [] };
  const db = new Db(path.join(root, 'game.db')), repo = new Repo(db);
  const socket = new WsClient({ url: 'ws://127.0.0.1:19001' }), packets = [];
  socket.on('error', e => report.errors.push(String(e)));
  socket.on('message', buffer => {
    const b = Buffer.from(buffer), cmd = b.readUInt16LE(4);
    if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
  });
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const packet = async (start, cmd) => {
    for (let i = 0; i < 150; i++) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await wait(40); }
    throw Error('Missing response ' + cmd);
  };
  const ask = async (cmd, data = {}) => { const start = packets.length; socket.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true })); return packet(start, cmd); };
  const login = async role => { assert.equal((await ask(10000, { account: role.account, zoneid: 1, pf: 'release' })).code, 1); };
  const enter = async (role, cmd = 10006) => {
    const start = packets.length; assert.equal((await ask(cmd, { rid: role.rid, time: Math.floor(Date.now() / 1000), ticket: '', currentpf: 'release' })).code, 1);
    await packet(start, 30101); await wait(120);
    const names = packets.slice(start).filter(p => p.cmd === 12011).map(p => p.data.name);
    assert.ok(names.includes(role.name)); assert.ok(names.every(name => name === role.name));
  };
  const saved = rid => Object.fromEntries(['welfare', 'wallet', 'olGift'].map(key => [key, repo.loadModule(rid, key, {})]));
  try {
    for (const suffix of ['a', 'b']) {
      const accountName = 'session_switch_' + stamp + suffix, account = repo.findOrCreateAccount({ account: accountName, zoneId: 1 });
      const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '切号' + String(stamp).slice(-4) + suffix, lev: 180, career: 0, sex: 1, realm: 0, gold: 0 });
      const player = new Player(repo, row); player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
      player.set('formation', { pos: { '6': 1 } }); player.flush(true);
      report.accounts.push({ account: accountName, rid: row.rid, name: row.name });
    }
    const [a, b] = report.accounts; await socket.connect(); await ask(10012); await login(a); await enter(a);
    assert.equal((await ask(30102)).res, 1); await wait(1200);
    const before = saved(a.rid); await login(b);
    assert.ok(saved(a.rid).olGift.onlineTime >= 1);
    assert.equal((await ask(10006, { rid: a.rid })).code, 0); await enter(b);
    assert.equal((await ask(30101)).is_sign, 0); assert.equal((await ask(30102)).res, 1);
    await login(a); await enter(a); assert.equal((await ask(30101)).is_sign, 1); assert.equal((await ask(30102)).res, 0);
    assert.deepEqual(saved(a.rid).welfare, before.welfare); assert.deepEqual(saved(a.rid).wallet, before.wallet);
    for (let i = 0; i < 3; i++) await enter(a, 10007);
    await login(a); await enter(a); assert.equal((await ask(30102)).res, 0);
    await login(b); await enter(b); assert.equal((await ask(30101)).is_sign, 1); assert.equal((await ask(30102)).res, 0);
    report.checks.push('One WebSocket switches A to B to A, rejects the previous account role, preserves independent claims and exact wallets');
    report.checks.push('Three same-connection reconnects and same-account login retain claims; online seconds are saved before leaving the old role; all role pushes name the current owner');
    assert.deepEqual(report.errors, []); report.passed = true;
  } catch (e) { report.failure = e.stack || String(e); process.exitCode = 1; }
  finally { socket.close(); await wait(300); db.close();
    await fs.writeFile(path.join(output, 'packets.json'), JSON.stringify(packets, (_, v) => typeof v === 'bigint' ? String(v) : v, 2));
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2)); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
