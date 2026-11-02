import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { GameData } from '../src/data/configLoader.ts';
import { getBag, addItem } from '../src/game/services/item.ts';
import { getWallet, addRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { assertEconomicState } from '../src/game/services/welfareValidation.ts';
import { WelfareModule } from '../src/game/modules/welfare.ts';
import { RechargeModule } from '../src/game/modules/recharge.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { bumpVipTask } from '../src/game/services/rechargeState.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

function pending(f: ReturnType<typeof fixture>, key: 'wallet'|'bag') {
  if(key==='wallet')addRes(f.p,RES_ATTR.gold,13);else addItem(f.p,1000080,13);
  return structuredClone(f.p.read(key));
}
for(const key of ['wallet','bag'] as const){
  const broken=['{broken','null','[]',JSON.stringify(key==='wallet'?{res:{'-3':-1}}:{next_id:1000,items:[{id:1,base_id:1000080,num:0}]}),
    JSON.stringify(key==='wallet'?{res:{'-3':'1'}}:{next_id:1000,items:[{id:1,base_id:1000080,num:1},{id:1,base_id:1000050,num:1}]})];
  for(const raw of broken)for(const mode of ['flush','saveAll','mutation','batch','repo'])test(key+' background '+mode+' preserves malformed SQL '+raw,t=>{
    const f=fixture(t,key),next=pending(f,key);f.p.set('unrelated',{pending:7});f.corrupt(raw);
    const before=f.sql(),dirty=f.p.dirtyCount;
    if(mode==='flush')assert.equal(f.p.flush(true),false);
    if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
    if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{f.p.updateRole({gold:91});f.p.set('unrelated',{pending:8});}));
    if(mode==='batch'){
      const peer=f.make('跨角色对象');assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:peer,modules:{untouched:{value:9}}},{player:f.p,modules:{},includePending:true}]));
      assert.equal(f.repo.loadModule(peer.rid,'untouched',undefined),undefined);
    }
    if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,key,next));
    assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read(key),next);
    assert.equal(f.p.row.gold,0);assert.equal(f.repo.getRole(f.p.rid)!.gold,0);
    if(mode!=='saveAll')assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.packets,[]);
    f.restore();assert.equal(f.p.flush(true),true);assert.deepEqual(f.repo.loadModule(f.p.rid,key,undefined),next);
    assert.deepEqual(f.repo.loadModule(f.p.rid,'unrelated',undefined),{pending:7});
  });
  for(const raw of broken.slice(1))test(key+' background refuses malformed pending '+raw,t=>{
    const f=fixture(t,key),bad=JSON.parse(raw);f.p.set(key,bad);f.p.set('unrelated',{pending:7});const before=f.sql();
    assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read(key),bad);assert.ok(f.p.dirtyCount>0);
  });
  test(key+' real world tick retains progress and exact retry after repair',t=>{
    const f=fixture(t,key),next=pending(f,key);f.p.set('unrelated',{pending:9});f.corrupt('{broken');const before=f.sql();f.advance(35);
    assert.doesNotThrow(()=>(f.world as any).tick());assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read(key),next);
    f.restore();f.advance(35);(f.world as any).tick();assert.deepEqual(f.repo.loadModule(f.p.rid,key,undefined),next);
    assert.deepEqual(f.repo.loadModule(f.p.rid,'unrelated',undefined),{pending:9});
  });
  test(key+' owning disconnect retains pending, cold save refuses damage and recovery saves exactly',t=>{
    const f=fixture(t,key),next=pending(f,key);f.p.set('unrelated',{pending:3});
    const cold=new Player(f.repo,f.repo.getRole(f.p.rid)!);cold.read(key);f.corrupt('null');const before=f.sql();
    f.session.cleanup();assert.equal(f.session.player,null);assert.deepEqual(f.sql(),before);assert.equal(f.world.createPlayer(f.repo.getRole(f.p.rid)!),f.p);
    assert.equal(cold.saveAll(),false);assert.deepEqual(f.sql(),before);
    f.restore();assert.equal(f.p.flush(true),true);assert.deepEqual(new Player(f.repo,f.repo.getRole(f.p.rid)!).read(key),next);
  });
  test(key+' partial SQL failure preserves actual wallet/item changes for retry',t=>{
    const f=fixture(t,key),next=pending(f,key);f.p.set('unrelated',{pending:4});const before=f.sql(),save=f.repo.saveModule.bind(f.repo);let n=0;
    f.repo.saveModule=(...args)=>{save(...args);if(++n===2)throw Error('economic-partial-sql');};
    assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read(key),next);
    f.repo.saveModule=save;assert.equal(f.p.flush(true),true);assert.deepEqual(f.repo.loadModule(f.p.rid,key,undefined),next);
  });
  test(key+' actual takeover and role switch refuse corrupt economic evidence until repair',async t=>{
    const f=fixture(t,key),other=f.make('另一角色'),handlers=new Map<number,Function>();new LoginModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
    const candidate=new Session({id:'candidate',close(){}} as never,{sendFrame(_c:unknown,cmd:number,payload:any){f.packets.push({cmd,payload:structuredClone(payload)});}} as never,f.world);
    candidate.account=f.session.account;candidate.state=1;f.world.addSession(candidate);pending(f,key);
    const call=(session:Session,rid:number)=>handlers.get(10006)!({session,world:f.world,cmd:10006,data:{rid},reply:(cmd:number,payload:any)=>session.send(cmd,payload)});
    f.corrupt('null');const before=f.sql();await call(candidate,f.p.rid);assert.equal(candidate.player,null);assert.equal(f.world.getOnline(f.p.rid),f.session);
    await call(f.session,other.rid);assert.equal(f.session.player,f.p);assert.deepEqual(f.sql(),before);
    f.restore();await call(candidate,f.p.rid);assert.equal(candidate.player?.rid,f.p.rid);assert.equal(f.session.player,null);
  });
  test(key+' first refused economic read installs protection without login',t=>{
    const f=fixture(t,key),repo=new Repo(f.db),p=new Player(repo,f.repo.getRole(f.p.rid)!);p.read(key);p.set('unrelated',{pending:8});f.corrupt('{broken');const before=f.sql();
    const world=Object.create(f.world);world.deps={...f.world.deps,repo};const session=Object.create(f.session);session.player=p;
    assert.throws(()=>assertEconomicState({session,world} as any,[key]));assert.equal(p.saveAll(),false);assert.deepEqual(f.sql(),before);
    f.restore();assert.equal(p.flush(true),true);assert.deepEqual(repo.loadModule(p.rid,key,undefined),f.original);
  });
  test(key+' first refused native welfare request installs background protection',t=>{
    const f=fixture(t,key),repo=new Repo(f.db),p=new Player(repo,f.repo.getRole(f.p.rid)!);p.read(key);p.set('unrelated',{pending:12});
    const world=Object.create(f.world);world.deps={...f.world.deps,repo};const session=Object.create(f.session);session.player=p;
    const handlers=new Map<number,Function>();new WelfareModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
    f.corrupt('{broken');const before=f.sql();const cmd=key==='wallet'?30116:30107;
    handlers.get(cmd)!({session,world,cmd,data:{card_id:103002}});
    const response=f.packets.find(p=>p.cmd===cmd)?.payload;
    if(key==='wallet')assert.deepEqual(response.gift_list,[]);else assert.equal(response.res,0);
    assert.equal(p.saveAll(),false);assert.deepEqual(f.sql(),before);
    f.restore();assert.equal(p.flush(true),true);assert.deepEqual(repo.loadModule(p.rid,key,undefined),f.original);
  });
}
test('existing safe-integer wallet and full bag metadata keep their exact legacy domain',t=>{
  const f=fixture(t,'wallet');f.p.set('wallet',{res:{'-3':0xffffffff+1,'-1':Number.MAX_SAFE_INTEGER},metadata:{keep:'legacy'}});
  f.p.set('bag',{next_id:1001,items:[{id:1000,base_id:1000080,num:0xffffffff,bind:1,exattr:[{keep:1}],metadata:{keep:'stack'}}],metadata:{keep:'legacy'}});
  assert.equal(f.p.flush(true),true);const cold=new Player(f.repo,f.repo.getRole(f.p.rid)!);assert.deepEqual(cold.read('wallet'),f.p.read('wallet'));assert.deepEqual(cold.read('bag'),f.p.read('bag'));
});

const data = new GameData('data/config');
const START = Date.parse('2026-11-03T12:00:00+08:00') / 1000;
function fixture(t: TestContext, key: 'wallet' | 'bag') {
  const db = new Db(':memory:'), repo = new Repo(db);
  let now = START;
  t.mock.method(Date, 'now', () => now * 1000);
  const world = new World({ ...WORLD_DEPS(data), repo } as never);
  world.now = () => now;
  t.after(() => { world.stop(); db.close(); });
  const a = repo.findOrCreateAccount({ account: 'recharge-background', zoneId: 1 });
  const make = (name: string) => new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const p = make('充值后台'), module = new RechargeModule(), packets: any[] = [];
  const session = new Session({ id: 'recharge-background', close() {} } as never,
    { sendFrame(_conn: unknown, cmd: number, payload: any) { packets.push({ cmd, payload: structuredClone(payload) }); } } as never, world);
  session.player = p; session.account = a; session.state = 2;
  world.addSession(session); world.addOnline(session); world.modules = [module];
  const context = () => ({ session, world, cmd: 0, data: {}, reply() {} });
  module.onEnter(context());
  p.set('wallet',{res:{'-3':1000},metadata:{keep:'economic-wallet'}});
  p.set('bag',{next_id:1000,items:[],metadata:{keep:'economic-bag'}});
  assertEconomicState(context() as any,['wallet','bag']);
  const save = p.read<any>(key);
  p.markDirty(key); assert.equal(p.flush(true), true); packets.length = 0;
  const sql = () => db.all('SELECT * FROM role_module ORDER BY rid,module');
  const corrupt = (raw: string) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, key);
  const original = structuredClone(save);
  return { db, repo, p, world, session, module, packets, context, original, sql, corrupt, make,
    restore: () => corrupt(JSON.stringify(original)), advance: (seconds: number) => { now += seconds; } };
}

