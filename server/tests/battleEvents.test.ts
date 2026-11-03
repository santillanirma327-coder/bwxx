import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs, calcDamage } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';

const data = new GameData('data/config');

for(const {hero,star,buff,expected}of[
  {hero:105020,star:9,buff:909,expected:[3,4]},
  {hero:105040,star:6,buff:702,expected:[3]},
  {hero:506020,star:6,buff:309,expected:[1,3,4]},
  {hero:305140,star:10,buff:1513,expected:[3,4]},
])test(`support ${hero} skips exile before assigning limited ally buffs and cleanses`,()=>{
  const f=fight([hero,105010,105030,105020],{star,wake:1,maxRounds:1,foeBase:305030,foeCount:1,prepare(ours,foes){
    for(const [i,u]of ours.entries()){u.hp=[10000,1,1000,2000][i];u.atk=[1000,30000,3000,2000][i];u.anger=0;}
    ours[0].speed=100000;ours[0].anger=4;
    ours[1].buffs.set(1331,{src:foes[0],left:20,duration:20,roundEnd:20,autoId:700});
    if(hero===305140)for(const u of ours.slice(1))u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:701+u.id});
    for(const e of foes)for(const info of[e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
  }});
  const recipients=f.buffs().filter((p:any)=>p.caster_group===1&&p.caster_id===1&&p.buff_id===buff&&p.action_type===1).map((p:any)=>p.target_id).sort();
  assert.deepEqual(recipients,expected);
  if(hero===305140)assert.ok(!f.buffs().some((p:any)=>p.buff_id===101&&p.target_group===1&&p.target_id===2&&p.action_type===0));
});

test('zero-effective pure healing still emits its action and exact natural and talent anger', () => {
  for(const hero of [205030,305030,405030])for(const skill of [false,true]){
    let caster:any;
    const f=fight([hero],{star:9,wake:1,realSkills:true,maxRounds:1,foeCount:1,prepare(ours,foes){
      caster=ours[0];caster.anger=skill?4:0;caster.speed=100000;caster.hp=10000;caster.challenge={healCutPct:100};
      for(const e of foes)for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    const cast=f.plays().find((p:any)=>p.self_group===1&&p.skill_id===hero*10+(skill?2:1));assert.ok(cast,`${hero}/${skill}: consumed healing action disappeared`);
    assert.ok(cast.target_change_effs.every((e:any)=>e.key!==5||e.val===0));
    assert.equal(cast.self_change_effs.find((e:any)=>e.key===9)?.val,skill?-4:2);
    assert.equal(caster.anger,skill?0:hero===205030?3:2);
  }
});

test('skill-described team anger never emits a gain rejected by exile on the server', () => {
  let blocked:any,eligible:any;
  const f=fight([105020,105010,105030],{star:5,realSkills:true,maxRounds:1,foeCount:1,prepare(ours,foes){
    ours[0].speed=100000;ours[0].anger=4;blocked=ours[1];eligible=ours[2];blocked.anger=eligible.anger=0;
    blocked.buffs.set(1331,{src:foes[0],left:20,duration:20,roundEnd:20,autoId:700});
    eligible.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:701});
    for(const e of foes)for(const info of[e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
  }});
  assert.equal(blocked.anger,0);assert.equal(eligible.anger,1);
  const gains=f.plays().filter((p:any)=>p.self_group===1&&p.self_id===1&&p.skill_id===1050202&&p.target_group===1&&p.target_change_effs.some((e:any)=>e.key===4&&e.val>0));
  assert.deepEqual(gains.map((p:any)=>p.target_id),[3]);
});

test('Ma Chao front shields skip exile instead of granting a new frozen buff', () => {
  const f=fight([205040,105010,105020],{star:6,wake:1,maxRounds:1,foeCount:1,prepare(ours,foes){
    ours[0].anger=4;ours[0].speed=100000;
    ours[1].buffs.set(1331,{src:foes[0],left:20,duration:20,roundEnd:20,autoId:700});
    for(const e of foes)for(const info of[e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
  }});
  assert.deepEqual(f.buffs().filter((p:any)=>p.caster_group===1&&p.caster_id===1&&p.buff_id===305&&p.action_type===1).map((p:any)=>p.target_id).sort(),[1,3]);
});

test('Huang Yueying top Shu anger selects the highest eligible ally rather than exile', () => {
  let recipient:any;
  fight([205060,205010,205030],{star:10,wake:1,maxRounds:1,foeCount:1,prepare(ours,foes){
    ours[0].anger=4;ours[0].speed=100000;ours[0].atk=1000;ours[1].atk=30000;recipient=ours[2];recipient.atk=3000;recipient.anger=0;
    ours[1].buffs.set(1331,{src:foes[0],left:20,duration:20,roundEnd:20,autoId:700});
    recipient.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:701});
    for(const e of foes)for(const info of[e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
  }});
  assert.equal(recipient.anger,2);
});

test('Demon Lu Bu round-end anger share chooses an eligible ally before consuming its limited trigger', () => {
  let caster:any,recipient:any;
  fight([506020,105010,105020],{star:10,wake:1,maxRounds:1,foeCount:1,prepare(ours,foes){
    caster=ours[0];caster.anger=8;caster.speed=100000;Object.assign(caster.anger_info,{isHeal:true,healTarget:'self',healRate:0});
    ours[1].anger=0;ours[1].buffs.set(1331,{src:foes[0],left:20,duration:20,roundEnd:20,autoId:700});
    recipient=ours[2];recipient.anger=0;recipient.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:701});
    for(const e of foes)for(const info of[e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    caster.talents.skillCleanse=false;
  }});
  assert.equal(recipient.anger,2);assert.equal(caster.anger,3);assert.equal(caster.angerShareCount,1);
});

test('zero-effective healing preserves HOT and cleanse when reception is blocked', () => {
  for(const hero of [205030,305030]){
    const f=fight([hero,205010],{star:10,wake:1,realSkills:true,maxRounds:1,foeCount:1,prepare(ours,foes){
      const u=ours[0];u.speed=100000;u.anger=4;
      for(const a of ours){a.hp=10000;a.combatAttrs=new Map([[85,-10000]]);}
      ours[1].hp=1000;
      if(hero===205030)ours[1].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:700});
      for(const e of foes)for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
      if(hero===305030)u.talents.freeSkillChance=0;
    }});
    assert.ok(f.plays().some((p:any)=>p.self_group===1&&p.skill_id===hero*10+2));
    assert.ok(!f.plays().some((p:any)=>p.self_group===1&&p.skill_id===hero*10+2&&p.target_change_effs.some((e:any)=>e.key===5&&e.val>0)));
    if(hero===205030)assert.ok(f.buffs().some((p:any)=>p.buff_id===101&&p.target_id===2&&p.action_type===0));
    else assert.equal(f.buffs().filter((p:any)=>p.buff_id===403&&p.action_type===1).length,2);
  }
});

test('pure healing skips exiled allies for both healing and attached shields or HOT', () => {
  for(const hero of[205030,305030]){
    const f=fight([hero,205010,105010],{star:9,wake:1,realSkills:true,maxRounds:1,foeCount:1,prepare(ours,foes){
      ours[0].anger=0;ours[0].speed=100000;ours[0].hp=10000;ours[1].hp=1;ours[2].hp=1000;
      ours[1].buffs.set(1331,{src:foes[0],left:20,duration:20,roundEnd:20,autoId:700});
      for(const e of foes)for(const info of[e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    const casts=f.plays().filter((p:any)=>p.self_group===1&&p.skill_id===hero*10+1);
    assert.deepEqual(casts.map((p:any)=>p.target_id),[3]);
    assert.ok(casts[0].target_change_effs.some((e:any)=>e.key===5&&e.val>0));
    const buffs=f.buffs().filter((p:any)=>p.caster_group===1&&p.caster_id===1&&p.action_type===1&&[10501,404].includes(p.buff_id));
    assert.deepEqual(buffs.map((p:any)=>p.target_id),[3]);
  }
});

test('damage-drain ally selection skips exile before choosing its limited two targets and shields', () => {
  const f=fight([205060,205010,105010,105020],{star:9,wake:1,realSkills:true,maxRounds:1,foeCount:1,prepare(ours,foes){
    ours[0].anger=4;ours[0].speed=100000;ours[0].hp=10000;
    for(const [i,u]of ours.entries())if(i)u.hp=i===1?1:i*1000;
    ours[1].buffs.set(1331,{src:foes[0],left:20,duration:20,roundEnd:20,autoId:700});
    for(const e of foes)for(const info of[e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
  }});
  const heals=f.plays().filter((p:any)=>p.self_group===1&&p.self_id===1&&p.skill_id===2050602&&p.target_group===1);
  assert.deepEqual(heals.map((p:any)=>p.target_id).sort(),[3,4]);
  const shields=f.buffs().filter((p:any)=>p.caster_group===1&&p.caster_id===1&&p.buff_id===10501&&p.action_type===1);
  assert.deepEqual(shields.map((p:any)=>p.target_id).sort(),[3,4]);
});

test('receive-healing neither wastes a limited target nor cleanses poison on an exiled ally', () => {
  const f=fight([105050,105010,105020,105030,105040],{star:10,wake:1,maxRounds:1,foeCount:1,prepare(ours,foes){
    for(const [i,u]of ours.entries()){u.hp=i===0?100000:i===1?1:i*1000;u.atk=i===0?100000:1;u.anger=0;u.speed=1;}
    ours[1].buffs.set(1331,{src:foes[0],left:20,duration:20,roundEnd:20,autoId:700});
    ours[1].buffs.set(201,{src:foes[0],left:20,duration:20,autoId:701});
    foes[0].speed=100000;foes[0].anger=0;foes[0].normal_info.pickBy='highestAtk';
  }});
  const heals=f.plays().filter((p:any)=>p.self_group===1&&p.self_id===1&&p.skill_id===0&&p.target_group===1&&p.target_change_effs.some((e:any)=>e.key===5&&e.val>0));
  assert.deepEqual(heals.map((p:any)=>p.target_id).sort(),[3,4,5]);
  assert.ok(!f.buffs().some((p:any)=>p.target_group===1&&p.target_id===2&&p.buff_id===201&&p.action_type===0));
});

test('Liu Bei skill-hit recovery chooses the lowest eligible ally instead of an exiled unit', () => {
  const f=fight([205030,205010,105010],{star:6,wake:1,maxRounds:1,foeCount:1,prepare(ours,foes){
    for(const [i,u]of ours.entries()){u.hp=[100000,1,1000][i];u.atk=i===0?100000:1;u.anger=0;u.speed=1;}
    ours[1].buffs.set(1331,{src:foes[0],left:20,duration:20,roundEnd:20,autoId:700});
    foes[0].speed=100000;foes[0].anger=4;foes[0].anger_info.pickBy='highestAtk';
  }});
  assert.ok(f.plays().some((p:any)=>p.self_group===1&&p.self_id===1&&p.skill_id===0&&p.target_id===3&&p.target_change_effs.some((e:any)=>e.key===5&&e.val>=10000000)));
});

test('Sun Quan awakened link reduction belongs only to skill damage against a burning target', () => {
  for(const skill of [false,true])for(const burning of [false,true])for(const wake of [0,1]) {
    const f=fight([305070],{star:6,wake,maxRounds:1,foeCount:3,prepare(ours,foes){
      const u=ours[0];u.anger=skill?4:0;u.speed=100000;u.atk=10000;u.critRateBonus=-100000;u.combatAttrs=new Map();
      for(const info of [u.normal_info,u.anger_info])Object.assign(info,{pickBy:'highestAtk'});
      for(const [i,e]of foes.entries()){e.atk=i===0?1000:100;e.def=e.spellDef=0;e.dmgCut=0;e.combatAttrs=new Map();
        for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
        if(i>0)e.buffs.set(1701,{src:foes[0],left:20,duration:20,autoId:e.id});}
      if(burning)foes[0].buffs.set(801,{src:u,left:20,duration:20,autoId:700});
    }});
    const direct=-f.plays().find((p:any)=>p.self_group===1&&p.skill_id>0).target_change_effs.find((e:any)=>[2,3].includes(e.key)).val;
    const loss=f.buffs().filter((p:any)=>p.buff_id===1701&&p.action_type===2).flatMap((p:any)=>p.target_change_effs)
      .filter((e:any)=>[5,27].includes(e.key)).reduce((s:number,e:any)=>s-e.val,0);
    assert.ok(Math.abs(loss/direct-(wake && skill && burning ? .2 : .4))<.001,`${skill}/${burning}/${wake}: ${loss}/${direct}`);
  }
});

test('Sun Quan applies link reduction independently to each burning target of one simultaneous skill', () => {
  const f=fight([305070],{star:6,wake:1,maxRounds:1,foeCount:3,prepare(ours,foes){
    const u=ours[0];u.anger=4;u.speed=100000;u.atk=10000;u.critRateBonus=-100000;u.combatAttrs=new Map();
    Object.assign(u.anger_info,{scope:6,pickCount:3});
    for(const e of foes){e.def=e.spellDef=0;e.dmgCut=0;e.combatAttrs=new Map();for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});}
    foes[0].buffs.set(801,{src:u,left:20,duration:20,autoId:700});
    foes[2].buffs.set(1701,{src:foes[0],left:20,duration:20,autoId:701});
  }});
  const damage=(id:number)=>-f.plays().find((p:any)=>p.self_group===1&&p.skill_id===3050702&&p.target_id===id).target_change_effs.find((e:any)=>[2,3].includes(e.key)).val;
  const loss=f.buffs().filter((p:any)=>p.buff_id===1701&&p.action_type===2).flatMap((p:any)=>p.target_change_effs)
    .filter((e:any)=>[5,27].includes(e.key)).reduce((s:number,e:any)=>s-e.val,0);
  assert.equal(loss,Math.round(damage(90000)*.2)+Math.round(damage(90001)*.4));
});

test('Liu Bei awakened normal retains the stated extra anger after adding its control shield', () => {
  for(const [star,wake] of [[8,1],[9,0],[9,1]]) {
    const t=battleTalentsOf(data,{base_id:205030,star,stage:5,wake_lev:wake});
    assert.equal(t.normalAnger,star===9?1:0);
    let caster:any;
    const f=fight([205030,205010],{star,wake,realSkills:true,maxRounds:1,foeCount:1,prepare(ours,foes){
      caster=ours[0];caster.anger=0;caster.speed=100000;
      for(const e of foes)for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    assert.equal(caster.anger,star===9?3:2);assert.equal(caster.angerAdded,star===9?1:0);
    const shields=f.buffs().filter((p:any)=>p.caster_group===1&&p.caster_id===1&&p.buff_id===10501&&p.action_type===1);
    assert.equal(shields.length,star===9&&wake?1:0);
  }
});

test('Zhang Chunhua awakened guaranteed skill hits expire after the stated first two rounds', () => {
  for(const [star,wake] of [[5,1],[6,0],[6,1]]) {
    const t=battleTalentsOf(data,{base_id:105160,star,stage:5,wake_lev:wake});
    assert.equal(t.skillAlwaysHit,false);assert.equal(t.guaranteedSkillRounds,star===6&&wake?2:0);
    const f=fight([105160],{star,wake,realSkills:true,maxRounds:4,foeCount:1,prepare(ours,foes){
      const u=ours[0];u.anger=20;u.speed=100000;u.combatAttrs=new Map();
      for(const e of foes){e.combatAttrs=new Map([[79,1000000]]);for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});}
    }});
    for(let round=1;round<=4;round++){
      const cast=f.plays(round).find((p:any)=>p.self_group===1&&p.skill_id===1051602);assert.ok(cast);
      assert.equal(cast.target_change_effs.some((e:any)=>e.key===1),!(star===6&&wake&&round<=2),`${star}/${wake} round ${round}`);
    }
  }
});

test('Sima Yi awakened repeat-skill damage gains a flat twenty-four percent without enabling disabled traits', () => {
  for(const [star,wake] of [[9,1],[10,0],[10,1]]) {
    const t:any=battleTalentsOf(data,{base_id:105010,star,stage:5,wake_lev:wake});
    assert.equal(t.repeatSkillBonusPct??0,star===10&&wake?24:0);
    const run=(enabled:boolean)=>fight([105010],{star,wake,weapon:true,realSkills:true,maxRounds:3,foeCount:2,prepare(ours,foes){
      const u=ours[0];u.anger=20;u.speed=100000;u.atk=1000;u.critRateBonus=-100000;u.combatAttrs=new Map();
      u.talents.weaponFollowSkill!.chance=100; if(!enabled)u.talents.repeatSkillBonusPct=0;
      for(const e of foes){e.def=e.spellDef=0;e.dmgCut=0;e.combatAttrs=new Map();for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});}
    }});
    const base=run(false),f=run(true);
    for(let r=1;r<=3;r++){
      const casts=(g:any)=>g.actions(r).filter((a:any)=>a.skill_play_list[0]?.self_group===1&&a.skill_play_list[0]?.skill_id===1050102);
      const first=casts(f),old=casts(base);assert.equal(first.length,2);
      const dmg=(a:any)=>-a.skill_play_list[0].target_change_effs.find((e:any)=>[2,3].includes(e.key)).val;
      assert.equal(dmg(first[0]),dmg(old[0]));assert.equal(dmg(first[1]),star===10&&wake?508:dmg(old[1]));
      assert.ok(first[1].skill_play_list.every((p:any)=>p.self_change_effs.every((e:any)=>e.val===0)));
    }
  }
});

test('Cao Ren awakened unconditional skill hit remains guaranteed beyond the opening rounds', () => {
  const t=battleTalentsOf(data,{base_id:105080,star:6,stage:5,wake_lev:1});assert.equal(t.skillAlwaysHit,true);
  const f=fight([105080],{star:6,wake:1,maxRounds:4,foeCount:1,prepare(ours,foes){
    ours[0].anger=20;ours[0].speed=100000;ours[0].combatAttrs=new Map();
    foes[0].combatAttrs=new Map([[79,1000000]]);
    for(const info of [foes[0].normal_info,foes[0].anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
  }});
  for(let round=1;round<=4;round++)assert.ok(f.plays(round).filter((p:any)=>p.self_group===1&&p.skill_id===1050802).every((p:any)=>!p.target_change_effs.some((e:any)=>e.key===1)));
});

test('Sima Yi weapon repeats retain bonus but cannot trigger kill or natural-action talents', () => {
  let caster:any, targets:any[]=[];
  const f=fight([105010],{star:10,wake:1,weapon:true,realSkills:true,maxRounds:1,foeCount:2,prepare(ours,foes){
    targets=foes;caster=ours[0];caster.anger=4;caster.speed=100000;caster.atk=1000;caster.critRateBonus=-100000;caster.combatAttrs=new Map();
    caster.anger_info.rate=1;caster.talents.weaponFollowSkill!.chance=100;
    for(const e of foes){e.hp=300;e.def=e.spellDef=0;e.dmgCut=0;e.combatAttrs=new Map();}
  }});
  const casts=f.actions().filter((a:any)=>a.skill_play_list[0]?.self_group===1&&a.skill_play_list[0]?.skill_id===1050102);
  assert.equal(casts.length,2);
  assert.ok(targets.every(e=>e.deathHandled));
  assert.equal(caster.anger,2);assert.equal(caster.angerAdded,2);assert.equal(caster.damageStackPct??0,0);
  assert.ok(casts[1].skill_play_list.every((p:any)=>p.self_change_effs.every((e:any)=>e.val===0)));
});

test('Sun Quan awakened nine-star direct kill pursues once without natural normal anger', () => {
  for(const [star,wake] of [[8,1],[9,0],[9,1]]) {
    const t=battleTalentsOf(data,{base_id:305070,star,stage:5,wake_lev:wake});
    assert.equal(t.killExtraNormal,star===9&&wake===1);
    const f=fight([305070],{star,wake,maxRounds:1,foeCount:2,foeHpLeft:[1,100000000],prepare(ours,foes){
      const u=ours[0];u.anger=4;u.speed=100000;u.critRateBonus=-100000;u.combatAttrs=new Map();
      for(const e of foes)for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    const follow=f.plays().filter((p:any)=>p.self_group===1&&p.skill_id===3050701);
    assert.equal(follow.length,star===9&&wake?1:0);
    assert.ok(follow.every((p:any)=>p.self_change_effs.every((e:any)=>e.key!==9||e.val===0)));
  }
});

test('Sun Quan awakened pursuit chains actual direct kills but never pursues no kill, DOT or father protection', () => {
  for(const mode of ['chain','noKill','dot','father']) {
    const f=fight([305070],{star:9,wake:1,maxRounds:1,foeCount:3,prepare(ours,foes){
      const u=ours[0];u.anger=0;u.speed=100000;u.atk=1000;u.critRateBonus=-100000;u.combatAttrs=new Map();
      u.talents.burnSkillDamagePct=0;
      for(const [i,e] of foes.entries()){
        e.def=e.spellDef=0;e.dmgCut=0;e.combatAttrs=new Map();e.hp=(i===0||mode==='chain'&&i===1)&&mode!=='noKill'?1:1000000;
        for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
      }
      if(mode==='dot'){u.normal_info.isHeal=true;u.normal_info.healTarget='self';u.normal_info.healRate=0;foes[0].buffs.set(801,{src:u,left:20,duration:20,autoId:700});}
      if(mode==='father')foes[0].talents.unyieldRounds=2;
    }});
    const attacks=f.actions().filter((a:any)=>a.skill_play_list[0]?.self_group===1&&a.skill_play_list[0]?.skill_id===3050701);
    assert.equal(attacks.length,mode==='chain'?3:1,mode);
    assert.ok(attacks.slice(1).every((a:any)=>a.skill_play_list.every((p:any)=>p.self_change_effs.every((e:any)=>e.key!==9||e.val===0))));
  }
});

test('entering father protection grants neither direct-kill bonuses nor burning-kill recovery', () => {
  for(const protectedTarget of [false,true]) {
    let caster:any;
    const f=fight([105010],{star:6,wake:1,maxRounds:1,foeCount:2,prepare(ours,foes){
      caster=ours[0];caster.anger=4;caster.speed=100000;caster.atk=1000;caster.hp=10000;caster.critRateBonus=-100000;
      caster.talents.burningKillHealPct=10;caster.damageStackPct=0;
      foes[0].hp=1;foes[0].buffs.set(801,{src:caster,left:20,duration:20,autoId:700});
      if(protectedTarget)foes[0].talents.unyieldRounds=2;
      for(const u of foes)for(const info of [u.normal_info,u.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    assert.equal(caster.damageStackPct,protectedTarget?0:16);
    assert.equal(caster.angerAdded,protectedTarget?0:2);
    const heals=f.plays().filter((p:any)=>p.self_id===1&&p.self_group===1&&p.skill_id===0&&p.target_group===1)
      .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===5&&e.val>0);
    assert.equal(heals.length,protectedTarget?0:1);
  }
});

test('Sun Jian awakened burning skill cleanses only adjacent living Wu allies and the four described controls', () => {
  for(const [star,wake,burning,expected] of [[9,1,true,false],[10,0,true,false],[10,1,false,false],[10,1,true,true]]) {
    const t:any=battleTalentsOf(data,{base_id:305040,star,stage:5,wake_lev:wake});
    assert.deepEqual(t.burnSkillAdjacentCleanse,star===10&&wake?{realm:3,types:[1,6,5,26]}:undefined);
    const f=fight([305040,305020,305080,305010,105010],{star,wake,maxRounds:1,foeCount:1,prepare(ours,foes){
      const u=ours[0];u.pos=2;u.anger=4;u.speed=100000;
      for(const [i,a] of ours.entries()){
        if(i===0)continue; a.pos=[0,1,5,4,3][i];a.anger=0;a.speed=1000-i;
        for(const bid of [101,601,501,1901,201,801,10901])a.buffs.set(bid,{src:foes[0],left:20,duration:20,autoId:1000+i*100+bid});
      }
      if(burning)foes[0].buffs.set(801,{src:u,left:20,duration:20,autoId:700});
      for(const e of foes)for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    const cleared=f.buffs().filter((p:any)=>p.target_group===1&&p.action_type===0&&[101,601,501,1901,201,801,10901].includes(p.buff_id));
    assert.equal(cleared.length,expected?8:0);
    assert.ok(cleared.every((p:any)=>[2,3].includes(p.target_id)&&[101,601,501,1901].includes(p.buff_id)));
  }
});

test('Sun Jian burning cleanse requires a landed skill and excludes dead or exiled neighbours', () => {
  for(const mode of ['normal','miss','dead','exiled']) {
    const f=fight([305040,305020],{star:10,wake:1,maxRounds:1,foeCount:1,prepare(ours,foes){
      const u=ours[0],ally=ours[1],enemy=foes[0];u.pos=1;ally.pos=2;u.speed=100000;u.anger=mode==='normal'?0:4;
      enemy.buffs.set(801,{src:u,left:20,duration:20,autoId:700});enemy.anger=0;
      ally.buffs.set(601,{src:enemy,left:20,duration:20,autoId:701});
      if(mode==='dead'){ally.hp=0;ally.deathHandled=true;}
      if(mode==='exiled')ally.buffs.set(1331,{src:enemy,left:20,duration:20,roundEnd:20,autoId:702});
      if(mode==='miss'){enemy.combatAttrs=new Map([[79,1000000]]);u.combatAttrs=new Map();}
      for(const info of [enemy.normal_info,enemy.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    assert.ok(!f.buffs().some((p:any)=>p.buff_id===601&&p.target_group===1&&p.target_id===2&&p.action_type===0),mode);
  }
});

test('Zhou Yu and Sun Shangxiang awakened conditional immunity checks the burning caster and exact status list', () => {
  for(const [hero,immuneTypes] of [[305020,[1,6,5]],[305080,[2,8]]] as const) {
    for(const [star,wake] of [[9,1],[10,0],[10,1]]) {
      const t:any=battleTalentsOf(data,{base_id:hero,star,stage:5,wake_lev:wake});
      assert.deepEqual(t.burningSourceImmuneTypes,star===10&&wake?immuneTypes:undefined);
      assert.equal(t.burningSourceAngerImmune??false,hero===305020&&star===10&&wake===1);
    }
    for(const burning of [false,true]) for(const [bid,type] of [[101,1],[601,6],[501,5],[201,2],[801,8],[10901,38],[1901,26]]) {
      const f=fight([hero],{star:10,wake:1,maxRounds:1,foeCount:1,prepare(ours,foes){
        const u=ours[0],e=foes[0];u.anger=20;u.speed=1;u.critRateBonus=-100000;e.speed=100000;e.anger=4;e.atk=100;
        Object.assign(e.anger_info,{buffId:bid,buffChance:100,buffRounds:1,targetAngerDown:2});
        if(burning)e.buffs.set(801,{src:u,left:20,duration:20,autoId:700});
      }});
      const statuses=f.buffs().filter((p:any)=>p.buff_id===bid&&p.action_type===1&&p.caster_group===2&&p.target_group===1);
      assert.equal(statuses.length,burning&&immuneTypes.includes(type as never)?0:1,`${hero} burning=${burning} status=${type}`);
      const attack=f.plays().find((p:any)=>p.self_group===2&&p.skill_id>0&&p.target_group===1);
      const down=attack.target_change_effs.filter((e:any)=>e.key===4&&e.val<0).reduce((sum:number,e:any)=>sum-e.val,0);
      assert.equal(down,hero===305020&&burning?0:2,`${hero} burning=${burning} anger immunity`);
    }
  }
});

test('Zhou Yu burning-source immunity never prevents his own skill cost and only unlocks at awakened ten stars', () => {
  for(const [star,wake,burning,expected] of [[9,1,true,2],[10,0,true,2],[10,1,false,2],[10,1,true,0]]) {
    const f=fight([305020],{star,wake,maxRounds:1,foeCount:1,prepare(ours,foes){
      const u=ours[0],e=foes[0];u.anger=20;u.speed=1;e.anger=4;e.speed=100000;e.atk=100;
      Object.assign(e.anger_info,{buffId:601,buffChance:100,buffRounds:1,targetAngerDown:2});
      if(burning)e.buffs.set(801,{src:u,left:20,duration:20,autoId:700});
    }});
    const incoming=f.plays().find((p:any)=>p.self_group===2&&p.skill_id>0&&p.target_group===1);
    assert.equal(incoming.target_change_effs.filter((e:any)=>e.key===4&&e.val<0).reduce((n:number,e:any)=>n-e.val,0),expected);
    if(!expected){const cast=f.plays().find((p:any)=>p.self_group===1&&p.skill_id===3050202);
      assert.ok(cast.self_change_effs.some((e:any)=>e.key===9&&e.val===-4));}
  }
  for(const burning of [false,true]) {
    const f=fight([305020],{star:10,wake:1,maxRounds:1,foeCount:1,prepare(ours,foes){
      const u=ours[0],e=foes[0];u.anger=0;u.speed=100000;e.anger=0;e.speed=1;
      u.talents.normalStatus='';u.talents.skillStatus='';
      e.talents.normalHitAngerDown=1;e.talents.receiveStatus=[{name:'中毒',chance:100,trigger:'normal'}];
      for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
      if(burning)e.buffs.set(801,{src:u,left:20,duration:20,autoId:700});
    }});
    const loss=f.plays().filter((p:any)=>p.self_group===2&&p.skill_id===0&&p.target_group===1)
      .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===4&&e.val<0).reduce((n:number,e:any)=>n-e.val,0);
    assert.equal(loss,burning?0:1);
    assert.ok(f.buffs().some((p:any)=>p.caster_group===2&&p.target_group===1&&p.buff_id===201&&p.action_type===1));
  }
});

test('Huang Zhong awakened nine-star skill heals the lowest-life other ally for thirty percent of actual damage', () => {
  for (const [star,wake] of [[8,1],[9,0],[9,1]]) {
    const t = battleTalentsOf(data,{base_id:205050,star,stage:5,wake_lev:wake});
    assert.equal(t.skillDrainPct, star === 9 && wake ? 30 : 0);
    let caster: any;
    const f = fight([205050,105010,105020],{star,wake,maxRounds:1,foeCount:1,prepare(ours,foes) {
      caster = ours[0]; caster.speed = 100000; caster.anger = 4; caster.combatAttrs = new Map(); caster.critRateBonus = -100000;
      ours[1].hp = 10000; ours[2].hp = 20000;
      for (const u of [...ours.slice(1),...foes]) for (const info of [u.normal_info,u.anger_info]) Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    const cast = f.actions().find((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.self_id === 1 && a.skill_play_list[0]?.skill_id === 2050502);
    const direct = cast.skill_play_list.flatMap((p: any) => p.target_change_effs).filter((e: any) => [2,3].includes(e.key))
      .reduce((sum:number,e:any) => sum-e.val,0);
    const heals = cast.skill_play_list.filter((p:any) => p.target_group===1 && p.target_change_effs.some((e:any)=>e.key===5 && e.val>0));
    if (star===9 && wake) {assert.equal(heals.length,1);assert.equal(heals[0].target_id,2);assert.equal(heals[0].target_change_effs.find((e:any)=>e.key===5).val,Math.round(direct*.3));}
    else assert.equal(heals.length,0);
    assert.equal(caster.talents.skillTeamAnger,star>=9?1:0);
  }
});

test('Huang Zhong awakened drain respects actual damage, living allies, healing modifiers and life caps', () => {
  for(const mode of ['normal','solo','dead','invincible','modifier','cap']) {
    const f=fight([205050,...(mode==='solo'?[]:[105010])],{star:9,wake:1,maxRounds:1,foeCount:1,prepare(ours,foes){
      const u=ours[0];u.speed=100000;u.anger=mode==='normal'?0:4;u.combatAttrs=new Map();u.critRateBonus=-100000;
      if(ours[1]) {ours[1].hp=mode==='dead'?0:mode==='cap'?ours[1].hp_max-1:10000;ours[1].combatAttrs=new Map();}
      if(mode==='modifier'){u.combatAttrs.set(84,5000);ours[1].combatAttrs.set(85,-2000);}
      if(mode==='invincible') {const e=foes[0];e.invincible=true;e.buffs.set(702,{src:e,left:20,duration:20,roundEnd:20,autoId:700});}
      for(const other of [...ours.slice(1),...foes])for(const info of [other.normal_info,other.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    const cast=f.actions().find((a:any)=>a.skill_play_list[0]?.self_group===1&&a.skill_play_list[0]?.self_id===1&&a.skill_play_list[0]?.skill_id>0);
    const heals=cast.skill_play_list.filter((p:any)=>p.target_group===1).flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===5&&e.val>0);
    if(['normal','solo','dead','invincible'].includes(mode)) assert.equal(heals.length,0);
    else {const dmg=cast.skill_play_list.filter((p:any)=>p.target_group===2).flatMap((p:any)=>p.target_change_effs).filter((e:any)=>[2,3].includes(e.key)).reduce((s:number,e:any)=>s-e.val,0);
      assert.equal(heals.length,1);assert.equal(heals[0].val,mode==='cap'?1:Math.round(Math.round(dmg*.3)*1.5*.8));}
  }
});

test('Cao Zhi awakened nine-star direct kill guarantees next-round criticals and not later rounds', () => {
  for(const [star,wake] of [[8,1],[9,0],[9,1]]) {
    const t=battleTalentsOf(data,{base_id:105130,star,stage:5,wake_lev:wake});
    assert.equal(t.killNextRoundCrit,star===9 && wake===1);
    const f=fight([105130],{star,wake,maxRounds:3,foeCount:2,foeHpLeft:[1,100000000],prepare(ours,foes){
      ours[0].anger=4;ours[0].anger_info.selfAnger=4;ours[0].speed=100000;ours[0].combatAttrs=new Map();ours[0].critRateBonus=-100000;
      for(const u of foes)for(const info of [u.normal_info,u.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    const hit=(round:number)=>f.plays(round).find((p:any)=>p.self_group===1 && p.skill_id===1051302 && p.target_id===90001).target_change_effs.find((e:any)=>[2,3].includes(e.key));
    assert.equal(hit(1).key,3);assert.equal(hit(2).key,star===9&&wake?3:2);assert.equal(hit(3).key,2);
  }
});

test('Xu Shu awakened ten-star damage bypasses forty percent of a direct shield without double-counting tactics', () => {
  for(const [star,wake,tactic,pct] of [[9,1,0,0],[10,0,0,0],[10,1,0,40],[10,1,25,40],[10,1,60,60]]) {
    const t:any=battleTalentsOf(data,{base_id:205140,star,stage:5,wake_lev:wake});
    assert.equal(t.shieldBypassPct??0,star===10&&wake?40:0);
    let enemy:any;
    const f=fight([205140],{star,wake,maxRounds:1,foeCount:1,prepare(ours,foes){
      const u=ours[0];u.anger=0;u.speed=100000;u.atk=1000;u.critRateBonus=-100000;u.combatAttrs=new Map();u.talents.tacticsShieldBypassPct=tactic;
      enemy=foes[0];enemy.def=enemy.spellDef=0;enemy.dmgCut=0;enemy.combatAttrs=new Map();
      enemy.shield=100000;enemy.buffs.set(1512,{src:enemy,left:20,duration:20,roundEnd:20,autoId:700,shieldLeft:100000});
      for(const info of [enemy.normal_info,enemy.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});
    }});
    const indirect=f.plays().filter((p:any)=>p.self_group===1&&p.self_id===1&&p.skill_id===0&&p.target_group===2)
      .flatMap((p:any)=>p.target_change_effs).filter((e:any)=>e.key===5&&e.val<0).reduce((sum:number,e:any)=>sum-e.val,0);
    assert.equal(indirect,10*pct);assert.equal(enemy.shield,100000-1000*(1-pct/100));
  }
});

test('Xu Shu awakened bypass does not create damage without a barrier or through invincibility and death', () => {
  for(const mode of ['noShield','invincible','dead']) {
    const f=fight([205140],{star:10,wake:1,maxRounds:1,foeCount:2,prepare(ours,foes){
      const u=ours[0];u.speed=100000;u.anger=0;u.atk=1000;u.combatAttrs=new Map();u.critRateBonus=-100000;
      for(const e of foes) {e.def=e.spellDef=0;e.dmgCut=0;e.combatAttrs=new Map();for(const info of [e.normal_info,e.anger_info])Object.assign(info,{isHeal:true,healTarget:'self',healRate:0});}
      const e=foes[0];if(mode!=='noShield'){e.shield=100000;e.buffs.set(1512,{src:e,left:20,duration:20,roundEnd:20,autoId:700,shieldLeft:100000});}
      if(mode==='dead'){e.hp=0;e.deathHandled=true;}
      if(mode==='invincible'){e.invincible=true;e.buffs.set(702,{src:e,left:20,duration:20,roundEnd:20,autoId:701});}
    }});
    assert.ok(!f.plays().some((p:any)=>p.self_group===1&&p.self_id===1&&p.skill_id===0&&p.target_group===2&&p.target_change_effs.some((e:any)=>e.key===5&&e.val<0)));
  }
});

test('Demon Zhang Fei awakened sleep and intimidation clauses unlock at six, nine and ten stars', () => {
  for (const [star, wake] of [[5,1], [6,0], [6,1], [8,1], [9,1], [10,1]]) {
    const t: any = battleTalentsOf(data, { base_id: 506010, star, stage: 5, wake_lev: wake });
    assert.deepEqual(t.receiveStatus.find((s: any) => s.name === '沉睡'), wake && star >= 6
      ? { chance: 25, name: '沉睡', trigger: 'direct', rounds: 1, livingOnly: true } : undefined);
    assert.deepEqual(t.sleepDeathStatus, wake && star >= 9 ? { chance: 25, rounds: 1 } : undefined);
    assert.deepEqual(t.openingIntimidation, wake && star >= 10
      ? { chance: 100, damageCut: 50, critDamageCut: 20, rounds: 1 } : undefined);
  }
});

function demonZhangFeiFight(options: { star?: number; wake?: number; receive?: boolean; transfer?: boolean; intimidate?: boolean;
  crit?: boolean; lethal?: boolean; immune?: boolean; exiled?: boolean; father?: boolean; revive?: boolean; sleeping?: boolean; seed?: number;
  shielded?: boolean; sourceDead?: boolean; everyoneSleeping?: boolean } = {}) {
  let units: any[] = [];
  const f = fight([506010,105010], { stars: [options.star ?? 10, 5], wake: options.wake ?? 1, maxRounds: 2, foeCount: 3, crit: options.crit,
    prepare(ours, foes) {
      units = [...ours, ...foes];
      for (const [i,u] of units.entries()) {
        u.hp = u.hp_max = 1000000; u.atk = 1000; u.def = u.spellDef = 0; u.speed = 10000 - i * 100; u.anger = 0;
        u.combatAttrs = new Map(); u.critRateBonus = options.crit ? 100000 : -100000;
        if (u !== ours[0]) u.talents = battleTalentsOf(data, { base_id: 0 });
        for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 0, buffId: 0 });
      }
      const source: any = ours[0];
      if (options.sourceDead) source.hp = 0;
      if (!options.receive) source.talents.receiveStatus = [];
      if (!options.transfer) source.talents.sleepDeathStatus = undefined;
      if (!options.intimidate) source.talents.openingIntimidation = undefined;
      source.talents.sleepSkipAttackPct = 0; source.talents.sleepBreakHpPct = 0;
      if (options.receive) {
        source.speed = 1; foes[0].speed = 100000; foes[0].id += (options.seed ?? 0) * 10;
        Object.assign(foes[0].normal_info, { isHeal: false, rate: 10000, scope: 1 });
        if (options.lethal) source.hp = 1;
        if (options.immune) foes[0].talents.controlImmuneTypes = [38];
        if (options.exiled) source.buffs.set(1331, { src: foes[0], left: 20, duration: 20, autoId: 700, roundEnd: 20 });
        if (options.shielded) { source.invincible = true; source.buffs.set(702, { src: source, left: 20, duration: 20, autoId: 703, roundEnd: 20 }); }
      }
      if (options.transfer) {
        ours[1].speed = 100000; ours[1].pos = 1; source.pos = 4;
        Object.assign(ours[1].normal_info, { isHeal: false, rate: 10000, scope: 1 });
        foes[0].hp = 1; foes[0].id += (options.seed ?? 0) * 10;
        if (options.sleeping !== false) foes[0].buffs.set(10901, { src: source, left: 20, duration: 20, autoId: 701 });
        if (options.immune) for (const u of foes.slice(1)) u.talents.controlImmuneTypes = [38];
        if (options.exiled) source.buffs.set(1331, { src: foes[0], left: 20, duration: 20, autoId: 702, roundEnd: 20 });
        if (options.father) foes[0].talents.unyieldRounds = 2;
        if (options.revive) {
          foes[2].talents.revivePct = foes[2].talents.reviveRealmPct = .1;
          Object.assign(foes[0].normal_info, { isHeal: false, rate: 10000, scope: 1 });
        }
        if (options.everyoneSleeping) for (const u of foes.slice(1))
          u.buffs.set(10901, { src: source, left: 20, duration: 20, autoId: 800 + u.id });
      }
      if (options.intimidate) {
        foes[1].atk = 2000;
        for (const u of foes) Object.assign(u.normal_info, { isHeal: false, rate: 10000, scope: 1 });
      }
    } });
  return { ...f, units };
}

test('Demon Zhang Fei retaliates with one-turn sleep at the real twenty-five percent probability', () => {
  let successes = 0;
  for (let seed = 0; seed < 32; seed++) {
    const f = demonZhangFeiFight({ star: 6, receive: true, seed });
    const statuses = f.buffs().filter((p: any) => p.buff_id === 10901 && p.action_type === 1 && p.caster_group === 1);
    if (statuses.length) successes++;
    assert.ok(statuses.every((p: any) => p.caster_id === 1 && p.target_id === 90000 + seed * 10 && p.duration === 1));
  }
  assert.ok(successes > 0 && successes < 32, `real sleep outcomes: ${successes}/32`);
  for (const flags of [{ wake: 0 }, { star: 5 }, { lethal: true }, { immune: true }, { exiled: true }, { shielded: true }, { sourceDead: true }]) {
    const f = demonZhangFeiFight({ star: 6, receive: true, ...flags });
    assert.ok(!f.buffs().some((p: any) => p.buff_id === 10901 && p.action_type === 1 && p.caster_group === 1));
  }
});

test('Demon Zhang Fei transfers sleep once from a sleeping enemy death to one living nonsleeping enemy', () => {
  let successes = 0;
  for (let seed = 0; seed < 32; seed++) {
    const f = demonZhangFeiFight({ transfer: true, seed });
    const statuses = f.buffs().filter((p: any) => p.buff_id === 10901 && p.action_type === 1 && p.caster_group === 1);
    assert.ok(statuses.length <= 1);
    if (statuses.length) { successes++; assert.ok(statuses[0].target_id === 90001 || statuses[0].target_id === 90002); assert.equal(statuses[0].duration, 1); }
  }
  assert.ok(successes > 0 && successes < 32, `death sleep outcomes: ${successes}/32`);
  for (const flags of [{ wake: 0 }, { star: 8 }, { sleeping: false }, { immune: true }, { exiled: true }, { father: true },
    { sourceDead: true }, { everyoneSleeping: true }]) {
    const f = demonZhangFeiFight({ transfer: true, ...flags });
    assert.ok(!f.buffs().some((p: any) => p.buff_id === 10901 && p.action_type === 1 && p.caster_group === 1));
  }
});

test('Demon Zhang Fei death sleep snapshot is consumed once even when the victim revives and dies again', () => {
  let transfers = 0;
  for (let seed = 0; seed < 24; seed++) {
    const f = demonZhangFeiFight({ transfer: true, revive: true, seed });
    const victim = f.units[2];
    assert.equal(victim.sleepingAtDeath, false); assert.equal(victim.deathHandled, true);
    assert.ok(f.plays().some((p: any) => p.target_id === 90000 + seed * 10 && p.target_change_effs.some((e: any) => e.key === 13 && e.val === 1000)));
    const statuses = f.rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list))
      .filter((p: any) => p.buff_id === 10901 && p.action_type === 1 && p.caster_group === 1);
    assert.ok(statuses.length <= 1); transfers += statuses.length;
  }
  assert.ok(transfers > 0);
});

test('Demon Zhang Fei opening intimidation reduces the highest attack enemy for exactly the first round', () => {
  for (const crit of [false,true]) {
    const f = demonZhangFeiFight({ intimidate: true, crit });
    const added = f.buffs().filter((p: any) => p.buff_id === 10951 && p.action_type === 1);
    assert.equal(added.length, 1); assert.equal(added[0].target_group, 2); assert.equal(added[0].target_id, 90001);
    assert.equal(added[0].duration, 1);
    assert.equal(f.buffs().filter((p: any) => p.buff_id === 10951 && p.action_type === 0).length, 1);
    const damage = (round: number) => -f.plays(round).find((p: any) => p.self_group === 2 && p.self_id === 90001 && p.skill_id > 0)
      .target_change_effs.find((e: any) => [2,3].includes(e.key)).val;
    assert.equal(damage(1), crit ? 1300 : 1000); assert.equal(damage(2), crit ? 3000 : 2000);
    assert.equal(f.units[3].combatAttrs.get(18) ?? 0, 0);
  }
  for (const flags of [{ star: 9 }, { wake: 0 }, { sourceDead: true }]) {
    const f = demonZhangFeiFight({ intimidate: true, ...flags });
    assert.ok(!f.buffs().some((p: any) => p.buff_id === 10951 && p.action_type === 1));
  }
});

test('Xu Shu enemy-death pursuit unlocks at nine stars with the real awakened life damage', () => {
  assert.equal(battleTalentsOf(data, { base_id: 205140, star: 8, stage: 5, wake_lev: 1 }).enemyDeathSkill, undefined);
  assert.deepEqual(battleTalentsOf(data, { base_id: 205140, star: 9, stage: 5 }).enemyDeathSkill, { rate: 48, hpPct: 0 });
  assert.deepEqual(battleTalentsOf(data, { base_id: 205140, star: 9, stage: 5, wake_lev: 1 }).enemyDeathSkill, { rate: 48, hpPct: 7.5 });
});

function xushuPursuit(options: { wake?: number; star?: number; kills?: number; chain?: boolean; blocked?: boolean; dead?: boolean; fatigue?: boolean; dot?: boolean; revived?: boolean; father?: boolean } = {}) {
  return fight([205140, 105010], { stars: [options.star ?? 10, 5], wake: options.wake ?? 0, foeCount: 6,
    ourHp: options.dead ? { '1': 0 } : undefined, prepare(ours, foes) {
      for (const [i, u] of [...ours, ...foes].entries()) {
        u.atk = 1000; u.hp = u.hp_max = 1000000; u.def = u.spellDef = 0; u.anger = 0;
        u.speed = 1000 - i * 10; u.combatAttrs = new Map(); u.critRateBonus = -100000;
        if (u !== ours[0]) u.talents = battleTalentsOf(data, { base_id: 0 });
        Object.assign(u.normal_info, { isHeal: true, healTarget: 'self', healRate: 0 });
      }
      const xu = ours[0], killer = ours[1]; xu.speed = 1; killer.speed = 100000;
      Object.assign(xu.anger_info, { rate: 10000, selfAnger: 1, selfAngerMinTargets: 0 });
      xu.talents.skillAnger = 2;
      Object.assign(killer.normal_info, { isHeal: false, rate: 10000, scope: 6, pickCount: 6 });
      if (options.blocked) xu.buffs.set(1331, { src: foes[0], left: 20, duration: 20, autoId: 701, roundEnd: 20 });
      if (options.fatigue) { xu.hp = 1000; xu.buffs.set(2502, { src: foes[0], left: 20, duration: 20, autoId: 702 }); }
      for (let i = 0; i < (options.kills ?? 1); i++) foes[i].hp = 1;
      if (options.chain) { foes[1].hp = 300; killer.pos = 1; xu.pos = 2; killer.normal_info.scope = 1; }
      if (options.dot) {
        killer.normal_info.isHeal = true;
        foes[0].buffs.set(801, { src: killer, left: 20, duration: 20, autoId: 703 });
      }
      if (options.revived) { foes[5].talents.revivePct = 50; foes[5].talents.reviveRealmPct = 50; }
      if (options.father) foes[0].talents.unyieldRounds = 2;
    } });
}
const xushuCasts = (f: any, round = 1) => f.actions(round).filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.self_id === 1 && a.skill_play_list[0]?.skill_id === 2051402 &&
  !a.skill_play_list.some((p: any) => p.self_change_effs.some((e: any) => e.key === 9 && e.val < 0)));

test('Xu Shu pursues each enemy death once, attacks the two occupied columns and preserves cast anger and stacking', () => {
  const f = xushuPursuit({ kills: 2 }); const casts = xushuCasts(f);
  assert.equal(casts.length, 2);
  assert.deepEqual(casts[0].skill_play_list.map((p: any) => p.target_id), [90002, 90003, 90005]);
  assert.ok(casts.every((a: any) => a.skill_play_list.flatMap((p: any) => p.self_change_effs).every((e: any) => e.key !== 9 || e.val === 0)));
  assert.equal(casts[0].skill_play_list.flatMap((p: any) => p.self_change_effs).find((e: any) => e.key === 4)?.val, 1);
  const damage = (a: any) => -a.skill_play_list.find((p: any) => p.target_id === 90003).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.ok(damage(casts[1]) > damage(casts[0]));
  assert.equal(f.actions().filter((a: any) => a.order < casts[1].order + 2).flatMap((a: any) => a.skill_play_list).filter((p: any) => p.skill_id === 0 && p.self_id === 1 && p.self_group === 1 && p.target_id === 1 && p.target_group === 1).flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 2).length, 2);
});

test('Xu Shu awakened pursuit adds maximum-life damage and chains newly killed enemies without replaying deaths', () => {
  const normal = xushuPursuit({ star: 9 }), awake = xushuPursuit({ star: 9, wake: 1 });
  const extra = awake.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 5 && e.val === -75000));
  assert.equal(extra.length, 4);
  assert.ok(!normal.plays().some((p: any) => p.self_id === 1 && p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 5 && e.val === -75000)));
  assert.equal(xushuCasts(xushuPursuit({ chain: true })).length, 2);
});

test('Xu Shu pursuit respects unlocks, death, exile, fatigue, revival and delayed father-protection deaths', () => {
  assert.equal(xushuCasts(xushuPursuit({ star: 8 })).length, 0);
  assert.equal(xushuCasts(xushuPursuit({ dead: true })).length, 0);
  assert.equal(xushuCasts(xushuPursuit({ blocked: true })).length, 0);
  assert.equal(xushuCasts(xushuPursuit({ kills: 2, fatigue: true })).length, 1);
  assert.equal(xushuCasts(xushuPursuit({ revived: true })).length, 1);
  const father = xushuPursuit({ father: true });
  assert.equal(xushuCasts(father).length, 0); assert.equal(xushuCasts(father, 2).length, 1);
  assert.equal(xushuCasts(xushuPursuit({ dot: true })).length, 1);
});

test('Xu Shu enemy-side observer pursues ally kills and skips a fully defeated enemy team', () => {
  let foeId = 0;
  const f = fight([105010, 105020], { foeCount: 2, ourHp: { '1': 1 }, prepare(ours, foes) {
    for (const u of [...ours, ...foes]) {
      u.talents = battleTalentsOf(data, { base_id: 0 }); u.anger = 0; u.combatAttrs = new Map();
      u.critRateBonus = -100000; u.atk = 1000;
      for (const info of [u.normal_info, u.anger_info]) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 0 });
    }
    foes[0].talents = battleTalentsOf(data, { base_id: 205140, star: 9, stage: 5, wake_lev: 1 });
    foes[0].anger_skill = 2051402; foes[0].anger_info.isHeal = false; foeId = foes[0].id;
    foes[1].speed = 100000; foes[1].pos = 1;
    Object.assign(foes[1].normal_info, { isHeal: false, scope: 1, rate: 10000 });
  } });
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 2 && a.skill_play_list[0]?.self_id === foeId && a.skill_play_list[0]?.skill_id === 2051402);
  assert.equal(casts.length, 1); assert.equal(casts[0].skill_play_list[0].target_group, 1); assert.equal(casts[0].skill_play_list[0].target_id, 2);
  assert.equal(xushuCasts(xushuPursuit({ kills: 6 })).length, 0);
});

test('Xu Shu post-skill damage stacks improve normal attacks while Xu Chu remains skill-only', () => {
  const damage = (hero: number, enabled: boolean) => {
    const f = fight([hero], { star: 10, prepare(ours, foes) {
      const u = ours[0]; u.anger = 4; u.combatAttrs = new Map(); u.critRateBonus = -100000;
      if (!enabled) { u.talents.damageAfterSkillPct = 0; u.talents.skillDamageStackPct = 0; }
      u.talents.extraNormal = false; u.talents.killExtraNormal = false;
      u.anger_info.selfAnger = 2;
      for (const foe of foes) for (const info of [foe.normal_info, foe.anger_info]) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 0 });
    } });
    return -f.plays(2).find((p: any) => p.self_group === 1 && p.skill_id === hero * 10 + 1).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  };
  assert.ok(damage(205140, true) > damage(205140, false) * 1.1);
  assert.equal(damage(105130, true), damage(105130, false));
  assert.equal(battleTalentsOf(data, { base_id: 205140, star: 10, stage: 5 }).damageAfterSkillPct, 12);
});

test('Zhang Fei awakened post-skill damage unlocks at nine stars and stops at two stacks', () => {
  for (const [star, wake, pct, cap] of [[8, 1, undefined, undefined], [9, 0, undefined, undefined],
    [9, 1, 15, 2], [10, 1, 15, 2]] as const) {
    const t: any = battleTalentsOf(data, { base_id: 205080, star, stage: 5, wake_lev: wake });
    assert.equal(t.damageAfterSkillPct, pct); assert.equal(t.damageAfterSkillCap, cap);
  }
  let unit: any;
  const f = fight([205080], { star: 9, wake: 1, realSkills: true, maxRounds: 5, foeCount: 1, prepare(ours, foes) {
    unit = ours[0]; unit.anger = 4; unit.anger_info.selfAnger = 4; unit.speed = 100000;
    unit.combatAttrs = new Map(); unit.critRateBonus = -100000; unit.damageStackPct = 17;
    // Isolate stack growth from the separately tested thirty-percent pursuit damage.
    unit.talents.skillRepeatNormalHpPct = 0;
    for (const info of [foes[0].normal_info, foes[0].anger_info]) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 0 });
  } });
  const damage = f.rec.round_list.map((r: any) => {
    const p = r.skill_action_list.flatMap((a: any) => a.skill_play_list).find((p: any) => p.self_group === 1 && p.skill_id === 2050802);
    return -p.target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  });
  assert.equal(unit.damageStackPct, 47);
  assert.ok(damage[1] > damage[0]); assert.ok(damage[2] > damage[1]);
  assert.equal(damage[3], damage[2]); assert.equal(damage[4], damage[2]);
  const normals = f.rec.round_list.map((r: any) => {
    const p = r.skill_action_list.flatMap((a: any) => a.skill_play_list).find((p: any) => p.self_group === 1 && p.skill_id === 2050801);
    return -p.target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  });
  assert.ok(normals[1] > normals[0]); assert.equal(normals[2], normals[1]); assert.equal(normals[4], normals[1]);
});

test('Zhang Fei post-skill cap persists across stages and normal attacks keep both earned stacks', () => {
  let unit: any;
  const f = fight([205080], { star: 9, wake: 1, maxRounds: 1, stages: Array.from({ length: 4 }, () =>
    ({ foes: [{ base_id: 403010, pos: 1, star: 3, lev: 1 }] })), prepare(ours) {
      unit = ours[0]; unit.anger = 20; unit.speed = 100000; unit.atk = 1000000000000;
      unit.combatAttrs = new Map(); unit.critRateBonus = -100000; unit.damageStackPct = 17;
    } });
  assert.equal(f.rec.round_list.length, 4); assert.equal(unit.damageAfterSkillStacks, 2);
  assert.equal(unit.damageStackPct, 47);
  assert.ok(f.rec.round_list.every((r: any) => r.skill_action_list.some((a: any) => a.skill_play_list
    .some((p: any) => p.skill_id === 2050802))));
});

test('Zhang He awakened ally invincibility grants one anger to himself and the actual recipient', () => {
  for (const wake of [0, 1]) {
    const t: any = battleTalentsOf(data, { base_id: 105040, star: 6, stage: 5, wake_lev: wake });
    assert.equal(t.invincibleAllyAnger ?? 0, wake);
    const f = fight([105040,105020], { star: 6, wake, maxRounds: 1, foeCount: 1, prepare(ours) {
      ours[0].anger = 4; ours[0].speed = 100000; ours[1].anger = 0; ours[1].speed = 100;
    } });
    const grants = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 1)
      .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 4 && e.val > 0).map((e: any) => [p.target_id,e.val]));
    assert.deepEqual(grants.sort((a: number[], b: number[]) => a[0] - b[0]), wake ? [[1,1],[2,1]] : []);
    assert.ok(f.buffs().some((p: any) => p.buff_id === 702 && p.target_id === 2 && p.action_type === 1));
  }
});

test('Zhang Fei awakened skill-born repeated normal adds thirty percent maximum HP only to that follow-up', () => {
  for (const [wake, anger] of [[0, 4], [1, 4], [1, 0]] as const) {
    let expected = 0;
    const f = fight([205080], { star: 6, wake, realSkills: true, maxRounds: 1, foeCount: 1, prepare(ours, foes) {
      ours[0].anger = anger; ours[0].speed = 100000; ours[0].critRateBonus = -100000; expected = Math.round(foes[0].hp_max * .3);
    } });
    const damage = f.plays().filter((p: any) => p.skill_id === 0 && p.self_group === 1 && p.target_group === 2)
      .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 5 && e.val < 0).map((e: any) => -e.val));
    assert.deepEqual(damage, wake && anger ? [expected] : []);
  }
});

test('Zhang He shield anger is not granted without a living ally and never counts a dead recipient', () => {
  for (const deadAlly of [false, true]) {
    const f = fight(deadAlly ? [105040,105020] : [105040], { star: 6, wake: 1, maxRounds: 1, foeCount: 1,
      ourHp: deadAlly ? { '2': 0 } : undefined, prepare(ours) { ours[0].anger = 4; ours[0].speed = 100000; } });
    assert.ok(!f.plays().some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 1 &&
      p.target_change_effs.some((e: any) => e.key === 4 && e.val > 0)));
  }
});

test('Sun Jian awakened burning-attacker fury requires real direct damage and never counts unburned attackers', () => {
  for (const [wake, burning, blocked] of [[0,true,false],[1,false,false],[1,true,false],[1,true,true]] as const) {
    const f = fight([305040], { star: 6, wake, maxRounds: 1, foeCount: 1, prepare(ours, foes) {
      ours[0].anger = 0; foes[0].anger = 0; foes[0].speed = 100000;
      if (burning) foes[0].buffs.set(801, { src: ours[0], left: 5, duration: 5, autoId: 888 });
      if (blocked) { ours[0].buffs.set(701, { src: ours[0], left: 5, duration: 5, autoId: 889 }); ours[0].invincible = true; }
    } });
    const grants = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 1)
      .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 4 && e.val > 0));
    assert.deepEqual(grants.map((e: any) => e.val), wake && burning && !blocked ? [1] : []);
  }
});

test('Yuan Shao awakened six-star skill drains thirty percent actual damage to himself only', () => {
  for (const [wake, anger] of [[0,4],[1,4],[1,0]] as const) {
    const f = fight([405070], { star: 6, wake, maxRounds: 1, foeCount: 2, ourHp: { '1': 1000000 }, prepare(ours) {
      ours[0].anger = anger; ours[0].speed = 100000; ours[0].critRateBonus = -100000;
    } });
    const damage = f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 4050702 && p.target_group === 2)
      .flatMap((p: any) => p.target_change_effs.filter((e: any) => [2,3].includes(e.key))).reduce((sum: number,e: any) => sum - e.val, 0);
    const heals = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.target_group === 1 && p.target_id === 1)
      .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 5 && e.val > 0).map((e: any) => e.val));
    assert.deepEqual(heals, wake && anger ? [Math.round(damage * .3)] : []);
  }
});

test('Sun Shangxiang awakened skill adds one extra fury for burning targets once per cast, never on normals or misses', () => {
  for (const [wake, burning, anger, misses] of [[0,true,4,false],[1,false,4,false],[1,true,4,false],
    [1,true,0,false],[1,true,4,true]] as const) {
    const f = fight([305080], { star: 6, wake, maxRounds: 1, foeCount: 3, foeEvasion: misses ? 10000 : 0, prepare(ours, foes) {
      ours[0].anger = anger; ours[0].speed = 100000;
      for (const u of foes) if (burning) u.buffs.set(801, { src: ours[0], left: 5, duration: 5, autoId: 800 + u.id });
    } });
    const gains = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 1)
      .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 4 && e.val > 0)).reduce((s: number,e: any) => s+e.val,0);
    assert.equal(gains, anger ? 1 + Number(!!wake && burning && !misses) : 0);
  }
});

test('Yuan Shao skill drain respects actual damage healing modifiers life cap and zero damage', () => {
  for (const mode of ['modified','cap','blocked']) {
    let missing = 0;
    const f = fight([405070], { star: 6, wake: 1, maxRounds: 1, foeCount: 1, prepare(ours, foes) {
      ours[0].anger = 4; ours[0].speed = 100000; ours[0].critRateBonus = -100000;
      missing = mode === 'cap' ? 1 : 1000000; ours[0].hp = ours[0].hp_max - missing;
      if (mode === 'modified') { ours[0].combatAttrs.set(84, 5000); ours[0].combatAttrs.set(85, 2000); }
      if (mode === 'blocked') { foes[0].invincible = true; foes[0].buffs.set(701, { src: foes[0], left: 5, duration: 5, autoId: 888 }); }
    } });
    const dmg = f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 4050702 && p.target_group === 2)
      .flatMap((p: any) => p.target_change_effs.filter((e: any) => [2,3].includes(e.key))).reduce((s: number,e: any) => s-e.val,0);
    const gain = f.plays().filter((p: any) => p.self_group === 1 && p.target_group === 1 && p.target_id === 1)
      .flatMap((p: any) => p.target_change_effs.filter((e: any) => e.key === 5 && e.val > 0)).reduce((s: number,e: any) => s+e.val,0);
    assert.equal(gain, mode === 'blocked' ? 0 : Math.min(missing, Math.round(Math.round(dmg * .3) * (mode === 'modified' ? 1.8 : 1))));
  }
});

test('Dong Zhuo awakened recovery is fifty percent normal damage or thirty percent skill damage at exact milestones', () => {
  for (const [star,wake,skill,pct] of [[6,0,false,0],[6,1,false,50],[6,1,true,0],[9,1,true,0],
    [10,0,true,0],[10,1,true,30],[10,1,false,50]] as const) {
    const f = fight([405040], { star,wake,maxRounds:1,foeCount:1,prepare(ours,foes) {
      ours[0].anger=0; ours[0].speed=1; ours[0].hp=1000000; ours[0].combatAttrs=new Map();
      foes[0].anger=skill?4:0; foes[0].speed=100000; foes[0].critRateBonus=-100000;
    } });
    const damage=f.plays().filter((p:any)=>p.self_group===2&&p.skill_id>0&&p.target_group===1)
      .flatMap((p:any)=>p.target_change_effs.filter((e:any)=>[2,3].includes(e.key))).reduce((s:number,e:any)=>s-e.val,0);
    const recovery=f.plays().filter((p:any)=>p.self_group===1&&p.self_id===1&&p.skill_id===0&&p.target_group===1&&p.target_id===1)
      .flatMap((p:any)=>p.target_change_effs.filter((e:any)=>e.key===5&&e.val>0)).reduce((s:number,e:any)=>s+e.val,0);
    assert.ok(damage>0); assert.equal(recovery,Math.round(damage*pct/100),`${star}/${wake}/${skill}`);
  }
});

test('Dong Zhuo damage recovery uses healing modifiers and never revives or heals zero-damage hits', () => {
  for (const mode of ['modified','dead','blocked','exiled']) {
    const f = fight([405040,105020], { star:6,wake:1,maxRounds:1,foeCount:1,ourHp:{'1':mode==='dead'?1:1000000},prepare(ours,foes) {
      ours[0].anger=0; ours[0].speed=1; ours[0].combatAttrs=new Map();
      foes[0].anger=0; foes[0].speed=100000; foes[0].critRateBonus=-100000;
      if(mode==='modified'){ours[0].combatAttrs.set(84,5000);ours[0].combatAttrs.set(85,2000);}
      if(mode==='dead')foes[0].atk=100000000;
      if(mode==='blocked'){ours[0].invincible=true;ours[0].buffs.set(701,{src:ours[0],left:5,duration:5,autoId:888});}
      if(mode==='exiled')ours[0].buffs.set(1331,{src:ours[0],left:5,duration:5,roundEnd:2,autoId:888});
    }});
    const hits=f.plays().filter((p:any)=>p.self_group===2&&p.skill_id>0&&p.target_group===1&&p.target_id===1)
      .flatMap((p:any)=>p.target_change_effs.filter((e:any)=>[2,3].includes(e.key))).reduce((s:number,e:any)=>s-e.val,0);
    const heal=f.plays().filter((p:any)=>p.self_group===1&&p.self_id===1&&p.skill_id===0&&p.target_group===1&&p.target_id===1)
      .flatMap((p:any)=>p.target_change_effs.filter((e:any)=>e.key===5&&e.val>0)).reduce((s:number,e:any)=>s+e.val,0);
    assert.equal(heal,mode==='modified'?Math.round(hits*.5*1.8):0,mode);
    if(mode==='dead')assert.equal(f.rec.our_hp_left['1'],0);
  }
});

test('Guo Jia awakened silence chance adds fifteen points for each missing skill target', () => {
  const t: any = battleTalentsOf(data,{base_id:105070,star:6,stage:5,wake_lev:1});
  assert.deepEqual(t.silenceMissingTargets,{capacity:3,pct:15});
  for(const star of [6,9])for(const count of [1,2,3]) {
    const chance=(star===9?65:40)+15*(3-count);
    for(let id=1;id<=20;id++) {
      const f=fight([105070],{star,wake:1,maxRounds:1,foeCount:count,realSkills:true,prepare(ours) {
        ours[0].id=id;ours[0].anger=4;ours[0].speed=100000;
      }});
      const cast=f.actions().find((a:any)=>a.skill_play_list.some((p:any)=>p.self_group===1&&p.skill_id===1050702));
      for(let pos=1;pos<=count;pos++) {
        let seed=Math.imul(1,0x9e3779b1)^Math.imul(cast.order,0x85ebca6b)^Math.imul(pos,0xc2b2ae35)^Math.imul(id,0x27d4eb2d);
        seed^=seed>>>16;seed=Math.imul(seed,0x85ebca6b);seed^=seed>>>13;seed=Math.imul(seed,0xc2b2ae35);seed^=seed>>>16;
        const added=f.buffs().some((p:any)=>p.buff_id===601&&p.action_type===1&&p.caster_group===1&&p.target_id===89999+pos);
        assert.equal(added,(seed>>>0)%100<chance,`${star}/${count}/${id}/${pos}`);
      }
    }
  }
});

test('Guo Jia awakened successful silence grants one fury per actual accepted target and ignores immunity', () => {
  for(const [wake,immune]of [[0,false],[1,false],[1,true]] as const) {
    const f=fight([105070],{star:9,wake,maxRounds:1,foeCount:3,prepare(ours,foes) {
      ours[0].anger=4;ours[0].speed=100000;
      ours[0].talents.skillStatus='施放技能后，有100%概率为目标添加沉默状态，持续1回合';
      if(immune)foes[0].talents.controlImmuneTypes=[6];
    }});
    const applied=f.buffs().filter((p:any)=>p.buff_id===601&&p.action_type===1&&p.caster_group===1).length;
    assert.equal(applied,immune?2:3);
    const gain=f.plays().filter((p:any)=>p.self_group===1&&p.self_id===1&&p.target_group===1&&p.target_id===1)
      .flatMap((p:any)=>p.target_change_effs.filter((e:any)=>e.key===4&&e.val>0)).reduce((s:number,e:any)=>s+e.val,0);
    assert.equal(gain,1+(wake?applied:0));
  }
});

test('Guo Jia silence fury stays locked below nine stars and never triggers for fully missed skills', () => {
  for(const [star,wake,bonus,success] of [[5,1,undefined,undefined],[6,0,undefined,undefined],
    [6,1,{capacity:3,pct:15},undefined],[8,1,{capacity:3,pct:15},undefined],[9,1,{capacity:3,pct:15},1]] as const) {
    const t:any=battleTalentsOf(data,{base_id:105070,star,stage:5,wake_lev:wake});
    assert.deepEqual(t.silenceMissingTargets,bonus);assert.equal(t.skillSilenceAnger,success);
  }
  const f=fight([105070],{star:9,wake:1,maxRounds:1,foeCount:1,foeEvasion:10000,prepare(ours) {
    ours[0].anger=4;ours[0].speed=100000;ours[0].talents.skillStatus='施放技能后，有100%概率为目标添加沉默状态，持续1回合';
  }});
  assert.ok(!f.buffs().some((p:any)=>p.buff_id===601&&p.caster_group===1));
  const gain=f.plays().filter((p:any)=>p.self_group===1&&p.target_group===1&&p.target_id===1)
    .flatMap((p:any)=>p.target_change_effs.filter((e:any)=>e.key===4&&e.val>0)).reduce((s:number,e:any)=>s+e.val,0);
  assert.equal(gain,1);
});

test('Sun Jian cannot gain burning-hit fury after death and all new awakened six-star effects stay locked below six', () => {
  for (const id of [305040,305080,405070,105040,205080]) {
    const t: any = battleTalentsOf(data, { base_id: id, star: 5, stage: 5, wake_lev: 1 });
    for (const field of ['burningReceiveAnger','burningSkillAnger','skillSelfDrainPct','invincibleAllyAnger','skillRepeatNormalHpPct'])
      assert.equal(t[field], undefined, `${id}:${field}`);
  }
  const f = fight([305040,105020], { star: 6, wake: 1, maxRounds: 1, foeCount: 1, ourHp: { '1': 1 }, prepare(ours, foes) {
    ours[0].anger = 0; foes[0].anger = 0; foes[0].speed = 100000; foes[0].atk = 100000000;
    foes[0].buffs.set(801, { src: ours[0], left: 5, duration: 5, autoId: 888 });
  } });
  assert.equal(f.rec.our_hp_left['1'],0);
  assert.ok(!f.plays().some((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 &&
    p.target_change_effs.some((e: any) => e.key === 4 && e.val > 0)));
});

test('Zhang Fei skill-born maximum-HP damage never leaks onto kill-born repeated normal attacks', () => {
  const f = fight([205080], { star: 6, wake: 1, realSkills: true, maxRounds: 1, foeCount: 2, foeHpLeft: [1,100000000], prepare(ours) {
    ours[0].anger = 0; ours[0].speed = 100000; ours[0].talents.killExtraNormal = true;
  } });
  assert.equal(f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 2050801).length, 2);
  assert.ok(!f.plays().some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0)));
});

test('Taishi Ci awakened six-star normal stun retains its separate eighty-percent burning condition', () => {
  for (const [star, wake, expected] of [[5, 1, ''], [6, 0, ''], [6, 1,
    '施放普攻后，如果目标处于燃烧状态，则有80%概率对其添加眩晕状态']] as const) {
    const t = battleTalentsOf(data, { base_id: 305060, star, stage: 5, wake_lev: wake });
    assert.equal(t.normalStatus, expected);
  }
  for (const [wake, burning] of [[0, true], [1, false], [1, true]] as const) {
    let successes = 0;
    for (let id = 1; id <= 32; id++) {
      const f = fight([305060], { star: 6, wake, maxRounds: 1, foeCount: 1, realSkills: true, prepare(ours, foes) {
        ours[0].id = id; ours[0].anger = 0; ours[0].speed = 100000; foes[0].anger = 0;
        if (burning) foes[0].buffs.set(801, { src: ours[0], left: 5, duration: 5, autoId: 888 });
      } });
      successes += Number(f.buffs().some((p: any) => p.buff_id === 101 && p.action_type === 1 && p.caster_group === 1));
    }
    if (wake && burning) assert.ok(successes > 0 && successes < 32, `Actual eighty-percent outcomes: ${successes}`);
    else assert.equal(successes, 0, `wake=${wake},burning=${burning}`);
  }
});
test('awakened Jia Xu and Hua Xiong retain target anger loss after their new attribute sentence', () => {
  for (const [id, down] of [[405050, 2], [405080, 1]]) for (const wake of [0, 1]) {
    assert.equal(battleTalentsOf(data, { base_id: id, star: 10, stage: 5, wake_lev: wake }).skillTargetDown, down);
    const f = fight([id], { star: 10, wake, prepare(ours, foes) { ours[0].speed = 100000; for (const u of foes) u.anger = 8; } });
    const targets = f.plays().filter((p: any) => p.skill_id === id * 10 + 2 && p.self_group === 1 && p.target_group === 2);
    assert.ok(targets.length > 0); assert.ok(targets.every((p: any) => p.target_change_effs.some((e: any) => e.key === 4 && e.val === -down)));
  }
});

test('Sun Shangxiang awakened retaliation burns the direct attacker and adjacent unburned enemies only', () => {
  for (const wake of [0, 1]) {
    const talent = battleTalentsOf(data, { base_id: 305080, star: 9, stage: 5, wake_lev: wake });
    assert.equal(talent.receiveStatus.length, 1); assert.equal(talent.receiveStatus[0].chance, 35);
    assert.equal(!!talent.receiveStatus[0].adjacentUnburned, !!wake);
    const f = fight([305080], { star: 9, wake, foeCount: 6, prepare(ours, foes) {
      ours[0].talents.receiveStatus[0].chance = 100;
      for (const info of [ours[0].normal_info, ours[0].anger_info]) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 100 });
      for (const [i, foe] of foes.entries()) {
        foe.speed = i ? 1 : 100000; foe.anger = 4;
        for (const info of [foe.normal_info, foe.anger_info]) if (i) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 100 });
      }
      foes[1].buffs.set(801, { src: foes[1], left: 20, duration: 20, autoId: 999 });
    } });
    const applied = f.buffs().filter((p: any) => p.caster_group === 1 && p.caster_id === 1 && p.target_group === 2 && p.buff_id === 801 && p.action_type === 1);
    assert.deepEqual(applied.map((p: any) => p.target_id).sort(), wake ? [90000, 90003] : [90000]);
    assert.ok(applied.every((p: any) => p.duration === 2));
  }
});

test('Sun Shangxiang refreshes a burning attacker while checking every adjacent recipient immunity separately', () => {
  const f = fight([305080], { star: 9, wake: 1, foeCount: 6, prepare(ours, foes) {
    ours[0].talents.receiveStatus[0].chance = 100;
    for (const info of [ours[0].normal_info, ours[0].anger_info]) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 100 });
    for (const [i, foe] of foes.entries()) {
      foe.speed = i ? 1 : 100000; foe.anger = 4;
      for (const info of [foe.normal_info, foe.anger_info]) if (i) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 100 });
    }
    foes[0].buffs.set(801, { src: foes[0], left: 20, duration: 20, autoId: 999 });
    foes[1].buffs.set(10501, { src: foes[1], left: 20, duration: 20, autoId: 998, immuneTypes: [8] });
  } });
  const applied = f.buffs().filter((p: any) => p.caster_group === 1 && p.caster_id === 1 && p.target_group === 2 && p.buff_id === 801 && p.action_type === 1);
  assert.deepEqual(applied.map((p: any) => p.target_id).sort(), [90000, 90003]);
});

test('Xu Sheng reads real fatigue and burn team bonuses, awakened shields and heal cut at the exact star gates', () => {
  const talent = (star: number, wake: number) => battleTalentsOf(data, { base_id: 305150, star, stage: 5, wake_lev: wake });
  assert.equal(talent(5, 1).fatigueBurnTeamBonus, undefined);
  assert.deepEqual(talent(6, 0).fatigueBurnTeamBonus, { damage: 27, critical: 12 });
  assert.equal(talent(6, 0).fatigueActionBarrierPct, undefined); assert.equal(talent(6, 1).fatigueActionBarrierPct, 10);
  assert.equal(talent(8, 1).fatigueHealCut, undefined); assert.deepEqual(talent(9, 1).fatigueHealCut, { pct: 27, rounds: 1, cap: 3 });
  assert.equal(talent(9, 1).tacticsTreatBurning, undefined); assert.equal(talent(10, 1).tacticsTreatBurning, true);
});

test('Xu Sheng boosts only living Wu allies against targets with both fatigue and burn, including critical damage', () => {
  const damage = (enabled: boolean, buffIds: number[], realm: number, critical: boolean, dead = false) => {
    const f = fight([305150, 305010], { stars: [6, 5], foeCount: 1, foeBuffs: buffIds, ourHp: dead ? { '1': 0 } : undefined, prepare(ours, foes) {
      if (!enabled) ours[0].talents.fatigueBurnTeamBonus = undefined;
      ours[1].realm = realm; ours[1].speed = 100000; ours[1].anger = 4; ours[1].talents.firstRoundCrit = critical;
      for (const unit of [...ours, ...foes]) unit.combatAttrs = new Map();
      for (const info of [ours[0].normal_info, ours[0].anger_info]) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 1 });
    } });
    return -f.plays().find((p: any) => p.self_id === 2 && p.skill_id === 3050102 && p.target_group === 2).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  };
  const base = damage(false, [2502, 801], 3, false), boosted = damage(true, [2502, 801], 3, false);
  assert.ok(boosted > base * 1.2 && boosted < base * 1.35);
  assert.ok(damage(true, [2502, 801], 3, true) > damage(false, [2502, 801], 3, true) * 1.3);
  for (const buffs of [[2502], [801], []]) assert.equal(damage(true, buffs, 3, false), damage(false, buffs, 3, false));
  assert.equal(damage(true, [2502, 801], 1, false), damage(false, [2502, 801], 1, false));
  assert.equal(damage(true, [2502, 801], 3, false, true), damage(false, [2502, 801], 3, false, true));
});

test('Xu Sheng fatigue action applies one to three heal-cut stacks and an ally barrier, using stronger cut rather than multiplying tactics', () => {
  const run = (stacks: number, tactics: boolean) => fight([305150, 105010], { stars: [9, 5], wake: 1, foeCount: 2, prepare(ours, foes) {
    for (const [i, unit] of [...ours, ...foes].entries()) { unit.atk = 1000; unit.hp = unit.hp_max = 100000; unit.combatAttrs = new Map(); unit.speed = 1000 - i * 100;
      for (const info of [unit.normal_info, unit.anger_info]) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 10000 }); }
    for (const unit of ours) unit.hp = 50000;
    for (const unit of foes) unit.hp = 50000;
    foes[0].buffs.set(2502, { src: ours[0], left: 20, duration: 20, autoId: 700 });
    // A natural skill, its repeat and a follow-up normal tick the same fatigue.
    if (stacks > 1) { foes[0].talents.extraNormal = true; foes[0].talents.killExtraNormal = false; }
    if (stacks > 2) foes[0].talents.repeatSkill = { chance: 100, rate: 100, onKill: false, isMagic: true };
    if (tactics) foes[0].buffs.set(10601, { src: ours[0], left: 20, duration: 20, autoId: 998 });
    foes[0].anger = 4; foes[0].speed = 100000; foes[1].speed = 1;
  } });
  const one = run(1, false); const cuts = one.buffs().filter((p: any) => p.buff_id === 10602 && p.action_type === 1);
  assert.ok(cuts.length > 0); assert.equal(cuts[0].stack, 1); assert.equal(cuts[0].duration, 1);
  assert.ok(one.buffs().some((p: any) => p.buff_id === 1001 && p.caster_id === 1 && p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 44 && e.val === 10000)));
  const two = run(2, false); assert.ok(two.buffs().some((p: any) => p.buff_id === 10602 && p.stack >= 2));
  const heal = (f: any) => f.plays().filter((p: any) => p.self_group === 2 && p.target_id === 90000 && p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0)).map((p: any) => p.target_change_effs.find((e: any) => e.key === 5).val);
  assert.ok(heal(one).length > 0);
  assert.deepEqual(heal(two), [1000, 730]); assert.deepEqual(heal(run(2, true)), [500, 500]);
  assert.deepEqual(heal(run(3, false)), [1000, 460]); assert.deepEqual(heal(run(3, true)), [500, 460]);
  assert.equal(two.plays(2).find((p: any) => p.self_group === 2 && p.target_id === 90000).target_change_effs.find((e: any) => e.key === 5).val, 1000);
  const three = run(3, false).buffs().filter((p: any) => p.buff_id === 10602 && p.action_type === 1);
  assert.deepEqual(three.map((p: any) => p.stack), [1, 2, 3]);
});

test('Xu Sheng fatigue responses stop when the observer dies and respect heal-cut immunity', () => {
  for (const dead of [false, true]) {
    const f = fight([305150], { star: 9, wake: 1, foeCount: 1, ourHp: dead ? { '1': 0 } : undefined, prepare(ours, foes) {
      ours[0].atk = 1000;
      for (const info of [ours[0].normal_info, ours[0].anger_info, foes[0].normal_info, foes[0].anger_info]) Object.assign(info, { isHeal: true, healTarget: 'self', healRate: 10000 });
      foes[0].buffs.set(2502, { src: ours[0], left: 20, duration: 20, autoId: 700 });
      foes[0].buffs.set(10501, { src: foes[0], left: 20, duration: 20, autoId: 701, immuneTypes: [29] });
      foes[0].speed = 100000;
    } });
    // The immunity expires naturally on its target clock; inspect its active round.
    const buffs = (f.rec.round_list[0]?.buff_action_list ?? []).flatMap((a: any) => a.buff_play_list);
    assert.equal(buffs.some((p: any) => p.buff_id === 10602 && p.action_type === 1), false);
    assert.equal(buffs.some((p: any) => p.buff_id === 1001 && p.caster_group === 1 && p.action_type === 1), !dead);
  }
});

test('Cao Zhi skill-declared normal pursuit excludes kill anger and its own repeated pursuit, retaining ordinary attack damage', () => {
  const f = fight([105130], { star: 10, wake: 1, realSkills: true, foeCount: 4,
    foeHpLeft: [1, 100000000, 100000000, 100000000], prepare(ours) {
      ours[0].speed = 100000; ours[0].anger_info.scope = 4; ours[0].anger_info.pickCount = 1;
      ours[0].talents.killExtraNormal = true;
    } });
  const normals = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 1051301);
  assert.equal(normals.length, 1);
  assert.equal(normals[0].skill_play_list[0].target_id, 90000);
  assert.ok(normals[0].skill_play_list[0].target_change_effs.some((e: any) => [2, 3].includes(e.key) && e.val === -1));
  const anger = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.target_group === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val > 0);
  assert.equal(anger.length, 0);
});

test('Lu Zhi awakened suppression adds maximum-life damage ten times per target each round, only while its source lives', () => {
  let extra = 0;
  const run = (sourceDead: boolean) => fight([405140, 105010, 105010, 105010, 105010, 105010], { stars: [6, 5, 5, 5, 5, 5], wake: 1,
    foeCount: 1, foeBuffs: [2301], ourHp: sourceDead ? { '1': 0 } : undefined, prepare(ours, foes) {
      extra = Math.round(foes[0].hp_max * .05);
      for (const u of ours) { u.atk = 1; u.talents.extraNormal = true; u.anger = 4; u.talents.skillAnger = 4; }
      for (const info of [foes[0].normal_info, foes[0].anger_info]) { info.isHeal = true; info.healTarget = 'self'; info.healRate = 10000; }
    } });
  const count = (f: any, r: number) => f.plays(r).filter((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val === -extra)).length;
  const f = run(false);
  assert.equal(count(f, 1), 10); assert.equal(count(f, 2), 10);
  assert.equal(count(run(true), 1), 0);
});

test('Lu Zhi abnormal anger loss reads the state before this skill applies suppression', () => {
  const run = (buff: number) => fight([405140], { star: 9, wake: 1, foeCount: 1, foeBuffs: buff ? [buff] : [], prepare(ours, foes) {
    ours[0].speed = 100000; ours[0].anger_info.buffId = 2301; ours[0].anger_info.buffChance = 100;
    foes[0].anger = 8;
  } });
  const down = (f: any) => -f.plays().find((p: any) => p.self_group === 1 && p.skill_id === 4051402)
    .target_change_effs.find((e: any) => e.key === 4).val;
  assert.equal(down(run(0)), 2); assert.equal(down(run(2301)), 3); assert.equal(down(run(801)), 2);
});

test('Lu Zhi transfers suppression once per real death only to adjacent eligible enemies', () => {
  const f = fight([405140, 405010, 405020], { stars: [10, 5, 5], wake: 1, foeCount: 6, foeHpLeft: [1, 100000000, 100000000, 100000000, 100000000, 100000000],
    prepare(ours, foes) {
      ours[0].speed = 100000;
      foes[0].buffs.set(2301, { src: ours[0], left: 20, duration: 20, autoId: 777 });
      for (const i of [1, 3, 5]) foes[i].buffs.set(1701, { src: ours[0], left: 20, duration: 20, autoId: 800 + i });
    } });
  const additions = f.buffs().filter((p: any) => p.buff_id === 2301 && p.action_type === 1);
  assert.deepEqual(additions.map((p: any) => p.target_id).sort(), [90001, 90003]);
  assert.ok(additions.every((p: any) => p.duration === 1 && p.caster_id === 1));
});

test('Cao Ren guaranteed skill hit and lowest-life stun respect awakened stars, living Wei allies and immunity', () => {
  for (const wake of [0, 1]) {
    const f = fight([105080], { star: 6, wake, foeEvasion: 100000, prepare(ours) { ours[0].speed = 100000; } });
    const cast = f.plays().find((p: any) => p.self_group === 1 && p.skill_id === 1050802);
    assert.equal(cast.target_change_effs.some((e: any) => e.key === 1), !wake);
  }
  for (const immune of [false, true]) {
    const f = fight([105080, 105010, 105010, 105010, 105010, 105010], { wake: 1, foeCount: 3,
      foeHpLeft: [100000000, 80000000, 100000000], prepare(ours, foes) {
        ours[0].speed = 100000; ours[0].anger_info.scope = 1;
        if (immune) foes[1].buffs.set(10501, { src: foes[1], left: 20, duration: 20, autoId: 777 });
      } });
    const stuns = f.buffs().filter((p: any) => p.buff_id === 101 && p.caster_id === 1 && p.caster_group === 1 && p.target_id === 90001 && p.action_type === 1);
    assert.equal(stuns.length, immune ? 0 : 1);
  }
});

test('Cao Zhi awakened opening critical damage expires and critical skill life damage stays off normal pursuits', () => {
  const run = (enabled: boolean) => fight([105130], { star: 10, wake: 1, crit: true, foeCount: 1, prepare(ours) {
    ours[0].speed = 100000; ours[0].talents.extraNormal = true;
    if (!enabled) { ours[0].talents.firstRoundCritDamagePct = 0; ours[0].talents.criticalSkillHpPct = 0; }
  } });
  const f = run(true); const baseline = run(false);
  const direct = (f: any, r: number) => -f.plays(r).find((p: any) => p.self_group === 1 && p.skill_id === 1051302)
    .target_change_effs.find((e: any) => e.key === 3).val;
  assert.ok(direct(f, 1) > direct(baseline, 1));
  const normal = (f: any, r: number) => -f.plays(r).find((p: any) => p.self_group === 1 && p.skill_id === 1051301)
    .target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.equal(normal(f, 2), normal(baseline, 2));
  const extras = f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0));
  assert.equal(extras.length, 1);
  assert.equal(-extras[0].target_change_effs.find((e: any) => e.key === 5).val, 10000000);
});

test('awakened realm damage counts living Wei including self and other Qun heroes only', () => {
  const run = (id: number, allies: number[], dead: boolean, enabled: boolean) => {
    const f = fight([id, ...allies], { wake: 1, crit: true, ourHp: dead ? { '2': 0 } : undefined,
      prepare(ours) { ours[0].speed = 100000; if (!enabled) ours[0].talents.livingRealmDamage = undefined; } });
    return -f.plays().find((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === id * 10 + 2)
      .target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  };
  const ratio = (id: number, allies: number[], dead: boolean) => run(id, allies, dead, true) / run(id, allies, dead, false);
  assert.ok(Math.abs(ratio(105030, [105010], false) - 1.10) < .01);
  assert.ok(Math.abs(ratio(105030, [105010], true) - 1.05) < .01);
  assert.ok(Math.abs(ratio(405150, [405020], false) - 1.10) < .01);
  assert.equal(ratio(405150, [405020], true), 1);
  assert.equal(ratio(405150, [105010], false), 1);
});

test('Lu Bu low-anger damage is target-specific and his extra reduction checks anger after the basic reduction', () => {
  const run = (anger: number, enabled = true) => fight([405020], { star: 9, wake: 1, crit: true, foeCount: 1,
    prepare(ours, foes) { ours[0].speed = 100000; foes[0].anger = anger;
      if (!enabled) ours[0].talents.lowAngerSkillDamage = undefined; } });
  const play = (f: any) => f.plays().find((p: any) => p.self_group === 1 && p.skill_id === 4050202);
  const damage = (f: any) => -play(f).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.ok(Math.abs(damage(run(3)) / damage(run(3, false)) - 1.36) < .01);
  assert.equal(damage(run(4)), damage(run(4, false)));
  const reduced = (anger: number) => -play(run(anger)).target_change_effs.find((e: any) => e.key === 4).val;
  assert.equal(reduced(5), 1); assert.equal(reduced(6), 2);
});

test('Fa Zheng maximum-life damage belongs to a natural skill, never his repeated skill', () => {
  const f = fight([105010, 205150], { stars: [5, 10], wake: 1, crit: true,
    prepare(ours) { ours[0].speed = 100000; } });
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_id === 2 && a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 2051502);
  assert.ok(casts.length >= 2);
  const repeated = casts.find((a: any) => a.skill_play_list.every((p: any) => !p.self_change_effs.some((e: any) => e.key === 9 && e.val < 0)));
  const natural = casts.find((a: any) => a.skill_play_list.some((p: any) => p.self_change_effs.some((e: any) => e.key === 9 && e.val < 0)));
  assert.ok(repeated && natural);
  const indirect = f.actions().filter((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.self_id === 2 && p.skill_id === 0 &&
    p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0)));
  assert.ok(indirect.length > 0);
  assert.ok(indirect.every((a: any) => a.order > natural.order));
});

test('overflow unlocks only on the described awakened stars and selects the described target set', () => {
  const talent = (id: number, star: number, wake_lev: number) => battleTalentsOf(data, { base_id: id, star, stage: 5, wake_lev });
  for (const [id, star, target, indirect] of [[105030, 6, 'highestHp', false], [305010, 10, 'castLowestHp', false], [405150, 9, 'linkedLowestPct', true]] as const) {
    assert.equal(talent(id, star, 0).overflow, undefined);
    assert.equal(talent(id, star - 1, 1).overflow, undefined);
    assert.deepEqual(talent(id, star, 1).overflow, { pct: 50, target, indirect });
  }
});

test('Dian Wei carries half resolved overkill to the highest-life enemy without another cast or critical multiplier', () => {
  let caster: any;
  const run = (low: boolean) => fight([105030], { star: 6, wake: 1, crit: true, foeCount: 3,
    foeHpLeft: [low ? 1 : 100000000, 50000000, 80000000], prepare(ours) { caster = ours[0]; caster.speed = 100000; } });
  const baseline = run(false);
  const direct = -baseline.plays().find((p: any) => p.self_group === 1 && p.target_id === 90000 && p.skill_id === 1050302)
    .target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  const f = run(true);
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 1050302);
  assert.equal(casts.length, 2);
  assert.equal(casts[1].skill_play_list.length, 1);
  assert.equal(casts[1].skill_play_list[0].target_id, 90002);
  assert.equal(-casts[1].skill_play_list[0].target_change_effs.find((e: any) => e.key === 2).val, Math.round((direct - 1) / 2));
  assert.ok(casts[1].skill_play_list[0].self_change_effs.every((e: any) => !e.val));
  assert.equal(caster.repeatSkillCount, 0);
  assert.ok(caster.skillCastCount <= 1);
});

test('Dian Wei intimidated overflow uses the already reduced amount without applying intimidation twice', () => {
  const run = (low: boolean) => fight([105030], { star: 6, wake: 1, crit: true, foeCount: 3,
    maxRounds: 1, foeHpLeft: [low ? 1 : 100000000, 50000000, 80000000], prepare(ours,foes) {
      ours[0].speed = 100000;
      foes[2].talents.openingIntimidation = { chance: 100, damageCut: 50, critDamageCut: 20, rounds: 1 };
    } });
  const base = run(false);
  const direct = -base.plays().find((p: any) => p.self_group === 1 && p.target_id === 90000 && p.skill_id === 1050302)
    .target_change_effs.find((e: any) => [2,3].includes(e.key)).val;
  const f = run(true);
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 1050302);
  assert.equal(casts.length, 2);
  assert.equal(-casts[1].skill_play_list[0].target_change_effs.find((e: any) => e.key === 2).val, Math.round((direct - 1) / 2));
});

test('Sun Ce overflow stays within this cast targets even if an unhit back enemy has less life', () => {
  const f = fight([305010], { wake: 1, crit: true, foeCount: 4, foeHpLeft: [1, 50000000, 80000000, 2],
    prepare(ours) { ours[0].speed = 100000; ours[0].anger_info.scope = 3; } });
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 3050102);
  assert.equal(casts.length, 2);
  assert.equal(casts[1].skill_play_list[0].target_id, 90001);
});

test('targeted overflow still transfers damage to linked enemies outside its direct target', () => {
  const f = fight([105030], { star: 6, wake: 1, crit: true, foeCount: 3, foeHpLeft: [1, 50000000, 80000000],
    prepare(ours, foes) { ours[0].speed = 100000;
      foes[1].buffs.set(1701, { src: ours[0], left: 20, duration: 20, autoId: 777 }); } });
  const overflow = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 1050302)[1];
  const damage = -overflow.skill_play_list[0].target_change_effs.find((e: any) => e.key === 2).val;
  const transfer = f.rec.round_list[0].buff_action_list.filter((a: any) => a.order > overflow.order)
    .flatMap((a: any) => a.buff_play_list).find((p: any) => p.buff_id === 1701 && p.target_id === 90001 && p.action_type === 2 &&
      p.target_change_effs.some((e: any) => e.key === 27 && e.val === -Math.round(damage * .4)));
  assert.ok(transfer);
});

test('Lv Lingqi overflow selects lowest life percentage among linked or suppressed enemies and bypasses shields', () => {
  const run = (low: boolean) => fight([405150], { star: 9, wake: 1, crit: true, foeCount: 4,
    foeHpLeft: [low ? 1 : 100000000, 50000000, 80000000, 90000000], prepare(ours, foes) {
      ours[0].speed = 100000;
      foes[1].hp_max = 50000000; foes[2].hp_max = 200000000;
      foes[1].buffs.set(1701, { src: ours[0], left: 20, duration: 20, autoId: 777 });
      const id = +Object.entries(data.sheet<any>('skill_buff_data', 'buffData')).find(([, b]: any) => +b.eff_type === 31)![0];
      foes[2].buffs.set(id, { src: ours[0], left: 20, duration: 20, autoId: 778 });
      foes[2].shield = 1000000;
      foes[2].buffs.set(1001, { src: foes[2], left: 20, duration: 20, autoId: 779, shieldLeft: 1000000 });
    } });
  const baseline = run(false);
  const direct = -baseline.plays().find((p: any) => p.self_group === 1 && p.target_id === 90000 && p.skill_id === 4051502)
    .target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  const f = run(true);
  const overflow = f.plays().find((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_id === 90002 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0));
  assert.ok(overflow);
  assert.equal(-overflow.target_change_effs.find((e: any) => e.key === 5).val, Math.round((direct - 1) / 2));
  assert.ok(overflow.target_change_effs.some((e: any) => e.key === 44 && e.val < 0));
});

test('absorbed damage and indirect deaths never produce skill overkill', () => {
  for (const mode of ['shield', 'indirect']) {
    const f = fight([105030], { star: 6, wake: 1, foeCount: 2, foeHpLeft: [mode === 'indirect' ? 1000 : 1, 100000000], prepare(ours, foes) {
      ours[0].speed = 100000;
      if (mode === 'shield') { foes[0].shield = 100000000; foes[0].buffs.set(1001, { src: foes[0], left: 20, duration: 20, autoId: 777, shieldLeft: 100000000 }); }
      else { ours[0].anger_info.rate = 1; ours[0].talents.skillLifeCostPct = 1; ours[0].talents.skillLifeDamageFactor = 1; }
    } });
    assert.equal(f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 1050302).length, 1, mode);
  }
});

test('Zhang Zhao retaliation boosts only current-round direct attackers, with the awakened burning rate', () => {
  const run = (enabled: boolean, burning: boolean) => fight([305130], { star: 9, wake: 1, crit: true, foeBuffs: burning ? [801] : [],
    prepare(ours, foes) {
      ours[0].speed = 1; ours[0].anger = 8;
      for (const u of foes) u.speed = 100000;
      if (!enabled) ours[0].talents.retaliationSkill = undefined;
    } });
  const damage = (f: any) => -f.plays().find((p: any) => p.self_group === 1 && p.skill_id === 3051302).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.ok(Math.abs(damage(run(true, false)) / damage(run(false, false)) - 1.4) < .01);
  const burningRatio = damage(run(true, true)) / damage(run(false, true));
  assert.ok(Math.abs(burningRatio - 2.2 / 1.5) < .01, `burning retaliation ratio ${burningRatio}`);
  const old = fight([305130], { star: 9, wake: 1, crit: true, prepare(ours, foes) {
    ours[0].speed = 100000; ours[0].anger = 8;
    ours[0].directHitRound = 0; ours[0].directAttackers = new Set(foes.map(u => u.id));
  } });
  const none = fight([305130], { star: 9, wake: 1, crit: true, prepare(ours) { ours[0].speed = 100000; ours[0].anger = 8; } });
  assert.equal(damage(old), damage(none));
});

test('Zhang Zhao direct kills restore 10% maximum life and trigger one normal pursuit', () => {
  let expected = 0;
  const f = fight([305130], { wake: 1, foeHpLeft: [1, 100000000], ourHp: { '1': 1000000 }, prepare(ours) {
    ours[0].speed = 100000; expected = Math.round(ours[0].hp_max * .1);
  } });
  assert.ok(f.plays().some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 1 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val === expected)));
  assert.equal(f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 3051301).length, 1);
});

test('Zhang Zhao execution splashes only adjacent enemies and preserves its own kill healing and pursuit', () => {
  let expected = 0;
  let starts = 0;
  const f = fight([305130], { wake: 1, foeCount: 6, foeHpLeft: [100000, 100000000, 100000000, 100000000, 100000000, 100000000],
    foeBuffs: [801], ourHp: { '1': 1000000 }, prepare(ours) {
      ours[0].speed = 100000; ours[0].anger_info.burnExecuteChance = 100; ours[0].anger_info.burnExecuteBelowPct = 20;
      ours[0].onSkillStart = () => starts++;
      expected = Math.round(ours[0].hp_max * .1);
    } });
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 3051302);
  assert.equal(casts.length, 2);
  assert.deepEqual(casts[1].skill_play_list.map((p: any) => p.target_id).sort(), [90001, 90003]);
  assert.ok(casts[1].skill_play_list.every((p: any) => !p.self_change_effs.some((e: any) => [4, 9].includes(e.key) && e.val !== 0)));
  assert.ok(f.plays().some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 1 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val === expected)));
  assert.equal(f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 3051301).length, 1);
  assert.equal(starts, f.rec.round_list.flatMap((r: any) => r.skill_action_list).filter((a: any) => a.skill_play_list.some((p: any) =>
    p.self_group === 1 && p.skill_id === 3051302 && p.self_change_effs.some((e: any) => e.key === 9 && e.val === -4))).length);
});

test('Zhang Zhao cannot execute a low-life invincible target', () => {
  const f = fight([305130], { wake: 1, foeCount: 1, foeHpLeft: [100000], foeBuffs: [801], prepare(ours, foes) {
    ours[0].speed = 100000; ours[0].anger_info.burnExecuteChance = 100; ours[0].anger_info.burnExecuteBelowPct = 20;
    foes[0].invincible = true; foes[0].buffs.set(10201, { src: foes[0], left: 20, duration: 20, autoId: 777 });
  } });
  assert.ok(f.rec.foe_hp_left['90000'] > 0);
});
test('Sun Ce and demon Zhou Yu parse awakened death and team damage effects at their unlock levels', () => {
  const talent = (id: number, star: number, wake_lev: number) => battleTalentsOf(data, { base_id: id, star, stage: 5, wake_lev });
  assert.equal(talent(305010, 9, 0).enemyDeathDamagePct, 15);
  assert.equal(talent(305010, 9, 1).enemyDeathDamagePct, 24);
  assert.equal(talent(305010, 6, 1).skillAnger, 1);
  assert.equal(talent(506030, 6, 1).openingTeamDamagePct, 12);
  assert.equal(talent(506030, 9, 1).weakKillDamagePct, 10);
  assert.equal(talent(506030, 9, 1).skillTeamDamage, undefined);
  assert.deepEqual(talent(506030, 10, 1).skillTeamDamage, { chance: 50, outputChance: 85, pct: 10, rounds: 2, cap: 3 });
  assert.deepEqual(talent(506030, 10, 0).skillTeamDamage, { chance: 40, outputChance: 40, pct: 8, rounds: 2, cap: 3 });
});

test('demon Zhou Yu opening damage applies to every ally for exactly the first round', () => {
  const run = (enabled: boolean) => fight([105010, 506030], { stars: [5, 6], wake: 1, crit: true, prepare(ours) {
    ours[0].speed = 100000; if (!enabled) ours[1].talents.openingTeamDamagePct = 0;
  } });
  const f = run(true); const baseline = run(false);
  const dmg = (f: any, r: number) => -f.plays(r).find((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id > 0)
    .target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.ok(Math.abs(dmg(f, 1) / dmg(baseline, 1) - 1.12) < .01);
  assert.equal(dmg(f, 2), dmg(baseline, 2));
  assert.deepEqual(f.buffs().filter((p: any) => p.buff_id === 933 && p.action_type === 1).map((p: any) => p.target_id), [1, 2]);
  assert.equal(f.buffs().filter((p: any) => p.buff_id === 933 && p.action_type === 0).length, 2);
});

test('Sun Ce observes ally kills and demon Zhou Yu observes only weakened victims, once per death', () => {
  for (const wake of [0, 1]) for (const weak of [false, true]) {
    let observers: any[] = [];
    fight([105010, 305010, 506030], { stars: [5, 9, 9], wake, foeHpLeft: [1, 100000000], prepare(ours, foes) {
      observers = ours; ours[0].speed = 100000;
      if (weak) foes[0].buffs.set(10971, { src: ours[2], left: 20, duration: 20, autoId: 777 });
    } });
    assert.equal(observers[1].damageStackPct, wake ? 24 : 15);
    assert.equal(observers[2].damageStackPct ?? 0, weak ? wake ? 10 : 6 : 0);
  }
});

test('demon Zhou Yu team skill damage stacks to three and expires if not refreshed', () => {
  let units: any[] = [];
  const f = fight([506030, 105010], { stars: [10, 5], wake: 1, prepare(ours) {
    units = ours; ours[0].speed = 100000; ours[0].talents.skillAnger = 4;
    ours[0].talents.skillTeamDamage.chance = 100; ours[0].talents.skillTeamDamage.outputChance = 100;
  } });
  assert.ok(f.buffs(3).some((p: any) => p.buff_id === 937 && p.stack === 3));
  assert.ok(f.rec.round_list.flatMap((r: any) => r.buff_action_list).flatMap((a: any) => a.buff_play_list)
    .filter((p: any) => p.buff_id === 937).every((p: any) => p.stack <= 3));
  assert.equal(units[0].buffs.get(937).value, 30);
  const expires = fight([506030], { star: 10, wake: 1, prepare(ours) {
    ours[0].speed = 100000; ours[0].talents.skillAnger = 0; ours[0].talents.skillTeamDamage.chance = 100;
    ours[0].talents.skillTeamDamage.outputChance = 100;
    ours[0].normal_info.selfAnger = 0;
  } });
  assert.ok(expires.buffs(3).some((p: any) => p.buff_id === 937 && p.action_type === 0));
});
test('Zhao Yun awakened pursuit adds 15% maximum life damage after the normal hit', () => {
  let expected = 0;
  const f = fight([205010], { wake: 1, foeCount: 1, prepare(ours, foes) {
    ours[0].speed = 100000; expected = Math.round(foes[0].hp_max * .15);
  } });
  const normal = f.actions().find((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 2050101);
  assert.ok(normal);
  const extra = f.actions().find((a: any) => a.order > normal.order && a.skill_play_list.some((p: any) => p.self_group === 1 && p.skill_id === 0 &&
    p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 5 && e.val === -expected)));
  assert.ok(extra);
  const ordinary = fight([205010], { wake: 0, foeCount: 1 });
  assert.ok(!ordinary.plays().some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0)));
});

test('Zhao Yun counts repeated actions at round end, independently in each round', () => {
  const f = fight([205010], { wake: 1, foeCount: 1, prepare(ours) {
    ours[0].speed = 100000; ours[0].talents.repeatNormalHpPct = 0;
    ours[0].talents.repeatSkill = { chance: 100, rate: 100, isMagic: false, onKill: false };
  } });
  for (const round of f.rec.round_list.slice(0, 3)) {
    const skills = round.skill_action_list.filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id > 0);
    assert.equal(skills.length, 3);
    const gifts = round.skill_action_list.filter((a: any) => a.order > skills[skills.length - 1].order).flatMap((a: any) => a.skill_play_list)
      .filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 1)
      .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 1);
    assert.equal(gifts.length, 1);
  }
});

test('awakened Sun Luban hits burning evasive targets and adds male-only critical damage', () => {
  const damage = (wake: number) => {
    const f = fight([305140], { star: 6, wake, prepare(ours) { ours[0].speed = 100000; } });
    return -f.plays().find((p: any) => p.self_group === 1 && p.skill_id === 3051402).target_change_effs.find((e: any) => e.key === 3).val;
  };
  assert.ok(damage(1) > damage(0));
  const burn = Number(Object.entries(data.sheet<any>('skill_buff_data', 'buffData')).find(([, b]: any) => +b.eff_type === 8)![0]);
  for (const burning of [true, false]) {
    const f = fight([305140], { star: 6, wake: 1, foeEvasion: 100000, foeBuffs: burning ? [burn] : [] });
    const casts = f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 3051402);
    assert.ok(casts.length);
    assert.equal(casts.some((p: any) => p.target_change_effs.some((e: any) => e.key === 1)), !burning);
  }
});

test('Sun Luban awakened female burn bonus is separate indirect damage and excludes male targets', () => {
  const burn = Number(Object.entries(data.sheet<any>('skill_buff_data', 'buffData')).find(([, b]: any) => +b.eff_type === 8)![0]);
  const f = fight([305140], { wake: 1, foeBase: 305030, foeCount: 1, foeBuffs: [burn], prepare(ours) { ours[0].speed = 100000; } });
  const cast = f.actions().find((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 3051402);
  const direct = -cast.skill_play_list[0].target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.ok(f.actions().some((a: any) => a.order > cast.order && a.skill_play_list.some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val === -Math.round(direct * .32)))));
});

test('Li Dian awakened stealth always selects highest-attack other allies and can add a second target', () => {
  for (const count of [1, 2]) {
    const f = fight([105150, 105010, 105020], { star: 9, wake: 1, realSkills: true, prepare(ours) {
      ours[0].speed = 100000; ours[1].atk = 3000; ours[2].atk = 2000;
      ours[0].talents.stealthExtraChance = count === 2 ? 100 : 0;
    } });
    assert.deepEqual(f.buffs().filter((p: any) => p.buff_id === 2401 && p.action_type === 1 && p.caster_id === 1).map((p: any) => p.target_id), count === 2 ? [2, 3] : [2]);
  }
});

test('Li Dian stealth aura increases critical chance and damage only while the attacker is hidden', () => {
  const run = (hidden: boolean, aura: boolean, crit = false) => fight([105010, 105150, 105020], { stars: [5, 6, 5], wake: 1, crit, prepare(ours) {
    ours[0].speed = 100000; ours[0].anger = 0;
    if (!aura) { ours[1].talents.stealthCritPct = 0; ours[1].talents.stealthCritDamagePct = 0; }
    if (hidden) ours[0].buffs.set(2401, { src: ours[1], left: 20, duration: 20, autoId: 777 });
  } });
  const effect = (f: any) => f.plays().find((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key));
  assert.equal(effect(run(true, true)).key, 3);
  assert.equal(effect(run(true, false)).key, 2);
  assert.equal(effect(run(false, true)).key, 2);
  assert.ok(-effect(run(true, true, true)).val > -effect(run(true, false, true)).val);
});

test('Li Dian stealth removal cleanses one random ally control without clearing poison', () => {
  const f = fight([105010, 105150, 105020], { stars: [5, 10, 5], wake: 1, prepare(ours, foes) {
    ours[0].speed = 100000; ours[0].anger = 0;
    ours[0].buffs.set(2401, { src: ours[1], left: 20, duration: 20, autoId: 777 });
    for (const u of ours) for (const bid of [601, 201]) u.buffs.set(bid, { src: foes[0], left: 20, duration: 20, autoId: u.id * 1000 + bid });
  } });
  assert.equal(f.buffs().filter((p: any) => p.buff_id === 601 && p.action_type === 0).length, 1);
  assert.ok(!f.buffs().some((p: any) => p.buff_id === 201 && p.action_type === 0));
});

test('stealth ends when all other allies die so the last hidden unit remains attackable', () => {
  const f = fight([105010], { prepare(ours) {
    ours[0].speed = 1; ours[0].buffs.set(2401, { src: ours[0], left: 20, duration: 20, autoId: 777 });
  } });
  const clear = f.rec.round_list[0].buff_action_list.find((a: any) => a.buff_play_list.some((p: any) => p.buff_id === 2401 && p.action_type === 0));
  const hit = f.actions().find((a: any) => a.skill_play_list.some((p: any) => p.self_group === 2 && p.target_group === 1));
  assert.ok(clear && hit); assert.ok(clear.order < hit.order);
});
test('awakened talent clauses keep their own trigger and unlock level', () => {
  const talent = (id: number, star = 10, wake_lev = 1) => battleTalentsOf(data, { base_id: id, star, stage: 5, wake_lev });
  assert.equal(talent(105140).killCritDamagePct, 16);
  assert.equal(talent(105140).killDamagePct, 0);
  assert.equal(talent(105140, 6, 0).killCritDamagePct, 10);
  assert.equal(talent(105140, 6, 0).critDrainPct, 0);
  assert.equal(talent(105140, 6).critDrainPct, 30);
  assert.equal(talent(105140, 6).confuseKillAnger, 0);
  assert.equal(talent(105140, 9).confuseKillHealPct, 21);
  assert.equal(talent(105140, 9).ignoreLinkShare, false);
  assert.equal(talent(105140).ignoreLinkShare, true);
  assert.equal(talent(105010).killDamagePct, 16);
  assert.equal(talent(205130).killAnger, 1);
  assert.equal(talent(205020).skillAnger, 2);
  assert.equal(talent(205020, 5).openingDispelControlShieldChance, 0);
  assert.equal(talent(205070).repeatSkill?.noTraits, true);
  assert.equal(talent(305010).actionAnger, 1);
  assert.equal(talent(405150).killAnger, 0);
  assert.equal(talent(405150).killDamagePct, 0);
});

test('Deng Ai critical drain is a separate recovery action and never applies to a noncritical hit', () => {
  const run = (crit: boolean) => fight([105140], { star: 6, wake: 1, crit, ourHp: { '1': 1000000 }, prepare(ours) {
    ours[0].speed = 100000;
  } });
  const f = run(true);
  const cast = f.actions().find((a: any) => a.skill_play_list[0]?.skill_id === 1051402 && a.skill_play_list[0]?.self_group === 1);
  const damage = cast.skill_play_list.flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 3)
    .reduce((n: number, e: any) => n + Math.round(-e.val * .3), 0);
  const recovery = f.actions().find((a: any) => a.order > cast.order && a.skill_play_list.some((p: any) =>
    p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_id === 1 && p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 5)));
  assert.ok(damage > 0);
  assert.equal(recovery.skill_play_list[0].target_change_effs.find((e: any) => e.key === 5).val, damage);
  assert.ok(!run(false).plays().some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0)));
});

test('Deng Ai settles new confusion once after his action chain, without counting refreshes or immune targets', () => {
  for (const existing of [false, true]) {
    let heal = 0;
    const f = fight([105140], { star: 9, wake: 1, ourHp: { '1': 1000000 }, prepare(ours, foes) {
      heal = Math.round(ours[0].hp_max * .21); ours[0].talents.critDrainPct = 0;
      ours[0].speed = 100000; ours[0].talents.skillStatus = ''; ours[0].anger_info.buffId = 1901;
      ours[0].anger_info.buffChance = 100; ours[0].anger_info.buffRounds = 3;
      // The second enemy is immune and must not contribute a phantom proc.
      foes[1].buffs.set(10501, { src: foes[1], left: 20, duration: 20, autoId: 777 });
      if (existing) foes[0].buffs.set(1901, { src: ours[0], left: 20, duration: 20, autoId: 778 });
    } });
    const gifts = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 1)
      .flatMap((p: any) => p.target_change_effs);
    assert.equal(gifts.filter((e: any) => e.key === 4).reduce((n: number, e: any) => n + e.val, 0), existing ? 0 : 1);
    assert.equal(gifts.filter((e: any) => e.key === 5).reduce((n: number, e: any) => n + e.val, 0), existing ? 0 : heal);
  }
});

test('Deng Ai direct kills award anger and life per victim after the action', () => {
  let heal = 0;
  const f = fight([105140], { star: 9, wake: 1, foeCount: 3, foeHpLeft: [1, 1, 100000000], ourHp: { '1': 1000000 }, prepare(ours) {
    heal = Math.round(ours[0].hp_max * .42);
    ours[0].speed = 100000; ours[0].talents.critDrainPct = 0;
  } });
  const gifts = f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs);
  assert.equal(gifts.find((e: any) => e.key === 4)?.val, 2);
  assert.equal(gifts.find((e: any) => e.key === 5)?.val, heal);
});

test('Guan Yu halves link transfers while awakened ten-star Deng Ai bypasses them', () => {
  const share = (id: number, wake: number) => fight([id], { star: id === 105140 ? 10 : 9, wake, foeCount: 3, prepare(ours, foes) {
    ours[0].speed = 100000; ours[0].anger = 0; ours[0].normal_info.pickBy = 'highestAtk';
    foes[0].atk = 10000;
    for (const u of foes.slice(1)) u.buffs.set(1701, { src: foes[0], left: 20, duration: 20, autoId: u.id });
  } });
  const loss = (f: any) => f.buffs().filter((p: any) => p.buff_id === 1701 && p.action_type === 2)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => [5, 27].includes(e.key)).reduce((n: number, e: any) => n - e.val, 0);
  // Awakening also adds 25% first-round damage; compare the share to the real direct hit.
  const ratio = (f: any) => loss(f) / -f.plays().find((p: any) => p.self_group === 1 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  assert.ok(Math.abs(ratio(share(205070, 0)) - .4) < .01);
  assert.ok(Math.abs(ratio(share(205070, 1)) - .2) < .01);
  assert.ok(loss(share(105140, 0)) > 0);
  assert.equal(loss(share(105140, 1)), 0);
});

test('Zhuge Liang clears control shields before the skill and preserves continuous native frame order', () => {
  const f = fight([205020], { wake: 1, foeCount: 3, prepare(ours, foes) {
    ours[0].speed = 100000; ours[0].talents.openingDispelControlShieldChance = 100;
    ours[0].talents.skillHighestStunChance = 100; ours[0].talents.repeatSkill = undefined;
    ours[0].anger_info.buffId = 101; ours[0].anger_info.buffChance = 100;
    for (const u of foes) u.buffs.set(10501, { src: u, left: 20, duration: 20, autoId: u.id });
  } });
  const cast = f.actions().find((a: any) => a.skill_play_list[0]?.skill_id === 2050202 && a.skill_play_list[0]?.self_group === 1);
  const clears = f.rec.round_list[0].buff_action_list.filter((a: any) => a.buff_play_list.some((p: any) => p.buff_id === 10501 && p.action_type === 0));
  assert.equal(clears.length, 3); assert.ok(clears.every((a: any) => a.order < cast.order));
  assert.equal(new Set(f.buffs().filter((p: any) => p.buff_id === 101 && p.action_type === 1).map((p: any) => p.target_id)).size, 3);
  for (const round of f.rec.round_list) {
    const orders = [...round.skill_action_list, ...round.buff_action_list].map((a: any) => a.order).sort((a: number, b: number) => a - b);
    assert.deepEqual(orders, orders.map((_: any, i: number) => i + 1));
  }
});

test('Zhuge Liang extra stun chooses highest attack but respects immunity', () => {
  for (const immune of [false, true]) {
    const f = fight([205020], { star: 9, wake: 1, prepare(ours, foes) {
      ours[0].speed = 100000; ours[0].talents.skillHighestStunChance = 100; ours[0].talents.skillStatus = '';
      ours[0].talents.openingDispelControlShieldChance = 0;
      ours[0].anger_info.buffId = 0; foes[1].atk = 10000;
      if (immune) foes[1].buffs.set(10501, { src: foes[1], left: 20, duration: 20, autoId: 777 });
    } });
    assert.deepEqual(f.buffs().filter((p: any) => p.buff_id === 101 && p.action_type === 1).map((p: any) => p.target_id), immune ? [] : [90001]);
  }
});

test('Zhuge Liang stun bonus belongs to his own stun and benefits Shu attackers only', () => {
  const damage = (realm: number, own: boolean, stunned: boolean) => {
    const f = fight([205010, 205020], { wake: 1, stars: [5, 10], foeCount: 1, prepare(ours, foes) {
      ours[0].speed = 100000; ours[0].realm = realm; ours[1].speed = 1;
      if (stunned) foes[0].buffs.set(101, { src: own ? ours[1] : ours[0], left: 20, duration: 20, autoId: 777 });
    } });
    return -f.plays().find((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id > 0).target_change_effs.find((e: any) => [2, 3].includes(e.key)).val;
  };
  assert.ok(Math.abs(damage(2, true, true) / damage(2, true, false) - 1.18) < .01);
  assert.equal(damage(2, false, true), damage(2, true, false));
  assert.equal(damage(1, true, true), damage(1, true, false));
});

test('Yuan Shu heals another lowest-life ally and grants additional anger to two lowest-anger Qun allies', () => {
  const f = fight([405050, 405010, 405020, 105010], { wake: 1, ourHp: { '2': 1, '3': 100000 }, prepare(ours) {
    ours[0].speed = 100000; ours[0].anger = 8; ours[1].anger = 0; ours[2].anger = 1; ours[3].anger = 0;
  } });
  const cast = f.actions().find((a: any) => a.skill_play_list[0]?.skill_id === 4050502 && a.skill_play_list[0]?.self_group === 1);
  const damage = cast.skill_play_list.filter((p: any) => p.target_group === 2).flatMap((p: any) => p.target_change_effs)
    .filter((e: any) => [2, 3].includes(e.key)).reduce((n: number, e: any) => n - e.val, 0);
  const heals = cast.skill_play_list.filter((p: any) => p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 5));
  assert.equal(heals.length, 1); assert.equal(heals[0].target_id, 2);
  assert.equal(heals[0].target_change_effs.find((e: any) => e.key === 5).val, Math.round(damage * .3));
  const gifts = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 1);
  assert.deepEqual([1, 2, 3, 4].map(id => gifts.filter((p: any) => p.target_id === id).flatMap((p: any) => p.target_change_effs)
    .filter((e: any) => e.key === 4).reduce((n: number, e: any) => n + e.val, 0)), [1, 2, 2, 1]);
});
test('awakened wording retains receive healing, two-ally drain and skill-only accuracy', () => {
  const xun = battleTalentsOf(data, { base_id: 105050, star: 10, stage: 5, wake_lev: 1 });
  assert.equal(xun.receiveHealPct, 34); assert.equal(xun.receiveHealCount, 3);
  const liu = battleTalentsOf(data, { base_id: 205030, star: 6, stage: 5, wake_lev: 1 });
  assert.equal(liu.receiveHealPct, 12); assert.equal(liu.receiveHealCount, 6);
  const huang = battleTalentsOf(data, { base_id: 205060, star: 9, stage: 5, wake_lev: 1 });
  assert.equal(huang.skillDrainPct, 50); assert.equal(huang.skillDrainCount, 2);
  assert.equal(battleTalentsOf(data, { base_id: 205050, star: 6, stage: 5, wake_lev: 1 }).freeSkillChance, 30);
});

test('Lu Lingqi skill hits evasive targets while her normal attacks can still miss', () => {
  const f = fight([405150], { star: 6, foeEvasion: 100000, realSkills: true });
  const normal = f.rec.round_list.flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_group === 1 && p.skill_id === 4051501);
  const skills = f.rec.round_list.flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_group === 1 && p.skill_id === 4051502);
  assert.ok(normal.some((p: any) => p.target_change_effs.some((e: any) => e.key === 1)));
  assert.ok(skills.some((p: any) => p.target_change_effs.some((e: any) => [2, 3].includes(e.key))));
  assert.ok(skills.every((p: any) => !p.target_change_effs.some((e: any) => e.key === 1)));
});

test('Zhuge Liang talent repeats use the specified back-row skill without extra anger or a recursive chain', () => {
  const f = fight([205020], { foeCount: 6, realSkills: true });
  let repeated = 0;
  for (const round of f.rec.round_list) {
    const casts = round.skill_action_list.filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 2050202);
    assert.ok(casts.length <= 2);
    if (casts.length < 2) continue;
    repeated++;
    const repeat = casts[1].skill_play_list;
    assert.ok(repeat.every((p: any) => p.target_id >= 90003));
    assert.ok(repeat.every((p: any) => p.self_change_effs.every((e: any) => e.val === 0)));
    assert.ok(casts[0].skill_play_list.some((p: any) => p.self_change_effs.some((e: any) => e.key === 9 && e.val === -4)));
  }
  assert.ok(repeated > 0);
});

test('Zhuge Liang repeated skills retain post-skill anger and stun talents without recursive repeats', () => {
  const f = fight([205020], { wake: 1, foeCount: 6, prepare(ours, foes) {
    ours[0].speed = 100000; ours[0].talents.repeatSkill.chance = 100;
    ours[0].talents.skillHighestStunChance = 100;
    foes[0].atk = 10000;
  } });
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 2050202);
  assert.equal(casts.length, 2);
  assert.ok(casts[1].skill_play_list.every((p: any) => p.target_id >= 90003));
  const gifts = f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4).map((e: any) => e.val);
  assert.deepEqual(gifts, [2, 2]);
  assert.equal(f.buffs().filter((p: any) => p.buff_id === 101 && p.target_id === 90000 && p.action_type === 1).length, 3);
});

test('Guan Yu explicitly traitless kill skill neither refunds anger nor invokes post-skill traits', () => {
  const f = fight([205070], { wake: 1, foeCount: 3, foeHpLeft: [1, 100000000, 100000000], prepare(ours) {
    ours[0].speed = 100000; ours[0].talents.skillAnger = 2; ours[0].talents.skillHighestStunChance = 100;
  } });
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 2050702);
  assert.equal(casts.length, 2);
  const gifts = f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4).map((e: any) => e.val);
  assert.deepEqual(gifts, [2]);
});

test('Huang Yueying awakened drain heals two other allies with real frame totals', () => {
  const f = fight([205060, 105020, 205010], { star: 9, wake: 1, ourHp: { '2': 1, '3': 1 },
    prepare(ours) { ours[0].speed = 100000; } });
  const cast = f.actions().find((a: any) => a.skill_play_list[0]?.self_id === 1 && a.skill_play_list[0]?.skill_id === 2050602);
  const healed = cast.skill_play_list.filter((p: any) => p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0));
  assert.deepEqual(healed.map((p: any) => p.target_id).sort(), [2, 3]);
  assert.equal(healed[0].target_change_effs[0].val, healed[1].target_change_effs[0].val);
});

test('awakened Cao Cao lends only missing Wei skill anger and preserves four for himself', () => {
  const f = fight([105020, 105030, 205010], { wake: 1, stars: [10, 5, 5], prepare(ours) {
    ours[0].anger = 6; ours[0].speed = 1; ours[1].anger = 2; ours[1].speed = 100000;
    ours[2].anger = 2; ours[2].speed = 99999;
  } });
  const wei = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 2 && p.skill_id > 0);
  const shu = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 3 && p.skill_id > 0);
  assert.ok(wei.some((p: any) => p.skill_id === 1050302));
  assert.ok(shu.every((p: any) => p.skill_id === 2050101));
  const transfer = f.plays().filter((p: any) => p.skill_id === 0 && p.self_id === 1)
    .flatMap((p: any) => p.target_change_effs.map((e: any) => [p.target_id, e.key, e.val]));
  assert.ok(transfer.some((e: any) => e[0] === 1 && e[1] === 4 && e[2] === -2));
  assert.ok(transfer.some((e: any) => e[0] === 2 && e[1] === 4 && e[2] === 2));
  assert.ok(f.plays().some((p: any) => p.self_id === 1 && p.self_group === 1 && p.skill_id === 1050202 && p.self_change_effs.some((e: any) => e.key === 9 && e.val === -4)));
  const insufficient = fight([105020, 105030], { wake: 1, stars: [10, 5], prepare(ours) {
    ours[0].anger = 5; ours[0].speed = 1; ours[1].anger = 2; ours[1].speed = 100000;
  } });
  assert.ok(insufficient.plays().some((p: any) => p.self_id === 2 && p.self_group === 1 && p.skill_id === 1050301));
});

test('Cao Cao anger immunity blocks target reduction but permits normal skill costs', () => {
  const f = fight([105020], { wake: 1, prepare(ours, foes) {
    ours[0].anger = 8; ours[0].speed = 1;
    // Isolate immunity from his independent 64% chance to cast for free.
    ours[0].talents!.freeSkillChance = 0;
    for (const u of foes) { u.speed = 100000; u.normal_info.targetAngerDown = 100; }
  } });
  const enemy = f.plays().filter((p: any) => p.self_group === 2);
  assert.ok(enemy.some((p: any) => p.target_change_effs.some((e: any) => [2, 3].includes(e.key))));
  assert.ok(enemy.every((p: any) => !p.target_change_effs.some((e: any) => e.key === 4 && e.val < 0)));
  assert.ok(f.plays().some((p: any) => p.self_group === 1 && p.skill_id === 1050202 && p.self_change_effs.some((e: any) => e.key === 9 && e.val === -4)));
});
test('awakened Cao Cao buffs only the two highest-attack Wei allies after his skill', () => {
  const f = fight([105020, 105030, 105010, 205010], { wake: 1, prepare(ours) {
    ours[0].speed = 100000; ours[0].atk = 1000; ours[1].atk = 900; ours[2].atk = 800; ours[3].atk = 5000;
  } });
  const gifts = f.buffs().filter((p: any) => p.buff_id === 909 && p.action_type === 1);
  assert.deepEqual(gifts.map((p: any) => p.target_id).sort(), [1, 2]);
  assert.ok(gifts.every((p: any) => p.duration === 2));
});

test('awakened Xun Yu boosts Wei receive-healing and clears poison without cleansing other realms', () => {
  const f = fight([105050, 105030, 205010], { wake: 1, prepare(ours, foes) {
    for (const u of ours) { u.hp = 1000000; u.anger = 0; u.speed = 1;
      u.buffs.set(201, { left: 5, duration: 5, src: foes[0], autoId: 200 + u.id }); }
    for (const u of foes) { u.speed = 100000; u.anger = 0; }
  } });
  const heals = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0)
    .filter((p: any) => p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0));
  const wei = heals.find((p: any) => p.target_id === 2)?.target_change_effs.find((e: any) => e.key === 5)?.val;
  const shu = heals.find((p: any) => p.target_id === 3)?.target_change_effs.find((e: any) => e.key === 5)?.val;
  assert.ok(wei > 0 && shu > 0); assert.ok(Math.abs(wei / shu - 1.4) < .01);
  const cleared = f.buffs().filter((p: any) => p.buff_id === 201 && p.action_type === 0).map((p: any) => p.target_id);
  assert.ok(cleared.includes(1) && cleared.includes(2)); assert.ok(!cleared.includes(3));
});

test('Liu Bei normal-heal immunity blocks incoming control while unprotected allies remain vulnerable', () => {
  const f = fight([205030, 205010], { wake: 1, realSkills: true, ourHp: { '1': 1000000, '2': 2000000 }, prepare(ours, foes) {
    ours[0].anger = 0; ours[0].speed = 100000;
    for (const u of foes) { u.anger = 4; u.speed = 99999; u.anger_info.buffId = 101; u.anger_info.buffChance = 100; }
  } });
  assert.ok(f.buffs().some((p: any) => p.buff_id === 10501 && p.target_id === 1));
  assert.ok(!f.buffs().some((p: any) => p.buff_id === 101 && p.target_id === 1));
  assert.ok(f.buffs().some((p: any) => p.buff_id === 101 && p.target_id === 2));
  const extra = f.plays().filter((p: any) => p.self_id === 1 && p.self_group === 1 && p.skill_id === 0)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val >= 10000000);
  assert.ok(extra.length > 0);
});

test('Da Qiao awakened normal HOT uses three rounds plus Wu extension, adds life healing and prevents palsy', () => {
  const f = fight([305030], { wake: 1, realSkills: true, ourHp: { '1': 1000000 }, prepare(ours, foes) {
    ours[0].anger = 0; ours[0].speed = 100000;
    for (const u of foes) { u.anger = 0; u.normal_info.buffId = 501; u.normal_info.buffChance = 100; }
  } });
  const hot = f.buffs().find((p: any) => p.buff_id === 404 && p.action_type === 1);
  assert.equal(hot?.duration, 4);
  assert.ok(!f.buffs().some((p: any) => p.buff_id === 501 && p.action_type === 1));
  assert.ok(f.rec.round_list[1].buff_action_list.flatMap((a: any) => a.buff_play_list)
    .some((p: any) => p.buff_id === 404 && p.target_change_effs.some((e: any) => e.key === 5 && e.val >= 8000000)));
});

test('Ma Chao awakened reduction shield heals its living recipient when it expires', () => {
  let expected = 0;
  const f = fight([205040, 205010], { wake: 1, realSkills: true, ourHp: { '1': 1000000, '2': 1000000 }, prepare(ours) {
    ours[0].speed = 100000; expected = Math.round(ours[1].hp_max * .18);
  } });
  const third = f.rec.round_list[2];
  assert.ok(third.buff_action_list.flatMap((a: any) => a.buff_play_list).some((p: any) => p.buff_id === 305 && p.action_type === 0));
  assert.ok(third.skill_action_list.flatMap((a: any) => a.skill_play_list)
    .some((p: any) => p.self_id === 1 && p.target_id === 2 && p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 5 && e.val === expected)));
});

test('awakened Zhao Yun normal attacks stack both damage and reduction including pursuit', () => {
  const f = fight([205010], { wake: 1, prepare(ours) { ours[0].anger = 0; } });
  assert.ok(f.buffs().some((p: any) => p.buff_id === 310 && p.action_type === 1 && p.duration === 7));
  const received = (r: number) => f.plays(r).filter((p: any) => p.self_group === 2)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => [2, 3].includes(e.key)).reduce((n: number, e: any) => n - e.val, 0);
  assert.ok(received(2) < received(1));
});

test('Guan Yinping spends current HP once and applies twice the cost as separate indirect damage to each skill target', () => {
  const f = fight([205160], { star: 6, realSkills: true, foeCount: 4, ourHp: { '1': 1000000 }, prepare(ours) {
    ours[0].speed = 100000;
  } });
  const cost = f.plays().find((p: any) => p.self_group === 1 && p.skill_id === 2051602)?.self_change_effs.find((e: any) => e.key === 13);
  assert.equal(cost?.val, 850000);
  const extra = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 2)
    .filter((p: any) => p.target_change_effs.some((e: any) => e.key === 5 && e.val === -300000));
  assert.equal(extra.length, 3); assert.equal(new Set(extra.map((p: any) => p.target_id)).size, 3);
});

test('Guan Yinping drains only direct damage below half life and heals at round start per torn enemy', () => {
  let roundHeal = 0;
  const f = fight([205160], { star: 9, wake: 1, foeCount: 2, foeBuffs: [2551], ourHp: { '1': 1000000 }, prepare(ours) {
    ours[0].anger = 0; ours[0].speed = 100000; roundHeal = Math.round(ours[0].hp_max * .1);
  } });
  const opening = f.plays().find((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 1);
  assert.equal(opening?.target_change_effs[0]?.val, roundHeal);
  const normal = f.actions().find((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 2051601);
  const direct = normal.skill_play_list.filter((p: any) => p.target_group === 2).flatMap((p: any) => p.target_change_effs)
    .filter((e: any) => [2, 3].includes(e.key)).reduce((n: number, e: any) => n - e.val, 0);
  const drainAction = f.actions().find((a: any) => a.order > normal.order && a.skill_play_list.some((p: any) =>
    p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 1 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0)));
  assert.ok(drainAction);
  const drain = drainAction.skill_play_list.flatMap((p: any) => p.target_change_effs)
    .filter((e: any) => e.key === 5).reduce((n: number, e: any) => n + e.val, 0);
  assert.ok(Math.abs(drain - direct * .3) <= 1);
});

test('Guan Yinping skill recovery follows her absolute HP cost in a separate native action', () => {
  const f = fight([205160], { star: 9, realSkills: true, foeCount: 3, ourHp: { '1': 1000000 }, prepare(ours) {
    ours[0].speed = 100000;
  } });
  const cast = f.actions().find((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 2051602);
  const cost = cast.skill_play_list.flatMap((p: any) => p.self_change_effs).find((e: any) => e.key === 13);
  assert.equal(cost.val, 850000);
  assert.ok(cast.skill_play_list.every((p: any) => p.target_group !== 1 || !p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0)));
  const recovery = f.actions().find((a: any) => a.order > cast.order && a.skill_play_list.some((p: any) =>
    p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 1 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0)));
  assert.ok(recovery);
  const damage = cast.skill_play_list.flatMap((p: any) => p.target_change_effs).filter((e: any) => [2, 3].includes(e.key))
    .reduce((sum: number, e: any) => sum - e.val, 0);
  const heal = recovery.skill_play_list.flatMap((p: any) => p.target_change_effs).find((e: any) => e.key === 5).val;
  assert.ok(Math.abs(heal - damage * .3) <= 1);
  const indirect = f.actions().filter((a: any) => a.order > cast.order && a.order < recovery.order)
    .flatMap((a: any) => a.skill_play_list).filter((p: any) => p.target_group === 2 &&
      p.target_change_effs.some((e: any) => e.key === 5 && e.val === -300000));
  assert.equal(indirect.length, 3);
});

test('torn enemy attacks trigger one targeted Guan Yinping counter per enemy per round', () => {
  const f = fight([205160, 205010], { foeCount: 2, foeBuffs: [2551], prepare(ours, foes) {
    for (const u of ours) u.speed = 1;
    for (const u of foes) { u.speed = 100000; u.anger = 4; }
  } });
  const counter = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 2051601);
  assert.equal(counter.length, 2);
  assert.deepEqual(counter.map((a: any) => a.skill_play_list.filter((p: any) => p.target_group === 2).map((p: any) => p.target_id)), [[90000], [90001]]);
  assert.ok(counter.every((a: any) => a.skill_play_list.every((p: any) => p.self_change_effs.every((e: any) => e.key !== 9 || e.val === 0))));
});

test('awakened Guan Yinping heals allies when a torn enemy dies and can cleanse before her controlled turn', () => {
  const f = fight([205160, 205010], { wake: 1, foeBuffs: [2551], foeHpLeft: [1, 100000000],
    ourHp: { '1': 1000000, '2': 1000000 }, prepare(ours, foes) {
      ours[0].speed = 100000; ours[0].talents!.turnCleanseChance = 100;
      ours[0].buffs.set(101, { left: 2, duration: 2, autoId: 888, src: foes[0] });
  } });
  assert.ok(f.buffs().some((p: any) => p.buff_id === 101 && p.target_id === 1 && p.action_type === 0));
  assert.ok(f.plays().some((p: any) => p.self_id === 1 && p.skill_id === 2051602));
  const deathHealing = f.plays().filter((p: any) => p.self_id === 1 && p.self_group === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 2)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 5 && e.val > 0);
  assert.ok(deathHealing.length > 0);
});

function fight(ids: number[], options: { star?: number; stars?: number[]; wake?: number; weapon?: boolean; crit?: boolean;
  hp?: Record<number, number>; foeAtk?: number; foeSpeed?: number; foeCount?: number; realSkills?: boolean;
  ourHp?: Record<string, number>; foeEvasion?: number; ourHit?: number; maxRounds?: number;
  foeBase?: number; foeHpLeft?: number[]; foeBuffs?: number[];
  stages?: { foes: { base_id: number; lev?: number; star?: number; pos?: number }[] }[];
  prepare?: (ours: any[], foes: any[]) => void } = {}) {
  const foeBase = options.foeBase ?? 403010;
  const adapter: any = Object.create(data);
  adapter.record = (table: string, sheet: string, key: any) => {
    const row = data.record<any>(table, sheet, key);
    if (table === 'hero_data' && sheet === 'heroBase' && row) return { ...row,
      attr: { ...row.attr, '11': String(options.hp?.[+key] ?? 100000000), '13': String(+key === foeBase ? options.foeAtk ?? 1000 : 1000),
        '33': String(+key === foeBase ? options.foeSpeed ?? 100 : 500 - Math.max(0, ids.indexOf(+key)) * 30),
        '77': options.crit ? '100000' : '0', '78': '0',
        ...(+key === foeBase && options.foeEvasion !== undefined ? { '79': String(options.foeEvasion) } : {}),
        ...(+key !== foeBase && options.ourHit !== undefined ? { '82': String(options.ourHit) } : {}) } };
    if (table === 'skill_data' && sheet === 'skillData' && row && (!options.realSkills || Math.floor(+key / 10) === foeBase)) return { ...row,
      desc: +key % 10 === 2 ? '攻击敌方全体，对其造成100%法术伤害' : '攻击敌方单体，对其造成100%物理伤害' };
    return row;
  };
  const heroes = ids.map((id, i) => {
    const h = createHero(id, i + 1, 1, options.stars?.[i] ?? (i === 0 ? options.star ?? 10 : 5)); h.stage = 5;
    h.wake_lev = options.wake ?? 0;
    if (i === 0 && options.weapon) h.weapon_list.push({ id: 100, pos: 1, lev: 25,
      base_id: Number(data.record<any>('hero_weapon_data', 'base_info', id)?.weapon_id) });
    return h;
  });
  const modules: any = { hero: { heroes }, formation: { pos: Object.fromEntries(heroes.map(h => [h.id, h.id])) } };
  const player: any = { rid: 1, name: 'Events', row: { rid: 1, lev: 150 }, get(k: string, init: () => any) { return modules[k] ??= init(); }, readValidated(k: string, validate: (value: unknown) => void) { validate(modules[k]); return modules[k]; }, markDirty() {} };
  const deps: any = WORLD_DEPS(adapter); deps.config.newbieProtection = { enabled: false };
  deps.config.battle = { damageScale: 1, critRateBase: 0 };
  const world = { deps }; const ctx: any = { world, session: { player, world, send() {} } };
  const foes = Array.from({ length: options.foeCount ?? 2 }, (_, i) => ({ base_id: foeBase, pos: i + 1, lev: 1, star: 3 }));
  const units = options.prepare ? ourUnits(ctx, player) : undefined;
  const foeUnits = options.foeHpLeft || options.foeBuffs || options.prepare ? enemyUnitsFromBriefs(ctx, foes, heroes.length, 100000000, 1000) : undefined;
  for (const [i, u] of (foeUnits ?? []).entries()) {
    if (options.foeHpLeft?.[i] !== undefined) u.hp = options.foeHpLeft[i];
    for (const bid of options.foeBuffs ?? []) u.buffs.set(bid, { left: 20, duration: 20, src: u, autoId: 900 + i * 100 + bid });
  }
  if (units && foeUnits) options.prepare!(units, foeUnits);
  const rec: any = makeBattleRecord(ctx, player, { type: 1, stageId: 0, sceneId: 0, ourUnits: units,
    ourHp: options.ourHp, maxRounds: options.maxRounds,
    foes, foeUnits: options.stages ? undefined : foeUnits, stages: options.stages });
  const actions = (r = 1) => rec.round_list[r - 1].skill_action_list;
  const plays = (r = 1) => actions(r).flatMap((a: any) => a.skill_play_list);
  const buffs = (r = 1) => rec.round_list[r - 1].buff_action_list.flatMap((a: any) => a.buff_play_list);
  return { rec, actions, plays, buffs };
}

test('Zuo Ci awakened stun-end anger loss and control-conditional anger loss unlock at their exact milestones', () => {
  for (const [star, wake, end, conditional] of [[8, 1, undefined, undefined], [9, 0, undefined, undefined],
    [9, 1, 1, undefined], [10, 1, 1, { type: 1, amount: 1 }]] as const) {
    const t: any = battleTalentsOf(data, { base_id: 405010, star, stage: 5, wake_lev: wake });
    assert.equal(t.skillStunEndAngerDown, end); assert.deepEqual(t.controlSkillAngerDown, conditional);
  }
  assert.deepEqual((battleTalentsOf(data, { base_id: 405070, star: 10, stage: 5, wake_lev: 1 }) as any).controlSkillAngerDown, { type: 5, amount: 1 });
});

test('Zuo Ci awakened opening dispel retains the real forty-five percent skill stun clause', () => {
  for (const wake of [0, 1]) {
    const t = battleTalentsOf(data, { base_id: 405010, star: 9, stage: 5, wake_lev: wake });
    assert.equal(t.skillStatus, '施放技能后，有45%概率为目标添加眩晕状态，持续1回合');
  }
  const f = fight([405010], { star: 9, wake: 1, realSkills: true, maxRounds: 5, foeCount: 3, prepare(ours, foes) {
    ours[0].speed = 100000; ours[0].anger = 4;
    for (const u of foes) { u.anger = 8; u.anger_info.selfAnger = 0; }
  } });
  assert.ok(f.rec.round_list.some((r: any) => r.buff_action_list.some((a: any) => a.buff_play_list
    .some((p: any) => p.buff_id === 101 && p.action_type === 1 && p.caster_group === 1))));
  assert.ok(f.rec.round_list.some((r: any) => r.skill_action_list.some((a: any) => a.skill_play_list
    .some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2 &&
      p.target_change_effs.some((e: any) => e.key === 4 && e.val === -1)))));
});

test('Zuo Ci and Yuan Shao awakened skills remove extra anger only for their stated control', () => {
  for (const [hero, matching, wrong] of [[405010, 101, 501], [405070, 501, 101]]) for (const wake of [0, 1])
    for (const bid of [0, matching, wrong]) {
      const f = fight([hero], { wake, maxRounds: 1, foeCount: 1, foeBuffs: bid ? [bid] : [], prepare(ours, foes) {
        const u = ours[0]; u.anger = 4; u.speed = 100000; u.talents.skillStatus = ''; u.anger_info.buffId = 0;
        u.anger_info.selfAnger = 0; foes[0].anger = 8;
      } });
      const p = f.plays().find((p: any) => p.self_group === 1 && p.skill_id === hero * 10 + 2 && p.target_group === 2);
      assert.equal(p.target_change_effs.find((e: any) => e.key === 4)?.val, wake && bid === matching ? -2 : -1, `${hero}/${wake}/${bid}`);
    }
});

test('Zuo Ci own skill stun carries one end-anger loss with clear-before-loss frame order and exact ledger', () => {
  const f = fight([405010], { star: 9, wake: 1, maxRounds: 3, foeCount: 1, prepare(ours, foes) {
    ours[0].anger = 4; ours[0].speed = 100000; ours[0].talents.normalTargetDown = 0;
    ours[0].talents.skillStatus = '施放技能后，有100%概率为目标添加眩晕状态，持续1回合';
    ours[0].anger_info.selfAnger = 0; foes[0].anger = 8; foes[0].anger_info.selfAnger = 0;
  } });
  const endLosses = f.rec.round_list.flatMap((r: any, index: number) => r.skill_action_list
    .filter((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 &&
      p.target_group === 2 && p.target_id === 90000 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === -1)))
    .map((a: any) => ({ index, action: a })));
  assert.equal(endLosses.length, 1);
  const loss = endLosses[0];
  const clear = f.rec.round_list[loss.index].buff_action_list.find((a: any) =>
    a.buff_play_list.some((p: any) => p.buff_id === 101 && p.action_type === 0 && p.target_id === 90000));
  assert.ok(clear && clear.order < loss.action.order);
  assert.equal(f.rec.hero_stat.find((s: any) => s.group === 2 && s.id === 90000).dec_anger, 1);
});

test('other stun sources and Zuo Ci normal attacks never gain his skill-end anger effect', () => {
  for (const source of ['other', 'normal']) {
    const f = fight([405010], { star: 9, wake: 1, maxRounds: 3, foeCount: 1, prepare(ours, foes) {
      ours[0].anger = 0; ours[0].talents.normalTargetDown = 0; ours[0].talents.skillStatus = '';
      ours[0].anger_info.selfAnger = 0; foes[0].anger = 8;
      if (source === 'other') foes[0].buffs.set(101, { src: ours[0], left: 1, duration: 1, autoId: 888 });
      else Object.assign(ours[0].normal_info, { buffId: 101, buffChance: 100, buffRounds: 1 });
    } });
    assert.ok(!f.rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list))
      .some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2 &&
        p.target_change_effs.some((e: any) => e.key === 4 && e.val < 0)), source);
  }
});

test('Zuo Ci stun-end anger respects zero anger immunity exile and actual target death', () => {
  for (const mode of ['zero', 'immune', 'sourceExiled', 'targetExiled', 'dead']) {
    const f = fight([405010], { star: 9, wake: 1, maxRounds: 1, foeCount: mode === 'dead' ? 2 : 1, prepare(ours, foes) {
      ours[0].anger = 0; ours[0].talents.normalTargetDown = 0; ours[0].talents.skillStatus = '';
      ours[0].anger_info.selfAnger = 0; foes[0].anger = mode === 'zero' ? 0 : 8;
      foes[0].buffs.set(101, { src: ours[0], left: 0, duration: 1, autoId: 888, endAngerDown: 1 });
      if (mode === 'immune') foes[0].talents.angerImmune = true;
      if (mode === 'dead') foes[0].hp = 0;
      if (mode.endsWith('Exiled')) { const u = mode === 'sourceExiled' ? ours[0] : foes[0];
        u.buffs.set(1331, { src: u, left: 1, duration: 1, roundEnd: 1, autoId: 889 }); }
    } });
    assert.ok(!f.plays().some((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2 &&
      p.target_change_effs.some((e: any) => e.key === 4 && e.val < 0)), mode);
  }
});

test('Zuo Ci stun refresh by another caster replaces its ending effect instead of retaining stale ownership', () => {
  const f = fight([405010, 105020], { stars: [9, 5], wake: 1, maxRounds: 3, foeCount: 1, prepare(ours, foes) {
    ours[0].anger = 0; ours[0].talents.normalTargetDown = 0; ours[0].talents.skillStatus = '';
    ours[0].anger_info.selfAnger = 0; ours[1].anger = 4; ours[1].speed = 100000;
    ours[1].talents.skillStatus = ''; Object.assign(ours[1].anger_info, { buffId: 101, buffChance: 100, buffRounds: 1 });
    foes[0].anger = 8; foes[0].buffs.set(101, { src: ours[0], left: 1, duration: 1, autoId: 888, endAngerDown: 1 });
  } });
  assert.ok(f.buffs().some((p: any) => p.buff_id === 101 && p.action_type === 1 && p.caster_id === 2));
  assert.ok(!f.rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list))
    .some((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_group === 2 &&
      p.target_change_effs.some((e: any) => e.key === 4 && e.val < 0)));
});

test('Zuo Ci stun ending through a real demon Lu Bu cleanse removes anger once after its clear frame', () => {
  const f = fight([405010], { star: 9, wake: 1, maxRounds: 1, foeBase: 506020, foeCount: 2, prepare(ours, foes) {
    ours[0].anger = 0; ours[0].talents.skillStatus = ''; ours[0].talents.normalTargetDown = 0;
    foes[0].talents = battleTalentsOf(data, { base_id: 506020, star: 10, stage: 5, wake_lev: 1 });
    foes[0].anger = 4; foes[0].speed = 100000; foes[1].anger = 8;
    foes[1].buffs.set(101, { src: ours[0], left: 5, duration: 5, autoId: 888, endAngerDown: 1 });
  } });
  const clear = f.rec.round_list[0].buff_action_list.find((a: any) => a.buff_play_list
    .some((p: any) => p.buff_id === 101 && p.target_id === 90001 && p.action_type === 0));
  assert.ok(clear);
  const losses = f.actions().filter((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.self_id === 1 &&
    p.skill_id === 0 && p.target_id === 90001 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === -1)));
  assert.equal(losses.length, 1); assert.ok(clear.order < losses[0].order);
});

test('Zuo Ci active stun removal respects zero anger and immunity without duplicating its end effect', () => {
  for (const mode of ['normal', 'zero', 'immune']) {
    const f = fight([405010], { star: 9, wake: 1, maxRounds: 3, foeBase: 506020, foeCount: 2, prepare(ours, foes) {
      ours[0].anger = 0; ours[0].talents.skillStatus = ''; ours[0].talents.normalTargetDown = 0;
      foes[0].talents = battleTalentsOf(data, { base_id: 506020, star: 10, stage: 5, wake_lev: 1 });
      foes[0].anger = 4; foes[0].speed = 100000; foes[1].anger = mode === 'zero' ? 0 : 8;
      foes[1].anger_info.selfAnger = 0; foes[1].talents.angerImmune = mode === 'immune';
      foes[1].buffs.set(101, { src: ours[0], left: 5, duration: 5, autoId: 888, endAngerDown: 1 });
    } });
    const losses = f.rec.round_list.flatMap((r: any) => r.skill_action_list.flatMap((a: any) => a.skill_play_list))
      .filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 0 && p.target_id === 90001 &&
        p.target_change_effs.some((e: any) => e.key === 4 && e.val === -1));
    assert.equal(losses.length, mode === 'normal' ? 1 : 0, mode);
  }
});

test('Zuo Ci round-end stun expiry carries its own end-anger effect in removal order', () => {
  const f = fight([405010], { star: 9, wake: 1, maxRounds: 1, foeCount: 1, prepare(ours, foes) {
    ours[0].anger = 0; ours[0].talents.skillStatus = ''; ours[0].talents.normalTargetDown = 0;
    foes[0].anger = 8; foes[0].buffs.set(101, { src: ours[0], left: 5, duration: 5, roundEnd: 1, autoId: 888, endAngerDown: 1 });
  } });
  const clear = f.rec.round_list[0].buff_action_list.find((a: any) => a.buff_play_list
    .some((p: any) => p.auto_id === 888 && p.action_type === 0));
  const loss = f.actions().find((a: any) => a.skill_play_list.some((p: any) => p.self_group === 1 && p.skill_id === 0 &&
    p.target_id === 90000 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === -1)));
  assert.ok(clear && loss && clear.order < loss.order);
});

test('Sun Jian shield renewal unlocks at awakened nine stars with the configured fifty percent', () => {
  for (const [star, wake, expected] of [[8, 1, undefined], [9, 0, undefined], [9, 1, 50], [10, 1, 50]] as const)
    assert.equal((battleTalentsOf(data, { base_id: 305040, star, wake_lev: wake, stage: 5 }) as any).invincibleRenewalPct, expected);
});

test('Sun Jian awakened renewal gives a whole next round, halves repeated chances and replays deterministically', () => {
  const chains = [0, 0, 0], histories: string[] = [];
  for (let id = 1; id <= 256; id++) {
    const f = fight([305040], { star: 9, wake: 1, maxRounds: 4, foeCount: 1, prepare(ours) {
      ours[0].id = id; ours[0].anger = 0;
    } });
    const renewals = f.rec.round_list.flatMap((r: any, round: number) => r.buff_action_list.flatMap((a: any) =>
      a.buff_play_list.filter((p: any) => p.buff_id === 10201 && p.action_type === 1).map((p: any) => ({ ...p, round, order: a.order })))).slice(1);
    if (renewals.length >= 1) chains[0]++;
    if (renewals.length >= 2) chains[1]++;
    if (renewals.length >= 3) chains[2]++;
    for (const renewal of renewals) {
      const current = f.rec.round_list[renewal.round];
      const clear = current.buff_action_list.find((a: any) => a.buff_play_list.some((p: any) => p.buff_id === 10201 && p.action_type === 0));
      assert.ok(clear && clear.order < renewal.order);
      if (renewal.round + 1 >= f.rec.round_list.length) continue;
      const next = f.plays(renewal.round + 2).filter((p: any) => p.self_group === 2 && p.skill_id > 0);
      assert.ok(next.length > 0 && next.every((p: any) => p.target_change_effs.some((e: any) =>
        [2, 3].includes(e.key) && e.val === 0 || e.key === 1 && e.val === 1)),
        `id ${id} renewal ${renewal.round}: ${JSON.stringify(next)}`);
    }
    if (id <= 3) histories.push(JSON.stringify(f.rec.round_list));
  }
  assert.ok(chains[0] > 90 && chains[0] < 166, `first 50% renewal: ${chains}`);
  assert.ok(chains[1] > 10 && chains[1] < 60, `second 25% renewal: ${chains}`);
  assert.ok(chains[2] < 15, `third 12.5% renewal: ${chains}`);
  for (let id = 1; id <= 3; id++) {
    const f = fight([305040], { star: 9, wake: 1, maxRounds: 4, foeCount: 1, prepare(ours) { ours[0].id = id; ours[0].anger = 0; } });
    assert.equal(JSON.stringify(f.rec.round_list), histories[id - 1]);
  }
});

test('Sun Jian ordinary shields never renew and exile postpones the ending event', () => {
  const ordinary = fight([305040], { star: 9, maxRounds: 3, foeCount: 1 });
  assert.equal(ordinary.rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list))
    .filter((p: any) => p.buff_id === 10201 && p.action_type === 1).length, 1);
  const f = fight([305040], { star: 9, wake: 1, maxRounds: 3, foeCount: 1, prepare(ours) {
    ours[0].talents.invincibleRenewalPct = 100;
    ours[0].buffs.set(1331, { src: ours[0], left: 1, duration: 1, roundEnd: 1, autoId: 888 });
  } });
  assert.ok(!f.buffs().some((p: any) => p.buff_id === 10201 && p.action_type === 0));
  const adds = f.buffs(2).filter((p: any) => p.buff_id === 10201 && p.action_type === 1);
  assert.equal(adds.length, 1);
});

test('Sun Jian renewed shield crosses stages without restarting the opening round or halving counter', () => {
  const f = fight([305040], { star: 9, wake: 1, maxRounds: 3, foeCount: 1, hp: { 101010: 1 },
    stages: [{ foes: [{ base_id: 101010, lev: 1, star: 1, pos: 1 }] }, { foes: [{ base_id: 403010, lev: 1, star: 3, pos: 1 }] }],
    prepare(ours) { ours[0].id = 2; ours[0].atk = 1000000; ours[0].anger = 0; } });
  assert.equal(f.rec.stages_fought, 2);
  const parts = f.rec.stage_records; assert.equal(parts.length, 2);
  const openingAdds = parts[0].round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list)
    .filter((p: any) => p.buff_id === 10201 && p.action_type === 1);
  assert.equal(openingAdds.length, 2); // Opening shield and the first 50% renewal.
  const inherited = parts[1].round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list)
    .filter((p: any) => p.buff_id === 10201 && p.action_type === 1);
  assert.equal(inherited.length, 1); assert.equal(inherited[0].auto_id, openingAdds[1].auto_id);
  const attacks = parts[1].round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_group === 2 && p.skill_id > 0);
  assert.ok(attacks.length > 0 && attacks.every((p: any) => !p.target_change_effs.some((e: any) => [2, 3, 5, 27].includes(e.key) && e.val < 0)));
  assert.equal(parts[1].role_list[0].hero_list[0].hp, parts[0].our_hp_left['2']);
});

test('Sun Jian death cleanup never renews an invincibility shield', () => {
  const f = fight([305040, 105020], { stars: [9, 5], wake: 1, maxRounds: 2, foeCount: 1, ourHp: { '1': 1 }, prepare(ours, foes) {
    ours[0].talents.invincibleRenewalPct = 100;
    foes[0].speed = 100000; foes[0].talents.ignoreInvincible = true; foes[0].anger = 0; foes[0].atk = 100000;
  } });
  assert.equal(f.rec.our_hp_left['1'], 0);
  assert.equal(f.rec.round_list.flatMap((r: any) => r.buff_action_list.flatMap((a: any) => a.buff_play_list))
    .filter((p: any) => p.target_id === 1 && p.target_group === 1 && p.buff_id === 10201 && p.action_type === 1).length, 1);
});

test('Zhang He shield-removal healing unlocks only at awakened ten stars', () => {
  for (const [star, wake, expected] of [[9, 1, undefined], [10, 0, undefined], [10, 1, { realm: 1, pct: 30 }]] as const)
    assert.deepEqual((battleTalentsOf(data, { base_id: 105040, star, wake_lev: wake, stage: 5 }) as any).invincibleRemovalHeal, expected);
});

test('Zhang He heals Wei recipients after each invincibility expiry regardless of shield caster', () => {
  for (const bid of [701, 703, 10201]) {
    const f = fight([105040, 105020, 205010], { wake: 1, maxRounds: 1, ourHp: { '1': 1000000, '2': 1000000, '3': 1000000 }, prepare(ours) {
      for (const u of ours) { u.anger = 0; u.talents.skillTeamAnger = 0; u.talents.extraNormal = false;
        u.buffs.set(bid, { left: 1, duration: 1, src: ours[2], autoId: 800 + u.id }); u.invincible = true; }
    } });
    const heals = f.actions().filter((a: any) => a.skill_play_list.some((p: any) =>
      p.self_id === 1 && p.self_group === 1 && p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0)));
    assert.deepEqual(heals.map((a: any) => a.skill_play_list[0].target_id).sort(), [1, 2], `shield ${bid}`);
    for (const action of heals) {
      const p = action.skill_play_list[0];
      const clear = f.rec.round_list[0].buff_action_list.find((a: any) => a.buff_play_list.some((b: any) =>
        b.buff_id === bid && b.target_id === p.target_id && b.action_type === 0));
      assert.ok(clear.order < action.order);
      const max = f.rec.role_list[0].hero_list.find((h: any) => h.id === p.target_id).hp_max;
      assert.equal(p.target_change_effs.find((e: any) => e.key === 5).val, Math.round(max * .3));
    }
  }
});

test('Zhang He round-end invincibility removal heals once and respects healing modifiers', () => {
  const f = fight([105040, 105020], { wake: 1, maxRounds: 1, ourHp: { '2': 1000000 }, prepare(ours) {
    ours[0].anger = 0; ours[0].combatAttrs.set(84, 2000);
    ours[1].combatAttrs.set(85, 2500);
    ours[1].buffs.set(10601, { left: 10, duration: 10, src: ours[1], autoId: 888 });
    ours[1].buffs.set(701, { left: 1, duration: 1, roundEnd: 1, src: ours[1], autoId: 889 }); ours[1].invincible = true;
  } });
  const heals = f.plays().filter((p: any) => p.self_id === 1 && p.self_group === 1 && p.target_id === 2 && p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0));
  assert.equal(heals.length, 1);
  const max = f.rec.role_list[0].hero_list[1].hp_max;
  assert.equal(heals[0].target_change_effs.find((e: any) => e.key === 5).val, Math.round(max * .3 * 1.2 * 1.25 * .5));
});

test('Zhang He ignores absent, dead and exiled talent sources or shield recipients', () => {
  for (const blocked of ['ordinary', 'deadSource', 'exiledSource', 'deadTarget', 'exiledTarget']) {
    const f = fight([105040, 105020], { wake: blocked === 'ordinary' ? 0 : 1, maxRounds: 1,
      ourHp: { '1': blocked === 'deadSource' ? 0 : 1000000, '2': blocked === 'deadTarget' ? 0 : 1000000 }, prepare(ours) {
        ours[0].anger = 0;
        if (blocked.startsWith('exiled')) { const u = ours[blocked === 'exiledSource' ? 0 : 1];
          u.buffs.set(1331, { left: 1, duration: 1, roundEnd: 1, src: u, autoId: 888 }); }
        ours[1].buffs.set(701, { left: 1, duration: 1, src: ours[1], autoId: 889 }); ours[1].invincible = true;
      } });
    assert.ok(!f.plays().some((p: any) => p.self_group === 1 && p.self_id === 1 && p.target_id === 2 && p.skill_id === 0 &&
      p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0)), blocked);
  }
});

test('Zhang He handles cleared invincibility events once, retains other shields and caps total healing', () => {
  for (const keepOther of [false, true]) {
    let target: any, max = 0;
    const f = fight([105040, 105020], { wake: 1, maxRounds: 1, prepare(ours) {
      target = ours[1]; max = target.hp_max; target.hp = max - 100;
      ours[0].anger = 4; ours[0].speed = 100000;
      ours[0].talents.invincibleAllyRounds = 0;
      target.buffs.set(701, { left: 5, duration: 5, src: target, autoId: 888 }); target.invincible = true;
      if (keepOther) target.buffs.set(702, { left: 5, duration: 5, src: target, autoId: 889 });
      // Inject the same removal notification that clearStatus delivers, after round hooks exist.
      ours[0].onSkillStart = () => { const buff = target.buffs.get(701);
        if (!buff) return; target.buffs.delete(701); target.onBuffCleared(701, buff); };
    } });
    const heals = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.target_id === 2 && p.skill_id === 0 &&
      p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0));
    assert.equal(heals.length, 1); assert.equal(heals[0].target_change_effs.find((e: any) => e.key === 5).val, 100);
    assert.equal(target.invincible, keepOther);
    assert.ok(f.rec.our_hp_left['2'] <= max);
  }
});

test('enemy Zhang He heals only his own Wei team when invincibility expires', () => {
  let expected = 0;
  const f = fight([105020], { maxRounds: 1, foeBase: 105040, foeCount: 2, prepare(ours, foes) {
    ours[0].anger = 0;
    foes[0].talents = battleTalentsOf(data, { base_id: 105040, star: 10, stage: 5, wake_lev: 1 });
    expected = Math.round(foes[1].hp_max * .3);
    for (const u of foes) u.anger = 0;
    foes[1].hp = 1000000;
    for (const u of [ours[0], foes[1]]) {
      u.buffs.set(701, { left: 1, duration: 1, src: foes[0], autoId: 800 + u.id }); u.invincible = true; }
  } });
  const heals = f.plays().filter((p: any) => p.self_group === 2 && p.self_id === 90000 && p.skill_id === 0 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0));
  assert.equal(heals.length, 1); assert.equal(heals[0].target_group, 2); assert.equal(heals[0].target_id, 90001);
  assert.equal(heals[0].target_change_effs.find((e: any) => e.key === 5).val, expected);
});

test('Ma Chao reduction shield also heals on round-end removal and ignores another caster', () => {
  for (const own of [true, false]) {
    let expected = 0;
    const f = fight([205040, 105020], { wake: 1, maxRounds: 1, ourHp: { '2': 1000000 }, prepare(ours) {
      ours[0].anger = 0; expected = Math.round(ours[1].hp_max * .18);
      ours[1].buffs.set(305, { left: 1, duration: 1, roundEnd: 1, src: ours[own ? 0 : 1], autoId: 888 });
    } });
    const heals = f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.target_id === 2 && p.skill_id === 0 &&
      p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0));
    assert.equal(heals.length, own ? 1 : 0);
    if (own) assert.equal(heals[0].target_change_effs.find((e: any) => e.key === 5).val, expected);
  }
});

test('Zhang Chunhua cooperation follows two natural ally turns, never reapplies itself or spends anger', () => {
  const f = fight([105160, 105020, 105030], { star: 6, weapon: true });
  assert.equal(f.buffs().filter((p: any) => p.buff_id === 10961 && p.action_type === 1).length, 2);
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_id === 1 && a.skill_play_list[0]?.skill_id === 1051602);
  assert.equal(casts.length, 3);
  assert.ok(casts.slice(1).every((a: any) => a.skill_play_list.every((p: any) => p.self_change_effs.every((e: any) => e.val === 0))));
  const gifts = f.plays().filter((p: any) => p.skill_id === 0 && p.self_id === 1 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 1);
  assert.equal(gifts.length, 2);
});

test('Zhang Chunhua ally action thresholds count turns rather than follow-up actions', () => {
  const normal = fight([105160, 105020, 105030, 105040], { crit: true });
  const awake = fight([105160, 105020, 105030, 105040], { crit: true, wake: 1 });
  const count = (f: any) => f.actions().filter((a: any) => a.skill_play_list[0]?.self_id === 1 && a.skill_play_list[0]?.skill_id === 1051602).length;
  assert.equal(count(normal), 3); assert.equal(count(awake), 4);
  const normals = normal.actions().filter((a: any) => a.skill_play_list[0]?.self_id === 1 && a.skill_play_list[0]?.skill_id === 1051601);
  assert.equal(normals.length, 3);
});

test('Fa Zheng reacts once per critical ally even with multi-target crits and normal follow-ups', () => {
  const f = fight([205150, 205080, 205020], { crit: true, weapon: true });
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_id === 1 && a.skill_play_list[0]?.skill_id === 2051502);
  assert.equal(casts.length, 3);
  assert.ok(casts.slice(1).every((a: any) => a.skill_play_list.length === 2 &&
    a.skill_play_list.every((p: any) => p.self_change_effs.every((e: any) => e.val === 0) && !p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0))));
  const gifts = f.plays().filter((p: any) => p.skill_id === 0 && p.self_id === 1 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 2);
  assert.equal(gifts.length, 2); // Natural skill and the separate round-end weapon check.
});

test('Lu Lingqi four realm-action stacks are battle-limited and exclude other realms', () => {
  const f = fight([405150, 405010, 405020, 105030], { star: 9 });
  const count = (r: number) => f.plays(r).filter((p: any) => p.skill_id === 0 && p.self_id === 1 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 2).length;
  assert.equal(count(1), 2); assert.equal(count(2), 2); assert.equal(count(3), 0);
});

test('demon Lu Bu distributes diminishing anger only three times per battle', () => {
  const f = fight([506020, 105030], { weapon: true });
  const shares = f.rec.round_list.map((_: any, i: number) => f.plays(i + 1).filter((p: any) => p.skill_id === 0 && p.self_id === 1 && p.target_id === 2)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4));
  // Integer anger rounds down: on the third trigger a low source balance can grant zero.
  assert.deepEqual(shares.slice(0, 3).map((s: any[]) => s[0]?.val ?? 0), [2, 1, 0]);
  for (let r = 1; r <= 3; r++) assert.equal(f.plays(r).filter((p: any) => p.skill_id === 0 && p.self_id === 1 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === -1).length, 1);
  assert.ok(shares.slice(3).every((s: any[]) => !s.length));
});

test('Tai Shi Ci death skill retains the fatal actor with key 14 and does not restore HP or consume anger', () => {
  const f = fight([305060, 105010], { star: 9, hp: { 305060: 100 }, foeAtk: 1000000, foeSpeed: 1000, foeCount: 1, ourHp: { '1': 1 } });
  const fatal = f.plays().find((p: any) => p.target_group === 1 && p.target_id === 1 && p.target_change_effs.some((e: any) => e.key === 14));
  assert.ok(fatal);
  const cast = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.self_id === 1 && a.skill_play_list[0]?.skill_id === 3050602);
  assert.equal(cast.length, 1);
  assert.ok(cast[0].skill_play_list.every((p: any) => p.self_change_effs.every((e: any) => e.val === 0)));
  assert.equal(f.rec.our_hp_left['1'], 0);
});

test('Hua Tuo revives one ally once with absolute HP and uses awakened realm-specific recovery', () => {
  for (const wake of [0, 1]) {
    const f = fight([405010, 405030], { stars: [5, 10], wake, hp: { 405010: 100 }, foeAtk: 1000000, foeSpeed: 1000, foeCount: 1, ourHp: { '1': 1 } });
    const revives = f.rec.round_list.flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list)
      .filter((p: any) => p.target_id === 1 && p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 13));
    assert.equal(revives.length, 1);
    assert.equal(revives[0].target_change_effs.find((e: any) => e.key === 13).val,
      Math.round(f.rec.role_list[0].hero_list[0].hp_max * (wake ? 1 : .5)));
    assert.ok(f.rec.round_list.flatMap((r: any) => [...r.skill_action_list, ...r.buff_action_list])
      .flatMap((a: any) => a.skill_play_list ?? a.buff_play_list)
      .some((p: any) => p.target_id === 1 && p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 40)));
    assert.equal(f.rec.our_hp_left['1'], 0); // The second death must remain final.
  }
});

test('Hua Tuo awakened death skill heals living allies but never revives its own corpse', () => {
  const f = fight([405030, 105010], { star: 9, wake: 1, hp: { 405030: 100 }, foeAtk: 10000,
    foeSpeed: 1000, foeCount: 1, realSkills: true, ourHp: { '1': 1, '2': 1000000 } });
  const cast = f.plays().find((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 4050302);
  assert.ok(cast); assert.equal(cast.target_id, 2);
  assert.ok(f.plays().some((p: any) => p.skill_id === 0 && p.self_id === 1 && p.target_id === 2 && p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0)));
  assert.equal(f.rec.our_hp_left['1'], 0);
});

test('inherited corpses neither cast death skills nor consume Hua Tuo revival', () => {
  const f = fight([305060, 405030, 405010], { stars: [9, 10, 5], ourHp: { '1': 0, '3': 1 },
    foeAtk: 1000000, foeSpeed: 1000, foeCount: 1 });
  const plays = f.rec.round_list.flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list);
  assert.ok(!plays.some((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 3050602));
  assert.ok(!plays.some((p: any) => p.target_group === 1 && p.target_id === 1 && p.target_change_effs.some((e: any) => e.key === 13)));
  assert.equal(plays.filter((p: any) => p.target_group === 1 && p.target_id === 3 && p.target_change_effs.some((e: any) => e.key === 13)).length, 1);
});

test('a fully dodged skill spends anger without damage, target anger loss or status application', () => {
  const f = fight([105060], { foeEvasion: 100000, realSkills: true });
  const skill = f.plays().filter((p: any) => p.self_group === 1 && p.skill_id === 1050602);
  assert.ok(skill.length);
  assert.ok(skill.every((p: any) => p.target_change_effs.length === 1 && p.target_change_effs[0].key === 1));
  assert.equal(skill.flatMap((p: any) => p.self_change_effs).find((e: any) => e.key === 9)?.val, -4);
  assert.ok(!f.buffs().some((p: any) => p.caster_group === 1 && p.target_group === 2));
  assert.ok(f.rec.round_list.flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_group === 1 && p.skill_id > 0 && p.target_group === 2)
    .every((p: any) => p.target_change_effs.every((e: any) => e.key === 1)));
});

test('guaranteed hit bypasses evasion permanently for Deng Ai and only opening skills for awakened Chunhua', () => {
  const deng = fight([105140], { foeEvasion: 100000, star: 10 });
  const chun = fight([105160], { foeEvasion: 100000, star: 6, wake: 1 });
  const misses = (f: any, r: number) => f.plays(r).filter((p: any) => p.self_group === 1 && p.skill_id > 0)
    .some((p: any) => p.target_change_effs.some((e: any) => e.key === 1));
  assert.equal(misses(deng, 1), false);
  assert.equal(misses(deng, 2), false);
  assert.equal(misses(chun, 1), false);
  assert.equal(misses(chun, 2), true); // Normal attacks have no opening-round guarantee.
});

test('awakened Fa Zheng reacts to enemy Shu dodges once per dodging unit per round', () => {
  const awake = fight([205150, 105020], { wake: 1, foeEvasion: 100000, foeBase: 205010, foeCount: 2 });
  const normal = fight([205150, 105020], { foeEvasion: 100000, foeBase: 205010, foeCount: 2 });
  const casts = (f: any) => f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 2051502);
  assert.equal(casts(normal).length, 1);
  assert.equal(casts(awake).length, 3);
  assert.ok(casts(awake).slice(1).every((a: any) => a.skill_play_list.flatMap((p: any) => p.self_change_effs).every((e: any) => e.val === 0)));
});

test('awakened Xiao Qiao grants an actual extra ally turn and burning-count realm anger', () => {
  const awake = fight([305050, 305030, 105010], { wake: 1, foeBuffs: [801], foeCount: 2 });
  const normal = fight([305050, 305030, 105010], { foeBuffs: [801], foeCount: 2 });
  const turns = (f: any, id: number) => f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.self_id === id && a.skill_play_list[0]?.skill_id > 0);
  assert.equal(turns(awake, 2).length, turns(normal, 2).length + 1);
  assert.equal(turns(awake, 3).length, turns(normal, 3).length);
  const gifts = awake.plays().filter((p: any) => p.self_id === 1 && p.skill_id === 0 && p.target_group === 1 && p.target_id === 2)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val === 1);
  assert.equal(gifts.length, 2);
});

test('Zhuge Jin kill splash is indirect, applies weakening, and pursuit retains kill stealth', () => {
  const f = fight([305160, 105010], { wake: 1, realSkills: true, foeCount: 4, foeHpLeft: [1, 1000000, 1000000, 1000000], ourHit: 100000 });
  const stealth = f.buffs().find((p: any) => p.buff_id === 2401 && p.action_type === 1);
  assert.ok(stealth);
  assert.ok(f.buffs().some((p: any) => p.buff_id === 11011 && p.duration === 3 && p.stack === 1));
  assert.ok(f.plays().some((p: any) => p.skill_id === 0 && p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0)));
  assert.ok(f.plays().some((p: any) => p.skill_id === 3051601 && p.self_group === 1));
  assert.ok(!f.buffs().some((p: any) => p.buff_id === 2401 && p.action_type === 0));
});

test('Liu Shan father protection acts at zero HP for two rounds and cannot consume Hua Tuo revival', () => {
  const f = fight([205130, 405030], { stars: [10, 10], wake: 1, hp: { 205130: 100 },
    foeAtk: 1000000, foeSpeed: 1000, foeCount: 1, ourHp: { '1': 1 } });
  const all = f.rec.round_list.flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list);
  assert.equal(all.filter((p: any) => p.target_group === 1 && p.target_id === 1 && p.target_change_effs.some((e: any) => e.key === 23 && e.val === 1)).length, 1);
  for (const r of [1, 2]) assert.ok(f.plays(r).some((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 2051302));
  assert.ok(f.plays(2).some((p: any) => p.self_group === 1 && p.self_id === 1 && p.self_change_effs.some((e: any) => e.key === 23 && e.val === 0)));
  assert.ok(!all.some((p: any) => p.target_group === 1 && p.target_id === 1 && p.target_change_effs.some((e: any) => e.key === 13)));
  assert.ok(!f.rec.round_list.slice(2).flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list)
    .some((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id > 0));
  assert.equal(f.rec.our_hp_left['1'], 0);
});

test('awakened Liu Shan pays missing anger with life, clamps to one, and stays zero HP during father protection', () => {
  const f = fight([205130], { wake: 1, foeCount: 1 });
  const play = f.plays(2).find((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 2051302);
  assert.ok(play);
  const spend = play.self_change_effs.find((e: any) => e.key === 13);
  assert.ok(spend && spend.val > 0);
  assert.equal(play.self_change_effs.find((e: any) => e.key === 4)?.val, 4);
  const low = fight([205130, 105010], { star: 9, wake: 1, ourHp: { '1': 1000000 }, foeCount: 1, foeAtk: 0 });
  const casts = low.rec.round_list.flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list)
    .filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 2051302);
  assert.ok(casts.some((p: any) => p.self_change_effs.some((e: any) => e.key === 13 && e.val === 1)));
});

test('awakened father protection absorbs subsequent damage into the next skill without healing or extra normals', () => {
  const normal = fight([205130, 105010], { stars: [10, 5], hp: { 205130: 100 }, foeAtk: 10000,
    foeSpeed: 1000, foeCount: 2, ourHp: { '1': 1 }, crit: true });
  const awake = fight([205130, 105010], { stars: [10, 5], wake: 1, hp: { 205130: 100 }, foeAtk: 10000,
    foeSpeed: 1000, foeCount: 2, ourHp: { '1': 1 }, crit: true });
  const dmg = (f: any) => f.plays().filter((p: any) => p.self_group === 1 && p.self_id === 1 && p.skill_id === 2051302)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 2 || e.key === 3).reduce((n: number, e: any) => n - e.val, 0);
  assert.ok(dmg(awake) > dmg(normal));
  assert.equal(awake.rec.our_hp_left['1'], 0);
});

test('weakening subtracts damage reduction points instead of multiplying final damage', () => {
  const attacker: any = { atk: 10000 };
  const target: any = { def: 0, dmgCut: .5, buffs: new Map(), combatAttrs: new Map() };
  const base = calcDamage(attacker, target, { rate: 10000, isMagic: false }, 1);
  target.buffs.set(11011, { stack: 1 });
  assert.equal(calcDamage(attacker, target, { rate: 10000, isMagic: false }, 1), Math.round(base * .68 / .5));
  target.buffs.set(11011, { stack: 3 });
  assert.equal(calcDamage(attacker, target, { rate: 10000, isMagic: false }, 1), Math.round(base * 1.04 / .5));
});

test('awakened Chen Gong mirrors linked enemy anger with a three-point cap renewed each round', () => {
  const awake = fight([405130], { star: 9, wake: 1, foeBuffs: [1701], foeCount: 3 });
  const normal = fight([405130], { star: 9, foeBuffs: [1701], foeCount: 3 });
  const gift = (f: any, round: number) => f.plays(round).filter((p: any) => p.skill_id === 0 &&
    p.self_group === 1 && p.self_id === 1 && p.target_group === 1 && p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4)
    .reduce((n: number, e: any) => n + e.val, 0);
  assert.equal(gift(normal, 1), 0);
  assert.equal(gift(awake, 1), 3); // Brief enemy snapshots start at two anger: normal, skill, normal.
  assert.equal(gift(awake, 2), 0);
  assert.equal(gift(awake, 3), 3);
});

test('real repeated skills keep explicit anger and post-cast talents, but do not count as natural actions', () => {
  const f = fight([105160, 105020, 105030], { prepare(ours) {
    const u = ours[0];
    u.talents.cooperateCount = 0; u.talents.allyActionSkillEvery = 1;
    u.talents.skillAnger = 2; u.talents.actionAnger = 3; u.talents.normalAnger = 0;
    u.talents.extraNormal = true;
    u.anger_info.selfAnger = 1; u.anger_info.selfAngerMinTargets = 0;
  } });
  const own = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.self_id === 1);
  const casts = own.filter((a: any) => a.skill_play_list[0]?.skill_id === 1051602);
  const normals = own.filter((a: any) => a.skill_play_list[0]?.skill_id === 1051601);
  assert.equal(casts.length, 3); assert.equal(normals.length, 3);
  for (const [i, a] of casts.entries()) {
    const effs = a.skill_play_list.flatMap((p: any) => p.self_change_effs);
    assert.equal(effs.find((e: any) => e.key === 9)?.val || 0, i ? 0 : -4);
    assert.equal(effs.find((e: any) => e.key === 4)?.val, 1);
  }
  assert.ok(normals.every((a: any) => a.skill_play_list.flatMap((p: any) => p.self_change_effs).every((e: any) => e.key !== 9 && e.key !== 4)));
  const gifts = own.filter((a: any) => a.skill_play_list[0]?.skill_id === 0)
    .flatMap((a: any) => a.skill_play_list).filter((p: any) => p.target_id === 1)
    .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4).map((e: any) => e.val);
  assert.deepEqual(gifts, [5, 2, 2]);
});

test('fatigue settles immediately after every repeated skill and stops a killed caster from pursuing', () => {
  const f = fight([105160, 105020, 105030], { ourHp: { '1': 5000 }, prepare(ours, foes) {
    const u = ours[0]; u.talents.cooperateCount = 0; u.talents.allyActionSkillEvery = 1;
    const bid = Number(Object.entries(data.sheet<any>('skill_buff_data', 'buffData')).find(([, b]: any) => +b.eff_type === 33)![0]);
    u.buffs.set(bid, { left: 10, duration: 10, src: foes[0], autoId: 888 });
    foes[0].atk = 1600;
    u.anger_info.extraNormal = false; u.talents.extraNormal = false;
  } });
  const casts = f.actions().filter((a: any) => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.self_id === 1 && a.skill_play_list[0]?.skill_id === 1051602);
  const ticks = f.rec.round_list[0].buff_action_list.filter((a: any) => a.buff_play_list.some((p: any) => p.target_group === 1 && p.target_id === 1 && p.action_type === 2 &&
    +data.record<any>('skill_buff_data', 'buffData', p.buff_id)?.eff_type === 33 && p.target_change_effs.some((e: any) => e.val < 0)));
  assert.equal(casts.length, 2); assert.equal(ticks.length, 2);
  assert.ok(casts.every((a: any, i: number) => ticks[i].order > a.order));
  assert.equal(f.rec.our_hp_left['1'], 0);
});

test('father protection delays ally-death reactions until expiry and processes that death exactly once', () => {
  const f = fight([205130, 405150, 405030], { stars: [10, 10, 10], wake: 1,
    hp: { 205130: 100 }, ourHp: { '1': 1 }, foeAtk: 10000, foeSpeed: 1000, foeCount: 1,
    foeBuffs: [1701], prepare(ours) {
      // Keep the observer's natural casts distinct from the custom death follow-up.
      ours[1].anger = 0; ours[1].anger_info.rate = 0;
    } });
  const deathCasts = (r: number) => f.actions(r).filter((a: any) => a.skill_play_list[0]?.self_group === 1 &&
    a.skill_play_list[0]?.self_id === 2 && a.skill_play_list[0]?.skill_id === 4051502);
  assert.equal(deathCasts(1).length, 0);
  const end = f.actions(2).find((a: any) => a.skill_play_list.some((p: any) => p.self_id === 1 && p.self_group === 1 &&
    p.self_change_effs.some((e: any) => e.key === 23 && e.val === 0)));
  assert.ok(end);
  assert.equal(deathCasts(2).filter((a: any) => a.order > end.order).length, 1);
  assert.ok(!f.rec.round_list.slice(2).flatMap((r: any) => r.skill_action_list).some((a: any) => a.skill_play_list.some((p: any) =>
    p.target_group === 1 && p.target_id === 1 && p.target_change_effs.some((e: any) => e.key === 13))));
});
