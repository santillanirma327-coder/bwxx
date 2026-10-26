// Native-client playback of generated fixtures; never changes account progression or storage.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('./browserRuntime.cjs');
const runtime = require('./browserRuntime.cjs').settings();

async function main() {
  const { GameData } = await import('../src/data/configLoader.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { makeBattleRecord, ourUnits, enemyUnitsFromBriefs } = await import('../src/game/services/battle.ts');
  const { applyMazeRelics } = await import('../src/game/services/mazeRelics.ts');
  const { battleTalentsOf } = await import('../src/game/services/battleTalents.ts');
  const { silkEffectsOf } = await import('../src/game/services/jinnangSkills.ts');
  const { heroAttrs, runeAttrOf, runeHandbookOf } = await import('../src/game/services/fighting.ts');
  const { encodeFrame } = await import('../src/net/codec.ts');
  const { WORLD_DEPS } = await import('./testEnv.ts');
  const data = new GameData(path.resolve(__dirname, '../data/config'));
  const schema = JSON.parse(await fs.readFile(path.resolve(__dirname, '../../protocol/recv.json')))[14002];
  const output = path.resolve(runtime.outputRoot, `battle-browser-${Date.now()}`);
  await fs.mkdir(output, { recursive: true });
  const origin = runtime.origin;
  const account = process.env.BROWSER_ACCOUNT || 'hero_loop_20261018_003';
  const report = { account, origin, fixturePlaybackOnly: true, errors: [], failedRequests: [], cases: [] };
  const recordExpectations = new WeakMap();
  function generate(ids, foes, options = {}) {
    const heroes = ids.map((id, i) => {
      const h = createHero(id, i + 1, 100, options.stars?.[i] ?? 10); h.stage = 5;
      h.wake_lev = options.wake ?? 0;
      h.rune_id = options.runes?.[i] ?? 0;
      h.soul_list = options.runeSouls?.[i] ?? [];
      if (options.silks?.[i]) h.jinnang_list = Array.from({ length: Math.ceil(options.silks[i].length / 2) }, (_, pos) => ({
        id: 1000 + i * 2 + pos, base_id: 9070010, pos: 11 + pos,
        exattr: options.silks[i].slice(pos * 2, pos * 2 + 2).map((value, n) => ({ type: 34 + n, value, target: 0, desc: '' })) }));
      if (options.ordinarySilks?.[i]) h.jinnang_list.push(...options.ordinarySilks[i].map((base_id, pos) => {
        const limit=Object.values(data.record('hero_jinnang_data','infoBase',base_id)?.limit || {}).map(Number);
        assert.ok(!limit.length||limit.includes(id),`Native fixture hero ${id} cannot wear ordinary silk ${base_id}`);
        return {id:2000+i*10+pos,base_id,pos:pos+1,exattr:[]};
      }));
      if (options.weaponLev) h.weapon_list.push({ id: 100 + i, pos: 1, lev: options.weaponLev,
        base_id: +data.record('hero_weapon_data', 'base_info', id).weapon_id });
      return h;
    });
    const modules = { hero: { heroes, next_id: 100, max_num: 100, buy_count: 0 },
      formation: { pos: Object.fromEntries(heroes.map(h => [h.id, h.id])) } };
    if (options.runeBooks) modules.rune={runes:[],books:options.runeBooks};
    if (options.soulBook) modules.soulBook=options.soulBook;
    if (options.tactics) modules.tactics = { activated: Object.fromEntries(options.tactics.flat().map(id => [id, 1])),
      wear: Object.fromEntries(options.tactics.map((ids, i) => [i + 1, Object.fromEntries(ids.map((id, pos) => [pos + 1, id]))])),
      activeByColor: {}, bookTaken: {} };
    if (options.artifacts) modules.artifact = { owned: Object.fromEntries(options.artifacts.map(id => [id, 1])),
      equips: Object.fromEntries(options.artifacts.map((id, i) => {
        const changed = options.transformed && data.record('god_animal_data', '1', id)?.can_change;
        return [i + 1, { id, help_id: 0, lev: 100, star: Math.min(changed ? 7 : 5, options.artifactStars?.[i] ?? 0), change_lev: changed ? 1 : 0 }];
      })) };
    const player = { rid: 1, name: 'Talent playback', row: { rid: 1, lev: options.artifacts ? 160 : 150, gold: 0 },
      read(key) { return modules[key]; }, get(key, init) { return modules[key] ??= init(); }, markDirty() {} };
    const deps = WORLD_DEPS(data);
    deps.config.newbieProtection = { enabled: false };
    deps.config.battle = { damageScale: options.damageScale ?? 5, critRateBase: 0, ...options.battleConfig };
    const world = { deps }; const ctx = { world, session: { player, world, send() {} } };
    const briefs = foes.map((base_id, i) => ({ base_id, lev: 100, star: 10, pos: i + 1, anger: 4, wake_lev: options.foeWake ?? 0 }));
    const extra = {};
    if (options.foeArtifacts) {
      const defenderModules = { artifact: { owned: Object.fromEntries(options.foeArtifacts.map(id => [id, 1])),
        equips: Object.fromEntries(options.foeArtifacts.map((id, i) => {
          const changed = options.transformed && data.record('god_animal_data', '1', id)?.can_change;
          return [i + 1, { id, help_id: 0, lev: 100, star: Math.min(changed ? 7 : 5, options.artifactStars?.[i] ?? 0), change_lev: changed ? 1 : 0 }];
        })) } };
      extra.foePlayer = { row: { lev: 160 }, get(key, init) { return defenderModules[key] ??= init(); }, markDirty() {} };
    }
    if (options.relics || options.prepare) {
      extra.ourUnits = ourUnits(ctx, player);
      extra.foeUnits = enemyUnitsFromBriefs(ctx, briefs, heroes.length, extra.ourUnits.reduce((s, u) => s + u.hp_max, 0),
        extra.ourUnits.reduce((s, u) => s + u.atk, 0) / heroes.length);
      for (const u of extra.ourUnits) if (options.ourHp?.[u.id] !== undefined) u.hp = options.ourHp[u.id];
      options.prepare?.(extra.ourUnits, extra.foeUnits);
      if (options.relics) applyMazeRelics(data, { relics: options.relics, relic_wins: {}, wins: 0, layer: 1, potions: 0 }, extra.ourUnits, extra.foeUnits);
      extra.ourHp = Object.fromEntries(extra.ourUnits.map(u => [u.id, u.hp]));
    }
    const record = makeBattleRecord(ctx, player, { type: options.relics ? 22 : 7, stageId: 0, sceneId: 101,
      foeName: 'Talent fixture', ourHp: options.ourHp, maxRounds: options.maxRounds, pvp: options.pvp, foes: briefs, ...extra });
    if (extra.ourUnits && extra.foeUnits) recordExpectations.set(record, [...extra.ourUnits, ...extra.foeUnits].map(unit =>
      ({ group: extra.ourUnits.includes(unit) ? 1 : 2, id: unit.id, anger: unit.anger, shield: unit.shield, silkRolls: unit.silkRollSerial ?? 0 })));
    return record;
  }
  const prepareOrdinaryUnits = (ours, foes) => {
    for (const [i,u] of [...ours,...foes].entries()) {
      u.hp = u.hp_max = 1000000; u.atk = 1000; u.def = u.spellDef = 0; u.speed = i < ours.length ? 400 - i * 10 : 100;
      u.anger = 0; u.critRateBonus = -10000; u.antiCritBonus = 0; u.dmgCut = 0;
      u.combatAttrs = new Map(Object.entries(u.silk?.flat || {}).map(([k,v]) => [+k,v]));
      u.talents = battleTalentsOf(data, { base_id: 0 });
      for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { rate: 10000, scope: 1, pickCount: 1,
        buffId: 0, healRate: 0, healPct: 0, drainPct: 0, drainRate: 0, isHeal: false, extraNormal: false,
        selfAnger: 0, teamAnger: 0, additionalHpPct: 0, directHpPct: undefined, consumeAllAnger: false,
        fewerTargetBonus: 0, angerDamageRate: 0, gender: 0, noConfuse: false, fallback: undefined });
    }
  };
  const fixtures = [
    ...['guard','recovery','strike','revive','stacks','natural','natural-life','revenge','death','death-revive'].map(name=>({name:'rune-trigger-'+name,viewport:{width:900,height:1000},verifyShields:true,
      record:generate(name==='recovery'?[105010,105060]:name==='stacks'?[105010,105060,105070]:name==='death'||name==='death-revive'?[105010,105060]:[105010],
        name==='revenge'?[205010,305010,405010]:[205010],{runes:[name==='guard'?9006001:name==='recovery'?9006003:name.startsWith('natural')?9006004:['revenge','death','death-revive'].includes(name)?9006006:9006002],damageScale:1,maxRounds:name==='guard'?3:1,
          prepare(ours,foes){prepareOrdinaryUnits(ours,foes);const a=ours[0],b=foes[0];
            if(name==='guard'){a.hp=499999;a.anger_skill=b.anger_skill=0;}
            if(name==='recovery'){a.hp=200000;ours[1].hp=300000;}
            if(name==='strike'||name==='revive'){a.id=4;b.hp=200000;b.hp_def=b.shield=20000;b.buffs.set(1001,{src:b,left:99,duration:99,roundEnd:Number.MAX_SAFE_INTEGER,autoId:9001,shieldLeft:20000});if(name==='revive')b.talents.runeDungeon={selfRevive:{chance:100,decrease:20,hpPct:20}};}
            if(name==='stacks'){ours[1].hp=ours[2].hp=1;b.speed=500;b.atk=2000;b.normal_info.scope=6;}
            if(name.startsWith('natural')){if(name==='natural-life')a.talents.lifeForAnger=true;a.id=3;a.buffs.set(101,{src:b,left:3,duration:3,autoId:9001});}
            if(name==='revenge'){a.hp=499999;a.atk=0;for(const u of foes)u.atk=0;}
            if(name==='death'||name==='death-revive'){b.speed=500;b.atk=2000000;b.hp=1000;b.hp_def=b.shield=10000;b.buffs.set(1001,{src:b,left:99,duration:99,roundEnd:Number.MAX_SAFE_INTEGER,autoId:9001,shieldLeft:10000});if(name==='death-revive')b.talents.runeDungeon={selfRevive:{chance:100,decrease:20,hpPct:20}};}
          }})})),

    ...[
      ['crowd',9005001,1],['critical',9005002,1],['resist',9005003,1],['healing',9005004,1],['hit',9005005,1],['anger',9005006,1],
      ['round-damage',9006001,3],['round-cut',9006003,3],['opening-anger',9006004,3],['life-defense',9006005,1],['round-heal',9006005,3],['barrier',9006006,1]
    ].map(([name,rune,rounds])=>({name:'rune-passive-'+name,viewport:{width:900,height:1000},verifyShields:true,
      record:generate(name==='crowd'?[105010,105060,105070,205010,305010]:[105010],[205010],{runes:[rune],damageScale:1,maxRounds:rounds,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);const a=ours[0],b=foes[0];
          if(name==='critical'){a.critRateBonus=3000;b.hp=600000;}
          if(name==='resist'){a.hp=600000;b.id=90001;b.normal_info.buffId=101;b.normal_info.buffChance=100;b.normal_info.buffRounds=2;}
          if(name==='healing'){a.hp=400000;a.normal_info.isHeal=true;a.normal_info.healRate=10000;a.normal_info.healTarget='self';}
          if(name==='hit')b.combatAttrs.set(79,2000);
          if(name.startsWith('round-')||name==='opening-anger')a.anger_skill=b.anger_skill=0;
          if(name==='opening-anger'){a.anger=10;b.normal_info.targetAngerDown=3;}
          if(name==='life-defense'){a.hp=499999;b.talents.alwaysCrit=true;}
          if(name==='round-heal'){a.hp=500000;a.atk=b.atk=0;}
          if(name==='barrier'){a.hp_def=a.shield=10000;a.buffs.set(1001,{src:a,left:99,duration:99,roundEnd:Number.MAX_SAFE_INTEGER,autoId:9001,shieldLeft:10000});b.talents.alwaysCrit=true;}
        }})})),

    ...[{name:'lethal-hp',group:3,skill:6},{name:'lethal-atk',group:4,skill:8},{name:'lethal-revival',group:4,skill:8,revive:true}].map(choice=>({
      name:'soulbook-'+choice.name,viewport:{width:900,height:1000},verifyShields:true,
      record:generate([105010],[205010],{damageScale:1,maxRounds:1,
        soulBook:{groups:{[choice.group]:{souls:{},skills:{[choice.skill]:1}}},resetAt:{},collections:[]},
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;foes[0].hp=200;
          foes[0].hp_def=foes[0].shield=20000;foes[0].buffs.set(1001,{src:foes[0],left:99,duration:99,roundEnd:Number.MAX_SAFE_INTEGER,autoId:9001,shieldLeft:20000});
          if(choice.revive)foes[0].talents.runeDungeon={selfRevive:{chance:100,decrease:20,hpPct:20}};
        }})})),
    ...['natural-hp','retaliatory','death','skill-barrier','skill-strike'].map(name=>({
      name:'soulbook-'+name,viewport:{width:name==='skill-barrier'?390:900,height:name==='skill-barrier'?844:1000},verifyShields:true,
      record:generate(name==='death'?[105010,205010,305010]:name==='skill-barrier'?[105060,305030]:name==='skill-strike'?[105010,105070]:[105010],
        name==='death'?[205010]:[205010,305010],{damageScale:1,maxRounds:name==='retaliatory'?3:1,
          soulBook:{groups:{1:{souls:{},skills:name==='death'?{2:1}:{}},2:{souls:{},skills:name==='retaliatory'?{4:4}:{}},
            3:{souls:{},skills:name==='natural-hp'?{6:1}:{}},4:{souls:{},skills:name==='skill-barrier'?{7:1}:name==='skill-strike'?{8:1}:{}}},collections:[],resetAt:{}},
          prepare(ours,foes){
            prepareOrdinaryUnits(ours,foes);
            if(name==='natural-hp'){
              ours[0].anger=4;ours[0].anger_info.scope=6;
              for(const u of foes)u.hp_def=u.shield=20000;
            }
            if(name==='retaliatory')ours[0].hp_def=ours[0].shield=20000;
            if(name==='death'){
              ours[0].hp=1;ours[1].hp=ours[2].hp=500000;foes[0].speed=500;foes[0].atk=2000;
            }
            if(name==='skill-barrier'){
              for(const u of ours){u.anger=4;u.hp=600000;u.anger_info.scope=6;}
              Object.assign(ours[1].anger_info,{isHeal:true,healTarget:'all',healRate:10000});
              ours[0].talents.repeatSkill={chance:100,rate:100,onKill:false,isMagic:false};
            }
            if(name==='skill-strike')for(const u of ours){u.anger=4;u.anger_info.scope=6;u.talents.repeatSkill={chance:100,rate:100,onKill:false,isMagic:false};}
          }})})),
    ...[{name:'pve-control',pvp:false,damage:1000},{name:'competitive-npc',pvp:true,damage:998},
      {name:'direct-life-shield',pvp:true,direct:true,shield:200,damage:998},
      {name:'surprise-immunity',pvp:true,ignore:true,damage:1008}]
      .map(choice=>({name:`pvp-attrs-${choice.name}`,viewport:{width:choice.direct?390:900,height:choice.direct?844:1000},choice,verifyShields:true,
        record:generate([105010],[205010],{runeBooks:[4,5],pvp:choice.pvp,maxRounds:1,damageScale:1,
          prepare(ours,foes){
            const attack=ours[0].combatAttrs.get(86),cut=ours[0].combatAttrs.get(87);assert.equal(attack,500);assert.equal(cut,500);
            const target=runeHandbookOf(data,{get(){return {runes:[],books:[4,5]};}}).flat;
            assert.equal(target['86'],500);assert.equal(target['87'],500);
            prepareOrdinaryUnits(ours,foes);ours[0].combatAttrs=new Map([[86,attack],[87,cut]]);
            foes[0].combatAttrs=new Map([[86,target['86']],[87,target['87']]]);
            if(choice.direct)ours[0].normal_info.directHpPct=.1;
            if(choice.ignore)ours[0].silk=silkEffectsOf(data,[{base_id:9070010,pos:11,exattr:[{type:34,value:1072}]}],105010,100);
            foes[0].hp_def=foes[0].shield=choice.shield??0;
          }})})),
    ...[{name:'plain',damage:1000},{name:'kill-shu',kill:true,damage:1030},{name:'resist-wei',resist:true,damage:970},
      {name:'both',kill:true,resist:true,damage:999},{name:'mismatched-factions',kill:true,resist:true,mismatch:true,damage:1000},
      {name:'direct-life-shield',kill:true,resist:true,direct:true,shield:200,damage:999}]
      .map(choice=>({name:`realm-attrs-${choice.name}`,viewport:{width:choice.direct?390:900,height:choice.direct?844:1000},choice,verifyShields:true,
        record:generate([105010],[choice.mismatch?305010:205010],{runes:[9003001],
          runeSouls:[choice.kill?[{pos:3,soul_base_id:8120101}]:[]],maxRounds:1,damageScale:1,
          prepare(ours,foes){
            const kill=ours[0].combatAttrs.get(144)??0;assert.equal(kill,choice.kill?300:0);
            const resistance=runeAttrOf(data,{rune_id:9003001,soul_list:choice.resist?
              [{pos:choice.mismatch?3:2,soul_base_id:choice.mismatch?8120201:8110201}]:[]}).flat;
            prepareOrdinaryUnits(ours,foes);if(kill)ours[0].combatAttrs.set(144,kill);
            foes[0].combatAttrs=new Map(Object.entries(resistance).filter(([k])=>+k>=142&&+k<=149).map(([k,v])=>[+k,v]));
            if(choice.direct)ours[0].normal_info.directHpPct=.1;
            // A seeded opening barrier must exist in both the simulator and
            // the role_list entry snapshot consumed by the native client.
            foes[0].hp_def=foes[0].shield=choice.shield??0;
          }})})),
    ...[{name:'plain',rune:0,souls:[],pct:0},{name:'rune-defense',rune:9003001,souls:[],pct:.06},
      {name:'rune-souls-defense',rune:9003001,souls:[{pos:2,soul_base_id:8110301},{pos:3,soul_base_id:8120301}],pct:.09}]
      .map(choice=>({name:`rune-equipped-${choice.name}`,viewport:{width:choice.rune?900:390,height:choice.rune?1000:844},verifyShields:true,choice,
        record:generate([105010],[105020,305010],{runes:[choice.rune],runeSouls:[choice.souls],maxRounds:1,damageScale:1,
          battleConfig:{defenseReductionPerPoint:.0001},prepare(ours,foes){
            const baseline=heroAttrs(data,{...createHero(105010,1,100,10),stage:5},data.record('hero_data','heroBase',105010));
            const phy=Math.ceil(baseline.get(29)*(1+choice.pct)),magic=Math.ceil(baseline.get(30)*(1+choice.pct));
            assert.equal(ours[0].def,phy);assert.equal(ours[0].spellDef,magic);
            prepareOrdinaryUnits(ours,foes);ours[0].def=phy;ours[0].spellDef=magic;foes[1].normal_info.isMagic=true;
          }})})),
    ...[0,1].map(wake=>({name:`talent-attribute-damage-${wake?'awake':'ordinary'}`,viewport:{width:900,height:1000},wake,verifyShields:true,
      record:generate([105010,205090],[105020],{stars:[9,9],wake,maxRounds:1,damageScale:1,
        prepare(ours,foes){const skill=ours[0].combatAttrs.get(98),normal=ours[1].combatAttrs.get(100);prepareOrdinaryUnits(ours,foes);
          assert.equal(skill,wake?4800:3000);assert.equal(normal,5000);
          ours[0].combatAttrs.set(98,skill);ours[1].combatAttrs.set(100,normal);ours[0].anger=4;} })})),
    ...[{name:'normal',skill:false,wake:0},{name:'skill',skill:true,wake:0},{name:'awake-skill',skill:true,wake:1}]
      .map(choice=>({name:`talent-attribute-heal-${choice.name}`,viewport:{width:choice.wake?900:390,height:choice.wake?1000:844},choice,verifyShields:true,
        record:generate([405030,405040],[105010],{stars:[6,9],wake:choice.wake,maxRounds:1,damageScale:1,
          prepare(ours,foes){const skill=ours[0].combatAttrs.get(99),received=ours[1].combatAttrs.get(85);prepareOrdinaryUnits(ours,foes);
            assert.equal(skill,choice.wake?4000:2500);assert.equal(received,choice.wake?8000:5000);
            ours[0].combatAttrs.set(99,skill);ours[1].combatAttrs.set(85,received);ours[0].hp=500000;ours[1].hp=400000;ours[0].anger=choice.skill?4:0;
            Object.assign(choice.skill?ours[0].anger_info:ours[0].normal_info,{isHeal:true,healTarget:choice.skill?'all':'lowest',healCount:1,healRate:10000});
            ours[1].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});foes[0].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:901});} })})),
    ...[false,true].map(skill=>({name:`caoren-original-${skill?'skill':'normal'}-shared-hit-gap`,viewport:{width:skill?900:390,height:skill?1000:844},skill,verifyShields:true,
      record:generate([105080],[105010,105020],{stars:[6],maxRounds:1,damageScale:1,
        prepare(ours,foes){const realNormal={...ours[0].normal_info},realSkill={...ours[0].anger_info};prepareOrdinaryUnits(ours,foes);
          Object.assign(ours[0].normal_info,realNormal);Object.assign(ours[0].anger_info,realSkill);
          ours[0].anger=skill?4:0;foes[1].pos=4;} })})),
    {name:'ordinary-silk-death-recast-observers',viewport:{width:900,height:1000},
      record:generate([405150,105010],[305150,405130],{stars:[6,6],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].talents.allyDeathSkill=true;ours[1].hp=500;ours[1].speed=50;
          for(const bid of[101,2501])ours[0].buffs.set(bid,{src:foes[0],left:20,duration:20,autoId:900+bid});
          ours[0].buffs.set(1701,{src:foes[1],left:20,duration:20,autoId:899});
          foes[0].silk=silkEffectsOf(data,[{base_id:9060190}],foes[0].base_id);assert.equal(foes[0].silk.fatiguePowerPct,210);
          foes[1].silk=silkEffectsOf(data,[{base_id:9060110}],foes[1].base_id);assert.equal(foes[1].silk.linkedActionAngerChance,65);
          foes[0].anger=4;foes[0].speed=500;foes[0].anger_info.scope=6;
          foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:898});
          foes[1].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:897});} })},
    {name:'ordinary-silk-death-recast-fatigue-lethal',viewport:{width:390,height:844},
      record:generate([405150,105010],[105010,105020],{stars:[6,6],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].hp=1500;ours[0].talents.allyDeathSkill=true;ours[0].talents.allyDeathRepeat=true;
          ours[1].hp=500;ours[1].speed=50;
          for(const bid of[101,2501])ours[0].buffs.set(bid,{src:foes[0],left:20,duration:20,autoId:900+bid});
          foes[0].hp=400;foes[0].anger=4;foes[0].speed=500;foes[0].anger_info.scope=6;
          for(const u of foes)u.buffs.set(2301,{src:ours[0],left:20,duration:20,autoId:9000+u.id});
          foes[1].buffs.set(101,{src:ours[0],left:20,duration:20,autoId:897});} })},
    {name:'ordinary-silk-torn-counter-once',viewport:{width:900,height:1000},
      record:generate([205160],[105010],{stars:[6],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].speed=50;ours[0].talents.tornCounter=true;
          ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900});
          foes[0].buffs.set(2551,{src:ours[0],left:20,duration:20,stack:1,autoId:899});} })},
    {name:'ordinary-silk-split-real-death-recast',viewport:{width:900,height:1000},
      record:generate([405150,105010],[105030,105020,105010],{stars:[6,6],ordinarySilks:[[9060200],[]],maxRounds:3,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].silkSplitPoints=7;ours[0].talents.allyDeathSkill=true;ours[0].talents.skillAnger=4;
          Object.assign(ours[0].anger_info,{scope:5,pickBy:'lowestHpPct'});ours[1].hp=500;ours[1].speed=50;
          foes[0].anger=4;foes[0].speed=500;foes[0].anger_info.scope=6;
          foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});} })},
    ...[{id:1,stacks:[2],damage:[-850,-850]},{id:2,stacks:[],damage:[-850,-850]},{id:7,stacks:[2,3],damage:[-850,-700]}]
      .map(choice=>({name:`ordinary-silk-weak-repeated-${choice.id}`,viewport:{width:choice.id===2?390:900,height:choice.id===2?844:1000},choice,
        record:generate([506030],[105010],{stars:[6],ordinarySilks:[[9060250]],maxRounds:1,damageScale:1,
          prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].id=choice.id;
            ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});foes[0].anger=4;
            foes[0].buffs.set(10971,{src:ours[0],left:2,duration:2,stack:1,autoId:900});
            foes[0].talents.repeatSkill={chance:100,rate:100,onKill:false,isMagic:false,noTraits:true};} })})),
    {name:'ordinary-silk-death-stacks-four-cap',viewport:{width:900,height:1000},
      record:generate([105160,105010,105020,105030,105040,105050],[105030],{stars:[6,6,6,6,6,6],ordinarySilks:[[9060220],[],[],[],[],[]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;foes[0].speed=500;foes[0].anger=4;foes[0].anger_info.scope=6;
          for(const u of ours.slice(1)){u.hp=500;u.speed=50;}} })},
    {name:'ordinary-silk-living-team-direct',viewport:{width:390,height:844},
      record:generate([205160,205010,105010],[105020],{stars:[6,6,6],ordinarySilks:[[9060240],[],[]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;
          for(const u of ours.slice(1))u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900+u.id});} })},
    ...[false,true].map(rekill=>({name:`ordinary-silk-kill-critical-${rekill?'rekill':'expiry'}`,viewport:{width:900,height:1000},rekill,
      record:generate([305160],rekill?[105010,105020,105030]:[105010,105020],{stars:[6],ordinarySilks:[[9060260]],maxRounds:rekill?2:3,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);foes[0].hp=500;if(rekill){ours[0].anger_info.extraNormal=true;foes[1].hp=1200;}} })})),
    {name:'ordinary-silk-fatigue-repeated-actions',viewport:{width:900,height:1000},
      record:generate([305150],[105010],{stars:[6],ordinarySilks:[[9060190]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;foes[0].anger=4;
          Object.assign(ours[0].anger_info,{buffId:2501,buffChance:100,buffRounds:1,requiresBurn:true});
          foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});
          Object.assign(foes[0].anger_info,{extraNormal:true,extraNormalNoTraits:true});} })},
    ...[701,703].flatMap(bid=>[false,true].map(protectedSleep=>({name:`ordinary-silk-sleep-${bid}-${protectedSleep?'protected':'wakeup'}`,
      viewport:{width:protectedSleep?390:900,height:protectedSleep?844:1000},bid,protectedSleep,
      record:generate([506010],[105010,105020],{stars:[6],ordinarySilks:[protectedSleep?[9060210]:[]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});
          foes[0].hp=500000;foes[0].buffs.set(10901,{src:ours[0],left:20,duration:20,autoId:900});
          foes[1].anger=4;foes[1].speed=500;
          if(bid===701)foes[1].talents.invincibleAllyRounds=1;else foes[1].talents.invincibleDrainAllies=1;} })}))),
    {name:'ordinary-silk-cut-shield-fourth-round',viewport:{width:900,height:1000},
      record:generate([506020,105010,105020],[105030],{stars:[6,6,6],ordinarySilks:[[9060230],[],[]],maxRounds:4,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;ours[0].talents.skillAnger=4;
          ours[0].talents.lowestCut={count:3,pct:36,rounds:1};
          for(const u of ours.slice(1))u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900+u.id});} })},
    ...[701,10201,703].map(bid=>({name:`ordinary-silk-skill-ignore-invincible-${bid}`,viewport:{width:900,height:1000},bid,
      record:generate([405140,105010],[105010],{stars:[6,6],ordinarySilks:[[9060160],[]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;foes[0].invincible=true;
          foes[0].buffs.set(bid,{src:foes[0],left:20,duration:20,autoId:900});} })})),
    ...[{id:1,success:true},{id:2,success:false}].map(choice=>({name:`ordinary-silk-stealth-cleanse-${choice.success?'success':'failure'}`,viewport:{width:390,height:844},success:choice.success,
      record:generate([105150,105010,105020],[105030],{stars:[6,6,6],ordinarySilks:[[9060170],[],[]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].id=choice.id;ours[0].anger=4;
          if(!choice.success)ours[1].id=20;
          ours[1].atk=2000;ours[2].atk=1500;
          for(const u of ours.slice(1))for(const bid of[501,101,601,1901,201,801])u.buffs.set(bid,{src:foes[0],left:20,duration:20,autoId:1000+u.id*100+bid});} })})),
    {name:'ordinary-silk-gender-female-confusion',viewport:{width:900,height:1000},
      record:generate([105140],[305140,105010],{stars:[6],ordinarySilks:[[9060130]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].id=3;ours[0].anger=4;
          Object.assign(ours[0].anger_info,{gender:2,noConfuse:true,scope:6,buffId:1901,buffChance:20,buffRounds:2});} })},
    {name:'ordinary-silk-gender-female-reactivation',viewport:{width:390,height:844},
      record:generate([305140],[305080],{stars:[6],ordinarySilks:[[9060150]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].id=4;ours[0].anger=4;ours[0].talents.skillAnger=4;} })},
    {name:'ordinary-silk-gender-male-damage',viewport:{width:900,height:1000},
      record:generate([105140,305140],[105010],{stars:[6,6],ordinarySilks:[[9060130],[9060150]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);for(const u of ours)u.anger=4;} })},
    ...[3,4].map(count=>({name:`ordinary-silk-target-count-${count}`,viewport:{width:count===3?390:900,height:count===3?844:1000},
      record:generate([205140,205150],[105010,105020,105030,105040].slice(0,count),{stars:[6,6],ordinarySilks:[[9060140],[9060180]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);for(const u of ours){u.anger=4;u.hp=500000;u.anger_info.scope=6;}} })})),
    {name:'ordinary-silk-target-count-victory-healing',viewport:{width:900,height:1000},
      record:generate([205150],[105010],{stars:[6],ordinarySilks:[[9060180]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;ours[0].hp=500000;foes[0].hp=500;} })},
    {name:'ordinary-silk-linked-action-repeat',viewport:{width:390,height:844},
      record:generate([405130],[105010],{stars:[6],ordinarySilks:[[9060110]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});
          foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});foes[0].anger=4;foes[0].talents.skillAnger=2;
          Object.assign(foes[0].anger_info,{extraNormal:true,extraNormalNoTraits:true});} })},
    {name:'ordinary-silk-linked-guardian-corpse',viewport:{width:900,height:1000},blocked:true,
      record:generate([405130],[105010],{stars:[6],ordinarySilks:[[9060120]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].id=4;ours[0].anger=4;ours[0].talents.ignoreInvincible=true;
          ours[0].anger_info.additionalHpPct=1;foes[0].hp=500;
          foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});
          foes[0].maze={groups:new Map([[26,[1]]]),frontCollapse:0,poison:[]};} })},
    ...[{id:1,blocked:true},{id:4,blocked:false}].flatMap(choice=>[
      {name:`ordinary-silk-linked-shield-${choice.blocked?'blocked':'allowed'}`,viewport:{width:900,height:1000},blocked:choice.blocked,
        record:generate([405130],[105010,105150],{stars:[6],ordinarySilks:[[9060120]],maxRounds:1,damageScale:1,
          prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].id=choice.id;
            ours[0].buffs.set(101,{src:foes[0],left:20,duration:20,autoId:901});foes[0].hp=500000;
            foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});
            foes[1].anger=4;foes[1].speed=50;foes[1].talents.invincibleAllyRounds=1;} })},
      {name:`ordinary-silk-linked-guardian-${choice.blocked?'blocked':'allowed'}`,viewport:{width:390,height:844},blocked:choice.blocked,
        record:generate([405130],[105010],{stars:[6],ordinarySilks:[[9060120]],maxRounds:1,damageScale:1,
          prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].id=choice.id;ours[0].anger=4;ours[0].anger_info.extraNormal=true;
            foes[0].hp=500;foes[0].buffs.set(1701,{src:ours[0],left:20,duration:20,autoId:900});
            foes[0].maze={groups:new Map([[26,[1]]]),frontCollapse:0,poison:[]};} })}
    ]),
    ...[
      {name:'ordinary-silk-execution-threshold-ban',silks:[9060090,9060100],id:6,hp:251000,skill:true,banned:true},
      {name:'ordinary-silk-execution-control-revival',silks:[],id:1,hp:101000,skill:true,banned:false},
      {name:'ordinary-silk-execution-burning-ban',silks:[9060100],id:1,hp:500,skill:false,banned:true},
      {name:'ordinary-silk-execution-burning-revival',silks:[9060100],id:3,hp:500,skill:false,banned:false},
    ].map((fixture,i)=>({name:fixture.name,viewport:{width:i%2?390:900,height:i%2?844:1000},
      record:generate([305130],[105010,405030],{stars:[6],ordinarySilks:[fixture.silks],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].id=fixture.id;ours[0].anger=fixture.skill?4:0;
          Object.assign(ours[0].anger_info,{burnExecuteBelowPct:20,burnExecuteChance:50});foes[0].hp=fixture.hp;
          foes[0].buffs.set(801,{src:ours[0],left:20,duration:20,autoId:900});
          foes[1].talents.revivePct=foes[1].talents.reviveRealmPct=50;foes[1].speed=50;
          Object.assign(foes[1].normal_info,{isHeal:true,healTarget:'all',healRate:10000});}
      }),banned:fixture.banned})),
    { name: 'ordinary-silk-abnormal-area-rounds', viewport: { width: 900, height: 1000 },
      record: generate([105140], [105010,105020], {stars:[6],ordinarySilks:[[9060081,9060083]],maxRounds:2,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;
          ours[0].normal_info.scope=ours[0].anger_info.scope=6;ours[0].anger_info.extraNormal=true;
          for(const u of foes){u.anger=4;for(const bid of[101,601,501])u.buffs.set(bid,{src:ours[0],left:20,duration:20,autoId:900+bid+u.id});}} }) },
    { name: 'ordinary-silk-abnormal-new-poison', viewport: { width: 390, height: 844 },
      record: generate([105140], [105010], {stars:[6],ordinarySilks:[[9060081,9060083]],maxRounds:2,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;foes[0].anger=4;
          Object.assign(ours[0].anger_info,{scope:6,buffId:201,buffChance:100,buffRounds:2});} }) },
    { name: 'ordinary-silk-abnormal-indirect-kill', viewport: { width: 900, height: 1000 },
      record: generate([205070], [105010,105020], {stars:[6],ordinarySilks:[[9060083,9040040,9060020,9050170]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;foes[0].hp=10000;
          for(const u of foes){u.anger=7;u.buffs.set(101,{src:ours[0],left:20,duration:20,autoId:900+u.id});}
          Object.assign(ours[0].anger_info,{scope:5,pickCount:1,pickBy:'lowestHp'});} }) },
    { name: 'ordinary-silk-lowest-barrier-healing', viewport: { width: 900, height: 1000 },
      record: generate([205030,105010,105020,105030], [105010], {stars:[6,6,6,6],
        ordinarySilks:[[9060082],[],[],[]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);for(const [i,u]of ours.entries())u.hp=[500000,100000,200000,300000][i];
          ours[0].anger=4;Object.assign(ours[0].anger_info,{isHeal:true,healTarget:'all',healRate:10000});
          foes[0].atk=100000;foes[0].normal_info.scope=6;} }) },
    { name: 'ordinary-silk-action-cut-anger-barrier', viewport: { width: 390, height: 844 },
      record: generate([105020,105040], [105010,105030], {stars:[6,6],
        ordinarySilks:[[9060084,9060087],[]],maxRounds:2,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].anger=4;ours[0].speed=200;ours[1].speed=50;
          Object.assign(ours[0].anger_info,{selfAnger:1,teamAnger:1});foes[0].speed=300;foes[1].speed=100;
          for(const u of foes)Object.assign(u.normal_info,{scope:5,pickCount:1,pickBy:'lowestHp'});} }) },
    { name: 'ordinary-silk-death-strike-decay', viewport: { width: 900, height: 1000 },
      record: generate([105060,105010,105020,105030], [105010,205030], {stars:[6,6,6,6],
        ordinarySilks:[[9060088],[9060088],[9060088],[]],maxRounds:2,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);
          for(const [i,u]of ours.entries()){u.hp=[500,500,1500,1000000][i];u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:900+i});}
          foes[0].speed=500;foes[0].normal_info.scope=6;foes[1].speed=100;foes[1].anger=4;foes[1].talents.skillAnger=4;
          Object.assign(foes[1].anger_info,{isHeal:true,healTarget:'all',healRate:10000000});} }) },
    { name: 'ordinary-silk-all-drain-direct-indirect', viewport: { width: 900, height: 1000 },
      record: generate([105020], [105010], {stars:[6],ordinarySilks:[[9050120,9040050]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].hp=500000;ours[0].anger=4;
          Object.assign(ours[0].anger_info,{drainRate:3000,drainTarget:'self',additionalHpPct:2});} }) },
    { name: 'ordinary-silk-all-drain-dot-reflection', viewport: { width: 390, height: 844 },
      record: generate([405080,305020,105060], [105010], {stars:[6,6,6],
        ordinarySilks:[[9050120,9040180],[9050120],[9050120,9040020]],maxRounds:2,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);
          for(const u of ours)u.hp=500000;
          for(const [i,u]of ours.slice(0,2).entries()){u.anger=4;Object.assign(u.anger_info,{buffId:[201,801][i],buffChance:100,buffRounds:2});}
          ours[2].atk=2000;ours[2].talents.reflectPct=20;
          Object.assign(foes[0].normal_info,{scope:5,pickBy:'topAtk',pickCount:1});} }) },
    { name: 'ordinary-silk-all-drain-no-trait-pursuit', viewport: { width: 900, height: 1000 },
      record: generate([205070], [105010,105020,105030], {stars:[6],ordinarySilks:[[9050120,9050170]],maxRounds:1,damageScale:1,
        prepare(ours,foes){prepareOrdinaryUnits(ours,foes);ours[0].hp=500000;
          for(const [i,u]of foes.entries())u.hp=i===0?500:1000;} }) },
    { name: 'ordinary-silk-sharing-cut-shield', viewport: { width: 900, height: 1000 },
      record: generate([105060,205040,105020], [305010], {
        stars: [6,6,6], ordinarySilks: [[9050060],[9040100],[]], maxRounds: 1, damageScale: 1,
        prepare(ours,foes) { prepareOrdinaryUnits(ours,foes); ours[0].atk=2000; ours[0].hp=700000;
          ours[1].hp=900000; ours[2].hp=800000; ours[1].anger=4;
          ours[1].anger_info.allyDmgCut={pct:20,rounds:2,target:'all'};
          foes[0].silk=silkEffectsOf(data,[{base_id:9060010}],foes[0].base_id); foes[0].atk=50000;
          Object.assign(foes[0].normal_info,{scope:5,pickCount:1,pickBy:'topAtk'});
        } }) },
    { name: 'ordinary-silk-loot-kill-pursuit', viewport: { width: 390, height: 844 },
      record: generate([205070], [105010,105020,105030], {
        stars: [6], ordinarySilks: [[9050170,9040040,9060020]], maxRounds: 1, damageScale: 1,
        prepare(ours,foes) { prepareOrdinaryUnits(ours,foes); ours[0].anger=4;
          for(const [i,u]of foes.entries()){u.hp=i===0?500:1000;u.anger=7;}
        } }) },
    { name: 'ordinary-silk-poison-fire-prohibitions', viewport: { width: 900, height: 1000 },
      record: generate([405080,305020], [105010,205030,205040], {
        stars: [6,6], ordinarySilks: [[9050110],[9050100]], maxRounds: 2, damageScale: 1,
        prepare(ours,foes) { prepareOrdinaryUnits(ours,foes);
          for(const [i,u]of ours.entries()){u.anger=4;u.challenge={normalAngerCut:2};
            Object.assign(u.anger_info,{scope:5,pickCount:1,pickBy:'lowestHp',buffId:[201,801][i],buffChance:100,buffRounds:1});}
          foes[0].hp=500000;
          foes[1].anger=foes[2].anger=4;foes[1].talents.skillAnger=foes[2].talents.skillAnger=4;
          Object.assign(foes[1].anger_info,{isHeal:true,healTarget:'all',healRate:10000});
          foes[2].talents.invincibleAllyRounds=2;
        } }) },
    { name: 'ordinary-silk-charged-critical-priority', viewport: { width: 900, height: 1000 },
      record: generate([105010,205070], [105060,105020], {
        stars: [6,6], ordinarySilks: [[9050010,9050050],[9050160]], maxRounds: 2, damageScale: 1,
        prepare(ours, foes) { prepareOrdinaryUnits(ours,foes); ours[0].anger = 6; foes[1].pos = 5; foes[1].hp = 600000; } }) },
    { name: 'ordinary-silk-surplus-opening-control', viewport: { width: 390, height: 844 },
      record: generate([105010,105020,105030], [105080], {
        stars: [6,6,6], ordinarySilks: [[9050180],[9050190],[9050090]], maxRounds: 2, damageScale: 1,
        prepare(ours, foes) {
          prepareOrdinaryUnits(ours,foes); foes[0].anger = 4;
          for (const info of [foes[0].normal_info,foes[0].anger_info]) Object.assign(info, { scope: 6, buffId: 101, buffChance: 100, buffRounds: 2 });
        } }) },
    { name: 'ordinary-silk-dispel-lowest-three', viewport: { width: 900, height: 1000 },
      record: generate([205030,105010,105020,105030], [105060], {
        stars: [6,6,6,6], ordinarySilks: [[9040060,9040140,9050020],[9050030],[],[]], maxRounds: 1, damageScale: 1,
        prepare(ours, foes) {
          prepareOrdinaryUnits(ours,foes); ours[0].anger = 4;
          for (const [i,u] of ours.entries()) u.hp = [500000,100000,200000,300000][i];
          Object.assign(ours[0].anger_info,{isHeal:true,healTarget:'all',healRate:10000});
          foes[0].invincible = true; foes[0].buffs.set(701,{src:foes[0],duration:20,left:20,autoId:999});
        } }) },
    { name: 'ordinary-silk-healing-drain', viewport: { width: 900, height: 1000 },
      record: generate([205030,105020], [105010,105030], {
        stars: [6,6], ordinarySilks: [[9040060,9040140],[9040050]], maxRounds: 1, damageScale: 1,
        prepare(ours, foes) {
          for (const [i,u] of [...ours,...foes].entries()) {
            u.hp = u.hp_max = 1000000; u.atk = 1000; u.def = u.spellDef = 0;
            u.speed = i < 2 ? 300 - i * 10 : 100; u.anger = 4; u.critRateBonus = -10000;
            u.combatAttrs = new Map(Object.entries(u.silk?.flat || {}).map(([k,v]) => [+k,v])); u.dmgCut = 0;
            u.talents = battleTalentsOf(data, { base_id: 0 });
            for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { rate: 10000, scope: 1,
              pickCount: 1, buffId: 0, healPct: 0, drainPct: 0, drainRate: 0, isHeal: false });
          }
          ours[0].hp = 600000; ours[1].hp = 300000;
          Object.assign(ours[0].anger_info, { isHeal: true, healTarget: 'all', healRate: 10000 });
          Object.assign(ours[1].anger_info, { drainRate: 3000, drainTarget: 'self' });
        } }) },
    { name: 'ordinary-silk-poison-fire', viewport: { width: 390, height: 844 },
      record: generate([405080,305020], [105010,105030], {
        stars: [6,6], ordinarySilks: [[9040180,9040230,9050130],[9050070]], maxRounds: 3, damageScale: 1,
        prepare(ours, foes) {
          for (const [i,u] of [...ours,...foes].entries()) {
            u.hp = u.hp_max = 1000000; u.atk = 1000; u.def = u.spellDef = 0;
            u.speed = i < 2 ? 300 - i * 10 : 100; u.anger = 4; u.critRateBonus = -10000; u.combatAttrs = new Map(); u.dmgCut = 0;
            u.talents = battleTalentsOf(data, { base_id: 0 });
            for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { rate: 10000, scope: 1,
              pickCount: 1, buffId: 0, healPct: 0, drainPct: 0, drainRate: 0 });
          }
          ours[0].hp = 500000;
          for (const [i,u] of ours.entries()) Object.assign(u.anger_info, { buffId: [201,801][i], buffChance: 100, buffRounds: 2 });
          for (const u of foes) u.silk = silkEffectsOf(data, [{ base_id: 9060040 }], u.base_id);
        } }) },
    { name: 'ordinary-silk-reflect-kill-anger', viewport: { width: 900, height: 1000 },
      record: generate([105060,105010], [105010,105020], {
        stars: [6,6], ordinarySilks: [[9040020],[9040040]], maxRounds: 1, damageScale: 1,
        prepare(ours, foes) {
          for (const [i,u] of [...ours,...foes].entries()) {
            u.hp = u.hp_max = 1000000; u.atk = 1000; u.def = u.spellDef = 0;
            u.speed = [100,200,300,50][i]; u.anger = 0; u.critRateBonus = -10000; u.combatAttrs = new Map(); u.dmgCut = 0;
            u.talents = battleTalentsOf(data, { base_id: 0 });
            for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { rate: 10000, scope: 1,
              pickCount: 1, buffId: 0, healPct: 0, drainPct: 0 });
          }
          ours[0].talents.reflectPct = 20; foes[1].hp = 500;
        } }) },
    { name: 'ordinary-silk-status-chance-resistance', viewport: { width: 390, height: 844 },
      record: generate([105070,105080,405080], [105010,105020,105030], {
        stars: [6,6,6], ordinarySilks: [[9040010],[9040120],[9040210]], maxRounds: 2, damageScale: 1,
        prepare(ours, foes) {
          for (const [i,u] of [...ours,...foes].entries()) {
            u.hp = u.hp_max = 1000000; u.atk = 1000; u.def = u.spellDef = 0;
            u.speed = i < 3 ? 300 - i * 10 : 100; u.anger = 4; u.critRateBonus = -10000; u.combatAttrs = new Map(); u.dmgCut = 0;
            u.talents = battleTalentsOf(data, { base_id: 0 });
            for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { rate: 10000, scope: 1,
              pickCount: 1, buffId: 0, healPct: 0, drainPct: 0 });
          }
          // Fixed actor ids select successful real rolls; the probability code
          // and 35% base/35% control resistance remain unchanged.
          for (const [i,u] of ours.entries()) { u.id = [110,120,121][i]; Object.assign(u.anger_info, { buffId: [601,101,201][i], buffChance: 35, buffRounds: 2 }); }
          for (const u of foes) u.silk = silkEffectsOf(data, [{ base_id: 9040190 }], u.base_id);
        } }) },
    { name: 'ordinary-silk-share-barrier', viewport: { width: 900, height: 1000 },
      record: generate([105060,105010], [105010,105020,105030], {
        stars: [6,6], ordinarySilks: [[9060070],[]], maxRounds: 1, damageScale: 1,
        prepare(ours, foes) {
          for (const [i,u] of [...ours,...foes].entries()) {
            u.hp = u.hp_max = 1000000; u.atk = i < 2 ? 1000 : 300000; u.def = u.spellDef = 0;
            u.speed = i < 2 ? 100 : 200; u.anger = 0; u.critRateBonus = -10000; u.combatAttrs = new Map(); u.dmgCut = 0;
            u.talents = battleTalentsOf(data, { base_id: 0 });
            for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { rate: 10000, scope: 5,
              pickBy: 'topAtk', pickCount: 1, buffId: 0, healPct: 0, drainPct: 0 });
          }
          ours[0].openingShieldPct = 30; ours[1].atk = 2000;
        } }) },
    { name: 'ordinary-silk-threshold-share', viewport: { width: 900, height: 1000 },
      record: generate([105060,105010], [105010,105020,105030,105040], {
        stars: [6,6], ordinarySilks: [[9060060,9060070],[]], silks: [[1162],[]], maxRounds: 1, damageScale: 1,
        prepare(ours, foes) {
          for (const [i,u] of [...ours,...foes].entries()) {
            u.hp = u.hp_max = 1000000; u.atk = i < 2 ? 1000 : 300000; u.def = u.spellDef = 0;
            u.speed = i < 2 ? 100 : 200; u.anger = 0; u.critRateBonus = -10000; u.combatAttrs = new Map(); u.dmgCut = 0;
            u.talents = battleTalentsOf(data, { base_id: 0 });
            for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { rate: 10000, scope: i < 2 ? 1 : 5,
              pickBy: i === 5 ? 'topAtk' : 'lowestHp', pickCount: 1, buffId: 0, healPct: 0, drainPct: 0 });
          }
          ours[1].atk = 2000;
        } }) },
    { name: 'ordinary-silk-barrier-reactivate', viewport: { width: 390, height: 844 },
      record: generate([105020,105010,105030], [105010,105030], {
        stars: [6,6,6], ordinarySilks: [[9060086],[9060085],[]], maxRounds: 3, damageScale: 1,
        prepare(ours, foes) {
          for (const [i,u] of [...ours,...foes].entries()) {
            u.hp = u.hp_max = 1000000; u.atk = 10000; u.def = u.spellDef = 0;
            u.speed = i < 3 ? 200 : 100; u.anger = 4; u.critRateBonus = -10000; u.combatAttrs = new Map(); u.dmgCut = 0;
            u.talents = battleTalentsOf(data, { base_id: 0 });
            for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { rate: 10000, scope: i < 3 ? 1 : 6,
              pickCount: i < 3 ? 1 : 6, buffId: 0, healPct: 0, drainPct: 0 });
          }
        } }) },
    { name: 'silk-shield-healing-status', viewport: { width: 900, height: 1000 },
      record: generate([105010,105010], [105010,105010], {
        stars: [5,5], silks: [[1272,1162,1302,1312],[1082,1242]], maxRounds: 3, damageScale: 1,
        prepare(ours, foes) {
          for (const [i,u] of [...ours,...foes].entries()) {
            u.hp_max = 1000000; u.hp = i < 2 ? 600000 : 1000000;
            u.atk = 8000; u.def = u.spellDef = 0; u.speed = i < 2 ? 200 : 100; u.anger = 4;
            u.critRateBonus = -10000; u.combatAttrs = new Map(); u.dmgCut = 0;
            u.talents = battleTalentsOf(data, { base_id: 0 });
            for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { rate: 10000, scope: 1,
              pickCount: 1, buffId: 0, healPct: 0, drainPct: 0 });
          }
          foes[0].openingShieldPct = 30;
          foes[0].silk = silkEffectsOf(data, [{ base_id: 9070010, exattr: [{type:34,value:1092},{type:35,value:1322}] }]);
          Object.assign(ours[0].normal_info, {buffId:201,buffChance:100,buffRounds:2});
          Object.assign(ours[0].anger_info, {buffId:601,buffChance:100,buffRounds:2});
        } }) },
    { name: 'silk-death-revival', viewport: { width: 390, height: 844 },
      record: generate([105010,105010,105010], [105010,105010], {
        stars: [5,5,5], silks: [[1142,1152,1202,1212],[],[1162,1222]], maxRounds: 3, damageScale: 1,
        prepare(ours, foes) {
          for (const [i,u] of [...ours,...foes].entries()) {
            u.hp_max = 1000000; u.hp = i === 0 ? 1 : i === 2 ? 600000 : 1000000;
            u.atk = 10000; u.def = u.spellDef = 0; u.speed = i < 3 ? 100 : 200; u.anger = 4;
            u.critRateBonus = -10000; u.combatAttrs = new Map(); u.dmgCut = 0;
            u.talents = battleTalentsOf(data, { base_id: 0 });
            for (const info of [u.normal_info,u.anger_info]) Object.assign(info, { rate: 10000, scope: 1,
              pickCount: 1, buffId: 0, healPct: 0, drainPct: 0 });
          }
          ours[1].talents.revivePct = ours[1].talents.reviveRealmPct = 50;
        } }) },
    {name:'sunluban-exile-female-support',viewport:{width:900,height:1000},
      record:generate([305140,105010,105030,105020],[305030,305050],{wake:1,foeWake:1,maxRounds:1,damageScale:1,prepare(ours,foes){
        for(const [i,u]of ours.entries()){u.hp=[300000,1,100000,200000][i];u.hp_max=1000000;u.atk=1000;u.anger=4;u.speed=100000-i*100;u.critRateBonus=-100000;}
        ours[1].buffs.set(1331,{src:foes[0],left:20,duration:20,roundEnd:20,autoId:700});
        for(const u of ours.slice(1))u.buffs.set(101,{src:foes[0],left:20,duration:20,autoId:701+u.id});
        for(const u of foes){u.hp=u.hp_max=1000000;u.atk=100;u.anger=0;u.critRateBonus=-100000;}
      }})},
    {name:'support-exile-buff-selection',viewport:{width:900,height:1000},
      record:generate([105020,105040,506020,305140,105010,205060],[105020,105040,506020,305140,105010,205060],{wake:1,foeWake:1,maxRounds:1,damageScale:1,prepare(ours,foes){
        for(const side of[ours,foes])for(const [i,u]of side.entries()){
          u.hp=[200000,100000,300000,50000,1,400000][i];u.hp_max=1000000;u.atk=i===4?30000:1000;u.anger=4;u.speed=200000-i*100;
          u.def=u.spellDef=0;u.dmgCut=0;u.combatAttrs=new Map();u.critRateBonus=-100000;
          if(i===4)u.buffs.set(1331,{src:u,left:20,duration:20,roundEnd:20,autoId:side===ours?700:701});
        }
      }})},
    {name:'healer-exile-target-selection',viewport:{width:900,height:1000},
      record:generate([205060,205030,305030,105050,205010,105010],[205060,205030,305030,105050,205010,105010],{wake:1,foeWake:1,maxRounds:1,damageScale:1,prepare(ours,foes){
        for(const side of[ours,foes])for(const [i,u]of side.entries()){
          u.hp=[900000,100000,200000,300000,1,400000][i];u.hp_max=1000000;u.atk=1000;u.anger=4;u.speed=200000-i*100;
          u.def=u.spellDef=0;u.dmgCut=0;u.combatAttrs=new Map();u.critRateBonus=-100000;
          if(i===4)u.buffs.set(1331,{src:u,left:20,duration:20,roundEnd:20,autoId:side===ours?700:701});
        }
      }})},
    { name:'healer-zero-effective-actions',viewport:{width:900,height:1000},
      record:generate([205030,305030,405030],[205030,305030,405030],{stars:[9,9,9],wake:1,foeWake:1,maxRounds:3,damageScale:1,prepare(ours,foes){
        for(const u of [...ours,...foes]){u.hp=500000;u.hp_max=1000000;u.atk=1000;u.anger=0;u.combatAttrs=new Map([[85,-10000]]);
          u.talents=battleTalentsOf(data,{base_id:u.base_id,star:9,stage:5,wake_lev:1});}
      }})},
    ...[false,true].map(burning=>({ name:`sunquan-awake-link-${burning?'burning':'ordinary'}`, viewport:{width:900,height:1000},
      record:generate([305070],[105010,105020,405130],{stars:[6],wake:1,foeWake:1,maxRounds:1,damageScale:1,prepare(ours,foes){
        const u=ours[0];u.anger=4;u.atk=10000;u.hp=u.hp_max=1000000;u.speed=100000;u.critRateBonus=-100000;u.combatAttrs=new Map();
        for(const [i,e]of foes.entries()){e.pos=[4,1,2][i];e.hp=e.hp_max=1000000;e.atk=100;e.anger=0;e.def=e.spellDef=0;e.dmgCut=0;e.combatAttrs=new Map();e.critRateBonus=-100000;}
        assert.equal(foes[2].talents.linkSharePct,80);
        for(const [i,e]of foes.slice(1).entries())e.buffs.set(1701,{src:foes[2],left:20,duration:20,autoId:700+i});
        if(burning)foes[0].buffs.set(801,{src:u,left:20,duration:20,autoId:702});
      }})})),
    { name: 'liubei-awake-normal-anger-cycle', viewport: { width: 900, height: 1000 },
      record: generate([205030], [205030], { stars:[9], wake:1, foeWake:1, maxRounds:4, damageScale:1, prepare(ours,foes){
        for(const u of [...ours,...foes]){u.hp=900000;u.hp_max=1000000;u.atk=1000;u.anger=0;u.critRateBonus=-100000;
          u.talents=battleTalentsOf(data,{base_id:205030,star:9,stage:5,wake_lev:1});}
      } }) },
    { name: 'zhangchunhua-awake-two-round-hit-window', viewport: { width: 900, height: 1000 },
      record: generate([105160], [105160], { stars:[6], wake:1, foeWake:1, maxRounds:4, damageScale:1, prepare(ours,foes){
        for(const u of [...ours,...foes]){u.hp=u.hp_max=1000000;u.atk=1000;u.anger=20;u.critRateBonus=-100000;u.combatAttrs=new Map([[79,1000000]]);
          u.talents=battleTalentsOf(data,{base_id:105160,star:6,stage:5,wake_lev:1});}
      } }) },
    { name: 'simayi-awake-weapon-repeat-bonus', viewport: { width: 900, height: 1000 },
      record: generate([105010], [105010,105020], { wake: 1, weaponLev: 25, maxRounds: 6, damageScale: 1, prepare(ours,foes) {
        const u=ours[0];u.atk=1000;u.anger=20;u.speed=100000;u.critRateBonus=-100000;u.combatAttrs=new Map();
        u.hp=u.hp_max=1000000;
        assert.equal(u.talents.weaponFollowSkill.chance,40);assert.equal(u.talents.repeatSkillBonusPct,24);
        for(const e of foes){e.hp=e.hp_max=1000000;e.atk=100;e.anger=0;e.def=e.spellDef=0;e.dmgCut=0;e.combatAttrs=new Map();e.critRateBonus=-100000;}
      } }) },
    { name: 'sunquan-awake-kill-pursuit', viewport: { width: 900, height: 1000 },
      record: generate([305070], [105010,105020], { stars: [9], wake: 1, maxRounds: 3, damageScale: 1, prepare(ours, foes) {
        ours[0].atk=15000;ours[0].def=ours[0].spellDef=0;ours[0].hp=ours[0].hp_max=600000;ours[0].anger=4;
        ours[0].speed=100000;ours[0].critRateBonus=-10000;
        for(const [i,u] of foes.entries()){u.hp_max=1000000;u.hp=i===0?1:900000;u.atk=1000;u.def=u.spellDef=0;u.anger=0;u.critRateBonus=-10000;}
      } }) },
    { name: 'sunjian-awake-burning-adjacent-cleanse', viewport: { width: 900, height: 1000 },
      record: generate([305040,305020,305080,105010,305010,305090], [105070,405070,305020], { wake: 1, foeWake: 1, maxRounds: 4, damageScale: 1, prepare(ours, foes) {
        for(const [i,u] of [...ours,...foes].entries()){
          u.atk=ours.includes(u)?3000:1000;u.def=u.spellDef=0;u.hp=u.hp_max=1000000;u.anger=20;
          u.speed=ours.includes(u)?1000+i*10:100000-i*100;u.critRateBonus=-10000;
        }
        ours[0].pos=2;ours[1].pos=1;ours[2].pos=5;ours[3].pos=3;ours[4].pos=4;ours[5].pos=6;
      } }) },
    ...[0,1].map(wake => ({ name: `wu-burning-source-immunity-${wake ? 'awake' : 'ordinary'}`, viewport: { width: 900, height: 1000 },
      record: generate([305020,305080], [405080,105070,405070], { wake, foeWake: 1, maxRounds: 4, damageScale: 1, prepare(ours, foes) {
        for(const [i,u] of [...ours,...foes].entries()) {
          u.atk=ours.includes(u)?500:1500;u.def=u.spellDef=0;u.hp=u.hp_max=1000000;u.anger=20;
          u.speed=ours.includes(u)?1000-i*100:100000-i*100;u.critRateBonus=-10000;
        }
        for(const u of foes)u.buffs.set(801,{src:ours[0],left:20,duration:20,autoId:100000+u.id});
      } }) })),
    { name: 'huangzhong-awake-lowest-drain', viewport: { width: 900, height: 1000 },
      record: generate([205050,105010,105020], [205050,105010,105020], { stars: [9,5,5], wake: 1, foeWake: 1, maxRounds: 3, damageScale: 1, prepare(ours, foes) {
        for(const [i,u] of [...ours,...foes].entries()) {
          u.talents=battleTalentsOf(data,{...u,star:u.base_id===205050?9:5});u.atk=10000;u.def=u.spellDef=0;
          u.hp_max=600000;u.hp=u.base_id===205050?450000:u.base_id===105010?150000:250000;u.anger=4;
          u.speed=10000-i*100;u.critRateBonus=-10000;
        }
      } }) },
    { name: 'xushu-awake-shield-bypass', viewport: { width: 900, height: 1000 },
      record: generate([205140,506020], [205140,506020], { wake: 1, foeWake: 1, maxRounds: 4, damageScale: 1, prepare(ours, foes) {
        for(const [i,u] of [...ours,...foes].entries()) {
          u.atk=8000;u.def=u.spellDef=0;u.hp=u.hp_max=600000;u.anger=4;u.speed=10000-i*100;u.critRateBonus=-10000;
        }
      } }) },
    { name: 'caozhi-awake-next-round-crit', viewport: { width: 900, height: 1000 },
      record: generate([105130], [105010,105020], { stars: [9], wake: 1, maxRounds: 3, damageScale: 1, prepare(ours, foes) {
        ours[0].atk=20000;ours[0].def=ours[0].spellDef=0;ours[0].hp=ours[0].hp_max=600000;ours[0].anger=4;
        ours[0].speed=100000;ours[0].critRateBonus=-10000;ours[0].combatAttrs=new Map();
        for(const [i,u] of foes.entries()) {u.atk=1000;u.hp_max=1000000;u.hp=i===0?1:900000;u.def=u.spellDef=0;u.anger=0;u.critRateBonus=-10000;}
      } }) },
    { name: 'demon-intimidation-dianwei-overflow', viewport: { width: 900, height: 1000 },
      record: generate([105030], [506010,105010,105020], { stars: [6], wake: 1, foeWake: 1, maxRounds: 3, damageScale: 1, prepare(ours, foes) {
        ours[0].atk = 50000; ours[0].hp_max = 1000000; ours[0].hp = 900000; ours[0].def = ours[0].spellDef = 0;
        ours[0].anger = 4; ours[0].speed = 100000; ours[0].critRateBonus = -10000;
        ours[0].combatAttrs = new Map();
        for (const [i,u] of foes.entries()) {
          u.atk = 3000; u.hp_max = 600000; u.hp = i === 2 ? 1 : i === 1 ? 500000 : 300000;
          u.def = u.spellDef = 0; u.pos = i === 2 ? 4 : i+1; u.anger = 0; u.speed = 5000-i*100; u.critRateBonus = -10000;
          u.dmgCut = 0; u.combatAttrs = new Map();
        }
      } }) },
    { name: 'demon-zhangfei-awake-receive-sleep', viewport: { width: 900, height: 1000 },
      record: generate([506010,105010], [506010,105010], { stars: [6,5], wake: 1, foeWake: 1, maxRounds: 6, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours,...foes].entries()) {
          unit.talents = battleTalentsOf(data, { ...unit, star: unit.base_id === 506010 ? 6 : 5 });
          unit.atk = 3000; unit.def = unit.spellDef = 0; unit.hp_max = 1000000; unit.hp = 900000;
          unit.anger = 0; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
        }
      } }) },
    { name: 'demon-zhangfei-awake-death-sleep', viewport: { width: 900, height: 1000 },
      record: generate([506010,105010,105020], [506010,105010,105020], { wake: 1, foeWake: 1, maxRounds: 5, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours,...foes].entries()) {
          unit.atk = unit.base_id === 506010 ? 15000 : 12000; unit.def = unit.spellDef = 0; unit.hp_max = 600000;
          unit.hp = unit.base_id === 506010 ? 500000 : 65000; unit.anger = 4; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
        }
      } }) },
    { name: 'demon-zhangfei-awake-sleep-intimidation', viewport: { width: 900, height: 1000 },
      record: generate([506010,105010,105020], [506010,105010,105020], { wake: 1, foeWake: 1, maxRounds: 4, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours,...foes].entries()) {
          unit.atk = unit.base_id === 506010 ? 15000 : 12000; unit.def = unit.spellDef = 0; unit.hp_max = 600000; unit.hp = 500000;
          unit.anger = 4; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
        }
      } }) },
    { name: 'guojia-awake-silence-fury', viewport: { width: 900, height: 1000 },
      record: generate([105010,105070], [105010,105070], { wake: 1, foeWake: 1, maxRounds: 3, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = 2400; unit.def = unit.spellDef = 0; unit.hp_max = 300000; unit.hp = 150000;
          unit.pos = unit.base_id === 105070 ? 4 : 1;
          unit.anger = 20; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
        }
      } }) },
    { name: 'dongzhuo-awake-receive-drain', viewport: { width: 900, height: 1000 },
      record: generate([405040,105010], [405040,105010], { wake: 1, foeWake: 1, maxRounds: 4, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = 6000; unit.def = unit.spellDef = 0; unit.hp_max = 300000; unit.hp = 150000;
          unit.anger = unit.base_id === 405040 ? 4 : 0; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
        }
      } }) },
    { name: 'yuanshao-awake-self-drain', viewport: { width: 900, height: 1000 },
      record: generate([405070], [405070], { wake: 1, foeWake: 1, maxRounds: 3, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = 6000; unit.def = unit.spellDef = 0; unit.hp_max = 300000; unit.hp = 150000;
          unit.anger = 20; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
        }
      } }) },
    { name: 'wu-awake-burning-fury', viewport: { width: 900, height: 1000 },
      record: generate([305090,305040,105020,305080], [305090,305040,105020,305080],
        { wake: 1, foeWake: 1, maxRounds: 4, damageScale: 1, prepare(ours, foes) {
          for (const [i, unit] of [...ours, ...foes].entries()) {
            unit.atk = 1800; unit.def = unit.spellDef = 0; unit.hp_max = 800000; unit.hp = 400000;
            unit.anger = 20; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
          }
          for (const [i, unit] of ours.entries()) unit.speed = 11000 - i * 200;
          for (const [i, unit] of foes.entries()) unit.speed = 10900 - i * 200;
        } }) },
    { name: 'taishici-awake-burning-normal-stun', viewport: { width: 900, height: 1000 },
      record: generate([305090,305060], [305090,305060], { wake: 1, foeWake: 1, maxRounds: 3, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = 1200; unit.def = unit.spellDef = 0; unit.hp_max = 800000; unit.hp = 400000;
          unit.anger = unit.base_id === 305060 ? 0 : 4; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
          if (unit.base_id === 305060) unit.pos = 4;
        }
        ours[0].speed = 10400; foes[0].speed = 10300; ours[1].speed = 10200; foes[1].speed = 10100;
      } }) },
    { name: 'zuoci-awake-demon-cleanse-anger', viewport: { width: 900, height: 1000 },
      record: generate([105010,105060,105020,405010,506020], [105010,105060,105020,405010,506020],
        { wake: 1, foeWake: 1, maxRounds: 3, damageScale: 1, prepare(ours, foes) {
          for (const [i, unit] of [...ours, ...foes].entries()) {
            unit.atk = 1200; unit.def = unit.spellDef = 0; unit.hp_max = 800000; unit.hp = 400000;
            unit.anger = 30; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
          }
          ours[3].speed = 10600; foes[3].speed = 10500;
        } }) },
    { name: 'zhangfei-awake-bounded-damage', viewport: { width: 900, height: 1000 },
      record: generate([205080,405030], [205080,405030], { wake: 1, foeWake: 1, maxRounds: 4, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = unit.base_id === 405030 ? 150000 : 2000; unit.def = unit.spellDef = 0; unit.hp_max = unit.hp = 300000;
          unit.pos = unit.base_id === 205080 ? 4 : 1;
          unit.anger = 20; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000; unit.combatAttrs = new Map();
        }
        ours[0].speed = 10400; foes[0].speed = 10300; ours[1].speed = 10200; foes[1].speed = 10100;
      } }) },
    { name: 'zuoci-yuanshao-awake-control-anger', viewport: { width: 900, height: 1000 },
      record: generate([105010,105060,105020,405010,405070], [105010,105060,105020,405010,405070], { wake: 1, foeWake: 1, maxRounds: 5, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = 2000; unit.def = unit.spellDef = 0; unit.hp_max = 300000; unit.hp = 150000;
          // Extra initial anger keeps end-of-stun loss observable after both real skills drain it.
          unit.anger = 30; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
        }
        ours[3].speed = 10600; foes[3].speed = 10500;
      } }) },
    { name: 'sunjian-awake-invincibility-renewal', viewport: { width: 900, height: 1000 },
      record: generate([105010,305040], [105010,305040], { wake: 1, foeWake: 1, maxRounds: 4, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = 1200; unit.def = unit.spellDef = 0; unit.hp_max = 180000; unit.hp = 30000;
          unit.anger = 4; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
        }
      } }) },
    { name: 'zhanghe-awake-shield-removal-heal', viewport: { width: 900, height: 1000 },
      record: generate([105040,105010], [105040,105010], { wake: 1, foeWake: 1, maxRounds: 3, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = 1200; unit.def = unit.spellDef = 0; unit.hp_max = 180000; unit.hp = 30000;
          unit.anger = 4; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
        }
      } }) },
    { name: 'realm-auras-awakened-enemies', viewport: { width: 900, height: 1000 },
      record: generate([105040,205050,405060], [105040,205050,405060], { wake: 1, foeWake: 1, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          assert.equal(unit.wake_lev, 1);
          assert.ok((unit.combatAttrs.get(unit.realm === 2 ? 23 : 22) ?? 0) >= 1200);
          unit.atk = 28000; unit.def = unit.spellDef = 0; unit.hp = unit.hp_max = 180000;
          unit.anger = 4; unit.speed = 10000 - i * 100; unit.critRateBonus = -10000;
        }
      } }) },
    { name: 'awake-xushu-death-pursuit', viewport: { width: 900, height: 1000 },
      record: generate([205140,105010,205090], [205140,105010,205090,405050], { wake: 1, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = 14000; unit.def = unit.spellDef = 0; unit.hp = unit.hp_max = 180000; unit.anger = 4;
          unit.speed = 10000 - i * 100; unit.critRateBonus = -10000; unit.combatAttrs = new Map();
          unit.talents = battleTalentsOf(data, { base_id: unit.base_id, star: 10, stage: 5, wake_lev: 1 });
        }
        ours[1].speed = 12000; foes[1].speed = 11000;
        ours[2].hp = 4000; foes[2].hp = 4000;
      } }) },
    { name: 'awake-xusheng-fatigue', viewport: { width: 900, height: 1000 },
      record: generate([305150,305080,305030], [305150,305080,405050], { wake: 1, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = 24000; unit.def = unit.spellDef = 0; unit.hp = unit.hp_max = 260000; unit.anger = 4;
          unit.speed = 10000 - i * 100; unit.critRateBonus = -10000; unit.combatAttrs = new Map();
          unit.talents = battleTalentsOf(data, { base_id: unit.base_id, star: 10, stage: 5, wake_lev: 1 });
          if (unit.base_id === 305080) { unit.talents.receiveStatus[0].chance = 100; unit.anger = 0;
            Object.assign(unit.normal_info, { buffId: 801, buffChance: 100, buffRounds: 2, scope: 6, pickCount: 6 }); }
        }
        ours[0].speed = 10500; ours[1].speed = 11000; foes[0].speed = 10300; foes[1].speed = 10800;
      } }) },
    { name: 'awake-retaliation-anger', viewport: { width: 900, height: 1000 },
      record: generate([405050,405080,305080], [405050,405080,305080,105010], { wake: 1, damageScale: 1, prepare(ours, foes) {
        for (const [i, unit] of [...ours, ...foes].entries()) {
          unit.atk = 40000; unit.def = unit.spellDef = 0; unit.hp = unit.hp_max = 110000; unit.anger = 8;
          unit.speed = 10000 - i * 100; unit.critRateBonus = -10000; unit.combatAttrs = new Map();
          unit.talents = battleTalentsOf(data, { base_id: unit.base_id, star: 10, stage: 5, wake_lev: 1 });
          if (unit.base_id === 305080) unit.talents.receiveStatus[0].chance = 100;
        }
      } }) },
    { name: 'tactics-final-status-events', viewport: { width: 900, height: 1000 },
      record: generate([105070,105020,105060,105050,405080], [105010,105160,105060,105070,105050], { damageScale: 1, stars: [5,5,5,5,5],
        tactics: [[8000102,8000210,8000207],[8000213,8000108,8000320],[8000311,8000309,8000307],[8000106,8000212],[8000306,8000316]],
        foeArtifacts: [13020010,13040040,13040020], artifactStars: [2,2,2], prepare(ours, foes) {
          for (const unit of [...ours, ...foes]) { unit.atk=16000; unit.def=unit.spellDef=0; unit.hp=unit.hp_max=130000;
            unit.anger=4; unit.critRateBonus=-10000; unit.combatAttrs=new Map(); }
          for (const unit of foes) { unit.talents=battleTalentsOf(data,{base_id:0});
            for(const info of [unit.normal_info,unit.anger_info])Object.assign(info,{rate:10000,buffId:0,scope:6,pickCount:6}); }
          ours[0].anger_info.buffId=101; ours[0].anger_info.buffChance=0; ours[0].speed=100005;
          foes[0].anger_info.buffId=801; foes[0].anger_info.buffChance=100; foes[0].anger_info.buffRounds=2;
          foes[0].speed=100004; foes[0].openingShieldPct=20; foes[1].speed=100003;
          foes[2].talents.tacticsCopyBarrierPct=25;
          foes[4].hp=100000; foes[4].talents.tacticsSkillCleanseLowest=true;
          ours[1].talents.tacticsReceiveReactivate.chance=100;
          ours[3].talents.tacticsHotAnger.chance=100;
          // Real skill paths create status instances; initial hidden buffs would lack native add frames.
          ours[3].talents.skillHotPct=20;
          ours[4].normal_info.buffId=201; ours[4].normal_info.buffChance=100;
          ours[4].anger_info.buffId=201; ours[4].anger_info.buffChance=100;
        } }) },
    { name: 'tactics-pierce-borrow-overheal', viewport: { width: 900, height: 1000 },
      record: generate([105010,105050,105020,105160], [105010,105160,105010,105160], { damageScale: 1, stars: [5,5,5,5],
        tactics: [[8000313,8000315,8000304],[8000302,8000307,8000214],[8000319,8000321,8000322],[8000314,8000303]],
        prepare(ours, foes) {
          for (const u of [...ours,...foes]) { u.atk = 21000; u.def = u.spellDef = 0; u.hp = u.hp_max = 90000;
            u.anger = 4; u.combatAttrs = new Map(); u.critRateBonus = -10000; }
          for (const u of foes) { u.talents = battleTalentsOf(data,{base_id:0});
            for(const info of [u.normal_info,u.anger_info]) Object.assign(info,{rate:10000,buffId:0}); }
          ours[0].anger=1; ours[0].speed=100002; ours[1].anger=8; ours[1].speed=100001;
          ours[0].talents.extraNormal=true;
          ours[2].talents.tacticsCritTeamBarrier.chance=100;
          foes[0].talents.alwaysCrit=true;
          foes[0].openingShieldPct=100/3;
        } }) },
    { name: 'tactics-status-barriers', viewport: { width: 390, height: 844 },
      record: generate([105010,105050,105020], [105060,105160,105060], { damageScale: 1, stars: [5,5,5],
        tactics: [[8000317,8000307,8000318],[8000308,8000303,8000206],[8000211,8000310,8000212]], prepare(ours, foes) {
          for (const u of [...ours, ...foes]) {
            u.atk = 18000; u.def = u.spellDef = 0; u.hp = u.hp_max = 95000; u.anger = 0;
            u.critRateBonus = -10000; u.combatAttrs = new Map();
          }
          for (const u of foes) { u.talents = battleTalentsOf(data, { base_id: 0 });
            for (const info of [u.normal_info,u.anger_info]) Object.assign(info,{rate:10000,buffId:0,scope:6,pickCount:6}); }
          ours[0].anger = 4; ours[1].anger = 1; ours[2].hp = 52000;
          foes[0].anger = 4; foes[0].speed = 100001;
          ours[2].buffs.set(801,{src:foes[0],left:20,duration:20,value:1});
        } }) },
    { name: 'tactics-round-death-anger', viewport: { width: 900, height: 1000 },
      record: generate([105010,105020,105070,105060,105060,105060], [105060,105160,105060,105060,105060,105060],
        { damageScale: 1, stars: [5,5,5,5,5,5], tactics: [[8000105,8000114,8000312],[8000109,8000208],[8000201,8000301],
          [8000110,8000113,8000209],[8000107],[8000202]], prepare(ours, foes) {
          for (const u of [...ours, ...foes]) {
            u.atk = 11000; u.def = u.spellDef = 0; u.hp = u.hp_max = 125000; u.anger = 2;
            u.critRateBonus = -10000; u.combatAttrs = new Map();
            for (const info of [u.normal_info, u.anger_info]) Object.assign(info, { rate: 10000, buffId: 0, scope: 1, pickCount: 1 });
          }
          for (const u of foes) u.talents = battleTalentsOf(data, { base_id: 0 });
          ours[0].anger = 1; ours[1].hp = 100; ours[1].anger = 3; ours[1].speed = -100;
          ours[2].anger = 4; ours[3].hp = 58000;
          foes[0].anger = 4; foes[0].speed = 100001; foes[0].anger_info.scope = 6; foes[0].anger_info.pickCount = 6;
          foes[0].talents.extraNormal = true;
        } }) },
    { name: 'tactics-anger-followup-heal', viewport: { width: 390, height: 844 },
      record: generate([105010,105060,305020], [105060,105060,105060], { damageScale: 1, stars: [5,5,5],
        tactics: [[8000101,8000104,8000112],[8000202,8000111,8000205],[8000103]],
        prepare(ours, foes) {
          for (const u of [...ours, ...foes]) {
            u.atk = 18000; u.def = u.spellDef = 0; u.hp = u.hp_max = 110000;
            u.critRateBonus = -10000; u.combatAttrs = new Map();
            for (const info of [u.normal_info, u.anger_info]) { info.rate = 10000; info.buffId = 0; }
          }
          for (const u of foes) { u.talents = battleTalentsOf(data, { base_id: 0 }); u.anger_info.scope = 1; u.anger_info.pickCount = 1; }
          ours[0].talents.extraNormal = true; ours[0].anger = 4; ours[0].speed = 100000;
          ours[1].hp = 65000; foes[0].speed = 100001;
          ours[2].anger_info.buffId = 801; ours[2].anger_info.buffChance = 100;
        } }) },
    ...[true, false].map(deathSkill => ({ name: `artifact-lethal-${deathSkill ? 'death-skill' : 'revival'}`, viewport: { width: 390, height: 844 },
      record: generate([105060,105060,105060,105060,105060,105060],
        [305060,405030,105060,105060,105060,105060], { damageScale: 1, stars: [5,5,5,5,5,5],
          artifacts: [13040020], artifactStars: [5], prepare(ours, foes) {
            for (const u of [...ours,...foes]) {
              u.atk = 1; u.def = u.spellDef = 0; u.hp = u.hp_max = 100000000;
              u.talents = battleTalentsOf(data, { base_id: 0 });
              u.combatAttrs = new Map(); u.critRateBonus = -10000;
              for (const info of [u.normal_info, u.anger_info]) { info.rate = 1; info.buffId = 0; }
            }
            for (const u of foes) { u.hp = 10000; u.talents.deathSkill = deathSkill;
              u.talents.revivePct = deathSkill ? 0 : 20; }
          } }) })),
    ...[false, true].map(transformed => ({ name: `artifact-dual-side-${transformed ? 'transformed' : 'ordinary'}`, viewport: { width: 900, height: 1000 },
      record: generate([305020,105060,105060,105060,105060,105060],
        [305020,105060,105060,105060,105060,105060], { damageScale: 1, stars: [5,5,5,5,5,5], transformed,
          artifacts: [13040020,13040050,13040040,13040030,13020020,13040060],
          foeArtifacts: [13040020,13040050,13040040,13040030,13020020,13040060],
          artifactStars: transformed ? [7,7,7,7,7,7] : [4,3,5,4,5,4], prepare(ours, foes) {
            for (const u of [...ours,...foes]) { u.atk = 14000; u.def = u.spellDef = 0; u.hp = u.hp_max = 300000; }
            ours[0].hp = foes[0].hp = 100000;
            for (const u of [ours[0], foes[0]]) u.anger_info.buffChance = 100;
          } }) })),
    { name: 'artifact-transformed-marks-barriers', viewport: { width: 390, height: 844 },
      record: generate([105060,105060,105060,105060,105060,105060],
        [105060,105060,105060,105060,105060,105060], { damageScale: 1, stars: [5,5,5,5,5,5], transformed: true,
          artifacts: [13040030,13040040,13040060,13040020], artifactStars: [7,7,7,7],
          prepare(ours, foes) {
            for (const u of [...ours,...foes]) { u.atk = 16000; u.def = u.spellDef = 0; u.hp = u.hp_max = 220000; }
            ours[0].hp = 120000;
          } }) },
    { name: 'artifact-transformed-exile-execute', viewport: { width: 900, height: 1000 },
      record: generate([305020,105060,105060,105060,105060,105060],
        [105060,105060,105060,105060,105060,105060], { damageScale: 1, stars: [5,5,5,5,5,5], transformed: true,
          artifacts: [13040010,13040050,13040070], artifactStars: [7,7,7],
          prepare(ours, foes) {
            for (const u of [...ours,...foes]) { u.atk = 8000; u.def = u.spellDef = 0; u.hp = u.hp_max = 220000; }
            ours[0].hp = 1; foes[0].speed = 100000;
            for (const u of foes) u.buffs.set(801, { src: ours[0], left: 20, duration: 20, value: 1 });
          } }) },
    { name: 'artifact-marks-burn-execute', viewport: { width: 390, height: 844 },
      record: generate([305020, 105060, 105060, 105060, 105060, 105060],
        [105060, 105060, 105060, 105060, 105060, 105060], { damageScale: 1, stars: [5, 5, 5, 5, 5, 5],
          artifacts: [13040020, 13040050, 13040070, 13020020], artifactStars: [4, 3, 5, 5],
          prepare(ours, foes) {
            for (const u of [...ours, ...foes]) { u.atk = 10000; u.def = u.spellDef = 0; u.hp = u.hp_max = 300000; }
            for (const u of ours) u.hp = 180000;
            ours[0].speed = 100000; ours[0].anger_info.buffChance = 100;
          } }) },
    { name: 'artifact-exile-once-per-enemy', viewport: { width: 900, height: 1000 },
      record: generate([105060, 105060, 105060, 105060, 105060, 105060],
        [105060, 105060, 105060, 105060, 105060, 105060], { damageScale: 1, stars: [5, 5, 5, 5, 5, 5],
          artifacts: [13040010, 13020010, 13020020], artifactStars: [5, 2, 5],
          prepare(ours, foes) {
            for (const u of [...ours, ...foes]) { u.atk = 15000; u.def = u.spellDef = 0; u.hp = u.hp_max = 180000; }
            for (const u of ours) u.hp = 100000;
            foes.forEach((u, i) => { u.atk += 1000 * (6 - i); });
          } }) },
    { name: 'artifact-damage-heal-anger-shield', viewport: { width: 390, height: 844 },
      record: generate([105060, 105060, 105060, 105060, 105060, 105060],
        [105060, 105060, 105060, 105060, 105060, 105060], { damageScale: 1, stars: [5, 5, 5, 5, 5, 5],
          artifacts: [13020010, 13020020, 13030010, 13030020, 13040030, 13040060], artifactStars: [2, 5, 2, 2, 4, 4],
          prepare(ours, foes) {
            for (const u of [...ours, ...foes]) { u.atk = 10000; u.def = u.spellDef = 0; u.hp = u.hp_max = 200000; }
            for (const u of ours) u.hp = 30000;
          } }) },
    { name: 'artifact-opening-anger', viewport: { width: 900, height: 1000 },
      record: generate([105060, 105060, 105060, 105060, 105060, 105060],
        [105060, 105060, 105060, 105060, 105060, 105060], { damageScale: 1, stars: [5, 5, 5, 5, 5, 5], artifacts: [13040040, 13040030, 13020020, 13040060],
          artifactStars: [5, 2, 3, 2], prepare(ours, foes) {
            for (const u of [...ours, ...foes]) { u.atk = 10000; u.def = u.spellDef = 0; u.hp = u.hp_max = 100000; }
            ours[0].hp = 1;
          } }) },
    { name: 'awakened-suppression-critical-stun', viewport: { width: 390, height: 844 },
      record: generate([405140, 105080, 105130, 105010, 105020, 105150],
        [105010, 105060, 205040, 405030, 205010, 305020], { wake: 1, damageScale: .8,
          prepare(ours, foes) {
            ours[0].speed = 1000000; foes[0].hp = 1;
            foes[0].buffs.set(2301, { src: ours[0], left: 3, duration: 3, autoId: 200000 });
            for (const u of foes.slice(1)) u.buffs.set(1701, { src: ours[0], left: 3, duration: 3, autoId: 100000 + u.id });
          } }) },
    { name: 'awakened-overflow', viewport: { width: 390, height: 844 },
      record: generate([105030, 305010, 405150, 105020, 205010, 305030],
        [105010, 105060, 305020, 205010, 105030, 405020], { wake: 1, damageScale: 1,
          prepare(ours, foes) {
            ours[0].speed = 1000000; foes[0].hp = 1;
            for (const u of foes.slice(1)) u.buffs.set(1701, { src: ours[2], left: 3, duration: 3, autoId: 100000 + u.id });
          } }) },
    { name: 'awakened-execution-team-stacks', viewport: { width: 390, height: 844 },
      record: generate([305130, 305010, 506030, 305030, 205030, 105050],
        [105010, 105060, 305030, 205030, 105050, 405040], { wake: 1, damageScale: .45,
          prepare(ours, foes) {
            ours[0].speed = 1000000; ours[0].anger = 8;
            for (const u of ours) u.hp = Math.round(u.hp_max * .5);
            foes[0].hp = Math.round(foes[0].hp_max * .15);
            ours[0].anger_info.burnExecuteChance = 100;
            for (const u of foes) {
              u.buffs.set(801, { src: ours[0], left: 3, duration: 3, autoId: 100000 + u.id });
              u.buffs.set(10971, { src: ours[2], left: 3, duration: 3, autoId: 200000 + u.id });
            }
          } }) },
    { name: 'awakened-stealth-pursuit-gender', viewport: { width: 390, height: 844 },
      record: generate([105150, 205010, 305140, 305160, 305030, 205030],
        [305030, 105160, 205060, 305050, 405060, 405150], { wake: 1, damageScale: 2,
          prepare(ours, foes) {
            ours[0].speed = 1000000;
            for (const u of ours) u.hp = Math.round(u.hp_max * .3);
            for (const u of foes) u.buffs.set(801, { src: ours[2], left: 3, duration: 3, autoId: 100000 + u.id });
          } }) },
    { name: 'awakened-anger-links-control', viewport: { width: 390, height: 844 },
      record: generate([205020, 105140, 205070, 405050, 305030, 205010],
        [305030, 405030, 405130, 105160, 205060, 305140], { wake: 1, damageScale: 3,
          prepare(ours, foes) {
            for (const u of ours) u.hp = Math.round(u.hp_max * .2);
            ours[0].speed = 1000000;
            for (const u of foes) {
              u.buffs.set(10501, { src: u, left: 2, duration: 2, autoId: 100000 + u.id });
              if (u.pos <= 3) u.buffs.set(1701, { src: foes[2], left: 3, duration: 3, autoId: 200000 + u.id });
            }
          } }) },
    { name: 'yinping-torn-counters', viewport: { width: 390, height: 844 },
      record: generate([205160, 205010, 205030, 205040, 205060, 305030],
        [305010, 105010, 405010, 305020, 105060, 305140], { wake: 1, damageScale: 2,
          prepare(ours, foes) {
            for (const u of ours) u.hp = Math.round(u.hp_max * .2);
            for (const u of foes) u.buffs.set(2551, { left: 2, duration: 2, src: ours[0], autoId: 900 + u.id });
          } }) },
    { name: 'awakened-heal-control', viewport: { width: 390, height: 844 },
      record: generate([105020, 105050, 205030, 205060, 305030, 205040],
        [205160, 105010, 405010, 305020, 105060, 305140], { wake: 1, damageScale: 3,
          prepare(ours) { for (const u of ours) u.hp = Math.round(u.hp_max * .1); } }) },
    { name: 'father-dot-expiry', viewport: { width: 390, height: 844 },
      record: generate([205130, 405150, 405030, 105010, 305030, 405040],
        [305030, 506010, 506020, 405040, 105060, 305140], { wake: 1, damageScale: 1, ourHp: { '1': 1 },
          prepare(ours, foes) {
            ours[0].speed = 1000000;
            ours[0].buffs.set(801, { left: 3, duration: 3, src: foes[0], autoId: 888 });
            for (const u of foes) u.buffs.set(1701, { left: 20, duration: 20, src: ours[1], autoId: 900 + u.id });
          } }) },
    { name: 'maze-guardian-shields', viewport: { width: 390, height: 844 },
      record: generate([105050, 205010, 305010, 405010, 305030, 205030],
        [305030, 506010, 506020, 405040, 105060, 305140], { ourHp: { '1': 1, '2': 1 }, weaponLev: 100,
          relics: { '1261': 1, '1452': 1, '1073': 1, '1293': 1, '1323': 1, '1372': 1, '1382': 1 } }) },
    { name: 'maze-poison-chain', viewport: { width: 390, height: 844 },
      record: generate([105010, 205010, 305010, 405010, 305030, 205030],
        [305030, 506010, 506020, 405040, 105060, 305140], { damageScale: 1,
          relics: { '1231': 1, '1241': 1, '1251': 1, '1342': 1, '1352': 1, '1362': 1, '1442': 1 } }) },
    { name: 'desktop-talents', viewport: { width: 900, height: 1000 },
      record: generate([105060, 105050, 105040, 105010, 105020, 105030], [105010, 105030, 105060, 105050, 205040, 305020]) },
    { name: 'mobile-healing', viewport: { width: 390, height: 844 },
      record: generate([405040, 305030, 205040, 205010, 305020, 205050], [105030, 105010, 305020, 405080, 105060, 105050]) },
    { name: 'mobile-shields-multiround', viewport: { width: 390, height: 844 },
      record: generate([305040, 305140, 405130, 105060, 105050, 305030],
        [305040, 305070, 105060, 305020, 405080, 105010], { weaponLev: 100 }) },
    { name: 'weapon-followups', viewport: { width: 900, height: 1000 },
      record: generate([105140, 205100, 405030, 305030, 305160, 305100],
        [305030, 506010, 506020, 405040, 105060, 305140], { weaponLev: 25 }) },
    { name: 'cooperation-critical-events', viewport: { width: 390, height: 844 },
      record: generate([105160, 105020, 105030, 105040, 205150, 205080],
        [305030, 506010, 506020, 405040, 105060, 305140], { weaponLev: 25 }) },
    { name: 'death-revival-events', viewport: { width: 390, height: 844 },
      record: generate([305060, 405030, 405150, 405120, 405040, 405010],
        [305030, 506010, 506020, 405040, 105060, 305140], { weaponLev: 25, wake: 1, ourHp: { '1': 1, '2': 1 } }) },
    { name: 'demon-mechanisms', viewport: { width: 390, height: 844 },
      record: generate([506010, 506020, 305050, 305140, 105130, 105010],
        [305030, 506010, 506020, 405040, 105060, 305140], { weaponLev: 100 }) },
    { name: 'father-protection', viewport: { width: 390, height: 844 },
      record: generate([205130, 405030, 305060, 105010, 305030, 405040],
        [305030, 506010, 506020, 405040, 105060, 305140], { wake: 1, ourHp: { '1': 1 } }) },
    { name: 'awake-reactivation', viewport: { width: 390, height: 844 },
      record: generate([305050, 305160, 305030, 105160, 205150, 506020],
        [305030, 506010, 506020, 405040, 105060, 305140], { wake: 1, weaponLev: 25 }) },
  ];
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  try {
    for (const fixture of fixtures) {
      if (process.env.BATTLE_CASES && !process.env.BATTLE_CASES.split(',').includes(fixture.name)) continue;


      if(fixture.name.startsWith('rune-trigger-')){
        const name=fixture.name.slice('rune-trigger-'.length),r=fixture.record,stats=r.hero_stat.find(s=>s.group===1&&s.id>0),plays=r.round_list.flatMap(r=>r.skill_action_list.flatMap(a=>a.skill_play_list));
        if(name==='guard'){assert.equal(r.our_hp_left[1],497999);assert.equal(stats.total_dmg,3900);}
        if(name==='recovery')assert.equal(stats.total_heal,1100000);
        if(name==='strike'){assert.equal(r.foe_hp_left[90000],0);assert.equal(recordExpectations.get(r).find(s=>s.group===2).shield,0);}
        if(name==='revive'){assert.equal(r.foe_hp_left[90000],200000);assert.ok(plays.some(p=>p.target_group===2&&p.target_change_effs.some(e=>e.key===13&&e.val===200000)));}
        if(name==='stacks'){assert.equal(r.hero_stat.filter(s=>s.group===1&&s.id>0&&s.is_die).length,2);assert.equal(stats.total_dmg,1200);}
        if(name.startsWith('natural')){if(name==='natural-life')assert.equal(r.our_hp_left[3],999000);assert.ok(plays.some(p=>p.self_group===1&&p.self_id===3&&p.skill_id===1050102));assert.equal(recordExpectations.get(r).find(s=>s.group===1).anger,0);}
        if(name==='revenge')assert.equal(stats.total_dmg,400001);
        if(name==='death'||name==='death-revive'){assert.equal(r.our_hp_left[1],0);assert.equal(recordExpectations.get(r).find(s=>s.group===1&&s.id===1).shield,0);if(name==='death')assert.equal(r.foe_hp_left[90000],0);}
      }
      if(fixture.name.startsWith('rune-passive-')){
        const name=fixture.name.slice('rune-passive-'.length),r=fixture.record;
        const damage=(round,group=1)=>r.round_list[round-1].skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===group&&p.self_id===(group===1?1:90000)&&p.target_group!==group&&p.skill_id>0)
          .flatMap(p=>p.target_change_effs).filter(e=>[2,3].includes(e.key)&&e.val<0).reduce((n,e)=>n-e.val,0);
        if(name==='crowd')assert.equal(damage(1),1150);
        if(name==='critical')assert.equal(damage(1),1600);
        if(name==='resist')assert.ok(!r.round_list[0].buff_action_list.some(a=>a.buff_play_list.some(p=>p.target_group===1&&p.buff_id===101&&p.action_type===1)));
        if(name==='healing')assert.equal(r.hero_stat.find(s=>s.group===1&&s.id===1).total_heal,1150);
        if(name==='hit')assert.equal(damage(1),1000);
        if(name==='anger')assert.equal(recordExpectations.get(r).find(u=>u.group===1).anger,5);
        if(name==='round-damage')assert.deepEqual([1,2,3].map(n=>damage(n)),[1000,1150,1150]);
        if(name==='round-cut')assert.deepEqual([1,2,3].map(n=>damage(n,2)),[1000,850,850]);
        if(name==='opening-anger')assert.equal(recordExpectations.get(r).find(u=>u.group===1).anger,13);
        if(name==='life-defense')assert.equal(damage(1,2),1050);
        if(name==='round-heal')assert.equal(r.hero_stat.find(s=>s.group===1&&s.id===1).total_heal,80000);
        if(name==='barrier')assert.equal(damage(1,2),1300);
      }
      if(fixture.name.startsWith('soulbook-')){
        const plays=fixture.record.round_list.flatMap(r=>r.skill_action_list.flatMap(a=>a.skill_play_list));
        const buffs=fixture.record.round_list.flatMap(r=>r.buff_action_list.flatMap(a=>a.buff_play_list));
        if(fixture.name==='soulbook-natural-hp')for(const hp of Object.values(fixture.record.foe_hp_left))assert.equal(hp,955000);
        if(fixture.name==='soulbook-death'){
          assert.equal(fixture.record.our_hp_left[1],0);
          assert.equal(plays.filter(p=>p.target_group===1&&p.target_change_effs.some(e=>e.key===5&&e.val===150000)).length,2);
        }
        if(['soulbook-retaliatory','soulbook-skill-barrier','soulbook-death'].includes(fixture.name))assert.ok(buffs.some(p=>p.buff_id===1001&&p.action_type===1&&p.target_change_effs.some(e=>e.key===44&&e.val>0)),'Missing actual book barrier');
        if(fixture.name==='soulbook-skill-strike')assert.equal(plays.filter(p=>p.self_group===1&&p.skill_id===0&&p.target_change_effs.some(e=>e.key===5&&e.val===-400)).length,4);
      }
      await fs.writeFile(path.join(output, fixture.name + '-record.json'), JSON.stringify(fixture.record, null, 2));
      if(fixture.name.startsWith('pvp-attrs-')) {
        const hits=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===1&&p.target_group===2&&p.skill_id>0)
          .flatMap(p=>p.target_change_effs).filter(e=>e.key===2||e.key===3).map(e=>-e.val);
        assert.deepEqual(hits,[fixture.choice.damage]);
        assert.equal(fixture.record.foe_hp_left['90000'],1000000-fixture.choice.damage+(fixture.choice.shield??0));
        assert.equal(fixture.record.our_hp_left['1'],fixture.choice.pvp?999002:999000);
      }
      if(fixture.name.startsWith('realm-attrs-')) {
        const hits=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===1&&p.target_group===2&&p.skill_id>0)
          .flatMap(p=>p.target_change_effs).filter(e=>e.key===2||e.key===3).map(e=>-e.val);
        assert.deepEqual(hits,[fixture.choice.damage]);
        assert.equal(fixture.record.foe_hp_left['90000'],1000000-fixture.choice.damage+(fixture.choice.shield??0));
        assert.equal(fixture.record.our_hp_left['1'],999000);
      }
      if(fixture.name.startsWith('rune-equipped-')) {
        const baseline=heroAttrs(data,{...createHero(105010,1,100,10),stage:5},data.record('hero_data','heroBase',105010));
        const expected=[29,30].map(key=>Math.round(1000*(1-Math.ceil(baseline.get(key)*(1+fixture.choice.pct))*.0001)));
        const hits=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===2&&p.target_group===1&&p.target_id===1&&p.skill_id>0)
          .flatMap(p=>p.target_change_effs).filter(e=>e.key===2||e.key===3).map(e=>-e.val);
        assert.deepEqual(hits,expected);assert.equal(fixture.record.our_hp_left['1'],1000000-expected[0]-expected[1]);
      }
      if(fixture.name.startsWith('talent-attribute-damage-')) {
        assert.equal(fixture.record.hero_stat.find(u=>u.group===1&&u.id===1).total_dmg,fixture.wake?1480:1300);
        assert.equal(fixture.record.hero_stat.find(u=>u.group===1&&u.id===2).total_dmg,1500);
      }
      if(fixture.name.startsWith('talent-attribute-heal-')) {
        assert.equal(fixture.record.our_hp_left['1'],!fixture.choice.skill?500000:fixture.choice.wake?501400:501250);
        assert.equal(fixture.record.our_hp_left['2'],!fixture.choice.skill?401500:fixture.choice.wake?402520:401875);
      }
      if(fixture.name.startsWith('caoren-original-')) {
        const plays=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list).filter(p=>p.self_group===1&&p.skill_id>0);
        assert.deepEqual(plays.map(p=>p.target_id),fixture.skill?[90000,90001]:[90000]);
        assert.equal(fixture.record.hero_stat.find(u=>u.group===1&&u.id===1).total_dmg,fixture.skill?4460:950);
      }
      if(fixture.name==='ordinary-silk-death-recast-observers') {
        assert.equal(fixture.record.our_hp_left['1'],996700);
        assert.equal(recordExpectations.get(fixture.record).find(u=>u.group===1&&u.id===1).anger,1);
        assert.equal(fixture.record.round_list[0].buff_action_list.flatMap(a=>a.buff_play_list).filter(p=>p.buff_id===2501)
          .flatMap(p=>p.target_change_effs).filter(e=>e.key===27&&e.val===-2100).length,1);
      }
      if(fixture.name==='ordinary-silk-death-recast-fatigue-lethal') {
        assert.equal(fixture.record.our_hp_left['1'],0);assert.equal(fixture.record.foe_hp_left['90001'],1000000);
        assert.equal(fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list).filter(p=>p.self_group===1&&p.skill_id===4051502).length,1);
      }
      if(fixture.name==='ordinary-silk-torn-counter-once') {
        assert.equal(fixture.record.hero_stat.find(u=>u.group===1&&u.id===1).total_dmg,2500);
        assert.equal(fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list).filter(p=>p.self_group===1&&p.target_group===2&&!p.skill_id)
          .flatMap(p=>p.target_change_effs).filter(e=>e.key===5&&e.val===-500).length,1);
      }
      if(fixture.name==='ordinary-silk-split-real-death-recast') {
        const counts=fixture.record.round_list.map(r=>r.skill_action_list.flatMap(a=>a.skill_play_list).filter(p=>p.self_group===1&&p.skill_id===4051502).length);
        assert.deepEqual(counts,[1,3,1]);
      }
      if(fixture.name.startsWith('ordinary-silk-weak-repeated-')) {
        const round=fixture.record.round_list[0],grants=round.buff_action_list.flatMap(a=>a.buff_play_list).filter(p=>p.buff_id===10971&&p.action_type===1);
        assert.deepEqual(grants.map(p=>p.stack),fixture.choice.stacks);
        assert.deepEqual(round.skill_action_list.flatMap(a=>a.skill_play_list).filter(p=>p.self_group===2&&p.skill_id>0)
          .flatMap(p=>p.target_change_effs).filter(e=>e.key===2).map(e=>e.val),fixture.choice.damage);
        assert.equal(recordExpectations.get(fixture.record).find(u=>u.group===1).silkRolls,2);
      }
      if(fixture.name==='ordinary-silk-death-stacks-four-cap') {
        assert.equal(fixture.record.hero_stat.find(u=>u.group===1&&u.id===1).total_dmg,2600);
        assert.equal(fixture.record.hero_stat.filter(u=>u.group===1&&u.id>0&&u.is_die===1).length,5);
      }
      if(fixture.name==='ordinary-silk-living-team-direct')assert.equal(fixture.record.hero_stat.find(u=>u.group===1&&u.id===1).total_dmg,1075);
      if(fixture.name.startsWith('ordinary-silk-kill-critical-')) {
        const hits=round=>fixture.record.round_list[round-1].skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===1&&p.skill_id>0).flatMap(p=>p.target_change_effs).filter(e=>e.key===2||e.key===3);
        assert.deepEqual(hits(2),fixture.rekill?[{key:3,val:-1200},{key:3,val:-1500}]:[{key:3,val:-1500}]);
        if(!fixture.rekill)assert.deepEqual(hits(3),[{key:2,val:-1000}]);
      }
      if(fixture.name==='ordinary-silk-fatigue-repeated-actions') {
        const ticks=fixture.record.round_list[0].buff_action_list.flatMap(a=>a.buff_play_list)
          .filter(p=>p.buff_id===2501&&p.action_type===2).flatMap(p=>p.target_change_effs).filter(e=>e.key===27);
        assert.deepEqual(ticks.map(e=>e.val),[-2100,-2100]);
      }
      if(fixture.name.startsWith('ordinary-silk-sleep-')) {
        const round=fixture.record.round_list[0],buffs=round.buff_action_list.flatMap(a=>a.buff_play_list);
        assert.equal(buffs.filter(p=>p.buff_id===fixture.bid&&p.action_type===1).length,1);
        assert.equal(buffs.filter(p=>p.buff_id===10901&&p.action_type===0).length,fixture.protectedSleep?0:1);
        assert.equal(round.skill_action_list.some(a=>a.skill_play_list.some(p=>p.self_group===2&&p.self_id===90000&&p.skill_id>0)),!fixture.protectedSleep);
      }
      if(fixture.name==='ordinary-silk-cut-shield-fourth-round') {
        for(const round of fixture.record.round_list)assert.equal(round.skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===1&&p.target_group===1&&!p.skill_id).flatMap(p=>p.target_change_effs)
          .filter(e=>e.key===4&&e.val===1).length,round.round===4?3:0);
        assert.deepEqual(recordExpectations.get(fixture.record).filter(u=>u.group===1).map(u=>u.anger),[5,1,1]);
      }
      if(fixture.name.startsWith('ordinary-silk-skill-ignore-invincible-')) {
        assert.equal(fixture.record.foe_hp_left['90000'],fixture.bid===703?1000000:999000);
        assert.equal(recordExpectations.get(fixture.record).find(u=>u.group===1&&u.id===1).anger,2);
        assert.equal(fixture.record.hero_stat.find(u=>u.group===1&&u.id===2).total_dmg,0);
      }
      if(fixture.name.startsWith('ordinary-silk-stealth-cleanse-')) {
        const round=fixture.record.round_list[0],buffs=round.buff_action_list.flatMap(a=>a.buff_play_list);
        assert.equal(buffs.filter(p=>p.buff_id===2401&&p.action_type===1).length,fixture.success?1:0);
        assert.equal(buffs.filter(p=>[501,101,601,1901,201,801].includes(p.buff_id)&&p.action_type===0).length,fixture.success?6:0);
        assert.equal(round.skill_action_list.some(a=>a.skill_play_list.some(p=>p.self_group===1&&p.self_id===(fixture.success?2:20)&&p.skill_id>0)),fixture.success);
      }
      if(fixture.name==='ordinary-silk-gender-female-confusion') {
        const buffs=fixture.record.round_list[0].buff_action_list.flatMap(a=>a.buff_play_list);
        assert.equal(buffs.filter(p=>p.buff_id===1901&&p.action_type===1&&p.target_id===90000).length,1);
      }
      if(fixture.name==='ordinary-silk-gender-female-reactivation')assert.equal(fixture.record.round_list[0].skill_action_list
        .filter(a=>a.skill_play_list.some(p=>p.self_group===1&&p.skill_id===3051402)).length,2);
      if(fixture.name==='ordinary-silk-gender-male-damage') {
        const hits=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list).filter(p=>p.self_group===1&&p.skill_id>0)
          .flatMap(p=>p.target_change_effs).filter(e=>e.key===2).map(e=>e.val);
        assert.deepEqual(hits,[-1360,-1360]);
      }
      if(fixture.name==='ordinary-silk-target-count-3'||fixture.name==='ordinary-silk-target-count-4') {
        const count=fixture.name.endsWith('3')?3:4,stats=fixture.record.hero_stat.filter(u=>u.group===1);
        assert.equal(stats.find(u=>u.id===1).total_dmg,count===3?303000:4720);
        assert.equal(stats.find(u=>u.id===2).total_heal,count===3?150000:0);
      }
      if(fixture.name==='ordinary-silk-target-count-victory-healing')assert.equal(fixture.record.our_hp_left['1'],650000);
      if(fixture.name==='ordinary-silk-linked-action-repeat') {
        const changes=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===1&&p.target_group===2&&!p.skill_id).flatMap(p=>p.target_change_effs);
        assert.equal(changes.filter(e=>e.key===4&&e.val===-1).length,2);
        assert.equal(recordExpectations.get(fixture.record).find(u=>u.group===2).anger,0);
      }
      if(fixture.name.startsWith('ordinary-silk-linked-shield-')||fixture.name.startsWith('ordinary-silk-linked-guardian-')) {
        const guardian=fixture.name.includes('-guardian-'),bid=guardian?40050:701;
        const grants=fixture.record.round_list[0].buff_action_list.flatMap(a=>a.buff_play_list).filter(p=>p.buff_id===bid&&p.action_type===1);
        assert.equal(grants.length,fixture.blocked?0:1);assert.equal(recordExpectations.get(fixture.record).find(u=>u.group===1).silkRolls,1);
        if(guardian)assert.equal(fixture.record.foe_hp_left['90000'],fixture.blocked?0:1);
      }
      if(fixture.name.startsWith('ordinary-silk-execution-')) {
        assert.equal(fixture.record.hero_stat.find(u=>u.group===2&&u.id===90000).is_die,fixture.banned?1:0);
        assert.equal(fixture.record.foe_hp_left['90000'],fixture.banned?0:501000);
        const revived=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list)
          .some(p=>p.target_id===90000&&p.target_group===2&&p.target_change_effs.some(e=>e.key===13&&e.val===500000));
        assert.equal(revived,!fixture.banned);
      }
      if(fixture.name==='ordinary-silk-abnormal-area-rounds') {
        for(const round of fixture.record.round_list){const effs=round.skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===1&&!p.skill_id&&p.target_group===2).flatMap(p=>p.target_change_effs);
          assert.equal(effs.filter(e=>e.key===4&&e.val===-1).length,2);assert.equal(effs.filter(e=>e.key===5&&e.val===-90000).length,2);}
      }
      if(fixture.name==='ordinary-silk-abnormal-new-poison') {
        for(const [i,damage]of[30000,180000].entries())assert.equal(fixture.record.round_list[i].skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===1&&!p.skill_id&&p.target_group===2).flatMap(p=>p.target_change_effs).filter(e=>e.key===5&&e.val===-damage).length,1);
      }
      if(fixture.name==='ordinary-silk-abnormal-indirect-kill') {
        assert.equal(recordExpectations.get(fixture.record).find(u=>u.group===1).anger,0);
        assert.equal(fixture.record.round_list[0].skill_action_list.filter(a=>a.skill_play_list.some(p=>p.self_group===1&&p.skill_id>0)).length,1);
        assert.equal(fixture.record.hero_stat.find(u=>u.group===2&&u.id===90000).is_die,1);
      }
      if(fixture.name==='ordinary-silk-lowest-barrier-healing') {
        const grants=fixture.record.round_list[0].buff_action_list.flatMap(a=>a.buff_play_list).filter(p=>p.buff_id===1001&&p.action_type===1);
        assert.deepEqual(grants.map(p=>p.target_id).sort(),[2,3,4]);
        for(const p of grants)assert.ok(p.target_change_effs.some(e=>e.key===44&&e.val===80000));
      }
      if(fixture.name==='ordinary-silk-action-cut-anger-barrier') {
        const first=fixture.record.round_list[0],plays=first.skill_action_list.flatMap(a=>a.skill_play_list);
        assert.ok(plays.some(p=>p.self_group===2&&p.target_id===1&&p.target_change_effs.some(e=>e.key===2&&e.val===-760)));
        // Ordinary key-2 hits let the native client consume the barrier itself.
        assert.ok(plays.some(p=>p.self_group===2&&p.target_id===1&&p.target_change_effs.some(e=>e.key===2&&e.val===-880)));
        assert.equal(recordExpectations.get(fixture.record).find(u=>u.group===1&&u.id===1).shield,77480);
        assert.deepEqual(first.buff_action_list.flatMap(a=>a.buff_play_list).filter(p=>p.buff_id===1001&&p.action_type===1).map(p=>p.target_id),[1,2]);
      }
      if(fixture.name==='ordinary-silk-death-strike-decay') {
        const hits=round=>fixture.record.round_list[round-1].skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===1&&p.target_id===90000&&!p.skill_id).flatMap(p=>p.target_change_effs).filter(e=>e.key===5&&e.val<0).map(e=>e.val);
        assert.deepEqual(hits(1),[-500000,-250000]);assert.deepEqual(hits(2),[-500000]);
      }
      if(fixture.name==='ordinary-silk-all-drain-direct-indirect') {
        assert.equal(fixture.record.hero_stat.find(u=>u.group===1).total_heal,4260);
        const heals=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===1&&p.target_group===1).flatMap(p=>p.target_change_effs).filter(e=>e.key===5&&e.val>0).map(e=>e.val);
        assert.deepEqual(heals,[480,3780]);
      }
      if(fixture.name==='ordinary-silk-all-drain-dot-reflection') {
        for(const [id,heal]of[[1,920],[2,432],[3,900]]) assert.equal(fixture.record.hero_stat.find(u=>u.group===1&&u.id===id).total_heal,heal);
      }
      if(fixture.name==='ordinary-silk-all-drain-no-trait-pursuit') {
        const unit=fixture.record.hero_stat.find(u=>u.group===1);
        assert.equal(unit.total_dmg,1500);assert.equal(unit.total_heal,90);
        assert.equal(fixture.record.hero_stat.filter(u=>u.group===2&&u.is_die).length,2);
      }
      if(fixture.name==='ordinary-silk-sharing-cut-shield') {
        const round=fixture.record.round_list[0],plays=round.skill_action_list.flatMap(a=>a.skill_play_list);
        assert.equal(round.buff_action_list.flatMap(a=>a.buff_play_list).filter(p=>p.buff_id===304&&p.action_type===1).length,3);
        assert.equal(plays.filter(p=>p.self_group===2&&p.skill_id===0&&p.target_group===1&&p.target_change_effs.some(e=>e.key===5&&e.val<0)).length,2);
      }
      if(fixture.name==='ordinary-silk-loot-kill-pursuit') {
        const plays=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list);
        assert.equal(plays.filter(p=>p.self_group===1&&p.skill_id>0).length,2);
        assert.ok(plays.some(p=>p.self_group===1&&p.target_id===90000&&p.target_change_effs.some(e=>e.key===4&&e.val===-7)));
        assert.equal(recordExpectations.get(fixture.record).find(u=>u.group===1).anger,8);
        assert.equal(fixture.record.hero_stat.filter(u=>u.group===2&&u.is_die).length,2);
      }
      if(fixture.name==='ordinary-silk-poison-fire-prohibitions') {
        const buffs=round=>fixture.record.round_list[round-1].buff_action_list.flatMap(a=>a.buff_play_list);
        const heals=round=>fixture.record.round_list[round-1].skill_action_list.flatMap(a=>a.skill_play_list)
          .filter(p=>p.self_group===2&&p.self_id===90001&&p.target_id===90000).flatMap(p=>p.target_change_effs).filter(e=>e.key===5&&e.val>0);
        assert.equal(heals(1).length,0);assert.equal(heals(2).length,1);
        assert.equal(buffs(1).filter(p=>p.buff_id===702&&p.target_id===90000&&p.action_type===1).length,0);
        assert.equal(buffs(2).filter(p=>p.buff_id===702&&p.target_id===90000&&p.action_type===1).length,1);
      }
      if (fixture.name === 'ordinary-silk-charged-critical-priority') {
        const first = fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list);
        const second = fixture.record.round_list[1].skill_action_list.flatMap(a=>a.skill_play_list);
        assert.ok(first.some(p=>p.self_group===1&&p.self_id===1&&p.skill_id===1050101&&p.target_change_effs.some(e=>e.key===3)));
        assert.ok(first.some(p=>p.self_group===1&&p.self_id===2&&p.target_id===90001&&p.skill_id>0));
        assert.ok(second.some(p=>p.self_group===1&&p.self_id===1&&p.skill_id===1050102&&p.self_change_effs.some(e=>e.val===-8)&&
          p.target_change_effs.some(e=>e.key===2&&e.val===-1600)));
      }
      if (fixture.name === 'ordinary-silk-surplus-opening-control') {
        const first = fixture.record.round_list[0], buffs = first.buff_action_list.flatMap(a=>a.buff_play_list);
        assert.ok(first.skill_action_list.flatMap(a=>a.skill_play_list).some(p=>p.self_group===1&&p.self_id===1&&p.target_change_effs.some(e=>e.key===2&&e.val===-1180)));
        assert.ok(buffs.some(p=>p.buff_id===10501&&p.target_group===1&&p.target_id===3&&p.action_type===1));
        assert.deepEqual(buffs.filter(p=>p.buff_id===101&&p.target_group===1&&p.action_type===1).map(p=>p.target_id).sort(),[1,2]);
        assert.ok(fixture.record.round_list[1].buff_action_list.flatMap(a=>a.buff_play_list).some(p=>p.buff_id===101&&p.target_group===1&&p.target_id===3&&p.action_type===1));
      }
      if (fixture.name === 'ordinary-silk-dispel-lowest-three') {
        const round = fixture.record.round_list[0], plays = round.skill_action_list.flatMap(a=>a.skill_play_list);
        for(const [id,amount]of[[1,1250],[2,2120],[3,1570],[4,1570]]) assert.ok(plays.some(p=>p.self_group===1&&p.self_id===1&&p.target_id===id&&p.target_change_effs.some(e=>e.key===5&&e.val===amount)));
        assert.ok(plays.some(p=>p.self_group===1&&p.self_id===2&&p.target_change_effs.some(e=>e.key===2&&e.val===0)));
        assert.ok(plays.some(p=>p.self_group===1&&p.self_id===3&&p.target_change_effs.some(e=>e.key===2&&e.val===-1000)));
        assert.ok(round.buff_action_list.flatMap(a=>a.buff_play_list).some(p=>p.buff_id===701&&p.action_type===0));
      }
      if (fixture.name === 'ordinary-silk-healing-drain') {
        const plays = fixture.record.round_list[0].skill_action_list.flatMap(a => a.skill_play_list);
        for (const [id,amount] of [[1,1250],[2,1800]]) assert.ok(plays.some(p => p.self_group === 1 && p.self_id === 1 &&
          p.target_id === id && p.target_change_effs.some(e => e.key === 5 && e.val === amount)));
        assert.ok(plays.some(p => p.self_group === 1 && p.self_id === 2 && p.target_group === 1 && p.target_change_effs.some(e => e.key === 5 && e.val === 480)));
        assert.equal(fixture.record.round_list[0].buff_action_list.flatMap(a => a.buff_play_list).filter(p => p.buff_id === 307 && p.action_type === 1).length, 2);
      }
      if (fixture.name === 'ordinary-silk-poison-fire') {
        const buffs = fixture.record.round_list.flatMap(r => r.buff_action_list.flatMap(a => a.buff_play_list));
        for (const [bid,damage] of [[201,1040],[801,130]]) {
          assert.ok(buffs.some(p => p.buff_id === bid && p.action_type === 1 && p.duration === 3));
          assert.equal(buffs.filter(p => p.buff_id === bid && p.target_change_effs.some(e => e.key === 27 && e.val === -damage)).length, 3);
        }
      }
      if (fixture.name === 'ordinary-silk-reflect-kill-anger') {
        const plays = fixture.record.round_list[0].skill_action_list.flatMap(a => a.skill_play_list);
        assert.ok(plays.some(p => !p.skill_id && p.target_group === 2 && p.target_id === 90000 && p.target_change_effs.some(e => e.key === 5 && e.val === -500)));
        assert.ok(plays.some(p => !p.skill_id && p.target_group === 1 && p.target_id === 2 && p.target_change_effs.some(e => e.key === 4 && e.val === 1)));
        assert.equal(fixture.record.hero_stat.find(s => s.id === 90001 && s.group === 2).is_die, 1);
      }
      if (fixture.name === 'ordinary-silk-status-chance-resistance') {
        const buffs = fixture.record.round_list[0].buff_action_list.flatMap(a => a.buff_play_list);
        for (const bid of [601,101,201]) assert.ok(buffs.some(p => p.caster_group === 1 && p.buff_id === bid && p.action_type === 1), 'Missing status ' + bid);
      }
      if (fixture.name === 'ordinary-silk-share-barrier') {
        assert.equal(fixture.record.our_hp_left[1], 940000);
        assert.equal(fixture.record.our_hp_left[2], 460000);
        const transfers = fixture.record.round_list[0].skill_action_list.flatMap(a => a.skill_play_list)
          .filter(p => !p.skill_id && p.self_group === 2 && p.target_id === 1).flatMap(p => p.target_change_effs);
        assert.deepEqual(transfers.filter(e => e.key === 44).map(e => e.val), [-120000,-120000,-60000]);
        assert.deepEqual(transfers.filter(e => e.key === 5 && e.val < 0).map(e => e.val), [-60000]);
      }
      if (fixture.name === 'ordinary-silk-threshold-share') {
        const plays = fixture.record.round_list[0].skill_action_list.flatMap(a => a.skill_play_list);
        assert.deepEqual(plays.filter(p => p.self_group === 2 && p.target_id === 1 && p.skill_id > 0)
          .flatMap(p => p.target_change_effs).filter(e => e.key === 2).map(e => e.val), [-300000,-300000,-1]);
        assert.deepEqual(plays.filter(p => p.self_group === 2 && p.target_id === 1 && !p.skill_id)
          .flatMap(p => p.target_change_effs).filter(e => e.key === 5 && e.val < 0).map(e => e.val), [-120000]);
        assert.deepEqual(plays.filter(p => p.self_group === 2 && p.target_id === 2 && p.skill_id > 0)
          .flatMap(p => p.target_change_effs).filter(e => e.key === 2).map(e => e.val), [-180000]);
      }
      if (fixture.name === 'ordinary-silk-barrier-reactivate') {
        const round = fixture.record.round_list[0];
        const grants = round.buff_action_list.filter(a => a.buff_play_list.some(p => p.buff_id === 1001 && p.caster_group === 1));
        assert.equal(grants.length, 6, 'Both enemy area attacks must grant team barriers');
        assert.ok(grants.flatMap(a => a.buff_play_list).some(p => p.target_id === 1 && p.target_change_effs.some(e => e.key === 44 && e.val === 150000)));
        assert.ok(fixture.record.round_list.some(r => r.skill_action_list.filter(a =>
          a.skill_play_list.some(p => p.self_group === 1 && p.self_id === 2 && p.skill_id > 0)).length > 1), 'Missing actual silk reactivation');
      }
      if (fixture.name === 'silk-shield-healing-status') {
        const actions = fixture.record.round_list[0].skill_action_list;
        const shieldBreak = actions.find(a => a.skill_play_list.some(p => p.self_group === 1 && p.self_id === 1 &&
          p.target_change_effs.some(e => e.key === 44 && e.val === -200000)));
        const cast = actions.find(a => a.skill_play_list.some(p => p.self_group === 1 && p.self_id === 1 && p.skill_id > 0));
        assert.ok(shieldBreak && cast && shieldBreak.order < cast.order, 'Missing pre-skill silk barrier removal');
        assert.ok(actions.some(a => a.skill_play_list.some(p => !p.skill_id && p.target_group === 1 && p.target_id === 1 &&
          p.target_change_effs.some(e => e.key === 5 && e.val === 200000))), 'Missing actual round-end silk healing');
        assert.ok(fixture.record.round_list[0].buff_action_list.some(a => a.buff_play_list.some(p =>
          p.buff_id === 601 && p.action_type === 1 && p.caster_group === 1)), 'Missing actual silence application');
      }
      if (fixture.name === 'silk-death-revival') {
        const plays = fixture.record.round_list.flatMap(r => r.skill_action_list.flatMap(a => a.skill_play_list));
        assert.ok(plays.some(p => p.target_group === 1 && p.target_id === 1 && p.target_change_effs.some(e => e.key === 11)),
          'Missing actual revival for silk wielder');
        assert.ok(fixture.record.round_list[1].skill_action_list.some(a => a.skill_play_list.some(p =>
          p.target_group === 1 && p.target_id === 1 && p.target_change_effs.some(e => e.key === 1))), 'Missing post-revival silk evasion');
      }
      if(fixture.name==='sunluban-exile-female-support'){
        const buffs=fixture.record.round_list[0].buff_action_list.flatMap(a=>a.buff_play_list);
        assert.deepEqual(buffs.filter(p=>p.caster_group===1&&p.caster_id===1&&p.buff_id===1513&&p.action_type===1).map(p=>p.target_id).sort(),[3,4]);
        assert.ok(!buffs.some(p=>p.target_group===1&&p.target_id===2&&p.buff_id===101&&p.action_type===0),'Sun Luban cleansed the exiled ally');
      }
      if(fixture.name==='support-exile-buff-selection'){
        const buffs=fixture.record.round_list[0].buff_action_list.flatMap(a=>a.buff_play_list);
        for(const [group,id]of[[1,5],[2,90004]]){
          assert.ok(!buffs.some(p=>p.target_group===group&&p.target_id===id&&p.action_type===1&&[909,702,309,1513,10501].includes(p.buff_id)),'Support attached a new ally buff to exile');
          for(const bid of[909,702,309])assert.ok(buffs.some(p=>p.target_group===group&&p.buff_id===bid&&p.action_type===1),'Missing actual eligible ally support buff '+bid);
        }
      }
      if(fixture.name==='healer-exile-target-selection'){
        const round=fixture.record.round_list[0];
        for(const [group,id]of[[1,5],[2,90004]]){
          assert.ok(!round.skill_action_list.flatMap(a=>a.skill_play_list).some(p=>p.target_group===group&&p.target_id===id&&p.skill_id>0),'Healer selected the exiled ally');
          assert.ok(!round.buff_action_list.flatMap(a=>a.buff_play_list).some(p=>p.target_group===group&&p.target_id===id&&p.action_type===1&&[401,402,403,404,10501].includes(p.buff_id)),'Healer attached HOT or control shield to exile');
        }
        assert.ok(round.skill_action_list.flatMap(a=>a.skill_play_list).some(p=>p.self_group===1&&p.skill_id===2050602&&p.target_group===1&&p.target_change_effs.some(e=>e.key===5&&e.val>0)),'Missing actual eligible damage-drain healing');
      }
      if(fixture.name==='healer-zero-effective-actions')for(const [i,round]of fixture.record.round_list.entries())for(const group of[1,2]){
        const plays=round.skill_action_list.flatMap(a=>a.skill_play_list).filter(p=>p.self_group===group);
        for(const hero of[205030,305030,405030])assert.ok(plays.some(p=>p.skill_id===hero*10+(i===2?2:1)),'Suppressed healing lost a real cast or anger cycle');
        assert.ok(plays.every(p=>p.target_change_effs.every(e=>e.key!==5||e.val<=0)),'Fully suppressed healing restored health');
      }
      if(fixture.name.startsWith('sunquan-awake-link-')){
        const burning=fixture.name.endsWith('-burning'),round=fixture.record.round_list[0];
        const attacks=round.skill_action_list.flatMap(a=>a.skill_play_list).filter(p=>p.self_group===1&&[3050701,3050702].includes(p.skill_id)&&p.target_id===90000);
        assert.ok(attacks.some(p=>p.skill_id===3050702)&&attacks.some(p=>p.skill_id===3050701),'Missing real skill and traitless normal follow');
        const expected=attacks.reduce((s,p)=>{const damage=-p.target_change_effs.find(e=>[2,3].includes(e.key)).val;
          return s+2*Math.round(damage*.8*(burning && p.skill_id===3050702 ? .5 : 1)/2);},0);
        const loss=round.buff_action_list.flatMap(a=>a.buff_play_list).filter(p=>p.buff_id===1701&&p.action_type===2)
          .flatMap(p=>p.target_change_effs).filter(e=>[5,27].includes(e.key)).reduce((s,e)=>s-e.val,0);
        assert.equal(loss,expected,'Sun Quan applied burning skill link reduction to the wrong hit');
      }
      if(fixture.name==='liubei-awake-normal-anger-cycle')for(const [i,round] of fixture.record.round_list.entries())for(const group of [1,2]){
        const plays=round.skill_action_list.flatMap(a=>a.skill_play_list).filter(p=>p.self_group===group);
        const skill=i===2?2050302:2050301;assert.ok(plays.some(p=>p.skill_id===skill),'Liu Bei lost the normal-normal-skill-normal anger cycle');
        const extra=plays.filter(p=>p.skill_id===0&&p.target_group===group).flatMap(p=>p.target_change_effs).filter(e=>e.key===4).reduce((s,e)=>s+e.val,0);
        assert.equal(extra,i===2?0:1,'Liu Bei lost the stated extra normal anger');
      }
      if(fixture.name==='zhangchunhua-awake-two-round-hit-window')for(const [i,round] of fixture.record.round_list.entries())for(const group of [1,2]){
        const cast=round.skill_action_list.flatMap(a=>a.skill_play_list).find(p=>p.self_group===group&&p.skill_id===1051602);
        assert.ok(cast,'Missing real skill cast in hit-window fixture');
        assert.equal(cast.target_change_effs.some(e=>e.key===1),i>=2,'Limited skill guarantee leaked beyond two rounds');
      }
      if(fixture.name==='simayi-awake-weapon-repeat-bonus'){
        let repeats=0;
        for(const round of fixture.record.round_list){
          const casts=round.skill_action_list.filter(a=>a.skill_play_list[0]?.self_group===1&&a.skill_play_list[0]?.skill_id===1050102);
          for(const cast of casts.slice(1)){
            repeats++;assert.ok(cast.skill_play_list.every(p=>p.self_change_effs.every(e=>e.val===0)),'Weapon repeat triggered anger traits');
            const damage=cast.skill_play_list.filter(p=>p.target_group===2).flatMap(p=>p.target_change_effs).filter(e=>[2,3].includes(e.key));
            assert.equal(damage.length,2);assert.ok(damage.every(e=>e.val===-508),'Missing flat awakened twenty-four percent repeat bonus');
          }
        }
        assert.ok(repeats>0,'Real forty percent weapon chance never triggered');
      }
      if(fixture.name==='sunquan-awake-kill-pursuit'){
        const plays=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list);
        const pursuit=plays.filter(p=>p.self_group===1&&p.skill_id===3050701);
        assert.equal(pursuit.length,1,'Missing actual Sun Quan kill pursuit');
        assert.ok(pursuit.every(p=>p.self_change_effs.every(e=>e.key!==9||e.val===0)),'Pursuit gained natural normal anger');
      }
      if(fixture.name==='sunjian-awake-burning-adjacent-cleanse'){
        const found=fixture.record.round_list.some(r=>r.buff_action_list.some(clear=>clear.buff_play_list.some(p=>
          p.action_type===0&&p.target_group===1&&[2,3].includes(p.target_id)&&[101,601,501,1901].includes(p.buff_id)&&
          r.buff_action_list.some(add=>add.order<clear.order&&add.buff_play_list.some(a=>a.action_type===1&&a.auto_id===p.auto_id))&&
          r.skill_action_list.filter(a=>a.order<clear.order&&a.skill_play_list.some(s=>s.skill_id>0)).sort((a,b)=>b.order-a.order)[0]?.skill_play_list.some(s=>s.self_group===1&&s.self_id===1&&s.skill_id===3050402))));
        assert.ok(found,'Missing real same-round adjacent Wu control cleanse immediately after Sun Jian skill');
      }
      if (fixture.name.startsWith('wu-burning-source-immunity-')) {
        const awake=fixture.name.endsWith('-awake');
        const buffs=fixture.record.round_list.flatMap(r=>r.buff_action_list.flatMap(a=>a.buff_play_list)).filter(p=>p.caster_group===2&&p.target_group===1&&p.action_type===1);
        const silence=buffs.filter(p=>p.target_id===1&&p.buff_id===601);
        const poison=buffs.filter(p=>p.target_id===2&&[201,202,203,204].includes(p.buff_id));
        if(awake){assert.equal(silence.length,0,'Burning caster silenced awakened Zhou Yu');assert.equal(poison.length,0,'Burning caster poisoned awakened Sun Shangxiang');}
        else{assert.ok(silence.length>0,'Ordinary control fixture never applied real silence');assert.ok(poison.length>0,'Ordinary control fixture never applied real poison');}
        const angerLoss=fixture.record.round_list.flatMap(r=>r.skill_action_list.flatMap(a=>a.skill_play_list)).filter(p=>
          p.self_group===2&&p.target_group===1&&p.target_id===1&&p.skill_id>0).flatMap(p=>p.target_change_effs).filter(e=>e.key===4&&e.val<0);
        if(awake)assert.equal(angerLoss.length,0,'Burning caster reduced awakened Zhou Yu anger');
        else assert.ok(angerLoss.length>0,'Ordinary control fixture never applied real anger reduction');
      }
      if (fixture.name === 'huangzhong-awake-lowest-drain') for(const [group,id] of [[1,1],[2,90000]]) {
        const plays=fixture.record.round_list[0].skill_action_list.flatMap(a=>a.skill_play_list).filter(p=>p.self_id===id&&p.self_group===group&&p.skill_id===2050502);
        const damage=plays.filter(p=>p.target_group!==group).flatMap(p=>p.target_change_effs).filter(e=>[2,3].includes(e.key)).reduce((n,e)=>n-e.val,0);
        const heal=plays.filter(p=>p.target_group===group).flatMap(p=>p.target_change_effs).filter(e=>e.key===5&&e.val>0);
        assert.equal(heal.length,1);assert.equal(heal[0].val,Math.round(damage*.3));
      }
      if (fixture.name === 'xushu-awake-shield-bypass') for(const [group,id] of [[1,1],[2,90000]]) {
        assert.ok(fixture.record.round_list.some(r=>r.skill_action_list.some(a=>a.skill_play_list.some(p=>p.self_group===group&&p.self_id===id&&
          p.skill_id===0&&p.target_group!==group&&p.target_change_effs.some(e=>e.key===5&&e.val<0)&&p.target_change_effs.some(e=>e.key===44&&e.val<0)))),
          `Missing actual shield bypass on team ${group}`);
      }
      if (fixture.name === 'caozhi-awake-next-round-crit') {
        const hits=fixture.record.round_list.map(r=>r.skill_action_list.flatMap(a=>a.skill_play_list).find(p=>p.self_group===1&&p.skill_id>0&&p.target_id===90001));
        assert.ok(hits[0].target_change_effs.some(e=>e.key===3&&e.val<0));
        assert.ok(hits[1].target_change_effs.some(e=>e.key===3&&e.val<0),'Missing real next-round guaranteed critical');
        assert.ok(hits[2].target_change_effs.some(e=>e.key===2&&e.val<0),'Guaranteed critical persisted beyond next round');
      }
      if (fixture.name === 'demon-intimidation-dianwei-overflow') {
        const casts = fixture.record.round_list[0].skill_action_list.filter(a => a.skill_play_list[0]?.self_group === 1 && a.skill_play_list[0]?.skill_id === 1050302);
        assert.equal(casts.length,2,'Missing real Dian Wei initial cast and overflow');
        const overflow = -casts[1].skill_play_list[0].target_change_effs.find(e => e.key === 2).val;
        assert.equal(overflow,Math.round((Math.round(50000 * 1.63 * .5)-1)*.5), 'Intimidation reapplied to resolved overkill');
      }
      if (fixture.name === 'demon-zhangfei-awake-receive-sleep') {
        for (const group of [1,2]) {
          const found = fixture.record.round_list.some(r => r.buff_action_list.some(a => {
            const previous = r.skill_action_list.filter(action => action.order < a.order && action.skill_play_list.some(play => play.skill_id > 0))
              .sort((left,right) => right.order-left.order)[0];
            return a.buff_play_list.some(p => p.caster_group === group && p.buff_id === 10901 && p.action_type === 1 && p.duration === 1 &&
              previous?.skill_play_list.some(play => play.self_group !== group && play.self_id === p.target_id &&
                play.target_id === p.caster_id && play.target_group === group && play.target_change_effs.some(e => [2,3].includes(e.key) && e.val < 0)));
          }));
          assert.ok(found, `Missing actual direct-hit sleep retaliation on team ${group}`);
        }
      }
      if (fixture.name === 'demon-zhangfei-awake-death-sleep') {
        const hp = new Map(fixture.record.role_list.flatMap((role,i) => role.hero_list.map(h => [`${i+1}:${h.id}`,h.hp])));
        const sleeping = new Set(); let deaths = []; let transfers = 0;
        for (const round of fixture.record.round_list) for (const frame of [...round.skill_action_list,...round.buff_action_list].sort((a,b) => a.order-b.order)) {
          if (frame.skill_play_list?.some(p => p.skill_id > 0)) deaths = [];
          for (const p of frame.buff_play_list || []) {
            const key = `${p.target_group}:${p.target_id}`;
            if (p.buff_id === 10901) {
              if (p.action_type === 1) {
                if (!sleeping.has(key) && hp.get(key) > 0 && deaths.some(dead => dead.group === p.target_group && dead.asleep && dead.id !== p.target_id &&
                  dead.killerGroup === p.caster_group && dead.killerId !== p.caster_id)) transfers++;
                sleeping.add(key);
              } else if (p.action_type === 0) sleeping.delete(key);
            }
          }
          for (const p of frame.skill_play_list || frame.buff_play_list || []) {
            const key = `${p.target_group}:${p.target_id}`;
            for (const e of p.target_change_effs) if ([2,3,5,26,27,31,41].includes(e.key) && e.val) {
              const before = hp.get(key) ?? 0; const after = Math.max(0,before+e.val); hp.set(key,after);
              if (before > 0 && after === 0) deaths.push({group:p.target_group,id:p.target_id,asleep:sleeping.has(key),
                killerGroup:p.self_group ?? p.caster_group,killerId:p.self_id ?? p.caster_id});
            }
          }
        }
        assert.ok(transfers > 0, 'Missing independently verified sleeping-death transfer to a living nonsleeping enemy');
      }
      if (fixture.name === 'demon-zhangfei-awake-sleep-intimidation') {
        const buffs = fixture.record.round_list.flatMap(r => r.buff_action_list.flatMap(a => a.buff_play_list));
        for (const [group,id] of [[1,1],[2,90000]]) {
          assert.ok(buffs.some(p => p.caster_group === group && p.caster_id === id && p.buff_id === 10951 && p.action_type === 1),
            `Missing actual opening intimidation on team ${group}`);
          assert.ok(buffs.some(p => p.caster_group === group && p.caster_id === id && p.buff_id === 10901 && p.action_type === 1 && p.duration === 1),
            `Missing actual awakened one-turn sleep on team ${group}`);
          assert.ok(buffs.some(p => p.target_group !== group && p.buff_id === 10951 && p.action_type === 0),
            `Missing actual intimidation expiration on team ${group}`);
        }
      }
      if (fixture.name === 'guojia-awake-silence-fury') {
        for (const [group,id] of [[1,2],[2,90001]]) {
          const applied = fixture.record.round_list.flatMap(r => r.buff_action_list.flatMap(a => a.buff_play_list))
            .filter(p => p.caster_group === group && p.caster_id === id && p.buff_id === 601 && p.action_type === 1).length;
          assert.ok(applied > 0, `Missing actual Guo Jia silence on team ${group}`);
          const skills = fixture.record.round_list.flatMap(r => r.skill_action_list.flatMap(a => a.skill_play_list))
            .filter(p => p.self_group === group && p.self_id === id && p.skill_id === 1050702).length;
          const gains = fixture.record.round_list.flatMap(r => r.skill_action_list.flatMap(a => a.skill_play_list))
            .filter(p => p.self_group === group && p.self_id === id && p.skill_id === 0 && p.target_group === group && p.target_id === id)
            .flatMap(p => p.target_change_effs).filter(e => e.key === 4 && e.val > 0).reduce((sum,e) => sum+e.val,0);
          assert.equal(gains, skills + applied, `Guo Jia successful-silence fury ledger mismatch on team ${group}`);
        }
      }
      if (fixture.name === 'dongzhuo-awake-receive-drain') {
        for (const [group, id] of [[1,1],[2,90000]]) {
          const rounds = fixture.record.round_list;
          const plays = rounds.flatMap(r => r.skill_action_list.flatMap(a => a.skill_play_list));
          for (const skill of [4050401,4050402]) assert.ok(plays.some(p => p.self_group !== group && p.target_group === group &&
            p.target_id === id && p.skill_id === skill), `Missing incoming ${skill} to Dong Zhuo on team ${group}`);
          assert.ok(plays.some(p => p.self_group === group && p.self_id === id && p.skill_id === 0 &&
            p.target_group === group && p.target_id === id && p.target_change_effs.some(e => e.key === 5 && e.val > 0)),
            `Missing actual Dong Zhuo recovery on team ${group}`);
        }
      }
      if (fixture.name === 'yuanshao-awake-self-drain') {
        for (const [group, id] of [[1, 1], [2, 90000]])
          assert.ok(fixture.record.round_list.some(r => r.skill_action_list.some(a => a.skill_play_list.some(p =>
            p.self_group === group && p.self_id === id && p.target_group === group && p.target_id === id &&
            p.target_change_effs.some(e => e.key === 5 && e.val > 0)))), `Missing actual Yuan Shao self drain on team ${group}`);
      }
      if (fixture.name === 'wu-awake-burning-fury') {
        for (const [group, sunjian, shangxiang] of [[1,2,4],[2,90001,90003]]) {
          const plays = fixture.record.round_list.flatMap(r => r.skill_action_list.flatMap(a => a.skill_play_list));
          assert.ok(plays.some(p => p.skill_id === 0 && p.self_group === group && p.self_id === sunjian &&
            p.target_group === group && p.target_id === sunjian && p.target_change_effs.some(e => e.key === 4 && e.val === 1)),
            `Missing actual Sun Jian burning-hit fury on team ${group}`);
          assert.ok(fixture.record.round_list.some(r => r.skill_action_list.some(a => a.skill_play_list
            .filter(p => p.skill_id === 0 && p.self_group === group && p.self_id === shangxiang && p.target_id === shangxiang)
            .flatMap(p => p.target_change_effs).filter(e => e.key === 4 && e.val > 0).reduce((sum,e) => sum+e.val,0) === 2)),
            `Missing actual Sun Shangxiang conditional fury on team ${group}`);
        }
      }
      if (fixture.name === 'taishici-awake-burning-normal-stun') {
        for (const [group, id] of [[1, 2], [2, 90001]]) {
          assert.ok(fixture.record.round_list.some(r => r.buff_action_list.some(a => a.buff_play_list.some(p =>
            p.caster_group === group && p.caster_id === id && p.buff_id === 101 && p.action_type === 1 &&
            r.skill_action_list.filter(action => action.order < a.order && action.skill_play_list.some(play => play.skill_id > 0))
              .sort((left, right) => right.order - left.order)[0]?.skill_play_list.some(play =>
                play.self_group === group && play.self_id === id && play.target_id === p.target_id && play.skill_id === 3050601)))),
            `Missing actual burning-target normal stun on team ${group}`);
        }
      }
      if (fixture.name === 'zuoci-awake-demon-cleanse-anger') {
        for (const group of [1, 2]) assert.ok(fixture.record.round_list.some(r => {
          const buffs = r.buff_action_list.flatMap(a => a.buff_play_list.map(p => ({ ...p, order: a.order })));
          return buffs.some(clear => clear.buff_id === 101 && clear.action_type === 0 && clear.target_group === group &&
            buffs.some(add => add.buff_id === 101 && add.action_type === 1 && add.auto_id === clear.auto_id && add.order < clear.order) &&
            r.skill_action_list.some(a => a.order > clear.order && a.skill_play_list.some(p => p.skill_id === 0 &&
              p.self_id === clear.caster_id && p.target_id === clear.target_id && p.target_group === group &&
              p.target_change_effs.some(e => e.key === 4 && e.val === -1))));
        }), `Missing actual same-round stun cleanse anger loss on team ${group}`);
      }
      if (fixture.name === 'zhangfei-awake-bounded-damage') {
        for (const group of [1, 2]) {
          const damages = fixture.record.round_list.map(r => {
            const p = r.skill_action_list.flatMap(a => a.skill_play_list).find(p => p.self_group === group && p.skill_id === 2050802);
            return -p.target_change_effs.find(e => [2, 3].includes(e.key)).val;
          });
          assert.ok(damages[1] > damages[0] && damages[2] > damages[1], `Missing Zhang Fei skill stacks on team ${group}`);
          assert.equal(damages[3], damages[2], `Zhang Fei exceeded two stacks on team ${group}`);
          const pursuit = fixture.record.round_list.flatMap(r => r.skill_action_list.flatMap(a => a.skill_play_list))
            .filter(p => p.self_group === group && p.self_id === (group === 1 ? 1 : 90000) && p.skill_id === 0 && p.target_group !== group &&
              p.target_change_effs.some(e => e.key === 5 && e.val === -90000));
          assert.equal(pursuit.length, 4, `Missing skill-born thirty-percent pursuit on team ${group}`);
        }
      }
      if (fixture.name === 'zuoci-yuanshao-awake-control-anger') {
        const plays = fixture.record.round_list.flatMap(r => r.skill_action_list.flatMap(a => a.skill_play_list));
        for (const [group, source] of [[1, 4], [2, 90003]])
          assert.ok(plays.some(p => p.self_group === group && p.self_id === source && p.skill_id === 0 && p.target_group !== group &&
            p.target_change_effs.some(e => e.key === 4 && e.val === -1)), `Missing Zuo Ci stun-end anger loss on team ${group}`);
        assert.ok(plays.some(p => [4050102,4050702].includes(p.skill_id) && p.target_change_effs.some(e => e.key === 4 && e.val === -2)),
          'Missing actual control-conditional skill anger loss');
      }
      if (fixture.name === 'sunjian-awake-invincibility-renewal') {
        const buffs = fixture.record.round_list.flatMap(r => r.buff_action_list.flatMap(a => a.buff_play_list));
        for (const [group, id] of [[1, 2], [2, 90001]])
          assert.ok(buffs.filter(p => p.target_group === group && p.target_id === id && p.buff_id === 10201 && p.action_type === 1).length >= 2,
            `Missing awakened Sun Jian renewal on team ${group}`);
      }
      if (fixture.name === 'zhanghe-awake-shield-removal-heal') {
        const grants = fixture.record.round_list[0].skill_action_list.flatMap(a => a.skill_play_list)
          .filter(p => p.skill_id === 0 && p.target_change_effs.some(e => e.key === 4 && e.val === 1));
        for (const [group, source, target] of [[1, 1, 2], [2, 90000, 90001]]) for (const recipient of [source,target])
          assert.ok(grants.some(p => p.self_group === group && p.self_id === source && p.target_group === group && p.target_id === recipient),
            `Missing awakened shield fury on team ${group}, recipient ${recipient}`);
        const heals = fixture.record.round_list.flatMap(r => r.skill_action_list.flatMap(a => a.skill_play_list))
          .filter(p => p.skill_id === 0 && p.target_change_effs.some(e => e.key === 5 && e.val > 0));
        for (const [group, source] of [[1, 1], [2, 90000]])
          assert.ok(heals.some(p => p.self_group === group && p.self_id === source && p.target_group === group),
            `Missing Zhang He shield-removal heal on team ${group}`);
      }
      if (fixture.name.startsWith('artifact-lethal-')) {
        const key = fixture.name.endsWith('death-skill') ? 14 : 40;
        assert.ok(fixture.record.round_list.flatMap(r => r.skill_action_list.flatMap(a => a.skill_play_list))
          .some(p => p.self_type === 2 && p.target_change_effs.some(e => e.key === 26 && e.val < 0)
            && p.target_change_effs.some(e => e.key === key && e.val === 1)), 'Missing lethal artifact protection fixture');
      }
      const context = await browser.newContext({ viewport: fixture.viewport });
      const page = await context.newPage();
      let progressTimer;
      try {
      page.on('pageerror', e => report.errors.push({ name: fixture.name, message: e.stack || e.message }));
      page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
      page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
      await page.goto(origin + '/index.html');
      await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
      if(fixture.name.startsWith('caoren-original-')) {
        const metadata=await page.evaluate(()=>{const e=RES.getRes('effect_data_json');return {tablePresent:!!e?.skillEffectData,
          hitRow:!!e?.skillEffectData?.['1050800401'],normalAnimation:!!e?.aniData?.['1050800101'],skillAnimation:!!e?.aniData?.['1050800201']};});
        console.log(JSON.stringify({name:fixture.name,clientEffectMetadata:metadata}));
        assert.equal(metadata.tablePresent,true);assert.equal(metadata.hitRow,false);
        assert.equal(metadata.normalAnimation,true);assert.equal(metadata.skillAnimation,true);
        (report.clientEffectChecks??=[]).push({name:fixture.name,...metadata});
      }
      await page.waitForTimeout(1500);
      await page.evaluate(() => { const c = GlobalCtrl.gInst(); c.curSpeedIndex = c.maxSpeedIndex; });
      const bytes = Array.from(encodeFrame(14002, schema, fixture.record, { strict: true }).subarray(6));
      await fs.writeFile(path.join(output, fixture.name + '-record.json'), JSON.stringify(fixture.record, null, 2));
      const started = await page.evaluate(bytes => {
        const stream = new egret.ByteArray(new Uint8Array(bytes).buffer);
        stream.endian = egret.Endian.LITTLE_ENDIAN;
        const record = StreamParse.decode(GProtoRecvMsg[14002], stream);
        const mgr = EntityMgr.gInst();
        globalThis.__fixtureFinished = null;
        globalThis.__fixtureTrace = [];
        globalThis.__fixtureEvents = [];
        globalThis.__fixtureLastCursor = null;
        globalThis.__fixtureLastProgress = Date.now();
        globalThis.__fixtureStalled = null;
        const ai = RoundFightAiMgr.gInst();
        const event = (kind, extra = {}) => {
          __fixtureEvents.push({ time: performance.now(), kind, round: mgr.m_curRoundIndex,
            order: mgr.m_curFrameParentIndex, sub: mgr.m_curFrameChildIndex, status: ai.m_status,
            skill: ai.m_frameAttkInfo?.skillId, actor: ai.m_frameAttkInfo?.atkId, ...extra });
          if (__fixtureEvents.length > 2500) __fixtureEvents.shift();
        };
        for (const name of ['executeOneFrame', 'resetMgr', 'changeState', 'executeFrameFloat']) {
          const original = ai[name];
          ai[name] = function(...args) {
            event(name, name === 'changeState' ? { next: args[0] } : {});
            return original.apply(this, args);
          };
        }
        const tweenCall = egret.Tween.prototype.call;
        egret.Tween.prototype.call = function(callback, scope, params) {
          if (this._target !== ai) return tweenCall.call(this, callback, scope, params);
          const stack = new Error().stack?.split('\n').slice(2, 5);
          event('schedule', { callback: callback?.name, stack });
          return tweenCall.call(this, function(...args) {
            event('callback', { callback: callback?.name, stack });
            return callback.apply(this, args);
          }, scope, params);
        };
        const snapshot = () => record.role_list.flatMap((r, i) => r.hero_list.map(h => {
          const a = mgr.getHeroById(h.id, i + 1); const hp = a?.getFightAttri('curHp');
          const shield = a?.getFightAttri('yujia');
          const anger = a?.getFightAttri('anger');
          return { group: i + 1, id: h.id, hp: Number(hp?.dataNum ?? hp ?? 0),
            anger: Number(anger?.dataNum ?? anger ?? 0),
            shield: Number(shield?.dataNum ?? shield ?? 0), dead: !a || a.getIsDead(),
            deathSkill: !!a?.isDeadUseSkill, revival: !!a?.isBlh, unyield: !!a?.isUnyield };
        }));
        const advance = mgr.executeRemainFrames;
        mgr.executeRemainFrames = function(...args) {
          event('advance');
          __fixtureTrace.push({ round: this.m_curRoundIndex, order: this.m_curFrameParentIndex,
            sub: this.m_curFrameChildIndex, actors: snapshot() });
          return advance.apply(this, args);
        };
        const finish = mgr.finishRoundFight;
        mgr.finishRoundFight = function(...args) {
          if (this.getIsFighting()) {
            __fixtureFinished = { round: this.m_curRoundIndex, actors: record.role_list.flatMap((r, i) =>
              r.hero_list.map(h => { const a = this.getHeroById(h.id, i + 1);
                const hp = a?.getFightAttri('curHp');
                const anger = a?.getFightAttri('anger');
                const shield = a?.getFightAttri('yujia');
                return { group: i + 1, id: h.id, hp: Number(hp?.dataNum ?? hp ?? 0), anger: Number(anger?.dataNum ?? anger ?? 0),
                  shield: Number(shield?.dataNum ?? shield ?? 0), dead: !a || a.getIsDead() };
              })) };
          }
          return finish.apply(this, args);
        };
        FightCtrl.gInst().recvFightFrame({ netData: record });
        return { active: mgr.getIsFighting(), heroes: record.role_list.map(r => r.hero_list.length) };
      }, bytes);
      assert.ok(started.active); assert.deepEqual(started.heroes, fixture.record.role_list.map(role => role.hero_list.length));
      // The client's round cursor is zero-based; the first round is already playing at 0.
      await page.waitForFunction(() => !!EntityMgr.gInst().m_roundFrameData || !!globalThis.__fixtureFinished, null, { timeout: 20000 });
      await page.screenshot({ path: path.join(output, fixture.name + '-playing.png') });
      progressTimer = setInterval(async () => {
        try {
          const progress = await page.evaluate(() => {
            const mgr = EntityMgr.gInst(), ai = RoundFightAiMgr.gInst();
            return { time: Date.now(), round: mgr.m_curRoundIndex, order: mgr.m_curFrameParentIndex,
              sub: mgr.m_curFrameChildIndex, status: ai.m_status, events: __fixtureEvents.slice(-12) };
          });
          await fs.writeFile(path.join(output, fixture.name + '-progress.json'), JSON.stringify(progress, null, 2));
          console.log(JSON.stringify({ progress: fixture.name, round: progress.round, order: progress.order, sub: progress.sub }));
        } catch {}
      }, 15000);
      await page.waitForFunction(() => {
        const mgr = EntityMgr.gInst();
        if (globalThis.__fixtureFinished && !mgr.getIsFighting()) return true;
        const cursor = [mgr.m_curRoundIndex, mgr.m_curFrameParentIndex, mgr.m_curFrameChildIndex].join(':');
        if (globalThis.__fixtureLastCursor !== cursor) {
          globalThis.__fixtureLastCursor = cursor; globalThis.__fixtureLastProgress = Date.now();
        } else if (Date.now() - globalThis.__fixtureLastProgress > 60000) {
          globalThis.__fixtureStalled = cursor; return true;
        }
        return false;
      }, null,
        { timeout: Math.max(180000, fixture.record.round_list.reduce((n, r) => n + r.skill_action_list.length, 0) * 6500) });
      assert.equal(await page.evaluate(() => globalThis.__fixtureStalled ?? null), null, 'Native playback stalled for sixty seconds');
      const finished = await page.evaluate(() => __fixtureFinished);
      await fs.writeFile(path.join(output, fixture.name + '-trace.json'), JSON.stringify(await page.evaluate(() => __fixtureTrace), null, 2));
      assert.ok(finished.round >= fixture.record.round_list.length);
      for (const stat of fixture.record.hero_stat.filter(s => s.id)) {
        const actor = finished.actors.find(a => a.group === stat.group && a.id === stat.id);
        assert.ok(actor, 'Missing final actor');
        assert.equal(actor.dead, !!stat.is_die, `Native death differs for ${stat.group}:${stat.id}`);
      }
      for (const [id, hp] of Object.entries(fixture.record.our_hp_left)) {
        assert.equal(finished.actors.find(a => a.group === 1 && a.id === +id)?.hp, hp, `Native HP differs for ${id}`);
      }
      for (const [id, hp] of Object.entries(fixture.record.foe_hp_left)) {
        assert.equal(finished.actors.find(a => a.group === 2 && a.id === +id)?.hp, hp, `Native defender HP differs for ${id}`);
      }
      for (const expected of recordExpectations.get(fixture.record) ?? []) {
        const actor = finished.actors.find(a => a.group === expected.group && a.id === expected.id);
        if (actor && !actor.dead) assert.equal(actor.anger, expected.anger, `Native anger differs for ${expected.group}:${expected.id}`);
        if (actor && (fixture.verifyShields || fixture.name.startsWith('ordinary-silk-'))) assert.equal(actor.shield, expected.shield,
          `Native barrier differs for ${expected.group}:${expected.id}`);
      }
      await page.screenshot({ path: path.join(output, fixture.name + '-finished.png') });
      await fs.writeFile(path.join(output, fixture.name + '-record.json'), JSON.stringify(fixture.record, null, 2));
      report.cases.push({ name: fixture.name, result: fixture.record.result, rounds: fixture.record.round_list.length, finished });
      console.log(JSON.stringify({ completed: fixture.name, rounds: fixture.record.round_list.length }));
      } catch (error) {
        await fs.writeFile(path.join(output, fixture.name + '-trace.json'), JSON.stringify(await page.evaluate(() => globalThis.__fixtureTrace || []).catch(() => []), null, 2));
        await fs.writeFile(path.join(output, fixture.name + '-events.json'), JSON.stringify(await page.evaluate(() => globalThis.__fixtureEvents || []).catch(() => []), null, 2));
        const state = await page.evaluate(() => {
          const mgr = globalThis.EntityMgr?.gInst();
          const ai = globalThis.RoundFightAiMgr?.gInst();
          const summarize = obj => Object.fromEntries(Object.entries(obj || {}).map(([key, value]) =>
            [key, value == null || ['number', 'string', 'boolean'].includes(typeof value) ? value
              : Array.isArray(value) ? { length: value.length } : { type: value.constructor?.name, keys: Object.keys(value).slice(0, 20) }]));
          return { mgr: summarize(mgr), ai: summarize(ai), finished: globalThis.__fixtureFinished,
            aiTweens: (egret.Tween._tweens || []).filter(t => t._target === ai).map(t => ({
              state: summarize(t), steps: t._steps?.map(s => ({ type: s.type, t: s.t, d: s.d,
                callback: s.f?.name, source: s.f && String(s.f), scope: s.o?.constructor?.name })) })),
            bodies: [...(mgr?.m_roundFightNode?.m_bonesActorGroup || []), ...(mgr?.m_roundFightNode?.m_artifactGroup || [])]
              .filter(Boolean).map(a => ({ id: a.getFightAttri('baseId'), skin: a.getFightAttri('skinId'),
                loaded: a.getBodyIsLoaded(), body: summarize(a.m_body),
                model: a.getFightAttri('baseId') > 13000000 ? GlobalCtrl.gInst().getArtifactModelInfo(a.getFightAttri('baseId'), !!a.getFightAttri('skinId')) : null })),
            waitingSkills: mgr?.m_waitLoadSkillGroup?.slice(0, 8),
            resources: performance.getEntriesByType('resource').slice(-16).map(r => ({ name: r.name, duration: r.duration })) };
        }).catch(() => null);
        report.cases.push({ name: fixture.name, failure: error.stack || String(error), state });
        await page.screenshot({ path: path.join(output, fixture.name + '-failed.png') }).catch(() => {});
        throw error;
      } finally {
      clearInterval(progressTimer);
      await context.close();
      }
    }
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []);
    report.passed = true;
  } finally {
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    await browser.close();
  }
  console.log(JSON.stringify({ output, ...report }));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
