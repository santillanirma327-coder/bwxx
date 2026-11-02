'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
async function main(){
  const{Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{GameData}=await import('../src/data/configLoader.ts'),{createModules}=await import('../src/game/modules/index.ts'),{WORLD_DEPS}=await import('./testEnv.ts');
  const base=path.resolve(__dirname,'..'),repoRoot=path.dirname(base),data=new GameData(path.join(base,'data/config')),root=path.join(base,'data/runtime-verification/remaining-product-sources','audit-'+Date.now());fs.mkdirSync(root,{recursive:true});
  const manifest=JSON.parse(fs.readFileSync(path.join(repoRoot,'client/resource/1_01.92_version.json'),'utf8'));
  const inventory=JSON.parse(fs.readFileSync(path.join(base,'data/runtime-verification/product-payment-catalog.json'),'utf8'));
  const pending=inventory.entries.filter(p=>p.implementation==='pending'),ids=new Set(pending.map(p=>p.productId)),referenceHits=[],sourceCopies=[];
  assert.equal(inventory.total,292);assert.ok(pending.length>0);assert.equal(ids.size,pending.length);
  for(const[logical,hash]of Object.entries(manifest).filter(([key])=>key.startsWith('game/')&&key.endsWith('.json'))){
    const original=path.join(repoRoot,'client/resource/config',hash+'.json'),exported=path.join(base,'data/config/config',path.basename(logical));
    const present=fs.existsSync(original)&&fs.existsSync(exported),same=present&&fs.readFileSync(original).equals(fs.readFileSync(exported));
    const emptySharedAlias=!fs.existsSync(exported)&&fs.existsSync(original)&&fs.readFileSync(original,'utf8').trim()==='{}';
    sourceCopies.push({logical,hash,originalPresent:fs.existsSync(original),exportedPresent:fs.existsSync(exported),same,classification:same?'byte-identical':emptySharedAlias?'empty-shared-alias':'unresolved'});
  }
  // Meaningful SKU foreign keys and activity rule references only; numeric hero/item/task IDs are unrelated namespaces.
  for(const name of data.list()){
    const table=data.table(name);if(!table||typeof table!=='object'||name==='charge_data')continue;
    for(const[sheet,rows]of Object.entries(table)){
      if(!rows||typeof rows!=='object')continue;
      for(const[rowKey,row]of Object.entries(rows)){
        if(!row||typeof row!=='object'||Array.isArray(row))continue;
        for(const[key,value]of Object.entries(row)){
          if(/^(charge_id|product_id|recharge_id)$/.test(key)&&ids.has(Number(value)))referenceHits.push({table:name,sheet,rowKey,key,sku:Number(value)});
          if(name==='activity_data'&&sheet==='2'&&key==='rules'&&typeof value==='string')
            for(const sku of ids)if(new RegExp('(^|[^0-9])'+sku+'([^0-9]|$)').test(value))referenceHits.push({table:name,sheet,rowKey,key,sku});
        }
      }
    }
  }
  assert.equal(sourceCopies.filter(s=>s.classification==='byte-identical').length,140);
  assert.equal(sourceCopies.filter(s=>s.classification==='empty-shared-alias').length,3);
  assert.equal(sourceCopies.filter(s=>s.classification==='unresolved').length,0);
  const shuTreasureGift=data.records('activity_data','2').filter(t=>t.type===35&&t.rules!=='').map(t=>{
    assert.match(t.rules,/^\[\{3804,1288,128,[12],\d+\}\]$/);
    const[sku,origin,price,limit,awardId]=t.rules.slice(2,-2).split(',').map(Number),product=data.record('charge_data','product',sku),award=data.record('activity_data','3',awardId)?.award;
    assert.equal(product.type,38);assert.equal(product.price,price);assert.ok(award&&typeof award==='object'&&!Array.isArray(award));
    for(const d of Object.values(award)){assert.equal(d.type,'gain');assert.equal(d.label,'item');assert.ok(Number.isSafeInteger(d.num)&&d.num>0);assert.ok(data.record('item_data','get_data',d.base_id));}
    return{id:t.id,activityId:t.activity_id,start:t.start_time,end:t.end_time,condition:t.condition,entrance:t.entrance,rules2:t.rules2,offer:{sku,origin,price,limit,awardId},award};
  }).sort((a,b)=>a.start-b.start);
  assert.equal(shuTreasureGift.length,5);assert.equal(shuTreasureGift.reduce((n,t)=>n+t.offer.limit,0),7);
  const probes=[];
  for(const product of pending){
    const file=path.join(root,'sku-'+product.productId+'.db'),db=new Db(file),repo=new Repo(db),now=1793592000;
    try{
      const account=repo.findOrCreateAccount({account:'pending-'+product.productId,zoneId:1}),p=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'剩余商品'+product.productId,lev:220,career:0,sex:1,realm:1,gold:0}),()=>now);
      p.set('wallet',{res:{'-3':1000000}});p.set('bag',{items:[],next_id:1000});p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});
      const packets=[],handlers=new Map(),world={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},broadcast(){},invalidateRank(){},modules:[]};
      const session={player:p,world,send:(cmd,value)=>packets.push({cmd,value:structuredClone(value)})},ctx=(cmd=0,args={})=>({world,session,cmd,data:args,reply:session.send});
      const modules=createModules();for(const m of modules)m.register({on:(cmd,h)=>handlers.set(cmd,h)});for(const name of ['welfare','recharge'])modules.find(m=>m.name===name).onEnter(ctx());p.flush(true);p.set('unrelated',{keep:product.productId});
      const snapshot=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),roles:db.all('SELECT * FROM role WHERE rid=?',p.rid),row:structuredClone(p.row),dirty:p.dirtyCount,cache:structuredClone(['wallet','bag','recharge','welfare','unrelated'].map(k=>[k,p.peek(k)]))}),before=snapshot();packets.length=0;handlers.get(12302)(ctx(12302,{type:0,reward_id:product.productId}));assert.equal(packets.length,1);assert.equal(packets[0].cmd,12302);assert.equal(packets[0].value.res,0);assert.deepEqual(snapshot(),before);
      probes.push({sku:product.productId,type:product.type,result:packets[0].value,db:file});
    }finally{db.close();}
  }
  const report={baseline:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim(),passed:true,root,manifestSha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(repoRoot,'client/resource/1_01.92_version.json'))).digest('hex'),sourceCopies,referenceHits,probes,
    shuTreasureGift,families:Object.entries(Object.groupBy(pending,p=>p.type)).map(([type,rows])=>({type:Number(type),count:rows.length,skus:rows.map(p=>p.productId),names:rows.map(p=>p.name)})),
    notes:[pending.length+' safety rejections do not prove missing original rewards or native purchases','Direct foreign keys and activity rules are a scoped source search, not proof that all indirect or server-supplied sources are absent','Matching numeric item/hero/task IDs are not SKU references','Three passes1301/1302/1305 have separate known dependencies; remaining SKUs need exact reward/eligibility sources','No formal service, player database or clock was accessed']};
  fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({baseline:report.baseline,root,passed:true,probes:probes.length,sourceCopies:sourceCopies.length,differentCopies:sourceCopies.filter(s=>!s.same),referenceHits}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
