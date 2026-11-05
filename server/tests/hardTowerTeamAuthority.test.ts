import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RgmanModule,getRgmanSave} from '../src/game/modules/rgman.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {World} from '../src/game/world.ts';
import {Session} from '../src/game/session.ts';
import {LoginModule} from '../src/game/modules/login.ts';

function fixture(t:any){
  const db=new Db(':memory:');t.after(()=>db.close());const repo=new Repo(db),data=new GameData('data/config'),account=repo.findOrCreateAccount({account:'hard-team',zoneId:1});
  const row=repo.createRole({accountId:account.id,zoneId:1,name:'困难布阵来源',lev:200,career:0,sex:1,realm:0,gold:0});let p=new Player(repo,row);
  const good={hard_pass:20,day:'2026-11-06',free_used:2,buy:1,buy_used:1,draws:[20],emb:{44:{1:1},45:{2:2}},metadata:{keep:7}};
  p.set('wallet',{res:{'-3':600}});p.set('hero',{heroes:[createHero(105010,1,1,1),createHero(105020,2,1,1)],next_id:3,max_num:100,buy_count:0});p.set('rgman',structuredClone(good));assert.ok(p.flush(true));getRgmanSave(p);
  const handlers=new Map<number,any>(),packets:any[]=[],world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1793899000,log:{info(){},error(){}},getOnline(){}};
  const session:any={get player(){return p;},send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};new RgmanModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  return{db,repo,world,packets,good,get p(){return p;},cold(){p=new Player(repo,repo.getRole(row.rid)!);},
    write:(value:unknown)=>db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(value),row.rid,'rgman'),
    sql:()=>db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module',row.rid),
    call:(cmd=11307,args:any={is_hard:1,buy_type:0})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});return packets.findLast(v=>v.cmd===cmd)?.data;}};
}
const invalid=[null,[],false,{46:{1:1}},{'044':{1:1}},{44:null},{44:[]},{44:{0:1}},{44:{7:1}},{44:{'01':1}},{44:{'1.5':1}},{44:{1:'1'}},{44:{1:0}},{44:{1:2147483648}},{44:{1:1,2:1}},{44:{1:1},45:{2:1}}];
for(const source of ['warm','cold','pending'])for(const emb of invalid)test(`hard saved team rejects ${source} ${JSON.stringify(emb)} before purchase or overwrite`,t=>{
  const f=fixture(t);if(source==='pending')f.p.set('rgman',{...f.good,emb});else{f.write({...f.good,emb});if(source==='cold')f.cold();}
  const before=f.sql(),pending=structuredClone(f.p.read('rgman'));assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('rgman'),pending);assert.equal(f.call(11310,{}),undefined);assert.ok(!f.packets.some(p=>[11310,14002,17021].includes(p.cmd)));assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
});
test('original formation save becomes durable before success and cold query preserves both teams',t=>{
  const f=fixture(t),list=[{type:44,pos_list:[{pos:3,id:1}]},{type:45,pos_list:[{pos:4,id:2}]}];assert.equal(f.call(11309,{list}).res,1);
  assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'rgman',null).emb,{44:{3:1},45:{4:2}});f.cold();assert.deepEqual(f.call(11310,{}).list,list);
});
test('partial formation write failure refuses success and keeps old teams, then retry persists once',t=>{
  const f=fixture(t),before=f.sql(),list=[{type:44,pos_list:[{pos:3,id:1}]},{type:45,pos_list:[{pos:4,id:2}]}],write=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...args)=>{write(...args);if(args[1]==='rgman')throw Error('team-partial');};assert.equal(f.call(11309,{list}).res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read<any>('rgman').emb,f.good.emb);f.repo.saveModule=write;
  assert.equal(f.call(11309,{list}).res,1);assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'rgman',null).emb,{44:{3:1},45:{4:2}});
});
for(const emb of [undefined,{}, {44:{}},{44:{1:999}}, {44:{1:1},45:{}}])test('empty partial and no-longer-owned saved teams remain valid '+JSON.stringify(emb),t=>{
  const f=fixture(t);f.write({...f.good,emb});f.cold();assert.equal(f.call().res,1);assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'rgman',null).emb,emb??{});assert.deepEqual(f.p.read<any>('rgman').metadata,{keep:7});
});
for(const source of ['warm','cold','pending'])for(const cmd of [10006,10007])test(`bad stored team rejects login/takeover ${source}/${cmd}, repair retries`,async t=>{
  const f=fixture(t),world=new World(f.world.deps),packets:any[]=[],handlers=new Map<number,any>();
  const session=new Session({id:'hard-team-new',close(){}} as any,{sendFrame(){}} as any,world);session.account=f.repo.getAccountById(f.p.row.account_id)!;session.state=1;world.addSession(session);
  const old=new Session({id:'hard-team-old',close(){}} as any,{sendFrame(){}} as any,world);
  if(source!=='cold'){old.player=f.p;old.account=session.account;world.addSession(old);world.addOnline(old);}
  if(source==='pending')f.p.set('rgman',{...f.good,emb:null});else f.write({...f.good,emb:null});const before=f.sql();
  new LoginModule().register({on:(id,h)=>handlers.set(id,h)});const ctx:any={cmd,data:{rid:f.p.rid},world,session,reply:(_id:number,value:any)=>packets.push(value)};
  await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/困难塔布阵/);assert.equal(session.player,null);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:old);assert.deepEqual(f.sql(),before);
  if(source==='pending')f.p.set('rgman',structuredClone(f.good));else f.write(f.good);await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
