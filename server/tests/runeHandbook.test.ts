import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HeroModule, createHero, getHeroes } from '../src/game/modules/hero.ts';
import { computeFightCapacity } from '../src/game/modules/role.ts';
import { ourUnits } from '../src/game/services/battle.ts';
import { runeFcBonusOf } from '../src/game/services/fighting.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: TestContext, count=1) {
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
  const account=repo.findOrCreateAccount({account:'rune-book-attributes',zoneId:1});
  const player=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'Rune books',career:0,sex:1,realm:0,lev:220,gold:0}));
  const heroes=[105010,205010,305010].slice(0,count).map((base,id)=>createHero(base,id+1,100,1));
  player.set('hero',{heroes,next_id:10,max_num:100,buy_count:0});
  player.set('formation',{pos:Object.fromEntries(heroes.map(h=>[h.id,h.id]))});
  player.set('rune',{runes:[9003001,9003002],books:[]});
  const snapshot=(p=player)=>{
    const deps:any=WORLD_DEPS(data);deps.config.newbieProtection={enabled:false};
    const world:any={deps},ctx:any={world,session:{world,player:p,send(){}}};
    const proto=getHeroes(p).heroes.map(h=>new HeroModule().heroToProto(h,data,p));
    return {proto,units:ourUnits(ctx,p),fc:computeFightCapacity(p,data)};
  };
  const activate=(books:unknown)=>player.set('rune',{runes:[9003001,9003002],books});
  const attrs=(hero:any)=>new Map<number,number>(hero.attr_list.map((a:any)=>[a.key,a.value]));
  return {repo,player,heroes,snapshot,activate,attrs};
}

test('activated rune handbook adds its configured attributes and power to hero panels, role FC and battle snapshots',t=>{
  const f=fixture(t),before=f.snapshot();f.activate([1]);const after=f.snapshot();
  const a=f.attrs(before.proto[0]),b=f.attrs(after.proto[0]);
  assert.equal(b.get(11)!-a.get(11)!,20000);assert.equal(b.get(13)!-a.get(13)!,2000);
  assert.equal(after.units[0].hp_max-before.units[0].hp_max,20000);assert.equal(after.units[0].atk-before.units[0].atk,2000);
  assert.equal(Number(after.proto[0].fc)-Number(before.proto[0].fc),21000);
  assert.equal(after.fc-before.fc,21000);assert.equal(after.fc,Number(after.proto[0].fc));
});

test('rune handbook is player-wide for deployed and bench heroes while role FC sums only deployed heroes',t=>{
  const f=fixture(t,3);f.player.set('formation',{pos:{'1':1,'2':2}});
  const before=f.snapshot();f.activate([1]);const after=f.snapshot();
  assert.equal(after.units.length,2);assert.equal(after.fc-before.fc,42000);
  for(let i=0;i<3;i++)assert.equal(Number(after.proto[i].fc)-Number(before.proto[i].fc),21000);
  for(let i=0;i<2;i++){assert.equal(after.units[i].hp_max-before.units[i].hp_max,20000);assert.equal(after.units[i].atk-before.units[i].atk,2000);}
});

test('rune handbook activation is permanent and independent of wearing or later rune ownership',t=>{
  const f=fixture(t),before=f.snapshot();f.player.set('rune',{runes:[],books:[1]});const after=f.snapshot();
  assert.equal(f.heroes[0].rune_id,0);assert.equal(after.fc-before.fc,21000);
  assert.equal(after.units[0].atk-before.units[0].atk,2000);
});

test('duplicate or invalid saved rune handbook IDs cannot multiply bonuses or mutate the saved list',t=>{
  const f=fixture(t),before=f.snapshot();const ids:any[]=[1,'1',1,999,-1,1.5,{},null,true,[2]];
  f.activate(ids);const stored=structuredClone(f.player.get<any>('rune',()=>({}))),after=f.snapshot();
  assert.equal(after.fc-before.fc,21000);assert.deepEqual(f.player.get<any>('rune',()=>({})),stored);
});

test('missing or malformed legacy rune book state grants no effects and remains untouched',t=>{
  const f=fixture(t),before=f.snapshot();
  for(const save of[null,{},[],{books:'1'},{books:{}},{books:[true,[1]]}]) {
    f.player.set('rune',structuredClone(save));const after=f.snapshot();
    assert.equal(after.fc,before.fc);assert.equal(after.units[0].atk,before.units[0].atk);
    assert.deepEqual(f.player.get('rune',()=>({})),save);
  }
});

test('unactivated rune ownership and wearing never grant handbook power; rune and soul fixed power remain separate',()=>{
  assert.equal(runeFcBonusOf(data,{rune_id:9003001,soul_list:[]}),120000);
  assert.equal(runeFcBonusOf(data,{rune_id:9003001,soul_list:[{pos:1,soul_base_id:8110101}]}),135000);
});

test('multiple activated rune handbooks preserve configured PvP attributes in panel and combat maps without duplicate power',t=>{
  const f=fixture(t),before=f.snapshot();f.activate([4,5,4]);const after=f.snapshot(),attrs=f.attrs(after.proto[0]);
  assert.equal(attrs.get(86),500);assert.equal(attrs.get(87),500);
  assert.equal(after.units[0].combatAttrs?.get(86),500);assert.equal(after.units[0].combatAttrs?.get(87),500);
  assert.equal(after.fc-before.fc,106000);
});

test('activated rune handbook effects survive a real saved-module reload',t=>{
  const f=fixture(t);f.activate([1]);const expected=f.snapshot();assert.equal(f.player.flush(true),true);
  const cold=new Player(f.repo,f.repo.getRole(f.player.rid)!);const actual=f.snapshot(cold);
  assert.equal(actual.fc,expected.fc);assert.deepEqual(actual.proto,expected.proto);
  assert.equal(actual.units[0].hp_max,expected.units[0].hp_max);assert.equal(actual.units[0].atk,expected.units[0].atk);
});
