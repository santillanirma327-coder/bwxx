import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
import {DuanModule} from '../src/game/modules/duan.ts';
import {configureMirrorOccurrence,mirrorSource,assertMirrorSave} from '../src/game/services/duanMirrorState.ts';
import {mirrorCompetition} from '../src/game/services/duanMirrorCompetition.ts';
import {mirrorConfig,mirrorProgress,assertMirrorProgress} from '../src/game/services/duanMirrorRules.ts';
import {duanConfig} from '../src/game/services/duanRules.ts';
import {readFileSync} from 'node:fs';import {ByteWriter,ByteReader,encode,decode} from '../src/net/codec.ts';
const start=Date.parse('2026-11-11T00:00:00+08:00')/1000,end=start+3*86400;
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());let now=start+3600;
 const a=repo.findOrCreateAccount({account:'mirror-competition',zoneId:1}),row=repo.createRole({accountId:a.id,zoneId:1,name:'镜像购次',lev:160,career:0,sex:1,realm:0,gold:0});let p=new Player(repo,row,()=>now);
 p.set('wallet',{res:{'-3':6000}});assert.ok(p.flush(true));
 const packets:any[]=[],handlers=new Map<number,any>(),world:any={deps:{...WORLD_DEPS(data),repo,config:{...WORLD_DEPS(data).config,worldLevel:160,openTime:start}},now:()=>now,log:{error(){}}};configureMirrorOccurrence(world,{id:'isolated-quota',start,end});
 const session:any={world,get player(){return p;},send:(cmd:number,data:any)=>packets.push({cmd,data})},ctx:any={world,session,cmd:14301,data:{sys_type:2},reply:(cmd:number,data:any)=>session.send(cmd,data)};
 new DuanModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 return{db,repo,data,ctx,packets,get p(){return p;},clock(n:number){now=n;},cold(){p=new Player(repo,repo.getRole(row.rid)!,()=>now);},sql:()=>db.all('SELECT * FROM role_module ORDER BY module'),call(cmd=14301,args:any={sys_type:2}){ctx.cmd=cmd;ctx.data=args;packets.length=0;handlers.get(cmd)(ctx);return packets.findLast(p=>p.cmd===cmd)?.data;}};
}
test('mirror queries project five free opportunities without creating any save, hero or ordinary season',t=>{
 const f=fixture(t),before=f.sql(),dirty=f.p.dirtyCount,packet=f.call();assert.equal(packet.sys_type,2);assert.equal(packet.left_count,5);assert.equal(packet.free_count,5);assert.equal(packet.left_buy_count,5);assert.equal(packet.season_end_time,end);assert.equal(packet.level,1);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,dirty);assert.equal(f.p.read('kfLolMirror'),undefined);assert.equal(f.p.read('hero'),undefined);assert.equal(f.p.read('kfLol'),undefined);
});
test('five purchases cost exactly250, create five independent unused chances and the sixth costs nothing',t=>{
 const f=fixture(t);for(let i=1;i<=5;i++){assert.equal(f.call(14313).res,1);assert.deepEqual(f.packets.map(p=>p.cmd),[14313,14301]);assert.equal(f.packets[1].data.left_count,5+i);assert.equal(f.packets[1].data.left_buy_count,5-i);assert.equal(f.p.read<any>('wallet').res['-3'],6000-i*50);}
 const before=f.sql();assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);f.cold();assert.equal(f.call().left_count,10);assert.equal(mirrorCompetition(f.ctx).competition.quota.paidUsed,0);assert.equal(f.p.read('kfLol'),undefined);
});
test('actual SQL wallet and mirror replacement cannot be hidden by warm sources',t=>{
 const f=fixture(t);assert.equal(f.call(14313).res,1);const good=JSON.stringify(f.p.read('kfLolMirror'));
 for(const module of ['wallet','kfLolMirror']){const saved=f.repo.loadModule(f.p.rid,module,undefined);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','null',f.p.rid,module);const before=f.sql();assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.saveAll(),false);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(saved),f.p.rid,module);}
 assert.equal(JSON.stringify(f.p.read('kfLolMirror')),good);assert.equal(f.call(14313).res,1);
});
test('insufficient or invalid pending wallet preserves all opportunities and source evidence',t=>{
 const f=fixture(t);for(const wallet of [{res:{'-3':49}},null,{res:{'-3':-1}}]){f.p.set('wallet',wallet);const before=f.sql();assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.read('kfLolMirror'),undefined);}
});
test('partial wallet and quota writes roll back together and a cold repaired retry charges once',t=>{
 const f=fixture(t),save=f.repo.saveModule.bind(f.repo),before=f.sql();f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='kfLolMirror')throw Error('injected-partial');};assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.read<any>('wallet').res['-3'],6000);assert.equal(f.p.read('kfLolMirror'),undefined);f.repo.saveModule=save;f.cold();assert.equal(f.call(14313).res,1);assert.equal(f.p.read<any>('wallet').res['-3'],5950);assert.equal(mirrorCompetition(f.ctx).quota.bought,1);
});
test('Shanghai midnight resets only detached query quota then persists on purchase; rollback never restores spent rights',t=>{
 const f=fixture(t);assert.equal(f.call(14313).res,1);f.clock(start+86400);const before=f.sql();assert.equal(f.call().today_buy_count,0);assert.equal(f.call().free_count,5);assert.deepEqual(f.sql(),before);assert.equal(f.call(14313).res,1);assert.equal(f.p.read<any>('wallet').res['-3'],5900);f.clock(start+3600);const saved=f.sql();assert.equal(f.call(),undefined);assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),saved);f.clock(start+86400);f.cold();assert.equal(f.call().today_buy_count,1);
});
test('source validator refuses quota rollback, future dates and dropping purchased evidence through background save',t=>{
 const f=fixture(t);f.call(14313);const before=mirrorSource(f.ctx)!;for(const change of ['drop','bought','date','max']){const after=structuredClone(before),s=after.events['isolated-quota'];if(change==='drop')delete s.competition;else if(change==='bought')s.competition!.quota.bought=0;else if(change==='date')s.competition!.quota.day='2099-01-01';else s.competition!.progress.maxLevel=0;assert.throws(()=>assertMirrorSave(after,before),change);f.p.set('kfLolMirror',after);const sql=f.sql();assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),sql);f.p.set('kfLolMirror',before);}
});
test('exact expiry and level gates refuse charge; historical default cannot open a new season',t=>{
 const f=fixture(t);f.clock(end);const before=f.sql();assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);f.clock(start+3600);f.ctx.world.deps.config.worldLevel=99;assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);
});
test('shared packet schemas encode the actual mirror panel and success/rejection without defaults',t=>{
 const f=fixture(t),schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));for(const cmd of [14301,14313]){const packet=f.call(cmd),w=new ByteWriter();encode(schemas[cmd],packet,w,{fillDefaults:false});assert.equal(decode(schemas[cmd],new ByteReader(w.toBuffer())).sys_type,2);}assert.equal(f.call(14302,{sys_type:2,type:0,is_skip:0}).res,0);
});
test('committed notification failure never emits a rejection or undoes the purchased right',t=>{
 const f=fixture(t),send=f.ctx.session.send;f.ctx.session.send=(cmd,data)=>{if(cmd===14313&&data.res===1)throw Error('notify-failure');send(cmd,data);};f.call(14313);assert.equal(f.p.read<any>('wallet').res['-3'],5950);assert.equal(f.call().today_buy_count,1);assert.equal(mirrorCompetition(f.ctx).quota.left,6);
});
test('real15 mirror ranks preserve one-win and best-of-three promotion boundaries independently of22 ordinary ranks',t=>{
 const f=fixture(t),c=mirrorConfig(f.data);assert.equal(c.ranks.length,15);assert.equal(duanConfig(f.data).ranks.length,22);assert.deepEqual(c.prices,[50,50,50,50,50]);
 for(let level=1;level<=15;level++){
  let p={level,maxLevel:level,exp:level===15?0:c.ranks[level-1].need_exp-1,cache:0,point:1000,adv:[] as number[]};const win={win:true,experience:20,points:12,promotionLoss:4};
  p=mirrorProgress(f.data,p,win);assert.equal(p.level,level);if(level===15){assert.deepEqual(p.adv,[]);continue;}assert.equal(p.adv.length,level<=6?1:3);p=mirrorProgress(f.data,p,win);if(level<=6)assert.equal(p.level,level+1);else{assert.equal(p.level,level);assert.deepEqual(p.adv,[1,0,0]);p=mirrorProgress(f.data,p,{win:false,experience:-3,points:-8,promotionLoss:4});assert.deepEqual(p.adv,[1,2,0]);p=mirrorProgress(f.data,p,win);assert.equal(p.level,level+1);}assertMirrorProgress(f.data,p);
 }
 assert.throws(()=>assertMirrorProgress(f.data,{level:16,maxLevel:16,exp:0,cache:0,point:1000,adv:[]}));
});
for(const bad of [0,-1,true,1.5,undefined])test('invalid mirror price '+String(bad)+' cannot consume wallet or rights',t=>{const f=fixture(t);f.data.record<any>('act_kfdan_data','3',1)!.gold=bad;const before=f.sql();assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);});
