import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HeroModule, createHero, getHeroes } from '../src/game/modules/hero.ts';
import { computeFightCapacity } from '../src/game/modules/role.ts';
import { calcDamage, ourUnits } from '../src/game/services/battle.ts';
import { heroAttrs, runeFcBonusOf } from '../src/game/services/fighting.ts';
import { DEFAULT_BATTLE_CONFIG } from '../src/core/battleConfig.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data=new GameData('data/config');
function fixture(t: TestContext) {
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
  const account=repo.findOrCreateAccount({account:'rune-equipped-attributes',zoneId:1});
  const player=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'Rune equipment',career:0,sex:1,realm:0,lev:220,gold:0}));
  const heroes=[105010,205010].map((base,i)=>createHero(base,i+1,100,1));
  player.set('hero',{heroes,next_id:3,max_num:100,buy_count:0});player.set('formation',{pos:{'1':1}});
  player.set('rune',{runes:[9003001,9003003,9003004],books:[]});
  function snapshot(p=player) {
    const deps:any=WORLD_DEPS(data);deps.config.newbieProtection={enabled:false};
    const world:any={deps},ctx:any={world,session:{world,player:p,send(){}}};
    const proto=getHeroes(p).heroes.map(h=>new HeroModule().heroToProto(h,data,p));
    return {proto,units:ourUnits(ctx,p),fc:computeFightCapacity(p,data)};
  }
  const attrs=(p:any)=>new Map<number,number>(p.attr_list.map((a:any)=>[a.key,a.value]));
  return {repo,player,heroes,snapshot,attrs};
}

test('wearing a real defense rune changes both defenses, panel FC and the same battle snapshot without activating its book',t=>{
  const f=fixture(t),before=f.snapshot();f.heroes[0].rune_id=9003001;const after=f.snapshot();
  const old=f.attrs(before.proto[0]),current=f.attrs(after.proto[0]);
  assert.equal(current.get(54),600);
  for(const key of[29,30])assert.equal(current.get(key),Math.ceil(old.get(key)!*1.06));
  assert.equal(after.units[0].def,current.get(29));assert.equal(after.units[0].spellDef,current.get(30));
  assert.equal(after.fc-before.fc,120000+3*(current.get(29)!-old.get(29)!+current.get(30)!-old.get(30)!));
  assert.equal(after.fc,after.proto[0].fc);assert.deepEqual(after.proto[1],before.proto[1]);
  assert.deepEqual(f.player.get<any>('rune',()=>({})).books,[]);
});

test('all 24 configured rune attributes reach the wearer and apply percentage HP, attack or both defenses once',t=>{
  const f=fixture(t),before=f.snapshot(),old=f.attrs(before.proto[0]);
  for(const row of data.records<any>('hero_rune_data','2')){
    f.heroes[0].rune_id=row.rune_id;const after=f.snapshot(),a=f.attrs(after.proto[0]),raw=row.attr;
    for(const[k,v]of Object.entries(raw))assert.equal(a.get(+k),(old.get(+k)??0)+Number(v),row.name+':'+k);
    for(const[key,percent]of[[11,51],[13,53],[29,54],[30,54]]){
      assert.equal(a.get(key),Math.ceil(old.get(key)!*(1+Number(raw[percent]??0)/10000)),row.name+':'+key);
    }
    assert.equal(after.units[0].atk,a.get(13));assert.equal(after.fc,after.proto[0].fc);
  }
});

test('soul percentages add to general rune defense while physical and magical defense remain separate',t=>{
  const f=fixture(t),before=f.snapshot(),old=f.attrs(before.proto[0]);f.heroes[0].rune_id=9003001;
  f.heroes[0].soul_list=[{pos:2,soul_base_id:8110301},{pos:3,soul_base_id:8120301}];
  const after=f.snapshot(),a=f.attrs(after.proto[0]);
  assert.equal(a.get(27),300);assert.equal(a.get(28),300);assert.equal(a.get(54),600);
  assert.equal(a.get(29),Math.ceil(old.get(29)!*1.09));assert.equal(a.get(30),Math.ceil(old.get(30)!*1.09));
  f.heroes[0].soul_list.pop();const onlyMagic=f.attrs(f.snapshot().proto[0]);
  assert.equal(onlyMagic.get(29),Math.ceil(old.get(29)!*1.06));assert.equal(onlyMagic.get(30),Math.ceil(old.get(30)!*1.09));
});

test('all 220 configured souls enter the wildcard slot with their flat stats, percentages and fixed power exactly once',t=>{
  const f=fixture(t),old=f.attrs(f.snapshot().proto[0]);f.heroes[0].rune_id=9004001;
  const rows=data.records<any>('hero_rune_data','5');assert.equal(rows.length,220);
  for(const row of rows){
    f.heroes[0].soul_list=[{pos:1,soul_base_id:row.soul_id}];const after=f.snapshot(),a=f.attrs(after.proto[0]);
    const combined:Record<string,number>={'22':600,'54':600};
    for(const[k,v]of Object.entries(row.attr))combined[k]=(combined[k]??0)+Number(v);
    for(const[k,v]of Object.entries(combined))if(![11,13,29,30].includes(+k))assert.equal(a.get(+k),(old.get(+k)??0)+v,row.name+':'+k);
    for(const[key,percent]of[[11,51],[13,53],[29,27],[30,28]]){
      const pct=(combined[percent]??0)+([29,30].includes(key)?600:0);
      assert.equal(a.get(key),Math.ceil((old.get(key)!+(combined[key]??0))*(1+pct/10000)),row.name+':'+key);
    }
    assert.equal(runeFcBonusOf(data,f.heroes[0]),240000+row.power,row.name);
    assert.equal(after.fc,after.proto[0].fc,row.name);
  }
});

test('flat red soul stats enter before percentage scaling and retain their realm attributes',t=>{
  const f=fixture(t),before=f.snapshot(),old=f.attrs(before.proto[0]);f.heroes[0].rune_id=9004001;
  f.heroes[0].soul_list=[{pos:1,soul_base_id:8210401},{pos:2,soul_base_id:8210201},{pos:3,soul_base_id:8220201}];
  const after=f.snapshot(),a=f.attrs(after.proto[0]);
  assert.equal(a.get(13),old.get(13)!+6000);assert.equal(a.get(142),300);assert.equal(a.get(22),600);
  assert.equal(a.get(29),Math.ceil((old.get(29)!+6000)*1.09));assert.equal(a.get(30),Math.ceil((old.get(30)!+6000)*1.09));
  assert.equal(after.fc,after.proto[0].fc);
});

test('soul HP and attack percentages combine additively with the equipped rune percentage',t=>{
  const f=fixture(t),before=f.snapshot(),old=f.attrs(before.proto[0]);
  f.heroes[0].rune_id=9003004; // attack +6%, slots Wei/Wu/Qun
  f.heroes[0].soul_list=[{pos:3,soul_base_id:8240201},{pos:2,soul_base_id:8230201}];
  const a=f.attrs(f.snapshot().proto[0]);
  assert.equal(a.get(13),Math.ceil((old.get(13)!+6000)*1.09));
  assert.equal(a.get(11),Math.ceil((old.get(11)!+60000)*1.03));
});

test('general and separate defense percentage attributes already supplied by other systems share the final defense formula',()=>{
  const hero=createHero(105010,1,100,1),base=data.record<any>('hero_data','heroBase',105010)!;
  const before=heroAttrs(data,hero,base),after=heroAttrs(data,{...hero,extraFlat:{'27':100,'28':200,'54':600}},base);
  assert.equal(after.get(29),Math.ceil(before.get(29)!*1.07));assert.equal(after.get(30),Math.ceil(before.get(30)!*1.08));
  assert.equal(after.get(27),100);assert.equal(after.get(28),200);assert.equal(after.get(54),600);
});

test('invalid slots, repeated positions/groups, wrong realms and malformed legacy values cannot multiply attributes or fixed power',t=>{
  const f=fixture(t);const h=f.heroes[0];h.rune_id=9003001;
  const souls:any[]=[null,{},[1],{pos:1,soul_base_id:999},{pos:0,soul_base_id:8110101},
    {pos:1,soul_base_id:8110101},{pos:1,soul_base_id:8110301},{pos:2,soul_base_id:8110102},
    {pos:2,soul_base_id:8120101},{pos:4,soul_base_id:8120101},{pos:true,soul_base_id:8110301},
    {pos:3,soul_base_id:8120101}];
  h.soul_list=souls;const stored=structuredClone(h),result=f.snapshot(),a=f.attrs(result.proto[0]);
  assert.equal(a.get(142),300);assert.equal(a.get(144),300);assert.equal(a.get(28)??0,0);
  assert.equal(runeFcBonusOf(data,h),150000);assert.deepEqual(h,stored);
});

test('soul attributes and power require a configured worn rune; ownership and orphaned legacy soul lists grant neither',t=>{
  const f=fixture(t),before=f.snapshot();f.heroes[0].soul_list=[{pos:1,soul_base_id:8210401}];
  for(const bad of[0,999,-1,1.5,true,[9003001],{}]){
    f.heroes[0].rune_id=bad as any;const after=f.snapshot();
    assert.deepEqual(after.proto[0].attr_list,before.proto[0].attr_list);assert.equal(after.fc,before.fc);
    assert.deepEqual(after.units[0].combatAttrs,before.units[0].combatAttrs);assert.equal(runeFcBonusOf(data,f.heroes[0]),0);
  }
});

test('string IDs and slots from old saves remain compatible without mutating the stored types',t=>{
  const f=fixture(t),h=f.heroes[0];h.rune_id='9003001' as any;h.soul_list=[{pos:'2',soul_base_id:'8110301'}] as any;
  const saved=structuredClone(h),a=f.attrs(f.snapshot().proto[0]);
  assert.equal(a.get(28),300);assert.equal(runeFcBonusOf(data,h),135000);assert.deepEqual(h,saved);
});

test('both defense increases reduce real physical and magical damage, and unequipping restores the original result',t=>{
  const f=fixture(t),before=f.snapshot().units[0];f.heroes[0].rune_id=9003001;const after=f.snapshot().units[0];
  const attacker={...before,atk:100000,combatAttrs:new Map(),challengeDamageTaken:undefined};
  const cfg={...DEFAULT_BATTLE_CONFIG,damageScale:1,defenseReductionPerPoint:0.0001};
  for(const isMagic of[false,true]){
    const damage=(u:any)=>calcDamage(attacker,u,{rate:10000,isMagic},1,false,cfg);
    assert.ok(damage(after)<damage(before));
    assert.equal(damage(after),Math.round(100000*(1-(isMagic?after.spellDef!:after.def)*0.0001)));
    f.heroes[0].rune_id=0;assert.equal(damage(f.snapshot().units[0]),damage(before));
  }
});

test('equipped rune and soul attribute/FC changes persist across a real module reload',t=>{
  const f=fixture(t);f.heroes[0].rune_id=9004001;f.heroes[0].soul_list=[{pos:1,soul_base_id:8210401}];
  f.player.markDirty('hero');const expected=f.snapshot();assert.equal(f.player.flush(true),true);
  const actual=f.snapshot(new Player(f.repo,f.repo.getRole(f.player.rid)!));
  assert.deepEqual(actual.proto,expected.proto);assert.equal(actual.fc,expected.fc);
  assert.equal(actual.units[0].atk,expected.units[0].atk);assert.deepEqual(actual.units[0].combatAttrs,expected.units[0].combatAttrs);
});
