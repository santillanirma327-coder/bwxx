import type {GameContext,GameModule,ModuleRegistrar} from '../../types.ts';
import {ARTIFACT_CHOOSE_LOCAL,artifactChooseTerm,artifactChooseOpen,artifactChooseChoices,artifactChooseState,artifactChooseTail,artifactChooseStages,artifactChooseRoll,artifactChooseDaily,artifactChooseStat} from '../../services/artifactChoose.ts';
import {parseDescriptors,canAfford,costByDesc} from '../../services/rewards.ts';
import {countItem,removeItem} from '../../services/item.ts';
import {BagModule,StorageType} from '../bag.ts';
import {pushRoleData} from '../role.ts';
import {grantPairsCtx,newGrantAcc,popupPairs} from './util.ts';
import {consumeAdd} from './common.ts';
import {assertArtifactChooseState} from '../../services/artifactChooseStateValidation.ts';
function validState(ctx:GameContext):boolean {
 try{assertArtifactChooseState(ctx.session.player!,ctx.world.deps.data);return true;}
 catch(error){ctx.world.log.error('自选神器存档异常，保留原档: '+String(error));return false;}
}
export class ArtifactChooseModule implements GameModule{
 readonly name='artifactChoose';
 register(reg:ModuleRegistrar){reg.on(19380,c=>this.info(c));reg.on(19381,c=>this.select(c));reg.on(19382,c=>this.draw(c));reg.on(19383,c=>this.claim(c));reg.on(19385,c=>this.viewed(c));}
 private info(ctx:GameContext){const p=ctx.session.player;if(!p)return;const t=artifactChooseTerm(ctx.world),requested=Number(ctx.data.activity_id);
  if(!validState(ctx)||!t||t.activityId!==requested){ctx.session.send(19380,{unique_id:0,activity_id:requested,status:2,start_time:0,end_time:0,left_free_times:0,next_free_time:0,left_artifact_times:100,cur_stage:0,stage_list:[],entrance:0,artifact_list:[],red_point:1});return;}
  const s=artifactChooseState(ctx.world,p,t);ctx.session.send(19380,{activity_id:t.activityId,start_time:t.start,end_time:t.end,entrance:t.entrance,
   ...artifactChooseTail(ctx.world,p,t),cur_stage:s.total,stage_list:artifactChooseStages(s),status:artifactChooseOpen(ctx.world,p,t)?1:2,unique_id:t.id,
   artifact_list:artifactChooseChoices(ctx.world,t,p.lev).map(r=>({base_id:r.artifact_id,status:s.selected===r.artifact_id?1:0,record_id:0})),red_point:s.viewed?1:0});
 }
 private stagePush(ctx:GameContext,t:NonNullable<ReturnType<typeof artifactChooseTerm>>){const s=artifactChooseState(ctx.world,ctx.session.player!,t);ctx.session.send(19384,{cur_stage:s.total,stage_list:artifactChooseStages(s)});}
 private select(ctx:GameContext){const p=ctx.session.player;if(!p)return;const t=artifactChooseTerm(ctx.world),base_id=Number(ctx.data.base_id);
  const fail=(msg:string)=>ctx.session.send(19381,{res:0,msg,base_id:Number.isSafeInteger(base_id)?base_id:0});
  if(!validState(ctx))return fail('自选神器存档异常，请联系管理员修复');
  if(!t||!artifactChooseOpen(ctx.world,p,t))return fail('本期自选神器未开放');
  if(!artifactChooseChoices(ctx.world,t,p.lev).some(r=>r.artifact_id===base_id))return fail('本期不可选择此神器或等级不足');
  try{p.commitMutation(()=>{const s=artifactChooseState(ctx.world,p,t);s.selected=base_id;p.set('artifactChoose',s);
   p.afterCommit(()=>{ctx.session.send(19381,{res:1,msg:'',base_id});this.stagePush(ctx,t);});
  });}catch(e){ctx.world.log.error('自选神器选择失败: '+String(e));fail('选择保存失败，请重试');}
 }
 private viewed(ctx:GameContext){const p=ctx.session.player;if(!p)return;const t=artifactChooseTerm(ctx.world);
  if(!validState(ctx)){ctx.session.send(19385,{res:0,msg:'自选神器存档异常，请联系管理员修复'});return;}
  if(!t||!artifactChooseOpen(ctx.world,p,t)){ctx.session.send(19385,{res:0,msg:'本期自选神器未开放'});return;}
  try{p.commitMutation(()=>{const s=artifactChooseState(ctx.world,p,t);s.viewed=true;p.set('artifactChoose',s);p.afterCommit(()=>ctx.session.send(19385,{res:1,msg:''}));});}
  catch(e){ctx.world.log.error('自选神器标记失败: '+String(e));ctx.session.send(19385,{res:0,msg:'标记保存失败，请重试'});}
 }
 private draw(ctx:GameContext){const p=ctx.session.player;if(!p)return;const t=artifactChooseTerm(ctx.world),times=Number(ctx.data.times),valid=validState(ctx);
  const fail=(msg:string)=>ctx.session.send(19382,{res:0,msg,times:times===1||times===10?times:0,
   ...(valid&&t?artifactChooseTail(ctx.world,p,t):{left_free_times:0,next_free_time:0,left_artifact_times:100}),item_list:[]});
  if(!valid)return fail('自选神器存档异常，请联系管理员修复');
  if(!t||!artifactChooseOpen(ctx.world,p,t))return fail('本期自选神器未开放');if(times!==1&&times!==10)return fail('抽取次数必须为1或10');
  const s0=artifactChooseState(ctx.world,p,t),daily=artifactChooseDaily(ctx.world,p);
  if(s0.total+times>32767||daily.used+times>ARTIFACT_CHOOSE_LOCAL.dailyDrawLimit)return fail('抽取次数已达上限');
  if(!artifactChooseChoices(ctx.world,t,p.lev).some(r=>r.artifact_id===s0.selected))return fail('选定神器等级不足，请重新选择');
  try{p.commitMutation(()=>{
   const s=artifactChooseState(ctx.world,p,t);let spent=0;
   if(times===1&&ctx.world.now()>=s.freeAt)s.freeAt=ctx.world.now()+ARTIFACT_CHOOSE_LOCAL.freeCooldownSeconds;
   else{const item=parseDescriptors(times===1?t.config.single_item_loss:t.config.multi_item_loss),gold=parseDescriptors(times===1?t.config.single_gold_loss:t.config.multi_gold_loss);
    if(item.length!==1||item[0].type!=='loss'||item[0].label!=='item'||item[0].base_id!==1000270||item[0].num!==times||gold.length!==1||gold[0].type!=='loss'||gold[0].label!=='item'||gold[0].base_id!==2||!Number.isSafeInteger(gold[0].num)||Number(gold[0].num)<=0)throw Error('自选神器费用配置无效');
    if(countItem(p,1000270)>=times){if(!removeItem(p,1000270,times))throw Error('寻宝符不足');}
    else{if(!canAfford(p,gold).ok||!costByDesc(p,gold))throw Error('元宝不足');spent=Number(gold[0].num);}
   }
   const rewards:ReturnType<typeof artifactChooseRoll>[]=[];for(let n=0;n<times;n++)rewards.push(artifactChooseRoll(ctx.world,t,s));
   const acc=newGrantAcc();grantPairsCtx(ctx,p,rewards,acc);
   if(spent){const bonus=ARTIFACT_CHOOSE_LOCAL.paidForgeStonesPerDraw;if(!Number.isSafeInteger(bonus)||bonus<=0)throw Error('宝阁附赠锻器石配置无效');grantPairsCtx(ctx,p,[{base_id:63,num:bonus*times}],acc);}
   s.total+=times;s.dailyDay=daily.day;s.dailyUsed=daily.used+times;p.set('artifactChoose',s);
   if(spent){const total=consumeAdd(p,spent);p.afterCommit(()=>ctx.session.send(19330,{total}));}
   p.afterCommit(()=>{new BagModule().pushChange(ctx,StorageType.backpack);new BagModule().pushChange(ctx,StorageType.godAnimal);pushRoleData(ctx.session);
    ctx.session.send(17021,{notice_type:11,list:[...acc.rewards].map(([base_id,num])=>({base_id,num}))});
    ctx.session.send(19382,{res:1,msg:'',times,...artifactChooseTail(ctx.world,p,t),item_list:rewards.map(r=>({base_id:r.base_id,quantity:r.num}))});
    this.stagePush(ctx,t);ctx.session.send(12391,{stat_list:[artifactChooseStat(ctx.world,p)]});});
  });}catch(e){ctx.world.log.error('自选神器抽取失败: '+String(e));fail(e instanceof Error?e.message:'保存失败');}
 }
 private claim(ctx:GameContext){const p=ctx.session.player;if(!p)return;const t=artifactChooseTerm(ctx.world),stage=Number(ctx.data.stage),fail=(msg:string)=>ctx.session.send(19383,{res:0,msg});
  if(!validState(ctx))return fail('自选神器存档异常，请联系管理员修复');
  if(!t||!artifactChooseOpen(ctx.world,p,t))return fail('本期自选神器未开放');const row=artifactChooseStages(artifactChooseState(ctx.world,p,t)).find(r=>r.stage===stage);
  if(!row||row.status!==1)return fail('累计奖励未达成或已领取');
  try{p.commitMutation(()=>{const s=artifactChooseState(ctx.world,p,t);if(row.items.some(r=>!ctx.world.deps.data.record('item_data','get_data',r.base_id)||!Number.isSafeInteger(r.quantity)||r.quantity<=0))throw Error('累计奖励配置无效');
   grantPairsCtx(ctx,p,row.items.map(r=>({base_id:r.base_id,num:r.quantity})),newGrantAcc());s.claimed.push(stage);p.set('artifactChoose',s);
   p.afterCommit(()=>{new BagModule().pushChange(ctx,StorageType.backpack);new BagModule().pushChange(ctx,StorageType.godAnimal);pushRoleData(ctx.session);ctx.session.send(19383,{res:1,msg:''});this.stagePush(ctx,t);popupPairs(ctx,row.items.map(r=>({base_id:r.base_id,num:r.quantity})));});
  });}catch(e){ctx.world.log.error('自选神器累计失败: '+String(e));fail('累计奖励保存失败，请重试');}
 }
}
