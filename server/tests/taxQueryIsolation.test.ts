import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {TaxModule} from '../src/game/modules/tax.ts';
import {ByteWriter,encode} from '../src/net/codec.ts';
import {readFileSync} from 'node:fs';

const taxSchema = JSON.parse(readFileSync('data/protocol/recv.json', 'utf8'));

const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db);
  t.after(() => db.close());
  const account = repo.findOrCreateAccount({account:'tax-isolation',zoneId:1});
  let player = new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'征收隔离',lev:200,career:1,sex:1,realm:1,gold:0}));
  let now = Date.parse('2026-10-28T09:30:00+08:00') / 1000;
  const packets: {cmd:number;data:any}[] = [], handlers = new Map<number,Function>();
  const localData = new GameData('data/config');
  const world:any = {deps:{repo,data:localData},now:()=>now,log:{error(){}}};
  const session:any = {get player(){return player;},send(cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}};
  new TaxModule().register({on:(cmd,handler)=>handlers.set(cmd,handler)});
  const call = (cmd=30701,args:any={}) => {
    packets.length=0;
    handlers.get(cmd)!({world,session,data:args,cmd});
    return packets.findLast(packet=>packet.cmd===cmd)?.data;
  };
  const state = () => structuredClone({row:player.row,dirty:player.dirtyCount,
    modules:Object.fromEntries(['tax','wallet','recharge','bag','pending'].map(key=>[key,player.read(key)])),
    rows:db.all('SELECT * FROM role'),sql:db.all('SELECT * FROM role_module ORDER BY module')});
  return {db,repo,world,packets,call,state,get p(){return player;},
    cold(){player=new Player(repo,repo.getRole(player.rid)!);},
    at(iso:string){now=Date.parse(iso)/1000;}};
}
test('pristine30701 returns configured quotas without creating a tax module',t=>{
  const f=fixture(t),before=f.state(),reply=f.call();
  assert.deepEqual(reply.tax_list,[1,2,3].map(type=>({type,left_times:1})));
  assert.equal(reply.left_refresh_time,Date.parse('2026-10-28T19:00:00+08:00')/1000);
  assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[30701]);
});
test('repeated queries read pending quotas without saving or changing any actual module',t=>{
  const f=fixture(t);f.p.set('tax',{buckets:{1:{at:Date.parse('2026-10-28T09:00:00+08:00')/1000,used:1}}});
  f.p.set('pending',{keep:17});const before=f.state();
  f.repo.transaction=()=>{throw Error('query must not transact');};f.repo.saveModule=()=>{throw Error('query must not write');};
  for(let i=0;i<3;i++){assert.deepEqual(f.call().tax_list.map((r:any)=>r.left_times),[0,1,1]);assert.deepEqual(f.state(),before);}
});
test('cold queries read actual stored slots and retain rollback protection without materializing defaults',t=>{
  const f=fixture(t);const at=Date.parse('2026-10-28T19:00:00+08:00')/1000;
  f.p.set('tax',{buckets:{1:{at,used:1},3:{at,used:1}}});assert.ok(f.p.flush(true));f.cold();
  assert.equal(f.p.peek('tax'),undefined);const sql=f.db.all('SELECT * FROM role_module ORDER BY module');
  assert.deepEqual(f.call().tax_list.map((r:any)=>r.left_times),[0,1,0]);assert.equal(f.p.dirtyCount,0);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),sql);const before=f.state();
  f.at('2026-10-29T00:00:00+08:00');assert.deepEqual(f.call().tax_list.map((r:any)=>r.left_times),[1,1,1]);assert.deepEqual(f.state(),before);
});
test('unaffordable first paid claim does not leave tax, wallet or recharge defaults',t=>{
  const f=fixture(t),before=f.state(),reply=f.call(30702,{type:2});
  assert.equal(reply.res,0);assert.equal(reply.left_times,1);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[30702]);
});
test('missing level rewards and malformed paid cost reject without changing real state',t=>{
  const f=fixture(t);f.p.updateRole({lev:220});let before=f.state();
  assert.equal(f.call(30702,{type:1}).res,0);assert.deepEqual(f.state(),before);
  f.p.updateRole({lev:200});const records=f.world.deps.data.records.bind(f.world.deps.data);
  f.world.deps.data.records=(table:string,sheet:string)=>{const rows=structuredClone(records(table,sheet));if(table==='tax_data'&&sheet==='1')rows.find((r:any)=>r.type===2).loss='';return rows;};
  before=f.state();assert.equal(f.call(30702,{type:2}).res,0);assert.deepEqual(f.state(),before);
});
test('invalid and fractional types leave unrelated unsaved data untouched',t=>{
  const f=fixture(t);f.p.set('pending',{keep:7});const before=f.state();
  for(const type of [0,4,-1,1.5,NaN]){assert.equal(f.call(30702,{type}).res,0);assert.deepEqual(f.state(),before);}
});

test('damaged active quota counters reject free and paid claims without granting assets or saving pending work', t => {
  const f = fixture(t), at = Date.parse('2026-10-28T09:00:00+08:00') / 1000;
  f.p.set('wallet', { res: { '-2': 0, '-3': 1000 } });
  for (const used of [-1, 0.5, 'bad', null, Number.NaN, Number.POSITIVE_INFINITY]) {
    f.p.set('tax', { buckets: Object.fromEntries([1, 2, 3].map(type => [type, { at, used }])) });
    f.p.set('pending', { keep: 17 });
    const before = f.state();
    for (const type of [1, 2, 3]) {
      assert.equal(f.call(30702, { type }).res, 0, String(used));
      assert.deepEqual(f.state(), before);
      assert.deepEqual(f.packets.map(p => p.cmd), [30702]);
    }
  }
});

test('damaged quota timestamps and counters return encodable zero quotas without repairing persisted state', t => {
  const f = fixture(t), at = Date.parse('2026-10-28T09:00:00+08:00') / 1000;
  const bad = [{ at, used: 'bad' }, { at: 'bad', used: 0 }, { at: -1, used: 0 }, { at: at + 0.5, used: 0 }, null];
  for (const saved of bad) {
    f.p.set('tax', { buckets: { 1: saved } });
    const before = f.state(), reply = f.call();
    encode(taxSchema[30701], reply, new ByteWriter(), { fillDefaults: false });
    assert.deepEqual(reply.tax_list.map((r: any) => r.left_times), [0, 1, 1]);
    assert.equal(reply.left_refresh_time, Date.parse('2026-10-28T19:00:00+08:00') / 1000);
    assert.deepEqual(f.state(), before);
    assert.equal(f.call(30702, { type: 1 }).res, 0);
    assert.deepEqual(f.state(), before);
  }
});
test('first free claim persistence failure restores the pristine cache and pending data, then retries once',t=>{
  const f=fixture(t);f.p.set('pending',{keep:9});const before=f.state(),save=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...args)=>{save(...args);throw Error('after actual SQL write');};
  assert.equal(f.call(30702,{type:1}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[30702]);
  f.repo.saveModule=save;assert.equal(f.call(30702,{type:1}).res,1);assert.equal(f.p.dirtyCount,0);
  assert.deepEqual(f.repo.loadModule(f.p.rid,'pending',null),{keep:9});
  const base=Number(data.records<any>('tax_data','2').find(r=>r.type===1&&r.level_lower===200)!.award[0].num);
  assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-2'],base);
  const committed=f.state();assert.equal(f.call(30702,{type:1}).res,0);assert.deepEqual(f.state(),committed);
});
test('pure queries can be followed by a legal paid VIP13 transaction with exact durable cost and total bonus',t=>{
  const f=fixture(t);f.p.updateRole({vip_lev:13});f.p.set('wallet',{res:{'-3':100}});assert.ok(f.p.flush(true));const before=f.state();
  f.call();assert.deepEqual(f.state(),before);assert.equal(f.call(30702,{type:2}).res,1);
  const wallet=f.repo.loadModule<any>(f.p.rid,'wallet',null),base=Number(data.records<any>('tax_data','2').find(r=>r.type===2&&r.level_lower===200)!.award[0].num);
  assert.equal(wallet.res['-3'],80);assert.equal(wallet.res['-2'],Math.floor(base*3.2));assert.equal(f.p.read('recharge'),undefined);
  f.cold();const committed=f.state();assert.equal(f.call(30702,{type:2}).res,0);assert.deepEqual(f.state(),committed);
});
