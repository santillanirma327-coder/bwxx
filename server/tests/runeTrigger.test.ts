import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs, parseSkillForTest } from '../src/game/services/battle.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { silkEffectsOf } from '../src/game/services/jinnangSkills.ts';
import { runeCombatOf } from '../src/game/services/runeCombat.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(prepare:(ours:any[],foes:any[])=>void=()=>{}, opts:{ours?:number;foes?:number;rounds?:number;rune?:number}={}) {
  const modules:any={hero:{heroes:Array.from({length:opts.ours??1},(_,i)=>createHero(105010,i+1,1,1)),next_id:10},
    formation:{pos:Object.fromEntries(Array.from({length:opts.ours??1},(_,i)=>[i+1,i+1]))},rune:{runes:[opts.rune??9005001],books:[]}};
  modules.hero.heroes[0].rune_id=opts.rune??9005001;
  const player:any={rid:1,row:{rid:1,lev:220},name:'Rune combat',read(k:string){return modules[k]},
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
  return {rec,ours,foes,plays,buffs,ctx,player};
}
const damage=(f:ReturnType<typeof fixture>,group=1)=>f.rec.hero_stat.filter((s:any)=>s.group===group).reduce((n:number,s:any)=>n+s.total_dmg,0);
const shield=(u:any,amount:number)=>{u.shield=amount;u.buffs.set(1001,{src:u,left:99,duration:99,roundEnd:Number.MAX_SAFE_INTEGER,autoId:10000+u.id,shieldLeft:amount})};


const dmg=(f:ReturnType<typeof fixture>,round=1,id=1,group=1)=>f.rec.round_list[round-1].skill_action_list.flatMap((a:any)=>a.skill_play_list)
 .filter((p:any)=>p.self_id===id&&p.self_group===group&&p.target_group!==group&&p.skill_id>0)
 .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>[2,3].includes(e.key)&&e.val<0).reduce((n:number,e:any)=>n-e.val,0);
const firstHit=(f:ReturnType<typeof fixture>,group=1)=>f.plays.find((p:any)=>p.self_group===group&&p.skill_id>0&&p.target_group!==group);


test('all remaining original text clauses decode exact thresholds cooldowns and per-battle limits',()=>{
 assert.deepEqual(runeCombatOf(data,{rune_id:9006001}).lowInvincibility,{below:50,rounds:1,damage:30,damageRounds:2,cooldown:5});
 assert.deepEqual(runeCombatOf(data,{rune_id:9006002}).onDamage,{attackRatio:1.5,pct:50,executeBelow:30,executeChance:40,executeCap:2});
 assert.equal(runeCombatOf(data,{rune_id:9006002}).allyDeathDamage,10);
 assert.deepEqual(runeCombatOf(data,{rune_id:9006003}).lowHeal,{below:30,self:100,ally:30,cooldown:5});
 assert.deepEqual(runeCombatOf(data,{rune_id:9006004}).naturalControlBypass,{chance:50,freeChance:70,freeCap:3});
 assert.deepEqual(runeCombatOf(data,{rune_id:9006006}).revenge,{below:50,count:2,pct:20,cooldown:5,death:40});
});
test('low-life guard expires after one round, damage after two, and can trigger again only on round six',()=>{
 const f=fixture((a,b)=>{a[0].hp=49999;a[0].anger_skill=b[0].anger_skill=0},{rune:9006001,rounds:6});
 assert.deepEqual([1,2,3,4,5,6].map(n=>dmg(f,n)),[1300,1450,1150,1150,1150,1450]);
 const grants=f.rec.round_list.map((r:any)=>r.buff_action_list.flatMap((a:any)=>a.buff_play_list).filter((p:any)=>p.buff_id===701&&p.action_type===1).length);
 assert.deepEqual(grants,[1,0,0,0,0,1]);assert.equal(f.rec.our_hp_left[1],45999);
});
test('an invincibility blocker prevents the guard but not its independent damage bonus',()=>{
 const f=fixture((a,b)=>{a[0].hp=49999;a[0].buffs.set(999,{src:b[0],left:99,silkInvincibleBlock:true})},{rune:9006001});
 assert.equal(dmg(f),1300);assert.equal(f.rec.our_hp_left[1],48999);assert.ok(!f.buffs.some((p:any)=>p.buff_id===701&&p.action_type===1));
});
test('a lethal hit from above the threshold cannot activate a corpse guard or recovery',()=>{
 for(const rune of [9006001,9006003]){const f=fixture((a,b)=>{b[0].speed=400;b[0].atk=200000},{rune});assert.equal(f.rec.our_hp_left[1],0);assert.equal(f.ours[0].healed,0);assert.equal(f.ours[0].runeState.guardAt,undefined)}
});
test('low-life recovery restores the wearer and then the ally with lowest percentage rather than raw HP',()=>{
 const f=fixture((a,b)=>{a[0].hp=20000;a[1].hp=20000;a[2].hp=30000;a[2].hp_max=200000;b[0].normal_info.isHeal=true;b[0].atk=0},{rune:9006003,ours:3});
 assert.equal(f.ours[0].healed,140000);assert.equal(f.rec.our_hp_left[1],100000);assert.equal(f.rec.our_hp_left[2],20000);assert.equal(f.rec.our_hp_left[3],90000);
});
test('exactly thirty percent does not activate recovery and blocked healing still obeys the five-round cooldown',()=>{
 const exact=fixture((a,b)=>{a[0].hp=30000;b[0].normal_info.isHeal=true;b[0].atk=0},{rune:9006003});assert.equal(exact.ours[0].healed,0);assert.equal(exact.ours[0].runeState.healAt,undefined);
 for(const rounds of [5,6]){const f=fixture((a,b)=>{a[0].hp=20000;a[0].anger_skill=b[0].anger_skill=0;a[0].buffs.set(999,{src:b[0],left:99,silkHealBlock:true})},{rune:9006003,rounds});assert.equal(f.ours[0].healed,0);assert.equal(f.ours[0].runeState.healAt,rounds===5?1:6)}
});
test('low-life retaliation selects two distinct enemies and uses each target maximum HP',()=>{
 const f=fixture((a,b)=>{a[0].hp=49000;a[0].atk=0;for(const u of b)u.atk=0},{rune:9006006,foes:3});
 assert.equal(damage(f),40001);assert.equal(f.plays.filter((p:any)=>p.self_group===1&&p.skill_id===0&&p.target_change_effs.some((e:any)=>e.key===5&&e.val===-20000)).length,2);
});
test('retaliation cooldown is five rounds and HP immunity, indirect resistance and restraint all apply',()=>{
 const f=fixture((a,b)=>{a[0].hp=49000;a[0].atk=0;a[0].anger_skill=0;for(const u of b){u.atk=0;u.anger_skill=0}},{rune:9006006,foes:3,rounds:6});assert.equal(damage(f),80006);assert.equal(f.ours[0].runeState.revengeAt,6);
 const immune=fixture((a,b)=>{a[0].hp=49000;a[0].atk=0;for(const u of b)u.talents.runeDungeon={lifeDamageImmune:true}},{rune:9006006,foes:2});assert.equal(damage(immune),1);
 const cut=fixture((a,b)=>{a[0].hp=49000;a[0].atk=0;for(const u of b)u.silk.indirectCutPct=100},{rune:9006006,foes:2});assert.equal(damage(cut),1);
 const restrained=fixture((a,b)=>{a[0].hp=49000;a[0].buffs.set(10701,{src:b[0],left:99})},{rune:9006006});assert.equal(damage(restrained),1000);
});
test('death retaliation attacks the highest-attack enemy once without leaving a barrier on either corpse',()=>{
 const f=fixture((a,b)=>{b[0].speed=400;b[0].atk=200000;b[0].hp=1000;shield(a[0],100);shield(b[0],10000)},{rune:9006006});
 assert.equal(f.rec.our_hp_left[1],0);assert.equal(f.rec.foe_hp_left[f.foes[0].id],0);assert.equal(f.ours[0].shield,0);assert.equal(f.foes[0].shield,0);assert.equal(damage(f),1000);
});
test('a corpse exiled or restrained at death cannot retaliate after death cleanup removes the status',()=>{
 const f=fixture((a,b)=>{a[0].buffs.set(10701,{src:b[0],left:99});b[0].speed=400;b[0].atk=200000},{rune:9006006});assert.equal(damage(f),0);assert.equal(f.ours[0].runeBlockedAtDeath,true);
});
test('two actual allied deaths stack damage twice; an inherited corpse grants no stack',()=>{
 const f=fixture((a,b)=>{a[1].hp=a[2].hp=1;b[0].normal_info.scope=6;b[0].speed=400;b[0].atk=2000},{rune:9006002,ours:3});assert.equal(f.ours[0].runeState.deathStacks,2);assert.equal(dmg(f),1200);
 const old=fixture(a=>{a[1].hp=0},{rune:9006002,ours:2});assert.equal(old.ours[0].runeState.deathStacks,undefined);
});
test('attack comparison is strict and the extra ATK damage bypasses an absorption shield',()=>{
 const go=(atk:number)=>fixture((a,b)=>{b[0].atk=atk},{rune:9006002});assert.equal(damage(go(1500)),1000);assert.equal(damage(go(1499)),1500);
 const f=fixture((a,b)=>shield(b[0],10000),{rune:9006002});assert.equal(f.rec.foe_hp_left[f.foes[0].id],99500);assert.equal(f.foes[0].shield,9000);
});
test('execution succeeds no more than twice per battle even with six eligible targets',()=>{
 const f=fixture((a,b)=>{a[0].anger=4;a[0].anger_info.scope=6;a[0].runeCombat.onDamage.executeChance=100;for(const u of b)u.hp=20000},{rune:9006002,foes:6});assert.equal(f.ours[0].runeState.executeUses,2);assert.equal(f.foes.filter(u=>f.rec.foe_hp_left[u.id]===0).length,2);
});
test('execution does not invent a revival ban and reports the extra HP loss in real damage stats',()=>{
 const f=fixture((a,b)=>{a[0].runeCombat.onDamage.executeChance=100;b[0].hp=20000;b[0].talents.runeDungeon={selfRevive:{chance:100,decrease:20,hpPct:20}}},{rune:9006002});
 assert.equal(f.ours[0].runeState.executeUses,1);assert.equal(f.rec.foe_hp_left[f.foes[0].id],20000);assert.notEqual(f.foes[0].revivalBanned,true);assert.equal(damage(f),20000);
});
test('low-anger free skills consume no anger, stop at three and do not replace ordinary paid casts',()=>{
 const f=fixture((a,b)=>{a[0].runeCombat.naturalControlBypass.freeChance=100},{rune:9006004,rounds:8});assert.equal(f.ours[0].runeState.freeUses,3);
 const casts=f.plays.filter((p:any)=>p.self_group===1&&p.skill_id===f.ours[0].anger_skill);assert.equal(casts.length,4);assert.deepEqual(casts.map((p:any)=>p.self_change_effs.find((e:any)=>e.key===9)?.val+0),[0,0,0,-4]);
});
test('natural actions can ignore all five listed controls without cleansing the actual status',()=>{
 for(const bid of [101,501,601,1901,10901]){const f=fixture((a,b)=>{a[0].anger=4;a[0].runeCombat.naturalControlBypass.chance=100;a[0].buffs.set(bid,{src:b[0],left:99,duration:99})},{rune:9006004});assert.ok(f.plays.some((p:any)=>p.self_group===1&&p.skill_id===f.ours[0].anger_skill),String(bid));assert.ok(f.ours[0].buffs.has(bid))}
});
test('extra attacks cannot borrow natural-action control bypass or a free skill',()=>{
 const f=fixture((a,b)=>{a[0].runeCombat.naturalControlBypass={chance:100,freeChance:0,freeCap:3};a[0].talents.extraNormal=true;a[0].buffs.set(101,{src:b[0],left:99,duration:99})},{rune:9006004});assert.equal(f.plays.filter((p:any)=>p.self_group===1&&p.skill_id>0).length,1);assert.equal(f.ours[0].runeState.freeUses,undefined);
});
test('original fifty and seventy percent probabilities vary by independent equipment rolls',()=>{
 let ignored=0,free=0;for(let id=1;id<=200;id++){
  const controlled=fixture((a,b)=>{a[0].id=id;a[0].anger=4;a[0].buffs.set(101,{src:b[0],left:99,duration:99})},{rune:9006004});if(controlled.plays.some((p:any)=>p.self_group===1&&p.skill_id>0))ignored++;
  const low=fixture(a=>{a[0].id=id},{rune:9006004});if(low.ours[0].runeState.freeUses)free++;assert.equal(low.ours[0].silkRollSerial??0,0);
 }assert.ok(ignored>=75&&ignored<=125,String(ignored));assert.ok(free>=110&&free<=170,String(free));
});

test('a unit killed by an earlier threshold retaliation cannot activate its own low-HP trigger as a corpse',()=>{
 const f=fixture((a,b)=>{a[0].hp=49000;b[0].hp=1000;b[0].runeCombat=runeCombatOf(data,{rune_id:9006006})},{rune:9006006});
 assert.equal(f.foes[0].runeState.revengeAt,undefined);assert.equal(f.rec.our_hp_left[1],9000);assert.equal(f.rec.foe_hp_left[f.foes[0].id],0);
});

test('the original forty percent execution roll remains probabilistic and independent from silk rolls',()=>{
 let n=0;for(let id=1;id<=200;id++){const f=fixture((a,b)=>{a[0].id=id;b[0].hp=20000},{rune:9006002});if(f.ours[0].runeState.executeUses)n++;assert.equal(f.ours[0].silkRollSerial??0,0)}assert.ok(n>=55&&n<=105,String(n));
});
test('exile suspends all low-life triggers and free-skill opportunities',()=>{
 for(const rune of [9006001,9006003,9006004,9006006]){const f=fixture(a=>{a[0].hp=20000;a[0].buffs.set(1331,{src:a[0],left:99,duration:99,roundEnd:99})},{rune});assert.deepEqual(f.ours[0].runeState,{});assert.equal(f.ours[0].healed,0)}
});
test('starting a fresh battle with the same snapshot resets per-battle free-skill limits',()=>{
 const f=fixture(a=>{a[0].runeCombat.naturalControlBypass.freeChance=100},{rune:9006004,rounds:3});assert.equal(f.ours[0].runeState.freeUses,3);
 f.ours[0].anger=f.foes[0].anger=0;makeBattleRecord(f.ctx,f.player,{type:1,stageId:0,sceneId:101,ourUnits:f.ours,foeUnits:f.foes,maxRounds:1,includeArtifacts:false});assert.equal(f.ours[0].runeState.freeUses,1);
});

test('a successful free skill does not also buy missing anger with the caster life talent',()=>{
 const f=fixture(a=>{a[0].talents.lifeForAnger=true;a[0].runeCombat.naturalControlBypass.freeChance=100},{rune:9006004});
 assert.equal(f.ours[0].anger,0);assert.equal(f.rec.our_hp_left[1],99000);assert.equal(f.ours[0].runeState.freeUses,1);
});
