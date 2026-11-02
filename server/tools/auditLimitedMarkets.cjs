'use strict';
// Source inventory and real-handler probes. A closed purchase is reported as a gap, never accepted as fulfillment.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
async function main(){
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {GameData}=await import('../src/data/configLoader.ts'),{createModules}=await import('../src/game/modules/index.ts');
  const {WORLD_DEPS}=await import('./testEnv.ts');
  const data=new GameData(path.resolve(__dirname,'../data/config')),root=path.resolve(__dirname,'../data/runtime-verification/limited-markets','audit-'+Date.now());fs.mkdirSync(root,{recursive:true});
  const rows=data.records('activity_data','2').filter(r=>[8,39].includes(r.type)).sort((a,b)=>a.start_time-b.start_time),products=data.records('charge_data','product').filter(p=>[12,21].includes(p.type));
  const parse=row=>[...row.rules.matchAll(/\{([\d,]+)\}/g)].map(m=>{const a=m[1].split(',').map(Number);assert.ok([3,4].includes(a.length));return{sku:a[0],limit:a[1],extra:a.length===4?a[2]:null,awardId:a.at(-1),arity:a.length};});
  const catalog=rows.map(row=>({id:row.id,activityId:row.activity_id,type:row.type,start:row.start_time,end:row.end_time,entrance:row.entrance,condition:row.condition,offers:parse(row)}));
  const gaps=[],checks=[],probes=[];
  let combinations=0;for(const row of catalog)for(const offer of row.offers){
    const product=data.record('charge_data','product',offer.sku),reward=data.record('activity_data','3',offer.awardId)?.award;
    assert.ok(product&&[12,21].includes(product.type));assert.ok(Number.isSafeInteger(product.price*10)&&product.price>0);assert.ok(reward&&typeof reward==='object'&&!Array.isArray(reward));
    for(const d of Object.values(reward)){assert.equal(d.type,'gain');assert.equal(d.label,'item');assert.ok(Number.isSafeInteger(d.num)&&d.num>0);assert.ok(data.record('item_data','get_data',d.base_id));}
    combinations++;
  }
  assert.equal(catalog.length,139);assert.equal(combinations,975);assert.equal(products.length,27);
  checks.push('All139 original periods and975 exact SKU/reward references resolve to real charge products and valid complete item awards');
  for(const type of [8,39]){const terms=catalog.filter(t=>t.type===type);for(let i=1;i<terms.length;i++)assert.ok(terms[i].start>terms[i-1].end,'original same-family periods must not overlap');}
  checks.push('Original same-family schedules have no overlaps; all timestamps are absolute historical dates, without an invented modern repeat schedule');
  for(const product of products){
    const matches=catalog.filter(t=>t.offers.some(o=>o.sku===product.id)),term=matches.find(t=>t.offers.find(o=>o.sku===product.id).extra>1)??matches.at(-1),offer=term.offers.find(o=>o.sku===product.id);
    const dbFile=path.join(root,'sku-'+product.id+'.db'),db=new Db(dbFile),repo=new Repo(db),now=term.start+3600;
    try{
      const a=repo.findOrCreateAccount({account:'market-'+product.id,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'商市审查'+product.id,lev:140,career:0,sex:1,realm:1,gold:0}),()=>now);
      p.set('wallet',{res:{'-3':1000000},metadata:{keep:'market-audit'}});p.set('bag',{items:[],next_id:1000});p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});
      const world={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},invalidateRank(){},broadcast(){},modules:[]},packets=[],handlers=new Map();
      const session={player:p,world,send:(cmd,value)=>packets.push({cmd,value:structuredClone(value)})},ctx=(cmd=0,args={})=>({world,session,cmd,data:args,reply:session.send});
      const modules=createModules();for(const m of modules)m.register({on:(cmd,fn)=>handlers.set(cmd,fn)});for(const name of ['welfare','recharge'])modules.find(m=>m.name===name).onEnter(ctx());p.flush(true);packets.length=0;
      p.set('unrelated',{keep:product.id});const snapshot=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),role:repo.getRole(p.rid),row:structuredClone(p.row),dirty:p.dirtyCount,cache:structuredClone(['wallet','bag','recharge','welfare','unrelated'].map(k=>[k,p.peek(k)]))});
      const query=term.type===8?19031:19301,hasQuery=handlers.has(query),before=snapshot();
      if(hasQuery)handlers.get(query)(ctx(query,{activity_id:term.activityId}));
      assert.deepEqual(snapshot(),before,'query must preserve durable and pending state');
      packets.length=0;handlers.get(12302)(ctx(12302,{type:product.type,reward_id:product.id}));
      const result=packets.find(p=>p.cmd===12302)?.value;assert.ok(result);if(result.res===0){assert.deepEqual(snapshot(),before);assert.deepEqual(packets.map(p=>p.cmd),[12302]);}
      else gaps.push({kind:'fulfillment-now-implemented-review-audit',sku:product.id});
      probes.push({sku:product.id,chargeType:product.type,termId:term.id,activityId:term.activityId,query,hasQuery,level:140,originalStart:term.start,extra:offer.extra,awardId:offer.awardId,expectedGoldCost:product.price*10,result,db:dbFile});
    }finally{db.close();}
  }
  for(const query of [19031,19301])if(probes.filter(p=>p.query===query).every(p=>!p.hasQuery))gaps.push({kind:'missing-native-query',query});
  const report={baseline:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim(),root,terms:139,rewardCombinations:combinations,products:products.length,acceptedPurchases:probes.filter(p=>p.result.res===1).length,
    rejectedPurchases:probes.filter(p=>p.result.res===0).length,checks,gaps,notes:[
      'Activity.type8 contains five historical products whose current charge.type is21; product type alone must not choose the reward family',
      'Three-field rules are SKU,limit,awardId. Four-field rules add values1/125/140 before awardId; their minimum-level meaning must be documented and verified before opening low-level purchases',
      'Native19031/19032 and19301/19302 carry exact good_list rows and remaining quota; the client gates the activity through the19002 catalog',
      'Rejections preserving SQL/pending are correct defensive behavior, not a completed payment/reward loop',
    ],probes,catalog};
  fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));
  console.log(JSON.stringify({root,baseline:report.baseline,terms:139,rewardCombinations:combinations,products:27,accepted:report.acceptedPurchases,rejected:report.rejectedPurchases,gaps,checks}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
