import type { GameContext,GameModule,ModuleRegistrar } from '../../types.ts';
import { EAST_HAN_LOCAL,eastHanTerm,eastHanOpen,eastHanState,eastHanTail,eastHanStages,eastHanDaily,eastHanStat,eastHanRoll,eastHanShop } from '../../services/eastHanTreasure.ts';
import { canAfford,costByDesc,parseDescriptors } from '../../services/rewards.ts';
import { countItem,removeItem } from '../../services/item.ts';
import { grantPairsCtx,newGrantAcc,popupPairs } from './util.ts';
import { consumeAdd } from './common.ts';
import { BagModule,StorageType } from '../bag.ts';
import { pushRoleData } from '../role.ts';

import { assertEastHanState } from '../../services/eastHanStateValidation.ts';
function validState(ctx:GameContext):boolean {
 try{assertEastHanState(ctx.session.player!);return true;}
 catch(error){ctx.world.log.error('东汉秘宝存档异常，保留原档: '+String(error));return false;}
}

export class EastHanTreasureModule implements GameModule {
 readonly name='eastHanTreasure';
 register(reg:ModuleRegistrar):void {
  reg.on(19055,ctx=>this.info(ctx));reg.on(19056,ctx=>this.draw(ctx));reg.on(19057,ctx=>this.claim(ctx));
  reg.on(19058,ctx=>this.shop(ctx));reg.on(19059,ctx=>this.buy(ctx));
 }
 private info(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;const t=eastHanTerm(ctx.world),activityId=Number(ctx.data.activity_id);
  if(!validState(ctx)||!t||t.activityId!==activityId){ctx.session.send(19055,{activity_id:activityId,start_time:0,end_time:0,status:2,unique_id:0,entrance:0,
   left_free_times:0,next_free_time:0,left_red_times:100,left_orange_times:30,cur_stage:0,stage_list:[]});return;}
  ctx.session.send(19055,{activity_id:t.activityId,start_time:t.start,end_time:t.end,status:eastHanOpen(ctx.world,p,t)?1:2,
   unique_id:t.id,entrance:t.entrance,...eastHanTail(ctx.world,p,t)});
 }
 private draw(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;const t=eastHanTerm(ctx.world),times=Number(ctx.data.times),valid=validState(ctx);
  const fail=(msg:string)=>ctx.session.send(19056,{res:0,msg,times:times===1||times===10?times:0,item_list:[],
   ...(valid&&t?eastHanTail(ctx.world,p,t):{left_free_times:0,next_free_time:0,left_red_times:100,left_orange_times:30,cur_stage:0,stage_list:[]})});
  if(!valid)return fail('东汉秘宝存档异常，请联系管理员修复');
  if(!t||!eastHanOpen(ctx.world,p,t))return fail('东汉秘宝尚未开放或本期已结束');
  if(times!==1&&times!==10)return fail('开启次数必须为1或10');
  const daily=eastHanDaily(ctx.world,p);
  if(eastHanState(p,t).total+times>32767||daily.used+times>EAST_HAN_LOCAL.dailyDrawLimit)return fail('开启次数已达上限');
  try{p.commitMutation(()=>{
   const s=eastHanState(p,t),config=t.config;let goldSpent=0;
   if(times===1&&ctx.world.now()>=s.freeAt)s.freeAt=ctx.world.now()+EAST_HAN_LOCAL.freeCooldownSeconds;
   else{
    const item=parseDescriptors(times===1?config.single_item_loss:config.multi_item_loss),gold=parseDescriptors(times===1?config.single_gold_loss:config.multi_gold_loss);
    if(item.length!==1||item[0].type!=='loss'||item[0].label!=='item'||item[0].base_id!==1000190||item[0].num!==times
     ||gold.length!==1||gold[0].type!=='loss'||gold[0].label!=='item'||gold[0].base_id!==2||!Number.isSafeInteger(gold[0].num)||Number(gold[0].num)<=0)
     throw Error('东汉秘宝费用配置无效');
    if(countItem(p,1000190)>=times){if(!removeItem(p,1000190,times))throw Error('秘宝券不足');}
    else{if(!canAfford(p,gold).ok||!costByDesc(p,gold))throw Error('元宝不足');goldSpent=Number(gold[0].num);}
   }
   const picks:ReturnType<typeof eastHanRoll>[]=[];
   for(let i=0;i<times;i++)picks.push(eastHanRoll(ctx.world,t,s,times===10&&i===9&&!picks.some(r=>r.type<=3)));
   const extra=parseDescriptors(times===1?config.single_award:config.multi_award);
   if(!extra.length||extra.some(d=>d.type!=='gain'||d.label!=='item'||![13,55].includes(Number(d.base_id))||!Number.isSafeInteger(d.num)||Number(d.num)<=0))
    throw Error('东汉秘宝附赠配置无效');
   const acc=newGrantAcc();grantPairsCtx(ctx,p,[...picks,...extra.map(d=>({base_id:Number(d.base_id),num:Number(d.num)}))],acc);
   s.total+=times;s.dailyDay=daily.day;s.dailyUsed=daily.used+times;p.set('eastHanTreasure',s);
   if(goldSpent>0){const total=consumeAdd(p,goldSpent);p.afterCommit(()=>ctx.session.send(19330,{total}));}
   p.afterCommit(()=>{
    new BagModule().pushChange(ctx,StorageType.backpack);pushRoleData(ctx.session);
    ctx.session.send(17021,{notice_type:11,list:[...acc.rewards].map(([base_id,num])=>({base_id,num}))});
    ctx.session.send(19056,{res:1,msg:'',times,...eastHanTail(ctx.world,p,t),item_list:picks.map(r=>({base_id:r.base_id}))});
    ctx.session.send(12391,{stat_list:[eastHanStat(ctx.world,p)]});
   });
  });}catch(e){ctx.world.log.error('东汉秘宝结算失败: '+String(e));fail('开启未完成：'+(e instanceof Error?e.message:'保存失败'));}
 }
 private claim(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;const t=eastHanTerm(ctx.world),stage=Number(ctx.data.stage),valid=validState(ctx);
  const fail=(msg:string)=>ctx.session.send(19057,{res:0,msg,cur_stage:valid&&t?eastHanState(p,t).total:0,stage_list:valid&&t?eastHanStages(ctx.world,eastHanState(p,t)):[]});
  if(!valid)return fail('东汉秘宝存档异常，请联系管理员修复');
  if(!t||!eastHanOpen(ctx.world,p,t))return fail('东汉秘宝尚未开放或本期已结束');
  const r=eastHanStages(ctx.world,eastHanState(p,t)).find(r=>r.stage===stage);
  if(!r||r.status!==1)return fail('累计奖励未达成或已领取');
  try{p.commitMutation(()=>{
   const s=eastHanState(p,t);this.validateRewards(ctx,r.items);grantPairsCtx(ctx,p,r.items.map(r=>({base_id:r.base_id,num:r.quantity})),newGrantAcc());
   s.claimed.push(stage);p.set('eastHanTreasure',s);
   p.afterCommit(()=>{new BagModule().pushChange(ctx,StorageType.backpack);pushRoleData(ctx.session);
    ctx.session.send(19057,{res:1,msg:'',cur_stage:s.total,stage_list:eastHanStages(ctx.world,s)});popupPairs(ctx,r.items.map(r=>({base_id:r.base_id,num:r.quantity})));});
  });}catch(e){ctx.world.log.error('东汉秘宝累计奖励失败: '+String(e));fail('累计奖励保存失败，请重试');}
 }
 private shop(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;const t=eastHanTerm(ctx.world);
  if(!validState(ctx)){ctx.session.send(19058,{end_time:0,status:2,buy_list:[]});return;}
  ctx.session.send(19058,{end_time:t?.end??0,status:eastHanOpen(ctx.world,p,t)?1:2,buy_list:t?eastHanShop(ctx.world,t)
   .map(r=>({shop_id:Number(r.id),num:eastHanState(p,t).purchases[r.id]??0})):[]});
 }
 private buy(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;const t=eastHanTerm(ctx.world),shop_id=Number(ctx.data.shop_id),num=Number(ctx.data.num),valid=validState(ctx);
  const fail=(msg:string)=>ctx.session.send(19059,{res:0,msg,shop_id:Number.isSafeInteger(shop_id)?shop_id:0,num:valid&&t?eastHanState(p,t).purchases[shop_id]??0:0});
  if(!valid)return fail('东汉秘宝存档异常，请联系管理员修复');
  if(!t||!eastHanOpen(ctx.world,p,t))return fail('东汉秘宝尚未开放或本期已结束');
  const row=eastHanShop(ctx.world,t).find(r=>r.id===shop_id),used=eastHanState(p,t).purchases[shop_id]??0;
  if(!row||!Number.isSafeInteger(num)||num<=0||num>1000||!Number.isSafeInteger(used+num)||used+num>2147483647
   ||Number(row.purchase_times)>0&&used+num>Number(row.purchase_times)||p.lev<Number(row.level))return fail('兑换数量、等级或限购条件不符');
  try{p.commitMutation(()=>{
   const s=eastHanState(p,t),cost=parseDescriptors(row.price).map(d=>({...d,num:Number(d.num)*num})),
    award=parseDescriptors(row.award).map(d=>({base_id:Number(d.base_id),quantity:Number(d.num)*num}));
   if(!cost.length||cost.some(d=>d.type!=='loss'||d.label!=='item'||d.base_id!==55||!Number.isSafeInteger(d.num)||Number(d.num)<=0))
    throw Error('秘宝商城费用配置无效');
   this.validateRewards(ctx,award);if(!canAfford(p,cost).ok||!costByDesc(p,cost))throw Error('秘宝积分不足');
   grantPairsCtx(ctx,p,award.map(r=>({base_id:r.base_id,num:r.quantity})),newGrantAcc());
   s.purchases[shop_id]=used+num;p.set('eastHanTreasure',s);
   p.afterCommit(()=>{new BagModule().pushChange(ctx,StorageType.backpack);pushRoleData(ctx.session);
    ctx.session.send(19059,{res:1,msg:'',shop_id,num:s.purchases[shop_id]});popupPairs(ctx,award.map(r=>({base_id:r.base_id,num:r.quantity})));});
  });}catch(e){ctx.world.log.error('秘宝商城兑换失败: '+String(e));fail('兑换未完成：'+(e instanceof Error?e.message:'保存失败'));}
 }
 private validateRewards(ctx:GameContext,items:{base_id:number;quantity:number}[]):void {
  if(!items.length||items.some(r=>!Number.isSafeInteger(r.base_id)||!ctx.world.deps.data.record('item_data','get_data',r.base_id)
   ||!Number.isSafeInteger(r.quantity)||r.quantity<=0))throw Error('东汉秘宝奖励配置无效');
 }
}
