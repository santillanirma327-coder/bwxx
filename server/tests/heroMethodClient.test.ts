import assert from 'node:assert/strict';import {test} from 'node:test';import vm from 'node:vm';import {readFileSync} from 'node:fs';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){
 const source=readFileSync(file,'utf8'),start=source.indexOf('var BFaModel='),part=source.slice(start,source.indexOf('__reflect(BFaModel.prototype',start)),match=part.match(/e\.prototype\.gScmdDt=(function\(t\)\{[^}]*\})/);assert.ok(match);const lookup=vm.runInNewContext('('+match[1]+')');
 test(file+': original method red-dot lookup is harmless before its first list snapshot',()=>{const model:any={};assert.equal(lookup.call(model,1),undefined);assert.deepEqual(model,{});model._scmdDic=null;assert.equal(lookup.call(model,1),undefined)});
 test(file+': method lookup preserves the live saved progress object and locked successor semantics',()=>{const progress={id:1,star:1,step:0,level:0},model={_scmdDic:{1:progress}};assert.equal(lookup.call(model,1),progress);assert.equal(lookup.call(model,2),undefined);progress.level=1;assert.equal(lookup.call(model,1).level,1)});
}
