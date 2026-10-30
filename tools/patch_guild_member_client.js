// Render the authoritative post as text instead of the shared fallback post bitmap.
const fs=require('node:fs'),path=require('node:path');
const before='var h=RES.getRes(l);this.cp7.texture=h,this.cp6.visible=0==t.postDiff;';
const after='this.cp7.visible=!1;var h=this._guildPostLabel;h||(h=new eui.Label,h.size=18,h.bold=!0,h.textColor=0x4c8436,h.touchEnabled=!1,h.width=140,h.height=26,this.cp7.parent.addChild(h),this._guildPostLabel=h),h.x=this.cp7.x,h.y=this.cp7.y,h.text=(100===t.post?"团长":80===t.post?"副团长":60===t.post?"长老":"成员"),this.cp6.visible=0==t.postDiff;';
function replace(source,cls,old,next){
 const a=source.indexOf('var '+cls+'='),b=source.indexOf('__reflect('+cls+'.prototype',a);
 if(a<0||b<a)throw Error('Missing original '+cls);const s=source.slice(a,b),count=t=>s.split(t).length-1;
 if(count(next)===1&&count(old)===(next.includes(old)?1:0))return source;
 if(count(old)!==1||count(next)!==0)throw Error('Unexpected original guild member '+cls);
 return source.slice(0,a)+s.replace(old,next)+source.slice(b);
}
function apply(source){
 source=replace(source,'GdInfoRndr',before,after);
 source=replace(source,'GuildCtrl','this.showView(ViewConst.gdMgerSetUi,[',
  'this._guildSelectedMember=t,this.showView(ViewConst.gdMgerSetUi,[');
 source=replace(source,'GdMgerSetUi','this.aDEvtLit(GuildConst.EVT5,this.setData,this)},e.prototype.btnClick=',
  'this.aDEvtLit(GuildConst.EVT5,this.setData,this);var e=this.m_curCtrl._guildSelectedMember,i=this.m_curCtrl._gdInfo;e&&i&&this.setData({getDataArray:function(){return[i,e]}})},e.prototype.btnClick=');
 source=replace(source,'GdMgerSetUi','var e=t.getDataArray(),i=[],s=e[0],r=e[1];this.cp8.text=',
  'var e=t.getDataArray(),i=[],s=e[0],r=e[1];if(!s||!r){this.onHide();return}this.cp8.text=');
 return source.split('\n').map(line=>line.includes('__reflect(GdInfoRndr.prototype')||line.includes('__reflect(GdMgerSetUi.prototype')||line.includes('this._guildSelectedMember=t')?line.trimEnd():line).join('\n');
}
if(require.main===module){
 const root=path.resolve(__dirname,'..');const results=['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js'].map(r=>{
  const file=path.join(root,r);return{file,text:apply(fs.readFileSync(file,'utf8'))};});
 for(const r of results)fs.writeFileSync(r.file,r.text);
}
module.exports={apply};
