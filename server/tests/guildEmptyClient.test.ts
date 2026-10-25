import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../../client/js/main.min_e2686cb9.js',import.meta.url),'utf8');
const start=source.indexOf('e.prototype.sd18000Hdr=function'),end=source.indexOf(',e.prototype.send18001Msg=',start);
const fn=source.slice(start+'e.prototype.sd18000Hdr='.length,end);
test('actual native empty-guild response preserves lev0 and completes with maxExp0',()=>{
 const handler=vm.runInNewContext('('+fn+')',{GuildConst:{EVT5:'guild'}});let event:any;
 const ctrl:any={gGdCfg4:(lev:number)=>lev===1?{exp:500}:undefined,sendEvent:(_type:string,data:any)=>event=data,send18014Msg(){}};
 handler.call(ctrl,{netData:{guild_id:0,lev:0}});assert.equal(ctrl._gdInfo.guild_id,0);assert.equal(ctrl._gdInfo.lev,0);assert.equal(ctrl._gdInfo.maxExp,0);assert.equal(event,ctrl._gdInfo);
 handler.call(ctrl,{netData:{guild_id:123,lev:1}});assert.equal(ctrl._gdInfo.maxExp,500);
});
test('empty guild patch is present once in both shipped clients',()=>{
 for(const path of ['../../client/js/main.min_e2686cb9.js','../data/acceptance-client/js/main.min_e2686cb9.js'])assert.equal(readFileSync(new URL(path,import.meta.url),'utf8').split('var i=this.gGdCfg4(e.lev)||(0===e.lev?{exp:0}:null),s={};').length,2);
});
