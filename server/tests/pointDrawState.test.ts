import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { ActivityDrawModule } from '../src/game/modules/activity/draw.ts';
import { legacyDrawPeriod } from '../src/game/services/legacyDrawSchedule.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { ActivityCommonModule } from '../src/game/modules/activity/common.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { Session } from '../src/game/session.ts';
import { getByLabel } from '../src/game/services/wallet.ts';
import { assertPointDrawActivitySave } from '../src/game/services/activityDrawStateValidation.ts';
const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const world = new World({ ...WORLD_DEPS(data), repo } as any); world.deps.config.openTime = 0;
  const term = legacyDrawPeriod(world, 'point')!; assert.ok(term);
  const a = repo.findOrCreateAccount({ account: 'limited-state-draft', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '点将保护', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const wish=Number(data.records<any>('point_hero_data','5').find(r=>Number(r.term_id)===term.id&&Number(r.type)===1&&r.is_up).item_id);
  const save = { term_start: term.start, term_id: term.id, wish: 0, had: {}, remain: 60, first_red: 0, free_at: world.now() + 86400, claimed: [], gold_date: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), gold_used: 0, metadata: { keep: 'original' } };
  p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 });
  p.set('formation', { pos: { '1': 1 } }); p.set('activity', { pjsets: structuredClone(save), untouched: { keep: 7 } });
  p.set('bag', { items: [{ id: 1000, base_id: 1000400, num: 30, bind: 0 }], next_id: 1001 });
  p.set('wallet', { res: { '-3': 10000 } }); assert.ok(p.flush(true));
  const packets: any[] = [], handlers = new Map<number, any>(), session: any = { player: p, world, send: (cmd: number, data: any) => packets.push({ cmd, data: structuredClone(data) }) };
  world.onlineByRid.set(p.rid, session);
  for (const module of [new ActivityDrawModule(), new ActivityCommonModule()]) module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  return { db, repo, save, wish, packets, world, term, get p() { return p; }, cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; world.onlineByRid.set(p.rid, session); },
    corrupt(raw: string) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'activity'); },
    sql: () => db.all('SELECT * FROM role_module ORDER BY module'),
    call(cmd: number, args?: any) { packets.length = 0; const random=Math.random;Math.random=()=>0.9;try { handlers.get(cmd)({ cmd, world, session, data: args ?? (cmd === 30609 ? { times: 10 } : cmd===30608?{base_id:wish}:{}) }); return packets.findLast(r => r.cmd === cmd)?.data; } finally {Math.random=random;} } };
}
const bad = [null, [], 7, {field:'remain',value:'60'}, {field:'remain',value:-1}, {field:'had',value:[]}, {field:'had',value:{'105130':'0'}}, {field:'wish',value:'0'}, {field:'gold_used',value:-1}, {field:'gold_date',value:'2026-02-31'}, {field:'first_red',value:'1'}];
for (const value of bad) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [30607, 30608, 30609, 30610]) {
  test(`damaged point draw ${JSON.stringify(value)} ${source} ${cmd} refuses without fees awards or evidence loss`, t => {
    const f = fixture(t), damaged = value && !Array.isArray(value) && typeof value === 'object' ? { ...f.save, [value.field]: value.value } : value;
    if (source === 'pending') f.p.set('activity', {pjsets:damaged,untouched:{keep:7}}); else { f.corrupt(JSON.stringify({pjsets:damaged,untouched:{keep:7}})); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('activity')), dirty = f.p.dirtyCount;
    let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
    if (cmd === 30607) assert.ok(!reply || (reply.remain_draw_num === 0 && reply.wish_show_list.length === 0)); else if (cmd === 30610) assert.equal(reply?.first_red_status, 0); else assert.equal(reply?.res, 0);
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('activity'), pending); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(p => [12011, 17001, 17021, 20000, 20002, 12391].includes(p.cmd)));
  });
}
for (const warm of [true, false]) for (const cmd of [30607, 30608, 30609, 30610]) test(`malformed point draw JSON remains durable: ${warm}/${cmd}`, t => {
  const f = fixture(t); f.corrupt('{"pjsets":'); if (!warm) f.cold(); const before = f.sql(); let reply: any;
  assert.doesNotThrow(() => { reply = f.call(cmd); }); if (cmd === 30607) assert.ok(!reply || reply.remain_draw_num === 0); else if (cmd === 30610) assert.equal(reply?.first_red_status, 0); else assert.equal(reply?.res, 0);
  assert.deepEqual(f.sql(), before);
});

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) for (const kind of ['json', 'remain']) test(`registered shared activity validator protects actual ${kind} and legitimate pending: ${mode}`, t => {
  const f=fixture(t); assert.equal(f.call(30607).remain_draw_num,999);
  const original=f.repo.loadModule<any>(f.p.rid,'activity',undefined),pending={...original,pjsets:{...f.save,remain:31}};
  f.corrupt(kind==='json'?'{"point":':JSON.stringify({...original,pjsets:{...f.save,remain:'30'}}));
  f.p.set('activity',pending);f.p.set('unrelated',{pending:7});const before=f.sql();
  if(mode==='flush')assert.equal(f.p.flush(true),false);
  if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
  if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
  if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{},includePending:true}]));
  if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',pending));
  assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);
  f.corrupt(JSON.stringify(original));assert.ok(f.p.flush(true));assert.deepEqual(f.repo.loadModule(f.p.rid,'activity',undefined),pending);
});
for(const mode of ['flush','saveAll','mutation','batch','repo'])test('nonfinite pending point cannot overwrite shared activity: '+mode,t=>{
  const f=fixture(t);f.call(30607);f.p.set('activity',{pjsets:{...f.save,remain:NaN},untouched:{keep:7}});const before=f.sql();
  if(mode==='flush')assert.equal(f.p.flush(true),false);
  if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
  if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
  if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{},includePending:true}]));
  if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',f.p.peek('activity')));
  assert.deepEqual(f.sql(),before);assert.ok(Number.isNaN(f.p.peek<any>('activity').pjsets.remain));
});
for(const key of ['remain','term_start','term_id','free_at','gold_used'])test('legacy omitted point numeric field stays valid and malformed present evidence refuses: '+key,t=>{
  const f=fixture(t);
  assert.doesNotThrow(()=>assertPointDrawActivitySave({pjsets:{...f.save,[key]:undefined}}));
  for(const value of [null,'0',-1,0.5,NaN,Infinity,true,[],{},Number.MAX_SAFE_INTEGER+1,key==='remain'?2147483648:2147483648])assert.throws(()=>assertPointDrawActivitySave({pjsets:{...f.save,[key]:value}}));
});
for(const source of ['warm-sql','cold-sql','pending'])for(const cmd of [10006,10007])test(`point bad child refuses login before binding/takeover and repair retries: ${source}/${cmd}`,async t=>{
  const f=fixture(t),world=new World({...WORLD_DEPS(data),repo:f.repo}as any),session=new Session({id:'point-candidate',close(){}}as any,{sendFrame(){}}as any,world);
  session.account=f.repo.getAccountById(f.p.row.account_id)!;session.state=1;world.addSession(session);
  const previous=new Session({id:'point-owner',close(){}}as any,{sendFrame(){}}as any,world);
  if(source!=='cold-sql'){previous.player=f.p;previous.account=session.account;world.addSession(previous);world.addOnline(previous);}
  const original=f.repo.loadModule<any>(f.p.rid,'activity',undefined),damaged={...original,pjsets:{...f.save,remain:'30'}};
  if(source==='pending')f.p.set('activity',damaged);else f.corrupt(JSON.stringify(damaged));
  const before=f.sql(),packets:any[]=[],handlers=new Map<number,any>();new LoginModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  const ctx={session,world,cmd,data:{rid:f.p.rid},reply:(_cmd:number,payload:any)=>packets.push(payload)};
  await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/点将台存档异常/);assert.equal(session.player,null);assert.deepEqual(f.sql(),before);assert.equal(world.getOnline(f.p.rid),source==='cold-sql'?undefined:previous);
  if(source==='pending')f.p.set('activity',original);else f.corrupt(JSON.stringify(original));
  await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
for(const cmd of [30609,30608])test('point partial shared write rolls back fees,awards,history and pending then retries once: '+cmd,t=>{
  const f=fixture(t);f.p.set('unrelated',{pending:7});const before=f.sql(),pending=structuredClone(f.p.peek('activity')),dirty=f.p.dirtyCount,save=f.repo.saveModule.bind(f.repo);let reached=false;
  f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='activity'){reached=true;throw Error('point partial');}};
  assert.equal(f.call(cmd).res,0);assert.ok(reached);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);f.repo.saveModule=save;assert.equal(f.call(cmd).res,1);
  const actual=f.repo.loadModule<any>(f.p.rid,'activity',undefined);assert.deepEqual(actual.untouched,{keep:7});assert.equal(actual.pjsets.remain,cmd===30609?50:60);
  if(cmd===30608)assert.equal(actual.pjsets.wish,f.wish);
});

for(const old of [{},{remain:0},{remain:2147483647,had:{'0':0,'999999':2147483647},free_at:0},{had:{},first_red:0}])test('sparse legacy point save is read-only until actual ticket draw: '+JSON.stringify(old),t=>{
  const f=fixture(t),root={pjsets:old,charger:{total:7},jade:{total:7},untouched:{keep:7}};f.corrupt(JSON.stringify(root));f.cold();const before=f.sql(),info=f.call(30607);assert.equal(info.remain_stage,old.remain??60);assert.equal(info.left_free_times,-1);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,0);
  const tickets=f.repo.loadModule<any>(f.p.rid,'bag',undefined).items[0].num;assert.equal(f.call(30609,{times:1}).res,1);const actual=f.p.read<any>('activity');assert.equal(f.repo.loadModule<any>(f.p.rid,'bag',undefined).items[0].num,tickets-1);assert.deepEqual(actual.charger,root.charger);assert.deepEqual(actual.jade,root.jade);assert.deepEqual(actual.untouched,root.untouched);assert.equal(actual.pjsets.gold_used,undefined);assert.ok(Number.isInteger(actual.pjsets.remain));if(old.had?.['999999'])assert.equal(actual.pjsets.had['999999'],old.had['999999']);
});
for(const had of [null,[],true,{'x':1},{'-1':1},{'01':1},{'2147483648':1},{'1':-1},{'1':0.5},{'1':NaN},{'1':'1'},{'1':2147483648}])test('malformed point wish counts refuse without repair or fees: '+JSON.stringify(had),t=>{
  const f=fixture(t);f.p.set('activity',{pjsets:{...f.save,had}});const before=f.sql(),pending=structuredClone(f.p.peek('activity'));assert.equal(f.call(30609,{times:1}).res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);
});
for(const first of [30607,30611,19305])for(const child of ['pjsets','charger','jade'])test('all shared draw save guards survive last registration and reject durable bad '+first+'/'+child,t=>{
  const f=fixture(t);f.p.set('activity',{pjsets:f.save,charger:{total:7},jade:{total:7}});assert.ok(f.p.flush(true));f.call(first);const original=f.repo.loadModule<any>(f.p.rid,'activity',undefined),damaged={...original,[child]:{...original[child],[child==='pjsets'?'remain':'total']:'7'}};f.corrupt(JSON.stringify(damaged));f.p.set('activity',original);const before=f.sql();assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);f.corrupt(JSON.stringify(original));assert.ok(f.p.flush(true));
});
test('point future paid19 reaches20 for exact500gold and5000hero-exp then stays exhausted',t=>{
  const f=fixture(t);f.p.set('bag',{items:[],next_id:1});f.p.set('activity',{pjsets:{...f.save,gold_date:'2099-12-31',gold_used:19}});assert.ok(f.p.flush(true));assert.equal(f.call(30609,{times:1}).res,1);assert.equal(getByLabel(f.p,'gold'),9500);assert.equal(f.p.read<any>('activity').pjsets.gold_used,20);assert.equal(f.p.read<any>('activity').pjsets.gold_date,'2099-12-31');assert.equal(f.call(30607).remain_gold_draw_num,0);assert.ok(getByLabel(f.p,'hero_exp')>=5000);const before=f.sql();assert.equal(f.call(30609,{times:1}).res,0);assert.deepEqual(f.sql(),before);
});
test('missing point save has no free use and failed unaffordable draw leaves no defaults',t=>{
 const f=fixture(t);f.db.run('DELETE FROM role_module WHERE rid=? AND module=?',f.p.rid,'activity');f.cold();f.p.set('bag',{items:[],next_id:1});f.p.set('wallet',{res:{'-3':0}});assert.ok(f.p.flush(true));const before=f.sql();assert.equal(f.call(30607).left_free_times,-1);assert.deepEqual(f.sql(),before);assert.equal(f.call(30609,{times:1}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.read('activity'),undefined);
});
