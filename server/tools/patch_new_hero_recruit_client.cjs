const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'../..');
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,relative);let s=fs.readFileSync(file,'utf8');
 const a=s.indexOf('var SwingGiftHeroRecruitNewUi='),b=s.indexOf('__reflect(SwingGiftHeroRecruitNewUi.prototype',a);
 if(a<0||b<0)throw Error('Missing current new hero page');
 const q=s.slice(a,b),before='if(i){var s=PropsCtrl',after='if(i){this.recordBtn.visible="0"!=e.record_id.dataStr;var s=PropsCtrl';
 if(!q.includes(after)){if(!q.includes(before))throw Error('Missing new hero anchor');s=s.slice(0,a)+q.replace(before,after)+s.slice(b);}
 //19078 has no request fields. Cold entry must not dereference a response that has not arrived.
 const old='this.m_curCtrl.send19078(this.m_curModel.scmd19078Data.activity_id)';
 const begin=s.indexOf('var SwingGiftHeroRecruitNewUi='),end=s.indexOf('__reflect(SwingGiftHeroRecruitNewUi.prototype',begin);
 const current=s.slice(begin,end);
 if(current.includes(old))s=s.slice(0,begin)+current.replace(old,'this.m_curCtrl.send19078()')+s.slice(end);
 else if(!current.includes('this.m_curCtrl.send19078()'))throw Error('Missing new hero cold entry anchor');
 fs.writeFileSync(file,s);console.log(relative+' new hero recruit patched');
}
