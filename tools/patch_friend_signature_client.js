const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
const from='.prototype.send11803Msg=function(t){var e={};e.signature=t;var i=NetMgr.gInst();i.sendMsg(NProtoNum.S11802,e)}';
const to=from.replace('NProtoNum.S11802','NProtoNum.S11803');
const files=['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js'];
const patches=files.map(rel=>{
 const file=path.join(root,rel),source=fs.readFileSync(file,'utf8');
 if(source.split(to).length===2&&source.split(from).length===1)return{file,source};
 if(source.split(from).length!==2||source.includes(to))throw Error('Unexpected native friend signature sender: '+rel);
 return{file,source:source.replace(from,to)};
});
for(const {file,source} of patches)fs.writeFileSync(file,source);
