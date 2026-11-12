/** Real Session takeover/switch must reject damaged or copied tournament preferences before binding. */
import assert from 'node:assert/strict';import {test} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {World} from '../src/game/world.ts';import {Session} from '../src/game/session.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {createModules} from '../src/game/modules/index.ts';
const data=new GameData('data/config');
for(const raw of ['null','[]','{broken','copied'])test('default login preserves actual owning sessions and SQL before a malformed tournament bind: '+raw,async t=>{
 const db=new Db(':memory:'),repo=new Repo(db),now=1794488400,world=new World({...WORLD_DEPS(data),repo,config:{zoneId:1,openTime:now-864000,platform:'warlords-login'}} as any);world.now=()=>now;world.log.error=()=>{};const packets:any[]=[];t.after(()=>{world.stop();db.close();});
 const a=repo.findOrCreateAccount({account:'war-login-'+raw,zoneId:1}),make=(name:string)=>new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name,lev:80,career:0,sex:1,realm:1,gold:0}),()=>now),p=make('逐鹿原会话'),other=make('逐鹿切换');
 p.set('warlords',{version:1,zone:1,owner:p.rid,observed:now,positions:{}});assert.ok(p.flush(true));p.read('warlords');
 const session=(id:string)=>{const s=new Session({id,close(){}} as any,{sendFrame(_c:any,cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}} as any,world);s.account=a;s.state=1;world.addSession(s);return s;};
 const old=session('old'),candidate=session('candidate');old.player=p;old.state=2;world.addOnline(old);const handlers=new Map<number,any>();for(const m of createModules())m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 const bad=raw==='copied'?JSON.stringify({version:1,zone:1,owner:other.rid,observed:now,positions:{}}):raw;
 for(const rid of [p.rid,other.rid])db.run('INSERT OR REPLACE INTO role_module(rid,module,data,updated_at) VALUES (?,?,?,?)',rid,'warlords',bad,now);
 const before={roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),global:db.all('SELECT * FROM global_kv ORDER BY k')};
 const call=(s:Session,rid:number)=>handlers.get(10006)!({world,session:s,cmd:10006,data:{rid},reply:(cmd:number,value:any)=>s.send(cmd,value)});
 await call(candidate,p.rid);assert.equal(candidate.player,null);assert.equal(old.player,p);assert.equal(world.getOnline(p.rid),old);
 await call(old,other.rid);assert.equal(old.player,p);assert.equal(world.getOnline(p.rid),old);assert.equal(world.getOnline(other.rid),undefined);
 assert.deepEqual({roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),global:db.all('SELECT * FROM global_kv ORDER BY k')},before);assert.ok(packets.filter(p=>p.cmd===10006).every(p=>p.data.code===0));
});
