import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HeroModule, createHero, getHeroes } from '../src/game/modules/hero.ts';
import { computeFightCapacity } from '../src/game/modules/role.ts';
import { ourUnits } from '../src/game/services/battle.ts';
import { soulBookFlat, soulBookView } from '../src/game/services/soulBookState.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data=new GameData('data/config');
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'sb-attributes',zoneId:1});
 const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'将星属性',career:0,sex:1,realm:0,lev:220,gold:0}));
 p.set('hero',{heroes:[105010,205010,305010].map((id,i)=>createHero(id,i+1,100,1)),next_id:10,max_num:100,buy_count:0});p.set('formation',{pos:{1:1,2:2}});
 const snap=(player=p)=>{const deps:any=WORLD_DEPS(data);deps.config.newbieProtection={enabled:false};const world:any={deps},ctx:any={world,session:{world,player,send(){}}};return{proto:getHeroes(player).heroes.map(h=>new HeroModule().heroToProto(h,data,player)),units:ourUnits(ctx,player),fc:computeFightCapacity(player,data)};};
 const set=(groups:any)=>p.set('soulBook',{groups,collections:[],resetAt:{}});return{p,repo,snap,set};
}
test('star HP bonus is shared by deployed and bench heroes with matching panel, role and combat snapshots',t=>{
 const f=fixture(t),before=f.snap();f.set({1:{souls:{1:4},skills:{}}});const after=f.snap();
 for(let i=0;i<3;i++){const hp=(p:any)=>p.attr_list.find((a:any)=>a.key===11).value;assert.equal(hp(after.proto[i])-hp(before.proto[i]),1500);assert.equal(Number(after.proto[i].fc)-Number(before.proto[i].fc),225);}
 for(let i=0;i<2;i++)assert.equal(after.units[i].hp_max-before.units[i].hp_max,1500);assert.equal(after.fc-before.fc,450);assert.equal(after.fc,after.proto.slice(0,2).reduce((s,p)=>s+Number(p.fc),0));
});
test('skill HP/attack percentages apply once to actual flat bonuses and survive cold reload',t=>{
 const f=fixture(t),before=f.snap();f.set({1:{souls:{},skills:{1:1}}});const after=f.snap();
 for(let i=0;i<2;i++){assert.equal(after.units[i].hp_max,Math.ceil((before.units[i].hp_max+9000)*1.05));assert.equal(after.units[i].atk,Math.ceil((before.units[i].atk+1200)*1.05));const attrs=new Map(after.proto[i].attr_list.map((a:any)=>[a.key,a.value]));assert.equal(attrs.get(11),after.units[i].hp_max);assert.equal(attrs.get(13),after.units[i].atk);}
 assert.equal(after.fc,after.proto.slice(0,2).reduce((s,p)=>s+Number(p.fc),0));f.p.flush(true);assert.deepEqual(f.snap(new Player(f.repo,f.repo.getRole(f.p.rid)!)).proto,after.proto);
});
test('cross-group, fractional, over-max and unknown saves do not grant bonuses or get rewritten',t=>{
 const f=fixture(t),before=f.snap();const saved={groups:{1:{souls:{2:4,1:5,4:1.5,999:4},skills:{3:4,1:99}}},collections:[1,1,999],resetAt:{}};f.p.set('soulBook',saved);const after=f.snap();assert.equal(after.fc,before.fc);assert.deepEqual(f.p.read('soulBook'),saved);assert.equal(soulBookView(data,f.p).group_list[0].soul_list.length,0);
});
test('encoded book skill ids are retained for client tooltips and excluded from numerical additions',t=>{const f=fixture(t);f.set({1:{souls:{},skills:{2:1}}});assert.equal(soulBookView(data,f.p).attr_list.find(a=>a.key===150)?.value,8001);assert.equal(soulBookFlat(data,f.p)[150],undefined);});

test('noncanonical duplicate saved ids cannot multiply buffs and malformed wishlist stays read only',t=>{const f=fixture(t);f.set({1:{souls:{1:0,'01':0},skills:{}}});const expected=f.snap().fc;f.set({1:{souls:{1:0},skills:{}}});assert.equal(f.snap().fc,expected);f.p.set('soulBook',{groups:{},collections:{bad:true},resetAt:{}});assert.doesNotThrow(()=>f.snap());assert.deepEqual(f.p.read<any>('soulBook').collections,{bad:true});});
