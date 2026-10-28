const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
const from='.prototype.setHeroModel=function(t){var e=this.m_curModel.getFigureConfigById(t),i=';
const to='.prototype.setHeroModel=function(t){var e=this.m_curModel.getFigureConfigById(t);if(!e)return this.disposeBones(),this.show_figure_id=0,this.figureConLab1.text=this.figureConLab2.text=this.figureConStatusLab1.text=this.figureConStatusLab2.text="",void 0;var i=';
const normalize=s=>s.split(String.fromCharCode(10)).map(line=>line.includes('.prototype.setHeroModel=function(t){var e=this.m_curModel.getFigureConfigById(t);if(!e)')?line.trimEnd():line).join(String.fromCharCode(10));
const patches=['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js'].map(rel=>{
 const file=path.join(root,rel);let source=fs.readFileSync(file,'utf8');
 const start=source.indexOf('var ChangeLookUi='),end=source.indexOf('__reflect(ChangeLookUi.prototype',start);
 if(start<0||end<start)throw Error('Missing original ChangeLookUi: '+rel);
 const section=source.slice(start,end);
 const intermediate=to.replace('text="",void 0','text=String(),void 0');
 if(section.split(intermediate).length===2){source=source.slice(0,start)+section.replace(intermediate,to)+source.slice(end);return{file,source:normalize(source)};}
 if(section.split(to).length===2&&section.split(from).length===1)return{file,source:normalize(source)};
 if(section.split(from).length!==2||section.includes(to))throw Error('Unexpected original figure method: '+rel);
 source=source.slice(0,start)+section.replace(from,to)+source.slice(end);
 return{file,source:normalize(source)};
});
for(const {file,source} of patches)fs.writeFileSync(file,source);
