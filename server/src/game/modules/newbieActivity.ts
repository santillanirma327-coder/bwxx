import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {Player} from '../player.ts';
import {introCatalog,introDay,introInt} from '../services/newbieActivityRules.ts';
import {assertIntroSave,introActive,introChanged,introFinished,introState,type IntroSave} from '../services/newbieActivityState.ts';
import {introProgress} from '../services/newbieActivityProgress.ts';
import {previewPlayer} from '../services/previewPlayer.ts';
import {grantByDesc} from '../services/rewards.ts';
import {assertEconomicState,assertEconomicRewardState} from '../services/welfareValidation.ts';
import {pushGainPopup} from '../services/rewards.ts';
import {sendBadParam} from './error.ts';
import {BagModule,StorageType} from './bag.ts';
import {pushRoleData} from './role.ts';
import {qctx,registerSystemPush} from '../services/systemSync.ts';
function panel(ctx:GameContext,save:IntroSave){
  const catalog=introCatalog(ctx.world.deps.data);
  return {task_list:catalog.tasks.map(t=>({id:t.id,progress:save.tasks[t.id].progress,status:save.tasks[t.id].claimed?3:save.tasks[t.id].progress>=t.value?1:0})),
    finish_num:introFinished(save),reward_extra:save.extra?1:0,end_time:introActive(save)?save.end:0};
}
function sendPanel(ctx:GameContext,save:IntroSave):void{
  const view=panel(ctx,save);ctx.session.send(31101,view);
  // The original model replaces 31101, while open renderers listen to 31102/03.
  for(const task of view.task_list)ctx.session.send(31102,task);
  ctx.session.send(31103,{finish_num:view.finish_num});
}
export class NewbieActivityModule implements GameModule{
  readonly name='newbieActivity';
  register(reg:ModuleRegistrar):void{
    reg.on(31101,ctx=>this.query(ctx));reg.on(31104,ctx=>this.claim(ctx));reg.on(31105,ctx=>this.claim(ctx));
    registerSystemPush(this.name,session=>this.query(qctx(session)));
  }
  onEnter(ctx:GameContext):void{
    if(!ctx.session.player)return;
    try{
      introCatalog(ctx.world.deps.data);const p=ctx.session.player,save=introState(ctx),actual=ctx.world.now();
      if(introActive(save)&&introDay(actual)===introDay(save.observed)&&actual>=save.observed&&!save.logins.includes(introDay(actual)))save.logins.push(introDay(actual));
      introProgress(ctx,save);assertIntroSave(save,p.read('newbieActivity'));
      if(introChanged(p,save))Player.commitModuleBatch(ctx.world.deps.repo,[{player:p,modules:{newbieActivity:save}}]);
      sendPanel(ctx,save);
    }catch(error){ctx.world.log.error('新人活动登录校验失败: '+String(error));}
  }
  private query(ctx:GameContext):void{
    if(!ctx.session.player)return;
    try{introCatalog(ctx.world.deps.data);const save=introState(ctx);introProgress(ctx,save);sendPanel(ctx,save);}
    catch(error){ctx.world.log.warn('新人活动查询拒绝: '+String(error));sendBadParam(ctx);}
  }
  private claim(ctx:GameContext):void{
    const p=ctx.session.player;if(!p)return;
    const id=ctx.data.id,wire=introInt(id,1)?id:0;
    const reject=(msg:string)=>ctx.session.send(ctx.cmd,{res:0,msg,...(ctx.cmd===31104?{id:wire}:{})});
    let committed=false;
    try{
      const catalog=introCatalog(ctx.world.deps.data),save=introState(ctx);
      if(!introActive(save))throw Error('新人活动已结束');
      introProgress(ctx,save);let rewards;
      if(ctx.cmd===31104){
        const task=catalog.tasks.find(t=>t.id===id);if(!task)throw Error('任务不存在');
        if(save.tasks[task.id].claimed)throw Error('任务奖励已领取');
        if(save.tasks[task.id].progress<task.value)throw Error('任务尚未完成');
        save.tasks[task.id].claimed=true;rewards=task.rewards;
      }else{
        if(save.extra)throw Error('额外奖励已领取');if(introFinished(save)<catalog.required)throw Error('请先领取全部任务奖励');
        save.extra=true;rewards=catalog.extra;
      }
      assertIntroSave(save,p.read('newbieActivity'));
      assertEconomicState(ctx,['wallet','bag']);p.assertModuleSource('wallet');p.assertModuleSource('bag');
      const before={...p.read<{res:Record<string,number>}>('wallet')?.res},quantities=new Map((p.read<{items:{id:number;num:number}[]}>('bag')?.items??[]).map(i=>[i.id,i.num]));
      const view=previewPlayer(p),got=grantByDesc(view,rewards),session=Object.create(ctx.session);Object.defineProperty(session,'player',{value:view});
      if(got.items.length+got.assets.length!==rewards.length)throw Error('新人活动奖励不完整');
      assertEconomicRewardState({...ctx,session},before);
      for(const item of view.read<{items:{id:number;num:number}[]}>('bag')?.items??[])if(item.num!==quantities.get(item.id)&&(!introInt(item.id,1)||!introInt(item.num,1)))throw Error('新人活动奖励超出背包上限');
      // Only these owned receipts and changed economic modules are saved; unrelated pending stays pending.
      const modules:Record<string,unknown>={newbieActivity:save};
      if(got.items.length)modules.bag=view.read('bag');if(got.assets.length)modules.wallet=view.read('wallet');
      Player.commitModuleBatch(ctx.world.deps.repo,[{player:p,modules}]);
      committed=true;
      if(got.items.length)ctx.session.send(17000,new BagModule().payload(p,StorageType.backpack));
      if(got.assets.length)pushRoleData(ctx.session);
      ctx.session.send(ctx.cmd,{res:1,msg:'',...(ctx.cmd===31104?{id:wire}:{})});pushGainPopup(ctx.session,got);sendPanel(ctx,save);
    }catch(error){
      if(committed){ctx.world.log.error('新人活动奖励已保存，通知失败: '+String(error));return;}
      ctx.world.log.warn('新人活动领取拒绝: '+String(error));reject(error instanceof Error&&!/SQL|sqlite|database|write|commit/i.test(error.message)?error.message:'新人活动保存失败，请重试');
    }
  }
}
