import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { GameData } from '../src/data/configLoader.ts';
import { MingzhaoModule, getMingzhaoSave } from '../src/game/modules/mingzhao.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const teams = () => [{ type: 46, pos_list: [{ pos: 1, id: 1 }] }, { type: 47, pos_list: [{ pos: 1, id: 2 }] }];
function fixture(t: any) {
  const db = new Db(':memory:'); t.after(() => db.close()); const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'replay-authority', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '战报来源', lev: 330, career: 0, sex: 1, realm: 0, gold: 0 });
  let p = new Player(repo, row);
  p.set('wallet', { res: { '-3': 600 } }); p.set('hero', { heroes: [createHero(105010,1,1,1),createHero(105020,2,1,1)], next_id: 3, max_num: 100, buy_count: 0 });
  Object.assign(getMingzhaoSave(p), { teams: teams(), metadata: { keep: 7 } }); p.markDirty('mingzhao'); assert.ok(p.flush(true));
  const world = new World({ ...WORLD_DEPS(data), repo } as never); world.now = () => Date.parse('2026-10-19T12:00:00+08:00') / 1000; world.log.error = () => {}; world.log.info = () => {};
  const packets: any[] = [], handlers = new Map<number, any>();
  const session: any = { get player() { return p; }, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  new MingzhaoModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd = 11155, args: any = {id:1001,index:1}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session, reply: session.send }); return packets.findLast(v => v.cmd === cmd)?.data; };
  const initial=call(11151,{floor_id:1001}); assert.equal(initial.res,1); assert.equal(initial.is_all_win,0);
  return { db, repo, world, call, packets, good: structuredClone(p.read('mingzhao')), get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(row.rid)!); },
    replace(value: Player) { p=value; },
    write(value: unknown) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', JSON.stringify(value), row.rid, 'mingzhao'); },
    sql() { return db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module', row.rid); } };
}
const invalid: unknown[] = [null, [], 'bad', {}, {floorId:1001}, {records:[1,2]},
  ...[null,'1001',0,-1,1001.5,1025,8001].map(floorId=>({floorId,records:[1,2]})),
  ...[null,{},'bad',[],[1],[1,2,3],[1,1],['1',2],[0,2],[-1,2],[1.5,2],[Number.MAX_SAFE_INTEGER+1,2]].map(records=>({floorId:1001,records})),
];
for (const source of ['warm','cold','pending']) for (const bad of invalid)
  test(`last battle rejects ${source}/${JSON.stringify(bad)} without normalization, debit or SQL overwrite`, t => {
    const f = fixture(t); if (source === 'pending') f.p.set('mingzhao', { ...f.good, lastBattle: bad });
    else { f.write({ ...f.good, lastBattle: bad }); if (source === 'cold') f.cold(); }
    const before = f.sql(), pending = structuredClone(f.p.read('mingzhao'));
    assert.doesNotThrow(() => assert.equal(f.call().res, 0)); assert.deepEqual(f.packets.map(p=>p.cmd), [11155]);
    for (const [cmd,args] of [[11156,{list:teams()}],[11153,{}],[11151,{floor_id:1001}],[20922,{exp:0}]] as const) {
      assert.equal(f.call(cmd,args).res,0); assert.deepEqual(f.sql(),before); assert.deepEqual(f.p.read('mingzhao'),pending);
    }
    f.p.set('unrelated',{keep:7}); assert.equal(f.p.saveAll(),false); assert.deepEqual(f.sql(),before);
  });

for (const source of ['warm','cold','pending']) for (const cmd of [10006,10007])
  test(`bad last battle blocks binding/takeover ${source}/${cmd}; repaired evidence permits retry`, async t => {
    const f = fixture(t), handlers = new Map<number, any>(), packets: any[] = [];
    const session = new Session({id:'team-new',close(){}} as any,{sendFrame(){}} as any,f.world);
    session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state=1; f.world.addSession(session);
    const old = new Session({id:'team-old',close(){}} as any,{sendFrame(){}} as any,f.world);
    if(source!=='cold'){old.player=f.p;old.account=session.account;f.world.addSession(old);f.world.addOnline(old);}
    if(source==='pending')f.p.set('mingzhao',{...f.good,lastBattle:null});else f.write({...f.good,lastBattle:null});
    const before=f.sql();new LoginModule().register({on:(id,h)=>handlers.set(id,h)});
    const ctx={cmd,data:{rid:f.p.rid},world:f.world,session,reply:(_cmd:number,data:any)=>packets.push(data)};
    await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/冥沼战报存档异常/);
    assert.equal(session.player,null);assert.equal(f.world.getOnline(f.p.rid),source==='cold'?undefined:old);assert.deepEqual(f.sql(),before);
    if(source==='pending')f.p.set('mingzhao',structuredClone(f.good));else f.write(f.good);
    await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(f.world.getOnline(f.p.rid),session);
  });

for(const source of ['warm','pending']) test(`newer genuine defeat survives stale ${source} replay reference even with identical economy and progress`,t=>{
  const f=fixture(t),old=f.p;f.cold();const next=f.call(11151,{floor_id:1001});assert.equal(next.res,1);assert.equal(next.is_all_win,0);
  const newer=structuredClone(f.p.read<any>('mingzhao'));assert.notDeepEqual(newer.lastBattle,f.good.lastBattle);
  assert.deepEqual({...newer,lastBattle:undefined},{...f.good,lastBattle:undefined});
  if(source==='warm')f.replace(old);else f.p.set('mingzhao',structuredClone(f.good));
  const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.packets.map(p=>p.cmd),[11155]);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
});

for(const change of ['missing','same-records-other-floor','mixed-old-first','mixed-old-second']) test(`pending ${change} cannot erase or relabel latest settled battle`,t=>{
  const f=fixture(t);const next=f.call(11151,{floor_id:1001});assert.equal(next.res,1);assert.equal(next.is_all_win,0);
  const newer=structuredClone(f.p.read<any>('mingzhao')),last=structuredClone(newer.lastBattle);
  if(change==='same-records-other-floor')last.floorId=1002;
  if(change==='mixed-old-first')last.records[0]=f.good.lastBattle.records[0];
  if(change==='mixed-old-second')last.records[1]=f.good.lastBattle.records[1];
  f.p.set('mingzhao',{...newer,lastBattle:change==='missing'?undefined:last});const before=f.sql();
  assert.equal(f.call().res,0);assert.deepEqual(f.packets.map(p=>p.cmd),[11155]);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
});

test('repair restores both authentic replays; legacy absence remains absent and metadata survives later defeat', t=>{
  const f=fixture(t);f.write({...f.good,lastBattle:null});assert.equal(f.call().res,0);f.write(f.good);
  for(const index of [2,1,2]){const before=f.sql();assert.equal(f.call(11155,{id:1001,index}).res,1);assert.deepEqual(f.packets.map(p=>p.cmd),[11155,14002]);assert.deepEqual(f.sql(),before);}
  assert.equal(f.call(11151,{floor_id:1001}).is_all_win,0);f.cold();assert.deepEqual(f.p.read<any>('mingzhao').metadata,{keep:7});assert.equal(f.call().res,1);
  f.write({metadata:{keep:7}});f.cold();const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.read<any>('mingzhao').lastBattle,undefined);
});
