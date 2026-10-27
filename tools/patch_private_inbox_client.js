const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let s=fs.readFileSync(file,'utf8');
 const from='var s=FriendCtrl.gInst().getFriendDataByRoleId(t.rid);s&&this.addPrivatePerson(s,!0);';
 const to='var s=FriendCtrl.gInst().getFriendDataByRoleId(t.rid),privateOwn=RoleCtrl.gInst().getRoleInfo();!s&&privateOwn&&!privateOwn.rid.isEqual(t.rid)&&(s={id:t.rid,platform:t.platform,zone_id:t.zone_id,name:t.name,lev:t.lev,sex:t.sex,looks:t.looks,online:1,online_time:t.timeInfo});s&&this.addPrivatePerson(s,!0);';
 if(!s.includes(to)){if(s.split(from).length!==2)throw Error('Unexpected native private inbox pattern: '+rel);s=s.replace(from,to);}
 s=s.split('\n').map(line=>line.includes(to)?line.trimEnd():line).join('\n');fs.writeFileSync(file,s);
}
