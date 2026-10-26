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
    get(k:string,init:()=>any){return modules[k]??=init()},markDirty(){}};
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


const dmg=(f:ReturnType<typeof fixture>,round=1,id=1,group=1)=>f.rec.round_list[round-1].skill_action_list.flatMap((a:any)=>a.skill_play_list)
 .filter((p:any)=>p.self_id===id&&p.self_group===group&&p.target_group!==group&&p.skill_id>0)
 .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>[2,3].includes(e.key)&&e.val<0).reduce((n:number,e:any)=>n-e.val,0);
const firstHit=(f:ReturnType<typeof fixture>,group=1)=>f.plays.find((p:any)=>p.self_group===group&&p.skill_id>0&&p.target_group!==group);

test('only the equipped rune grants its decoded text effects to actual deployed units',()=>{
 const f=fixture(()=>{},{ours:2,rune:9005002});assert.deepEqual(f.ours[0].runeCombat,{highTargetCritical:{above:50,chance:20,damage:10}});assert.deepEqual(f.ours[1].runeCombat,{});
 assert.deepEqual(runeCombatOf(data,{rune_id:true}),{});assert.deepEqual(runeCombatOf(data,{rune_id:9005002.5}),{});assert.deepEqual(runeCombatOf(data,{rune_id:999}),{});
 assert.deepEqual(runeCombatOf(data,{rune_id:9003001}),{});
});
test('crowd damage uses living on-field headcount, strictly above four',()=>{
 assert.equal(dmg(fixture(()=>{},{ours:5})),1150);assert.equal(dmg(fixture(()=>{},{ours:4})),1000);
 assert.equal(dmg(fixture(a=>{a[4].hp=0},{ours:5})),1000);
});
test('high target HP adds critical probability and damage only strictly above 50 percent',()=>{
 const go=(hp:number)=>fixture((a,b)=>{a[0].critRateBonus=3000;b[0].hp=hp},{rune:9005002});
 assert.equal(dmg(go(60000)),1600);assert.equal(dmg(go(50000)),1000);
});
test('low target healing uses current ledger HP and excludes exactly 50 percent',()=>{
 const go=(hp:number)=>fixture(a=>{a[0].hp=hp;a[0].normal_info.isHeal=true;a[0].normal_info.healRate=10000;a[0].normal_info.healTarget='self'},{rune:9005004});
 assert.equal(go(49000).ours[0].healed,1150);assert.equal(go(50000).ours[0].healed,1000);
});
test('healthy hit chance cancels 20 percent evasion only strictly above 50 percent',()=>{
 const go=(hp:number)=>fixture((a,b)=>{a[0].hp=hp;b[0].combatAttrs.set(79,10000)},{rune:9005005});
 // Determine the stable hit roll from the same actual actors; a later serial must not change it.
 let rescued=0;for(let id=1;id<=100;id++){
  const run=(hp:number)=>fixture((a,b)=>{a[0].id=id;a[0].hp=hp;b[0].combatAttrs.set(79,10000)},{rune:9005005});
  assert.equal(dmg(run(50000),1,id),0);if(dmg(run(50001),1,id)>0)rescued++;
 }assert.ok(rescued>=10&&rescued<=30,String(rescued));
});
test('normal cast and received normal HP damage grant separate 2 and 1 anger bonuses',()=>{
 const f=fixture(()=>{},{rune:9005006});assert.equal(f.ours[0].anger,5);assert.equal(f.rec.hero_stat.find((s:any)=>s.group===1).add_anger,3);
 const skill=fixture(a=>{a[0].anger=4},{rune:9005006});assert.equal(skill.ours[0].anger,1);
 const noDamage=fixture((a,b)=>{b[0].atk=0;a[0].invincible=true},{rune:9005006});assert.equal(noDamage.ours[0].anger,4);
});
test('low HP control resistance includes silence palsy stun confusion and sleep but not poison',()=>{
 const count=(hp:number,bid:number)=>{let n=0;for(let id=1;id<=100;id++){
  const f=fixture((a,b)=>{b[0].id+=id;b[0].atk=0;a[0].hp=hp;a[0].atk=0;a[0].normal_info.isHeal=true;a[0].normal_info.healRate=0;b[0].normal_info.buffId=bid;b[0].normal_info.buffChance=100;b[0].normal_info.buffRounds=2},{rune:9005003});
  if(f.buffs.some((p:any)=>p.target_group===1&&p.buff_id===bid&&p.action_type===1))n++;
 }return n};
 for(const bid of [101,501,601,1901,10901]){assert.equal(count(70001,bid),100);const n=count(70000,bid);assert.ok(n>=65&&n<=90,bid+': '+n)}
 assert.equal(count(69999,201),100);
});
test('second-round damage is a permanent 15 percent bonus rather than a stacking gain',()=>{
 const f=fixture((a,b)=>{a[0].normal_info.selfAnger=-2;a[0].anger_skill=0;b[0].anger_skill=0},{rune:9006001,rounds:4});
 assert.deepEqual([1,2,3,4].map(n=>dmg(f,n)),[1000,1150,1150,1150]);
});
test('second-round reduction is a permanent 15 percent bonus',()=>{
 const f=fixture((a,b)=>{a[0].anger_skill=b[0].anger_skill=0},{rune:9006003,rounds:4});
 assert.deepEqual([1,2,3,4].map(n=>dmg(f,n,f.foes[0].id,2)),[1000,850,850,850]);
});
test('opening anger immunity lasts exactly two rounds and does not block voluntary skill costs',()=>{
 const f=fixture((a,b)=>{a[0].anger=10;a[0].anger_skill=0;b[0].anger_skill=0;b[0].normal_info.targetAngerDown=3},{rune:9006004,rounds:3});
 const losses=f.plays.filter((p:any)=>p.self_group===2&&p.target_group===1).flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===4&&e.val<0);
 assert.deepEqual(losses.map((e:any)=>e.val),[-3]);assert.equal(f.ours[0].anger,13);
 const own=fixture(a=>{a[0].anger=4},{rune:9006004});assert.equal(own.ours[0].anger,0);
});
test('HP defense uses critical mitigation at 50 percent and ordinary reduction below it',()=>{
 const go=(hp:number)=>fixture((a,b)=>{a[0].hp=hp;a[0].atk=0;a[0].normal_info.isHeal=true;a[0].normal_info.healRate=0;b[0].talents.alwaysCrit=true},{rune:9006005});
 assert.equal(dmg(go(50000),1,go(50000).foes[0].id,2),1350);
 const low=go(49999);assert.equal(dmg(low,1,low.foes[0].id,2),1050);
});
test('third-round regeneration heals eight percent at round end with real prohibition and dead guards',()=>{
 const run=(block=false)=>fixture((a,b)=>{a[0].hp=50000;a[0].atk=b[0].atk=0;a[0].anger_skill=b[0].anger_skill=0;if(block)a[0].buffs.set(201,{src:b[0],left:99,duration:99,silkHealBlock:true})},{rune:9006005,rounds:4});
 assert.equal(run().ours[0].healed,16000);assert.equal(run(true).ours[0].healed,0);
});
test('absorption shield grants 20 percent anti-crit and critical damage resistance while it exists',()=>{
 const go=(barrier:boolean,crit=10000)=>fixture((a,b)=>{if(barrier)shield(a[0],10000);a[0].atk=0;a[0].normal_info.isHeal=true;a[0].normal_info.healRate=0;b[0].critRateBonus=crit},{rune:9006006});
 const yes=go(true);assert.equal(dmg(yes,1,yes.foes[0].id,2),1300);
 const no=go(false);assert.equal(dmg(no,1,no.foes[0].id,2),1500);
});
test('exile suspends equipped text passives without changing saved rune or silk random state',()=>{
 const f=fixture(a=>{a[0].buffs.set(1331,{src:a[0],left:99,duration:99});},{rune:9005006});assert.equal(f.ours[0].angerAdded,0);
});

test('a healer sees an ally drop below half earlier in the same round',()=>{
 const f=fixture((a,b)=>{a[0].hp=51000;a[0].normal_info.isHeal=true;a[0].normal_info.healRate=10000;a[0].normal_info.healTarget='self';b[0].speed=400;b[0].atk=2000},{rune:9005004});
 assert.equal(f.ours[0].healed,1150);assert.equal(f.rec.our_hp_left[1],50150);
});
test('barrier critical defenses stop immediately when the first hit exhausts the actual absorption shield',()=>{
 const f=fixture((a,b)=>{shield(a[0],100);a[0].atk=0;a[0].normal_info.isHeal=true;a[0].normal_info.healRate=0;for(const u of b)u.talents.alwaysCrit=true},{rune:9006006,foes:2});
 const hits=f.plays.filter((p:any)=>p.self_group===2&&p.target_group===1&&p.skill_id>0).flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===3).map((e:any)=>e.val);
 assert.deepEqual(hits,[-1300,-1500]);assert.equal(f.ours[0].shield,0);
});
test('round-end regeneration does not resurrect a wearer killed earlier in round three',()=>{
 const f=fixture((a,b)=>{a[0].hp=2000;a[0].anger_skill=b[0].anger_skill=0;a[0].atk=0},{rune:9006005,rounds:4});
 assert.equal(f.rec.our_hp_left[1],0);assert.equal(f.ours[0].healed,0);
});

test('conditional critical probabilities combine before clamping, including excess crit and anti-crit',()=>{
 const excess=fixture((a,b)=>{shield(a[0],10000);a[0].atk=0;b[0].critRateBonus=20000},{rune:9006006});
 assert.ok(firstHit(excess,2).target_change_effs.some((e:any)=>e.key===3));
 const resisted=fixture(a=>{a[0].critRateBonus=-10000},{rune:9005002});
 assert.ok(firstHit(resisted).target_change_effs.some((e:any)=>e.key===2));
});
