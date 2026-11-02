import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {bindShuTreasureGift,shuTreasureGiftPayload,closedShuTreasureGift} from '../services/shuTreasureGift.ts';
export class ShuTreasureGiftModule implements GameModule{
  readonly name='shuTreasureGift';
  register(reg:ModuleRegistrar):void{reg.on(19233,ctx=>this.push(ctx));}
  onEnter(ctx:GameContext):void{this.push(ctx);}
  private push(ctx:GameContext):void{if(!ctx.session.player)return;try{bindShuTreasureGift(ctx);ctx.session.send(19233,shuTreasureGiftPayload(ctx));}catch(error){ctx.world.log.error('寻龙盘礼包查询拒绝: '+String(error));ctx.session.send(19233,closedShuTreasureGift());}}
}
