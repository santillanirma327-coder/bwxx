import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HorseModule, grantHorse } from '../src/game/modules/horse.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

function fixture() {
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');
  const account=repo.findOrCreateAccount({account:'horse-equip',zoneId:1});
  const row=repo.createRole({accountId:account.id,zoneId:1,name:'Horse',career:0,sex:1,realm:0,lev:160,gold:0});
  const player=new Player(repo,row),packets:{cmd:number;data:any}[]=[];
  const world:any={deps:{...WORLD_DEPS(data),repo},log:{info(){},warn(){},error(){}},getOnline(){return session;}};
  const session:any={world,player,send(cmd:number,payload:any){packets.push({cmd,data:structuredClone(payload)});}};
  const handlers=new Map<number,any>();new HorseModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  player.set('hero',{next_id:3,heroes:[createHero(105010,1,100,12),createHero(205030,2,100,12)],max_num:100,buy_count:0});
  const call=(cmd:number,payload:any)=>{packets.length=0;handlers.get(cmd)({cmd,data:payload,world,session});return packets.findLast(p=>p.cmd===cmd)?.data;};
  const heroes=()=>getHeroes(player).heroes;
  const save=()=>structuredClone(heroes());
  const reload=()=>getHeroes(new Player(repo,repo.getRole(player.rid)!)).heroes;
  const horse=(base:number)=>grantHorse(player,base).id;
  return {db,repo,player,call,heroes,save,reload,horse};
}

test('horse swaps within one hero preserve two independent instances and positions',()=>{
  const f=fixture();try{
    const first=f.horse(7000101),second=f.horse(7000102);
    assert.equal(f.call(20055,{hero_id:1,pos:1,item_id:first}).res,1);
    assert.equal(f.call(20055,{hero_id:1,pos:2,item_id:second}).res,1);
    assert.equal(f.call(20057,{src_hero_id:1,src_pos:1,tar_hero_id:1,tar_pos:2}).res,1);
    assert.deepEqual(f.heroes()[0].horse_list.map(h=>[h.pos,h.id]).sort(),[[1,second],[2,first]]);
    assert.deepEqual(f.reload(),f.save());
  }finally{f.db.close();}
});

test('same horse slot swap is an idempotent no-op rather than duplicating one mount and deleting another',()=>{
  const f=fixture();try{
    f.call(20055,{hero_id:1,pos:1,item_id:f.horse(7000101)});
    f.call(20055,{hero_id:1,pos:2,item_id:f.horse(7000102)});
    const before=f.save();assert.equal(f.call(20057,{src_hero_id:1,src_pos:1,tar_hero_id:1,tar_pos:1}).res,1);
    assert.deepEqual(f.save(),before);
  }finally{f.db.close();}
});

test('horse swap cannot bypass hero suitability or the second-slot level and star gates',()=>{
  for(const mode of['suit','star','level','position']){
    const f=fixture();try{
      const id=f.horse(mode==='suit'?7000302:7000101);f.call(20055,{hero_id:1,pos:1,item_id:id});
      if(mode==='star')f.heroes()[1].star=11;if(mode==='level')f.player.row.lev=149;
      const before=f.save();const pos=mode==='suit'?1:mode==='position'?1.5:2;
      assert.equal(f.call(20057,{src_hero_id:1,src_pos:1,tar_hero_id:2,tar_pos:pos}).res,0,mode);
      assert.deepEqual(f.save(),before,mode);
    }finally{f.db.close();}
  }
});

test('one horse instance cannot be assigned to two heroes or slots',()=>{
  const f=fixture();try{
    const id=f.horse(7000101);assert.equal(f.call(20055,{hero_id:1,pos:1,item_id:id}).res,1);
    const before=f.save();
    for(const [hero_id,pos]of[[2,1],[1,2]]){assert.equal(f.call(20055,{hero_id,pos,item_id:id}).res,0);assert.deepEqual(f.save(),before);}
  }finally{f.db.close();}
});

test('horse transfer to an empty slot preserves its exact instance attributes and persists both heroes',()=>{
  const f=fixture();try{
    const id=grantHorse(f.player,7000101,7,2,1).id;
    f.call(20055,{hero_id:1,pos:1,item_id:id});const before=structuredClone(f.heroes()[0].horse_list[0]);
    assert.equal(f.call(20057,{src_hero_id:1,src_pos:1,tar_hero_id:2,tar_pos:1}).res,1);
    assert.equal(f.heroes()[0].horse_list.length,0);assert.deepEqual(f.heroes()[1].horse_list,[before]);
    assert.deepEqual(f.reload(),f.save());
    assert.equal(f.call(20057,{src_hero_id:2,src_pos:1,tar_hero_id:1,tar_pos:2}).res,1);
    assert.deepEqual(f.heroes()[0].horse_list,[{...before,pos:2}]);assert.equal(f.heroes()[1].horse_list.length,0);
    assert.deepEqual(f.reload(),f.save());
  }finally{f.db.close();}
});

test('horse equipment rejects invalid raw positions without rounding or mutating another slot',()=>{
  const f=fixture();try{
    const id=f.horse(7000101);f.call(20055,{hero_id:1,pos:1,item_id:id});const before=f.save();
    for(const pos of[-1,0,1.5,3]){
      assert.equal(f.call(20055,{hero_id:1,pos,item_id:id}).res,0);
      assert.equal(f.call(20056,{hero_id:1,pos}).res,0);assert.deepEqual(f.save(),before);
    }
  }finally{f.db.close();}
});

test('horse swap rolls back both equipped lists after a durable write failure and retries exactly once',()=>{
  const f=fixture();try{
    f.call(20055,{hero_id:1,pos:1,item_id:f.horse(7000101)});
    f.call(20055,{hero_id:2,pos:1,item_id:f.horse(7000102)});
    const before=f.save(),saveModule=f.repo.saveModule.bind(f.repo);let failed=false;
    f.repo.saveModule=(rid,key,value)=>{saveModule(rid,key,value);if(key==='hero'&&!failed){failed=true;throw new Error('injected partial write');}};
    const payload={src_hero_id:1,src_pos:1,tar_hero_id:2,tar_pos:1};
    assert.equal(f.call(20057,payload).res,0);assert.equal(failed,true);
    assert.deepEqual(f.save(),before);assert.deepEqual(f.reload(),before);
    assert.equal(f.call(20057,payload).res,1);
    assert.equal(f.heroes()[0].horse_list[0].id,before[1].horse_list[0].id);
    assert.equal(f.heroes()[1].horse_list[0].id,before[0].horse_list[0].id);
    assert.deepEqual(f.reload(),f.save());
  }finally{f.db.close();}
});
