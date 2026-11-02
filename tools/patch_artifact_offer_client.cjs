'use strict';
const fs=require('node:fs'),path=require('node:path'),marker='/* artifact-offers-v1 */';
function apply(source){
  if(source.includes(marker))return source;
  const once=(body,from,to)=>{if(body.split(from).length!==2)throw Error('Unexpected artifact anchor '+from);return body.replace(from,to);};
  const section=(name,change)=>{const a=source.indexOf('var '+name+'='),b=source.indexOf('__reflect('+name+'.prototype',a);if(a<0||b<a)throw Error('Missing '+name);const body=source.slice(a,b),next=change(body);if(next===body)throw Error('Unchanged '+name);source=source.slice(0,a)+next+source.slice(b);};
  const helper='var ArtifactOfferNative={rows:function(e){var m=DesenoActivityCtrl.gInst().getCurlModel(),n=NetMgr.gInst().getTime();return(m.activity_status_dic||[]).filter(function(r){return r.activity_id>=2601&&r.activity_id<=2604&&r.entrance==e&&1==r.status&&r.start_time<=n&&n<=r.end_time})},price:function(id){var d=SwingGiftCtrl.gInst().getCurlModel().scmd19076Data,n=NetMgr.gInst().getTime();return d&&1==d.status&&d.start_time<=n&&n<=d.end_time&&d.list&&1==d.list.length&&d.list[0].charge_id==id?d.list[0].price:NaN}};';
  for(const[name,entrance,id]of [['SwingGiftMainUi',1,2601],['MidAutumnActivityMainUi',2,2602],['PropitiousActivityMainUi',3,2603]])section(name,body=>once(body,'a=r.getCurlModel().getActivityStatus('+id+'),a!=ComCt.activityStatus.close2&&o.lev>=80&&','a=ArtifactOfferNative.rows('+entrance+').length,a&&o.lev>=80&&'));
  section('SwingGiftLimitTimeGiftUi',body=>once(body,'this.priceLab2.text=StringUtil.format("价值 : [0]",i.origin)','this.priceLab2.text="价值 : "+ProductGoldPayment.label(i.origin)'));
  source=once(source,'var c=ProductGoldPayment.cost(p.price),r=RoleCtrl.gInst().getRoleInfo();return !r||Number(r.gold)<c?', 'var price=15==p.type?ArtifactOfferNative.price(t):p.price;if(!isFinite(price)||price<=0)return void GlobalCtrl.gInst().showErrorMsg("请刷新活动商品");var c=ProductGoldPayment.cost(price),r=RoleCtrl.gInst().getRoleInfo();return !r||Number(r.gold)<c?');
  return marker+'\n'+helper+'\n'+source;
}
if(require.main===module){const file=process.argv[2]||path.resolve(__dirname,'../client/js/main.min_e2686cb9.js');fs.writeFileSync(file,apply(fs.readFileSync(file,'utf8')));}
module.exports={apply};
