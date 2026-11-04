import type { GameContext,GameModule,ModuleRegistrar } from '../../types.ts';
import { NEW_HERO_LOCAL,newHeroRecruitTerm,newHeroRecruitOpen,newHeroRecruitState,newHeroRecruitTail,newHeroRecruitStages,
 newHeroRecruitDaily,newHeroRecruitGold,newHeroRecruitStat,newHeroRecruitRoll } from '../../services/newHeroRecruit.ts';
import { canAfford,costByDesc,parseDescriptors } from '../../services/rewards.ts';
import { countItem,removeItem } from '../../services/item.ts';
import { grantPairsCtx,newGrantAcc,popupPairs } from './util.ts';
import { consumeAdd } from './common.ts';
import { BagModule,StorageType } from '../bag.ts';
import { pushRoleData } from '../role.ts';
import { assertNewHeroRecruitState } from '../../services/newHeroRecruitStateValidation.ts';

function validState(ctx:GameContext):boolean {
 try{assertNewHeroRecruitState(ctx.session.player!);return true;}
 catch(error){ctx.world.log.error('新将招募存档异常，保留原档: '+String(error));return false;}
}

export class NewHeroRecruitModule implements GameModule {
 readonly name='newHeroRecruit';
 register(reg:ModuleRegistrar):void {
  reg.on(19078,ctx=>this.info(ctx));reg.on(19079,ctx=>this.draw(ctx));reg.on(19080,ctx=>this.claim(ctx));
 }
 private info(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;
  if(!validState(ctx)){ctx.session.send(19078,{activity_id:2801,start_time:0,end_time:0,left_free_times:0,next_free_time:0,left_up_times:100,
   cur_stage:0,stage_list:[],record_id:0,status:2,unique_id:0,gold_times:0,max_gold_times:0,score:0});return;}
  const t=newHeroRecruitTerm(ctx.world);
  const tail=t?newHeroRecruitTail(ctx.world,p,t):{left_free_times:0,next_free_time:0,left_up_times:100,cur_stage:0,stage_list:[]};
  ctx.session.send(19078,{activity_id:t?.activityId??2801,start_time:t?.start??0,end_time:t?.end??0,...tail,
   record_id:0,status:newHeroRecruitOpen(ctx.world,p,t)?1:2,unique_id:t?.id??0,gold_times:newHeroRecruitGold(ctx.world,p).used,
   max_gold_times:NEW_HERO_LOCAL.dailyGoldDrawLimit,score:0});
 }
 private draw(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;const t=newHeroRecruitTerm(ctx.world),times=Number(ctx.data.times),valid=validState(ctx);
  const fail=(msg:string)=>ctx.session.send(19079,{res:0,msg,times:times===1||times===10?times:0,hero_list:[],gold_times:valid?newHeroRecruitGold(ctx.world,p).used:0,
   ...(valid&&t?newHeroRecruitTail(ctx.world,p,t):{left_free_times:0,next_free_time:0,left_up_times:100,cur_stage:0,stage_list:[]})});
  if(!valid)return fail('新将招募存档异常，请联系管理员修复');
  if(!t||!newHeroRecruitOpen(ctx.world,p,t))return fail('新将招募尚未开放或本期已结束');
  if(times!==1&&times!==10)return fail('招募次数必须为1或10');
  const daily=newHeroRecruitDaily(ctx.world,p),goldDaily=newHeroRecruitGold(ctx.world,p);
  if(newHeroRecruitState(p,t).total+times>32767||daily.used+times>NEW_HERO_LOCAL.dailyDrawLimit)return fail('招募次数已达上限');
  try{p.commitMutation(()=>{
   const s=newHeroRecruitState(p,t),config=t.config;let goldSpent=0;
   if(times===1&&ctx.world.now()>=s.freeAt)s.freeAt=ctx.world.now()+NEW_HERO_LOCAL.freeCooldownSeconds;
   else{
    const item=parseDescriptors(times===1?config.single_item_loss:config.multi_item_loss),gold=parseDescriptors(times===1?config.single_gold_loss:config.multi_gold_loss);
    if(item.length!==1||item[0].type!=='loss'||item[0].label!=='item'||item[0].base_id!==1000290||item[0].num!==times
     ||gold.length!==1||gold[0].type!=='loss'||gold[0].label!=='item'||gold[0].base_id!==2||!Number.isSafeInteger(gold[0].num)||Number(gold[0].num)<=0)
     throw Error('新将招募费用配置无效');
    if(countItem(p,1000290)>=times){if(!removeItem(p,1000290,times))throw Error('招募令不足');}
    else{
     if(goldDaily.used+times>NEW_HERO_LOCAL.dailyGoldDrawLimit)throw Error('今日元宝招募次数已用尽');
     if(!canAfford(p,gold).ok||!costByDesc(p,gold))throw Error('元宝不足');goldSpent=Number(gold[0].num);
    }
   }
   const picks:ReturnType<typeof newHeroRecruitRoll>[]=[];for(let i=0;i<times;i++)picks.push(newHeroRecruitRoll(ctx.world,t,s));
   const extra=parseDescriptors(times===1?config.single_award:config.multi_award);
   if(!extra.length||extra.some(d=>d.type!=='gain'||d.label!=='item'||d.base_id!==13||!Number.isSafeInteger(d.num)||Number(d.num)<=0))throw Error('新将招募附赠配置无效');
   const acc=newGrantAcc();grantPairsCtx(ctx,p,[...picks,...extra.map(d=>({base_id:Number(d.base_id),num:Number(d.num)}))],acc);
   s.total+=times;s.dailyDay=daily.day;s.dailyUsed=daily.used+times;
   s.goldDay=goldDaily.day;s.goldUsed=goldDaily.used+(goldSpent>0?times:0);p.set('newHeroRecruit',s);
   if(goldSpent>0){const total=consumeAdd(p,goldSpent);p.afterCommit(()=>ctx.session.send(19330,{total}));}
   p.afterCommit(()=>{
    new BagModule().pushChange(ctx,StorageType.backpack);pushRoleData(ctx.session);
    ctx.session.send(17021,{notice_type:11,list:[...acc.rewards].map(([base_id,num])=>({base_id,num}))});
    ctx.session.send(19079,{res:1,msg:'',times,...newHeroRecruitTail(ctx.world,p,t),hero_list:[],gold_times:s.goldUsed});
    ctx.session.send(12391,{stat_list:[newHeroRecruitStat(ctx.world,p)]});
   });
  });}catch(e){ctx.world.log.error('新将招募结算失败: '+String(e));fail('招募未完成：'+(e instanceof Error?e.message:'保存失败'));}
 }
 private claim(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;const t=newHeroRecruitTerm(ctx.world),stage=Number(ctx.data.stage),valid=validState(ctx);
  const fail=(msg:string)=>ctx.session.send(19080,{res:0,msg,cur_stage:valid&&t?newHeroRecruitState(p,t).total:0,stage_list:valid&&t?newHeroRecruitStages(newHeroRecruitState(p,t)):[]});
  if(!valid)return fail('新将招募存档异常，请联系管理员修复');
  if(!t||!newHeroRecruitOpen(ctx.world,p,t))return fail('新将招募尚未开放或本期已结束');
  const row=newHeroRecruitStages(newHeroRecruitState(p,t)).find(r=>r.stage===stage);if(!row||row.status!==1)return fail('累计奖励未达成或已领取');
  try{p.commitMutation(()=>{
   const s=newHeroRecruitState(p,t);
   if(row.items.some(r=>!Number.isSafeInteger(r.base_id)||!ctx.world.deps.data.record('item_data','get_data',r.base_id)||!Number.isSafeInteger(r.quantity)||r.quantity<=0))
    throw Error('新将招募累计奖励配置无效');
   grantPairsCtx(ctx,p,row.items.map(r=>({base_id:r.base_id,num:r.quantity})),newGrantAcc());s.claimed.push(stage);p.set('newHeroRecruit',s);
   p.afterCommit(()=>{new BagModule().pushChange(ctx,StorageType.backpack);pushRoleData(ctx.session);
    ctx.session.send(19080,{res:1,msg:'',cur_stage:s.total,stage_list:newHeroRecruitStages(s)});popupPairs(ctx,row.items.map(r=>({base_id:r.base_id,num:r.quantity})));});
  });}catch(e){ctx.world.log.error('新将招募累计奖励失败: '+String(e));fail('累计奖励保存失败，请重试');}
 }
}
