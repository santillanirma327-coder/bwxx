/** Original SeTgtCtrl 309xx. One registration window; no repeated query writes or pre-commit success. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {sevenGoalCatalog,sevenGoalWindow,type GoalCatalog} from '../services/sevenGoalRules.ts';
import {sevenGoalState,saveSevenGoal,type SevenGoalSave} from '../services/sevenGoalState.ts';
import {sevenGoalProgress,goalTaskView,captureGoalProgress,bindSevenGoal} from '../services/sevenGoalProgress.ts';
import {grantSevenGoal} from '../services/sevenGoalRewards.ts';
import {pushGainPopup} from '../services/rewards.ts';
import {pushRoleData} from './role.ts';
import {BagModule,StorageType} from './bag.ts';
import {isDeepStrictEqual} from 'node:util';
import {sendBadParam} from './error.ts';
import {registerSystemPush,qctx} from '../services/systemSync.ts';

const validId=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=0x7fffffff;
const finished=(s:SevenGoalSave)=>Object.values(s.tasks).filter(t=>t.claimed).length;
function payload(ctx:GameContext,catalog:GoalCatalog,save:SevenGoalSave) {
  const progress=sevenGoalProgress(ctx,save,catalog),window=sevenGoalWindow(save.created,save.observed);
  return {day:window.day,finish_num:finished(save),treasure_list:save.chests.map(treasure_id=>({treasure_id})),
    // A closed observation stays closed even if the world clock is later rolled back.
    end_time:window.active?save.end:0,
    day_list:catalog.days.map(day=>({day:day.day,
      task_list:day.tasks.map(id=>goalTaskView(catalog.tasks.find(t=>t.id===id)!,save,progress)),
      gift_list:day.gifts.map(id=>({gift_id:id,remain_num:Math.max(0,catalog.gifts.find(g=>g.id===id)!.limit-(save.gifts[id]??0))}))})),deprecate_task_list:[]};
}
function sendPanel(ctx:GameContext,catalog:GoalCatalog,save:SevenGoalSave,panel:ReturnType<typeof payload>):void {
  ctx.session.send(30901,panel);
  if(!sevenGoalWindow(save.created,save.observed).active)return;
  // 30901 replaces the controller model but does not repaint its current task renderers.
  // 30903 blindly resets status from progress: never send claimed, future or chain-locked tasks.
  for(const day of panel.day_list)if(day.day<=panel.day)for(const view of day.task_list) {
    const task=catalog.tasks.find(t=>t.id===view.task_id)!;
    if(view.status!==2&&view.progress>0&&(task.previous===undefined||save.tasks[task.previous]?.claimed))
      ctx.session.send(30903,{task_id:view.task_id,progress:view.progress});
  }
}
export class SevenGoalModule implements GameModule {
  readonly name='sevenGoal';
  register(reg:ModuleRegistrar):void {
    registerSystemPush('sevenGoal',session=>this.query(qctx(session)));
    reg.on(30901,ctx=>this.query(ctx));
    for(const cmd of [30904,30905,30906])reg.on(cmd,ctx=>this.claim(ctx));
  }
  onEnter(ctx:GameContext):void {
    const p=ctx.session.player;if(!p)return;
    try {
      bindSevenGoal(ctx);
      const catalog=sevenGoalCatalog(ctx.world.deps.data),save=sevenGoalState(ctx,catalog),before=structuredClone(save);
      const window=sevenGoalWindow(save.created,save.observed),actualDay=Math.floor((ctx.world.now()-save.start)/86400)+1,
        observedDay=Math.floor((save.observed-save.start)/86400)+1;
      // A replayed earlier day cannot create a missed login; day eight has no new login task.
      if(window.active&&actualDay===observedDay&&actualDay<=7&&!save.logins.includes(actualDay))save.logins.push(actualDay);
      save.logins.sort((a,b)=>a-b);captureGoalProgress(save,sevenGoalProgress(ctx,save,catalog));
      const previous=p.read<SevenGoalSave>('sevenGoal');
      if(!isDeepStrictEqual(before,save)||!previous||previous.observed!==save.observed||previous.version!==1)p.commitMutation(()=>saveSevenGoal(ctx,save,catalog));
      sendPanel(ctx,catalog,save,payload(ctx,catalog,save));
    }catch(error){ctx.world.log.error('七日目标登录校验失败 rid='+p.rid+': '+String(error));}
  }
  private query(ctx:GameContext):void {
    if(!ctx.session.player)return;
    try{const catalog=sevenGoalCatalog(ctx.world.deps.data),save=sevenGoalState(ctx,catalog);sendPanel(ctx,catalog,save,payload(ctx,catalog,save));}
    catch(error){ctx.world.log.error('七日目标查询拒绝 rid='+ctx.session.player.rid+': '+String(error));sendBadParam(ctx);}
  }
  private claim(ctx:GameContext):void {
    const p=ctx.session.player;if(!p)return;
    const key=ctx.cmd===30904?'task_id':ctx.cmd===30905?'treasure_id':'gift_id',id=ctx.data[key],wire=validId(id)?id:0;
    const reject=(message:string)=>ctx.session.send(ctx.cmd,{res:0,msg:message,[key]:wire,...(ctx.cmd===30906?{remain_num:0}:{})});
    try {
      if(!validId(id))throw Error('七日目标参数无效');
      const catalog=sevenGoalCatalog(ctx.world.deps.data),save=sevenGoalState(ctx,catalog),window=sevenGoalWindow(save.created,save.observed);
      if(!window.active)throw Error('七日目标活动已结束');
      const progress=sevenGoalProgress(ctx,save,catalog);let rewards,price=0,remaining=0;
      if(ctx.cmd===30904) {
        const task=catalog.tasks.find(t=>t.id===id);if(!task)throw Error('任务不存在');
        if(save.tasks[id]?.claimed)throw Error('任务奖励已领取');
        if(goalTaskView(task,save,progress).status!==1)throw Error('任务尚未开放、前置奖励未领或条件未达成');
        rewards=task.rewards;captureGoalProgress(save,progress);save.tasks[id]={progress:task.value,claimed:true};
      }else if(ctx.cmd===30905) {
        const chest=catalog.chests.find(t=>t.id===id);if(!chest)throw Error('宝箱不存在');
        if(id!==save.chests.length+1)throw Error('请按顺序领取宝箱');
        if(finished(save)<chest.required)throw Error('已领取任务数量不足');
        rewards=chest.rewards;save.chests.push(id);
      }else {
        const gift=catalog.gifts.find(t=>t.id===id);if(!gift||gift.day>window.day)throw Error('礼包尚未开放或不存在');
        const bought=save.gifts[id]??0;if(bought>=gift.limit)throw Error('礼包购买次数已用完');
        rewards=gift.rewards;price=gift.price;save.gifts[id]=bought+1;remaining=gift.limit-bought-1;
      }
      p.commitMutation(()=>{
        const got=grantSevenGoal(ctx,rewards,price);saveSevenGoal(ctx,save,catalog);
        const panel=payload(ctx,catalog,save);
        const outbox:{cmd:number;data:Record<string,unknown>}[]=[],session=Object.create(ctx.session);
        session.send=(cmd:number,data:Record<string,unknown>)=>outbox.push({cmd,data:structuredClone(data)});
        pushRoleData(session);const bag=new BagModule().payload(p,StorageType.backpack);
        p.afterCommit(()=>{
          for(const packet of outbox)ctx.session.send(packet.cmd,packet.data);ctx.session.send(17000,bag);
          ctx.session.send(ctx.cmd,{res:1,msg:'',[key]:id,...(ctx.cmd===30906?{remain_num:remaining}:{})});
          if(ctx.cmd===30904)ctx.session.send(30902,{finish_num:finished(save)});
          pushGainPopup(ctx.session,got);sendPanel(ctx,catalog,save,panel);
        });
      });
    }catch(error){ctx.world.log.warn('七日目标结算拒绝 rid='+p.rid+': '+String(error));
      reject(error instanceof Error&&!/SQL|sqlite|database|write|commit/i.test(error.message)?error.message:'七日目标保存失败，请重试');}
  }
}
