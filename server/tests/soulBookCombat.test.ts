import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs, parseSkillForTest } from '../src/game/services/battle.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { silkEffectsOf } from '../src/game/services/jinnangSkills.ts';
import { soulBookEffectsOf } from '../src/game/services/soulBookCombat.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const saved = (step=1) => ({ groups: { 1: {souls:{},skills:{2:step}}, 2: {souls:{},skills:{4:step}},
  3: {souls:{},skills:{6:step}}, 4: {souls:{},skills:{7:step,8:step}} }, collections:[],resetAt:{} });
function fixture(prepare:(ours:any[],foes:any[])=>void=()=>{}, opts:{ours?:number;foes?:number;rounds?:number;save?:any}={}) {
  const modules:any={hero:{heroes:Array.from({length:opts.ours??1},(_,i)=>createHero(105010,i+1,1,1)),next_id:10},
    formation:{pos:Object.fromEntries(Array.from({length:opts.ours??1},(_,i)=>[i+1,i+1]))},soulBook:opts.save};
  const player:any={rid:1,row:{rid:1,lev:220},name:'Book combat',read(k:string){return modules[k]},
    get(k:string,init:()=>any){return modules[k]??=init()}, readValidated(k: string, validate: (value: unknown) => void) { validate(modules[k]); return modules[k]; },markDirty(){}};
  const deps:any=WORLD_DEPS(data);deps.config.newbieProtection={enabled:false};deps.config.battle={damageScale:1,critRateBase:0};
  const world:any={deps},ctx:any={world,session:{world,player,send(){}}};
  const ours=ourUnits(ctx,player),foes=enemyUnitsFromBriefs(ctx,Array.from({length:opts.foes??1},(_,i)=>({base_id:105010,lev:1,star:1,pos:i+1})),0,0,0,{enabled:false});
  for(const u of [...ours,...foes]) {
    u.hp=u.hp_max=100000;u.atk=1000;u.def=u.spellDef=0;u.anger=0;u.speed=ours.includes(u)?200:100;
    u.critRateBonus=-10000;u.antiCritBonus=0;u.dmgCut=0;u.combatAttrs=new Map();u.talents=battleTalentsOf(data,{base_id:0});u.silk=silkEffectsOf(data,[]);
    u.normal_info=parseSkillForTest();u.anger_info=parseSkillForTest();
    for(const info of [u.normal_info,u.anger_info])Object.assign(info,{rate:10000,scope:1,pickCount:1,pickBy:'front',buffId:0,
      healRate:0,healPct:0,drainRate:0,drainPct:0,isHeal:false,selfAnger:0,teamAnger:0,additionalHpPct:0,directHpPct:undefined,targetAngerDown:0});
  }
  prepare(ours,foes);
  const rec:any=makeBattleRecord(ctx,player,{type:1,stageId:0,sceneId:101,ourUnits:ours,foeUnits:foes,includeArtifacts:false,
    maxRounds:opts.rounds??1,ourHp:Object.fromEntries(ours.map(u=>[u.id,u.hp]))});
  const plays=rec.round_list.flatMap((r:any)=>r.skill_action_list.flatMap((a:any)=>a.skill_play_list));
  const buffs=rec.round_list.flatMap((r:any)=>r.buff_action_list.flatMap((a:any)=>a.buff_play_list));
  return {rec,ours,foes,plays,buffs};
}
const damage=(f:ReturnType<typeof fixture>,group=1)=>f.rec.hero_stat.filter((s:any)=>s.group===group).reduce((n:number,s:any)=>n+s.total_dmg,0);
const shield=(u:any,amount:number)=>{u.shield=amount;u.buffs.set(1001,{src:u,left:99,duration:99,roundEnd:Number.MAX_SAFE_INTEGER,autoId:10000+u.id,shieldLeft:amount})};

test('all twenty original combat descriptions decode their actual four tiers',()=>{
  const expected=[[15,5,20,15,20,5,9,6,3,40],[20,10,25,20,20,10,12,8,5,60],
    [30,15,30,30,20,15,15,10,7,80],[40,20,40,40,25,20,21,14,9,100]];
  for(let step=1;step<=4;step++)assert.deepEqual(Object.values(soulBookEffectsOf(data,{read:()=>saved(step)} as any)),expected[step-1]);
});
test('only canonical valid saves grant effects, and real deployed units receive the shared book once',()=>{
  assert.deepEqual(soulBookEffectsOf(data,{read:()=>({groups:{1:{skills:{4:4,2:99,'02':4}},4:{skills:{7:1.5}}}})} as any),{});
  const f=fixture(()=>{},{save:saved(2),ours:3});for(const u of f.ours)assert.deepEqual(u.soulBook,soulBookEffectsOf(data,{read:()=>saved(2)} as any));
  assert.deepEqual(f.foes.map(u=>u.soulBook),[undefined]);
});
test('natural HP damage compares anger before spending and splits output HP among all targets',()=>{
  const f=fixture((a,b)=>{a[0].anger=4;a[0].soulBook={naturalHpOutput:9,naturalHpOther:6};a[0].anger_info.scope=6;b[0].anger=4;b[1].anger=9},{foes:2});
  assert.equal(damage(f),11000);for(const b of f.foes)assert.equal(f.rec.foe_hp_left[b.id],94500);
});
test('first target anger gate uses its value before skill anger suppression',()=>{
  const f=fixture((a,b)=>{a[0].anger=4;a[0].soulBook={naturalHpOutput:9};a[0].talents!.tacticsHighestAngerDown=5;b[0].anger=5});
  assert.equal(damage(f),1000);
});
test('non-output HP percentage, ordinary attacks and again-cast skills remain distinct',()=>{
  const other=fixture(a=>{a[0].base_id=105060;a[0].anger=4;a[0].soulBook={naturalHpOutput:9,naturalHpOther:6}});assert.equal(damage(other),7000);
  const normal=fixture(a=>{a[0].soulBook={naturalHpOutput:9,naturalHpOther:6}});assert.equal(damage(normal),1000);
  const repeat=fixture(a=>{a[0].anger=4;a[0].soulBook={naturalHpOutput:9};a[0].talents!.repeatSkill={chance:100,rate:100,onKill:false,isMagic:false}});
  assert.equal(repeat.plays.filter((p:any)=>p.self_group===1&&p.skill_id===repeat.ours[0].anger_skill).length,2);
  assert.equal(damage(repeat),11000);
});
test('HP immunity, indirect cut and restraint affect natural book damage without consuming barriers',()=>{
  const immune=fixture((a,b)=>{a[0].anger=4;a[0].soulBook={naturalHpOutput:9};b[0].talents!.runeDungeon={lifeDamageImmune:true}});assert.equal(damage(immune),1000);
  const cut=fixture((a,b)=>{a[0].anger=4;a[0].soulBook={naturalHpOutput:9};b[0].silk.indirectCutPct=50;shield(b[0],20000)});
  assert.equal(damage(cut),4500);assert.equal(cut.foes[0].shield,19000);assert.equal(cut.rec.foe_hp_left[cut.foes[0].id],95500);
  const restraint=fixture(a=>{a[0].anger=4;a[0].soulBook={naturalHpOutput:9};a[0].buffs.set(10701,{src:a[0],left:9,duration:9})});assert.equal(damage(restraint),1000);
});
test('hit reduction cuts only direct damage while retaliatory shield follows the completed hit',()=>{
  const f=fixture((a,b)=>{a[0].anger=4;a[0].soulBook={naturalHpOutput:9};b[0].soulBook={hitCutChance:100,hitCut:40,hitBarrierChance:100,hitBarrier:5}});
  assert.equal(damage(f),9600);assert.equal(f.rec.foe_hp_left[f.foes[0].id],90400);assert.equal(f.foes[0].shield,5000);
  assert.equal(f.buffs.filter((p:any)=>p.target_group===2&&p.buff_id===1001&&p.action_type===1).length,1);
});
test('retaliatory barriers add to existing balance without reboosting old shield and respect the total cap',()=>{
  const f=fixture((a,b)=>{shield(b[0],20000);b[0].soulBook={hitBarrierChance:100,hitBarrier:5};b[0].talents!.tacticsBarrierBoostPct=100});
  assert.equal(f.foes[0].shield,29000);
  const cap=fixture((a,b)=>{shield(b[0],99000);b[0].soulBook={hitBarrierChance:100,hitBarrier:20}});assert.equal(cap.foes[0].shield,100000);
});
test('dead and dodging targets gain no retaliatory barrier',()=>{
  const dead=fixture((a,b)=>{a[0].atk=200000;b[0].soulBook={hitBarrierChance:100,hitBarrier:5}});assert.equal(dead.foes[0].shield,0);
  const miss=fixture((a,b)=>{b[0].soulBook={hitBarrierChance:100,hitBarrier:5};b[0].combatAttrs.set(79,10000)});
  assert.ok(miss.plays.some((p:any)=>p.target_group===2&&p.target_change_effs.some((e:any)=>e.key===1)));
  assert.equal(miss.foes[0].shield,0);
});
test('one ally death heals and shields each survivor once, using survivor max HP',()=>{
  const f=fixture((a,b)=>{for(const u of a)u.soulBook={deathHeal:15,deathBarrier:5};a[0].hp=1000;
    a[1].hp=30000;a[2].hp=60000;a[2].hp_max=200000;b[0].speed=300;b[0].atk=2000},{ours:3});
  assert.equal(f.ours[1].healed,15000);assert.equal(f.ours[2].healed,30000);assert.equal(f.ours[1].shield,5000);assert.equal(f.ours[2].shield,10000);
  assert.equal(f.buffs.filter((p:any)=>p.buff_id===1001&&p.action_type===1).length,2);
});
test('death healing respects prohibition while the independent shield still applies',()=>{
  const f=fixture((a,b)=>{for(const u of a)u.soulBook={deathHeal:15,deathBarrier:5};a[0].hp=1000;a[1].hp=30000;a[1].buffs.set(201,{src:b[0],left:9,duration:9,silkHealBlock:true});b[0].speed=300;b[0].atk=2000},{ours:2});
  assert.equal(f.ours[1].healed,0);assert.equal(f.ours[1].shield,5000);
});
test('tank skill barrier selects unique allies by hit count and uses caster max HP',()=>{
  const f=fixture(a=>{a[0].base_id=105060;a[0].anger=4;a[0].soulBook={skillBarrier:3};a[0].anger_info.scope=6;a[0].hp_max=200000},{ours:3,foes:2});
  const grants=f.buffs.filter((p:any)=>p.buff_id===1001&&p.action_type===1);assert.equal(grants.length,2);assert.equal(new Set(grants.map((p:any)=>p.target_id)).size,2);
  assert.deepEqual(grants.map((p:any)=>p.target_change_effs.find((e:any)=>e.key===44).val),[6000,6000]);
});
test('healing support casts grant barriers but output and control careers cannot grant skill-seven barriers',()=>{
  const f=fixture(a=>{a[0].base_id=104020;a[0].anger=4;a[0].hp=50000;a[0].soulBook={skillBarrier:3};Object.assign(a[0].anger_info,{isHeal:true,healRate:10000,healTarget:'lowest',healCount:1})});
  assert.equal(f.ours[0].healed,1000);assert.ok(f.buffs.some((p:any)=>p.buff_id===1001&&p.action_type===1));
  for(const id of [105010,105070])assert.equal(fixture(a=>{a[0].base_id=id;a[0].anger=4;a[0].soulBook={skillBarrier:3}}).buffs.filter((p:any)=>p.buff_id===1001).length,0);
});
test('skill-seven barrier triggers once per round across repeats and refreshes its allowance next round',()=>{
  const f=fixture(a=>{a[0].base_id=105060;a[0].anger=8;a[0].soulBook={skillBarrier:3};a[0].talents!.repeatSkill={chance:100,rate:100,onKill:false,isMagic:false}},{rounds:2});
  assert.equal(f.buffs.filter((p:any)=>p.buff_id===1001&&p.action_type===1).length,2);assert.equal(f.ours[0].soulBarrierRound,2);
});
test('output/control skill strikes use ATK, hit enemies only and trigger once across repeats',()=>{
  for(const id of [105010,105070]){
    const f=fixture(a=>{a[0].base_id=id;a[0].anger=4;a[0].soulBook={skillStrike:40};a[0].anger_info.scope=6;a[0].talents!.repeatSkill={chance:100,rate:100,onKill:false,isMagic:false}},{foes:2});
    assert.equal(damage(f),3800);assert.equal(f.ours[0].soulStrikeRound,1);
  }
});
test('skill-eight is ATK-based indirect damage, bypasses shield and HP immunity, and respects indirect reduction',()=>{
  const f=fixture((a,b)=>{a[0].anger=4;a[0].soulBook={skillStrike:40};b[0].talents!.runeDungeon={lifeDamageImmune:true};b[0].silk.indirectCutPct=50;shield(b[0],20000)});
  assert.equal(damage(f),200);assert.equal(f.foes[0].shield,19000);assert.equal(f.rec.foe_hp_left[f.foes[0].id],99800);
});
test('skill-eight reopens next round, cannot trigger from normal hits, tank/support casts or invincible targets',()=>{
  const twice=fixture(a=>{a[0].anger=8;a[0].soulBook={skillStrike:40}},{rounds:2});assert.equal(damage(twice),2800);assert.equal(twice.ours[0].soulStrikeRound,2);
  const normal=fixture(a=>{a[0].soulBook={skillStrike:40}});assert.equal(damage(normal),1000);
  for(const id of [105060,104020])assert.equal(damage(fixture(a=>{a[0].base_id=id;a[0].anger=4;a[0].soulBook={skillStrike:40}})),1000);
  const invincible=fixture((a,b)=>{a[0].anger=4;a[0].soulBook={skillStrike:40};b[0].invincible=true;b[0].buffs.set(10001,{src:b[0],left:9,duration:9})});assert.equal(damage(invincible),0);
});

test('probabilistic book rolls are reproducible, nonconstant, independent of silk and independent between cut and barrier',()=>{
  const run=()=>Array.from({length:60},(_,i)=>{
    const f=fixture((a,b)=>{a[0].id=i+1;b[0].soulBook={hitCutChance:40,hitCut:40,hitBarrierChance:25,hitBarrier:20}});
    assert.equal(f.foes[0].silkRollSerial,undefined);assert.equal(f.foes[0].soulBookRollSerial,2);
    return [damage(f),f.foes[0].shield];
  });
  const result=run();assert.deepEqual(run(),result);assert.deepEqual(new Set(result.map(r=>r[0])),new Set([600,1000]));
  assert.deepEqual(new Set(result.map(r=>r[1])),new Set([0,20000]));assert.equal(new Set(result.map(r=>r.join(':'))).size,4);
});
test('native eight-slot padding has no copied damage, healing, anger or live status',()=>{
  const f=fixture(a=>{a[0].anger=4;a[0].soulBook={skillStrike:40}});
  for(const s of f.rec.hero_stat.filter((s:any)=>s.id===0))for(const key of ['total_dmg','total_heal','add_anger','dec_anger','stun_count','palsy_count','silence_count','is_live'])assert.equal(s[key],0,key);
  assert.equal(damage(f),f.ours[0].dealt);
});
test('skill-seven hit count excludes auxiliary team anger and drain-heal recipients',()=>{
  const f=fixture(a=>{a[0].base_id=105060;a[0].anger=4;a[0].soulBook={skillBarrier:3};a[0].anger_info.teamAnger=1;
    a[0].anger_info.drainRate=10000;a[0].anger_info.drainTarget='ally_lowest';a[1].hp=30000},{ours:3});
  assert.equal(f.buffs.filter((p:any)=>p.buff_id===1001&&p.action_type===1).length,1);
});
test('first successful again-cast can trigger skill seven/eight after an initial miss, without gaining skill six damage',()=>{
  for(const career of ['tank','output']){
    const f=fixture((a,b)=>{a[0].base_id=career==='tank'?105060:105010;a[0].anger=4;
      a[0].soulBook={skillBarrier:3,skillStrike:40,naturalHpOutput:9,naturalHpOther:6};
      b[0].combatAttrs.set(79,10000);b[1].pos=4;
      a[0].talents!.repeatSkill={chance:100,rate:100,onKill:false,isMagic:false,noTraits:true};},{foes:2});
    assert.equal(damage(f),career==='tank'?1000:1400);
    if(career==='tank')assert.equal(f.buffs.filter((p:any)=>p.buff_id===1001&&p.action_type===1).length,1);
  }
});
test('lethal HP/ATK book indirect damage never restores the cleared barrier to a corpse',()=>{
  for(const book of [{naturalHpOutput:9},{skillStrike:40}]){
    const f=fixture((a,b)=>{a[0].anger=4;a[0].soulBook=book;b[0].hp=200;shield(b[0],20000)});
    assert.equal(f.rec.foe_hp_left[f.foes[0].id],0);assert.equal(f.foes[0].shield,0);
    const indirect=f.plays.find((p:any)=>p.self_group===1&&p.skill_id===0&&p.target_group===2&&p.target_change_effs.some((e:any)=>e.key===5&&e.val===-200));
    assert.deepEqual(indirect.target_change_effs.filter((e:any)=>e.key===44),[{key:44,val:-19000}]);
  }
});
