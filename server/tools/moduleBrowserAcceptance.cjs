'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
    const rt = settings(), cold = process.argv.includes('--cold');
    assert.equal(rt.origin, 'http://127.0.0.1:19750');
    assert.equal(process.env.WS_PORT, '19751');
    assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/module-responsibilities/'));
    const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
    const { createHero } = await import('../src/game/modules/hero.ts'), { addByLabel } = await import('../src/game/services/wallet.ts');
    const { decode, ByteReader } = await import('../src/net/codec.ts');
    const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
    const output = path.join(rt.outputRoot, 'modules-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
    await fs.mkdir(output, { recursive: true });
    const dbCall = fn => { const db = new Db(rt.dbFile); try {
        return fn(new Repo(db), db);
    }
    finally {
        db.close();
    } };
    let fixture;
    if (cold)
        fixture = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
    else
        fixture = dbCall(repo => {
            assert.equal(repo.allRoles(1).length, 0);
            const account = 'structure_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
            const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '结构验收', lev: 200, career: 1, sex: 1, realm: 1, gold: 1000000 }));
            p.set('hero', { heroes: [105010, 205010, 305010, 405010, 105020, 205020].map((id, i) => { const h = createHero(id, i + 1, 150, 10); h.stage = 5; return h; }), next_id: 7, max_num: 100, buy_count: 0 });
            p.set('formation', { pos: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 } });
            p.set('rune', { runes: [9003001], books: [] });
            p.set('artifact', { owned: { 13020010: 1 }, equips: {}, progress: {}, handbook: {}, free_used: 0, buy_used: 0, next_free_time: 0, active: 0, day: '', total_draws: 0 });
            addByLabel(p, 'coin', 100000000);
            p.flush(true);
            return { account, rid: p.rid, guildName: '结构' + String(Date.now()).slice(-4) };
        });
    await fs.writeFile(fixtureFile, JSON.stringify(fixture));
    const report = { cold, checks: [], errors: [], resources: [] }, packets = [];
    const browser = await chromium.launch({ headless: true });
    let page;
    try {
        page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
        page.on('pageerror', e => report.errors.push(e.message));
        page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
        page.on('response', r => { if (r.status() >= 400)
            report.resources.push(new URL(r.url()).pathname); });
        page.on('websocket', ws => {
            assert.equal(new URL(ws.url()).port, '19751');
            ws.on('framereceived', f => {
                if (typeof f.payload === 'string')
                    return;
                const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
                if ([18000, 18003, 18012, 31301, 31307, 20901, 20903, 20000, 30101, 30102, 12302, 31901, 31911, 31912].includes(cmd))
                    packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
            });
        });
        const waitPacket = async (start, cmd) => { const deadline = Date.now() + 15000; while (Date.now() < deadline) {
            const p = packets.slice(start).find(p => p.cmd === cmd);
            if (p)
                return p.data;
            await page.waitForTimeout(50);
        } throw Error('Missing packet ' + cmd); };
        const ask = async (cmd, data = {}) => { const start = packets.length; await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data }); return waitPacket(start, cmd); };
        const clean = () => page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
        await page.goto(rt.origin + '/index.html');
        await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
        await page.evaluate(a => LoginCtrl.gInst().startLogin(a), fixture.account);
        await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
        await page.evaluate(() => LoginCtrl.gInst().connectServer());
        await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
        if (!cold) {
            assert.equal((await ask(12302, { type: 0, reward_id: 2 })).res, 1);
            assert.equal((await ask(12302, { type: 3, reward_id: 7 })).res, 1);
            assert.equal((await ask(12302, { type: 3, reward_id: 7 })).res, 0);
            assert.equal((await ask(30102)).res, 1);
            assert.equal((await ask(30102)).res, 0);
            assert.equal((await ask(18003, { name: fixture.guildName, board: '职责整理验收', join_type: 1, need_lev: 1, flag_id: 1, banner: '' })).res, 1);
            assert.equal((await ask(18012, { content: '原接口与共享军团状态' })).res, 1);
            assert.equal((await ask(31307, { id: 13020010, pos: 1 })).res, 1);
            assert.equal((await ask(20903, { rune_id: 9003001, hero_id: 1 })).res, 1);
            const base = await ask(31901, { type: 0 });
            assert.ok(base.my_realm > 0);
            assert.equal((await ask(31911, { list: [{ type: 41, city_id: 0, pos_list: [{ pos: 1, id: 1 }, { pos: 2, id: 2 }] }] })).res, 1);
            report.checks.push('Native recharge and earned first-charge/sign-in claims commit once; duplicate claims are rejected');
            report.checks.push('Native guild creation/board update, artifact/rune wear and siege team snapshots all persist through extracted helpers');
        }
        const guild = await ask(18000);
        assert.equal(guild.name, fixture.guildName);
        assert.equal(guild.board, '原接口与共享军团状态');
        assert.ok(Number(guild.guild_id) > 0);
        assert.equal((await ask(31301)).list.find(e => e.pos === 1).id, 13020010);
        assert.equal((await ask(20901)).rune_list.find(e => e.base_id === 9003001).hero_id, 1);
        const hero = (await ask(20000)).list.find(h => h.id === 1);
        assert.equal(hero.rune_id, 9003001);
        assert.ok(hero.fc > 0);
        const sign = await ask(30101);
        assert.equal(sign.is_sign, 1);
        assert.equal(sign.acc_days, 1);
        const siege = await ask(31912), team = siege.embattle_list.find(t => t.type === 41);
        assert.equal(team.pos_list.length, 2);
        assert.ok(team.fc > 0);
        dbCall(repo => {
            assert.equal(repo.getRole(fixture.rid).name, '结构验收');
            assert.equal(repo.loadModule(fixture.rid, 'hero', null).heroes[0].rune_id, 9003001);
            assert.equal(repo.loadModule(fixture.rid, 'artifact', null).equips['1'].id, 13020010);
            assert.ok(repo.loadModule(fixture.rid, 'recharge', null).total_yuan > 0);
            assert.ok(repo.loadModule(fixture.rid, 'siege', null).emb['41'].snapshot);
        });
        await page.waitForFunction(({ fc, rune }) => { const c = HeroCtrl.gInst(); return c.heroScmdDt[1]?.fc === fc && c.getHeroDataByHeroId(1)?.runeId === rune; }, { fc: hero.fc, rune: hero.rune_id });
        await clean();
        await page.evaluate(() => HeroCtrl.gInst().opHSysUi(0));
        await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi)?.visible);
        await page.evaluate(() => { const h = HeroCtrl.gInst(); h.opHMainFun(h.getHeroDataByHeroId(1)); });
        await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.pageG);
        await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).selectTab('runeui'));
        await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.pageG?.runeui?.hdt?.id === 1);
        await page.waitForFunction(() => { const ui = ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.pageG?.runeui; return ui?.hdt?.runeId === 9003001 && ui.cp2.visible && ui.cp6.text !== '暂无兵符'; });
        report.visibleRune = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG.runeui.cp6.text);
        await page.waitForTimeout(700);
        await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.heroMainUi]: true }));
        await page.screenshot({ path: path.join(output, 'hero-rune.png') });
        await clean();
        await page.evaluate(() => WelfareCtrl.gInst().openWelfareUi(0));
        await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[0]?.group);
        await page.waitForFunction(() => {
            const ui = ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[0];
            return ui?.listCollection?.length > 0 && ui.shopList.numChildren > 0 && /1\s*天/.test(ui.signDayLab.text);
        });
        report.visibleSignDays = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[0].signDayLab.text);
        await page.waitForTimeout(700);
        await page.screenshot({ path: path.join(output, 'welfare-sign.png') });
        report.checks.push(cold ? 'Actual same-database restart retains the same role, guild, claimed rewards, equipment and saved siege team' : 'Native hero/rune and welfare panels render committed state with no page or resource errors');
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.resources, []);
        report.passed = true;
    }
    catch (e) {
        report.error = e.stack;
        report.passed = false;
        process.exitCode = 1;
        if (page)
            await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => { });
    }
    finally {
        await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
        await browser.close();
    }
    console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
