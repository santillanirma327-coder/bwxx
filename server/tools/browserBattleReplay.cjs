const { chromium } = require('C:/Users/99034/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 }, deviceScaleFactor: 1 });
  const errors = [];
  const frames = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('websocket', ws => console.log('WEBSOCKET', ws.url()));
  try {
    await page.goto('http://127.0.0.1:19000/sgh5/formal/mling/mini/index.html');
    await sleep(8000);
    await page.screenshot({ path: 'data/browser-replay-01-login.png' });
    await page.mouse.click(443, 719);
    await page.keyboard.type(`browser_replay_${Date.now()}`);
    await page.screenshot({ path: 'data/browser-replay-02-name.png' });
    await page.mouse.click(445, 811);
    await sleep(2500);
    await page.screenshot({ path: 'data/browser-replay-03-server.png' });
    await page.mouse.click(445, 811);
    await page.waitForFunction(() => typeof RoleCtrl !== 'undefined' && !!RoleCtrl.gInst().getRoleInfo(), null, { timeout: 30000 });
    await sleep(3000);
    console.log('ROLE', JSON.stringify(await page.evaluate(() => ({
      role: (() => { const r = RoleCtrl.gInst().getRoleInfo(); return r && { id: r.id, name: r.name, lev: r.lev, fc: r.fc }; })(),
      ws: NetMgr.gInst().m_serverPort,
    }))));
    await page.evaluate(() => NetMgr.gInst().sendMsg(NProtoNum.S10110, { cmd: '一键角色' }));
    await sleep(1000);
    for (const base of [105140, 205050, 405140, 105040, 105060, 105050]) {
      await page.evaluate(base => NetMgr.gInst().sendMsg(NProtoNum.S10110, { cmd: `发武将 ${base} 10 200` }), base);
      await sleep(250);
    }
    await sleep(1200);
    console.log('HEROES', JSON.stringify(await page.evaluate(async () => {
      HeroCtrl.gInst().send20000();
      await new Promise(resolve => setTimeout(resolve, 700));
      return HeroCtrl.gInst().getHeroList().map(h => ({ id: h.id, base_id: h.base_id, name: h.name, lev: h.lev }));
    })));
    await page.exposeFunction('captureFrame', packet => frames.push(packet));
    await page.evaluate(() => {
      const fight = FightCtrl.gInst();
      const original = fight.recvFightFrame;
      fight.recvFightFrame = function(packet) {
        const data = packet.netData;
        if (data?.round_list) window.captureFrame({
          type: data.type,
          result: data.result,
          rounds: data.round_list.map(round => round.skill_action_list.map(action => {
            const caster = action.skill_play_list?.[0];
            return caster && `${caster.self_group}:${caster.self_id}/${caster.skill_id}->${action.skill_play_list.map(play => `${play.target_group}:${play.target_id}`).join(',')}`;
          })),
          units: data.role_list?.map(role => role.hero_list?.map(hero => ({ base_id: hero.base_id, pos: hero.pos, anger: hero.anger }))),
        });
        return original.call(this, packet);
      };
    });
    await page.evaluate(() => NetMgr.gInst().sendMsg(NProtoNum.S14102, {}));
    await sleep(45000);
    await page.screenshot({ path: 'data/browser-replay-04-result.png' });
    const state = await page.evaluate(() => ({
      roundIndex: EntityMgr.gInst().m_curRoundIndex,
      rounds: EntityMgr.gInst().m_roundFightData?.round_list?.length,
      fighting: EntityMgr.gInst().getIsFighting(),
      role: RoleCtrl.gInst().getRoleInfo()?.name,
    }));
    console.log('PLAYBACK', JSON.stringify({ state, frames, errors }));
    if (!frames.length) process.exitCode = 2;
  } finally {
    await browser.close();
  }
})();
