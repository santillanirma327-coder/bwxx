import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
const source=fs.readFileSync('../client/js/main.min_e2686cb9.js','utf8');
test('horse native inventory event rebuilds currency-button mode after stage ticket rewards',()=>{
 const block=source.slice(source.indexOf('var ChargerUi=')),tag='e.prototype.uptGNum=',a=block.indexOf(tag)+tag.length,b=block.indexOf(',e.prototype.iconLoadFinish=',a);
 const callback=new Function('return ('+block.slice(a,b)+');')(),view:any={assetLab:{text:'0'},m_single_type:1,m_curModel:{scmd30611Data:{term_id:1}},sd30611Hdr(){this.m_single_type=0;}};
 callback.call(view,{getDataArray:()=>[2]});assert.equal(view.assetLab.text,'2');assert.equal(view.m_single_type,0);
});
test('horse closed query updates real native cache instead of leaving previous open event enabled',()=>{
 const tag='e.prototype.on30611=',a=source.indexOf(tag)+tag.length,b=source.indexOf(',e.prototype.sdJzmzCjEvt=',a),callback=new Function('return ('+source.slice(a,b)+');')(),received:any[]=[];
 const view={m_curModel:{sd30611hdr:(v:any)=>received.push(v)}};callback.call(view,{netData:{status:0,term_id:1}});assert.deepEqual(received,[{status:0,term_id:1}]);
 callback.call(view,{netData:{status:1,term_id:0}});assert.equal(received.length,1);
});
