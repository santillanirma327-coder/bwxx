import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {bindLimitedOfferGifts,limitedOfferPayload,limitedOfferActivityEntries} from '../services/limitedOfferGifts.ts';
export class LimitedOfferGiftsModule implements GameModule{
  readonly name='limitedOfferGifts';
  register(reg:ModuleRegistrar):void{reg.on(19035,ctx=>this.push(ctx,Number(ctx.data.activity_id)));}
  onEnter(ctx:GameContext):void{if(!ctx.session.player)return;bindLimitedOfferGifts(ctx);for(const t of limitedOfferActivityEntries(ctx))this.push(ctx,t.activity_id);}
  private push(ctx:GameContext,activityId:number):void{
    if(!ctx.session.player)return;const id=Number.isSafeInteger(activityId)&&activityId>0&&activityId<=0x7fffffff?activityId:0;
    try{bindLimitedOfferGifts(ctx);ctx.session.send(19035,limitedOfferPayload(ctx,id));}
    catch(error){ctx.world.log.error('限时好礼查询拒绝: '+String(error));ctx.session.send(19035,{activity_id:id,start_time:0,end_time:0,status:0,unique_id:0,entrance:1,gift_name:'',hero_base_id:0,skid_id:0,record_id:0,list:[]});}
  }
}
