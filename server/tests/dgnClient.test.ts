import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {test} from 'node:test';
import {GameData} from '../src/data/configLoader.ts';
const data=new GameData('data/config');
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js'])test(file+': native cooldown quotes have no one-second or fractional gaps',()=>{
 const source=readFileSync(file,'utf8'),start=source.indexOf('var DgnModel='),end=source.indexOf('__reflect(DgnModel.prototype',start),part=source.slice(start,end);
 const match=part.match(/e\.prototype\.gTimeConfig=(function\([\s\S]*?)(?=,e}\()/);assert.ok(match);
 const fn=vm.runInNewContext('('+match[1]+')'),model={gConfData:(_name:string,sheet:string)=>data.sheet('dragon_vein_data',sheet)};
 for(const [seconds,id]of [[1,1],[4320,1],[4320.1,2],[4321,2],[86400,20],[86401,20],[86403,20]])assert.equal(fn.call(model,seconds).id,id);
 for(const seconds of [0,-1,NaN,Infinity])assert.equal(fn.call(model,seconds),undefined);
});
