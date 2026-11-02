'use strict';
const fs=require('node:fs'),path=require('node:path'),marker='/* luoyang-gifts-v1 */';
function apply(source){
  if(source.includes(marker))return source;
  if(!source.includes('var ProductGoldPayment='))throw Error('Gold payment patch required');
  const patch=(name,from,to)=>{const start=source.indexOf('var '+name+'='),end=source.indexOf('__reflect(',start);if(start<0||end<start)throw Error('Missing native '+name);let body=source.slice(start,end);if(body.split(from).length!==2)throw Error('Unexpected native '+name+' handler');source=source.slice(0,start)+body.replace(from,to)+source.slice(end);};
  patch('SongliGifUi','this.cpt=i.name,','this.cpt.text=i.name,');
  patch('SongliGifCtrl','e.prototype.clearCtrlState=function(){},','e.prototype.clearCtrlState=function(){this.gift_list={},this.delayOpen=!1,this.isWatchFight=!1},');
  return marker+'\n'+source;
}
if(require.main===module){const file=process.argv[2]||path.resolve(__dirname,'../client/js/main.min_e2686cb9.js');fs.writeFileSync(file,apply(fs.readFileSync(file,'utf8')));}
module.exports={apply};
