import type { GameContext,GameModule,ModuleRegistrar } from '../../types.ts';
import { LIMITED_RECRUIT_LOCAL,limitedRecruitTerm,limitedRecruitOpen,limitedRecruitState,limitedRecruitTail,limitedRecruitStages,
 limitedRecruitDaily,limitedRecruitStat,limitedRecruitPool,limitedRecruitRoll } from '../../services/limitedRecruit.ts';
import { parseDescriptors,canAfford,costByDesc } from '../../services/rewards.ts';
import { resourceLabelOfItem } from '../../services/attrs.ts';
import { countItem,removeItem } from '../../services/item.ts';
import { addHero,getHeroes,HeroModule, heroCapacity} from '../hero.ts';
import { BagModule,StorageType } from '../bag.ts';
import { pushRoleData } from '../role.ts';
import { grantPairsCtx,newGrantAcc,popupPairs } from './util.ts';
import { consumeAdd } from './common.ts';
import { assertLimitedRecruitState } from '../../services/limitedRecruitStateValidation.ts';

function validState(ctx:GameContext):boolean {
 try{assertLimitedRecruitState(ctx.session.player!);return true;}
 catch(error){ctx.world.log.error('限时招募存档异常，保留原档: '+String(error));return false;}
}

export class LimitedRecruitModule implements GameModule {
 readonly name='limitedRecruit';
 register(reg:ModuleRegistrar):void {
  reg.on(19036,ctx=>this.info(ctx));reg.on(19037,ctx=>this.draw(ctx));reg.on(19039,ctx=>this.claim(ctx));
 }
 private info(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;
  const term=limitedRecruitTerm(ctx.world),requested=Number(ctx.data.activity_id);
  if(!validState(ctx)||!term||requested!==term.activityId){
   ctx.session.send(19036,{activity_id:requested,start_time:0,end_time:0,left_free_times:0,next_free_time:0,left_up_times:60,
    cur_stage:0,stage_list:[],record_id:0,status:2,unique_id:0,entrance:0,hero_ids:[]});return;
  }
  const hero_ids=limitedRecruitPool(ctx.world,term).rows.filter(r=>r.type===1).map(r=>({base_id:r.hero_id}));
  ctx.session.send(19036,{activity_id:term.activityId,start_time:term.start,end_time:term.end,...limitedRecruitTail(ctx.world,p,term),
   record_id:0,status:limitedRecruitOpen(ctx.world,p,term)?1:2,unique_id:term.id,entrance:term.entrance,hero_ids});
 }
 private draw(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;
  const term=limitedRecruitTerm(ctx.world),times=Number(ctx.data.times),valid=validState(ctx);
  const fail=(msg:string)=>ctx.session.send(19037,{res:0,msg,times:times===1||times===10?times:0,
   ...(valid&&term?limitedRecruitTail(ctx.world,p,term):{left_free_times:0,next_free_time:0,left_up_times:60,cur_stage:0,stage_list:[]}),hero_list:[]});
  if(!valid)return fail('限时招募存档异常，请联系管理员修复');
  if(!term||!limitedRecruitOpen(ctx.world,p,term))return fail('限时招募尚未开放或本期已结束');
  if(times!==1&&times!==10)return fail('招募次数必须为1或10');
  const daily=limitedRecruitDaily(ctx.world,p),preview=limitedRecruitState(p,term),heroes=getHeroes(p);
  if(preview.total+times>32767||daily.used+times>LIMITED_RECRUIT_LOCAL.dailyDrawLimit)return fail('招募次数已达上限');
  if(heroes.heroes.length+times>heroCapacity(p))return fail('武将背包剩余空间不足');
  try{p.commitMutation(()=>{
   const save=limitedRecruitState(p,term),config=term.config;
   let goldSpent=0;
   if(times===1&&ctx.world.now()>=save.freeAt)save.freeAt=ctx.world.now()+LIMITED_RECRUIT_LOCAL.freeCooldownSeconds;
   else{
    const item=parseDescriptors(times===1?config.single_item_loss:config.multi_item_loss);
    const gold=parseDescriptors(times===1?config.single_gold_loss:config.multi_gold_loss);
    if(item.length!==1||item[0].type!=='loss'||item[0].label!=='item'||item[0].base_id!==1000180||item[0].num!==times
     ||gold.length!==1||gold[0].type!=='loss'||gold[0].label!=='item'||gold[0].base_id!==2||!Number.isSafeInteger(gold[0].num)||Number(gold[0].num)<=0)
     throw Error('限时招募费用配置无效');
    if(countItem(p,1000180)>=times){if(!removeItem(p,1000180,times))throw Error('招募券不足');}
    else{if(!canAfford(p,gold).ok||!costByDesc(p,gold))throw Error('元宝不足');goldSpent=Number(gold[0].num);}
   }
   const picks:ReturnType<typeof limitedRecruitRoll>[]=[];
   for(let i=0;i<times;i++){
    const pick=limitedRecruitRoll(ctx.world,term,save,times===10&&i===9&&!picks.some(r=>r.star>=4));
    if(!addHero(p,pick.base_id,1,pick.star))throw Error('武将生成失败');picks.push(pick);
   }
   const extra=parseDescriptors(times===1?config.single_award:config.multi_award);
   if(!extra.length||extra.some(d=>d.type!=='gain'||d.label!=='item'||d.base_id!==13||!Number.isSafeInteger(d.num)||Number(d.num)<=0))
    throw Error('限时招募附赠配置无效');
   grantPairsCtx(ctx,p,extra.map(d=>({base_id:Number(d.base_id),num:Number(d.num)})),newGrantAcc());
   save.total+=times;save.dailyDay=daily.day;save.dailyUsed=daily.used+times;p.set('limitedRecruit',save);
   if(goldSpent>0){const total=consumeAdd(p,goldSpent);p.afterCommit(()=>ctx.session.send(19330,{total}));}
   p.afterCommit(()=>{
    new BagModule().pushChange(ctx,StorageType.backpack);new HeroModule().pushList(ctx.session);pushRoleData(ctx.session);
    ctx.session.send(19037,{res:1,msg:'',times,...limitedRecruitTail(ctx.world,p,term),hero_list:picks.map(r=>({base_id:r.base_id}))});
    ctx.session.send(12391,{stat_list:[limitedRecruitStat(ctx.world,p)]});
   });
  });}catch(e){ctx.world.log.error('限时招募结算失败: '+String(e));fail('招募未完成：'+(e instanceof Error?e.message:'保存失败'));}
 }
 private claim(ctx:GameContext):void {
  const p=ctx.session.player;if(!p)return;
  const term=limitedRecruitTerm(ctx.world),stage=Number(ctx.data.stage),valid=validState(ctx);
  const fail=(msg:string)=>{const s=valid&&term?limitedRecruitState(p,term):undefined;ctx.session.send(19039,{res:0,msg,cur_stage:s?.total??0,stage_list:s?limitedRecruitStages(s):[]});};
  if(!valid)return fail('限时招募存档异常，请联系管理员修复');
  if(!term||!limitedRecruitOpen(ctx.world,p,term))return fail('限时招募尚未开放或本期已结束');
  const row=limitedRecruitStages(limitedRecruitState(p,term)).find(r=>r.stage===stage);
  if(!row||row.status!==1)return fail('累计奖励未达成或已领取');
  try{p.commitMutation(()=>{
   const save=limitedRecruitState(p,term),acc=newGrantAcc();
   if(row.items.some(r=>!Number.isSafeInteger(r.base_id)||!resourceLabelOfItem(r.base_id)&&!ctx.world.deps.data.record('item_data','get_data',r.base_id)
    ||!Number.isSafeInteger(r.quantity)||r.quantity<=0))throw Error('累计奖励配置无效');
   grantPairsCtx(ctx,p,row.items.map(r=>({base_id:r.base_id,num:r.quantity})),acc);
   save.claimed.push(stage);p.set('limitedRecruit',save);
   p.afterCommit(()=>{
    new BagModule().pushChange(ctx,StorageType.backpack);pushRoleData(ctx.session);
    ctx.session.send(19039,{res:1,msg:'',cur_stage:save.total,stage_list:limitedRecruitStages(save)});
    popupPairs(ctx,row.items.map(r=>({base_id:r.base_id,num:r.quantity})));
   });
  });}catch(e){ctx.world.log.error('限时招募累计奖励保存失败: '+String(e));fail('累计奖励保存失败，请重试');}
 }
}
