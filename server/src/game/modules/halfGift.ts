/**19360/19361: the user confirmed on2026-10-28 that this activity's rules have not been designed. */
import type {GameModule,ModuleRegistrar} from '../types.ts';
import {NProto} from '../../protocol/consts.ts';
export class HalfGiftModule implements GameModule{
 readonly name='halfGift';
 register(reg:ModuleRegistrar):void{
  reg.on(NProto.S19360,ctx=>{
   if(!ctx.session.player)return;
   // Native BnqdCtrl computes its red flag from reward_status, independently of status.
   ctx.session.send(NProto.R19360,{end_time:0,status:0,reward_status:1,gift:[]});
  });
  reg.on(NProto.S19361,ctx=>{
   if(ctx.session.player)ctx.session.send(NProto.R19361,{res:0,msg:'活动规则尚未配置，暂未开放'});
  });
 }
}
