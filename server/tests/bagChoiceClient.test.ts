import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {GameData} from '../src/data/configLoader.ts';
const data=new GameData('data/config'),rows=data.sheet<any>('item_data','get_data');
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js'])test(file+': the actual choice predicate distinguishes every original choice gift from all other item types',()=>{
 const source=readFileSync(file,'utf8'),match=source.match(/e\.prototype\.getIsChoiceGift=(function[\s\S]*?)(?=,e\.prototype\.getIsHongbao=)/);assert.ok(match);const fn=vm.runInNewContext('('+match[1]+')'),props={getItemDataConfigByBaseId:(id:number)=>rows[id]};let choices=0;
 for(const [id,row]of Object.entries(rows)){const expected=row.group===2&&(row.type===3||row.type===4);assert.equal(fn.call(props,Number(id)),expected,'item '+id+' '+row.name);if(expected)choices++;}assert.equal(choices,74);assert.equal(fn.call(props,999999999),false);
});
