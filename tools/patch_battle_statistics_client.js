const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
const from='.rd14014=function(t){var e=t.netData;e&&this.showFightCountUi(e)}';
const to='.rd14014=function(t){var e=t.netData;e&&this.showFightCountUi(Object.assign({},e,{role_list:[{group:1,name:e.s_name,zone_id:e.s_zone_id},{group:2,name:e.t_name,zone_id:e.t_zone_id}]}))}';
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let s=fs.readFileSync(file,'utf8');
 if(!s.includes(to)){if(s.split(from).length!==2)throw Error('Unexpected original14014 handler: '+rel);s=s.replace(from,to);}
 s=s.split('\n').map(line=>line.includes(to)?line.trimEnd():line).join('\n');fs.writeFileSync(file,s);
}
