import patch from '../../tools/patch_vip_new_badge_client.js';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){
 const source=readFileSync(file,'utf8'),start=source.indexOf('var VipUi='),end=source.indexOf('__reflect(VipUi.prototype',start),section=source.slice(start,end),marker='.prototype.timeFunc=',a=section.indexOf(marker)+marker.length,b=section.indexOf(',e.prototype.onShow=',a);
 assert.ok(start>=0&&end>start&&a>=marker.length&&b>a);
 const measure=vm.runInNewContext('('+section.slice(a,b)+')',{Schedule:{gInst:()=>({removeTimesCall(){}})}});
 function fixture(oldWidth:number,newWidth:number){const events:string[]=[],label={x:33,settled:false,get textWidth(){events.push('measure');return this.settled?newWidth:oldWidth;},validateNow(){events.push('validate');this.settled=true;}},badge={x:406,visible:false,$setVisible(v:boolean){events.push('visible');this.visible=v;}};return {events,label,badge,run(){measure.call({timer3:7},badge,label);}};}
 test(file+': growing rich text is validated before its new badge is placed',()=>{const f=fixture(187.55859375,218.515625);f.run();assert.equal(f.badge.x,256.515625);assert.equal(f.badge.visible,true);assert.ok(f.events.indexOf('validate')<f.events.indexOf('measure'));});
 test(file+': shrinking and repeated rich text layouts retain the original five pixel gap',()=>{const f=fixture(322.275390625,187.55859375);f.run();assert.equal(f.badge.x,225.55859375);f.run();assert.equal(f.badge.x,225.55859375);});
 test(file+': layout validation precedes showing a new badge',()=>{const f=fixture(0,307.55859375);f.run();assert.ok(f.events.indexOf('validate')>=0);assert.ok(f.events.indexOf('validate')<f.events.indexOf('visible'));assert.equal(f.badge.x,345.55859375);});
}

test('VIP badge patch rejects absent, unexpected and duplicated handlers',()=>{assert.throws(()=>patch.apply(''),/Missing original/);const source=readFileSync('../client/js/main.min_e2686cb9.js','utf8');assert.throws(()=>patch.apply(source.replace('e.validateNow(),t.x=e.x+e.textWidth+5','e.changedLayout(),t.x=e.x+e.textWidth+5')),/Unexpected original/);const a=source.indexOf('.prototype.timeFunc=function(t,e){',source.indexOf('var VipUi=')),b=source.indexOf(',e.prototype.onShow=',a);assert.throws(()=>patch.apply(source.slice(0,b)+source.slice(a,b)+source.slice(b)),/Unexpected original/);});
test('VIP badge patch preserves every byte on a repeated run and changes only the original layout handler',()=>{for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){const source=readFileSync(file,'utf8');assert.equal(patch.apply(source),source);const original=source.replace('e.validateNow(),t.x=e.x+e.textWidth+5,t.$setVisible(!0)','t.$setVisible(!0),t.x=e.x+e.textWidth+5');assert.notEqual(original,source);assert.equal(patch.apply(original),source);}});
