const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'../..');
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,relative);let source=fs.readFileSync(file,'utf8');
 const start=source.indexOf('var GlShtUpUi='),end=source.indexOf('__reflect(GlShtUpUi.prototype',start);
 if(start<0||end<0)throw Error('Missing chosen artifact page');let block=source.slice(start,end);
 const before='e.prototype.sd19381Hdr=function(t){this.disposeBones(),this.info=this.m_curModel.scmd19380Data,this.setHeroModel()}',
 after='e.prototype.sd19381Hdr=function(t){this.disposeBones(),this.info=this.m_curModel.scmd19380Data,this.updateInfo()}';
 if(!block.includes(after)){if(!block.includes(before))throw Error('Missing selection refresh anchor');block=block.replace(before,after);}
 source=source.slice(0,start)+block+source.slice(end);fs.writeFileSync(file,source);console.log(relative+' chosen artifact patched');
}
