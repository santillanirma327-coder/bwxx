import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { ActivityDrawModule } from '../src/game/modules/activity/draw.ts';
import { horseDrawSchedule } from '../src/game/services/horseDrawSchedule.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { ActivityCommonModule } from '../src/game/modules/activity/common.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { Session } from '../src/game/session.ts';
import { assertHorseDrawActivitySave } from '../src/game/services/horseDrawStateValidation.ts';
import { getByLabel } from '../src/game/services/wallet.ts';
const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const world = new World({ ...WORLD_DEPS(data), repo } as any); world.deps.config.openTime = 0;
  const term = horseDrawSchedule(world)!; assert.ok(term);
  const a = repo.findOrCreateAccount({ account: 'limited-state-draft', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '马庄保护', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const save = { term_start: term.start, term_id: term.config.term_id, total: 30, free_at: world.now() + 86400, claimed: [], gold_date: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), gold_used: 0, metadata: { keep: 'original' } };
  p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 });
  p.set('formation', { pos: { '1': 1 } }); p.set('activity', { charger: structuredClone(save), untouched: { keep: 7 } });
  p.set('bag', { items: [{ id: 1000, base_id: 1000410, num: 30, bind: 0 }], next_id: 1001 });
  p.set('wallet', { res: { '-3': 10000 } }); assert.ok(p.flush(true));
  const packets: any[] = [], handlers = new Map<number, any>(), session: any = { player: p, world, send: (cmd: number, data: any) => packets.push({ cmd, data: structuredClone(data) }) };
  world.onlineByRid.set(p.rid, session);
  for (const module of [new ActivityDrawModule(), new ActivityCommonModule()]) module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  return { db, repo, save, packets, world, term, get p() { return p; }, cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; world.onlineByRid.set(p.rid, session); },
    corrupt(raw: string) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'activity'); },
    sql: () => db.all('SELECT * FROM role_module ORDER BY module'),
    call(cmd: number, args?: any) { packets.length = 0; handlers.get(cmd)({ cmd, world, session, data: args ?? (cmd === 30611 ? { activity_id: term.activityId } : cmd === 30612 ? { times: 10 } : { stage: 10 }) }); return packets.findLast(r => r.cmd === cmd)?.data; } };
}
const bad = [null, [], 7, {field:'total',value:'30'}, {field:'total',value:-1}, {field:'total',value:32768}, {field:'free_at',value:null}, {field:'term_start',value:'0'}, {field:'term_id',value:-1}, {field:'claimed',value:{}}, {field:'claimed',value:['10']}, {field:'gold_used',value:'0'}, {field:'gold_used',value:-1}, {field:'gold_date',value:'2026-02-31'}];
for (const value of bad) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [30611, 30612, 30613]) {
  test(`damaged horse draw ${JSON.stringify(value)} ${source} ${cmd} refuses without fees awards or evidence loss`, t => {
    const f = fixture(t), damaged = value && !Array.isArray(value) && typeof value === 'object' ? { ...f.save, [value.field]: value.value } : value;
    if (source === 'pending') f.p.set('activity', {charger:damaged,untouched:{keep:7}}); else { f.corrupt(JSON.stringify({charger:damaged,untouched:{keep:7}})); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('activity')), dirty = f.p.dirtyCount;
    let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
    if (cmd === 30611) assert.ok(!reply || (reply.status === 0 && reply.stage_list.length === 0)); else assert.equal(reply?.res, 0);
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('activity'), pending); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(p => [12011, 17001, 17021, 20000, 20002, 12391].includes(p.cmd)));
  });
}
for (const warm of [true, false]) for (const cmd of [30611, 30612, 30613]) test(`malformed horse draw JSON remains durable: ${warm}/${cmd}`, t => {
  const f = fixture(t); f.corrupt('{"charger":'); if (!warm) f.cold(); const before = f.sql(); let reply: any;
  assert.doesNotThrow(() => { reply = f.call(cmd); }); if (cmd === 30611) assert.ok(!reply || reply.status === 0); else assert.equal(reply?.res, 0);
  assert.deepEqual(f.sql(), before);
});

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) for (const kind of ['json', 'total']) test(`registered shared activity validator protects actual ${kind} and legitimate pending: ${mode}`, t => {
  const f=fixture(t); assert.equal(f.call(30611).status,1);
  const original=f.repo.loadModule<any>(f.p.rid,'activity',undefined),pending={...original,charger:{...f.save,total:31}};
  f.corrupt(kind==='json'?'{"charger":':JSON.stringify({...original,charger:{...f.save,total:'30'}}));
  f.p.set('activity',pending);f.p.set('unrelated',{pending:7});const before=f.sql();
  if(mode==='flush')assert.equal(f.p.flush(true),false);
  if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
  if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
  if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{},includePending:true}]));
  if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',pending));
  assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);
  f.corrupt(JSON.stringify(original));assert.ok(f.p.flush(true));assert.deepEqual(f.repo.loadModule(f.p.rid,'activity',undefined),pending);
});
for(const mode of ['flush','saveAll','mutation','batch','repo'])test('nonfinite pending charger cannot overwrite shared activity: '+mode,t=>{
  const f=fixture(t);f.call(30611);f.p.set('activity',{charger:{...f.save,total:NaN},untouched:{keep:7}});const before=f.sql();
  if(mode==='flush')assert.equal(f.p.flush(true),false);
  if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
  if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
  if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{},includePending:true}]));
  if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',f.p.peek('activity')));
  assert.deepEqual(f.sql(),before);assert.ok(Number.isNaN(f.p.peek<any>('activity').charger.total));
});
for(const key of ['total','term_start','term_id','free_at','gold_used'])test('legacy omitted horse numeric field stays valid and malformed present evidence refuses: '+key,t=>{
  const f=fixture(t);
  assert.doesNotThrow(()=>assertHorseDrawActivitySave({charger:{...f.save,[key]:undefined}}));
  for(const value of [null,'0',-1,0.5,NaN,Infinity,true,[],{},Number.MAX_SAFE_INTEGER+1,key==='total'?32768:2147483648])assert.throws(()=>assertHorseDrawActivitySave({charger:{...f.save,[key]:value}}));
});
test('legacy date and claimed schema preserves missing,empty,leap/future and duplicate unknown history',t=>{
  const f=fixture(t);
  for(const gold_date of [undefined,'','2024-02-29','2099-12-31'])assert.doesNotThrow(()=>assertHorseDrawActivitySave({charger:{...f.save,gold_date}}));
  for(const gold_date of [null,true,20261105,'2026-02-29','2026-1-01','2026-13-01'])assert.throws(()=>assertHorseDrawActivitySave({charger:{...f.save,gold_date}}));
  for(const claimed of [undefined,[],[0,10,10,999999]])assert.doesNotThrow(()=>assertHorseDrawActivitySave({charger:{...f.save,claimed}}));
  for(const claimed of [null,{},['10'],[-1],[0.5],[NaN]])assert.throws(()=>assertHorseDrawActivitySave({charger:{...f.save,claimed}}));
});
for(const old of [{},{total:0},{total:30,claimed:[0,999999,10,10]}])test('sparse old horse save stays read-only until real draw: '+JSON.stringify(old),t=>{
  const f=fixture(t),root={charger:old,untouched:{keep:7},jade:{marker:'kept'},pjsets:{marker:'kept'}};
  f.corrupt(JSON.stringify(root));f.cold();const before=f.sql(),info=f.call(30611);assert.equal(info.status,1);assert.equal(info.cur_stage,old.total??0);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,0);assert.deepEqual(f.p.read('activity'),root);
  assert.equal(f.call(30612,{times:1}).res,1);const actual=f.p.read<any>('activity');assert.deepEqual(actual.untouched,root.untouched);assert.deepEqual(actual.jade,root.jade);assert.deepEqual(actual.pjsets,root.pjsets);assert.equal(actual.charger.total,(old.total??0)+1);assert.deepEqual(actual.charger.claimed,old.claimed);assert.equal(actual.charger.gold_used,undefined);
});
test('old omitted claimed list initializes only on successful cumulative claim and preserves other shared state',t=>{
  const f=fixture(t);f.corrupt(JSON.stringify({charger:{total:10},untouched:{keep:7}}));f.cold();const before=f.sql();assert.equal(f.call(30611).stage_list[0].status,1);assert.deepEqual(f.sql(),before);
  assert.equal(f.call(30613).res,1);assert.deepEqual(f.p.read<any>('activity').charger.claimed,[10]);assert.deepEqual(f.p.read<any>('activity').untouched,{keep:7});
  const final=f.sql();assert.equal(f.call(30613).res,0);assert.deepEqual(f.sql(),final);
});
for(const source of ['warm-sql','cold-sql','pending'])for(const cmd of [10006,10007])test(`horse bad child refuses login before binding/takeover and repair retries: ${source}/${cmd}`,async t=>{
  const f=fixture(t),world=new World({...WORLD_DEPS(data),repo:f.repo}as any),session=new Session({id:'horse-candidate',close(){}}as any,{sendFrame(){}}as any,world);
  session.account=f.repo.getAccountById(f.p.row.account_id)!;session.state=1;world.addSession(session);
  const previous=new Session({id:'horse-owner',close(){}}as any,{sendFrame(){}}as any,world);
  if(source!=='cold-sql'){previous.player=f.p;previous.account=session.account;world.addSession(previous);world.addOnline(previous);}
  const original=f.repo.loadModule<any>(f.p.rid,'activity',undefined),damaged={...original,charger:{...f.save,total:'30'}};
  if(source==='pending')f.p.set('activity',damaged);else f.corrupt(JSON.stringify(damaged));
  const before=f.sql(),packets:any[]=[],handlers=new Map<number,any>();new LoginModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  const ctx={session,world,cmd,data:{rid:f.p.rid},reply:(_cmd:number,payload:any)=>packets.push(payload)};
  await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/决胜马庄存档异常/);assert.equal(session.player,null);assert.deepEqual(f.sql(),before);assert.equal(world.getOnline(f.p.rid),source==='cold-sql'?undefined:previous);
  if(source==='pending')f.p.set('activity',original);else f.corrupt(JSON.stringify(original));
  await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
for(const cmd of [30612,30613])test('horse partial shared write rolls back fees,awards,history and pending then retries once: '+cmd,t=>{
  const f=fixture(t);f.p.set('unrelated',{pending:7});const before=f.sql(),pending=structuredClone(f.p.peek('activity')),dirty=f.p.dirtyCount,save=f.repo.saveModule.bind(f.repo);let reached=false;
  f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='activity'){reached=true;throw Error('horse partial');}};
  assert.equal(f.call(cmd).res,0);assert.ok(reached);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);f.repo.saveModule=save;assert.equal(f.call(cmd).res,1);
  const actual=f.repo.loadModule<any>(f.p.rid,'activity',undefined);assert.deepEqual(actual.untouched,{keep:7});assert.equal(actual.charger.total,cmd===30612?40:30);
  if(cmd===30613){assert.deepEqual(actual.charger.claimed,[10]);assert.equal(f.call(cmd).res,0);}
});
test('final native int16 horse draw reaches32767 and further payment refuses',t=>{
  const f=fixture(t);f.p.set('activity',{charger:{...f.save,total:32766},untouched:{keep:7}});assert.ok(f.p.flush(true));
  assert.equal(f.call(30612,{times:1}).res,1);assert.equal(f.call(30611).cur_stage,32767);const before=f.sql();assert.equal(f.call(30612,{times:1}).res,0);assert.deepEqual(f.sql(),before);
});
test('future paid quota19 advances20 for exact220 gold and promised5000grass then stays exhausted',t=>{
  const f=fixture(t);f.p.set('bag',{items:[],next_id:1});f.p.set('activity',{charger:{...f.save,gold_date:'2099-12-31',gold_used:19},untouched:{keep:7}});assert.ok(f.p.flush(true));
  assert.equal(f.call(30612,{times:1}).res,1);assert.equal(getByLabel(f.p,'gold'),9780);const save=f.p.read<any>('activity').charger;assert.equal(save.gold_date,'2099-12-31');assert.equal(save.gold_used,20);assert.equal(f.call(30611).remain_draw_num,0);
  const before=f.sql();assert.equal(f.call(30612,{times:1}).res,0);assert.deepEqual(f.sql(),before);assert.ok(getByLabel(f.p,'horse_exp')>=5000);
});
test('old period progress resets on actual free success while future gold quota and other shared histories remain',t=>{
  const f=fixture(t),old={...f.save,term_start:f.term.start-7*86400,term_id:999999,total:150,claimed:[10,30],gold_date:'2099-12-31',gold_used:20};
  f.corrupt(JSON.stringify({charger:old,untouched:{keep:7}}));f.cold();const before=f.sql();assert.equal(f.call(30611).cur_stage,0);assert.deepEqual(f.sql(),before);f.p.set('bag',{items:[],next_id:1});assert.ok(f.p.flush(true));
  const paidBefore=f.sql();assert.equal(f.call(30612,{times:10}).res,0);assert.deepEqual(f.sql(),paidBefore);
  f.p.set('activity',{charger:{...old,free_at:0},untouched:{keep:7}});assert.ok(f.p.flush(true));assert.equal(f.call(30612,{times:1}).res,1);const actual=f.p.read<any>('activity');assert.equal(actual.charger.total,1);assert.deepEqual(actual.charger.claimed,[]);assert.equal(actual.charger.gold_used,20);assert.equal(actual.charger.gold_date,'2099-12-31');assert.deepEqual(actual.untouched,{keep:7});
});

