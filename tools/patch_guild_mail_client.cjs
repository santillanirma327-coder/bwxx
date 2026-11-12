'use strict';
const fs=require('node:fs'),path=require('node:path');
function apply(source){
 function patchClass(name,marker,changes){const start=source.indexOf('var '+name+'='),end=source.indexOf('__reflect('+name,start);if(start<0||end<start)throw Error('Missing original '+name);let block=source.slice(start,end);if(!block.includes(marker))for(const [old,value]of changes){if(block.split(old).length!==2)throw Error('Original '+name+' changed');block=block.replace(old,value);}source=source.slice(0,start)+block+source.slice(end);}
 patchClass('GuildMainUi','e.prototype.mailAuthority=',[
  ['this.aDEvtLit(GuildConst.EVT2,this.isShEmail,this),this.checkRed()','this.aDEvtLit(GuildConst.EVT2,this.isShEmail,this),this.aDEvtLit(GuildConst.EVT5,this.mailAuthority,this),this.checkRed(),this.mailAuthority(null)'],
  ['e.prototype.isShEmail=','e.prototype.mailAuthority=function(t){var e=t?t.getDataArray()[0]:this.m_curCtrl._gdInfo;this.cp12.visible=!!e&&e.post>=GuildConst.Positions.ScoutLeader},e.prototype.isShEmail=']
 ]);
 patchClass('GdMailUi','e.prototype.refreshMailInfo=',[
  ['this.aDEvtLit(GuildConst.EVT48,this.updateView,this)','this.aDEvtLit(GuildConst.EVT48,this.updateView,this),this.aDEvtLit(GuildConst.EVT5,this.refreshMailInfo,this),this.refreshMailInfo(null)'],
  ['this._count=e},e}(ViewUiBase);','this._count=e},e.prototype.refreshMailInfo=function(t){var e=t?t.getDataArray()[0]:this.m_curCtrl._gdInfo;e&&this.updateView({getDataArray:function(){return[e.mail_count]}})},e}(ViewUiBase);']
 ]);
 return source.split('\n').map(line=>line.includes('e.prototype.mailAuthority=')||line.includes('e.prototype.refreshMailInfo=')?line.replace(/[ \t\r]+$/,''):line).join('\n');
}
module.exports={apply};
if(require.main===module)for(const file of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){const target=path.resolve(__dirname,'..',file);fs.writeFileSync(target,apply(fs.readFileSync(target,'utf8')));console.log('Patched original guild mail:',file);}
