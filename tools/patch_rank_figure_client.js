const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
const from='.prototype.setHeroModel=function(t){var e=SettingCtrl.gInst().getCurlModel().getFigureConfigById(t),i=GlobalCtrl.gInst().getSkinModelRes(t,e.base_id.toString());';
const to='.prototype.setHeroModel=function(t){var e=SettingCtrl.gInst().getCurlModel().getFigureConfigById(t);if(!e)return void this.disposeBones();var i=GlobalCtrl.gInst().getSkinModelRes(t,e.base_id.toString());';
const cleanTouchedLine=source=>{const at=source.indexOf(to),end=source.indexOf('\n',at);return end<0?source.trimEnd():source.slice(0,end).trimEnd()+source.slice(end);};
const patches=['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js'].map(rel=>{
 const file=path.join(root,rel),source=fs.readFileSync(file,'utf8'),start=source.indexOf('var RankFcViewUi='),end=source.indexOf('__reflect(RankFcViewUi.prototype',start);
 if(start<0||end<start)throw Error('Missing original FC rank view: '+rel);
 let section=source.slice(start,end);
 if(section.split(to).length===2&&section.split(from).length===1)return{file,source:cleanTouchedLine(source)};
 if(section.split(from).length!==2||section.includes(to))throw Error('Unexpected FC figure method: '+rel);
 section=section.replace(from,to);return{file,source:cleanTouchedLine(source.slice(0,start)+section+source.slice(end))};
});
for(const {file,source} of patches)fs.writeFileSync(file,source);
