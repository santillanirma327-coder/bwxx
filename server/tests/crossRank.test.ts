import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { RankModule } from '../src/game/modules/rank.ts';
import { SystemSettingsModule } from '../src/game/modules/systemSettings.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { getArtifactSave } from '../src/game/modules/artifact.ts';
import { heroCollectionScore, artifactCollectionScore } from '../src/game/services/crossRank.ts';
import { systemSettings } from '../src/game/services/systemSettings.ts';
import { getByLabel } from '../src/game/services/wallet.ts';
import { addItem } from '../src/game/services/item.ts';
import { ByteWriter, encode } from '../src/net/codec.ts';

const data=new GameData('data/config'),schema=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(){
  const db=new Db(':memory:'),repo=new Repo(db),world=new World({...WORLD_DEPS(data),repo} as any);
  world.deps.config.worldLevel=108;world.now=()=>Date.parse('2026-10-23T15:59:59Z')/1000;
  const players:Player[]=[],packets:any[]=[],handlers=new Map<number,any>();
  const add=(zone=1)=>{
    const a=repo.findOrCreateAccount({account:'cross'+players.length,zoneId:zone});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name:'Cross'+players.length,lev:200,career:0,sex:1,realm:0,gold:0}));
    players.push(p);return p;
  };
  const heroes=(p:Player,stars:number[])=>{
    p.set('hero',{heroes:stars.map((s,i)=>createHero(105010,i+1,100,s)),next_id:stars.length+1,max_num:100,buy_count:0});
    assert.equal(p.flush(true),true);
  };
  const artifact=(p:Player,id:number,star:number,count=1,change=0)=>{
    const s=getArtifactSave(p);s.owned[id]=count;s.progress![id]={lev:100,star,change_lev:change};
    p.markDirty('artifact');assert.equal(p.flush(true),true);
  };
  const p=add(),session:any={player:p,world,send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};
  world.onlineByRid.set(p.rid,session);
  new RankModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  new SystemSettingsModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  const call=(cmd:number,args={})=>{
    packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});
    for(const packet of packets)if(schema[packet.cmd])encode(schema[packet.cmd],packet.data,new ByteWriter(),{fillDefaults:false});
  };
  const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;
  return{db,repo,world,players,add,heroes,artifact,session,call,last};
}

test('cross hero rank compares star counts instead of FC, includes offline other zones and uses exact native extras',()=>{
  const f=fixture();try{
    const [p]=f.players,q=f.add(2),r=f.add();f.heroes(p,[10,9,9]);f.heroes(q,[10,10]);f.heroes(r,[9,9,9]);
    f.call(15001,{type:18,num:50});const rank=f.last(15001);
    assert.equal(rank.total,2);assert.deepEqual(rank.list.map((r:any)=>[r.role_id,r.zone_id,r.val1,r.val2]),[[q.rid,2,10,2],[p.rid,1,10,1]]);
    assert.equal(rank.self_rank,2);assert.equal(rank.self_val2,1);assert.equal(rank.list[1].val3,2);
    assert.deepEqual(rank.list[1].extra,[{extra1:105010,extra2:10,extra3:100,extra4:0}]);
    assert.equal(rank.list[0].looks.find((l:any)=>l.key===3).val,10501001);
    assert.deepEqual(f.repo.allRoles().map(p=>p.rid),[p.rid,r.rid]);
  }finally{f.db.close();}
});
test('cross hero rank compares lower star tiers and stable creation order; twelve-star native label and awakening extra differ',()=>{
  const f=fixture();try{
    const p=f.players[0],q=f.add(),r=f.add();f.heroes(p,[10,9]);f.heroes(q,[10,9,9]);f.heroes(r,[10,9,9]);
    f.call(15001,{type:18});assert.deepEqual(f.last(15001).list.map((r:any)=>r.id),[q.rid,r.rid,p.rid]);
    getHeroes(p).heroes[0].star=12;getHeroes(p).heroes[0].wake_lev=1;p.markDirty('hero');
    f.call(15001,{type:18});const rank=f.last(15001);assert.equal(rank.list[0].id,p.rid);assert.equal(rank.self_val1,12);assert.equal(rank.self_val2,1);assert.equal(rank.list[0].extra[0].extra4,1);
  }finally{f.db.close();}
});
test('cross boards cap at fifty qualified real players, paginate and preserve own collection score outside the board',()=>{
  const f=fixture();try{
    const p=f.players[0];f.heroes(p,[10]);
    for(let i=0;i<52;i++)f.heroes(f.add(i%2+1),[12]);
    f.call(15001,{type:18,page:3,num:20});const rank=f.last(15001);assert.equal(rank.total,50);assert.equal(rank.list.length,10);assert.equal(rank.list[0].rank,41);assert.equal(rank.self_rank,0);assert.equal(rank.self_val1,10);assert.equal(rank.self_val2,1);
  }finally{f.db.close();}
});
test('cross artifact rank counts orange ownership mirrors once, unites spare zero-star copies and exposes only best per type',()=>{
  const f=fixture();try{
    const p=f.players[0];f.artifact(p,13040010,5,3,1);addItem(p,13040010,3);p.flush(true);
    f.artifact(p,13040020,4);f.artifact(p,13030010,5,50);
    const s=artifactCollectionScore(p,data)!;assert.equal(s.val1,101000000000002);assert.equal(s.val2,0);
    assert.deepEqual(s.extra,[{extra1:13040010,extra2:5,extra3:100,extra4:1},{extra1:13040020,extra2:4,extra3:100,extra4:0}]);
    f.call(15001,{type:20});assert.equal(f.last(15001).self_val1,s.val1);assert.equal(f.last(15001).total,1);
  }finally{f.db.close();}
});
test('cross artifact rank gives seven/six-star counts priority over packed five/zero-star fields',()=>{
  const f=fixture();try{
    const p=f.players[0],q=f.add(2),r=f.add();f.artifact(p,13040010,5,500);f.artifact(q,13040010,7);f.artifact(r,13040020,6,2);
    f.call(15001,{type:20});const a=f.last(15001);
    assert.deepEqual(a.list.map((r:any)=>r.id),[q.rid,r.rid,p.rid]);assert.equal(a.list[0].val2,1000000);assert.equal(a.list[1].val2,1000);assert.equal(a.list[1].val1,1);
  }finally{f.db.close();}
});
test('cross rank world gate and empty boards cannot mint worship rewards; two populated boards are independent',()=>{
  const f=fixture();try{
    for(const type of [18,20]){f.call(15006,{type});assert.equal(f.last(15006).res,0);}
    f.heroes(f.players[0],[10]);f.artifact(f.players[0],13040010,0);
    f.world.deps.config.worldLevel=107;
    for(const type of [18,20]){f.call(15001,{type});assert.equal(f.last(15001).total,0);assert.equal(f.last(15001).is_worship,1);f.call(15006,{type});assert.equal(f.last(15006).res,0);}
    f.world.deps.config.worldLevel=108;
    for(const type of [18,20]){f.call(15006,{type});assert.equal(f.last(15006).res,1);f.call(15006,{type});assert.equal(f.last(15006).res,0);}
    assert.equal(getByLabel(f.players[0],'prestige'),100);
    f.world.now=()=>Date.parse('2026-10-23T16:00:00Z')/1000;f.call(15006,{type:18});assert.equal(f.last(15006).res,1);
    f.world.now=()=>Date.parse('2026-10-23T15:59:59Z')/1000;f.call(15006,{type:18});assert.equal(f.last(15006).res,0);
  }finally{f.db.close();}
});
test('cross privacy saves through native settings, redacts both boards on wire and survives reload',()=>{
  const f=fixture();try{
    const p=f.players[0];f.heroes(p,[10]);f.artifact(p,13040010,3);
    f.call(11101);assert.deepEqual(JSON.parse(f.last(11101).content),{});
    f.call(11102,{content:JSON.stringify({kf_rank_18:'hidden',kf_rank_20:'hidden',music:0})});assert.equal(f.last(11102).res,1);
    for(const type of [18,20]){f.call(15001,{type});assert.equal(f.last(15001).list[0].desc,'hidden');assert.deepEqual(f.last(15001).list[0].extra,[]);}
    assert.equal(systemSettings(new Player(f.repo,f.repo.getRole(p.rid)!)).kf_rank_18,'hidden');
    f.call(11102,{content:'{"kf_rank_18":"","kf_rank_20":"hidden"}'});f.call(15001,{type:18});assert.equal(f.last(15001).list[0].extra.length,1);
    f.call(15001,{type:20});assert.deepEqual(f.last(15001).list[0].extra,[]);
  }finally{f.db.close();}
});
test('settings invalid JSON/prototype roots/oversize are rejected and partial DB write rolls back memory and durable privacy',()=>{
  const f=fixture();try{
    f.call(11102,{content:'{"kf_rank_18":"hidden"}'});const original=f.repo.saveModule.bind(f.repo);
    for(const content of ['{','[]','null','1','{"__proto__":{}}','{"constructor":1}','{"a":"'+ 'x'.repeat(17000)+'"}']){
      f.call(11102,{content});assert.equal(f.last(11102).res,0);assert.equal(systemSettings(f.players[0]).kf_rank_18,'hidden');
    }
    f.repo.saveModule=(...args)=>{original(...args);throw Error('injected write failure');};
    f.call(11102,{content:'{"kf_rank_18":""}'});assert.equal(f.last(11102).res,0);f.repo.saveModule=original;
    assert.equal(systemSettings(f.players[0]).kf_rank_18,'hidden');assert.equal(f.repo.loadModule<any>(f.players[0].rid,'systemSettings',{}).kf_rank_18,'hidden');
  }finally{f.db.close();}
});
test('cross worship partial persistence failure rolls back reward and board marker together',()=>{
  const f=fixture();try{
    const p=f.players[0];f.heroes(p,[10]);const original=f.repo.saveModule.bind(f.repo);
    f.repo.saveModule=(...args)=>{original(...args);throw Error('injected worship');};f.call(15006,{type:18});assert.equal(f.last(15006).res,0);assert.equal(getByLabel(p,'prestige'),0);
    f.repo.saveModule=original;f.call(15001,{type:18});assert.equal(f.last(15001).is_worship,0);f.call(15006,{type:18});assert.equal(f.last(15006).res,1);assert.equal(getByLabel(p,'prestige'),50);
  }finally{f.db.close();}
});
