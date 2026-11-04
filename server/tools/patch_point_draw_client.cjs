'use strict';
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
const changes = [
  ['e.prototype.on30610=function(t){var e=t.netData;if(e)return 1!=e.res?void GlobalCtrl.gInst().showErrorMsg(e.msg):void this.m_curModel.sd30610hdr(e)}',
   'e.prototype.on30610=function(t){var e=t.netData;e&&(0===e.first_red_status||1===e.first_red_status)&&this.m_curModel.sd30610hdr(e)}'],
  ['e.prototype.sd30610hdr=function(t){this.pjSetsRed=!1,this.scmd30607Data&&(this.scmd30607Data.first_red_status=1),this.sendEvent(DesenoActivityConst.EVT3),this.setRed()}',
   'e.prototype.sd30610hdr=function(t){this.pjSetsRed=0===t.first_red_status,this.scmd30607Data&&(this.scmd30607Data.first_red_status=t.first_red_status),this.sendEvent(DesenoActivityConst.EVT3),this.setRed()}'],
];
for (const file of ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js']) {
  const target = path.join(root, file);
  let source = fs.readFileSync(target, 'utf8');
  for (const [before, after] of changes) {
    if (source.includes(after)) continue;
    if (source.split(before).length !== 2) throw Error('Expected exactly one point callback: ' + file);
    source = source.replace(before, after);
  }
  fs.writeFileSync(target, source);
  console.log(file + ' point red-read protocol patched');
}
