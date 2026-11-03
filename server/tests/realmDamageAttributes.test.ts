import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { calcDamage, makeBattleRecord, ourUnits } from '../src/game/services/battle.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { silkEffectsOf } from '../src/game/services/jinnangSkills.ts';
import { DEFAULT_BATTLE_CONFIG } from '../src/core/battleConfig.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data=new GameData('data/config'),cfg={...DEFAULT_BATTLE_CONFIG,damageScale:1};
const unit=(realm:number,attrs:Record<string,number>={})=>({realm,atk:1000,def:0,spellDef:0,dmgCut:0,buffs:new Map(),
  combatAttrs:new Map(Object.entries(attrs).map(([k,v])=>[+k,v]))} as any);
const hit=(a:any,b:any,magic=false,crit=false)=>calcDamage(a,b,{rate:10000,isMagic:magic},1,crit,cfg);

test('all 16 faction pairs use the target faction for kill and the attacker faction for resistance, in physical and magical hits',()=>{
  const kill={'142':1000,'144':2000,'146':3000,'148':4000},resist={'143':500,'145':1000,'147':1500,'149':2000};
  for(let source=1;source<=4;source++)for(let target=1;target<=4;target++)for(const magic of[false,true]){
    assert.equal(hit(unit(source,kill),unit(target,resist),magic),Math.round(1000*(1+target*.1)*(1-source*.05)),`${source}->${target}, magic=${magic}`);
  }
});

test('unlisted demon/neutral/invalid factions never borrow a normal faction key, while the opposite valid axis still works',()=>{
  for(const realm of[0,5,6,-1,1.5,NaN]){
    assert.equal(hit(unit(1,{'142':1000,'144':2000,'146':3000,'148':4000}),unit(realm)),1000);
    assert.equal(hit(unit(realm),unit(1,{'143':500,'145':1000,'147':1500,'149':2000})),1000);
    assert.equal(hit(unit(realm,{'142':1000}),unit(1)),1100);
    assert.equal(hit(unit(1),unit(realm,{'143':500})),950);
    assert.equal(hit(unit(1,{'0':99999}),unit(realm,{'0':99999})),1000);
  }
});

test('faction modifiers add within the existing enhancement/reduction channels and retain the reduction cap and weakness timing',()=>{
  const a=unit(1,{'22':2000,'142':1000}),b=unit(1,{'23':1000,'143':2000});b.dmgCut=.05;
  assert.equal(hit(a,b),845);b.buffs.set(11011,{stack:1});assert.equal(hit(a,b),1079);
  b.buffs.clear();b.combatAttrs.set(143,20000);assert.equal(hit(a,b),130);
  assert.equal(hit(unit(1,{'142':NaN}),unit(1,{'143':Infinity})),1000);
  assert.equal(hit(unit(1,{'142':-1000}),unit(1,{'143':-1000})),1000);
});

test('faction modifiers preserve defense selection, critical multiplier and the final minimum-damage clamp',()=>{
  const a=unit(2,{'142':300,'18':1000}),b=unit(1,{'145':300,'70':500});b.def=100;b.spellDef=200;
  assert.equal(hit(a,b,false,true),Math.round(900*1.55*1.03*.97));
  assert.equal(hit(a,b,true,true),Math.round(800*1.55*1.03*.97));
  a.atk=0;assert.equal(hit(a,b),1);
});

function recorded(opts:{direct?:boolean;shield?:number;ignore?:boolean;healing?:boolean}={}){
  const h=createHero(105010,1,100,1),f=createHero(205010,90000,100,1);
  h.rune_id=f.rune_id=9003001;h.soul_list=[{pos:3,soul_base_id:8120101}];f.soul_list=[{pos:2,soul_base_id:8110201}];
  const playerOf=(hero:any,rid:number)=>{const modules:any={hero:{heroes:[hero],next_id:2},formation:{pos:{'1':hero.id}}};
    return {rid,name:'Faction fixture',row:{rid,lev:220},get(k:string,init:()=>any){return modules[k]??=init();}, readValidated(k: string, validate: (value: unknown) => void) { validate(modules[k]); return modules[k]; },markDirty(){}} as any;};
  const p=playerOf(h,1),other=playerOf(f,2),deps:any=WORLD_DEPS(data);
  deps.config.newbieProtection={enabled:false};deps.config.battle={damageScale:1,critRateBase:0};
  const world:any={deps},ctx:any={world,session:{world,player:p,send(){}}};
  const ours=ourUnits(ctx,p),foes=ourUnits(ctx,other);
  assert.equal(ours[0].combatAttrs?.get(144),300);assert.equal(foes[0].combatAttrs?.get(143),300);
  for(const[i,u]of[...ours,...foes].entries()){
    u.hp=u.hp_max=1000000;u.atk=1000;u.def=u.spellDef=0;u.speed=i?100:200;u.anger=0;
    u.critRateBonus=-10000;u.antiCritBonus=0;u.dmgCut=0;u.talents=battleTalentsOf(data,{base_id:0});
    u.combatAttrs=new Map([...u.combatAttrs!].filter(([key])=>key>=142&&key<=149));
    for(const info of[u.normal_info,u.anger_info])Object.assign(info,{rate:10000,scope:1,pickCount:1,pick:'front',buffId:0,
      healRate:0,healPct:0,drainRate:0,drainPct:0,isHeal:false,selfAnger:0,teamAnger:0,additionalHpPct:0,directHpPct:undefined});
  }
  if(opts.direct)ours[0].normal_info.directHpPct=.1;
  if(opts.shield)foes[0].hp_def=foes[0].shield=opts.shield;
  if(opts.ignore){
    ours[0].silk=silkEffectsOf(data,[{base_id:9070010,pos:11,exattr:[{type:34,value:1072}]}],105010,100);
    assert.equal(ours[0].silk.ignoreReductionPct,20);foes[0].combatAttrs!.set(23,2000);
  }
  if(opts.healing){
    // Match the healer's own Wei faction so accidental damage-factor reuse
    // would visibly change this self heal, rather than multiplying by one.
    ours[0].combatAttrs!.set(142,5000);ours[0].combatAttrs!.set(143,2000);
    ours[0].hp=500000;Object.assign(ours[0].normal_info,{isHeal:true,healRate:10000,healTarget:'lowest',healCount:1});
  }
  const before=structuredClone(foes[0].combatAttrs),record:any=makeBattleRecord(ctx,p,{type:1,stageId:0,sceneId:101,
    ourUnits:ours,foeUnits:foes,includeArtifacts:false,maxRounds:1,ourHp:{'1':ours[0].hp}});
  const plays=record.round_list[0].skill_action_list.flatMap((a:any)=>a.skill_play_list);
  const damage=(group:number)=>plays.filter((p:any)=>p.self_group===group&&p.target_group!==group&&p.skill_id>0)
    .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===2||e.key===3).map((e:any)=>-e.val);
  return {record,damage,ours,foes,before,plays};
}

test('real worn Shu-kill and Wei-resistance souls change actual attack damage in PvE without leaking to the reverse attack',()=>{
  const f=recorded();assert.deepEqual(f.damage(1),[999]);assert.deepEqual(f.damage(2),[1000]);
  assert.equal(f.record.foe_hp_left['90000'],999001);assert.deepEqual(f.foes[0].combatAttrs,f.before);
});

test('direct percentage-life damage uses faction attributes exactly once before real shield absorption',()=>{
  // Wire damage includes the shield portion; the HP ledger only loses 799.
  const f=recorded({direct:true,shield:200});assert.deepEqual(f.damage(1),[999]);
  assert.equal(f.record.role_list[1].hero_list[0].hp_def,200);
  assert.equal(f.foes[0].shield,0);assert.equal(f.record.foe_hp_left['90000'],999201);
});

test('existing surprise-attack ignores only its ordinary reduction channel and leaves the separate faction resistance intact',()=>{
  const f=recorded({ignore:true});assert.deepEqual(f.damage(1),[834]);
  assert.equal(f.foes[0].combatAttrs?.get(23),2000);assert.equal(f.foes[0].combatAttrs?.get(143),300);
});

test('faction kill and resistance attributes do not multiply healing actions',()=>{
  const f=recorded({healing:true});const heals=f.plays.filter((p:any)=>p.self_group===1&&p.target_group===1)
    .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===5).map((e:any)=>e.val);
  assert.deepEqual(heals,[1000]);assert.equal(f.record.our_hp_left['1'],500000);
});
