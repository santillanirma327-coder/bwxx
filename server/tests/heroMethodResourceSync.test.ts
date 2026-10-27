import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {BagModule} from '../src/game/modules/bag.ts';import {addItem} from '../src/game/services/item.ts';
function fixture(t:TestContext){const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'method-resource',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'兵法资源',lev:200,career:0,sex:1,realm:1,gold:0}));p.set('bag',{items:[],next_id:1000});p.set('wallet',{res:{'-93':0,'-94':0}});p.flush(true);const packets:any[]=[],world:any={getOnline:(rid:number)=>rid===p.rid?session:undefined},session:any={world,player:p,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};new BagModule().onEnter({world,session}as any);packets.length=0;return{p,repo,packets};}
const settle=()=>new Promise(r=>setTimeout(r,25));
test('real bag rewards publish the original role method resources immediately and unrelated items do not repeat them',async t=>{
 const f=fixture(t);f.p.commitMutation(()=>{addItem(f.p,1000140,500);addItem(f.p,1000141,450)});await settle();assert.deepEqual(f.packets.filter(p=>p.cmd===12001),[{cmd:12001,data:{attrs:[{key:-93,val:500},{key:-94,val:450}]}}]);f.packets.length=0;f.p.commitMutation(()=>addItem(f.p,1000001,1));await settle();assert.ok(!f.packets.some(p=>p.cmd===12001));
});
test('a rolled-back physical reward cannot publish a temporary role balance on the scheduled observer',async t=>{
 const f=fixture(t),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);throw Error('rollback')};assert.throws(()=>f.p.commitMutation(()=>addItem(f.p,1000140,500)));await settle();assert.deepEqual(f.p.read<any>('bag').items,[]);assert.ok(!f.packets.some(p=>p.cmd===12001));
});
