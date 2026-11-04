import type {GameContext,GameModule,ModuleRegistrar} from '../../types.ts';
import {HERO_CHOOSE_LOCAL,heroChooseTerm,heroChooseOpen,heroChooseChoices,heroChooseState,heroChooseTail,heroChooseStages,heroChooseRoll,heroChooseDaily,heroChooseStat} from '../../services/heroChooseRecruit.ts';
import {parseDescriptors,canAfford,costByDesc} from '../../services/rewards.ts';
import {countItem,removeItem} from '../../services/item.ts';
import {addHero,getHeroes,HeroModule,heroCapacity} from '../hero.ts';
import {BagModule,StorageType} from '../bag.ts';
import {pushRoleData} from '../role.ts';
import {grantPairsCtx,newGrantAcc,popupPairs} from './util.ts';
import {consumeAdd} from './common.ts';
import {assertHeroChooseState} from '../../services/heroChooseStateValidation.ts';
function validState(ctx:GameContext):boolean {
 try{assertHeroChooseState(ctx.session.player!,ctx.world.deps.data);return true;}
 catch(error){ctx.world.log.error('自选新将存档异常，保留原档: '+String(error));return false;}
}
export class HeroChooseRecruitModule implements GameModule{
 readonly name='heroChooseRecruit';
 register(reg:ModuleRegistrar){reg.on(19340,c=>this.info(c));reg.on(19341,c=>this.draw(c));reg.on(19342,c=>this.select(c));reg.on(19343,c=>this.claim(c));}
 private info(ctx:GameContext){const p=ctx.session.player;if(!p)return;
  if(!validState(ctx)){ctx.session.send(19340,{activity_id:4401,start_time:0,end_time:0,entrance:0,left_free_times:0,next_free_time:0,left_up_times:100,cur_stage:0,stage_list:[],status:2,unique_id:0,up_list:[]});return;}
  const t=heroChooseTerm(ctx.world),s=t?heroChooseState(ctx.world,p,t):undefined;
  ctx.session.send(19340,{activity_id:4401,start_time:t?.start??0,end_time:t?.end??0,entrance:t?.entrance??0,
   ...(t?heroChooseTail(ctx.world,p,t):{left_free_times:0,next_free_time:0,left_up_times:100}),cur_stage:s?.total??0,stage_list:s?heroChooseStages(s):[],
   status:heroChooseOpen(ctx.world,p,t)?1:2,unique_id:t?.id??0,up_list:t?heroChooseChoices(ctx.world,t).map(r=>({base_id:r.uphero_id,status:s!.selected===r.uphero_id?1:0,record_id:0})):[]});
 }
 private stagePush(ctx:GameContext,t:NonNullable<ReturnType<typeof heroChooseTerm>>){const s=heroChooseState(ctx.world,ctx.session.player!,t);ctx.session.send(19344,{cur_stage:s.total,stage_list:heroChooseStages(s)});}
 private select(ctx:GameContext){const p=ctx.session.player;if(!p)return;const t=heroChooseTerm(ctx.world),base_id=Number(ctx.data.base_id);
  const fail=(msg:string)=>ctx.session.send(19342,{res:0,msg,base_id:Number.isSafeInteger(base_id)?base_id:0});
  if(!validState(ctx))return fail('自选新将存档异常，请联系管理员修复');
  if(!t||!heroChooseOpen(ctx.world,p,t))return fail('本期自选新将未开放');
  if(!heroChooseChoices(ctx.world,t).some(r=>r.uphero_id===base_id))return fail('本期不可选择此武将');
  try{p.commitMutation(()=>{const s=heroChooseState(ctx.world,p,t);s.selected=base_id;p.set('heroChooseRecruit',s);
   p.afterCommit(()=>{ctx.session.send(19342,{res:1,msg:'',base_id});this.stagePush(ctx,t);});
  });}catch(e){ctx.world.log.error('自选新将选择失败: '+String(e));fail('选择保存失败，请重试');}
 }
 private draw(ctx:GameContext){const p=ctx.session.player;if(!p)return;const t=heroChooseTerm(ctx.world),times=Number(ctx.data.times),valid=validState(ctx);
  const fail=(msg:string)=>ctx.session.send(19341,{res:0,msg,times:times===1||times===10?times:0,
   ...(valid&&t?heroChooseTail(ctx.world,p,t):{left_free_times:0,next_free_time:0,left_up_times:100}),hero_list:[]});
  if(!valid)return fail('自选新将存档异常，请联系管理员修复');
  if(!t||!heroChooseOpen(ctx.world,p,t))return fail('本期自选新将未开放');if(times!==1&&times!==10)return fail('招募次数必须为1或10');
  const s0=heroChooseState(ctx.world,p,t),daily=heroChooseDaily(ctx.world,p),heroes=getHeroes(p);
  if(s0.total+times>32767||daily.used+times>HERO_CHOOSE_LOCAL.dailyDrawLimit)return fail('招募次数已达上限');
  if(heroes.heroes.length+times>heroCapacity(p))return fail('武将背包剩余空间不足');
  try{p.commitMutation(()=>{
   const s=heroChooseState(ctx.world,p,t);let spent=0;
   if(times===1&&ctx.world.now()>=s.freeAt)s.freeAt=ctx.world.now()+HERO_CHOOSE_LOCAL.freeCooldownSeconds;
   else{const item=parseDescriptors(times===1?t.config.single_item_loss:t.config.multi_item_loss),gold=parseDescriptors(times===1?t.config.single_gold_loss:t.config.multi_gold_loss);
    if(item.length!==1||item[0].type!=='loss'||item[0].label!=='item'||item[0].base_id!==1000290||item[0].num!==times||gold.length!==1||gold[0].type!=='loss'||gold[0].label!=='item'||gold[0].base_id!==2||!Number.isSafeInteger(gold[0].num)||Number(gold[0].num)<=0)throw Error('自选新将费用配置无效');
    if(countItem(p,1000290)>=times){if(!removeItem(p,1000290,times))throw Error('招募令不足');}
    else{if(!canAfford(p,gold).ok||!costByDesc(p,gold))throw Error('元宝不足');spent=Number(gold[0].num);}
   }
   const picks:ReturnType<typeof heroChooseRoll>[]=[];
   for(let n=0;n<times;n++){const r=heroChooseRoll(ctx.world,t,s,times===10&&n===9&&!picks.some(r=>r.star>=4));if(!addHero(p,r.base_id,1,r.star))throw Error('武将生成失败');picks.push(r);}
   if(!Number.isSafeInteger(HERO_CHOOSE_LOCAL.experiencePerDraw)||HERO_CHOOSE_LOCAL.experiencePerDraw<=0)throw Error('经验附赠配置无效');
   grantPairsCtx(ctx,p,[{base_id:13,num:HERO_CHOOSE_LOCAL.experiencePerDraw*times}],newGrantAcc());
   s.total+=times;s.dailyDay=daily.day;s.dailyUsed=daily.used+times;p.set('heroChooseRecruit',s);
   if(spent){const total=consumeAdd(p,spent);p.afterCommit(()=>ctx.session.send(19330,{total}));}
   p.afterCommit(()=>{new BagModule().pushChange(ctx,StorageType.backpack);new HeroModule().pushList(ctx.session);pushRoleData(ctx.session);
    ctx.session.send(19341,{res:1,msg:'',times,...heroChooseTail(ctx.world,p,t),hero_list:picks.map(r=>({base_id:r.base_id}))});this.stagePush(ctx,t);ctx.session.send(12391,{stat_list:[heroChooseStat(ctx.world,p)]});});
  });}catch(e){ctx.world.log.error('自选新将招募失败: '+String(e));fail(e instanceof Error?e.message:'保存失败');}
 }
 private claim(ctx:GameContext){const p=ctx.session.player;if(!p)return;const t=heroChooseTerm(ctx.world),stage=Number(ctx.data.stage),fail=(msg:string)=>ctx.session.send(19343,{res:0,msg});
  if(!validState(ctx))return fail('自选新将存档异常，请联系管理员修复');
  if(!t||!heroChooseOpen(ctx.world,p,t))return fail('本期自选新将未开放');const row=heroChooseStages(heroChooseState(ctx.world,p,t)).find(r=>r.stage===stage);
  if(!row||row.status!==1)return fail('累计奖励未达成或已领取');
  try{p.commitMutation(()=>{const s=heroChooseState(ctx.world,p,t);if(row.items.some(r=>!ctx.world.deps.data.record('item_data','get_data',r.base_id)||!Number.isSafeInteger(r.quantity)||r.quantity<=0))throw Error('累计奖励配置无效');
   grantPairsCtx(ctx,p,row.items.map(r=>({base_id:r.base_id,num:r.quantity})),newGrantAcc());s.claimed.push(stage);p.set('heroChooseRecruit',s);
   p.afterCommit(()=>{new BagModule().pushChange(ctx,StorageType.backpack);pushRoleData(ctx.session);ctx.session.send(19343,{res:1,msg:''});this.stagePush(ctx,t);popupPairs(ctx,row.items.map(r=>({base_id:r.base_id,num:r.quantity})));});
  });}catch(e){ctx.world.log.error('自选新将累计失败: '+String(e));fail('累计奖励保存失败，请重试');}
 }
}
