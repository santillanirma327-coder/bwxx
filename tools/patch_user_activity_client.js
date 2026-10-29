'use strict';
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const marker = '/* BWXX_USER_ACTIVITY_V1 */';
const patch = `${marker}
;(function(){
 if(typeof document==='undefined')return;
 var last=0,timer=0;
 function send(){timer=0;try{var n=NetMgr.gInst();if(!n.isSocketConnect()||!RoleCtrl.gInst().getRoleInfo())return;GProtoSendMsg[10016]=[];n.sendMsg(10016,{});last=Date.now();}catch(e){}}
 function activity(e){if(!e.isTrusted)return;var wait=1000-(Date.now()-last);if(wait<=0){if(timer)clearTimeout(timer);send();}else if(!timer)timer=setTimeout(send,wait);}
 ['pointerdown','pointermove','mousedown','touchstart','keydown','wheel'].forEach(function(name){document.addEventListener(name,activity,{capture:true,passive:true});});
})();
`;
const files = ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js'];
const changes = files.map(rel => {
  const file = path.join(root, rel), source = fs.readFileSync(file, 'utf8');
  const count = source.split(marker).length - 1;
  if (count > 1 || (count === 1 && !source.includes(patch))) throw Error('Unexpected activity patch: ' + rel);
  return {file, source: count ? source : source.replace(/\s*$/, '\n') + patch};
});
for (const {file, source} of changes) fs.writeFileSync(file, source);
