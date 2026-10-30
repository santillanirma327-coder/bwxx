// Compare the unchanged whole-table lookup and the indexed read against one isolated in-memory database.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {performance} from 'node:perf_hooks';import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');process.chdir(root);
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];const report={node:process.version,kind:'single-guild SQLite lookup microbenchmark',iterations:40,rounds:7,results:[]};
for(const count of [100,1000]){
 const db=new Db(':memory:'),repo=new Repo(db);try{repo.transaction(()=>{for(let id=1;id<=count;id++)repo.saveGuild({id,name:'Benchmark'+id,lev:10,exp:5000,board:'same full durable guild record',banner:'',flagId:1,joinType:1,joinLev:60,leaderId:id*100,createTime:1,members:Object.fromEntries(Array.from({length:20},(_,i)=>[id*100+i,{rid:id*100+i,post:i===0?2:0,value:1000,dailyValue:20,enterTime:1,lastLogin:1793400000}])),applies:[],skills:{'1:1':40},logs:[{time:1,content:'same shared guild state'}],active:{day:20261031,today:20,week:1200,weekDay:20261026,tasks:{'2':2,'7':1}},activeClaimed:{version:2,weekDay:20261026,roles:{[id*100]:10}},fete:{version:2,day:20261031,num:3000}});});
 const legacy=id=>repo.allGuilds().find(row=>row.guild_id===id),indexed=id=>repo.getGuild(id),target=Math.floor(count/2)+1;assert.deepEqual(indexed(target),legacy(target));assert.equal(repo.allGuilds().length,count);
 for(let i=0;i<10;i++){legacy(target);indexed(target);}const samples={legacy:[],indexed:[]};let checksum=0;
 const timed=read=>{const start=performance.now();for(let i=0;i<report.iterations;i++)checksum+=read(1+(i*31)%count).guild_id;return(performance.now()-start)/report.iterations;};
 for(let round=0;round<report.rounds;round++)for(const name of round%2?['indexed','legacy']:['legacy','indexed'])samples[name].push(timed(name==='legacy'?legacy:indexed));
 const oldMs=median(samples.legacy),newMs=median(samples.indexed),queryPlan=db.all('EXPLAIN QUERY PLAN SELECT * FROM guild WHERE guild_id = ?',target);
 report.results.push({guilds:count,rowsMaterializedPerLookup:{legacy:count,indexed:1},medianMs:{legacy:oldMs,indexed:newMs},ratio:oldMs/newMs,samples,queryPlan,checksum});
 }finally{db.close();}
}
const output=path.join(root,'data/runtime-verification','guild-authoritative-read-bench-'+Date.now()+'.json');fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify({output,results:report.results.map(({samples,queryPlan,...result})=>({...result,queryPlan}))},null,2));
