// Requires the isolated integration service with the original collaborator RuneModule.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const quickWildcard=process.argv.includes('--quick-wildcard'),quickSoul=8230102;
  const runtime=settings();assert.ok(runtime.dbFile.replaceAll('\\','/').includes('/runtime-verification/'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{addItem,countItem}=await import('../src/game/services/item.ts');
  const {getByLabel}=await import('../src/game/services/wallet.ts');
  const {decode,ByteReader}=await import('../src/net/codec.ts');
  const stamp=Date.now(),output=path.join(runtime.outputRoot,'rune-equipped-browser-'+stamp),account='rune_equipped_native_'+stamp;
  await fs.mkdir(output,{recursive:true});
  const db=new Db(runtime.dbFile),repo=new Repo(db),a=repo.findOrCreateAccount({account,zoneId:1});
  const player=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'佩符'+String(stamp).slice(-5),lev:220,career:0,sex:1,realm:0,gold:0}));
  const hero=createHero(105010,1,100,10);hero.stage=5;
  player.set('hero',{heroes:[hero],next_id:2,max_num:100,buy_count:0});player.set('formation',{pos:{'1':1}});
  player.set('rune',{runes:[9003001],books:[]});addItem(player,8110301,1,1);addItem(player,8120301,1,1);
  let dissolveSoul,dissolveChip;
  if(quickWildcard){addItem(player,quickSoul,1,1);dissolveSoul=addItem(player,8110101,1,1).id;dissolveChip=addItem(player,9103001,1,1).id;}
  assert.equal(player.flush(true),true);db.close();
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
  const report={account,rid:player.rid,origin:runtime.origin,isolatedFixture:true,quickWildcard,checks:[],packets:[],errors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const waitPacket=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing packet '+cmd);};
  const stats=h=>({fc:h.fc,attrs:Object.fromEntries(h.attr_list.map(a=>[a.key,a.value])),rune:h.rune_id,souls:h.soul_list});
  const readStats=async()=>{
    const start=report.packets.length;await page.evaluate(()=>HeroCtrl.gInst().send20000());
    const h=(await waitPacket(start,20000)).list.find(h=>h.id===1);
    await page.waitForFunction(({fc,rune})=>{const c=HeroCtrl.gInst();return c.heroScmdDt[1]?.fc===fc&&c.getHeroDataByHeroId(1)?.runeId===rune;},{fc:h.fc,rune:h.rune_id});
    return stats(h);
  };
  const openRune=async()=>{
    await page.evaluate(()=>{const h=HeroCtrl.gInst();h.opHMainFun(h.getHeroDataByHeroId(1));});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.pageG);
    await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).selectTab('runeui'));
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.pageG?.runeui?.hdt?.id===1);
  };
  const login=async()=>{
    page=await browser.newPage({viewport:{width:900,height:1000}});
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));
    page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));
    page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{report.ws=ws.url();ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);
      if([12011,17062,17063,20000,20901,20903,20905,20908,20909].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});
    });});
    await page.goto(runtime.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});HeroCtrl.gInst().opHSysUi(0);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi)?.visible);
    let start=report.packets.length;await page.evaluate(()=>HeroCtrl.gInst().sd20901());await waitPacket(start,20901);
    await page.waitForFunction(()=>HeroCtrl.gInst().gRuneJhStatus(9003001));
    const result=await readStats();await openRune();return result;
  };
  const command=async(method,args,cmd,res=1)=>{
    const start=report.packets.length;await page.evaluate(({method,args})=>HeroCtrl.gInst()[method](...args),{method,args});
    const reply=await waitPacket(start,cmd);assert.equal(reply.res,res,JSON.stringify(reply));return readStats();
  };
  const saved=()=>{const d=new Db(runtime.dbFile),r=new Repo(d),p=new Player(r,r.getRole(player.rid));
    const h=p.get('hero',()=>({heroes:[]})).heroes.find(h=>h.id===1),books=p.get('rune',()=>({})).books;
    const result={hero:h,books,souls:[8110301,8120301,...(quickWildcard?[quickSoul]:[])].map(id=>countItem(p,id)),
      stone:getByLabel(p,'crushed_stone'),stoneInBag:countItem(p,89),dissolveMaterials:[countItem(p,8110101),countItem(p,9103001)]};d.close();return result;
  };
  try{
    report.before=await login();assert.equal(new URL(report.ws).port,process.env.WS_PORT||'19011');
    await page.waitForTimeout(500);
    await page.screenshot({path:path.join(output,'01-empty.png')});
    report.rune=await command('sd20903',[9003001,1],20903);
    const base=report.before.attrs;
    for(const k of[29,30])assert.equal(report.rune.attrs[k],Math.ceil(base[k]*1.06));assert.equal(report.rune.attrs[54],600);
    report.magic=await command('sd20905',[1,8110301,2],20905);assert.equal(report.magic.attrs[30],Math.ceil(base[30]*1.09));
    assert.equal(report.magic.attrs[29],report.rune.attrs[29]);
    report.equipped=await command('sd20905',[1,8120301,3],20905);let full=report.equipped;
    for(const k of[29,30])assert.equal(full.attrs[k],Math.ceil(base[k]*1.09));
    assert.equal(full.fc-report.before.fc,150000+3*(full.attrs[29]-base[29]+full.attrs[30]-base[30]));
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.pageG?.runeui?.itLs?.filter(s=>s.itdt?.baseid).length===2);
    await page.waitForTimeout(500);await page.screenshot({path:path.join(output,'02-rune-and-souls.png')});
    report.checks.push('Native controller equip/embed responses update both defense stats and fixed/attribute FC');
    assert.deepEqual(await command('sd20905',[1,8120301,3],20905,0),full);report.checks.push('Embedding without another bag soul is rejected without duplicating stats');
    if(quickWildcard){
      const start=report.packets.length;
      await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG.runeui.cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
      assert.equal((await waitPacket(start,20909)).res,1);report.quick=await readStats();
      assert.equal(report.quick.fc-full.fc,40000);assert.equal(report.quick.attrs[146],400);assert.equal(report.quick.attrs[147],400);
      const {'146':wu,'147':wuResistance,...unchanged}=report.quick.attrs;assert.deepEqual(unchanged,full.attrs);full=report.quick;
      await page.waitForFunction(id=>ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.pageG?.runeui?.itLs?.some(s=>s.itdt?.pos===1&&s.itdt.baseid===id),quickSoul);
      await page.waitForTimeout(300);await page.screenshot({path:path.join(output,'02b-quick-wildcard.png')});
      assert.deepEqual(await command('sd20909',[1],20909,0),full);
      report.checks.push('Actual native quick-wear button fills the unrestricted slot with a Wu soul, and replay cannot duplicate it');
      assert.deepEqual(await command('sd17063',[dissolveSoul,1],17063),full);
      assert.deepEqual(await command('sd17062',[dissolveChip,1],17062),full);
      const durable=saved();assert.equal(durable.stone,130);assert.equal(durable.stoneInBag,0);assert.deepEqual(durable.dissolveMaterials,[0,0]);
      await page.waitForFunction(()=>PropsCtrl.gInst().getNumVlaueByMoneyBaseId(89)===130);
      assert.equal(await page.evaluate(()=>PropsCtrl.gInst().findGoodsNum(89)),0);
      assert.equal(report.packets.findLast(p=>p.cmd===12011)?.data.crushed_stone,130);
      await page.evaluate(()=>ShopCtrl.gInst().openMarketUi(ShopConst.marketTab.hy));
      await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.marketUi);return v?.visible&&v.cur_type===ShopConst.refreshShopType.hunyu&&v.assetNumLab?.text==='130'&&v.listCollection?.source?.length>0;});
      await page.waitForTimeout(300);await page.screenshot({path:path.join(output,'02c-stones-wallet.png')});
      report.checks.push('Real native dissolve requests durably return 30+100 stones to the wallet and native resource counter, with no fake bag item 89');
    }
    const soulCount=quickWildcard?3:2,empty=Array(soulCount).fill(0),returned=Array(soulCount).fill(1);
    for(let n=0;n<100;n++){report.saved=saved();if(report.saved.hero.soul_list?.length===soulCount)break;await page.waitForTimeout(100);}
    assert.equal(report.saved.hero.rune_id,9003001);assert.equal(report.saved.hero.soul_list.length,soulCount);assert.deepEqual(report.saved.souls,empty);assert.deepEqual(report.saved.books,[]);
    await page.close();report.cold=await login();assert.deepEqual(report.cold,full);report.checks.push('Equipped rune/souls and exact boosted attributes survive SQLite and cold page login');
    if(quickWildcard){assert.equal(saved().stone,130);await page.waitForFunction(()=>PropsCtrl.gInst().getNumVlaueByMoneyBaseId(89)===130);}
    await page.evaluate(()=>HeroCtrl.gInst().openHeroAttrbuteShowUi(HeroCtrl.gInst().heroScmdDt[1]));
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroAttrbuteShowUi)?.visible);
    await page.waitForTimeout(300);await page.screenshot({path:path.join(output,'03-boosted-attributes.png')});
    await page.evaluate(()=>HeroCtrl.gInst().closeHeroAttrbuteShowUi());
    let start=report.packets.length;
    await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG.runeui.cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
    assert.equal((await waitPacket(start,20908)).res,1);report.removed=await readStats();assert.deepEqual(report.removed,report.before);
    await page.waitForTimeout(300);await page.screenshot({path:path.join(output,'04-removed.png')});
    for(let n=0;n<100;n++){report.savedRemoved=saved();if(report.savedRemoved.hero.rune_id===0&&report.savedRemoved.souls.every(v=>v===1))break;await page.waitForTimeout(100);}
    assert.deepEqual(report.savedRemoved.souls,returned);assert.deepEqual(report.savedRemoved.hero.soul_list,[]);
    assert.deepEqual(await command('sd20908',[1],20908),report.before);
    await page.waitForTimeout(700);assert.deepEqual(saved().souls,returned);
    report.checks.push('Actual native take-off button restores baseline stats and returns each soul once');
    await page.close();assert.deepEqual(await login(),report.before);report.checks.push('Removed equipment and baseline attributes survive another cold page login');
    if(quickWildcard){assert.equal(saved().stone,130);await page.waitForFunction(()=>PropsCtrl.gInst().getNumVlaueByMoneyBaseId(89)===130);}
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.passed=false;report.error=e.stack||e.message;if(page){report.debug=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.heroMainUi);return {hero:HeroCtrl.gInst().heroScmdDt[1],tab:v?.cSIdex,rune:v?.pageG?.runeui?.hdt,slots:v?.pageG?.runeui?.itLs?.map(s=>s.itdt)};}).catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}}
  finally{
    try{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?v.toString():v,2));}
    finally{await browser.close();}
  }
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));if(!report.passed)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1;});
