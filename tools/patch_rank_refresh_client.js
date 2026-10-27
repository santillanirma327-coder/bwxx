const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
const views=[['RankFcViewUi','fc'],['RankArenaViewUi','arena'],['RankCampaginViewUi','campagin'],['RankEndlessTrailViewUi','endlessTrial'],['RankGuildViewUi','guild']];
const patches=['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js'].map(rel=>{
 const file=path.join(root,rel);let source=fs.readFileSync(file,'utf8');
 for(const [name,type] of views){
  const start=source.indexOf('var '+name+'='),end=source.indexOf('__reflect('+name+'.prototype',start);
  if(start<0||end<start)throw Error('Missing original rank view '+name+': '+rel);
  let section=source.slice(start,end);
  const from='.prototype.scmd15001Handler=function(t){var e=t.getDataArray()[0];if(e.type==RankConst.RankType.'+type+'){',to=from+'this.listCollection.removeAll();';
  if(section.split(to).length===2)continue;
  if(section.split(from).length!==2||section.includes(to))throw Error('Unexpected rank handler '+name+': '+rel);
  section=section.replace(from,to);source=source.slice(0,start)+section+source.slice(end);
 }
 return{file,source:source.split('\n').map(line=>views.some(([,type])=>line.includes('if(e.type==RankConst.RankType.'+type+'){this.listCollection.removeAll();'))?line.trimEnd():line).join('\n')};
});
for(const {file,source} of patches)fs.writeFileSync(file,source);
