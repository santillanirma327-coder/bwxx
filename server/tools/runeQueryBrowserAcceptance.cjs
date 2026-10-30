'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
    const rt = settings(), cold = process.argv.includes('--cold');
    assert.equal(rt.origin, 'http://127.0.0.1:19960');
    assert.equal(process.env.WS_PORT, '19961');
    assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/rune-query-boundaries/'));
    const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
    const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), fixtureFile = path.join(rt.outputRoot, 'fixture.json'), output = path.join(rt.outputRoot, 'rune-query-browser-' + Date.now());
    await fs.mkdir(output, { recursive: true });
    const inDb = fn => { const db = new Db(rt.dbFile); try {
        return fn(new Repo(db), db);
    }
    finally {
        db.close();
    } };
    const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : inDb((repo, db) => {
        assert.equal(repo.allRoles(1).length, 0);
        const roles = ['bad-books', 'bad-json', 'legacy', 'missing'].map((kind, i) => { const account = 'rune_query_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 }), p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: ['坏图鉴', '坏JSON', '旧字段', '未集齐'][i], lev: 220, career: 1, sex: 1, realm: 1, gold: 0 })); p.set('hero', { heroes: [createHero(105010, 1, 100, 1)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { 1: 1 } }); p.set('wallet', { res: { '-2': 100000, '-3': 1000, '-49': 1000, '-58': 1000 } }); if (kind === 'bad-books')
            p.set('rune', { runes: [9003001, 9003002], books: 'broken', note: 'preserve' }); if (kind === 'bad-json')
            p.set('rune', {}); if (kind === 'legacy')
            p.set('rune', { runes: ['9003001', '9003002'], note: 'preserve' }); assert.equal(p.flush(true), true); if (kind === 'bad-json')
            db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', p.rid, 'rune'); return { account, rid: p.rid, kind, initialRaw: db.get('SELECT data FROM role_module WHERE rid=? AND module=?', p.rid, 'rune')?.data ?? null }; });
        return { roles };
    });
    const state = role => inDb((repo, db) => ({ raw: db.get('SELECT data FROM role_module WHERE rid=? AND module=?', role.rid, 'rune')?.data ?? null, wallet: repo.loadModule(role.rid, 'wallet', null) }));
    const report = { cold, checks: [], errors: [], resources: [], nativeErrors: [] }, browser = await chromium.launch({ headless: true });
    let page;
    try {
        for (const role of fixture.roles) {
            page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
            const packets = [];
            page.on('pageerror', e => report.errors.push(e.message));
            page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
            page.on('response', r => { if (r.status() >= 400)
                report.resources.push(new URL(r.url()).pathname); });
            page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, '19961'); ws.on('framereceived', frame => { if (typeof frame.payload === 'string')
                return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4); if ([20000, 20901, 20902, 20910, 20911, 20912].includes(cmd))
                packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); }); });
            const native = async (cmd, fn, arg) => { const start = packets.length; await page.evaluate(fn, arg); const end = Date.now() + 15000; while (Date.now() < end) {
                const r = packets.slice(start).find(r => r.cmd === cmd);
                if (r)
                    return r.data;
                await page.waitForTimeout(50);
            } throw Error('Missing response ' + cmd); }, ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
            await page.goto(rt.origin + '/index.html');
            await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
            await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account);
            await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
            await page.evaluate(() => LoginCtrl.gInst().connectServer());
            await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
            await page.evaluate(() => { globalThis.__runeReadErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent; n.dispatchEvent = function () { try {
                return dispatch.apply(this, arguments);
            }
            catch (e) {
                __runeReadErrors.push(e.stack || String(e));
                throw e;
            } }; ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHSysUi(0); });
            await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.heroSystemUi));
            const before = state(role);
            if (cold)
                assert.deepEqual(before, role.state);
            else
                assert.equal(before.raw, role.initialRaw);
            const heroes = await ask(20000), stats = () => { const h = heroes.list.find(h => h.id === 1); return { hp: h.attr_list.find(a => a.key === 11).value, atk: h.attr_list.find(a => a.key === 13).value, fc: h.fc }; }, initial = stats();
            const owned = await ask(20901), books = await ask(20902);
            await ask(20911, { hero_id: 1, page: 0 });
            await ask(20912, { hero_id: 1, pos: 1 });
            assert.deepEqual(state(role), before);
            if (['bad-books', 'legacy'].includes(role.kind))
                await page.waitForFunction(() => HeroCtrl.gInst().gRuneJhStatus(9003001) && HeroCtrl.gInst().gRuneJhStatus(9003002));
            if (cold && role.kind === 'legacy')
                await page.waitForFunction(() => HeroCtrl.gInst()._nRuneHb?.[1] !== undefined);
            await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opRuneHb(); });
            const status = cold && role.kind === 'legacy' ? 0 : ['bad-books', 'legacy'].includes(role.kind) ? 2 : 1;
            await page.waitForFunction(status => ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi)?.lsColl?.source?.some(r => +r.id === 1 && r.status === status), status);
            if (!cold && role.kind === 'legacy') {
                assert.deepEqual(books.book_list, []);
                assert.equal(owned.rune_list.length, 2);
                assert.equal(JSON.parse(before.raw).books, undefined);
                await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi)?.cp3?.getVirtualElementAt(0)?.data?.id == 1);
                const r = await native(20910, () => ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi).cp3.getVirtualElementAt(0).cp1.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
                assert.equal(r.res, 1, r.msg);
                const h = (await ask(20000)).list.find(h => h.id === 1);
                assert.equal(h.attr_list.find(a => a.key === 11).value - initial.hp, 20000);
                assert.equal(h.attr_list.find(a => a.key === 13).value - initial.atk, 2000);
                assert.equal(h.fc - initial.fc, 21000);
                assert.deepEqual(JSON.parse(state(role).raw), { runes: [9003001, 9003002], note: 'preserve', books: [1] });
                assert.deepEqual(state(role).wallet, before.wallet);
                role.stats = { hp: h.attr_list.find(a => a.key === 11).value, atk: h.attr_list.find(a => a.key === 13).value, fc: h.fc };
            }
            else if (cold && role.kind === 'legacy') {
                assert.deepEqual(initial, role.stats);
                assert.deepEqual(books.book_list, [{ base_id: 1 }]);
                assert.equal((await ask(20910, { base_id: 1 })).res, 1);
                assert.deepEqual(state(role), before);
            }
            else {
                let r;
                if (role.kind === 'bad-books') {
                    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi)?.cp3?.getVirtualElementAt(0)?.data?.id == 1);
                    r = await native(20910, () => ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi).cp3.getVirtualElementAt(0).cp1.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
                }
                else
                    r = await ask(20910, { base_id: 1 });
                assert.equal(r.res, 0);
                assert.match(r.msg, role.kind === 'missing' ? /还需先合成/ : /存档异常/);
                assert.deepEqual(state(role), before);
                assert.deepEqual((await ask(20902)).book_list, []);
            }
            if (role.kind === 'legacy') {
                await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi)?.lsColl?.source?.some(r => +r.id === 1 && r.status === 0));
                await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi); v.cp2.viewport.scrollV = Math.max(0, v.cp2.viewport.contentHeight - v.cp2.viewport.height); v.cp3.validateNow(); });
                await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi), i = v.lsColl.source.findIndex(r => +r.id === 1); return v.cp3.getVirtualElementAt(i)?.data?.id == 1 && v.cp3.getVirtualElementAt(i).cp4.visible; });
            }
            role.state = state(role);
            await page.waitForTimeout(1000);
            await page.screenshot({ path: path.join(output, role.kind + '.png') });
            report.nativeErrors.push(...await page.evaluate(() => __runeReadErrors));
            report.checks.push((cold ? 'Cold ' : 'Native ') + role.kind + ': all four query schemas decode; original raw state and wallet stay unchanged on query/reject, valid legacy normalization commits only on successful activation');
            await page.close();
            page = undefined;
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
            report.ui = await page.evaluate(() => ({ books: HeroCtrl.gInst()._nRuneHb, runes: HeroCtrl.gInst()._nRuneAct, rows: ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi)?.lsColl?.source?.map(r => ({ id: r.id, status: r.status })) })).catch(() => null);
            await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => { });
        }
    }
    finally {
        await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
        await browser.close();
    }
    console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
