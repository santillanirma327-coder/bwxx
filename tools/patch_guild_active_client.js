// Preserve the server's existing highest-tier reward policy and make native UI match it.
const fs = require('node:fs'), path = require('node:path');
function receive(t) {
  var e = t.netData;
  if (!e) return;
  var cfg = this.m_curModel.getHyCfg2(), keys = Object.keys(cfg).map(Number).filter(Number.isSafeInteger).sort(function(a,b){return a-b;});
  var max = keys[keys.length-1], level = Math.max(0,Math.min(max,e.lev-1));
  var current = this.getHyLevCfg(level), next = this.getHyLevCfg(Math.min(max,level+1));
  var events = this.getHyEventList();
  for (var n=0;n<events.length;n++) for(var j=0;j<e.events.length;j++) if(events[n].type===e.events[j].type)events[n].count=e.events[j].count;
  var available = e.lev>0 && e.exp>=current.exp && current.awards.length>0;
  var info = {lev:level,exp:e.week_exp,daily_exp:e.daily_exp,week_exp:e.week_exp,events:events,levInfo:current,nLevInfo:next,
    activeClaimable:available,activeMax:level===max};
  RedCtrl.gInst().setRedDotState(GuildConst.GD_RED1,GuildConst.GD_RED,available);
  this.uptRed(); this.sendEvent(GuildConst.EVT25,info);
}
function render(t) {
  var e=t.getDataArray()[0], bar=this.cp5;
  bar.minimum=0;bar.maximum=e.levInfo.exp;bar.visible=true;
  bar.labelDisplay.text=e.exp+'/'+e.levInfo.exp;
  bar.labelFunction=function(){return e.exp+'/'+e.levInfo.exp;};bar.value=e.exp;bar.$setValue(e.exp);
  this.cp10.textFlow=HtmlUtil.parser(StringUtil.format('活跃等级：<font color=#1aa34e>[0]</font>',e.lev));
  this.cp4.textFlow=HtmlUtil.parser(StringUtil.format('今日已获活跃：<font color=#1aa34e>[0]</font>',e.daily_exp));
  this.cp3.textFlow=HtmlUtil.parser(StringUtil.format('本周已获活跃：<font color=#1aa34e>[0]</font>',e.week_exp));
  this.cp8.enabled=e.activeClaimable;this.cp8.label=e.activeClaimable?'领取奖励':'暂无奖励';
  CommonUtils.setComponentGray(this.cp8,e.activeClaimable);
  this.cp2.text=e.activeMax?'已达到最高活跃等级':'下一档需'+e.nLevInfo.exp+'活跃';this.cp2.visible=!e.activeClaimable;
  this.cp11.visible=this.m_curModel.guild_active_flag;
  // Empty tier zero must clear old icons when this view is reused by another role.
  for(var i=0;i<2;i++)this.cp0.getChildByName('item'+(i+1)).visible=i<e.levInfo.awards.length;
  this.updateRewardList(e.levInfo);this.updateAttr(e.levInfo,e.nLevInfo);this.updateList(e.events);
  function title(node){if(node.text==='下级奖励')node.text='本档奖励';for(var n=0;n<(node.numChildren||0);n++)title(node.getChildAt(n));}
  title(this.cp0);
}
function replaceMethod(source, className, method, next, body, oldHint) {
  const a=source.indexOf('var '+className+'='),b=source.indexOf('__reflect('+className+'.prototype',a);
  if(a<0||b<a)throw Error('Missing original '+className);
  const section=source.slice(a,b), startToken='e.prototype.'+method+'=',endToken=',e.prototype.'+next+'=';
  const begin=section.indexOf(startToken),end=section.indexOf(endToken,begin);
  if(begin<0||end<begin||section.indexOf(startToken,begin+1)>=0)throw Error('Unexpected original '+method);
  const start=begin+startToken.length,old=section.slice(start,end),replacement=body.toString();
  if(old===replacement)return source;
  if(old.replace(/\r\n/g,'\n')!==replacement.replace(/\r\n/g,'\n')&&!old.includes(oldHint))throw Error('Unexpected original '+method);
  return source.slice(0,a)+section.slice(0,start)+replacement+section.slice(end)+source.slice(b);
}
function apply(source) {
  source=replaceMethod(source,'GuildCtrl','sd18025Hdr','uptRed',receive,'i.nLevInfo=this.getHyLevCfg(i.lev+1)');
  source=replaceMethod(source,'GdHyUi','updateData','updateAttr',render,'this.updateRewardList(e.nLevInfo)');
  return source.split('\n').map(line=>line.includes('__reflect(GdHyUi.prototype')?line.trimEnd():line).join('\n');
}
if(require.main===module){
  const root=path.resolve(__dirname,'..');
  const results=['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js'].map(relative=>{
    const file=path.join(root,relative);return{file,text:apply(fs.readFileSync(file,'utf8'))};
  });
  for(const r of results)fs.writeFileSync(r.file,r.text);
}
module.exports={apply};
