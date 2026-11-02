'use strict';
const fs=require('node:fs'),path=require('node:path'),marker='/* fashion-jade-offers-v1 */';
function apply(source){
  if(source.includes(marker))return source;
  const once=(body,from,to)=>{if(body.split(from).length!==2)throw Error('Unexpected fashion/jade anchor '+from);return body.replace(from,to);};
  const section=(name,change)=>{const a=source.indexOf('var '+name+'='),b=source.indexOf('__reflect('+name+'.prototype',a);if(a<0||b<a)throw Error('Missing '+name);const body=source.slice(a,b),next=change(body);if(next===body)throw Error('Unchanged '+name);source=source.slice(0,a)+next+source.slice(b);};
  const helper='var FashionJadeNative={rows:function(e){var m=DesenoActivityCtrl.gInst().getCurlModel(),n=NetMgr.gInst().getTime();return(m.activity_status_dic||[]).filter(function(r){return r.activity_id>=3001&&r.activity_id<=3003&&r.entrance==e&&1==r.status&&r.start_time<=n&&n<=r.end_time})},id:function(e,f){var r=this.rows(e);return 1==r.length?r[0].activity_id:f},create:function(e,f){var p=new SwingGiftFashionGiftUi(this.id(e,f));return p.__fashionEntrance=e,p},refresh:function(p){if(p.__fashionEntrance){var id=this.id(p.__fashionEntrance,p.type);if(id!=p.type){p.type=id,p.info=void 0,p.disposeBones();var names={3001:"propitiousActivity/xr_bg_jrhl.jpg",3002:"swingGift/ld_bg_szlb.jpg",3003:"midAutumnActivity/rx_bg_szlb.jpg"};p.iconLoadFinish(ResMgr.gInst().getUIDefaultRes(names[id],!0))}}}};';
  for(const[name,entrance,id]of [['SwingGiftMainUi',1,3002],['MidAutumnActivityMainUi',2,3003],['PropitiousActivityMainUi',3,3001]])section(name,body=>{
    body=once(body,'a=r.getCurlModel().getActivityStatus('+id+'),a!=ComCt.activityStatus.close2&&','a=FashionJadeNative.rows('+entrance+').length,a&&');
    if(entrance===2)body=once(body,'for(var l=0;l<this.btnList.length;l++)','a=r.getCurlModel().getActivityStatus(4101),a==ComCt.activityStatus.open&&o.lev>=125&&(this.btnList.push(this.tabBtn20),0==n&&(n=MidAutumnActivityConst.tabType.tab_type20));for(var l=0;l<this.btnList.length;l++)');
    return once(body,'new SwingGiftFashionGiftUi('+id+')','FashionJadeNative.create('+entrance+','+id+')');
  });
  section('SwingGiftFashionGiftUi',body=>{
    body=once(body,'this.m_curCtrl.send19083(this.type)','FashionJadeNative.refresh(this),this.m_curCtrl.send19083(this.type)');
    body=once(body,'this.info=e;','this.disposeBones(),this.attrLab.text="",this.info=e;');
    return once(body,'this.priceLab2.text=StringUtil.format("价值 : [0]",i.origin)','this.priceLab2.text="价值 : "+ProductGoldPayment.label(i.origin)');
  });
  section('JadeDrawLimitTimeGiftUi',body=>once(body,'this.priceLab2.text=StringUtil.format("价值 : [0]",i.origin)','this.priceLab2.text="价值 : "+ProductGoldPayment.label(i.origin)'));
  source=once(source,'4101==t||4102==t?SwingGiftCtrl.gInst().send19301(t)','4101==t||4102==t?SwingGiftCtrl.gInst().send19091(t)');
  return marker+'\n'+helper+'\n'+source;
}
if(require.main===module){const file=process.argv[2]||path.resolve(__dirname,'../client/js/main.min_e2686cb9.js');fs.writeFileSync(file,apply(fs.readFileSync(file,'utf8')));}
module.exports={apply};
