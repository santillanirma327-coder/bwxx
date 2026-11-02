import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {bindLimitedMarkets,marketPayload,marketActivityEntries} from '../services/limitedMarkets.ts';
export class LimitedMarketsModule implements GameModule{
  readonly name='limitedMarkets';
  register(reg:ModuleRegistrar):void{for(const[cmd,type]of [[19031,8],[19301,39]])reg.on(cmd,ctx=>this.push(ctx,cmd,type,Number(ctx.data.activity_id)));}
  onEnter(ctx:GameContext):void{if(!ctx.session.player)return;bindLimitedMarkets(ctx);for(const t of marketActivityEntries(ctx))this.push(ctx,t.activity_id<1000?19031:19301,t.activity_id<1000?8:39,t.activity_id);}
  private push(ctx:GameContext,cmd:number,type:number,activityId:number):void{
    if(!ctx.session.player)return;
    const id=Number.isSafeInteger(activityId)&&activityId>0&&activityId<=0x7fffffff?activityId:0;
    try{bindLimitedMarkets(ctx);ctx.session.send(cmd,marketPayload(ctx,type,id));}
    catch(error){ctx.world.log.error('限时商市查询拒绝: '+String(error));ctx.session.send(cmd,{activity_id:id,start_time:0,end_time:0,status:0,unique_id:0,entrance:1,good_list:[]});}
  }
}
