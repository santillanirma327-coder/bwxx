const fs=require('node:fs'),path=require('node:path');
const before='var e=t.getDataArray()[0];0==e.recruit_count?(this.cp1.visible=!0,this.cp2.visible=!1):(this.cp1.visible=!1,this.cp2.visible=!0,this.cp3.textFlow=HtmlUtil.parser(StringUtil.format(this.gLang("10080"),20)))';
const after='var e=t.getDataArray()[0];if(!e||!(e.post>GuildConst.Positions.Member)){this.onHide();return}this.cp1.visible=0===e.recruit_count,this.cp2.visible=!this.cp1.visible;if(this.cp1.visible){for(var i=0;i<this.cp1.numChildren;i++){var s=this.cp1.getChildAt(i);s.text&&s.text.indexOf("每日首次")>=0&&(s.text="（本军团每日首次发布免费）",s.visible=!0)}}else this.cp3.textFlow=HtmlUtil.parser(StringUtil.format(this.gLang("10080"),20))';
function apply(source){
 const a=source.indexOf('var GdRecruitUi='),b=source.indexOf('__reflect(GdRecruitUi.prototype',a);
 if(a<0||b<a)throw Error('Missing original GdRecruitUi');const section=source.slice(a,b),count=s=>section.split(s).length-1;
 if(!(count(after)===1&&count(before)===0)){
  if(count(before)!==1||count(after)!==0)throw Error('Unexpected original GdRecruitUi');
  source=source.slice(0,a)+section.replace(before,after)+source.slice(b);
 }
 const c=source.indexOf('var ChatModel='),d=source.indexOf('__reflect(ChatModel.prototype',c);if(c<0||d<c)throw Error('Missing original ChatModel');
 const part=source.slice(c,d),old='}this.setChatNum(o,MsgEumn.ChatChannel.Private)',next='}t.arr2.length&&this.setChatNum(o,MsgEumn.ChatChannel.Private)';
 if(!part.includes(next)&&!require('./patch_private_history_client.js').hasSnapshot(part)){
  if(part.split(old).length!==2)throw Error('Unexpected original private history counter');
  source=source.slice(0,c)+part.replace(old,next)+source.slice(d);
 }
 return source.split('\n').map(line=>line.includes('__reflect(GdRecruitUi.prototype')||line.includes('__reflect(ChatModel.prototype')?line.trimEnd():line).join('\n');
}
if(require.main===module){
 const root=path.resolve(__dirname,'..'),results=['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js'].map(relative=>{
  const file=path.join(root,relative);return{file,text:apply(fs.readFileSync(file,'utf8'))};});
 for(const result of results)fs.writeFileSync(result.file,result.text);
}
module.exports={apply};
