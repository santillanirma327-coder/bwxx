// Close an open settings view when the current identity loses management permission.
const fs=require('node:fs'),path=require('node:path');
function replace(source,old,next){
 const a=source.indexOf('var GdJoinSetUi='),b=source.indexOf('__reflect(GdJoinSetUi.prototype',a);
 if(a<0||b<a)throw Error('Missing original GdJoinSetUi');const section=source.slice(a,b),count=s=>section.split(s).length-1;
 if(count(next)===1&&count(old)===(next.includes(old)?1:0))return source;
 if(count(old)!==1||count(next)!==0)throw Error('Unexpected original GdJoinSetUi');
 return source.slice(0,a)+section.replace(old,next)+source.slice(b);
}
function apply(source){
 source=replace(source,'var e=t.getDataArray()[0],i=e.join_lev;this._vFlag=',
  'var e=t.getDataArray()[0];if(!e||!(e.post>GuildConst.Positions.Member)){this.onHide();return}var i=e.join_lev;this._vFlag=');
 return source.split('\n').map(line=>line.includes('__reflect(GdJoinSetUi.prototype')?line.trimEnd():line).join('\n');
}
if(require.main===module){
 const root=path.resolve(__dirname,'..');const results=['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js'].map(relative=>{
  const file=path.join(root,relative);return{file,text:apply(fs.readFileSync(file,'utf8'))};});
 for(const result of results)fs.writeFileSync(result.file,result.text);
}
module.exports={apply};
