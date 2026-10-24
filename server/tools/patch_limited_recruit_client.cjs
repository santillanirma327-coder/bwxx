const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'../..');
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,relative);let s=fs.readFileSync(file,'utf8');
 const a=s.indexOf('var SwingGiftHeroRecruitUi='),b=s.indexOf('__reflect(SwingGiftHeroRecruitUi.prototype',a);
 if(a<0||b<0)throw Error('Missing limited recruit UI');
 const q=s.slice(a,b),before='if(i){this.assetLab.text',after='if(i){this.recordBtn.visible="0"!=e.record_id.dataStr,this.assetLab.text';
 if(!q.includes(after)){if(!q.includes(before))throw Error('Missing limited recruit anchor');s=s.slice(0,a)+q.replace(before,after)+s.slice(b);}
 fs.writeFileSync(file,s);console.log(relative+' limited recruitment patched');
}
