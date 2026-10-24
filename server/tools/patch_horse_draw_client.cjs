const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'../..');
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,relative);let source=fs.readFileSync(file,'utf8');
 const before='e.prototype.on30611=function(t){var e=t.netData;e&&0!=e.status&&this.m_curModel.sd30611hdr(e)}',
 after='e.prototype.on30611=function(t){var e=t.netData;e&&e.term_id>0&&this.m_curModel.sd30611hdr(e)}';
 if(!source.includes(after)){if(!source.includes(before))throw Error('Missing horse query handler');source=source.replace(before,after);}
 const a=source.indexOf('var ChargerUi='),b=source.indexOf('__reflect(ChargerUi.prototype',a);if(a<0||b<0)throw Error('Missing horse page');let block=source.slice(a,b);
 const old='e.prototype.uptGNum=function(t){var e=t.getDataArray()[0];this.assetLab.text=e.toString()}',
 next='e.prototype.uptGNum=function(t){var e=t.getDataArray()[0];this.assetLab.text=e.toString();this.m_curModel.scmd30611Data&&this.sd30611Hdr(null)}';
 if(!block.includes(next)){if(!block.includes(old))throw Error('Missing horse inventory refresh');block=block.replace(old,next);}
 source=source.slice(0,a)+block+source.slice(b);
 fs.writeFileSync(file,source);console.log(relative+' horse closed-cache patched');
}
