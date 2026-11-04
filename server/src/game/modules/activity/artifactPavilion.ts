import type { GameContext,GameModule,ModuleRegistrar } from '../../types.ts';
import { pavilionTerm,pavilionOpen,pavilionState,pavilionTail,pavilionRoll,pavilionStages,pavilionDaily,pavilionStat,PAVILION_LOCAL } from '../../services/artifactPavilion.ts';
import { canAfford,costByDesc,parseDescriptors } from '../../services/rewards.ts';
import { countItem,removeItem } from '../../services/item.ts';
import { grantPairsCtx,newGrantAcc,popupPairs } from './util.ts';
import { consumeAdd } from './common.ts';
import { pushRoleData } from '../role.ts';
import { BagModule,StorageType } from '../bag.ts';

import { assertArtifactPavilionState } from '../../services/artifactPavilionStateValidation.ts';
function validState(ctx:GameContext):boolean {
  try{assertArtifactPavilionState(ctx.session.player!);return true;}
  catch(error){ctx.world.log.error('神器宝阁存档异常，保留原档: '+String(error));return false;}
}

export class ArtifactPavilionModule implements GameModule {
  readonly name='artifactPavilion';
  register(reg:ModuleRegistrar):void {
    reg.on(19071,ctx=>this.info(ctx));reg.on(19072,ctx=>this.draw(ctx));reg.on(19073,ctx=>this.claim(ctx));
  }
  private info(ctx:GameContext):void {
    const p=ctx.session.player;if(!p)return;
    const term=pavilionTerm(ctx.world),requested=Number(ctx.data.activity_id);
    if(!validState(ctx)||!term||term.activityId!==requested){
      ctx.session.send(19071,{unique_id:0,activity_id:requested,status:2,start_time:0,end_time:0,
        left_free_times:0,next_free_time:0,left_artifact_times:100,cur_stage:0,stage_list:[],record_id:0,entrance:0});return;
    }
    ctx.session.send(19071,{unique_id:term.id,activity_id:term.activityId,status:pavilionOpen(ctx.world,p,term)?1:2,
      start_time:term.start,end_time:term.end,...pavilionTail(ctx.world,p,term),record_id:0,entrance:term.entrance});
  }
  private draw(ctx:GameContext):void {
    const p=ctx.session.player;if(!p)return;
    const term=pavilionTerm(ctx.world),times=Number(ctx.data.times),valid=validState(ctx);
    const fail=(msg:string)=>ctx.session.send(19072,{res:0,msg,times:times===1||times===10?times:0,
      ...(valid&&term?pavilionTail(ctx.world,p,term):{left_free_times:0,next_free_time:0,left_artifact_times:100,cur_stage:0,stage_list:[]}),item_list:[]});
    if(!valid)return fail('神器宝阁存档异常，请联系管理员修复');
    if(!term||!pavilionOpen(ctx.world,p,term))return fail('神器宝阁尚未开放或本期已结束');
    if(times!==1&&times!==10)return fail('抽取次数必须为1或10');
    const preview=pavilionState(p,term);
    if(preview.total+times>32767)return fail('本期抽取次数已达上限');
    const daily=pavilionDaily(ctx.world,p);
    if(daily.used+times>PAVILION_LOCAL.dailyDrawLimit)return fail('今日宝阁抽取次数已达上限');
    let rewards:{base_id:number;num:number}[]=[],goldSpent=0;
    try{p.commitMutation(()=>{
      const save=pavilionState(p,term),config=term.config;
      const free=times===1&&ctx.world.now()>=save.freeAt;
      if(free)save.freeAt=ctx.world.now()+PAVILION_LOCAL.freeCooldownSeconds;
      else{
        const item=parseDescriptors(times===1?config.single_item_loss:config.multi_item_loss);
        const gold=parseDescriptors(times===1?config.single_gold_loss:config.multi_gold_loss);
        if(item.length!==1||item[0].type!=='loss'||item[0].label!=='item'||item[0].base_id!==1000270||item[0].num!==times
          ||gold.length!==1||gold[0].type!=='loss'||gold[0].label!=='item'||gold[0].base_id!==2
          ||!Number.isSafeInteger(gold[0].num)||Number(gold[0].num)<=0)throw Error('神器宝阁费用配置无效');
        if(countItem(p,1000270)>=times){if(!removeItem(p,1000270,times))throw Error('神器宝阁道具不足');}
        else{if(!canAfford(p,gold).ok||!costByDesc(p,gold))throw Error('元宝不足');goldSpent=Number(gold[0].num);}
      }
      for(let i=0;i<times;i++)rewards.push(pavilionRoll(ctx.world,term,save));
      const extra=parseDescriptors(times===1?config.single_award:config.multi_award);
      if(!extra.length||extra.some(d=>d.type!=='gain'||d.label!=='item'||d.base_id!==63||!Number.isSafeInteger(d.num)||Number(d.num)<=0))
        throw Error('神器宝阁额外奖励配置无效');
      const acc=newGrantAcc();
      grantPairsCtx(ctx,p,[...rewards,...extra.map(d=>({base_id:Number(d.base_id),num:Number(d.num)}))],acc);
      save.total+=times;save.dailyDay=daily.day;save.dailyUsed=daily.used+times;p.set('artifactPavilion',save);
      if(goldSpent>0){const total=consumeAdd(p,goldSpent);p.afterCommit(()=>ctx.session.send(19330,{total}));}
      p.afterCommit(()=>{
        new BagModule().pushChange(ctx,StorageType.backpack);
        new BagModule().pushChange(ctx,StorageType.godAnimal);
        pushRoleData(ctx.session);
        ctx.session.send(17021,{notice_type:11,list:[...acc.rewards].map(([base_id,num])=>({base_id,num}))});
        ctx.session.send(19072,{res:1,msg:'',times,...pavilionTail(ctx.world,p,term),item_list:rewards.map(r=>({base_id:r.base_id,quantity:r.num}))});
        ctx.session.send(12391,{stat_list:[pavilionStat(ctx.world,p)]});
      });
    });}catch(e){ctx.world.log.error('神器宝阁抽取失败: '+String(e));fail('抽取未完成：'+(e instanceof Error?e.message:'保存失败'));}
  }
  private claim(ctx:GameContext):void {
    const p=ctx.session.player;if(!p)return;
    const term=pavilionTerm(ctx.world),stage=Number(ctx.data.stage),valid=validState(ctx);
    const fail=(msg:string)=>{const s=valid&&term?pavilionState(p,term):undefined;ctx.session.send(19073,{res:0,msg,cur_stage:s?.total??0,stage_list:s?pavilionStages(s):[]});};
    if(!valid)return fail('神器宝阁存档异常，请联系管理员修复');
    if(!term||!pavilionOpen(ctx.world,p,term))return fail('神器宝阁尚未开放或本期已结束');
    const row=pavilionStages(pavilionState(p,term)).find(r=>r.stage===stage);
    if(!row||row.status!==1)return fail('累计奖励未达成或已领取');
    try{p.commitMutation(()=>{
      const save=pavilionState(p,term),acc=newGrantAcc();
      if(row.items.some(r=>!Number.isSafeInteger(r.base_id)||!ctx.world.deps.data.record('item_data','get_data',r.base_id)
        &&r.base_id!==63||!Number.isSafeInteger(r.quantity)||r.quantity<=0))throw Error('累计奖励配置无效');
      grantPairsCtx(ctx,p,row.items.map(r=>({base_id:r.base_id,num:r.quantity})),acc);
      save.claimed.push(stage);p.set('artifactPavilion',save);
      p.afterCommit(()=>{new BagModule().pushChange(ctx,StorageType.backpack);pushRoleData(ctx.session);
        ctx.session.send(19073,{res:1,msg:'',cur_stage:save.total,stage_list:pavilionStages(save)});
        popupPairs(ctx,row.items.map(r=>({base_id:r.base_id,num:r.quantity})));});
    });}catch(e){ctx.world.log.error('神器宝阁领奖保存失败: '+String(e));fail('累计奖励保存失败，请重试');}
  }
}
