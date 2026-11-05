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
  const account = repo.findOrCreateAccount({ account: 'team-authority', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '布阵来源', lev: 330, career: 0, sex: 1, realm: 0, gold: 0 });
  let p = new Player(repo, row);
  p.set('wallet', { res: { '-3': 600 } }); p.set('hero', { heroes: [createHero(105010,1,160,10),createHero(105020,2,160,10)], next_id: 3, max_num: 100, buy_count: 0 });
  Object.assign(getMingzhaoSave(p), { teams: teams(), metadata: { keep: 7 } }); p.markDirty('mingzhao'); assert.ok(p.flush(true));
  const world = new World({ ...WORLD_DEPS(data), repo } as never); world.now = () => 1793892600; world.log.error = () => {}; world.log.info = () => {};
  const packets: any[] = [], handlers = new Map<number, any>();
  const session: any = { get player() { return p; }, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  new MingzhaoModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd = 11157, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session, reply: session.send }); return packets.findLast(v => v.cmd === cmd)?.data; };
  return { db, repo, world, call, packets, good: structuredClone(p.read('mingzhao')), get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(row.rid)!); },
    write(value: unknown) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', JSON.stringify(value), row.rid, 'mingzhao'); },
    sql() { return db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module', row.rid); } };
}
const invalid: unknown[] = [null, {}, 'bad', [null], [[]], [{type: 45,pos_list:[]}], [{type:'46',pos_list:[]}],
  [{type:46}], [{type:46,pos_list:null}], [{type:46,pos_list:{}}],
  [teams()[0],teams()[0]], [...teams(),{type:46,pos_list:[]}],
  ...[null,[],{}, {pos:'1',id:1},{pos:0,id:1},{pos:7,id:1},{pos:1.5,id:1},
    {pos:1,id:'1'},{pos:1,id:null},{pos:1,id:0},{pos:1,id:-1},{pos:1,id:1.5},{pos:1,id:0x80000000}].map(slot=>[{type:46,pos_list:[slot]}]),
  [{type:46,pos_list:[{pos:1,id:1},{pos:1,id:2}]}],
  [{type:46,pos_list:[{pos:1,id:1},{pos:2,id:1}]}],
  [{type:46,pos_list:[{pos:1,id:1}]},{type:47,pos_list:[{pos:2,id:1}]}],
  [{type:46,pos_list:Array.from({length:7},(_,i)=>({pos:i+1,id:i+1}))}],
];
for (const source of ['warm','cold','pending']) for (const bad of invalid)
  test(`teams reject ${source}/${JSON.stringify(bad)} without normalization, debit or SQL overwrite`, t => {
    const f = fixture(t); if (source === 'pending') f.p.set('mingzhao', { ...f.good, teams: bad });
    else { f.write({ ...f.good, teams: bad }); if (source === 'cold') f.cold(); }
    const before = f.sql(), pending = structuredClone(f.p.read('mingzhao'));
    assert.doesNotThrow(() => assert.equal(f.call(), undefined)); assert.deepEqual(f.packets, []);
    for (const [cmd,args] of [[11156,{list:teams()}],[11153,{}],[11151,{floor_id:1001}],[20922,{exp:0}]] as const) {
      assert.equal(f.call(cmd,args).res,0); assert.deepEqual(f.sql(),before); assert.deepEqual(f.p.read('mingzhao'),pending);
    }
    f.p.set('unrelated',{keep:7}); assert.equal(f.p.saveAll(),false); assert.deepEqual(f.sql(),before);
  });

for (const source of ['warm','cold','pending']) for (const cmd of [10006,10007])
  test(`bad teams block binding/takeover ${source}/${cmd}; repaired evidence permits retry`, async t => {
    const f = fixture(t), handlers = new Map<number, any>(), packets: any[] = [];
    const session = new Session({id:'team-new',close(){}} as any,{sendFrame(){}} as any,f.world);
    session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state=1; f.world.addSession(session);
    const old = new Session({id:'team-old',close(){}} as any,{sendFrame(){}} as any,f.world);
    if(source!=='cold'){old.player=f.p;old.account=session.account;f.world.addSession(old);f.world.addOnline(old);}
    if(source==='pending')f.p.set('mingzhao',{...f.good,teams:null});else f.write({...f.good,teams:null});
    const before=f.sql();new LoginModule().register({on:(id,h)=>handlers.set(id,h)});
    const ctx={cmd,data:{rid:f.p.rid},world:f.world,session,reply:(_cmd:number,data:any)=>packets.push(data)};
    await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/冥沼布阵存档异常/);
    assert.equal(session.player,null);assert.equal(f.world.getOnline(f.p.rid),source==='cold'?undefined:old);assert.deepEqual(f.sql(),before);
    if(source==='pending')f.p.set('mingzhao',structuredClone(f.good));else f.write(f.good);
    await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(f.world.getOnline(f.p.rid),session);
  });

test('repair permits native team query and editable partial teams; missing legacy teams and absent heroes remain compatible', t => {
  const f=fixture(t);f.write({...f.good,teams:null});assert.equal(f.call(),undefined);f.write(f.good);assert.deepEqual(f.call().list,teams());
  const partial=[{type:46,pos_list:[{pos:6,id:2}]}];assert.equal(f.call(11156,{list:partial}).res,1);f.cold();assert.deepEqual(f.call().list,partial);
  assert.equal(f.call(11156,{list:[{type:47,pos_list:[]}]}).res,1);f.cold();assert.deepEqual(f.call().list,[{type:47,pos_list:[]}]);
  for(const list of [[],[{type:46,pos_list:[{pos:1,id:99999}]}]]){f.p.set('mingzhao',{...f.p.read<any>('mingzhao'),teams:list});assert.ok(f.p.flush(true));f.cold();assert.deepEqual(f.call().list,list);}
  f.write({metadata:{keep:7}});f.cold();assert.deepEqual(f.call().list,[]);assert.ok(f.p.flush(true));assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'mingzhao',null).metadata,{keep:7});
});
