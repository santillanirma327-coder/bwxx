/** Real143xx committed outcomes are the only source of order wins/participation. */
import type {GameContext} from '../types.ts';
import {duanState,duanSave} from './duanState.ts';
import {duanConfig,duanOrderRows,duanOrderClaim} from './duanRules.ts';
import {grantDuanRewards} from './duanRewards.ts';
import {assertEconomicState} from './welfareValidation.ts';
export class DuanOrderError extends Error {}
const fail=(message:string):never=>{throw new DuanOrderError(message);};
export function duanOrderOpen(ctx:GameContext):boolean {
 const c=duanConfig(ctx.world.deps.data),p=ctx.session.player!;return Number.isSafeInteger(p.lev)&&p.lev>=c.roleLevel&&Number.isSafeInteger(ctx.world.deps.config.worldLevel)&&ctx.world.deps.config.worldLevel>=c.worldLevel;
}
export function duanOrderPacket(ctx:GameContext){
 if(!duanOrderOpen(ctx))return{id:0,end_time:0,status:0,win_num:0,is_adv:0,win_num_award:[]};
 const s=duanState(ctx),rows=duanOrderRows(ctx.world.deps.data).filter(r=>r.term_id===s.order.term);
 return{id:s.order.term,end_time:s.season.end,status:1,win_num:rows[0].condi===0?s.order.wins:s.order.played,is_adv:s.order.advanced?1:0,
  win_num_award:[...new Set([...s.order.normal,...s.order.premium])].sort((a,b)=>a-b).map(win_num=>({win_num,is_reward:s.order.normal.includes(win_num)?1:0,is_adv_reward:s.order.premium.includes(win_num)?1:0}))};
}
export function duanOrderNotice(ctx:GameContext){
 const packet=duanOrderPacket(ctx),rows=duanOrderRows(ctx.world.deps.data).filter(r=>r.term_id===packet.id);
 const red=rows.some(row=>{const claimed=packet.win_num_award.find(r=>r.win_num===row.win_num);return row.win_num<=packet.win_num&&(!claimed?.is_reward&&row.normal.length>0||packet.is_adv===1&&!claimed?.is_adv_reward&&row.premium.length>0);});
 return{packet,red};
}
export function claimDuanOrder(ctx:GameContext){
 if(!duanOrderOpen(ctx))throw Error('角色和世界等级达到100级开放段位赛战令');
 return ctx.session.player!.commitMutation(()=>{
  const s=duanState(ctx),claim=duanOrderClaim(ctx.world.deps.data,s.order,ctx.data.win_num as number),got=grantDuanRewards(ctx,claim.rewards);s.order=claim.next;duanSave(ctx,s);
  return{got,row:{win_num:ctx.data.win_num,is_reward:s.order.normal.includes(ctx.data.win_num as number)?1:0,is_adv_reward:s.order.premium.includes(ctx.data.win_num as number)?1:0}};
 });
}
/** Exact1302 only. Default main stays closed until both real ranked modules are activated together. */
export function validateDuanOrderPurchase(ctx:GameContext,productId:number,quantity=1):void {
 const modules=ctx.world.modules??[];
 if(!modules.some(m=>m.name==='kfLol')||!modules.some(m=>m.name==='duanOrder'))fail('段位赛战令商品尚未开放');
 const product=ctx.world.deps.data.record<any>('charge_data','product',productId);
 if(productId!==1302||quantity!==1||!product||product.type!==17||product.price!==128||product.gold!==1280||product.gift!==0)fail('段位战令商品或购买数量异常');
 if(!duanOrderOpen(ctx))fail('角色和世界等级达到100级开放段位战令');
 const s=duanState(ctx);if(ctx.world.now()>=s.season.end)fail('请先完成上一赛季的待结算比赛');if(s.order.advanced)fail('本期段位战令已激活');
 duanOrderRows(ctx.world.deps.data);assertEconomicState(ctx,['wallet','bag','recharge']);ctx.session.player!.assertModuleSource('wallet');ctx.session.player!.assertModuleSource('bag');
}
/** Recharge owns payment, the original1280 gold rebate and the outer transaction. Preview rows are not immediate grants. */
export function purchaseDuanOrder(ctx:GameContext){
 validateDuanOrderPurchase(ctx,1302);const s=duanState(ctx);s.order.advanced=true;duanSave(ctx,s);
 ctx.session.player!.afterCommit(()=>{ctx.session.send(19158,duanOrderPacket(ctx));ctx.session.send(19161,{});});
 return{items:[],assets:[]};
}
