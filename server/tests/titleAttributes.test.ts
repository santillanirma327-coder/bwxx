import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {HeroModule, createHero, getHeroes} from '../src/game/modules/hero.ts';
import {computeFightCapacity} from '../src/game/modules/role.ts';
import {titleAttrBonus} from '../src/game/modules/title.ts';
import {ourUnits, makeBattleRecord} from '../src/game/services/battle.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config'),now=2000000000;
function fixture(t:TestContext,star=1){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'title-attributes',zoneId:1});
 const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'称号属性',career:1,sex:1,realm:1,lev:200,gold:0}),()=>now);
 p.set('hero',{heroes:[105010,205010,305010].map((id,i)=>createHero(id,i+1,40,star)),next_id:4,max_num:100,buy_count:0});p.set('formation',{pos:{1:1,2:2}});p.flush(true);
 const deps:any=WORLD_DEPS(data),world:any={deps},ctx:any={world,session:{world,player:p,send(){}}};
 const snap=(player=p)=>({proto:getHeroes(player).heroes.map(h=>new HeroModule().heroToProto(h,data,player)),units:ourUnits(ctx,player),fc:computeFightCapacity(player,data)});
 const own=(ids:number[],expire=now+100)=>p.set('title',{owned:Object.fromEntries(ids.map(id=>[id,{expire,permanent:false}]))});
 return {db,repo,p,ctx,snap,own};
}
const attrs=(p:any)=>new Map<number,number>(p.attr_list.map((a:any)=>[a.key,a.value]));
test('title legacy flat IDs map to the four actual attributes while special rates keep their original IDs',t=>{
 const f=fixture(t);f.own([3000001,3000002,3000003,3000008]);
 const b=titleAttrBonus(f.p,data);assert.equal(b.get(13),400);assert.equal(b.get(11),4000);assert.equal(b.get(29),100);assert.equal(b.get(30),100);assert.equal(b.get(79),200);
 for(const id of[111,112,113,114])assert.equal(b.has(id),false);
});
test('owned title bonuses reach deployed and bench panels, total power and real battle snapshots exactly once',t=>{
 const f=fixture(t),before=f.snap();f.own([3000001,3000008]);const after=f.snap();
 for(let i=0;i<3;i++){const a=attrs(after.proto[i]),b=attrs(before.proto[i]);for(const[id,delta]of[[11,2000],[13,200],[29,100],[30,100]])assert.equal(a.get(id)!-b.get(id)!,delta);assert.equal(Number(after.proto[i].fc)-Number(before.proto[i].fc),1100);}
 for(let i=0;i<2;i++){assert.equal(after.units[i].hp_max,attrs(after.proto[i]).get(11));assert.equal(after.units[i].atk,attrs(after.proto[i]).get(13));assert.equal(after.units[i].def,attrs(after.proto[i]).get(29));assert.equal(after.units[i].spellDef,attrs(after.proto[i]).get(30));}
 assert.equal(after.fc-before.fc,2200);assert.equal(after.fc,after.proto.slice(0,2).reduce((s,p)=>s+Number(p.fc),0));
});
test('title flats use the existing star and team percentage calculation instead of a separate after-battle addition',t=>{
 const f=fixture(t,6),before=f.snap();f.own([3000001]);const after=f.snap();
 for(let i=0;i<2;i++){assert.equal(after.units[i].hp_max-before.units[i].hp_max,2600);assert.equal(after.units[i].atk-before.units[i].atk,[260,280][i]);assert.equal(after.units[i].hp_max,attrs(after.proto[i]).get(11));assert.equal(after.units[i].atk,attrs(after.proto[i]).get(13));}
});
test('every configured special title attribute is shared by hero detail and combat without fabricated fighting power',t=>{
 const f=fixture(t),before=f.snap();const rows=data.records<any>('designation_data','1');
 const ids=[18,77,78,79,82,86,87,98].map(key=>rows.find(r=>r.attr?.[key]&&!Object.keys(r.attr).some(k=>[111,112,113,114].includes(+k)))!.id);f.own([...new Set(ids)]);const b=titleAttrBonus(f.p,data),after=f.snap();
 for(const key of[18,77,78,79,82,86,87,98])for(let i=0;i<2;i++){assert.equal(attrs(after.proto[i]).get(key),Number(attrs(before.proto[i]).get(key)??0)+b.get(key)!);assert.equal(after.units[i].combatAttrs!.get(key),attrs(after.proto[i]).get(key));}
 assert.equal(after.fc,before.fc);
});
test('expiry uses the player clock, permanent ownership wins, unknown records are ignored and cosmetic wear never changes power',t=>{
 const f=fixture(t);f.own([3000001],now);f.p.set('title',{owned:{'3000001':{expire:now,permanent:false},'3000002':{expire:now-1,permanent:true},'9999999':{expire:0,permanent:true}}});
 assert.equal(titleAttrBonus(f.p,data).get(13),200);const before=f.snap();f.p.set('look',{cur:{title:3000002}});assert.deepEqual(f.snap(),before);f.p.set('look',{cur:{title:0}});assert.deepEqual(f.snap(),before);
 f.p.flush(true);const cold=new Player(f.repo,f.repo.getRole(f.p.rid)!,()=>now);assert.deepEqual(f.snap(cold),before);
});
test('title attribute reads create no real defaults, do not mark dirty and never save unrelated pending modules',t=>{
 const f=fixture(t);f.p.set('pending',{value:1});const sql=f.db.all('SELECT * FROM role_module ORDER BY module'),dirty=f.p.dirtyCount;
 assert.equal(titleAttrBonus(f.p,data).size,0);assert.equal(f.p.read('title'),undefined);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),sql);
});
test('cold and legacy read-only players expose owned title bonuses without requiring a mutating get interface',()=>{
 const saved={owned:{'3000001':{expire:now+100,permanent:false}}};assert.equal(titleAttrBonus({peek:(key:string)=>key==='title'?saved:undefined,now:()=>now} as any,data).get(13),200);
});
