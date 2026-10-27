const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
const from='.prototype.setHeroModel=function(t){var e=SettingCtrl.gInst().getCurlModel().getFigureConfigById(t),i=';
const to='.prototype.setHeroModel=function(t){var e=SettingCtrl.gInst().getCurlModel().getFigureConfigById(t);if(!e)return void this.disposeBones();var i=';
const views=['RankFcViewUi','RankArenaViewUi','RankCampaginViewUi','RankEndlessTrailViewUi','RankRunningManViewUi','RankGuildViewUi'];
const patches=['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js'].map(rel=>{
 const file=path.join(root,rel);let source=fs.readFileSync(file,'utf8');
 for(const name of views){
  const start=source.indexOf('var '+name+'='),end=source.indexOf('__reflect('+name+'.prototype',start);
  if(start<0||end<start)throw Error('Missing original rank view '+name+': '+rel);
  let section=source.slice(start,end);
  if(section.split(to).length===2&&section.split(from).length===1)continue;
  if(section.split(from).length!==2||section.includes(to))throw Error('Unexpected figure method '+name+': '+rel);
  section=section.replace(from,to);source=source.slice(0,start)+section+source.slice(end);
 }
 return{file,source:source.split('\n').map(line=>line.includes(to)?line.trimEnd():line).join('\n')};
});
for(const {file,source} of patches)fs.writeFileSync(file,source);
