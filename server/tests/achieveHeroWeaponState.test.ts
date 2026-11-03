import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { AchieveModule } from '../src/game/modules/achieve.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const originalHero = ():any=>({heroes:Array.from({length:6},(_,i)=>({...createHero(105010,i+1,100,6),weapon_list:[{id:1000+i,base_id:11105010,pos:1,lev:5}]})),next_id:7,max_num:100,buy_count:0,metadata:{keep:'hero'}});
const originalBag=()=>({items:Array.from({length:6},(_,i)=>({id:1000+i,base_id:11105010,num:1,bind:1,lev:5,exattr:[{type:2,target:0,value:5,desc:''}]})),next_id:1007});
const damagedHero = (list: unknown) => { const save=originalHero();save.heroes[0].weapon_list=list;return save; };
const badRaw=JSON.stringify(damagedHero([{pos:1,base_id:11105010,id:'1000',lev:5}]));
const cases=[{key:'hero',id:2901,original:originalHero,bad:[null,{},'broken',[null],[[]],[{}],...[-1,'1000',1.5,null,true,9007199254740992].map(id=>[{pos:1,base_id:11105010,id}]),...[-1,'11105010',1.5,null,true,9007199254740992].map(base_id=>[{pos:1,base_id,id:1000}]),...[0,2,'1',1.5,null].map(pos=>[{pos,base_id:11105010,id:1000}])].map(list=>JSON.stringify(damagedHero(list)))}];
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'achieve-sources', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '成就来源', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  p.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 }); p.set('formation',{pos:Object.fromEntries([1,2,3,4,5,6].map(id=>[id,id]))});
  p.set('wallet', { res: {} }); p.set('bag',originalBag()); p.set('achieve', { entries: {}, snapshot_version: 3, metadata: { keep: 'claims' } });
  p.set('hero', originalHero());
  const packets: any[] = [], handlers = new Map<number, any>(), module = new AchieveModule();
  const session: any = { player: p, send: (cmd: number, payload: any) => packets.push({ cmd, payload: structuredClone(payload) }) };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, getOnline: () => session, log: { info() {}, error() {}, warn() {} } };
  session.world = world; module.register({ on: (cmd, h) => handlers.set(cmd, h) }); module.onEnter({ session, world } as any);
  assert.ok(p.flush(true)); packets.length = 0;
  const call = (cmd: number, args = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(r => r.cmd === cmd)?.payload; };
  const sql = () => db.all('SELECT * FROM role_module ORDER BY module');
  const corrupt = (key: string, raw: string) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, key);
  return { db, repo, module, world, session, packets, call, sql, corrupt, get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; }
  };
}

for (const c of cases) for (const raw of c.bad) for (const source of ['warm-sql', 'cold-sql', 'pending']) {
  for (const cmd of [12501, 12503]) test(`achievement source ${c.key} ${cmd} preserves ${source} ${raw}`, t => {
    const f = fixture(t); if (source === 'pending') f.p.set(c.key, JSON.parse(raw)); else { f.corrupt(c.key, raw); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 }); const before = f.sql(), cache = structuredClone(f.p.peek(c.key)), dirty = f.p.dirtyCount;
    assert.doesNotThrow(() => { const response = f.call(cmd, { id: c.id });
      if (cmd === 12503) assert.equal(response.res, 0);
      else { assert.equal(response.achieve_list.length, 397); assert.ok(response.achieve_list.every((r: any) => r.status === 0 && r.progress === 0)); }
    });
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek(c.key), cache); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(p => [17021, 12011, 12502].includes(p.cmd)));
    if (cache !== undefined) { f.p.markDirty(c.key); assert.equal(f.p.flush(true), false); }
    else assert.throws(() => f.repo.saveModule(f.p.rid, c.key, c.original()));
    assert.deepEqual(f.sql(), before);
  });
}

for (const c of cases) for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) test(`source ${c.key} background ${mode} retains bad SQL and exact pending repair`, t => {
  const f = fixture(t), pending: any = f.p.read(c.key); pending.metadata.pending = 8; f.p.markDirty(c.key); f.p.set('unrelated', { pending: 8 });
  f.corrupt(c.key, badRaw); const before = f.sql(), expected = structuredClone(pending);
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => { f.p.set('wallet', { res: { '-3': 9 } }); }));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, c.key, expected));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read(c.key), expected); f.corrupt(c.key, JSON.stringify(c.original())); assert.ok(f.p.flush(true));
  assert.deepEqual(f.repo.loadModule(f.p.rid, c.key, undefined), expected); assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 8 });
});

for (const c of cases) test(`cold login and SQL repair retain ${c.key} qualification for one complete original award`, t => {
  const f = fixture(t); f.corrupt(c.key, badRaw); f.cold(); const before = f.sql();
  assert.doesNotThrow(() => f.module.onEnter({ session: f.session, world: f.world } as any)); assert.deepEqual(f.sql(), before); assert.equal(f.p.peek(c.key), undefined);
  assert.equal(f.call(12503, { id: c.id }).res, 0); f.corrupt(c.key, JSON.stringify(c.original()));
  assert.equal(f.call(12503, { id: c.id }).res, 1); assert.equal(f.repo.loadModule<any>(f.p.rid, 'achieve', undefined).entries[c.id].status, 2);
  assert.deepEqual(f.p.read<any>(c.key).metadata, c.original().metadata); f.cold(); assert.equal(f.call(12503, { id: c.id }).res, 0);
});

for (const warm of [true, false]) test(`hero getter protects actual source before defaults, warm=${warm}`, t => {
  const f = fixture(t); f.corrupt('hero', badRaw); if (!warm) f.cold();
  const before = f.sql(), cache = structuredClone(f.p.peek('hero')), dirty = f.p.dirtyCount;
  assert.throws(() => getHeroes(f.p)); assert.deepEqual(f.sql(), before);
  assert.deepEqual(f.p.peek('hero'), cache); assert.equal(f.p.dirtyCount, dirty);
});
test('independent hero getter installs validation on the owning repository', t => {
  const f = fixture(t), repo = new Repo(f.db), p = new Player(repo, repo.getRole(f.p.rid)!);
  f.corrupt('hero', badRaw); assert.throws(() => getHeroes(p)); p.set('hero', originalHero()); assert.equal(p.flush(true), false);
  f.corrupt('hero', JSON.stringify(originalHero())); assert.ok(p.flush(true));
});
test('repair grants exact original 2901 copper once',t=>{const f=fixture(t);assert.equal(f.call(12501).achieve_list.find((r:any)=>r.id===2901).status,1);f.corrupt('hero',badRaw);const before=f.sql();assert.equal(f.call(12503,{id:2901}).res,0);assert.deepEqual(f.sql(),before);f.corrupt('hero',JSON.stringify(originalHero()));assert.equal(f.call(12503,{id:2901}).res,1);assert.equal(f.p.read<any>('wallet').res['-2'],100000);assert.equal(f.p.read<any>('bag').items.filter((i:any)=>i.base_id===1000150).reduce((n:number,i:any)=>n+i.num,0),1);f.cold();assert.equal(f.call(12503,{id:2901}).res,0);});
for(const list of [undefined,[],[{pos:1,id:0,base_id:0,metadata:{keep:true}}],[{pos:1,id:9007199254740991,base_id:9999999}]])test('legacy weapon lists keep optional state and unknown numeric identities '+JSON.stringify(list),t=>{const f=fixture(t),saved=originalHero();if(list===undefined)delete saved.heroes[0].weapon_list;else saved.heroes[0].weapon_list=list;f.corrupt('hero',JSON.stringify(saved));f.cold();const before=f.sql();assert.deepEqual(getHeroes(f.p),saved);assert.deepEqual(f.sql(),before);});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [10006, 10007]) test('login refuses damaged hero source before any role bind or takeover: ' + source + '/' + cmd, async t => {
  const f = fixture(t), world = new World({ ...WORLD_DEPS(data), repo: f.repo } as any);
  const session = new Session({ id: 'hero-candidate', close() {} } as any, { sendFrame() {} } as any, world);
  session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; world.addSession(session);
  const prev = new Session({ id: 'hero-owner', close() {} } as any, { sendFrame() {} } as any, world);
  if (source !== 'cold-sql') { prev.player = f.p; prev.account = session.account; world.addSession(prev); world.addOnline(prev); }
  if (source === 'pending') f.p.set('hero', JSON.parse(badRaw));
  else f.corrupt('hero', badRaw);
  const before = f.sql(), packets: any[] = [], handlers = new Map<number, any>();
  new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const context = { session, world, cmd, data: { rid: f.p.rid }, reply: (_cmd: number, payload: any) => packets.push(payload) };
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /武将存档异常/);
  assert.equal(session.player, null); assert.equal(session.state, 1); assert.deepEqual(f.sql(), before);
  assert.equal(world.getOnline(f.p.rid), source === 'cold-sql' ? undefined : prev);
  if (source === 'pending') f.p.set('hero', originalHero()); else f.corrupt('hero', JSON.stringify(originalHero()));
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 1); assert.equal(session.player?.rid, f.p.rid); assert.equal(world.getOnline(f.p.rid), session);
});

