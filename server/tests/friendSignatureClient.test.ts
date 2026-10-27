import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){
 const source=readFileSync(new URL('../'+file,import.meta.url),'utf8');
 const match=source.match(/\.prototype\.send11803Msg=(function\(t\)\{.*?\}),e\.prototype\.scmd11803Handler=/);
 assert.ok(match,'original friend signature sender');
 const sent:any[]=[],sender=vm.runInNewContext('('+match[1]+')',{NetMgr:{gInst:()=>({sendMsg:(cmd:number,data:any)=>sent.push({cmd,data})})},NProtoNum:{S11802:11802,S11803:11803}});
 test(file+': original signature controller sends11803 with exact text and never requests11802',()=>{
  for(const signature of ['真实签名，携手三国','', '  空格保持由服务校验  ']){
   sent.length=0;sender(signature);assert.equal(sent.length,1);assert.equal(sent[0].cmd,11803);assert.equal(sent[0].data.signature,signature);
  }
 });
 const reply=source.match(/\.prototype\.scmd11803Handler=(function\(t\)\{.*?\}),e\.prototype\.send11804Msg=/);
 assert.ok(reply,'original friend signature reply');
 test(file+': original reply preserves success and rejection event data',()=>{
  const receive=vm.runInNewContext('('+reply[1]+')',{FriendConst:{EVT3:'signature-result'}}),events:any[]=[];
  for(const payload of [{result:1,msg:''},{result:0,msg:'签名过长'}])receive.call({m_curModel:{sendEvent:(...args:any[])=>events.push(args)}},{netData:payload});
  assert.equal(events.length,2);assert.equal(events[0][0],'signature-result');assert.equal(events[0][1].result,1);assert.equal(events[1][1].msg,'签名过长');
 });
}
