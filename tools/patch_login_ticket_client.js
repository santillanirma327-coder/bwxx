'use strict';
const fs = require('node:fs'), path = require('node:path'), root = path.resolve(__dirname, '..');
const marker = '/* BWXX_LOGIN_TICKET_V1 */';
const patch = `${marker}
;(function(){
 if(typeof location==='undefined')return;
 try{var p=new URLSearchParams(location.hash.slice(1)),a=p.get('bwxx-account'),t=p.get('bwxx-ticket');if(a&&t){sessionStorage.setItem('bwxx-ticket:'+a,t);p.delete('bwxx-account');p.delete('bwxx-ticket');history.replaceState(null,'',location.pathname+location.search+(p.toString()?'#'+p.toString():''));}}catch(e){}
 var send=NetMgr.prototype.sendMsg;
 NetMgr.prototype.sendMsg=function(cmd,data){if(cmd===10000&&data){try{var token=sessionStorage.getItem('bwxx-ticket:'+data.account);if(token)data=Object.assign({},data,{ticket:token});}catch(e){}}return send.call(this,cmd,data);};
})();
`;
const changes = ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js'].map(rel => {
  const file = path.join(root, rel), source = fs.readFileSync(file, 'utf8'), count = source.split(marker).length - 1;
  if (count > 1 || (count === 1 && !source.includes(patch))) throw Error('Unexpected login ticket patch: ' + rel);
  return {file, source: count ? source : source.replace(/\s*$/, '\n') + patch};
});
for (const {file, source} of changes) fs.writeFileSync(file, source);
