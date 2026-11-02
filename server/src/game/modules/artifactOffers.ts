import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {bindArtifactOffers,artifactOfferPayload,artifactOfferActivityEntries} from '../services/artifactOffers.ts';
export class ArtifactOffersModule implements GameModule{
  readonly name='artifactOffers';
  register(reg:ModuleRegistrar):void{reg.on(19076,ctx=>this.push(ctx,Number(ctx.data.activity_id)));}
  onEnter(ctx:GameContext):void{if(!ctx.session.player)return;bindArtifactOffers(ctx);for(const t of artifactOfferActivityEntries(ctx))this.push(ctx,t.activity_id);}
  private push(ctx:GameContext,activityId:number):void{
    if(!ctx.session.player)return;const id=Number.isSafeInteger(activityId)&&activityId>0&&activityId<=0x7fffffff?activityId:0;
    try{bindArtifactOffers(ctx);ctx.session.send(19076,artifactOfferPayload(ctx,id));}
    catch(error){ctx.world.log.error('神器特惠查询拒绝: '+String(error));ctx.session.send(19076,{activity_id:id,start_time:0,end_time:0,status:0,unique_id:0,entrance:1,gift_name:'',list:[]});}
  }
}
