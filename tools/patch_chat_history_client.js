const fs=require('fs'),path=require('path'),root=path.resolve(__dirname,'..');
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let s=fs.readFileSync(file,'utf8');
 const from='.prototype.scmd10413Handler=function(t){t.arr1.sort(CommonUtils.compare("sendtime"))',to='.prototype.scmd10413Handler=function(t){t.arr1.sort(CommonUtils.compareUp("sendtime"))';
 const privateHistory=require('./patch_private_history_client.js');
 if(!s.includes(to)&&!privateHistory.hasSnapshot(s)){if(s.split(from).length!==2)throw Error('Unexpected history parser: '+rel);s=s.replace(from,to);}
 const replace=(a,b)=>{if(s.includes(b)||a.startsWith('.prototype.On10413=')&&privateHistory.hasController(s))return;if(s.split(a).length!==2)throw Error('Unexpected native history pattern: '+rel);s=s.replace(a,b);};
 replace('var i=t.arr1[e],s=MessageParser.GetMsgData(i.msg),r=new ChatData;', 'var i=t.arr1[e],history=this.historyTab&&this.historyTab[i.channel];if(history&&history.some(function(e){return e.timeInfo===i.sendtime&&e.platform===i.platform&&e.zone_id===i.zone_id&&e.msgData&&e.msgData.sourceString===i.msg&&e.rid&&i.rid&&e.rid.isEqual(i.rid)}))continue;var s=MessageParser.GetMsgData(i.msg),r=new ChatData;');
 replace('e.push(t),this.historyTab[t.channel]=e;var i=e.length-20;', 'e.push(t),e.sort(CommonUtils.compareUp("timeInfo")),this.historyTab[t.channel]=e;var i=e.length-20;');
 replace('.prototype.On10413=function(t){var e=t.netData;e&&this.m_curModel.scmd10413Handler(e)}', '.prototype.On10413=function(t){var e=t.netData;if(e){this.m_curModel.scmd10413Handler(e);var historyView=ViewMgr.gInst().getViewByName(ViewConst.chatMainUi);historyView&&ViewMgr.gInst().viewIsVisible(ViewConst.chatMainUi)&&historyView.updateMsgList()}}');
 fs.writeFileSync(file,s);
}
