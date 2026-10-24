// Dedicated local service only. Disposable accounts; restore GM clock/openTime in finally.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
async function main() {
  const { WsClient } = await import('../src/net/wsClient.ts');
  const { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const stamp = Date.now(), output = path.resolve(__dirname, '../data/runtime-verification', `actbs-settlement-${stamp}`);
  await fs.mkdir(output, { recursive: true });
  const report = { accounts: [], checks: [], errors: [], failedRequests: [] };
  const stringify = obj => JSON.stringify(obj, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2);
  const watch = (b, packets) => { const cmd = b.readUInt16LE(4); if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); };
  async function waitPacket(packets, start, cmd) {
    for (let n = 0; n < 200; n++) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await new Promise(r => setTimeout(r, 50)); }
    throw Error(`missing response ${cmd}`);
  }
  async function connect(account, create = false) {
    const client = new WsClient({ url: 'ws://127.0.0.1:19001' }), packets = [];
    client.on('message', b => watch(b, packets));
    const ask = async (cmd, data = {}) => { const start = packets.length; client.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true })); return waitPacket(packets, start, cmd); };
    await client.connect(); await ask(10012); await ask(10000, { account, pf: 'release', zoneid: 1 });
    if (create) { const r = await ask(10004, { realm: 0, career: 0, sex: 1, name: `期${account.slice(-6)}`, reg_pf: 'release', zone_id: 1 }); assert.equal(r.code, 1); return { client, ask, rid: r.id }; }
    const rid = report.accounts.find(a => a.account === account).rid;
    await ask(10006, { rid, time: Date.now(), ticket: '', currentpf: 'release' }); return { client, ask, rid };
  }
  let browser, admin, cleanup, changedClock = false;
  try {
    for (let i = 0; i < 2; i++) {
      const account = `actbs_rank_${stamp}_${i}`, c = await connect(account, true);
      try {
        report.accounts.push({ account, rid: String(c.rid) });
        const db = new Db(path.resolve(__dirname, '../data/runtime-verification/game.db'));
        try {
          const repo = new Repo(db), rid = Number(c.rid), row = repo.getRole(rid);
          assert.equal(repo.findOrCreateAccount({ account, zoneId: 1 }).id, row.account_id);
          repo.updateRoleFields(rid, { lev: 160 });
          repo.saveModule(rid, 'actBs', { uniqueId: 1003001, score: 1500, difficultyLev: 12, boxType: 1, remainEnter: 1, remainBuy: 4, buffs: { '1': 10011 }, dayKey: '2026-10-20', scoreTime: 100 + i });
        } finally { db.close(); }
      } finally { c.client.close(); }
    }
    admin = await connect(report.accounts[0].account);
    await admin.ask(10110, { cmd: '设服务器时间 2026-10-20 10:00:00' }); changedClock = true;
    await admin.ask(10110, { cmd: '设定开服时间 2026-09-29 00:00:00' });
    admin.client.close(); admin = null;
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), packets = [];
    page.on('websocket', ws => ws.on('framereceived', frame => { if (typeof frame.payload !== 'string') watch(Buffer.from(frame.payload), packets); }));
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    const ask = async (cmd, data = {}) => { const start = packets.length; await page.evaluate(({ cmd, data }) => {
      if (cmd === 16002) data.ids = data.ids.map(x => { const id = Number(x.id); return { id: { lowInt: id % 4294967296, highInt: Math.floor(id / 4294967296) } }; });
      NetMgr.gInst().sendMsg(cmd, data);
    }, { cmd, data }); return waitPacket(packets, start, cmd); };
    const login = async account => {
      await page.goto('http://127.0.0.1:19000/index.html');
      await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy); await page.evaluate(a => LoginCtrl.gInst().startLogin(a), account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    };
    const rankMails = async () => (await ask(16000)).mails.filter(m => m.subject.includes('单骑救主排名奖励 第1003001期'));
    await login(report.accounts[0].account);
    const before = await ask(19201); assert.equal(before.activity_status, 1); assert.equal(before.score, 1500); assert.equal((await rankMails()).length, 0);
    const ranks = (await ask(19206)).rank_list; report.ranks = ranks;
    assert.equal(Number(ranks[0].role_id), Number(report.accounts[0].rid)); assert.equal(Number(ranks[1].role_id), Number(report.accounts[1].rid));
    await ask(10110, { cmd: '设服务器时间 2026-10-27 00:00:01' });
    assert.equal((await ask(19201)).activity_status, 2);
    const first = await rankMails(); assert.equal(first.length, 1); report.firstMail = first[0];
    await ask(19201); assert.equal((await rankMails()).length, 1);
    for (const account of report.accounts) {
      await login(account.account); const mails = await rankMails(); assert.equal(mails.length, 1);
      assert.equal((await ask(16002, { ids: [{ id: mails[0].id }] })).code, 1);
      assert.equal((await ask(16002, { ids: [{ id: mails[0].id }] })).code, 1);
      await login(account.account); assert.equal((await rankMails())[0].attach_status, 1);
    }
    report.checks.push('native mail attachment claim and duplicate/relog status for both online and offline tied participants');
    await ask(10110, { cmd: '设服务器时间 2026-11-17 00:00:01' });
    const next = await ask(19201); report.nextTerm = next;
    assert.equal(next.unique_id, 1999002); assert.equal(next.score, 0); assert.equal(next.difficulty_lev, 0); assert.equal(next.box_type, 0);
    assert.equal(next.remain_enter_num, 2); assert.equal(next.remain_buy_num, 5); assert.ok(next.buff_list.every(b => b.id === 0));
    await login(report.accounts[1].account); assert.equal((await ask(19201)).score, 0); assert.equal((await rankMails()).length, 1);
    report.checks.push('native activity-end mail, exactly-once settlement, next-term progress reset and persistence');
    await page.screenshot({ path: path.join(output, 'settlement-finished.png') });
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); throw error; }
  finally {
    if (changedClock && report.accounts[0]) try {
      cleanup = await connect(report.accounts[0].account);
      await cleanup.ask(10110, { cmd: '设定开服时间 0000000000' }); await cleanup.ask(10110, { cmd: '恢复服务器时间' }); report.clockRestored = true;
    } catch (error) { report.cleanupFailure = String(error); process.exitCode = 1; }
    admin?.client.close(); cleanup?.client.close(); if (browser) await browser.close();
    await fs.writeFile(path.join(output, 'report.json'), stringify(report)); console.log(stringify({ output, ...report }));
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
