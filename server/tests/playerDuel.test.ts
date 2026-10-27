import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {createModules} from '../src/game/modules/index.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {encodeFrame} from '../src/net/codec.ts';
const data=new GameData('data/config');
function fixture(t:TestContext,file=':memory:'){
 const db=new Db(file),repo=new Repo(db);t.after(()=>db.close());
 const create=(zone:number,name:string,level=40)=>{const a=repo.findOrCreateAccount({account:name,zoneId:zone}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name,lev:200,career:1,sex:1,realm:1,gold:100}));p.set('hero',{heroes:[createHero(105010,10,level,6)],next_id:11,max_num:100,buy_count:0});p.set('formation',{pos:{1:10}});p.flush(true);return p;};
 const own=create(1,'切磋者',80),target=create(1,'对手',1),online=new Map(),packets:any[]=[],errors:string[]=[];
 const world:any={now:()=>1793110000,getOnline:(id:number)=>online.get(id),deps:{...WORLD_DEPS(data),repo},log:{info(){},error:(s:string)=>errors.push(s)}},session:any={player:own,send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})},handlers=new Map<number,Function>();
 createModules().forEach(m=>m.register({on:(cmd,fn)=>handlers.set(cmd,fn)}));
 const call=(args:any={id:BigInt(target.rid)},cmd=14030)=>{packets.length=0;assert.ok(handlers.has(cmd),`missing handler ${cmd}`);handlers.get(cmd)!({cmd,data:args,world,session});return packets.find(p=>p.cmd===cmd)?.data;};
 const state=()=>structuredClone({sql:db.all('SELECT * FROM role_module ORDER BY rid,module'),roles:db.all('SELECT * FROM role ORDER BY rid'),ownDirty:own.dirtyCount,targetDirty:target.dirtyCount,ownHero:own.read('hero'),targetHero:target.read('hero'),ownPos:own.read('formation'),targetPos:target.read('formation')});
 return{db,repo,own,target,create,world,online,packets,errors,call,state};
}
test('native14030 starts type2 live battle only after durable acknowledgement with real players and no player writes',t=>{
 const f=fixture(t),before=f.state(),result=f.call();assert.equal(result.res,1);assert.ok(Number.isSafeInteger(Number(result.record_id))&&Number(result.record_id)>0);
 assert.deepEqual(f.packets.map(p=>p.cmd),[14030,14002]);const record=f.packets[1].data;
 assert.equal(record.type,2);assert.equal(record.record_type,0);assert.equal(record.result,1);assert.ok(record.round_list.length>0);
 assert.deepEqual(record.role_list.map((r:any)=>[r.id,r.name,r.type]),[[f.own.rid,f.own.name,0],[f.target.rid,f.target.name,0]]);
 assert.equal(record.role_list[0].hero_list.length,1);assert.equal(record.role_list[1].hero_list.length,1);
 assert.notEqual(record.role_list[0].hero_list[0].id,record.role_list[1].hero_list[0].id);
 assert.ok(Object.values(record.foe_hp_left).every(h=>h===0));assert.ok(record.hero_stat.some((h:any)=>h.total_dmg>0));
 const schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'));for(const p of f.packets)assert.ok(encodeFrame(p.cmd,schemas[p.cmd],p.data,{fillDefaults:false}).length>6);
 assert.deepEqual(f.repo.getBattleRecord(1,Number(result.record_id)),record);assert.deepEqual(f.state(),before);
});
test('online pending team and growth take priority and remain pending without updating durable modules',t=>{
 const f=fixture(t);f.online.set(f.target.rid,{player:f.target});f.target.read<any>('hero').heroes[0].lev=180;f.target.markDirty('hero');f.target.set('formation',{pos:{4:10}});const before=f.state();assert.equal(f.call().res,1);
 const record=f.packets[1].data;assert.equal(record.result,0);assert.equal(record.role_list[1].hero_list[0].pos,4);assert.deepEqual(f.state(),before);
});
test('online and offline saved teams produce identical battle entry attributes',t=>{const f=fixture(t);f.call();const cold=f.packets[1].data.role_list;f.online.set(f.target.rid,{player:f.target});f.call();assert.deepEqual(f.packets[1].data.role_list,cold);});
test('defender actor IDs cannot collide even when attacker owns the usual90000 remapping ID',t=>{const f=fixture(t);f.own.read<any>('hero').heroes[0].id=90000;f.own.set('formation',{pos:{1:90000}});assert.equal(f.call().res,1);const r=f.packets[1].data;assert.equal(r.role_list[0].hero_list[0].id,90000);assert.equal(r.role_list[1].hero_list[0].id,90001);assert.equal(r.result,1);});
test('duel consumes the actual PvP combat bonus while preserving identical entry stats and player saves',t=>{
 const run=(bonus:number)=>{const f=fixture(t),original=f.world.deps.data,adapter:any=Object.create(original);adapter.record=(table:string,sheet:string,key:unknown)=>{const row=original.record(table,sheet,key);return table==='hero_rune_data'&&sheet==='4'&&Number(key)===4?{...row,attr:{'86':bonus},power:0}:row;};f.world.deps.data=adapter;f.world.deps.config.battle={damageScale:1,critRateBase:0};f.own.set('rune',{runes:[],books:[4]});f.target.read<any>('hero').heroes[0].lev=80;f.online.set(f.target.rid,{player:f.target});const before=f.state();assert.equal(f.call().res,1);const r=f.packets[1].data,hit=r.round_list.flatMap((round:any)=>round.skill_action_list).flatMap((action:any)=>action.skill_play_list).find((p:any)=>p.self_group===1&&p.target_group===2&&p.skill_id>0);assert.ok(hit);assert.deepEqual(f.state(),before);return{entry:r.role_list.map((r:any)=>r.hero_list),damage:hit.target_change_effs.filter((e:any)=>e.key===2||e.key===3).reduce((s:number,e:any)=>s-e.val,0)};};
 const normal=run(0),boost=run(5000);assert.deepEqual(boost.entry,normal.entry);assert.ok(normal.damage>0);assert.ok(Math.abs(boost.damage-normal.damage*1.5)<=1,`${normal.damage}->${boost.damage}`);
});
test('both players retain actual equipped artifact actors in their battle snapshots without acquiring saved defaults',t=>{const f=fixture(t);for(const p of [f.own,f.target])p.set('artifact',{owned:{'13020010':1},equips:{'1':{id:13020010,help_id:0,lev:1,star:0,change_lev:0}}});f.online.set(f.target.rid,{player:f.target});const before=f.state();assert.equal(f.call().res,1);const r=f.packets[1].data;for(const role of r.role_list)assert.equal(role.ga_list[0].base_id,13020010);assert.deepEqual(f.state(),before);});
test('strict target rejects unsafe, coerced, self, missing and foreign-zone IDs without record or side effects',t=>{
 const f=fixture(t),foreign=f.create(2,'外区'),before=f.state();for(const id of [undefined,null,'1',true,0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,BigInt(Number.MAX_SAFE_INTEGER)+1n,f.own.rid,foreign.rid,12345]){assert.equal(f.call({id}).res,0,String(id));assert.deepEqual(f.packets.map(p=>p.cmd),[14030]);}assert.equal(f.db.all('SELECT * FROM battle_record').length,0);assert.deepEqual(f.state(),before);
});
test('stale online identity cannot substitute another player for a valid target',t=>{const f=fixture(t),other=f.create(1,'错误角色');f.online.set(f.target.rid,{player:other});assert.equal(f.call().res,0);assert.equal(f.db.all('SELECT * FROM battle_record').length,0);});
test('both sides reject empty, duplicate, missing or out-of-range formation members',t=>{
 const f=fixture(t);f.online.set(f.target.rid,{player:f.target});for(const p of [f.own,f.target]){for(const pos of [{},{1:10,2:10},{7:10},{'01':10},{1:999},{1:'10'}]){p.set('formation',{pos});const before=f.state();assert.equal(f.call().res,0,JSON.stringify(pos));assert.deepEqual(f.state(),before);}p.set('formation',{pos:{1:10}});}assert.equal(f.db.all('SELECT * FROM battle_record').length,0);
});
test('reciprocal linked donor and avatar cannot fight together on either side',t=>{const f=fixture(t);for(const p of [f.own,f.target]){const donor=createHero(105010,10,80,6),avatar=createHero(506010,20,1,5);donor.link_id=20;avatar.link_id=10;p.set('hero',{heroes:[donor,avatar],next_id:21,max_num:100,buy_count:0});p.set('formation',{pos:{1:10,2:20}});f.online.set(f.target.rid,{player:f.target});assert.equal(f.call().res,0);p.set('formation',{pos:{1:10}});}});
test('partial battle insert failure rolls back and never emits a successful start',t=>{const f=fixture(t),insert=f.repo.insertBattleRecord.bind(f.repo),before=f.state();f.repo.insertBattleRecord=(...args)=>{insert(...args);throw Error('injected after insert');};assert.equal(f.call().res,0);assert.deepEqual(f.packets.map(p=>p.cmd),[14030]);assert.equal(f.db.all('SELECT * FROM battle_record').length,0);assert.deepEqual(f.state(),before);f.repo.insertBattleRecord=insert;assert.equal(f.call().res,1);});
test('duel replay and statistics are available by original14009/14013 and remain same-zone only',t=>{const f=fixture(t),r=f.call(),id=r.record_id,record=f.packets[1].data;assert.equal(f.call({record_id:id},14009).res,1);assert.equal(f.packets[1].cmd,14002);assert.equal(f.packets[1].data.record_type,4);assert.deepEqual(f.packets[1].data.round_list,record.round_list);assert.equal(f.call({record_id:id},14013).res,1);assert.equal(f.packets[1].cmd,14014);assert.equal(f.packets[1].data.s_name,f.own.name);assert.equal(f.packets[1].data.t_name,f.target.name);f.own.row.zone_id=2;assert.equal(f.call({record_id:id},14009).res,0);});
test('a reopened SQLite database and new world replay an immutable duel after player changes',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bwxx-duel-')),file=path.join(dir,'game.db'),f=fixture(t,file);
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const id=Number(f.call().record_id),original=f.repo.getBattleRecord(1,id);
 f.target.read<any>('hero').heroes[0].lev=100;f.target.markDirty('hero');f.target.flush(true);f.db.close();
 const reopened=new Db(file);try{
  const repo=new Repo(reopened),player=new Player(repo,repo.getRole(f.own.rid)!),packets:any[]=[],handlers=new Map<number,Function>();
  const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1793110000,log:{error(){}}};
  createModules().forEach(m=>m.register({on:(cmd,fn)=>handlers.set(cmd,fn)}));
  const session:any={player,send:(cmd:number,data:any)=>packets.push({cmd,data})};
  handlers.get(14009)!({cmd:14009,data:{record_id:BigInt(id)},world,session});
  assert.equal(packets[0].data.res,1);assert.equal(packets[1].data.record_type,4);
  assert.deepEqual(packets[1].data.round_list,original!.round_list);assert.deepEqual(repo.getBattleRecord(1,id),original);
 }finally{reopened.close();}
});
