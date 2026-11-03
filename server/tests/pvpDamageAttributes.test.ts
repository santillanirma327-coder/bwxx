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
const unit=(attrs:Record<string,number>,pvpBattle?:boolean)=>({realm:1,pvpBattle,atk:1000,def:0,spellDef:0,dmgCut:0,
  buffs:new Map(),combatAttrs:new Map(Object.entries(attrs).map(([k,v])=>[+k,v]))} as any);
const hit=(a:any,b:any,magic=false)=>calcDamage(a,b,{rate:10000,isMagic:magic},1,false,cfg);

test('PvP damage enhancement and immunity apply in both physical and magical attacks only when both units belong to PvP',()=>{
  for(const magic of[false,true])for(const flags of[[undefined,undefined],[true,undefined],[undefined,true],[false,true],[true,false],[true,true]]){
    assert.equal(hit(unit({'86':500},flags[0]),unit({'87':500},flags[1]),magic),flags.every(v=>v===true)?998:1000);
  }
});

test('PvP modifiers add to ordinary and faction channels, preserve weakness and the total reduction cap, and ignore bad values',()=>{
  const a=unit({'22':1000,'142':300,'86':500},true),b=unit({'23':1000,'143':300,'87':500},true);
  assert.equal(hit(a,b),968);b.buffs.set(11011,{stack:1});assert.equal(hit(a,b),1180);
  b.buffs.clear();b.combatAttrs.set(87,20000);assert.equal(hit(a,b),118);
  assert.equal(hit(unit({'86':NaN},true),unit({'87':Infinity},true)),1000);
  assert.equal(hit(unit({'86':-500},true),unit({'87':-500},true)),1000);
  assert.equal(hit(unit({'22':500}),unit({'23':500})),998,'The same half-point rounding must hold for ordinary channels');
});

function fixture(){
  function player(base:number,id:number,rid:number){
    const h=createHero(base,id,100,1),modules:any={hero:{heroes:[h],next_id:2},formation:{pos:{'1':id}},rune:{runes:[],books:[4,5]}};
    return {rid,name:'PvP fixture',row:{rid,lev:220},get(k:string,init:()=>any){return modules[k]??=init();}, readValidated(k: string, validate: (value: unknown) => void) { validate(modules[k]); return modules[k]; },markDirty(){}} as any;
  }
  const p=player(105010,1,1),other=player(205010,90000,2),deps:any=WORLD_DEPS(data);
  deps.config.newbieProtection={enabled:false};deps.config.battle={damageScale:1,critRateBase:0};
  const world:any={deps},ctx:any={world,session:{world,player:p,send(){}}};
  const ours=ourUnits(ctx,p),foes=ourUnits(ctx,other);
  for(const u of[...ours,...foes]){assert.equal(u.combatAttrs?.get(86),500);assert.equal(u.combatAttrs?.get(87),500);}
  function prepare(){
    for(const[i,u]of[...ours,...foes].entries()){
      u.hp=u.hp_max=1000000;u.atk=1000;u.def=u.spellDef=0;u.speed=i?100:200;u.anger=0;
      u.shield=u.hp_def=0;u.buffs.clear();u.critRateBonus=-10000;u.antiCritBonus=0;u.dmgCut=0;u.talents=battleTalentsOf(data,{base_id:0});
      u.combatAttrs=new Map([[86,500],[87,500]]);
      for(const info of[u.normal_info,u.anger_info])Object.assign(info,{rate:10000,scope:1,pickCount:1,pick:'front',buffId:0,healRate:0,
        healPct:0,drainRate:0,drainPct:0,isHeal:false,selfAnger:0,teamAnger:0,additionalHpPct:0,directHpPct:undefined});
    }
  }
  function run(options:{pvp?:boolean;type?:number;defender?:boolean;direct?:boolean;shield?:number;ignore?:boolean;heal?:boolean;fatigue?:boolean}={}){
    prepare();if(options.direct)ours[0].normal_info.directHpPct=.1;
    if(options.shield)foes[0].hp_def=foes[0].shield=options.shield;
    if(options.ignore){ours[0].silk=silkEffectsOf(data,[{base_id:9070010,pos:11,exattr:[{type:34,value:1072}]}],105010,100);assert.equal(ours[0].silk.ignoreReductionPct,20);}
    if(options.heal){ours[0].hp=500000;ours[0].combatAttrs!.set(86,5000);ours[0].combatAttrs!.set(87,5000);
      Object.assign(ours[0].normal_info,{isHeal:true,healRate:10000,healTarget:'lowest',healCount:1});}
    if(options.fatigue)ours[0].buffs.set(2501,{src:foes[0],left:20,duration:20,autoId:900});
    const record:any=makeBattleRecord(ctx,p,{type:options.type??1,stageId:0,sceneId:101,ourUnits:ours,foeUnits:foes,
      includeArtifacts:false,maxRounds:1,ourHp:{'1':ours[0].hp},...(options.defender?{foePlayer:other}:{}),
      ...(options.pvp!==undefined?{pvp:options.pvp}:{})} as any);
    const plays=record.round_list[0].skill_action_list.flatMap((a:any)=>a.skill_play_list);
    const damage=(group:number)=>plays.filter((p:any)=>p.self_group===group&&p.target_group!==group&&p.skill_id>0)
      .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===2||e.key===3).map((e:any)=>-e.val);
    return {record,damage,plays};
  }
  return {p,other,ours,foes,run};
}

test('real player-versus-player snapshots enable both sides permanent handbook PvP attributes by default',()=>{
  const f=fixture(),r=f.run({defender:true});assert.deepEqual(r.damage(1),[998]);assert.deepEqual(r.damage(2),[998]);
  assert.equal(r.record.our_hp_left['1'],999002);assert.equal(r.record.foe_hp_left['90000'],999002);
});

test('generic record type numbers cannot turn pure PvE into PvP and explicit false overrides a defender snapshot',()=>{
  const f=fixture();for(const type of[1,7,10,20,23,30]){
    const r=f.run({type});assert.deepEqual(r.damage(1),[1000]);assert.deepEqual(r.damage(2),[1000]);
  }
  assert.deepEqual(f.run({defender:true,pvp:false,type:7}).damage(1),[1000]);
});

test('an explicitly marked competitive NPC encounter applies PvP attributes without requiring a fake defender player',()=>{
  const f=fixture(),r=f.run({pvp:true,type:7});assert.deepEqual(r.damage(1),[998]);assert.deepEqual(r.damage(2),[998]);
  assert.equal(r.record.role_list[1].type,1); // It remains an NPC in the wire role list.
});

test('reusing the same unit objects for PvP then PvE then PvP resets mode and never changes their attribute maps or roster',()=>{
  const f=fixture(),saved=structuredClone(f.p.get('hero',()=>({})));
  assert.deepEqual(f.run({defender:true}).damage(1),[998]);assert.deepEqual(f.run().damage(1),[1000]);
  for(const u of[...f.ours,...f.foes])assert.equal((u as any).pvpBattle,false);
  assert.deepEqual(f.run({pvp:true}).damage(1),[998]);
  assert.deepEqual(f.ours[0].combatAttrs,new Map([[86,500],[87,500]]));assert.deepEqual(f.p.get('hero',()=>({})),saved);
});

test('percentage-life direct damage applies PvP once before a real opening shield is consumed',()=>{
  const f=fixture(),r=f.run({pvp:true,direct:true,shield:200});assert.deepEqual(r.damage(1),[998]);
  assert.equal(r.record.role_list[1].hero_list[0].hp_def,200);assert.equal(r.record.foe_hp_left['90000'],999202);assert.equal(f.foes[0].shield,0);
});

test('surprise-attack scales PvP immunity alongside ordinary immunity without mutating the target attribute map',()=>{
  const f=fixture(),r=f.run({pvp:true,ignore:true});assert.deepEqual(r.damage(1),[1008]);
  assert.equal(f.foes[0].combatAttrs?.get(87),500);
});

test('PvP damage attributes do not alter healing or fixed fatigue HP loss',()=>{
  const healing=fixture().run({pvp:true,heal:true});
  const heals=healing.plays.filter((p:any)=>p.self_group===1&&p.target_group===1).flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===5).map((e:any)=>e.val);
  assert.deepEqual(heals,[1000]);
  const fatigue=fixture().run({pvp:true,fatigue:true});
  const ticks=fatigue.record.round_list[0].buff_action_list.flatMap((a:any)=>a.buff_play_list)
    .filter((p:any)=>p.buff_id===2501&&p.action_type===2).flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===27).map((e:any)=>e.val);
  assert.deepEqual(ticks,[-1600]);
});
