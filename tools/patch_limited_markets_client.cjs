'use strict';
const fs=require('node:fs'),path=require('node:path'),marker='/* limited-markets-v1 */';
function apply(source){
  if(source.includes(marker))return source;
  const section=(name,from,to)=>{const a=source.indexOf('var '+name+'='),b=source.indexOf('__reflect(',a);if(a<0||b<a)throw Error('Missing '+name);const body=source.slice(a,b);if(body.split(from).length!==2)throw Error('Unexpected '+name);source=source.slice(0,a)+body.replace(from,to)+source.slice(b);};
  // Historical event IDs moved between the original containers. Resolve only a live directory entry.
  const helper='var LimitedMarketNative={id:function(type,fallback){var m=DesenoActivityCtrl.gInst().getCurlModel(),a=m.activity_status_dic||[],ids=8==type?[801,802,803,804]:[3901,3902,3903],now=NetMgr.gInst().getTime(),v=a.filter(function(r){return ids.indexOf(r.activity_id)>=0&&1==r.status&&r.start_time<=now&&now<=r.end_time});return 1==v.length?v[0].activity_id:fallback}};';
  for(const[name,type,cmd]of [['MidAutumnActivityPage5',8,19031],['SwingGiftLimitTimeMarketUi',39,19301]])section(name,'this.m_curCtrl.send'+cmd+'(this.type)','this.type=LimitedMarketNative.id('+type+',this.type),this.m_curCtrl.send'+cmd+'(this.type)');
  section('DesenoActivityModel','3902==t?SwingGiftCtrl.gInst().send19301(t):','3902==t||3903==t?SwingGiftCtrl.gInst().send19301(t):');
  return marker+'\n'+helper+'\n'+source;
}
if(require.main===module){const file=process.argv[2]||path.resolve(__dirname,'../client/js/main.min_e2686cb9.js');fs.writeFileSync(file,apply(fs.readFileSync(file,'utf8')));}
module.exports={apply};
