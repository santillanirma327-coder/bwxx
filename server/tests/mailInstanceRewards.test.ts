import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {MailModule} from '../src/game/modules/mail.ts';
import {onBagChange} from '../src/game/services/item.ts';

const data = new GameData('data/config');
const observed=new WeakMap<Player,(()=>void)>();
onBagChange(player=>observed.get(player)?.());
const cases = [
  {name:'ordinary', base_id:5008010, lev:10, exattr:[{type:2,target:0,value:10,desc:'原强化'}]},
  {name:'weapon', base_id:11105010, lev:10, exattr:[{type:2,target:0,value:10,desc:'神兵强化'}]},
  {name:'seal', base_id:6001010, lev:3, exattr:[{type:3,target:0,value:3,desc:''},{type:4,target:0,value:2,desc:'精炼'},{type:11,target:0,value:7,desc:'天命'}]},
  {name:'jade', base_id:4000201, lev:3, exattr:[{type:7,target:0,value:3,desc:''},{type:8,target:0,value:12,desc:'当前经验'},{type:17,target:0,value:1,desc:'阶'},{type:20,target:0,value:13,desc:'洗炼'}]},
  {name:'jinnang', base_id:9030010, lev:0, exattr:[{type:30,target:120,value:1,desc:'原技能'}]},
];

for (const cmd of [16004,16007]) for (const reward of cases) for (const quantity of [1,3])
  test(`mail ${cmd} preserves ${quantity} independent ${reward.name} copies, old same-base stacks and exact source`, t => {
    const f=fixture(t,reward.base_id), original=structuredClone(f.p.read<any>('bag').items);
    const item={base_id:reward.base_id,quantity,bind:1,exattr:reward.exattr}, id=f.mail({items:[item]});
    const raw=f.repo.getMail(id,f.p.rid)!.items;
    f.call(cmd,{id}); f.success(cmd);
    const bag=f.p.read<any>('bag');
    assert.deepEqual(bag.items.slice(0,original.length),original);
    assert.equal(bag.next_id,1003+quantity);
    const copies=bag.items.slice(original.length);
    assert.deepEqual(copies,Array.from({length:quantity},(_,i)=>({id:1003+i,base_id:reward.base_id,num:1,bind:1,lev:reward.lev,exattr:reward.exattr})));
    assert.equal(f.repo.getMail(id,f.p.rid)!.items,raw); assert.equal(f.repo.getMail(id,f.p.rid)!.status,3);
    assert.deepEqual(f.packets.find(p=>p.cmd===17021)!.data.list,[{base_id:reward.base_id,num:quantity}]);
    f.sameCold(); const saved=f.snap(); f.call(cmd,{id}); assert.deepEqual(f.snap(),saved);
    if(quantity>1){copies[0].exattr[0].desc='only-first';assert.equal(copies[1].exattr[0].desc,reward.exattr[0].desc);}
  });

for(const cmd of [16004,16007]) for(const bind of [0,1]) test(`mail ${cmd} keeps untrained ${bind} rewards out of trained level-only stacks`,t=>{
  const f=fixture(t,5008010); const bag=f.p.read<any>('bag');bag.items=bag.items.filter((i:any)=>i.lev);f.p.markDirty('bag');assert.ok(f.p.flush(true));
  const before=structuredClone(bag.items),id=f.mail({items:[{base_id:5008010,quantity:4,bind,exattr:[]}]});
  f.call(cmd,{id});f.success(cmd);assert.deepEqual(bag.items.slice(0,before.length),before);
  assert.deepEqual(bag.items.at(-1),{id:1003,base_id:5008010,bind,num:4});f.sameCold();
});

for(const cmd of [16004,16007])test(`mail ${cmd} still aggregates ordinary same-base attachment entries into the original plain stack`,t=>{
  const f=fixture(t,5008010),before=structuredClone(f.p.read<any>('bag').items),id=f.mail({items:[{base_id:5008010,quantity:2,bind:1},{base_id:5008010,quantity:3,bind:1}]});
  f.call(cmd,{id});f.success(cmd);const bag=f.p.read<any>('bag');assert.equal(bag.items[0].num,9);assert.deepEqual(bag.items.slice(1),before.slice(1));assert.equal(bag.next_id,1003);f.sameCold();
});

for(const reward of cases.filter(r=>r.lev))test(`explicit ${reward.name} lev is mirrored into original native mail exattr and preserved`,t=>{
  const f=fixture(t,reward.base_id),id=f.mail({items:[{base_id:reward.base_id,quantity:1,bind:0,lev:reward.lev}]});
  f.call(16000);const projected=f.packets[0].data.mails[0].items[0];assert.equal(projected.exattr[0].value,reward.lev);
  f.call(16004,{id});f.success(16004);const item=f.p.read<any>('bag').items.at(-1);assert.equal(item.lev,reward.lev);assert.equal(item.bind,0);assert.deepEqual(item.exattr,projected.exattr);f.sameCold();
});

const invalid = [
  {base_id:11105010,lev:9,exattr:[{type:2,value:10}]},
  {base_id:11105010,exattr:[{type:2,value:10},{type:2,value:11}]},
  {base_id:11105010,exattr:[{type:2,value:32768}]},
  {base_id:11105010,lev:32768}, {base_id:11105010,lev:null},
  {base_id:9030010,exattr:[{type:30,value:2147483648}]},
  {base_id:9030010,exattr:[{type:30,value:1,desc:'字'.repeat(21846)}]},
  {base_id:2,quantity:1,exattr:[{type:2,value:10}]},
  {base_id:2,quantity:1,lev:1},
  {base_id:11105010,quantity:2147483647,exattr:[{type:2,value:10}]},
];
for(const [index,item]of invalid.entries())for(const cmd of [16004,16007])test(`mail ${cmd} atomically refuses impossible instance ${index}`,t=>{
  const f=fixture(t),id=f.mail({assets:[{type:-3,val:50}],items:[{quantity:1,bind:1,...item}]});f.p.set('unrelated',{pending:47});const before=f.snap();f.call(cmd,{id});assert.deepEqual(f.snap(),before);f.failed(cmd);
});

for(const cmd of [16004,16007])for(const raw of ['{broken','null','[]','{}','{"heroes":null}','{"heroes":[null]}','{"heroes":[{"jade_list":null}]}','{"heroes":[{"jade_list":[{"id":0}]}]}'])
  test(`mail ${cmd} checks independent durable hero before allocating: ${raw}`,t=>{
    const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,'hero');const id=f.mail({items:[{base_id:11105010,quantity:2,exattr:cases[1].exattr}]});const before=f.snap();f.call(cmd,{id});assert.deepEqual(f.snap(),before);f.failed(cmd);
  });

for(const cmd of [16004,16007])for(const source of ['sql','pending'])test(`mail ${cmd} prevents new IDs below ${source} equipped IDs then retries with the same full attachment`,t=>{
  const f=fixture(t),roster={heroes:[{id:1,jade_list:[{id:5000,base_id:4000201,pos:1}]}],metadata:{keep:'hero'}};
  if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(roster),f.p.rid,'hero');else f.p.set('hero',roster);
  const id=f.mail({items:[{base_id:11105010,quantity:2,exattr:cases[1].exattr}]});const before=f.snap();f.call(cmd,{id});assert.deepEqual(f.snap(),before);f.failed(cmd);
  f.p.read<any>('bag').next_id=5001;f.p.markDirty('bag');f.call(cmd,{id});f.success(cmd);assert.deepEqual(f.p.read<any>('bag').items.slice(-2).map((i:any)=>i.id),[5001,5002]);
  assert.deepEqual(f.repo.loadModule(f.p.rid,'hero',undefined),roster);
  if(source==='pending')f.sameCold();else {assert.deepEqual(f.p.read<any>('hero'),{heroes:[],metadata:{keep:'hero'}});assert.deepEqual(new Player(f.repo,f.repo.getRole(f.p.rid)!).read('bag'),f.p.read('bag'));}
});

for(const cmd of [16004,16007])test(`mail ${cmd} missing legacy bag starts above worn instances but excludes field-list IDs`,t=>{
  const f=fixture(t),rid=f.p.rid;f.db.run('DELETE FROM role_module WHERE rid=? AND module=?',rid,'bag');f.cold();f.p.set('hero',{heroes:[{id:1,jade_list:[{id:5000,base_id:4000201}],field_list:[{id:99999999}]}]});
  const id=f.mail({items:[{base_id:11105010,quantity:2,exattr:cases[1].exattr}]});f.call(cmd,{id});f.success(cmd);assert.deepEqual(f.p.read<any>('bag').items.map((i:any)=>i.id),[5001,5002]);f.sameCold();
});

for(const cmd of [16004,16007])test(`mail ${cmd} exhausted signed IDs reject every reward and exact restored allocator retries`,t=>{
  const f=fixture(t);f.p.read<any>('bag').next_id=0x7ffffffe;f.p.markDirty('bag');assert.ok(f.p.flush(true));const id=f.mail({assets:[{type:-3,val:50}],items:[{base_id:11105010,quantity:2,exattr:cases[1].exattr}]});
  const before=f.snap();f.call(cmd,{id});assert.deepEqual(f.snap(),before);f.failed(cmd);
  f.p.read<any>('bag').next_id=0x7ffffffd;f.p.markDirty('bag');f.call(cmd,{id});f.success(cmd);assert.equal(f.p.read<any>('bag').next_id,0x7fffffff);assert.deepEqual(f.p.read<any>('bag').items.slice(-2).map((i:any)=>i.id),[0x7ffffffd,0x7ffffffe]);f.sameCold();
});

test('native signed-array capacity accepts the exact last slot and refuses an entire multi-copy attachment beyond it',t=>{
  const f=fixture(t),bag={items:Array.from({length:32766},(_,i)=>({id:i+1,base_id:100030,num:1,bind:1})),next_id:32767};f.p.set('bag',bag);assert.ok(f.p.flush(true));
  const id=f.mail({items:[{base_id:11105010,quantity:2,exattr:cases[1].exattr}]});const before=f.snap();f.call(16004,{id});assert.deepEqual(f.snap(),before);f.failed(16004);
  f.db.run('UPDATE mail SET items=? WHERE id=?',JSON.stringify({items:[{base_id:11105010,quantity:1,exattr:cases[1].exattr}]}),id);f.call(16004,{id});f.success(16004);assert.equal(f.p.read<any>('bag').items.length,32767);f.sameCold();
});

for(const cmd of [16004,16007])test(`mail ${cmd} partial SQL failure rolls back all copies, levels, wallet, markers and pending then retries`,t=>{
  const f=fixture(t),id=f.mail({assets:[{type:-3,val:50}],items:[{base_id:11105010,quantity:3,bind:0,exattr:cases[1].exattr}]});f.p.set('unrelated',{pending:53});
  const save=f.repo.saveModule.bind(f.repo);let writes=0;f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('mail-instance-partial-sql');};
  const before=f.snap();f.call(cmd,{id});assert.ok(writes>=2);assert.deepEqual(f.snap(),before);f.failed(cmd);f.repo.saveModule=save;
  f.call(cmd,{id});f.success(cmd);assert.equal(f.p.read<any>('bag').items.length,6);assert.equal(f.p.read<any>('wallet').res['-3'],550);f.sameCold();
});

test('claim-all later ID overflow rolls back earlier full equipment mail and currency',t=>{
  const f=fixture(t);f.p.read<any>('bag').next_id=0x7ffffffd;f.p.markDirty('bag');assert.ok(f.p.flush(true));
  f.mail({assets:[{type:-3,val:50}],items:[{base_id:11105010,quantity:2,exattr:cases[1].exattr}]});f.mail({items:[{base_id:4000201,quantity:1,exattr:cases[3].exattr}]});
  const before=f.snap();f.call(16007);assert.deepEqual(f.snap(),before);f.failed(16007);
});

test('mixed physical entries preserve source instance order and notify once after every copy and marker are durable',t=>{
  const f=fixture(t),first=cases[1],last=cases[3];const notifications:{status:number;count:number}[]=[];
  const id=f.mail({items:[{base_id:first.base_id,quantity:2,exattr:first.exattr},{base_id:100030,quantity:3},{base_id:last.base_id,quantity:1,exattr:last.exattr},{base_id:100030,quantity:2}]});
  observed.set(f.p,()=>notifications.push({status:f.repo.getMail(id,f.p.rid)!.status,count:f.repo.loadModule<any>(f.p.rid,'bag',{}).items.length}));
  f.call(16004,{id});f.success(16004);assert.deepEqual(notifications,[{status:3,count:7}]);
  assert.deepEqual(f.p.read<any>('bag').items.slice(3).map((i:any)=>[i.id,i.base_id,i.num]),[[1003,first.base_id,1],[1004,first.base_id,1],[1005,100030,5],[1006,last.base_id,1]]);f.sameCold();
});

for(const cmd of [16004,16007])for(const raw of [null,[],{},'{broken',{heroes:[null]},{heroes:[{jade_list:[{id:-1}]}]}])test(`mail ${cmd} refuses malformed pending roster ${JSON.stringify(raw)} without notifications`,t=>{
  const f=fixture(t);f.p.set('hero',raw);const id=f.mail({items:[{base_id:11105010,quantity:2,exattr:cases[1].exattr}]});let notifications=0;observed.set(f.p,()=>notifications++);
  const before=f.snap();f.call(cmd,{id});assert.deepEqual(f.snap(),before);f.failed(cmd);assert.equal(notifications,0);
});

for(const cmd of [16004,16007])for(const raw of ['{broken','null'])test(`mail ${cmd} cold malformed roster ${raw} remains durable evidence`,t=>{
  const f=fixture(t),id=f.mail({items:[{base_id:11105010,quantity:1,exattr:cases[1].exattr}]});f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,'hero');f.cold();const before=f.snap();f.call(cmd,{id});assert.deepEqual(f.snap(),before);f.failed(cmd);
});

test('signed bag property maximum is preserved exactly with independent zero-level instances',t=>{
  const f=fixture(t),attrs=[{type:34,target:-2147483648,value:2147483647,desc:'边界属性'},{type:35,target:0,value:0,desc:''}],id=f.mail({items:[{base_id:9030010,quantity:2,bind:0,exattr:attrs}]});
  f.call(16004,{id});f.success(16004);const copies=f.p.read<any>('bag').items.slice(-2);assert.ok(copies.every((i:any)=>i.num===1&&i.lev===0));assert.deepEqual(copies[0].exattr,attrs);assert.deepEqual(copies[1].exattr,attrs);f.sameCold();
});

function fixture(t:TestContext,base=11105010){
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
  const a=repo.findOrCreateAccount({account:'mail-instances',zoneId:1});let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'邮件装备',lev:180,career:0,sex:1,realm:1,gold:0}));
  p.set('wallet',{res:{'-3':500},metadata:{keep:'wallet'}});
  p.set('bag',{next_id:1003,items:[{id:1000,base_id:base,num:4,bind:1},{id:1001,base_id:base,num:1,bind:1,lev:7,metadata:{keep:'trained'}},{id:1002,base_id:base,num:1,bind:1,lev:0,exattr:[{type:30,target:0,value:1,desc:'原旧实例'}],metadata:{keep:'item'}}],metadata:{keep:'bag'}});
  p.set('hero',{heroes:[],metadata:{keep:'hero'}});assert.ok(p.flush(true));
  const packets:{cmd:number;data:any}[]=[],handlers=new Map<number,Function>(),session:any={player:p,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};
  const world:any={deps:{repo,data},now:()=>1793663600,log:{info(){},error(){}}};new MailModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  return {db,repo,get p(){return p},packets,
    mail(attach:any){return repo.addMail({rid:p.rid,title:'原实例邮件',content:'保留内容',sender:'系统',items:JSON.stringify(attach),created_at:world.now(),expire_at:world.now()+86400});},
    call(cmd:number,args={}){packets.length=0;handlers.get(cmd)!({cmd,data:args,session,world,reply:session.send});},
    success(cmd:number){assert.equal(cmd===16004?packets.find(p=>p.cmd===cmd)?.data.code:packets.find(p=>p.cmd===cmd)?.data.error_code,1);},
    failed(cmd:number){assert.deepEqual(packets,[{cmd,data:cmd===16004?{code:0}:{error_code:2}}]);},
    cold(){p=new Player(repo,repo.getRole(p.rid)!);session.player=p;},
    snap(){return {sql:db.all('SELECT * FROM role_module ORDER BY module'),mails:db.all('SELECT * FROM mail ORDER BY id'),row:structuredClone(p.row),cache:structuredClone(['wallet','bag','hero','unrelated'].map(k=>[k,p.peek(k)])),dirty:p.dirtyCount};},
    sameCold(){const cold=new Player(repo,repo.getRole(p.rid)!);for(const key of ['wallet','bag','hero','unrelated'])assert.deepEqual(cold.read(key),p.peek(key));},
  };
}
