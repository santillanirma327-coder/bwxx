import type { GameContext,GameModule,ModuleRegistrar } from '../../types.ts';
import { NProto } from '../../../protocol/consts.ts';
import { QUICK_ACTIVITY_ID,quickTerm,quickSave,quickOpen,quickRows,quickRewards,tuples,settleQuickActivity } from '../../services/quickActivity.ts';
import { grantByDesc,pushGainPopup } from '../../services/rewards.ts';

export class QuickActivityModule implements GameModule {
  readonly name='quickActivity';
  register(reg:ModuleRegistrar):void {
    reg.on(NProto.S19043,ctx=>this.info(ctx));
    reg.on(NProto.S19045,ctx=>this.claim(ctx));
  }
  private info(ctx:GameContext):void {
    const p=ctx.session.player;if(!p)return;
    settleQuickActivity(ctx.world);
    const id=Number(ctx.data.activity_id),term=id===QUICK_ACTIVITY_ID?quickTerm(ctx.world):undefined,save=quickSave(p);
    ctx.session.send(NProto.R19043,{activity_id:id,start_time:term?.start??0,end_time:term?.end??0,close_time:term?.close??0,
      rank_type:10,times:term&&save.start===term.start?save.times:0,list:term?quickRows(ctx.world,p,term):[],unique_id:term?.id??0});
  }
  private claim(ctx:GameContext):void {
    const p=ctx.session.player;if(!p)return;
    const id=Number(ctx.data.activity_id),times=Number(ctx.data.times);
    const reply=(res:number,msg:string)=>ctx.session.send(NProto.R19045,{res,msg,activity_id:id,times});
    const term=quickTerm(ctx.world);
    if(id!==QUICK_ACTIVITY_ID||!Number.isSafeInteger(times)||!quickOpen(ctx.world,term))return reply(0,'速战活动未开放');
    const target=tuples(term!.rules).find(row=>row[0]===times),save=quickSave(p);
    if(!target||save.start!==term!.start||save.times<times)return reply(0,'速战次数未达成');
    if(save.claimed.includes(times))return reply(0,'该奖励已领取');
    let gained;
    try{
      quickRewards(ctx.world,target[1]);
      p.commitMutation(()=>{
        gained=grantByDesc(p,ctx.world.deps.data.record<any>('activity_data','3',target[1])!.award);
        save.claimed.push(times);p.markDirty('quickActivity');
      });
    }catch(error){ctx.world.log.error('速战奖励保存失败: '+String(error));return reply(0,'奖励保存失败，请重试');}
    reply(1,'');pushGainPopup(ctx.session,gained!);
  }
}
