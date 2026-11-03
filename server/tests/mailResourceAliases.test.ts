import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {MailModule} from '../src/game/modules/mail.ts';
import {methodBalance,METHOD_RESOURCES} from '../src/game/services/heroMethodState.ts';
import {labelItemId,pushGainPopup,pushSilentGain,pushNotice} from '../src/game/services/rewards.ts';
import {RES_ITEM_BASE_ID,resourceLabelOfItem,labelToAttr} from '../src/game/services/attrs.ts';
import {ByteWriter,ByteReader,encode,decode} from '../src/net/codec.ts';

const data=new GameData('data/config');
const recv=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
const resources=Object.entries(RES_ITEM_BASE_ID).filter(([id])=>resourceLabelOfItem(Number(id))).map(([id,label])=>{
  const source=data.record<{item_id:number}>('assets_data','type',label);
  assert.ok(source);assert.equal(Number(id),source.item_id,'original assets_data item ID');
  return {bid:source.item_id,label,attr:labelToAttr(label)!};
});
const aliases=resources.filter(r=>[21,55,56,62,67,69,74,75,76].includes(r.bid));
assert.equal(resources.length,32);assert.equal(aliases.length,9);
const physical={base_id:100030,quantity:2,bind:0};
const compactState=(state:Record<string,unknown>)=>Object.fromEntries(Object.entries(state).map(([key,value])=>[key,createHash('sha256').update(JSON.stringify(value)).digest('hex')]));

for(const r of resources)for(const form of ['object','mixed-array'])for(const cmd of [16004,16007])
 test(`mail ${cmd} ${form} original ${r.label} maps list and popup to item ${r.bid} without changing the reward`,t=>{
  const f=fixture(t),asset={type:r.attr,val:10},id=f.mail(form==='object'?{assets:[asset],items:[physical]}:[asset,physical]),source=f.repo.getMail(id,f.p.rid)!.items,before=f.snap();
  f.call(16000);assert.deepEqual(f.snap(),before);const listed=f.wire(16000).mails[0];assert.deepEqual(listed.assets,[{type:r.bid,val:10}]);assert.equal(listed.items[0].base_id,100030);
  const balance=f.p.read<any>('wallet').res[r.attr]??0;f.call(cmd,{id});f.success(cmd);
  assert.equal(f.p.read<any>('wallet').res[r.attr],balance+10);assert.deepEqual(f.wire(17021),{notice_type:1,list:[{base_id:100030,num:2},{base_id:r.bid,num:10}]});
  assert.equal(f.repo.getMail(id,f.p.rid)!.status,3);assert.equal(f.repo.getMail(id,f.p.rid)!.items,source);assert.equal(f.p.read<any>('bag').items.some((i:any)=>i.base_id===r.bid),false);
  f.sameCold();const after=f.snap();f.call(cmd,{id});assert.deepEqual(f.snap(),after);assert.equal(f.packets.some(p=>p.cmd===17021),false);
 });

for(const r of resources)test(`original ${r.label} pseudo-item route still uses the same resource, native icon and exact quantity`,t=>{
 const f=fixture(t),id=f.mail([{base_id:r.bid,quantity:10,bind:1}]),balance=f.p.read<any>('wallet').res[r.attr]??0;
 f.call(16000);assert.equal(f.wire(16000).mails[0].items[0].base_id,r.bid);f.call(16004,{id});f.success(16004);assert.equal(f.p.read<any>('wallet').res[r.attr],balance+10);assert.deepEqual(f.wire(17021).list,[{base_id:r.bid,num:10}]);assert.equal(f.p.read<any>('bag').items.length,1);f.sameCold();
});

for(const r of aliases)for(const cmd of [16004,16007])test(`mail ${cmd} ${r.label} asset and pseudo-item remain separate popup entries but settle one exact balance`,t=>{
 const f=fixture(t),id=f.mail({assets:[{type:r.attr,val:5}],items:[{base_id:r.bid,quantity:7}]}),source=f.repo.getMail(id,f.p.rid)!.items;
 f.call(cmd,{id});f.success(cmd);assert.equal(f.p.read<any>('wallet').res[r.attr],12);assert.deepEqual(f.wire(17021).list,[{base_id:r.bid,num:7},{base_id:r.bid,num:5}]);assert.equal(f.repo.getMail(id,f.p.rid)!.items,source);f.sameCold();
});

for(const r of resources.filter(r=>aliases.includes(r)||r.bid===1||r.bid===2))for(const cmd of [16004,16007])for(const [val,parts]of [[2147483648,[2147483647,1]],[4294967295,[2147483647,2147483647,1]]]as const)
 test(`mail ${cmd} ${r.label} uint32 ${val} keeps full list value and signed native popup sum`,t=>{
  const f=fixture(t);f.p.set('wallet',{res:{},metadata:{keep:'wallet'}});assert.ok(f.p.flush(true));const id=f.mail({assets:[{type:r.attr,val}]}),source=f.repo.getMail(id,f.p.rid)!.items;
  f.call(16000);assert.deepEqual(f.wire(16000).mails[0].assets,[{type:r.bid,val}]);f.call(cmd,{id});f.success(cmd);
  assert.deepEqual(f.wire(17021).list,parts.map(num=>({base_id:r.bid,num})));assert.equal(f.wire(17021).list.reduce((sum:number,p:any)=>sum+p.num,0),val);assert.equal(f.p.read<any>('wallet').res[r.attr],val);assert.equal(f.repo.getMail(id,f.p.rid)!.items,source);f.sameCold();
 });

for(const r of aliases)for(const cmd of [16004,16007])test(`mail ${cmd} ${r.label} overflow rolls back every reward and retries the exact same visible icon`,t=>{
 const f=fixture(t);f.p.set('wallet',{res:{[r.attr]:0xffffffff},metadata:{keep:'wallet'}});assert.ok(f.p.flush(true));const id=f.mail({assets:[{type:r.attr,val:50}],items:[physical]});f.p.set('unrelated',{pending:59});const before=f.snap();f.call(cmd,{id});assert.deepEqual(f.snap(),before);f.failed(cmd);
 f.p.set('wallet',{res:{[r.attr]:0xffffffff-50},metadata:{keep:'wallet'}});f.call(cmd,{id});f.success(cmd);assert.equal(f.p.read<any>('wallet').res[r.attr],0xffffffff);assert.deepEqual(f.wire(17021).list,[{base_id:100030,num:2},{base_id:r.bid,num:50}]);f.sameCold();
});

for(const r of aliases.filter(r=>r.bid===62||r.bid===74))for(const cmd of [16004,16007])test(`mail ${cmd} ${r.label} partial SQL failure has no icon popup, marker or partial reward before retry`,t=>{
 const f=fixture(t),id=f.mail({assets:[{type:r.attr,val:10}],items:[physical]});f.p.set('unrelated',{pending:61});const save=f.repo.saveModule.bind(f.repo);let writes=0;f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('mail-alias-partial-sql');};const before=f.snap();f.call(cmd,{id});assert.ok(writes>=2);assert.deepEqual(f.snap(),before);f.failed(cmd);f.repo.saveModule=save;
 f.call(cmd,{id});f.success(cmd);assert.deepEqual(f.wire(17021).list,[{base_id:100030,num:2},{base_id:r.bid,num:10}]);f.sameCold();
});

test('all thirty-two original resource mails retain row order, source JSON and exact full batch popup and balances',t=>{
 const f=fixture(t),sources=resources.map((r,i)=>({r,id:f.mail(i%2?{assets:[{type:r.attr,val:i+1}]}:[{type:r.attr,val:i+1}]),num:i+1}));
 f.call(16000);assert.deepEqual(f.wire(16000).mails.map((m:any)=>m.assets[0].type),resources.map(r=>r.bid).reverse());
 f.call(16007);f.success(16007);assert.deepEqual(f.wire(17021).list,sources.map(({r,num})=>({base_id:r.bid,num})).reverse());
 for(const{r,id,num}of sources){assert.equal(f.p.read<any>('wallet').res[r.attr],num+(r.bid===2?500:0));assert.equal(f.repo.getMail(id,f.p.rid)!.status,3);}f.sameCold();const after=f.snap();f.call(16007);assert.deepEqual(f.snap(),after);assert.equal(f.packets.some(p=>p.cmd===17021),false);
});

for(const cmd of [16004,16007])test(`mail ${cmd} refuses an expanded popup beyond the native signed-array limit without claiming any experience`,t=>{
 const f=fixture(t),id=f.mail({assets:Array.from({length:10923},()=>({type:-1,val:0xffffffff}))});f.p.set('unrelated',{pending:67});const before=compactState(f.snap());f.call(cmd,{id});assert.deepEqual(compactState(f.snap()),before);f.failed(cmd);
});

for(const cmd of [16004,16007])test(`mail ${cmd} exact 32767-row popup retains every encoded entry and the full int64 experience total`,t=>{
 const f=fixture(t),id=f.mail({assets:[...Array.from({length:10922},()=>({type:-1,val:0xffffffff})),{type:-1,val:1}]});f.call(cmd,{id});f.success(cmd);const list=f.wire(17021).list;assert.equal(list.length,32767);assert.equal(list.reduce((sum:number,item:any)=>sum+item.num,0),10922*0xffffffff+1);assert.equal(f.p.read<any>('wallet').res['-1'],10922*0xffffffff+1);f.sameCold();
});

test('claim-all popup expansion is bounded across mails and cannot commit the earlier half of the reward',t=>{
 const f=fixture(t);for(let i=0;i<2;i++)f.mail({assets:Array.from({length:5462},()=>({type:-1,val:0xffffffff}))});const before=compactState(f.snap());f.call(16007);assert.deepEqual(compactState(f.snap()),before);f.failed(16007);
});

for(const cmd of [16004,16007])for(const kind of ['assets','items'])test(`mail ${cmd} oversized raw ${kind} stays visible as damaged evidence without a truncated native list or reward`,t=>{
 const f=fixture(t),id=f.mail({[kind]:Array.from({length:32768},()=>kind==='assets'?{type:-1,val:1}:{base_id:1,quantity:1})}),before=compactState(f.snap());f.call(16000);assert.equal(f.wire(16000).mails[0].assets.length,0);assert.equal(f.wire(16000).mails[0].items.length,0);assert.deepEqual(compactState(f.snap()),before);f.call(cmd,{id});f.failed(cmd);assert.deepEqual(compactState(f.snap()),before);
});

const books=Object.entries(METHOD_RESOURCES).map(([id,r])=>({bid:Number(id),attr:Number(r.key),label:r.label}));
for(const mode of ['popup','silent','notice'])for(const numeric of [false,true])test(`shared ${mode} original method-book ${numeric?'attribute IDs':'labels'} resolve without converting physical inventory`,()=>{
 const packets:{cmd:number;data:any}[]=[],session={send:(cmd:number,data:any)=>packets.push({cmd,data})},assets=books.map(b=>({label:numeric?String(b.attr):b.label,num:7})),source=structuredClone(assets);
 if(mode==='popup')pushGainPopup(session,{assets});else if(mode==='silent')pushSilentGain(session,{items:[],assets});else pushNotice(session,assets);
 assert.deepEqual(assets,source);assert.deepEqual(packets,[{cmd:17021,data:{notice_type:mode==='popup'?1:mode==='silent'?2:4,list:books.map(b=>({base_id:b.bid,num:7}))}}]);assert.ok(books.every(b=>resourceLabelOfItem(b.bid)===undefined));
});
for(const book of books)for(const cmd of [16004,16007])for(const form of ['object','mixed-array'])test(`mail ${cmd} ${form} ${book.label} preserves real books plus compatible wallet assets and original popup IDs`,t=>{
 const f=fixture(t),asset={type:book.attr,val:10},item={base_id:book.bid,quantity:7,bind:0},id=f.mail(form==='object'?{assets:[asset],items:[item]}:[asset,item]),source=f.repo.getMail(id,f.p.rid)!.items;
 assert.equal(data.record<any>('assets_data','type',book.label)!.item_id,book.bid);assert.equal(labelItemId(book.attr),book.bid);assert.equal(resourceLabelOfItem(book.bid),undefined,'books must stay physical');
 f.call(16000);assert.deepEqual(f.wire(16000).mails[0].assets,[{type:book.bid,val:10}]);f.call(cmd,{id});f.success(cmd);assert.equal(f.p.read<any>('wallet').res[book.attr],10);assert.equal(f.p.read<any>('bag').items.find((i:any)=>i.base_id===book.bid).num,7);assert.equal(methodBalance(f.p,book.bid),17);assert.deepEqual(f.wire(17021).list,[{base_id:book.bid,num:7},{base_id:book.bid,num:10}]);assert.equal(f.repo.getMail(id,f.p.rid)!.items,source);f.sameCold();
});

for(const book of books)test(`${book.label} real item mail remains in the bag rather than becoming a resource pseudo-item`,t=>{
 const f=fixture(t),id=f.mail([{base_id:book.bid,quantity:10,bind:1}]);f.call(16004,{id});f.success(16004);assert.equal(f.p.read<any>('wallet').res[book.attr],undefined);assert.equal(f.p.read<any>('bag').items.find((i:any)=>i.base_id===book.bid).num,10);assert.equal(methodBalance(f.p,book.bid),10);assert.deepEqual(f.wire(17021).list,[{base_id:book.bid,num:10}]);f.sameCold();
});

for(const book of books)for(const cmd of [16004,16007])for(const route of ['asset','physical'])test(`mail ${cmd} ${book.label} ${route} cannot overflow the combined wallet and clean physical book total`,t=>{
 const f=fixture(t);f.p.read<any>('bag').items.push({id:1001,base_id:book.bid,num:3,bind:1});f.p.read<any>('bag').next_id=1002;f.p.markDirty('bag');f.p.set('wallet',{res:{'-3':500,[book.attr]:0xffffffff-4},metadata:{keep:'wallet'}});assert.ok(f.p.flush(true));assert.equal(methodBalance(f.p,book.bid),0xffffffff-1);
 const id=f.mail({assets:[{type:-3,val:50},...(route==='asset'?[{type:book.attr,val:2}]:[])],items:[physical,...(route==='physical'?[{base_id:book.bid,quantity:2,bind:1}]:[])]}),before=f.snap();f.call(cmd,{id});assert.deepEqual(f.snap(),before);f.failed(cmd);
 f.p.set('wallet',{res:{'-3':500,[book.attr]:0xffffffff-5},metadata:{keep:'wallet'}});f.call(cmd,{id});f.success(cmd);assert.equal(methodBalance(f.p,book.bid),0xffffffff);assert.equal(f.p.read<any>('wallet').res['-3'],550);f.sameCold();
});

for(const book of books)for(const cmd of [16004,16007])test(`mail ${cmd} ${book.label} does not replace an already invalid aggregate with a misleading zero balance`,t=>{
 const f=fixture(t);f.p.read<any>('bag').items.push({id:1001,base_id:book.bid,num:3,bind:1});f.p.read<any>('bag').next_id=1002;f.p.markDirty('bag');f.p.set('wallet',{res:{[book.attr]:0xffffffff-1}});assert.ok(f.p.flush(true));const id=f.mail({assets:[{type:book.attr,val:1}]}),before=f.snap();f.call(cmd,{id});assert.deepEqual(f.snap(),before);f.failed(cmd);
});

for(const book of books)for(const cmd of [16004,16007])test(`mail ${cmd} ${book.label} full uint32 assets retain the complete aggregate and signed-safe original book popup`,t=>{
 const f=fixture(t),id=f.mail({assets:[{type:book.attr,val:0xffffffff}]});f.call(cmd,{id});f.success(cmd);assert.equal(methodBalance(f.p,book.bid),0xffffffff);assert.deepEqual(f.wire(17021).list,[{base_id:book.bid,num:2147483647},{base_id:book.bid,num:2147483647},{base_id:book.bid,num:1}]);f.sameCold();
});

for(const [label,attr]of [['fc',-21],['lev',-10],['call_score',-57],['money',-59]]as const)for(const cmd of [16004,16007])test(`mail ${cmd} refuses unsupported role counter ${label} without hiding a paid or level change behind a missing icon`,t=>{
 const f=fixture(t);assert.equal(data.record('assets_data','type',label),undefined);const id=f.mail({assets:[{type:-3,val:50},{type:attr,val:1}],items:[physical]}),before=f.snap();f.call(16000);assert.equal(f.wire(16000).mails[0].assets.length,0);f.call(cmd,{id});assert.deepEqual(f.snap(),before);f.failed(cmd);
 f.call(16002,{ids:[{id}]});const read=f.snap();f.call(16001,{ids:[{id}]});assert.deepEqual(f.packets,[{cmd:16001,data:{code:0}}]);assert.deepEqual(f.snap(),read);
});

test('claim-all mixed wallet and real method book overflow rolls back an earlier valid mail then retries both original sources',t=>{
 const f=fixture(t),book=books[0];f.p.read<any>('bag').items.push({id:1001,base_id:book.bid,num:2,bind:1});f.p.read<any>('bag').next_id=1002;f.p.markDirty('bag');f.p.set('wallet',{res:{[book.attr]:0xffffffff-3}});assert.ok(f.p.flush(true));
 const late=f.mail({items:[{base_id:book.bid,quantity:1,bind:1}]}),early=f.mail({assets:[{type:book.attr,val:1}]}),before=f.snap();f.call(16007);assert.deepEqual(f.snap(),before);f.failed(16007);
 f.p.set('wallet',{res:{[book.attr]:0xffffffff-4}});f.call(16007);f.success(16007);assert.equal(methodBalance(f.p,book.bid),0xffffffff);assert.equal(f.repo.getMail(early,f.p.rid)!.status,3);assert.equal(f.repo.getMail(late,f.p.rid)!.status,3);f.sameCold();
});

function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'mail-resources',zoneId:1});
 const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'邮件资源别名',lev:180,career:0,sex:1,realm:1,gold:0}));
 p.set('wallet',{res:{'-3':500},metadata:{keep:'wallet'}});p.set('bag',{items:[{id:1000,base_id:5008010,num:1,bind:1,lev:10,metadata:{keep:'equipment'}}],next_id:1001,metadata:{keep:'bag'}});p.set('hero',{heroes:[],metadata:{keep:'hero'}});assert.ok(p.flush(true));
 const handlers=new Map<number,Function>(),packets:{cmd:number;data:any}[]=[],session:any={player:p,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};const world:any={deps:{repo,data},now:()=>1793663600,log:{info(){},error(){}}};new MailModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 return{db,repo,p,packets,
  mail(attach:unknown){return repo.addMail({rid:p.rid,title:'原资源邮件',content:'保留源附件',sender:'系统',items:JSON.stringify(attach),created_at:world.now(),expire_at:world.now()+86400});},
  call(cmd:number,args={}){packets.length=0;handlers.get(cmd)!({cmd,data:args,session,world,reply:session.send});},
  wire(cmd:number){const packet=packets.find(p=>p.cmd===cmd);assert.ok(packet,'native packet '+cmd);const w=new ByteWriter();encode(recv[String(cmd)],packet.data,w);return decode(recv[String(cmd)],new ByteReader(w.toBuffer()));},
  success(cmd:number){const reply=packets.find(p=>p.cmd===cmd)?.data;assert.equal(cmd===16004?reply?.code:reply?.error_code,1);},
  failed(cmd:number){assert.deepEqual(packets,[{cmd,data:cmd===16004?{code:0}:{error_code:2}}]);},
  snap(){return{sql:db.all('SELECT * FROM role_module ORDER BY module'),mails:db.all('SELECT * FROM mail ORDER BY id'),row:structuredClone(p.row),cache:structuredClone(['wallet','bag','hero','unrelated'].map(k=>[k,p.peek(k)])),dirty:p.dirtyCount};},
  sameCold(){const cold=new Player(repo,repo.getRole(p.rid)!);for(const key of ['wallet','bag','hero','unrelated'])assert.deepEqual(cold.read(key),p.peek(key));},
 };
}
