// Disposable fixtures only: isolated 19000/19001 and runtime-verification/game.db.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { RES_ATTR, resourceLabelOfItem, labelToAttr } = await import('../src/game/services/attrs.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification');
  const dbFile = path.join(root, 'game.db'), output = path.join(root, 'world-dice-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const report = { account: 'world_dice_' + stamp, dbFile, isolatedFixture: true, checks: [], tiers: [], errors: [], failedRequests: [] };
  const data = new GameData(path.resolve(__dirname, '../data/config'));
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const json = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  const withRepo = action => { const db = new Db(dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  const rid = withRepo(repo => {
    const a=repo.findOrCreateAccount({account:report.account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'云游'+String(stamp).slice(-6),lev:140,career:0,sex:1,realm:0,gold:0}));
    p.set('hero',{heroes:[createHero(101010,1,100,1)],next_id:2,max_num:100,buy_count:0});
    p.set('formation',{pos:{'3':1}});p.set('wallet',{res:{[RES_ATTR.gold]:1000,[RES_ATTR.every_day_charge]:6}});
    p.set('recharge',{total_yuan:6,reward_his:[],is_reward_dfc:0,six_time:0,hundred_time:0,gift_bought:[],privilege:{},privilege_bought:{},task_taken:[],vip_gift_bought:[],vip_ach_lev:0,daily_date:'2026-10-23'});
    p.set('bag',{next_id:1001,items:[{id:1000,base_id:1000390,num:20,bind:1}]});
    p.set('worldDice',{day:'2026-10-23',maze_id:3,round:1,index:1,freeUsed:0,buyTimes:0,visited:[],accumulated:{}});
    assert.equal(p.flush(true),true);return p.rid;
  });report.rid=rid;
  const durable=()=>withRepo(repo=>({dice:repo.loadModule(rid,'worldDice',{}),wallet:repo.loadModule(rid,'wallet',{}),bag:repo.loadModule(rid,'bag',{})}));
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  const packets = []; let clockChanged = false;
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  page.on('websocket', ws => ws.on('framereceived', frame => {
    if (typeof frame.payload === 'string') return;
    const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
    if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
  }));
  const waitPacket = async (start, cmd) => {
    const end = Date.now() + 20000;
    while (Date.now() < end) { const got = packets.slice(start).find(p => p.cmd === cmd); if (got) return got.data; await page.waitForTimeout(50); }
    throw Error('Missing response ' + cmd);
  };
  const ask = async (cmd, payload = {}) => { const start = packets.length;
    await page.evaluate(({ cmd, payload }) => NetMgr.gInst().sendMsg(cmd, payload), { cmd, payload }); return waitPacket(start, cmd); };
  const login = async () => {
    await page.goto('http://127.0.0.1:19000/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
  };
  const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return waitPacket(start,cmd);};
  const open=async()=>{
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DiceCtrl.gInst().opDiceUi();});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.diceUi)?.isInitOver);
    await page.waitForTimeout(800);
  };
  const quantity=(state,id)=>{const label=resourceLabelOfItem(id);return label?Number(state.wallet.res[labelToAttr(label)]??0):state.bag.items.filter(i=>i.base_id===id).reduce((s,i)=>s+i.num,0);};
  try{
    await login();clockChanged=true;await ask(10110,{cmd:'设服务器时间 2026-10-23 10:00:00'});await open();
    let info=await ask(20501);assert.equal(info.maze_id,3);assert.equal(info.round,1);assert.equal(info.index,1);assert.equal(info.left_free_times,4);assert.equal(info.max_round,2);
    const base=durable();let expectedIndex=1,throws=0,paid=0;const accumulated={};
    await page.screenshot({path:path.join(output,'dice-before.png')});
    while(info.percent<100){
      assert.ok(throws<25);
      await page.waitForFunction(()=>!DiceCtrl.gInst().isMoving && !ViewMgr.gInst().getViewByName(ViewConst.diceUi).isMoving);
      await page.waitForTimeout(550);
      const before=durable(),got=await native(20502,()=>ViewMgr.gInst().getViewByName(ViewConst.diceUi).cp21.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
      assert.equal(got.res,1);assert.ok(got.point>=1&&got.point<=6);assert.equal(got.index,Math.min(25,expectedIndex+got.point));
      assert.equal(got.percent,Math.floor((got.index-1)*100/24));
      assert.deepEqual(got.reward_list.map(r=>r.index),Array.from({length:got.index-expectedIndex},(_,i)=>expectedIndex+i+1));
      const rewards={};for(const tile of got.reward_list)for(const item of tile.item_list){rewards[item.item_id]=(rewards[item.item_id]??0)+item.num;accumulated[item.item_id]=(accumulated[item.item_id]??0)+item.num;}
      const after=durable(),cost=throws>=4?1:0;paid+=cost;
      for(const id of new Set([...Object.keys(rewards).map(Number),1000390]))assert.equal(quantity(after,id)-quantity(before,id),(rewards[id]??0)-(id===1000390?cost:0));
      assert.equal(Number(after.wallet.res[RES_ATTR.gold]),1000);assert.equal(got.left_free_times,Math.max(0,3-throws));assert.equal(got.buy_times,paid);
      assert.deepEqual(Object.fromEntries(got.acc_list.map(a=>[a.base_id,a.num])),accumulated);
      assert.deepEqual(after.dice.accumulated,accumulated);assert.equal(after.dice.index,got.index);
      report.checks.push({throw:throws+1,point:got.point,index:got.index,percent:got.percent,free:got.left_free_times,paid:got.buy_times,rewards});
      expectedIndex=got.index;throws++;info=got;
      await page.waitForFunction(()=>!DiceCtrl.gInst().isMoving,null,{timeout:30000});
    }
    assert.ok(paid>0,'fixture must exercise paid throws as well as free');
    const completed=durable();assert.equal(completed.dice.visited.length,24);assert.equal(completed.dice.index,25);
    assert.equal(completed.dice.completedRounds,1);
    const daily=(await ask(30501)).task_list.find(t=>t.task_id===16);
    assert.equal(daily.progress,1);assert.equal(daily.status,1);
    const milestone=(await ask(12501)).achieve_list.find(a=>a.id===5101);
    assert.equal(milestone.progress,1);assert.equal(milestone.status,1);
    assert.equal((await ask(20502)).res,0);assert.equal(json(durable()),json(completed));
    await page.waitForTimeout(1200);await page.screenshot({path:path.join(output,'dice-completed.png')});
    await login();const restored=await ask(20501);assert.equal(restored.percent,100);assert.equal(restored.buy_times,paid);assert.equal(json(durable()),json(completed));
    report.checks.push('Native complete round, every traversed tile grant exactly once, exact configured dice costs, no gold spend, durable accumulator and relog');
    const beforeClaim=durable();
    assert.equal((await native(30503,()=>AcvCtrl.gInst().send30503(16))).res,1);
    assert.equal(quantity(durable(),74)-quantity(beforeClaim,74),50);
    assert.equal((await ask(30501)).active,5);
    assert.equal((await native(12503,()=>AcvCtrl.gInst().send12503(5101))).res,1);
    assert.equal(quantity(durable(),1000390)-quantity(beforeClaim,1000390),1);
    assert.equal(quantity(durable(),7000201)-quantity(beforeClaim,7000201),1);
    const claimed=durable();
    assert.equal((await ask(30503,{task_id:16})).res,0);assert.equal((await ask(12503,{id:5101})).res,0);assert.equal(json(durable()),json(claimed));
    await login();assert.equal((await ask(30501)).task_list.find(t=>t.task_id===16).status,2);
    assert.equal((await ask(12501)).achieve_list.find(a=>a.id===5101).status,2);assert.equal(json(durable()),json(claimed));
    report.checks.push('Real round completion unlocks daily task16 and cumulative achievement5101; exact 50 horse souls, 5 active, one die and one blue horse claimed once and durable after cold login');
    await open();
    assert.equal(await page.evaluate(()=>DiceCtrl.gInst().infoDt.isRecharge),true);
    const reset=await native(20503,()=>DiceCtrl.gInst().onResetBtn());assert.equal(reset.res,1);
    await page.waitForFunction(()=>DiceCtrl.gInst().infoDt?.round===2);
    const second=await ask(20501);assert.equal(second.round,2);assert.equal(second.index,1);assert.equal(second.left_free_times,0);assert.equal(second.buy_times,0);
    assert.equal((await ask(20503)).res,0);assert.equal(Number(durable().wallet.res[RES_ATTR.gold]),1000);
    report.checks.push('Native reset starts round two only after completion with daily six yuan; daily free quota remains exhausted, round cost tier restarts');
    await ask(10110,{cmd:'设服务器时间 2026-10-24 00:00:00'});const day=await ask(20501);
    assert.equal(day.round,1);assert.equal(day.index,1);assert.equal(day.left_free_times,4);assert.equal(day.buy_times,0);
    assert.equal(durable().dice.completedRounds,1);
    const newTask=(await ask(30501)).task_list.find(t=>t.task_id===16);assert.equal(newTask.progress,0);assert.equal(newTask.status,0);
    const afterReset=(await ask(12501)).achieve_list;assert.equal(afterReset.find(a=>a.id===5101).status,2);assert.equal(afterReset.find(a=>a.id===5102).progress,1);
    report.checks.push('Shanghai next-day query resets map, rounds and four free throws');
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(error){report.failure=error.stack||String(error);process.exitCode=1;
    report.ui=await page.evaluate(()=>{const c=globalThis.DiceCtrl?.gInst(),v=globalThis.ViewMgr?.gInst().getViewByName(ViewConst.diceUi);return {info:c?.infoDt,moving:c?.isMoving,uiMoving:v?.isMoving,initialized:v?.isInitOver,role:!!v?.role};}).catch(()=>null);
    await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  }finally{
    if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(error){report.clockFailure=String(error);report.passed=false;process.exitCode=1;}
    await fs.writeFile(path.join(output,'report.json'),json(report));await fs.writeFile(path.join(output,'packets.json'),json(packets));await browser.close();console.log(json({output,...report}));
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
