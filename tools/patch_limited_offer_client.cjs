'use strict';
const fs=require('node:fs'),path=require('node:path'),marker='/* limited-offer-gifts-v1 */';
function apply(source){
  if(source.includes(marker))return source;
  const section=(name,change)=>{const a=source.indexOf('var '+name+'='),b=source.indexOf('__reflect('+name+'.prototype',a);if(a<0||b<a)throw Error('Missing '+name);const body=source.slice(a,b),next=change(body);if(next===body)throw Error('Unchanged '+name);source=source.slice(0,a)+next+source.slice(b);};
  const once=(body,from,to)=>{if(body.split(from).length!==2)throw Error('Unexpected client anchor '+from);return body.replace(from,to);};
  // Resolve three existing pages per container from actual19002 rows. Never manufacture activity data.
  const helper='var LimitedOfferNative={slots:{1:[7,18,15],2:[5,16,22],3:[7,15,11]},rows:function(e){var m=DesenoActivityCtrl.gInst().getCurlModel(),n=NetMgr.gInst().getTime();return(m.activity_status_dic||[]).filter(function(r){return r.activity_id>=1001&&r.activity_id<=1008&&r.entrance==e&&1==r.status&&r.start_time<=n&&n<=r.end_time}).sort(function(a,b){return a.activity_id-b.activity_id})},id:function(e,s,f){var r=this.rows(e)[this.slots[e].indexOf(s)];return r?r.activity_id:f},has:function(e,s){return this.rows(e).length>this.slots[e].indexOf(s)},create:function(e,s,f){var p=new MidAutumnActivityPage2(this.id(e,s,f));return p.__offerEntrance=e,p.__offerSlot=s,p},refresh:function(p){if(p.__offerEntrance){var id=this.id(p.__offerEntrance,p.__offerSlot,p.type);if(id!=p.type){p.type=id,p.info=void 0,p.disposeBones();var names={1001:"midAutumnActivity/sc_bg_xshl1.jpg",1002:"midAutumnActivity/sc_bg_xshl2.jpg",1003:"swingGift/sb_bg_xshl1.jpg",1004:"swingGift/jd_bg_xshl2.jpg",1005:"swingGift/sb_bg_xshl1.jpg",1006:"swingGift/jd_bg_xshl2.jpg",1007:"midAutumnActivity/sc_bg_xshl1.jpg",1008:"midAutumnActivity/sc_bg_xshl2.jpg"};p.iconLoadFinish(ResMgr.gInst().getUIDefaultRes(names[id],!0))}}}};';
  for(const[name,entrance,constant,gates,third]of [
    ['SwingGiftMainUi',1,'SwingGiftConst',[[1003,7],[1004,18]],15],
    ['MidAutumnActivityMainUi',2,'MidAutumnActivityConst',[[1001,5],[1002,16]],22],
    ['PropitiousActivityMainUi',3,'SwingGiftConst',[[1001,7],[1002,15]],11],
  ])section(name,body=>{
    for(const[id,slot]of gates)body=once(body,'a=r.getCurlModel().getActivityStatus('+id+'),a!=ComCt.activityStatus.close2&&','a=LimitedOfferNative.has('+entrance+','+slot+'),a&&');
    const anchor='for(var l=0;l<this.btnList.length;l++)',base=gates[0][1];body=once(body,anchor,'LimitedOfferNative.has('+entrance+','+third+')&&(this.btnList.push(this.tabBtn'+third+'),0==n&&(n='+constant+'.tabType.tab_type'+third+'));this.tabBtn'+gates[1][1]+'.getChildAt(0).skinName=this.tabBtn'+base+'.getChildAt(0).skinName,this.tabBtn'+third+'.getChildAt(0).skinName=this.tabBtn'+base+'.getChildAt(0).skinName;'+anchor);
    for(const slot of [gates[0][1],gates[1][1],third]){
      const re=new RegExp('(t=='+constant+'\\.tabType\\.tab_type'+slot+'\\?this\\.m_pageGroup\\[this\\.select_index\\]\\|\\|\\(this\\.m_pageGroup\\[this\\.select_index\\]=)new MidAutumnActivityPage2\\((100[1-8])\\)');
      const match=body.match(re);if(!match)throw Error('Missing gift page '+name+'/'+slot);body=body.replace(re,'$1LimitedOfferNative.create('+entrance+','+slot+',$2)');
    }
    return body;
  });
  section('MidAutumnActivityPage2',body=>{
    body=once(body,'this.m_curCtrl.send19035(this.type)','LimitedOfferNative.refresh(this),this.m_curCtrl.send19035(this.type)');
    body=once(body,'this.info=e;','this.disposeBones(),this.info=e;');
    return once(body,'this.priceLab2.text=StringUtil.format("价值 : [0]",i.origin)','this.priceLab2.text="价值 : "+ProductGoldPayment.label(i.origin)');
  });
  return marker+'\n'+helper+'\n'+source;
}
if(require.main===module){const file=process.argv[2]||path.resolve(__dirname,'../client/js/main.min_e2686cb9.js');fs.writeFileSync(file,apply(fs.readFileSync(file,'utf8')));}
module.exports={apply};
