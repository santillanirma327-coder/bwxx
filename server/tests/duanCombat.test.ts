import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
import {createHero} from '../src/game/services/heroState.ts';import {duanState,duanSave} from '../src/game/services/duanState.ts';
import {prepareDuanCombat,assertDuanCombat,duanKind,duanMatchingPacket} from '../src/game/services/duanCombat.ts';
import {duanProgress} from '../src/game/services/duanRules.ts';

const anchor=Date.parse('2026-11-02T00:00:00+08:00')/1000;
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());let now=anchor+9*86400;
 const world:any={deps:{...WORLD_DEPS(data),repo,config:{...WORLD_DEPS(data).config,openTime:anchor,worldLevel:160}},now:()=>now,getOnline(){},log:{error(){}}};
 function player(name:string,lev=100){const a=repo.findOrCreateAccount({account:name,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name,lev:160,career:0,sex:1,realm:0,gold:0}),()=>now);
  p.set('hero',{heroes:[createHero(105010,1,lev,1),createHero(105020,2,lev,1)],next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});assert.ok(p.flush(true));return p;}
 const p=player('排位实际战斗'),ctx:any={world,session:{world,player:p},data:{},cmd:14302};return{db,repo,data,p,ctx,world,player,state:()=>duanState(ctx),clock(n:number){now=n;},sql:()=>db.all('SELECT * FROM role_module ORDER BY rid,module')};
}
test('native matching has a configured figure for an unset look without granting or saving appearance',t=>{const f=fixture(t),s=f.state(),before=f.sql(),packet=duanMatchingPacket(f.ctx,s),figure=packet.role_list[0].looks.find((r:any)=>r.key===3);assert.ok(figure.val>0);assert.equal(f.data.record<any>('figure_data','1',figure.val)?.base_id,105010);assert.equal(f.p.peek('look'),undefined);assert.deepEqual(f.sql(),before);});
test('real defender and explicitly named training copy both retain a drawable figure',t=>{const f=fixture(t),s=f.state(),trainer=prepareDuanCombat(f.ctx,s,1);assert.ok(trainer.roles[1].looks.some((r:any)=>r.key===3&&!!f.data.record('figure_data','1',r.val)));f.player('有模型的实际防守',1);const real=prepareDuanCombat(f.ctx,s,2);assert.ok(real.roles.every(r=>r.looks.some((v:any)=>v.key===3&&!!f.data.record('figure_data','1',v.val))));});
test('matching preserves a configured current figure and the original appearance save',t=>{const f=fixture(t);f.p.set('look',{cur:{figure:10101001},metadata:{keep:7}});assert.ok(f.p.flush(true));const before=f.sql(),packet=duanMatchingPacket(f.ctx,f.state());assert.equal(packet.role_list[0].looks.find((r:any)=>r.key===3).val,10101001);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('look'),{cur:{figure:10101001},metadata:{keep:7}});});
test('a combat hero without a figure still matches using a display-only configured model',t=>{const f=fixture(t);f.p.set('hero',{heroes:[createHero(505010,1,100,1)],next_id:2,max_num:100,buy_count:0});f.p.set('look',{cur:{figure:99999999}});assert.ok(f.p.flush(true));const before=f.sql(),packet=duanMatchingPacket(f.ctx,f.state());assert.equal(packet.role_list[0].looks.find((r:any)=>r.key===3).val,10101001);assert.equal(packet.role_list[0].embattle_list[0].hero_list[0].base_id,505010);assert.deepEqual(f.sql(),before);});
test('named training opponent uses a real simulated lineup and preparation writes no SQL or defaults',t=>{
 const f=fixture(t),s=f.state(),before=f.sql(),dirty=f.p.dirtyCount,prepared=prepareDuanCombat(f.ctx,s,1);assertDuanCombat(prepared,f.ctx,s);
 assert.equal(prepared.opponentId,0);assert.equal(prepared.roles[1].name,'演武陪练');assert.equal(prepared.records.length,1);assert.equal(prepared.records[0].type,18);assert.ok(prepared.records[0].round_list.length>0);assert.ok(prepared.records[0].hero_stat!.some(h=>h.group===1&&Number(h.total_dmg)>0));
 assert.equal(prepared.roles[0].embattle_list[0].hero_list[0].base_id,prepared.records[0].role_list[0].hero_list[0].base_id);
 assert.equal(prepared.roles[1].embattle_list[0].hero_list[0].id,prepared.records[0].role_list[1].hero_list[0].id);assert.equal(prepared.roles[1].embattle_list[0].hero_list[0].lev,100);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,dirty);assert.equal(f.p.peek('artifact'),undefined);
 const after=duanProgress(f.data,s.progress,prepared.result);assert.equal(after.level,1);assert.equal(after.exp,prepared.result.win?20:0);
});
test('real offline defender identity and actual hero level are shared by match UI and battle',t=>{
 const f=fixture(t),other=f.player('真实防守玩家',1),s=f.state(),before=f.sql(),prepared=prepareDuanCombat(f.ctx,s,2);assertDuanCombat(prepared,f.ctx,s);
 assert.equal(prepared.opponentId,other.rid);assert.equal(prepared.roles[1].name,other.name);assert.equal(prepared.records[0].role_list[1].id,other.rid);assert.equal(prepared.roles[1].embattle_list[0].hero_list[0].lev,1);assert.equal(prepared.result.win,true);assert.deepEqual(f.sql(),before);assert.equal(f.repo.loadModule(other.rid,'kfLol',undefined),undefined);
});
test('actual loss is derived from simulation and contributes no invented victory or damage',t=>{
 const f=fixture(t),other=f.player('高等级防守玩家',600);for(const h of f.p.read<any>('hero').heroes)h.lev=1;f.p.markDirty('hero');assert.ok(f.p.flush(true));const s=f.state(),prepared=prepareDuanCombat(f.ctx,s,3);assertDuanCombat(prepared,f.ctx,s);
 assert.equal(prepared.opponentId,other.rid);assert.equal(prepared.records[0].result,0);assert.equal(prepared.result.win,false);assert.equal(prepared.result.experience,-3);assert.equal(prepared.result.points,-8);
});
test('final three days select king using highest attained level, including a subsequently demoted player',t=>{
 const f=fixture(t),s=f.state();s.progress.level=17;s.progress.maxLevel=18;assert.equal(duanKind(f.ctx,s),1);f.clock(anchor+18*86400);assert.equal(duanKind(f.ctx,s),2);s.progress.maxLevel=17;assert.equal(duanKind(f.ctx,s),1);
});
test('king cannot substitute an empty second team for actual wheel combat',t=>{const f=fixture(t),s=f.state();s.progress.level=s.progress.maxLevel=18;f.clock(anchor+18*86400);assert.throws(()=>prepareDuanCombat(f.ctx,s,1),/队伍/);});
test('king wheel produces real successive battles and carries the surviving team HP',t=>{
 const f=fixture(t);f.clock(anchor+18*86400);const s=f.state();s.progress.level=s.progress.maxLevel=18;s.teams={20:{1:1},21:{2:2}};
 const prepared=prepareDuanCombat(f.ctx,s,1);assertDuanCombat(prepared,f.ctx,s);assert.equal(prepared.kind,2);assert.ok(prepared.records.length>=2&&prepared.records.length<=3);
 for(let i=1;i<prepared.records.length;i++){const previous=prepared.records[i-1],next=prepared.records[i],winning=previous.result===1?0:1,hp=previous.result===1?previous.our_hp_left:previous.foe_hp_left;
  for(const h of next.role_list[winning].hero_list as any[])assert.equal(h.hp,hp![String(h.id)]);
 }
});
for(const field of ['digest','owner','nonce','result','records','roles'])test('cold prepared evidence rejects damaged '+field,t=>{const f=fixture(t),s=f.state(),prepared=prepareDuanCombat(f.ctx,s,1);if(field==='digest')prepared.digest='bad';else if(field==='result')prepared.result.win=!prepared.result.win;else if(field==='records')prepared.records[0].hero_stat![0].total_dmg=999999;else if(field==='roles')prepared.roles[1].name='伪造身份';else (prepared as any)[field]=999;assert.throws(()=>assertDuanCombat(prepared,f.ctx,s));});
test('prepared combat cannot be settled against changed own rank or another owning player',t=>{const f=fixture(t),s=f.state(),prepared=prepareDuanCombat(f.ctx,s,1);const changed=structuredClone(s);changed.progress.exp=1;assert.throws(()=>assertDuanCombat(prepared,f.ctx,changed));assert.throws(()=>assertDuanCombat(prepared,{...f.ctx,session:{player:f.player('另一玩家')}},s));});
test('an invalid real defender is excluded instead of rewriting their damaged source',t=>{const f=fixture(t),other=f.player('坏档对手',1);other.set('hero',null);assert.ok(other.flush(true));const s=f.state(),before=f.sql(),prepared=prepareDuanCombat(f.ctx,s,1);assert.equal(prepared.opponentId,0);assert.deepEqual(f.sql(),before);});
