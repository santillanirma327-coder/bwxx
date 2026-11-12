import assert from 'node:assert/strict';import {test} from 'node:test';import {readFileSync} from 'node:fs';import vm from 'node:vm';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js'])test(file+': actual report channel map includes attack and realm while retaining existing labels',()=>{
 const source=readFileSync(file,'utf8'),marker=source.indexOf('MsgEumn;'),start=source.indexOf('!',marker),end=source.indexOf('}(MsgEumn',start),finish=source.indexOf(';',end),context:any={MsgEumn:{}};
 assert.ok(marker>=0&&start>marker&&end>start&&finish>end);vm.runInNewContext(source.slice(start,finish+1),context,{timeout:1000});
 assert.deepEqual([1,4,8,13,14,15,16].map(channel=>context.MsgEumn.ChatChannelName[channel]),['世界','军团','跨服','招募','同省','攻城战','阵营']);
});
