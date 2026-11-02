'use strict';
const fs = require('node:fs'), path = require('node:path');
const marker = '/* limited-gifts-v1 */';
const client = `${marker}
var LimitedGiftClient={list:[],panel:null,timer:null,buttons:{},
makeButton:function(){var b=new eui.Button(),skin=new eui.Skin(),bg=new eui.Rect();bg.percentWidth=100;bg.percentHeight=100;bg.fillColor=0xa66b24;bg.strokeColor=0xffd58a;bg.strokeWeight=2;bg.ellipseWidth=10;bg.ellipseHeight=10;var label=new eui.Label();label.percentWidth=100;label.percentHeight=100;label.size=22;label.bold=true;label.textColor=0xfff4dd;label.textAlign="center";label.verticalAlign="middle";skin.skinParts=["labelDisplay"];skin.labelDisplay=label;skin.elementsContent=[bg,label];b.skinName=skin;return b},
receive:function(event){var data=event.netData;if(data){this.list=data.gift_list||[];if(this.panel)this.render()}},
purchased:function(event){var data=event.netData;if(!data)return;if(0==data.res)return void GlobalCtrl.gInst().showErrorMsg(data.msg);NetMgr.gInst().sendMsg(12305)},
attach:function(view){if(!view.contentGroup||!view.contentGroup.stage)return;var button=view.limitedGiftButton;if(!button){button=this.makeButton();button.label="限时礼包";button.addEventListener(egret.TouchEvent.TOUCH_TAP,this.open,this);view.limitedGiftButton=button}button.width=150;button.height=36;var point=view.contentGroup.localToGlobal(Math.max(12,view.contentGroup.width-166),0),local=view.globalToLocal(point.x,point.y);button.x=local.x;var tabs=view.tabScroll.getTransformedBounds(view);button.y=tabs.y+tabs.height+4;view.addChild(button)},
open:function(){this.close();NetMgr.gInst().sendMsg(12305);var self=this,table=ResMgr.gInst().getDefaultRes("charge_time_limit_gift_data_json");if(table){this.table=table[1];this.render()}else RES.getResAsync("charge_time_limit_gift_data_json",function(data){if(data){self.table=data[1];self.render()}else GlobalCtrl.gInst().showErrorMsg("礼包配置加载失败，请重试")},this)},
close:function(){if(this.timer){clearInterval(this.timer);this.timer=null}if(this.panel&&this.panel.parent)this.panel.parent.removeChild(this.panel);this.panel=null;this.buttons={}},
text:function(parent,value,x,y,width,size,color){var label=new eui.Label();label.text=value;label.x=x;label.y=y;label.width=width;label.size=size;label.textColor=color||0xffedca;parent.addChild(label);return label},
render:function(){if(!this.table)return;var stage=egret.MainContext.instance.stage,w=Math.min(640,stage.stageWidth),h=stage.stageHeight-100;this.close();var panel=new eui.Group();panel.width=w;panel.height=h;panel.x=(stage.stageWidth-w)/2;panel.y=50;this.panel=panel;var bg=new eui.Rect();bg.width=w;bg.height=h;bg.fillColor=0x29190f;bg.fillAlpha=.98;panel.addChild(bg);this.text(panel,"限时礼包",20,22,w-150,28,0xffd67c);var back=this.makeButton();back.label="返回";back.width=110;back.height=44;back.x=w-130;back.y=14;back.addEventListener(egret.TouchEvent.TOUCH_TAP,this.close,this);panel.addChild(back);var scroll=new eui.Scroller();scroll.x=12;scroll.y=80;scroll.width=w-24;scroll.height=h-100;var group=new eui.Group();group.width=w-24;group.layout=new eui.VerticalLayout();group.layout.gap=10;scroll.viewport=group;panel.limitedScroll=scroll;panel.addChild(scroll);var rows=this.list.slice().sort(function(a,b){return a.gift_id-b.gift_id}),self=this;
if(!rows.length)this.text(group,"暂无已解锁的限时礼包",20,10,w-60,24);for(var index=0;index<rows.length;index++){var offer=rows[index],row=this.table[offer.gift_id];if(!row)continue;var card=new eui.Group();card.width=w-24;card.height=174;var rect=new eui.Rect();rect.width=card.width;rect.height=174;rect.fillColor=0x513524;card.addChild(rect);this.text(card,row.name,14,10,card.width-25,24,0xffd67c);var awards=[],all=row.award||{};for(var key in all){var reward=all[key],item=PropsCtrl.gInst().getItemDataConfigByBaseId(reward.base_id);if(item)awards.push(item.name+"×"+reward.num)}var rewards=this.text(card,awards.join("、"),14,47,card.width-28,18);rewards.wordWrap=true;rewards.height=Math.max(44,Math.ceil(rewards.textHeight||86)+6);var rowY=47+rewards.height+14;card.height=rect.height=rowY+62;var countdown=this.text(card,"",14,rowY+6,card.width-185,20);var button=this.makeButton();button.width=160;button.height=48;button.x=card.width-174;button.y=rowY;card.addChild(button);this.buttons[row.charge_id]=button;button.addEventListener(egret.TouchEvent.TOUCH_TAP,(function(id){return function(){self.close();RechargeCtrl.gInst().rechargeMoney(id)}})(row.charge_id),this);group.addChild(card);(function(o,r,b,label){var update=function(){var now=NetMgr.gInst().getTime(),left=Math.max(0,o.expire_time-now),future=now<o.expire_time-r.time;if(future){b.label="未开始";b.enabled=false;label.text="礼包尚未开始"}else if(left<=0){b.label="已结束";b.enabled=false;label.text="礼包已过期"}else if(o.left_num<=0){b.label="已购买";b.enabled=false;label.text="本档已购"}else{b.label=ProductGoldPayment.label(r.price);b.enabled=true;label.text="剩余 "+Math.floor(left/3600)+":"+("0"+Math.floor(left%3600/60)).slice(-2)+":"+("0"+Math.floor(left%60)).slice(-2)+" · 限购"+o.left_num}};card.limitedUpdate=function(){update();b.alpha=b.enabled?1:.55};card.limitedUpdate()})(offer,row,button,countdown)}stage.addChild(panel);this.timer=setInterval(function(){for(var i=0;i<group.numChildren;i++){var card=group.getChildAt(i);if(card.limitedUpdate)card.limitedUpdate()}},1000)
}};
`;
function replaceOne(source, from, to) {
  if (source.split(from).length !== 2) throw Error('Unexpected original limited-gift integration point');
  return source.replace(from,to);
}
function apply(source) {
  if(source.includes(marker))return source;
  if(!source.includes('var ProductGoldPayment='))throw Error('Gold product payment patch is required');
  source=replaceOne(source,'this.aNetLit(19421,this.rv19421,this)},e.prototype.showRechargeView=',
    'this.aNetLit(19421,this.rv19421,this),this.aNetLit(12305,LimitedGiftClient.receive,LimitedGiftClient),this.aNetLit(12307,LimitedGiftClient.purchased,LimitedGiftClient)},e.prototype.showRechargeView=');
  source=replaceOne(source,'e.prototype.clearCtrlState=function(){this.m_rechargeGifts={}',
    'e.prototype.clearCtrlState=function(){LimitedGiftClient.close(),LimitedGiftClient.list=[],this.m_rechargeGifts={}');
  const start=source.indexOf('var RechargeHallUi='),end=source.indexOf('__reflect(',start);
  if(start<0||end<start)throw Error('Missing native recharge hall');
  let body=source.slice(start,end);
  const hook='e.prototype.childrenCreated=function(){t.prototype.childrenCreated.call(this),';
  body=replaceOne(body,hook,hook+'egret.callLater(function(){LimitedGiftClient.attach(this)},this),');
  body=replaceOne(body,'e.prototype.onShow=function(){t.prototype.onShow.call(this)}',
    'e.prototype.onShow=function(){t.prototype.onShow.call(this),egret.callLater(function(){LimitedGiftClient.attach(this)},this)}');
  return client+source.slice(0,start)+body+source.slice(end);
}
if(require.main===module){const file=process.argv[2]||path.resolve(__dirname,'../client/js/main.min_e2686cb9.js');fs.writeFileSync(file,apply(fs.readFileSync(file,'utf8')));}
module.exports={apply};
