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
  const dbFile = path.join(root, 'game.db'), output = path.join(root, 'jade-mine-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const report = { account: 'jade_mine_' + stamp, dbFile, isolatedFixture: true, checks: [], tiers: [], errors: [], failedRequests: [] };
  const data = new GameData(path.resolve(__dirname, '../data/config'));
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const json = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  const withRepo = action => { const db = new Db(dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  const rid = withRepo(repo => {
    const a=repo.findOrCreateAccount({account:report.account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'矿场'+String(stamp).slice(-6),lev:140,career:0,sex:1,realm:0,gold:0}));
    p.set('hero',{heroes:[createHero(101010,1,100,1)],next_id:2,max_num:100,buy_count:0});
    p.set('formation',{pos:{'3':1}});p.set('wallet',{res:{[RES_ATTR.gold]:1000,[RES_ATTR.coin]:200000,[RES_ATTR.every_day_charge]:0}});
    p.set('recharge',{total_yuan:0,reward_his:[],is_reward_dfc:0,six_time:0,hundred_time:0,gift_bought:[],privilege:{},privilege_bought:{},task_taken:[],vip_gift_bought:[],vip_ach_lev:0,daily_date:'2026-10-23'});
    p.set('bag',{next_id:1001,items:[{id:1000,base_id:4000001,num:10,bind:1},{id:999,base_id:4000002,num:10,bind:1}]});
    assert.equal(p.flush(true),true);return p.rid;
  });report.rid=rid;
  const durable=()=>withRepo(repo=>({mine:repo.loadModule(rid,'jadeMine',{}),wallet:repo.loadModule(rid,'wallet',{}),bag:repo.loadModule(rid,'bag',{})}));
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
  const quantity=(state,id)=>{const label=resourceLabelOfItem(id);return label?Number(state.wallet.res[labelToAttr(label)]??0):state.bag.items.filter(i=>i.base_id===id).reduce((s,i)=>s+i.num,0);};
  const open=async()=>{
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});YsEctCtrl.gInst().opYsEct();});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctUi)?.baseDt?.oreLs?.length===8);
  };
  const choose=async(index)=>{
    await page.evaluate(index=>{
      const v=ViewMgr.gInst().getViewByName(ViewConst.ysEctUi),t=v.cp30.getChildByName('gp'+index).getChildByName('gpTch');
      t.dispatchEventWith(egret.TouchEvent.TOUCH_BEGIN,true);t.dispatchEventWith(egret.TouchEvent.TOUCH_END,true);
    },index);
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctKcUi)?.configs?.length===4);
    await page.waitForTimeout(250);
    return native(20102,()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctKcUi).cp1.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  };
  const closeRewards=async()=>{
    await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.ysEctUi]:true}));
    await page.waitForTimeout(300);
  };
  const client=()=>page.evaluate(()=>({slots:YsEctCtrl.gInst().ectBsDt.oreLs.map(s=>({id:s.field,item_id:s.id,shovel_id:s.toolId,end_time:s.eTime})),count:YsEctCtrl.gInst().getZlInfo()?.num}));
  const sync=async()=>{
    await page.waitForFunction(expected=>JSON.stringify(YsEctCtrl.gInst().ectBsDt?.oreLs?.map(s=>({id:s.field,item_id:s.id,shovel_id:s.toolId,end_time:s.eTime})))===JSON.stringify(expected),durable().mine.slots);
    assert.deepEqual((await client()).slots,durable().mine.slots);
  };
  try{
    await login();clockChanged=true;await ask(10110,{cmd:'设服务器时间 2026-10-23 10:00:00'});await open();
    await page.waitForFunction(()=>YsEctCtrl.gInst().ectBsDt?.isFst);
    assert.equal(quantity(durable(),4000001),14);await closeRewards();
    report.checks.push('Native first opening grants configured four white shovels once');
    await page.screenshot({path:path.join(output,'mine-before.png')});
    for(let index=0;index<4;index++){
      const clockBefore=Number((await ask(10110,{cmd:'当前服务器时间'})).msg.match(/\((\d+)\)/)[1]);
      const before=durable(),result=await choose(index);assert.equal(result.res,1);assert.equal(result.shovel_id,4000002);assert.equal(result.id,index+1);
      await page.waitForFunction(id=>YsEctCtrl.gInst().ectBsDt.oreLs.find(s=>s.field===id)?.toolId===4000002,index+1);
      const clockAfter=Number((await ask(10110,{cmd:'当前服务器时间'})).msg.match(/\((\d+)\)/)[1]);
      const after=durable(),job=after.mine.slots[index];assert.equal(job.shovel_id,4000002);assert.ok(job.item_id>0);assert.ok(job.end_time>=clockBefore+32400&&job.end_time<=clockAfter+32400);
      assert.equal(quantity(after,4000002)-quantity(before,4000002),-1);assert.equal(quantity(after,4000001),14);assert.equal(quantity(after,2),1000);
      assert.deepEqual(after.mine.slots.filter(s=>s.id!==index+1),before.mine.slots.filter(s=>s.id!==index+1));
    }
    await sync();assert.equal(durable().mine.order.count,0);assert.ok(durable().mine.slots.filter(s=>s.id>4).every(s=>s.shovel_id===0));
    await page.screenshot({path:path.join(output,'four-mines-running.png')});
    const running=durable();await login();await ask(20101);await sync();assert.equal(json(durable()),json(running));await open();
    report.checks.push('Four real slot touch events and shovel-dialog buttons choose highest owned green tool; exact 32400-second jobs, no gold, eight slots and relog');
    const beforeEarly=durable();assert.equal((await ask(20106)).res,0);assert.equal(json(durable()),json(beforeEarly));
    // First-ever speed is a real native alert action; it completes but does not collect.
    await page.evaluate(()=>YsEctCtrl.gInst().opKcUi(0));
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi)?.itemData?.backFun);
    const sped=await native(20103,()=>ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi).okBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));assert.equal(sped.res,1);
    assert.equal(quantity(durable(),2),1000);assert.equal(durable().mine.slots[0].shovel_id,4000002);assert.equal(durable().mine.order.count,0);
    await closeRewards();await sync();
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctUi)?.isKCltn);
    const beforeCollect=durable(),firstItem=beforeCollect.mine.slots[0].item_id;
    const collected=await native(20106,()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctUi).cp9.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));assert.equal(collected.res,1);
    await sync();assert.equal(quantity(durable(),firstItem)-quantity(beforeCollect,firstItem),1);assert.equal(durable().mine.order.count,3);
    assert.ok(durable().mine.slots.slice(1,4).every(s=>s.shovel_id===4000002));
    report.checks.push('Native free speed completes only; real one-click collection grants one selected jade and three points, preserves three unfinished jobs');
    await closeRewards();await page.evaluate(()=>YsEctCtrl.gInst().opZlUi());
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctZlUi)?._listDatas?.length>0);
    await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.ysEctZlUi);egret.stopTick(v.onTick,v);v.cp3.viewport.scrollV=0;v.cp4.validateNow();});
    await page.waitForTimeout(300);
    const tier=data.records('jade_mine_order_data','yszlreward').find(r=>r.term_id===3&&r.num===1),reward=Object.values(tier.award)[0];
    const beforeTier=durable();const claimed=await native(20112,()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctZlUi).cp4.getVirtualElementAt(0).cp4.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
    assert.equal(claimed.res,1);assert.equal(quantity(durable(),reward.base_id)-quantity(beforeTier,reward.base_id),reward.num);
    await page.waitForFunction(()=>YsEctCtrl.gInst().getZlInfo().countAward.some(s=>s.count===1&&s.is_reward===1));
    assert.deepEqual(durable().mine.order.normal,[1]);assert.deepEqual(durable().mine.order.advanced,[]);
    assert.equal((await ask(20112,{count:1})).res,0);assert.equal((await ask(20112,{count:10})).res,0);
    await page.screenshot({path:path.join(output,'mining-order-reward.png')});
    report.checks.push('Real mining-order tier button grants exact ordinary reward once; repeated or unmet tier refused');
    await closeRewards();await open();
    const remaining=durable().mine.slots.filter(s=>s.shovel_id>0),lastEnd=Math.max(...remaining.map(s=>s.end_time));
    assert.ok(lastEnd>=1792720800+32400&&lastEnd<1792720800+32400+120);
    await ask(10110,{cmd:'设服务器时间 2026-10-23 19:02:00'});await ask(20101);
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctUi)?.isKCltn);
    const beforeDue=durable(),dueRewards={};for(const s of remaining)dueRewards[s.item_id]=(dueRewards[s.item_id]??0)+1;
    assert.equal((await native(20106,()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctUi).cp9.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
    await sync();for(const[id,num]of Object.entries(dueRewards))assert.equal(quantity(durable(),Number(id))-quantity(beforeDue,Number(id)),num);
    assert.ok(durable().mine.slots.every(s=>s.shovel_id===0));assert.equal(durable().mine.order.count,12);assert.equal(quantity(durable(),2),1000);
    assert.equal((await ask(20106)).res,0);const final=durable();await login();await ask(20101);await sync();assert.equal(json(durable()),json(final));
    await open();await page.screenshot({path:path.join(output,'mine-after-relog.png')});
    report.checks.push('World-clock nine-hour expiry, real collect-all exact three jade, total twelve points; empty repeated collect refuses, full durable relog');
    await closeRewards();await page.evaluate(()=>YsEctCtrl.gInst().opComb());
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysCbUi)?.infoDt?.cBaseId===4000001);
    await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.ysCbUi).bar.setCurNum(2));
    const beforeCombine=durable();assert.equal((await native(17057,()=>ViewMgr.gInst().getViewByName(ViewConst.ysCbUi).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
    assert.equal(quantity(durable(),4000001)-quantity(beforeCombine,4000001),-6);assert.equal(quantity(durable(),4000002)-quantity(beforeCombine,4000002),2);
    assert.equal(quantity(durable(),4)-quantity(beforeCombine,4),-100000);assert.equal(quantity(durable(),2),1000);
    report.checks.push('Real shovel-combination dialog button: six white tools plus 100000 coin become two green tools, no gold');
    await closeRewards();await page.evaluate(()=>YsEctCtrl.gInst().opZlUi());
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctZlUi)?.info?.num===12);
    await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctZlUi).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctAdvUi)?.itemCltn?.length>0);
    const beforeUpgrade=durable(),upgrade=await native(12302,()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctAdvUi).cp9.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
    assert.equal(upgrade.res,1);assert.equal(upgrade.reward_id,1303);assert.equal(quantity(durable(),2)-quantity(beforeUpgrade,2),1280);assert.equal(durable().mine.order.is_adv,1);
    await page.waitForFunction(()=>YsEctCtrl.gInst().getZlInfo()?.isAdv===1);
    await closeRewards();await page.evaluate(()=>YsEctCtrl.gInst().opZlUi());
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctZlUi)?.info?.isAdv===1);
    await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.ysEctZlUi);egret.stopTick(v.onTick,v);v.cp3.viewport.scrollV=0;v.cp4.validateNow();});
    await page.waitForTimeout(300);
    const beforeAdvanced=durable();assert.equal((await native(20112,()=>ViewMgr.gInst().getViewByName(ViewConst.ysEctZlUi).cp4.getVirtualElementAt(0).cp4.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
    const advancedRewards={};for(const item of Object.values(tier.award2))advancedRewards[item.base_id]=(advancedRewards[item.base_id]??0)+item.num;
    for(const[id,num]of Object.entries(advancedRewards))assert.equal(quantity(durable(),Number(id))-quantity(beforeAdvanced,Number(id)),num);
    assert.deepEqual(durable().mine.order.normal,[1]);assert.deepEqual(durable().mine.order.advanced,[1]);
    const upgraded=durable();assert.equal((await ask(12302,{type:20,reward_id:1303})).res,0);assert.equal(json(durable()),json(upgraded));
    await login();await ask(20101);await sync();assert.equal(json(durable()),json(upgraded));
    report.checks.push('Real 128-yuan order upgrade button grants 1280 gold once and advanced eligibility, retroactive advanced tier only; repeat purchase refused and relog exact');
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(error){report.failure=error.stack||String(error);process.exitCode=1;
    report.ui=await client().catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  }finally{
    if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(error){report.clockFailure=String(error);report.passed=false;process.exitCode=1;}
    await fs.writeFile(path.join(output,'report.json'),json(report));await fs.writeFile(path.join(output,'packets.json'),json(packets));await browser.close();console.log(json({output,...report}));
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
