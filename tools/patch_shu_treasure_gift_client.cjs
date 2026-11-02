'use strict';
const fs=require('node:fs'),path=require('node:path'),marker='/* shu-treasure-gift-v1 */';
function apply(source){
  if(source.includes(marker))return source;
  const once=(body,from,to)=>{if(body.split(from).length!==2)throw Error('Unexpected shu gift anchor '+from);return body.replace(from,to);};
  const section=(name,change)=>{const a=source.indexOf('var '+name+'='),b=source.indexOf('__reflect('+name+'.prototype',a);if(a<0||b<a)throw Error('Missing '+name);const body=source.slice(a,b),next=change(body);if(next===body)throw Error('Unchanged '+name);source=source.slice(0,a)+next+source.slice(b);};
  const helper='var ShuTreasureGiftClient={info:null,hall:null,active:function(){var d=this.info;return !!d&&3804==d.charge_id&&d.close_time>NetMgr.gInst().getTime()},receive:function(d){this.info=d;if(this.hall&&this.hall.stage)this.attach(this.hall)},refresh:function(v){this.hall=v;SwingGiftCtrl.gInst().send19233();this.attach(v)},attach:function(v){if(!v.contentGroup||!v.contentGroup.stage)return;var b=v.shuTreasureGiftButton;if(!b){b=LimitedGiftClient.makeButton();b.label="寻龙盘礼包";b.addEventListener(egret.TouchEvent.TOUCH_TAP,this.open,this);v.shuTreasureGiftButton=b}b.width=150;b.height=36;var p=v.contentGroup.localToGlobal(Math.max(12,v.contentGroup.width-332),0),q=v.globalToLocal(p.x,p.y),tabs=v.tabScroll.getTransformedBounds(v);b.x=v.limitedGiftButton?v.limitedGiftButton.x-166:q.x;b.y=v.limitedGiftButton?v.limitedGiftButton.y:tabs.y+tabs.height+4;b.visible=this.active();v.addChild(b)},open:function(){if(!ShuTreasureGiftClient.active()){SwingGiftCtrl.gInst().send19233();return void ViewMgr.gInst().showTips("礼包未开放或已结束")}SwingGiftCtrl.gInst().opSdgcGift()}};';
  section('SwingGiftCtrl',body=>{
    body=once(body,'e.prototype.clearCtrlState=function(){','e.prototype.clearCtrlState=function(){ShuTreasureGiftClient.info=null,ShuTreasureGiftClient.hall=null,');
    return once(body,'e.prototype.on19233=function(t){var e=t.netData;e&&this.sendEvent(SwingGiftConst.EVT48,e)}','e.prototype.on19233=function(t){var e=t.netData;e&&(ShuTreasureGiftClient.receive(e),this.sendEvent(SwingGiftConst.EVT48,e))}');
  });
  section('RechargeHallUi',body=>{
    const from='egret.callLater(function(){LimitedGiftClient.attach(this)},this)';if(body.split(from).length!==3)throw Error('Unexpected hall entry points');
    return body.split(from).join('egret.callLater(function(){LimitedGiftClient.attach(this),ShuTreasureGiftClient.refresh(this)},this)');
  });
  source=once(source,'SwingGiftCtrl.gInst().openSdgcMn(!0)','ShuTreasureGiftClient.open()');
  section('SdgcGifUi',body=>{
    body=once(body,'this.vioId=i.record_id,this.cpt1.text="价值："+i.cost_price+"元"','this.vioId=i.record_id,this.vedio.visible=Number(i.record_id)>0,this.cpt1.text="价值："+ProductGoldPayment.label(i.cost_price)');
    body=once(body,'n=this.cpb;r==s&&','n=this.cpb;n.touchEnabled=n.touchChildren=i.charge_id>0&&s<r&&i.close_time>NetMgr.gInst().getTime(),CommonUtils.setComponentGray(n,n.touchEnabled),r==s&&');
    body=body.split('CommonUtils.uRUiClkEft(this.cpb),CommonUtils.remEvtLit(this.cpb)').join('this.cpb.touchEnabled=this.cpb.touchChildren=!1');
    body=once(body,'case this.vedio:FightCtrl.gInst().lookRecord(this.vioId);break;','case this.vedio:Number(this.vioId)>0&&FightCtrl.gInst().lookRecord(this.vioId);break;');
    body=once(body,'case this.cpb:if(!this.rechargeId)return;','case this.cpb:if(!this.rechargeId||!this.cpb.touchEnabled||this.endTime<=NetMgr.gInst().getTime())return;');
    return once(body,'for(var e=this.itemLs.length-1;e>0;e--)','for(var e=this.itemLs.length-1;e>=0;e--)');
  });
  return marker+'\n'+helper+'\n'+source;
}
if(require.main===module){const file=process.argv[2]||path.resolve(__dirname,'../client/js/main.min_e2686cb9.js');fs.writeFileSync(file,apply(fs.readFileSync(file,'utf8')));}
module.exports={apply};
