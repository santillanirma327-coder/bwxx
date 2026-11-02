import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {bindFashionJadeOffers,fashionJadePayload,fashionJadeActivityEntries} from '../services/fashionJadeOffers.ts';
export class FashionJadeOffersModule implements GameModule{
  readonly name='fashionJadeOffers';
  register(reg:ModuleRegistrar):void{for(const[cmd,type]of [[19083,30],[19091,41]])reg.on(cmd,ctx=>this.push(ctx,cmd,type,Number(ctx.data.activity_id)));}
  onEnter(ctx:GameContext):void{if(!ctx.session.player)return;bindFashionJadeOffers(ctx);for(const t of fashionJadeActivityEntries(ctx)){const type=t.activity_id<4000?30:41;this.push(ctx,type===30?19083:19091,type,t.activity_id);}}
  private push(ctx:GameContext,cmd:number,type:number,activityId:number):void{
    if(!ctx.session.player)return;const id=Number.isSafeInteger(activityId)&&activityId>0&&activityId<=0x7fffffff?activityId:0;
    try{bindFashionJadeOffers(ctx);ctx.session.send(cmd,fashionJadePayload(ctx,id,type));}
    catch(error){ctx.world.log.error('时装玉石礼包查询拒绝: '+String(error));ctx.session.send(cmd,{activity_id:id,start_time:0,end_time:0,status:0,unique_id:0,entrance:1,...(type===41?{gift_name:''}:{hero_base_id:0,skid_id:0,record_id:0}),list:[]});}
  }
}
