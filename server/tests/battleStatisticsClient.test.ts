import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']) {
 const src=readFileSync(new URL('../'+file,import.meta.url),'utf8');
 const match=src.match(/\.rd14014=(function\(t\)\{.*?)\},e\}\(CtrlBase\)/);
 assert.ok(match,'original FightCtrl.rd14014');const receive=vm.runInNewContext('('+match[1]+'})');
 test(file+': wire14014 source and target names reach original statistics role_list',()=>{
  const payload={record_id:12n,s_name:'真实甲',t_name:'真实乙',s_zone_id:1,t_zone_id:1,hero_stat:[{total_dmg:5}],ga_stat:[]},before=structuredClone(payload);let shown:any;
  receive.call({showFightCountUi(data:any){shown=data;}},{netData:payload});
  assert.ok(shown.role_list);assert.deepEqual(JSON.parse(JSON.stringify(shown.role_list)),[{group:1,name:'真实甲',zone_id:1},{group:2,name:'真实乙',zone_id:1}]);
  assert.equal(shown.hero_stat,payload.hero_stat);assert.equal(shown.ga_stat,payload.ga_stat);assert.deepEqual(payload,before);
 });
 test(file+': an absent14014 payload does not open a phantom statistics window',()=>{receive.call({showFightCountUi(){assert.fail('unexpected window');}},{netData:null});});
}
