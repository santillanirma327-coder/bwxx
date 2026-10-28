import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {createHero,HeroModule} from '../src/game/modules/hero.ts';
import {dgnEffectiveHero,dgnEffectiveHeroes} from '../src/game/services/dgnState.ts';
import {dgnSharing} from '../src/game/services/dgnSharing.ts';
import {ourUnits} from '../src/game/services/battle.ts';
import {computeFightCapacity} from '../src/game/modules/role.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config');
const items=Object.entries(data.sheet<any>('item_data','get_data'));
function gear(pos:number,color=6,star=4){return Number(items.find(([,r])=>r.group===3&&r.type===pos&&r.color===color&&r.star===star)![0]);}
function seal(pos:number,color=5){return Number(items.find(([id,r])=>r.type===pos&&r.color===color&&data.record('hero_seal_data','1',id))![0]);}
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'dgn-share',zoneId:1});
 const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'共享审计',lev:220,career:0,sex:1,realm:1,gold:0}));
 const heroes=[105010,105020,105030,105040,105050,105060,105070].map((base,i)=>Object.assign(createHero(base,i+1,i<6?330:10,15),{stage:6,wake_lev:1}));
 for(const h of heroes){
  h.eqm_list=h.id<=6?[1,2,3,4].map(pos=>({id:h.id*10+pos,base_id:gear(pos),pos})):[];
  h.weapon_list=[{id:1000+h.id,base_id:Number(data.record<any>('hero_weapon_data','base_info',h.base_id)?.weapon_id),pos:1,lev:h.id<=6?30+h.id:5}];
  h.seal_list=[1,2].map(pos=>({id:2000+h.id*10+pos,base_id:seal(pos),pos,exattr:[{type:3,target:0,value:h.id<=6?40:7,desc:''},{type:11,target:0,value:h.id<=6?20:1,desc:''}]}));
 }
 heroes[5].eqm_list[3].base_id=gear(4,5,1);
 heroes[5].seal_list[1].base_id=seal(2,1);heroes[5].seal_list[1].exattr![0].value=8;heroes[5].seal_list[1].exattr![1].value=10;
 p.set('hero',{heroes,next_id:8,max_num:100,buy_count:0});p.set('formation',{pos:{1:7,2:1}});p.set('dgn',{status:1,level:330,unlock:0,slots:{1:{hero_id:7,cd:0,put_lev:10}}});p.flush(true);
 const deps:any=WORLD_DEPS(data);deps.config.newbieProtection={enabled:false};const world:any={deps,now:()=>1793000000,log:{info(){},error(){},warn(){}},invalidateRank(){}},ctx:any={world,session:{world,player:p,send(){}}};
 return{p,heroes,h:heroes[6],ctx,save:()=>structuredClone({hero:p.read('hero'),dgn:p.read('dgn'),bag:p.read('bag'),wallet:p.read('wallet')})};
}
test('all four loans follow the six real envoys; equipment minimum considers every one of the 24 pieces',t=>{
 const f=fixture(t),s=dgnSharing(data,f.p),before=f.save();
 assert.equal(s.panel.share_eqm_status,1);assert.equal(s.panel.eqm_color,5);assert.equal(s.panel.eqm_star,1);assert.equal(s.panel.eqm_hero_id,6);
 assert.deepEqual(s.equipment.map(e=>e.base_id),[1,2,3,4].map(pos=>gear(pos,5,1)));assert.equal(s.panel.weapon_lev,31);assert.equal(s.panel.weapon_hero_id,1);
 assert.equal(s.panel.seal_lev,8);assert.equal(s.panel.seal_hero_id,6);assert.equal(s.panel.destiny_hero_id,6);
 assert.deepEqual(s.panel.destiny_lev_list,[{color:1,lev:10},{color:2,lev:9},{color:3,lev:8},{color:4,lev:7},{color:5,lev:7}]);
 assert.deepEqual(f.save(),before);assert.equal(f.p.dirtyCount,0);
});

test('batched residents reuse one roster view without sharing mutable loan results',t=>{
 const f=fixture(t),second={...structuredClone(f.h),id:8};
 f.heroes.push(second);f.p.read<any>('hero').next_id=9;
 f.p.read<any>('dgn').unlock=1;f.p.read<any>('dgn').slots[2]={hero_id:8,cd:0,put_lev:10};
 const before=f.save(),expected=[f.h,second].map(h=>dgnEffectiveHero(data,f.p,h));
 const read=f.p.read.bind(f.p);let views=0;
 f.p.read=((key:string)=>{if(key==='dgn')views++;return read(key);}) as typeof f.p.read;
 const projected=dgnEffectiveHeroes(data,f.p,[f.h,second]);
 assert.deepEqual(projected,expected);assert.equal(views,1);
 assert.equal(projected[0].dragon_eqm_list.length,4);
 assert.equal(projected[1].dragon_eqm_list.length,4);
 projected[0].dragon_eqm_list[0].base_id=1;
 projected[0].dragon_seal_list[0].dragon_seal_lev=0;
 assert.deepEqual(projected[1],expected[1]);assert.deepEqual(f.save(),before);
});
test('native hero, team power and battle attributes receive the same virtual equipment without writing or granting an instance',t=>{
 const f=fixture(t),before=f.save(),effective=dgnEffectiveHero(data,f.p,f.h),proto=new HeroModule().heroToProto(f.h,data,f.p),unit=ourUnits(f.ctx,f.p).find(u=>u.id===7)!;
 assert.equal(effective.weapon_list[0].lev,31);assert.equal(proto.dragon_weapon_lev,31);assert.equal((proto.weapon_list as any[])[0].lev,5);
 assert.equal((proto.eqm_list as any[]).length,0);assert.equal((proto.dragon_eqm_list as any[]).length,4);assert.equal(proto.dragon_slot,2);assert.equal(proto.dragon_vein_status,1);
 assert.equal(unit.hp_max,(proto.attr_list as any[]).find(a=>a.key===11).value);assert.equal(unit.atk,(proto.attr_list as any[]).find(a=>a.key===13).value);
 assert.equal(computeFightCapacity(f.p,data),[f.h,f.heroes[0]].reduce((s,h)=>s+Number(new HeroModule().heroToProto(h,data,f.p).fc),0));
 assert.deepEqual(f.save(),before);
});
test('loans switch off independently when gear, a weapon or a seal is missing, and require all six envoys',t=>{
 const f=fixture(t);f.heroes[0].eqm_list.pop();let s=dgnSharing(data,f.p).panel;assert.equal(s.share_eqm_status,0);assert.equal(s.reason,1);assert.equal(s.share_weapon_status,1);assert.equal(s.share_seal_lev_status,1);
 f.heroes[0].weapon_list=[];s=dgnSharing(data,f.p).panel;assert.equal(s.share_weapon_status,0);assert.equal(s.share_destiny_status,1);
 f.heroes[0].seal_list.pop();s=dgnSharing(data,f.p).panel;assert.equal(s.share_seal_lev_status,0);assert.equal(s.share_destiny_status,0);
 f.p.set('dgn',{status:2,level:330,unlock:0,slots:Object.fromEntries(f.heroes.slice(0,5).map(h=>[h.id,{hero_id:h.id,cd:0,put_lev:1}]))});
 s=dgnSharing(data,f.p).panel;assert.deepEqual([s.share_eqm_status,s.share_weapon_status,s.share_seal_lev_status,s.share_destiny_status],[0,0,0,0]);assert.equal(s.reason,0);
});
test('the borrower keeps stronger owned progress and must actually wear its own weapon or seal',t=>{
 const f=fixture(t);f.h.weapon_list[0].lev=70;f.h.seal_list[0].exattr![0].value=30;f.h.seal_list[0].exattr![1].value=40;
 let h=dgnEffectiveHero(data,f.p,f.h);assert.equal(h.weapon_list[0].lev,70);assert.equal(h.dragon_seal_list.find(d=>d.pos===1)!.dragon_seal_lev,30);assert.equal(h.dragon_seal_list.find(d=>d.pos===1)!.dragon_destiny_lev,40);
 f.h.weapon_list=[];f.h.seal_list=[];f.h.dragon_seal_list=[];h=dgnEffectiveHero(data,f.p,f.h);assert.equal(h.dragon_weapon_lev,0);assert.deepEqual(h.dragon_seal_list,[]);
});
test('borrowed seal strength respects each worn item cap and destiny converts an equal cumulative 666-stone budget',t=>{
 const f=fixture(t);f.heroes[5].seal_list[1].exattr![0].value=17;f.h.seal_list[0].base_id=seal(1,1);
 const h=dgnEffectiveHero(data,f.p,f.h);assert.equal(h.dragon_seal_list.find(d=>d.pos===1)!.dragon_seal_lev,10);assert.equal(h.dragon_seal_list.find(d=>d.pos===2)!.dragon_seal_lev,17);
 assert.equal(h.dragon_seal_list.find(d=>d.pos===1)!.dragon_destiny_lev,10);assert.equal(h.dragon_seal_list.find(d=>d.pos===2)!.dragon_destiny_lev,7);
});
test('seal and destiny loans open at original base_data levels 75 and 100',t=>{
 const f=fixture(t);f.p.updateRole({lev:74});let s=dgnSharing(data,f.p).panel;assert.equal(s.share_seal_lev_status,0);assert.equal(s.share_destiny_status,0);
 f.p.updateRole({lev:75});s=dgnSharing(data,f.p).panel;assert.equal(s.share_seal_lev_status,1);assert.equal(s.share_destiny_status,0);
 f.p.updateRole({lev:100});s=dgnSharing(data,f.p).panel;assert.equal(s.share_destiny_status,1);
});
test('activated envoy slots donate their own progress, and borrowers never recursively become donors',t=>{
 const f=fixture(t);f.p.set('dgn',{status:2,level:331,unlock:0,slots:Object.fromEntries(f.heroes.map(h=>[h.id,{hero_id:h.id,cd:0,put_lev:h.id===7?10:1}]))});
 for(const h of f.heroes.slice(0,6))h.lev=1;
 const donor=dgnEffectiveHero(data,f.p,f.heroes[0]),borrower=dgnEffectiveHero(data,f.p,f.h);
 assert.equal(donor.lev,331);assert.equal(donor.weapon_list[0].lev,31);assert.equal(donor.dragon_weapon_lev,undefined);assert.equal(donor.dragon_eqm_list.length,0);
 assert.equal(borrower.lev,331);assert.equal(borrower.weapon_list[0].lev,31);assert.equal(dgnSharing(data,f.p).panel.eqm_hero_id,6);
});
test('shared exclusive weapon milestones feed the whole team aura and the actual opening barrier',t=>{
 const f=fixture(t);f.h.base_id=105020;f.h.weapon_list[0].base_id=11105020;
 const shared=ourUnits(f.ctx,f.p);assert.equal(shared.find(u=>u.id===7)!.dragon_vein_status,1);
 for(const h of f.heroes.slice(0,6))h.weapon_list[0].lev=0;
 const low=ourUnits(f.ctx,f.p);assert.equal(shared.find(u=>u.id===1)!.critRateBonus-low.find(u=>u.id===1)!.critRateBonus,3000);
 for(const h of f.heroes.slice(0,6))h.weapon_list[0].lev=100;
 const high=ourUnits(f.ctx,f.p).find(u=>u.id===7)!;assert.equal(high.openingShieldPct,20);
 const proto=new HeroModule().heroToProto(f.h,data,f.p);assert.equal(high.critRateBonus,(proto.attr_list as any[]).find(a=>a.key===77).value);
});
test('real donor unequip immediately withdraws virtual gear from every borrower and refreshes the shared-effects panel',t=>{
 const f=fixture(t),handlers=new Map<number,any>(),packets:any[]=[];f.ctx.session.send=(cmd:number,payload:any)=>packets.push({cmd,payload});new HeroModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 handlers.get(20011)({...f.ctx,cmd:20011,data:{hero_id:1,eqm_id:4}});
 assert.equal(packets.findLast(p=>p.cmd===20011).payload.res,1);assert.equal(packets.findLast(p=>p.cmd===20000).payload.list.find((h:any)=>h.id===7).dragon_eqm_list.length,0);
 assert.equal(packets.findLast(p=>p.cmd===12601).payload.share_eqm_status,0);assert.equal(f.p.read<any>('bag').items.find((e:any)=>e.id===14).num,1);
});
