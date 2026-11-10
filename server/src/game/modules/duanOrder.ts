/** Pending real ranked-order endpoints; global activation follows the full ranked acceptance. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {NProto} from '../../protocol/consts.ts';
import {duanOrderPacket,claimDuanOrder} from '../services/duanOrder.ts';
import {pushGainPopup} from '../services/rewards.ts';
export class DuanOrderModule implements GameModule {
 readonly name='duanOrder';
 register(reg:ModuleRegistrar):void {
  reg.on(NProto.S19158,ctx=>{if(!ctx.session.player)return;try{ctx.reply(NProto.R19158,duanOrderPacket(ctx));}catch(error){ctx.world.log.error(`段位战令查询拒绝: ${String(error)}`);}});
  reg.on(NProto.S19160,ctx=>this.claim(ctx));
 }
 private claim(ctx:GameContext):void {
  if(!ctx.session.player)return;let result:ReturnType<typeof claimDuanOrder>;
  const tier=typeof ctx.data.win_num==='number'&&Number.isInteger(ctx.data.win_num)&&ctx.data.win_num>=0&&ctx.data.win_num<=32767?ctx.data.win_num:0;
  try{result=claimDuanOrder(ctx);}catch(error){ctx.world.log.error(`段位战令领奖拒绝: ${String(error)}`);ctx.reply(NProto.R19160,{res:0,msg:error instanceof Error?error.message:'保存失败，请重试',win_num:tier});return;}
  for(const action of [()=>ctx.reply(NProto.R19159,{lev_award:[result.row]}),()=>ctx.reply(NProto.R19160,{res:1,msg:'',win_num:tier}),()=>pushGainPopup(ctx.session,result.got)])try{action();}catch(error){ctx.world.log.error(`段位战令已保存，通知失败: ${String(error)}`);}
 }
}
