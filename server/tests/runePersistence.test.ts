import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RuneModule, getRuneSave } from '../src/game/modules/rune.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { addItem, countItem, getBag } from '../src/game/services/item.ts';
import { getByLabel } from '../src/game/services/wallet.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data=new GameData('data/config');
function fixture(t:TestContext){
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
  const a=repo.findOrCreateAccount({account:'rune-durable',zoneId:1});
  const player=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'Rune durable',lev:220,career:0,sex:1,realm:0,gold:0}));
  player.set('hero',{heroes:[105010,205010].map((id,i)=>createHero(id,i+1,100,10)),next_id:3,max_num:100,buy_count:0});
  player.set('formation',{pos:{'1':1}});player.set('rune',{runes:[],books:[]});getBag(player);getByLabel(player,'crushed_stone');
  const packets:{cmd:number;data:any}[]=[],logs:string[]=[],handlers=new Map<number,any>();
  const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1795000000,log:{info:(s:string)=>logs.push(s),error(){},warn(){}},invalidateRank(){}};
  let onAck:((cmd:number,payload:any)=>void)|undefined;
  const session:any={world,player,send:(cmd:number,value:any)=>{packets.push({cmd,data:structuredClone(value)});onAck?.(cmd,value);}};
  new RuneModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  const cold=()=>new Player(repo,repo.getRole(player.rid)!);
  const call=(cmd:number,args:Record<string,unknown>={})=>{packets.length=0;logs.length=0;handlers.get(cmd)({cmd,data:args,world,session,reply:session.send});};
  const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;
  const prepare=()=>{player.markDirty('hero');player.markDirty('rune');assert.equal(player.flush(true),true);packets.length=0;logs.length=0;};
  return {player,repo,world,packets,logs,cold,call,last,prepare,onAck:(fn:typeof onAck)=>{onAck=fn;}};
}
const hero=(p:Player,id=1)=>getHeroes(p).heroes.find(h=>h.id===id)!;
const equip=(p:Player,id=1,rune=9003001)=>{getRuneSave(p).runes.push(rune);hero(p,id).rune_id=rune;};
const embedded=(p:Player)=>{equip(p);hero(p).soul_list=[{pos:2,soul_base_id:8110301}];};
const snapshot=(p:Player)=>({hero:structuredClone(getHeroes(p)),rune:structuredClone(getRuneSave(p)),bag:structuredClone(getBag(p)),stone:getByLabel(p,'crushed_stone')});
type Scenario={cmd:number;setup:(p:Player)=>Record<string,unknown>;verify:(p:Player)=>void};
const scenarios:Scenario[]=[
  {cmd:20903,setup(p){getRuneSave(p).runes=[9003001];return {hero_id:1,rune_id:9003001};},verify(p){assert.equal(hero(p).rune_id,9003001);}},
  {cmd:20904,setup(p){embedded(p);return {src_hero_id:1,tar_hero_id:2};},verify(p){assert.equal(hero(p).rune_id,0);assert.equal(hero(p,2).rune_id,9003001);assert.deepEqual(hero(p,2).soul_list,[{pos:2,soul_base_id:8110301}]);}},
  {cmd:20905,setup(p){equip(p);const item=addItem(p,8110301,1);return {hero_id:1,item_id:item.id,pos:2};},verify(p){assert.equal(countItem(p,8110301),0);assert.deepEqual(hero(p).soul_list,[{pos:2,soul_base_id:8110301}]);}},
  ...[20906,20908].map(cmd=>({cmd,setup(p:Player){embedded(p);return {hero_id:1};},verify(p:Player){assert.equal(hero(p).rune_id,0);assert.deepEqual(hero(p).soul_list,[]);assert.equal(countItem(p,8110301),1);}})),
  {cmd:20907,setup(p){embedded(p);return {hero_id:1,pos:2};},verify(p){assert.equal(hero(p).rune_id,9003001);assert.deepEqual(hero(p).soul_list,[]);assert.equal(countItem(p,8110301),1);}},
  {cmd:20909,setup(p){getRuneSave(p).runes=[9003001];addItem(p,8230101,1);return {hero_id:1};},verify(p){assert.equal(hero(p).rune_id,9003001);assert.deepEqual(hero(p).soul_list,[{pos:1,soul_base_id:8230101}]);assert.equal(countItem(p,8230101),0);}},
  {cmd:20910,setup(p){getRuneSave(p).runes=[9003001,9003002];return {base_id:1};},verify(p){assert.deepEqual(getRuneSave(p).books,[1]);}},
  {cmd:20913,setup(p){embedded(p);equip(p,2,9004001);return {src_hero_id:1,src_pos:2,tar_hero_id:2,tar_pos:2};},verify(p){assert.deepEqual(hero(p).soul_list,[]);assert.deepEqual(hero(p,2).soul_list,[{pos:2,soul_base_id:8110301}]);assert.equal(countItem(p,8110301),0);}},
  {cmd:17060,setup(p){addItem(p,9103001,20);return {rune_id:9003001};},verify(p){assert.deepEqual(getRuneSave(p).runes,[9003001]);assert.equal(countItem(p,9103001),0);}},
  {cmd:17061,setup(p){addItem(p,8110101,2);return {hero_id:0,soul_id:8110102,type:0,pos:0};},verify(p){assert.equal(countItem(p,8110101),0);assert.equal(countItem(p,8110102),1);}},
  {cmd:17062,setup(p){getRuneSave(p).runes=[9003001];const item=addItem(p,9103001,2);return {item_id:item.id,number:1};},verify(p){assert.equal(countItem(p,9103001),1);assert.equal(getByLabel(p,'crushed_stone'),100);assert.equal(countItem(p,89),0);}},
  {cmd:17063,setup(p){const item=addItem(p,8110101,2);return {item_id:item.id,number:1};},verify(p){assert.equal(countItem(p,8110101),1);assert.equal(getByLabel(p,'crushed_stone'),30);assert.equal(countItem(p,89),0);}},
];

for(const s of scenarios){
  test(`S${s.cmd}: success is durable before acknowledgement without an extra flush`,t=>{
    const f=fixture(t),args=s.setup(f.player);f.prepare();const acknowledged:ReturnType<typeof snapshot>[]=[];
    f.onAck((cmd,value)=>{if(cmd===s.cmd&&value.res===1)acknowledged.push(snapshot(f.cold()));});
    f.call(s.cmd,args);assert.equal(f.last(s.cmd)?.res,1,JSON.stringify(f.last(s.cmd)));s.verify(f.player);s.verify(f.cold());
    assert.equal(acknowledged.length,1);assert.deepEqual(acknowledged[0],snapshot(f.player));
  });
  test(`S${s.cmd}: partial SQLite write rolls back equipment materials wallet and success effects; retry commits once`,t=>{
    const f=fixture(t),args=s.setup(f.player);f.prepare();const before=snapshot(f.player),saved=snapshot(f.cold());
    const write=f.repo.saveModule.bind(f.repo);let writes=0;
    f.repo.saveModule=(...args)=>{write(...args);writes++;throw Error('injected partial rune persistence');};
    assert.doesNotThrow(()=>f.call(s.cmd,args));assert.ok(writes>0,'The mutation must attempt immediate persistence');
    assert.equal(f.last(s.cmd)?.res,0);assert.equal(f.packets.length,1,'No success/list/resource notifications may escape a failed commit');
    assert.deepEqual(f.logs,[],'A failed commit must not log a completed trade');
    assert.deepEqual(snapshot(f.player),before);assert.deepEqual(snapshot(f.cold()),saved);
    f.repo.saveModule=write;f.call(s.cmd,args);assert.equal(f.last(s.cmd)?.res,1);s.verify(f.player);s.verify(f.cold());
  });
}

for(const soul of[8110301,8120301,8230101,8240101]){
  test(`quick wear admits faction soul ${soul} into an unrestricted slot and preserves a repeated request`,t=>{
    const f=fixture(t);getRuneSave(f.player).runes=[9003001];addItem(f.player,soul,1);f.prepare();
    f.call(20909,{hero_id:1});assert.equal(f.last(20909)?.res,1);
    assert.deepEqual(hero(f.player).soul_list,[{pos:1,soul_base_id:soul}]);assert.equal(countItem(f.player,soul),0);
    const after=snapshot(f.player);f.call(20909,{hero_id:1});assert.equal(f.last(20909)?.res,0);
    assert.deepEqual(snapshot(f.player),after);assert.deepEqual(snapshot(f.cold()),after);
  });
}

test('all four rune queries return complete lists without attempting a database mutation',t=>{
  const f=fixture(t);embedded(f.player);f.prepare();const before=snapshot(f.player);
  f.repo.saveModule=()=>{assert.fail('A rune query must not write the database');};
  for(const [cmd,args,key]of[[20901,{},'rune_list'],[20902,{},'book_list'],[20911,{page:1,hero_id:1},'rune_list'],[20912,{hero_id:1,pos:1},'soul_list']]as const){
    f.call(cmd,args);assert.ok(Array.isArray(f.last(cmd)?.[key]));assert.deepEqual(snapshot(f.player),before);
  }
});

test('zero negative fractional or nonfinite dissolution counts never consume an item or grant stones',t=>{
  for(const cmd of[17062,17063])for(const number of[0,-1,1.5,NaN,Infinity]){
    const f=fixture(t),s=scenarios.find(s=>s.cmd===cmd)!,args=s.setup(f.player);f.prepare();const before=snapshot(f.player);
    f.call(cmd,{...args,number});assert.equal(f.last(cmd)?.res,0);assert.deepEqual(snapshot(f.player),before);assert.deepEqual(snapshot(f.cold()),before);
  }
});

test('missing partial invalid or overflowing dissolution rewards refuse before consuming materials',t=>{
  const valid={type:'gain',label:'item',base_id:89,num:30};
  for(const cmd of[17062,17063])for(const invalid of[{}, {'0':{...valid,num:0}}, {'0':{...valid,base_id:99999999}},
    {'0':{...valid,label:'unknown'}}, {'0':valid,'1':{base_id:89,num:30}}, {'0':{...valid,num:Number.MAX_SAFE_INTEGER}}]){
    const f=fixture(t),s=scenarios.find(s=>s.cmd===cmd)!,args=s.setup(f.player);f.prepare();const before=snapshot(f.player);
    const adapter:any=Object.create(data);
    adapter.record=(table:string,sheet:string,key:any)=>{const row=data.record<any>(table,sheet,key);
      return table==='comb_data'&&sheet==='12'&&Number(key)===8110101?{...row,return:invalid}:row;};
    adapter.sheet=(table:string,sheet:string)=>{const rows=data.sheet<any>(table,sheet);
      return table==='comb_data'&&sheet==='11'?{...rows,'9003001':{...rows['9003001'],return:invalid}}:rows;};
    f.world.deps.data=adapter;
    f.call(cmd,{...args,number:2});assert.equal(f.last(cmd)?.res,0);assert.deepEqual(snapshot(f.player),before);assert.deepEqual(snapshot(f.cold()),before);
  }
});

test('a notification failure after a durable book activation cannot roll it back or create a second activation',t=>{
  const f=fixture(t);getRuneSave(f.player).runes=[9003001,9003002];f.prepare();
  f.onAck((cmd,value)=>{if(cmd===20910&&value.res===1)throw Error('injected closed socket');});
  assert.doesNotThrow(()=>f.call(20910,{base_id:1}));assert.equal(f.last(20910)?.res,1);
  assert.deepEqual(getRuneSave(f.cold()).books,[1]);f.onAck(undefined);f.call(20910,{base_id:1});
  assert.equal(f.last(20910)?.res,1);assert.deepEqual(getRuneSave(f.cold()).books,[1]);assert.deepEqual(f.logs,[]);
});
