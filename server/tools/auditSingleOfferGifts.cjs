'use strict';
// Audit only: historical offer prices are compared with the current payment catalog before enabling anything.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
async function main(){
  const{Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const{GameData}=await import('../src/data/configLoader.ts'),{createModules}=await import('../src/game/modules/index.ts'),{WORLD_DEPS}=await import('./testEnv.ts');
  const data=new GameData(path.resolve(__dirname,'../data/config')),root=path.resolve(__dirname,'../data/runtime-verification/single-offer-gifts','audit-'+Date.now());fs.mkdirSync(root,{recursive:true});
  const products=data.records('charge_data','product').filter(p=>[14,15].includes(p.type)),raw=data.records('activity_data','2').filter(t=>[10,26].includes(t.type));
  const catalog=raw.map(t=>{
    assert.match(t.rules,/^\[\{\d+,\d+,\d+,\d+,\d+\}\]$/);const a=t.rules.slice(2,-2).split(',').map(Number),[sku,origin,price,limit,awardId]=a,p=data.record('charge_data','product',sku),award=data.record('activity_data','3',awardId)?.award;
    assert.ok(p&&p.type===(t.type===10?14:15));assert.ok(Number.isSafeInteger(t.start_time)&&t.end_time>=t.start_time);assert.ok([origin,price,limit].every(x=>Number.isSafeInteger(x)&&x>0));
    assert.ok(award&&typeof award==='object'&&!Array.isArray(award));for(const d of Object.values(award)){assert.equal(d.type,'gain');assert.equal(d.label,'item');assert.ok(Number.isSafeInteger(d.num)&&d.num>0);assert.ok(data.record('item_data','get_data',d.base_id));}
    return{id:t.id,activityId:t.activity_id,type:t.type,start:t.start_time,end:t.end_time,condition:t.condition,entrance:t.entrance,rules2:t.rules2,offer:{sku,origin,price,limit,awardId},productPrice:p.price,priceMatches:p.price===price};
  }).sort((a,b)=>a.start-b.start);
  const overlaps=[];for(let i=0;i<catalog.length;i++)for(let j=i+1;j<catalog.length;j++){const a=catalog[i],b=catalog[j];if(a.type===b.type&&a.start<=b.end&&b.start<=a.end&&a.offer.sku===b.offer.sku)overlaps.push([a.id,b.id]);}
  assert.equal(catalog.length,511);assert.equal(products.length,17);assert.deepEqual(overlaps,[]);
  const probes=[];
  for(const product of products){
    const term=catalog.filter(t=>t.offer.sku===product.id&&t.priceMatches).at(-1);assert.ok(term);const file=path.join(root,'sku-'+product.id+'.db'),db=new Db(file),repo=new Repo(db),now=term.start+3600;
    try{
      const a=repo.findOrCreateAccount({account:'single-offer-'+product.id,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'单礼包审查'+product.id,lev:200,career:0,sex:1,realm:1,gold:0}),()=>now);
      p.set('wallet',{res:{'-3':1000000},metadata:{keep:product.id}});p.set('bag',{items:[],next_id:1000});p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});
      const packets=[],handlers=new Map(),world={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},broadcast(){},invalidateRank(){},modules:[]};
      const session={player:p,world,send:(cmd,value)=>packets.push({cmd,value:structuredClone(value)})},ctx=(cmd=0,args={})=>({world,session,cmd,data:args,reply:session.send});
      const modules=createModules();for(const m of modules)m.register({on:(cmd,h)=>handlers.set(cmd,h)});for(const name of ['welfare','recharge'])modules.find(m=>m.name===name).onEnter(ctx());p.flush(true);p.set('unrelated',{keep:product.id});
      const snapshot=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),role:repo.getRole(p.rid),row:structuredClone(p.row),dirty:p.dirtyCount,cache:structuredClone(['wallet','bag','welfare','recharge','unrelated'].map(k=>[k,p.peek(k)]))}),before=snapshot(),query=product.type===14?19035:19076;
      const hasQuery=handlers.has(query);if(hasQuery)handlers.get(query)(ctx(query,{activity_id:term.activityId}));assert.deepEqual(snapshot(),before);
      packets.length=0;handlers.get(12302)(ctx(12302,{type:0,reward_id:product.id}));const result=packets.find(p=>p.cmd===12302)?.value;assert.equal(result?.res,0);assert.deepEqual(snapshot(),before);assert.deepEqual(packets.map(p=>p.cmd),[12302]);
      probes.push({sku:product.id,term:term.id,query,hasQuery,result,db:file});
    }finally{db.close();}
  }
  const families=[14,15].map(type=>{const terms=catalog.filter(t=>t.type===(type===14?10:26));return{chargeType:type,periods:terms.length,products:products.filter(p=>p.type===type).length,query:type===14?19035:19076,update:type===14?19038:19077,priceMismatchCount:terms.filter(t=>!t.priceMatches).length,limits:[...new Set(terms.map(t=>t.offer.limit))],conditions:[...new Set(terms.map(t=>JSON.stringify(t.condition)))],entrances:[...new Set(terms.map(t=>t.entrance))]};});
  const report={baseline:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim(),root,passed:true,families,overlaps,probes,catalog,
    notes:['Static511 reward references resolve; this is not511 real purchases','All17 real-handler purchases remain rejected without durable/cache/pending effects; native queries remain unregistered',
      'Original artifact offer prices differ from the current charge product in43 historical periods; do not globally replace the original offer price or silently fulfill mismatched periods',
      'Original client artifact19076 additionally enforces level80; type14 conditions include140/175; preserve them independently of payment',
      'Type14 rules2 supplies hero/skin/replay metadata for the original page; investigate before native delivery, do not invent a replay']};
  fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({baseline:report.baseline,root,passed:true,families,probes:probes.length,allQueriesMissing:probes.every(p=>!p.hasQuery)}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
