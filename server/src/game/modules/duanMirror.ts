/** WIP mirror editor; not registered by the default server until the complete activity is accepted. */
import type {GameModule,ModuleRegistrar,GameContext} from '../types.ts';
import {mirrorOccurrence} from '../services/duanMirrorState.ts';
import {mirrorSlots,editMirrorSource,saveMirrorTeam,pruneMirrorTeam,mirrorFormationPacket} from '../services/duanMirrorTeams.ts';
import {settleMirrorPersonalEvents} from '../services/duanMirrorSeason.ts';
import {observeMirrorCutoff,mirrorCutoffClosed} from '../services/duanMirrorClock.ts';
export class DuanMirrorModule implements GameModule {
 readonly name='kfLolMirror';
 onEnter(ctx:GameContext):void {if(!ctx.session.player)return;try{observeMirrorCutoff(ctx.world,mirrorOccurrence(ctx));settleMirrorPersonalEvents(ctx);const event=mirrorOccurrence(ctx);if(ctx.world.now()>=event.start&&ctx.world.now()<event.end&&!mirrorCutoffClosed(ctx.world,event))pruneMirrorTeam(ctx);}catch(e){ctx.world.log.error(String(e));}}
 register(reg:ModuleRegistrar):void {
  reg.on(14326,ctx=>{const event=mirrorOccurrence(ctx),now=ctx.world.now();let status=0;try{observeMirrorCutoff(ctx.world,event);status=now>=event.start&&now<event.end&&!mirrorCutoffClosed(ctx.world,event)?1:0;}catch(e){ctx.world.log.error(String(e));}ctx.reply(14326,{status,start_time:event.start,end_time:event.end});});
  reg.on(14327,ctx=>{if(!ctx.session.player)return;try{ctx.reply(14327,mirrorSlots(ctx));}catch(e){ctx.world.log.error(String(e));ctx.reply(14327,{list:[]});}});
  reg.on(14328,ctx=>this.mutate(ctx,()=>editMirrorSource(ctx)));
  reg.on(14329,ctx=>this.mutate(ctx,()=>editMirrorSource(ctx,true)));
  reg.on(14331,ctx=>this.mutate(ctx,()=>saveMirrorTeam(ctx)));
 }
 private mutate(ctx:GameContext,action:()=>void):void {
  const p=ctx.session.player;if(!p)return;const extra=ctx.cmd===14331?{sign:Number.isInteger(ctx.data.sign)&&Number(ctx.data.sign)>=0&&Number(ctx.data.sign)<=255?Number(ctx.data.sign):0}:{};
  try{observeMirrorCutoff(ctx.world,mirrorOccurrence(ctx));settleMirrorPersonalEvents(ctx);p.commitMutation(action);}catch(e){ctx.world.log.error(String(e));ctx.reply(ctx.cmd,{res:0,msg:e instanceof Error?e.message:'保存失败，请重试',...extra});return;}
  ctx.reply(ctx.cmd,{res:1,msg:'',...extra});
  // Original rv14329 only removes an alias whose cached slot.pos is zero. A cold-restored
  // on-field slot keeps its old position, so always project the newly committed editor state.
  if([14328,14329,14331].includes(ctx.cmd)){
   const query={...ctx,data:{type:39,sign:0}};
   try{ctx.reply(14012,mirrorFormationPacket(query));ctx.reply(14327,mirrorSlots(query));}
   catch(e){ctx.world.log.error('镜像已保存，刷新编辑器失败: '+String(e));}
  }
 }
}
