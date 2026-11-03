import assert from 'node:assert/strict';
import {test} from 'node:test';
import {GameData} from '../src/data/configLoader.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {ourUnits,enemyUnitsFromBriefs,makeBattleRecord,parseSkillForTest} from '../src/game/services/battle.ts';
import {battleTalentsOf} from '../src/game/services/battleTalents.ts';
import {silkEffectsOf} from '../src/game/services/jinnangSkills.ts';
import {heroMethodEffects,methodBorrowRoll} from '../src/game/services/heroMethodCombat.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config');
function player(stars=[0,0,0]){const modules:any={hero:{heroes:Array.from({length:6},(_,i)=>createHero(105010,i+1,1,1)),next_id:7},formation:{pos:{1:1}},heroMethod:{books:Object.fromEntries(stars.map((star,i)=>[i+1,{id:i+1,star,step:0,level:0}]))}};return{rid:1,lev:200,row:{rid:1,lev:200},name:'兵法战斗',read:(k:string)=>modules[k],readValidated:(k:string,v:(x:unknown)=>void)=>{v(modules[k]);return modules[k];},get:(k:string,init:()=>any)=>modules[k]??=init(),markDirty(){}}as any;}
function fixture(prepare:(a:any[],b:any[])=>void=()=>{},opts:{ours?:number;foes?:number;rounds?:number;stars?:number[]}={}){
 const p=player(opts.stars),deps:any=WORLD_DEPS(data);deps.config.newbieProtection={enabled:false};deps.config.battle={damageScale:1,critRateBase:0};
 p.read('formation').pos=Object.fromEntries(Array.from({length:opts.ours??1},(_,i)=>[i+1,i+1]));const world:any={deps},ctx:any={world,session:{world,player:p,send(){}}};
 const ours=ourUnits(ctx,p),foes=enemyUnitsFromBriefs(ctx,Array.from({length:opts.foes??1},(_,i)=>({base_id:105010,lev:1,star:1,pos:i+1})),0,0,0,{enabled:false});
 for(const u of [...ours,...foes]){u.hp=u.hp_max=100000;u.atk=1000;u.def=u.spellDef=0;u.anger=0;u.anger_skill=0;u.speed=ours.includes(u)?200:100;u.critRateBonus=-10000;u.antiCritBonus=0;u.dmgCut=0;u.combatAttrs=new Map();u.talents=battleTalentsOf(data,{base_id:0});u.silk=silkEffectsOf(data,[]);u.normal_info=parseSkillForTest();u.anger_info=parseSkillForTest();
 for(const info of [u.normal_info,u.anger_info])Object.assign(info,{rate:10000,scope:1,pickCount:1,pickBy:'front',buffId:0,healRate:0,healPct:0,drainRate:0,drainPct:0,isHeal:false,selfAnger:0,teamAnger:0,additionalHpPct:0,directHpPct:undefined,targetAngerDown:0});}
 prepare(ours,foes);const rec:any=makeBattleRecord(ctx,p,{type:1,stageId:0,sceneId:101,ourUnits:ours,foeUnits:foes,includeArtifacts:false,maxRounds:opts.rounds??1,ourHp:Object.fromEntries(ours.map(u=>[u.id,u.hp]))});return{rec,ours,foes};
}
function direct(f:ReturnType<typeof fixture>,round=1,group=1,id?:number){return f.rec.round_list[round-1].skill_action_list.flatMap((a:any)=>a.skill_play_list).filter((p:any)=>p.self_group===group&&p.target_group!==group&&p.skill_id>0&&(id===undefined||p.self_id===id)).flatMap((p:any)=>p.target_change_effs).filter((e:any)=>[2,3].includes(e.key)&&e.val<0).reduce((n:number,e:any)=>n-e.val,0);}
const guard=[null,[8,2,0,0],[12,2.5,0,0],[16,3,8,2],[20,3.5,12,3],[24,4,16,4]];
test('all fifteen original method skill descriptions decode exact tier parameters with unlock and level gates',()=>{
 for(let s=1;s<=5;s++){
 const e=heroMethodEffects(data,player([s,s,s]));assert.deepEqual(Object.values(e.guard!),guard[s]);assert.deepEqual(e.weaken,{cut:s*8,evasion:Math.max(0,s-2)*10});assert.deepEqual(e.borrow,{chance:15+s*5,damage:15+s*5,hp:Math.max(0,s-2)*2});
 }
 assert.deepEqual(heroMethodEffects(data,player()),{});assert.deepEqual(heroMethodEffects(data,player([0,5,5])),{});const low=player([5,5,5]);low.lev=184;assert.deepEqual(heroMethodEffects(data,low),{});
});
test('all five guard tiers start after round end and refresh without per-hero stacking',()=>{
 for(let s=1;s<=5;s++){
 const f=fixture(()=>{},{stars:[s,0,0],rounds:4});const g=guard[s]!;
 assert.deepEqual([1,2,3,4].map(r=>direct(f,r)),[1000,...Array(3).fill(1000+g[2]*10)]);
 assert.deepEqual([1,2,3,4].map(r=>direct(f,r,2)),[1000,...Array(3).fill(1000-g[0]*10)]);
 }
 const many=fixture(()=>{},{ours:3,stars:[5,0,0],rounds:2});assert.equal(direct(many,2,2),760);
});
test('guard counts actual fallen allies and keeps role skill active if its first bearer died',()=>{
 const f=fixture((a,b)=>{a[0].hp=0;a[1].hp=0;b[0].atk=1000},{ours:3,stars:[5,0,0],rounds:3});assert.equal(direct(f,2,2),680);assert.equal(direct(f,2,1,3),1240);
});
test('five weaken tiers start exactly at round three and remain constant through later rounds',()=>{
 for(let s=1;s<=5;s++){
  const effect=heroMethodEffects(data,player([1,s,0])).weaken;
  const f=fixture((a,b)=>{a[0].heroMethod={weaken:effect};b[0].dmgCut=.5},{rounds:5});assert.deepEqual([1,2,3,4,5].map(r=>direct(f,r)),[500,500,...Array(3).fill(500+s*80)]);
 }
});
test('weaken is symmetric in defender battles and does not multiply by deployed headcount',()=>{
 const f=fixture((a,b)=>{for(const u of b)u.heroMethod={weaken:{cut:40,evasion:30}}},{foes:3,rounds:4});assert.equal(direct(f,2,2),3000);assert.equal(direct(f,3,2),4200);assert.equal(direct(f,4,2),4200);
});
test('third-round dodge reduction combines with actual evasion rather than forcing every attack to hit',()=>{
 let rescued=0;for(let id=1;id<=100;id++){
 const f=fixture((a,b)=>{a[0].id=id;a[0].heroMethod={weaken:{cut:0,evasion:30}};b[0].combatAttrs.set(79,10000)},{rounds:4});assert.equal(direct(f,1),0);assert.equal(direct(f,2),0);if(direct(f,3))rescued++;
 }assert.ok(rescued>=15&&rescued<=45,String(rescued));
});
function borrowFixture(prepare:(a:any[],b:any[])=>void=()=>{},tier=5){return fixture((a,b)=>{a[0].heroMethod={borrow:{...heroMethodEffects(data,player([1,1,tier])).borrow!,chance:100}};b.forEach(u=>u.atk=0);prepare(a,b)},{foes:6});}
test('all five borrow tiers damage only the same-column opposite row, including the real HP fraction',()=>{
 for(let s=1;s<=5;s++){const f=borrowFixture(()=>{},s),pct=15+s*5,hpPct=Math.max(0,s-2)*2,expected=100000-pct*10-hpPct*1000;assert.equal(f.rec.foe_hp_left[f.foes[3].id],expected);for(const n of [1,2,4,5])assert.equal(f.rec.foe_hp_left[f.foes[n].id],100000);assert.equal(f.ours[0].dealt,1000+pct*10+hpPct*1000);}
});
test('borrow respects invincibility, indirect reduction, restraint, life-damage immunity and does not recurse',()=>{
 assert.equal(borrowFixture((a,b)=>b[3].invincible=true).ours[0].dealt,1000);
 assert.equal(borrowFixture((a,b)=>b[3].silk.indirectCutPct=50).ours[0].dealt,4200);
 assert.equal(borrowFixture((a,b)=>a[0].buffs.set(10701,{src:b[0],left:99,duration:99})).ours[0].dealt,1000);
 assert.equal(borrowFixture((a,b)=>b[3].talents.runeDungeon={lifeDamageImmune:true}).ours[0].dealt,1400);
 assert.equal(borrowFixture((a,b)=>b[0].invincible=true).ours[0].dealt,0);
});
test('borrow uses settled direct HP loss instead of overkill or absorbed shield and never hits a dead neighbor',()=>{
 assert.equal(borrowFixture((a,b)=>b[0].hp=10,1).ours[0].dealt,12);
 assert.equal(borrowFixture((a,b)=>{b[3].hp=0},1).ours[0].dealt,1000);
 const f=borrowFixture((a,b)=>{b[3].shield=500;b[3].buffs.set(1001,{src:b[3],left:99,duration:99,roundEnd:99,shieldLeft:500})},1);assert.equal(f.foes[3].shield,500);assert.equal(f.rec.foe_hp_left[f.foes[3].id],99800);
});
test('borrow rolls are deterministic, isolated and honor all five original probabilities',()=>{
 for(const chance of [20,25,30,35,40]){let hits=0;for(let i=1;i<=10000;i++){const a=methodBorrowRoll(i,10,1,1,chance);assert.equal(a,methodBorrowRoll(i,10,1,1,chance));if(a)hits++;}assert.ok(Math.abs(hits-chance*100)<180,String(hits));}
 assert.equal(methodBorrowRoll(1,1,1,1,0),false);assert.equal(methodBorrowRoll(1,1,1,1,100),true);
});

test('borrow does not cross the formation row boundary from position three to four',()=>{
 const f=fixture((a,b)=>{a[0].heroMethod={borrow:{chance:100,damage:40,hp:6}};b[0].pos=3;b[1].pos=4;b.forEach(u=>u.atk=0)},{foes:2});assert.equal(f.rec.foe_hp_left[f.foes[0].id],99000);assert.equal(f.rec.foe_hp_left[f.foes[1].id],100000);
});
test('a fully absorbed direct hit does not trigger borrowed indirect damage',()=>{
 const f=borrowFixture((a,b)=>{b[0].shield=2000;b[0].buffs.set(1001,{src:b[0],left:99,duration:99,roundEnd:99,shieldLeft:2000})});assert.equal(f.rec.foe_hp_left[f.foes[3].id],100000);assert.equal(f.ours[0].dealt,0);
});
