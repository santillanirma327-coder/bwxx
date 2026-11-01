'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
    const rt = settings(), cold = process.argv.includes('--cold');
    assert.equal(rt.origin, 'http://127.0.0.1:19970');
    assert.equal(process.env.WS_PORT, '19971');
    assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/activity-common-boundaries/'));
    const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
    const { createHero } = await import('../src/game/modules/hero.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
    const { addItem } = await import('../src/game/services/item.ts');
    const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
    const output = path.join(rt.outputRoot, 'activity-common-browser-' + Date.now());
    await fs.mkdir(output, { recursive: true });
    const inDb = action => { const db = new Db(rt.dbFile); try {
        return action(new Repo(db), db);
    }
    finally {
        db.close();
    } };
    const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : inDb((repo, db) => {
        assert.equal(repo.allRoles(1).length, 0);
        const current = new Date(Date.now() + 28800000), day = Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate()) / 1000 - 28800;
        const saturday = day + ((6 - current.getUTCDay() + 7) % 7) * 86400 + 36000;
        const date = new Date((saturday + 28800) * 1000).toISOString().slice(0, 10);
        const roles = ['good', 'bad-json', 'bad-shape', 'missing'].map((kind, i) => {
            const account = 'activity_common_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
            const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: ['活动领奖', '活动坏JSON', '活动坏字段', '活动未建档'][i], lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
            p.set('hero', { heroes: [createHero(105010, 1, 100, 1)], next_id: 2, max_num: 100, buy_count: 0 });
            p.set('formation', { pos: { 1: 1 } });
            p.set('wallet', { res: { '-2': 100000, '-3': 1000 } });
            if (kind === 'good') {
                for (const id of [1000400, 1000410, 1000380]) addItem(p, id, 1);
                p.set('activity', { charge: { cycle: 1, days: 1, last: date, his: [] }, consume: { total: 100, claimed: [] }, note: 'preserve', jade: { total: 7, claimed: [] } });
            }
            if (kind === 'bad-json')
                p.set('activity', {});
            if (kind === 'bad-shape')
                p.set('activity', { consume: { total: 100, claimed: 'broken' }, note: 'preserve' });
            assert.equal(p.flush(true), true);
            if (kind === 'bad-json')
                db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', p.rid, 'activity');
            return { account, rid: p.rid, kind, raw: db.get('SELECT data FROM role_module WHERE rid=? AND module=?', p.rid, 'activity')?.data ?? null };
        });
        return { roles, saturday, date };
    });
    const state = role => inDb((repo, db) => ({ raw: db.get('SELECT data FROM role_module WHERE rid=? AND module=?', role.rid, 'activity')?.data ?? null, wallet: repo.loadModule(role.rid, 'wallet', null), bag: repo.loadModule(role.rid, 'bag', null) }));
    const report = { cold, checks: [], errors: [], resources: [], nativeErrors: [] }, browser = await chromium.launch({ headless: true });
    let page, clockClient, clockChanged = false;
    try {
        for (const role of fixture.roles) {
            page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
            const p = page, packets = [];
            p.on('pageerror', e => report.errors.push(e.message));
            p.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
            p.on('response', r => { if (r.status() >= 400)
                report.resources.push(new URL(r.url()).pathname); });
            p.on('websocket', ws => { assert.equal(new URL(ws.url()).port, '19971'); ws.on('framereceived', frame => { if (typeof frame.payload === 'string')
                return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4); if ([10110, 19011, 19012, 19101, 19103, 31501, 31502, 19329, 19331, 30607, 30609, 30611, 30612, 19305, 19306, 19308].includes(cmd))
                packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); }); });
            const native = async (cmd, action, arg) => { const start = packets.length; await p.evaluate(action, arg); const end = Date.now() + 15000; while (Date.now() < end) {
                const r = packets.slice(start).find(r => r.cmd === cmd);
                if (r)
                    return r.data;
                await p.waitForTimeout(50);
            } throw Error('Missing response ' + cmd); };
            const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
            await p.goto(rt.origin + '/index.html');
            await p.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
            await p.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account);
            await p.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
            await p.evaluate(() => LoginCtrl.gInst().connectServer());
            await p.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
            await p.evaluate(() => { globalThis.__activityErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent; n.dispatchEvent = function () { try {
                return dispatch.apply(this, arguments);
            }
            catch (e) {
                __activityErrors.push(e.stack || String(e));
                throw e;
            } }; });
            if (role.kind === 'good') {
                clockClient = { ask, page: p };
                clockChanged = true;
                assert.match((await ask(10110, { cmd: '设服务器时间 ' + fixture.saturday })).msg, /已设/);
            }
            const before = state(role);
            if (cold)
                assert.deepEqual(before, role.state);
            else
                assert.equal(before.raw, role.raw);
            const up = await ask(19011), charge = await ask(19101), weekend = await ask(31501), consume = await ask(19329);
            if (role.kind === 'good') assert.equal(weekend.start_time, Math.floor((fixture.saturday + 28800) / 86400) * 86400 - 28800);
            for (const cmd of [30607, 30611, 19305, 19306])
                await ask(cmd);
            assert.deepEqual(state(role), before);
            const open = async (tab) => { await p.evaluate(tab => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); DesenoActivityCtrl.gInst().openDesenoActivityUi(tab); }, tab); await p.waitForFunction(tab => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi); return v?.visible && v.select_index === tab && !!v.m_pageGroup?.[tab]; }, tab); await p.waitForTimeout(500); };
            const claims = [[19012, { lev: 15 }], [19103, { id: 100001 }], [31502, { id: 1 }], [19331, { task_id: 1 }]];
            if (role.kind === 'good') {
                assert.equal(charge.days, 1);
                assert.equal(charge.cycle, 1);
                assert.equal(up.list.find(r => r.lev === 15).status, cold ? 1 : 2);
                assert.equal(weekend.gift_list.find(r => r.id === 1).status, cold ? 2 : 1);
                assert.equal(consume.acc_list.find(r => r.task_id === 1).status, cold ? 2 : 1);
                if (!cold) {
                    for (const [tab, cmd, field, id] of [[1, 19012, 'lev', 15], [6, 19103, 'id', 100001], [11, 31502, 'id', 1], [16, 19331, 'task_id', 1]]) {
                        await open(tab);
                        if (tab !== 11)
                            await p.waitForFunction(({ tab, field, id }) => { const r = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[tab]?.shopList?.getVirtualElementAt(0); return r?.data?.[field] === id && r.buyBtn.visible && r.buyBtn.enabled; }, { tab, field, id });
                        const result = await native(cmd, tab => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[tab]; const btn = tab === 11 ? v.getBtn1 : v.shopList.getVirtualElementAt(0).buyBtn; btn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); }, tab);
                        assert.equal(result.res, 1, result.msg);
                        await p.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.desenoActivityUi]: true }));
                        await p.waitForTimeout(500);
                        await p.screenshot({ path: path.join(output, 'claim-' + tab + '.png') });
                    }
                    const after = state(role), saved = JSON.parse(after.raw);
                    assert.deepEqual(saved.up_level, [15]);
                    assert.deepEqual(saved.charge.his, [100001]);
                    assert.deepEqual(saved.weekend, { date: fixture.date, ids: [1] });
                    assert.deepEqual(saved.consume, { total: 100, claimed: [1] });
                    assert.equal(saved.note, 'preserve');
                    assert.deepEqual(saved.jade, { total: 7, claimed: [] });
                    assert.equal(after.wallet.res['-3'] - before.wallet.res['-3'], 400);
                    assert.equal(after.wallet.res['-2'] - before.wallet.res['-2'], 250000);
                    assert.equal((after.wallet.res['-50'] ?? 0) - (before.wallet.res['-50'] ?? 0), 150000);
                    assert.equal(after.bag.items.filter(i => i.base_id === 1000050).reduce((n, i) => n + i.num, 0), 450);
                    role.state = after;
                }
                const stable = state(role);
                for (const [cmd, data] of claims)
                    assert.equal((await ask(cmd, data)).res, 0);
                assert.deepEqual(state(role), stable);
                await open(11);
                const refreshed = await ask(31501);
                assert.equal(refreshed.start_time, weekend.start_time);
                await p.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[11]?.giftId1 === 1);
                await p.waitForFunction(({ start, date }) => {
                    const model = DesenoActivityCtrl.gInst().getCurlModel(), view = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[11];
                    return model.scmd31501Data?.start_time === start && view?.timeLab?.text?.includes(date);
                }, { start: weekend.start_time, date: fixture.date });
                await p.waitForTimeout(1000);
                report.weekendView = await p.evaluate(() => ({ data: DesenoActivityCtrl.gInst().getCurlModel().scmd31501Data, text: ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[11].timeLab.text }));
                report.weekendPackets = packets.filter(p => p.cmd === 31501).map(p => p.data.start_time);
                report.serverClockAtScreenshot = await ask(10110, { cmd: '当前服务器时间' });
                await p.screenshot({ path: path.join(output, 'weekend-claimed.png') });
                report.checks.push((cold ? 'Cold' : 'Native') + ' four original activity panels preserve queries, retain exact four claim markers and reject all replays without resource changes');
                if (!cold) {
                    for (const cmd of [30609, 30612, 19308]) assert.equal((await ask(cmd, { times: 1 })).res, 1);
                    role.state = state(role);
                    report.checks.push('Native point, horse and jade single draws still succeed using the original client protocol and persist their shared activity state');
                } else report.checks.push('Cold exact wallet, bag and all three successful draw states match the normal run before any further draw');
            }
            else {
                const attempts = role.kind === 'missing' ? [[19012, { lev: 999999 }], [19103, { id: 100001 }], [31502, { id: 2 }], [19331, { task_id: 1 }]] : claims;
                for (const [cmd, data] of attempts) {
                    const result = await ask(cmd, data);
                    assert.equal(result.res, 0);
                    if (role.kind !== 'missing')
                        assert.match(result.msg, /存档/);
                }
                assert.deepEqual(state(role), before);
                role.state = before;
                report.checks.push((cold ? 'Cold' : 'Native') + ' ' + role.kind + ': eight native query replies and four rejected claims retain exact raw SQL and resources through real login');
            }
            report.nativeErrors.push(...await p.evaluate(() => __activityErrors));
            if (p !== clockClient?.page)
                await p.close();
        }
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.resources, []);
        assert.deepEqual(report.nativeErrors, []);
        report.passed = true;
        if (!cold)
            await fs.writeFile(fixtureFile, JSON.stringify(fixture));
    }
    catch (error) {
        report.passed = false;
        report.error = error.stack;
        process.exitCode = 1;
        if (page) {
            report.ui = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi); return { tab: v?.select_index, pages: v?.m_pageGroup?.map(p => p ? Object.keys(p).filter(k => /List|list|Btn/.test(k)) : null) }; }).catch(() => null);
            await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => { });
        }
    }
    finally {
        if (clockChanged && clockClient)
            try {
                assert.match((await clockClient.ask(10110, { cmd: '恢复服务器时间' })).msg, /恢复/);
                report.clockRestored = true;
            }
            catch (error) {
                report.passed = false;
                report.clockError = String(error);
                process.exitCode = 1;
            }
        await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
        await browser.close();
    }
    console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
