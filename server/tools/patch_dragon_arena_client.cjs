// Three fixed teams must render without a virtual viewport dependency.
const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'../..');
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,relative);let source=fs.readFileSync(file,'utf8');
 const edits=[
  ['DzrFsUi','var e=this.cp3;e.itemRenderer=','var e=this.cp3;e.useVirtualLayout=!1;e.itemRenderer='],
  ['DzrTzUi','var e=this.cp8;e.itemRenderer=','var e=this.cp8;e.useVirtualLayout=!1;e.itemRenderer='],
  ['DzrTzUi','var i=this.cp9;i.itemRenderer=','var i=this.cp9;i.useVirtualLayout=!1;i.itemRenderer='],
  ['DzrSysUi','var r=this.cp25;this.lstion2=','var r=this.cp25;r.useVirtualLayout=!1;this.lstion2='],
  ['DzrRUi','var i=this.cp10;i.itemRenderer=','var i=this.cp10;i.useVirtualLayout=!1;i.itemRenderer='],
  ['DzrFsUi','null!=e&&t&&(e.source=t)','null!=e&&t&&(e.source=t,this.cp3.validateNow())'],
  ['DzrTzUi','e&&t&&(e.source=t)','e&&t&&(e.source=t,this.cp8.validateNow(),this.cp9.validateNow())'],
  ['DzrSysUi','null!=this.lstion2&&t&&(this.lstion2.source=t)','null!=this.lstion2&&t&&(this.lstion2.source=t,this.cp25.validateNow())'],
  ['DzrSysUi','this.udHLs(i)}','this.udHLs(i),this.cp25.validateNow()}'],
 ];
 for(const [name,before,after] of edits){
  const start=source.indexOf('var '+name+'='),end=source.indexOf('__reflect('+name+'.prototype',start);if(start<0||end<0)throw Error('Missing class '+name);
  const block=source.slice(start,end);if(block.includes(after))continue;if(!block.includes(before))throw Error('Missing patch anchor '+name);
  source=source.slice(0,start)+block.replace(before,after)+source.slice(end);
 }
 fs.writeFileSync(file,source);console.log(relative+' fixed team lists patched');
}
