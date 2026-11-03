/** 云游天下20501..20503. Four daily free throws, configured dice costs and rewards
 * for every traversed tile; second round requires configured daily recharge.
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { Player } from '../player.ts';
import { costByDesc, grantByDesc, parseDescriptors } from '../services/rewards.ts';
import { getRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { registerSystemPush, qctx, markSystemDirty } from '../services/systemSync.ts';
import { getRechargeSave } from './recharge.ts';
import { completedDiceRounds } from '../services/worldDiceProgress.ts';
import { assertWorldDiceProgressState } from '../services/worldDiceProgressValidation.ts';
import { dailyTaskProgress, DAILY_TASK } from './dailyTask.ts';

export interface WorldDiceSave {
  day: string; maze_id: number; round: number; index: number; freeUsed: number; buyTimes: number;
  visited: number[]; accumulated: Record<string, number>;
  completedRounds?: number;
}
export function getWorldDiceSave(player: Player): WorldDiceSave {
  assertWorldDiceProgressState(player);
  return player.get<WorldDiceSave>('worldDice', () => ({ day: '', maze_id: 0, round: 1, index: 1, freeUsed: 0, buyTimes: 0, visited: [], accumulated: {}, completedRounds: 0 }));
}
function weighted(raw: unknown): number {
  if (typeof raw !== 'string') throw Error('云游权重缺失');
  const pairs = [...raw.matchAll(/\{\s*(\d+)\s*,\s*(\d+)\s*\}/g)].map(m=>({id:Number(m[1]),weight:Number(m[2])}));
  if (!pairs.length || pairs.some(p=>!Number.isSafeInteger(p.weight)||p.weight<=0)) throw Error('云游权重无效');
  let pick = Math.random() * pairs.reduce((n,p)=>n+p.weight,0);
  return (pairs.find(p=>(pick-=p.weight)<0) ?? pairs[pairs.length-1]).id;
}
export class WorldDiceModule implements GameModule {
  readonly name = 'worldDice';
  register(reg: ModuleRegistrar): void {
    for (const cmd of [20501,20502,20503]) reg.on(cmd,ctx=>this.handle(ctx));
    registerSystemPush('worldDice',session=>this.handle({...qctx(session),cmd:20501}));
  }
  onEnter(ctx: GameContext): void {
    if (ctx.session.player && this.isOpen(ctx)) this.handle({...ctx,cmd:20501});
  }
  private info(ctx: GameContext, key: string): unknown {
    return ctx.world.deps.data.record<any>('travel_world_data','1',key)?.val;
  }
  private isOpen(ctx: GameContext): boolean {
    const level = Number(this.info(ctx,'open_lev'));
    return Number.isSafeInteger(level) && level > 0 && ctx.session.player!.lev >= level;
  }
  private tiles(ctx: GameContext, save: WorldDiceSave): any[] {
    const rows = ctx.world.deps.data.records<any>('travel_world_data','3').filter(r=>Number(r.maze_id)===save.maze_id).sort((a,b)=>a.ground-b.ground);
    if (rows.length<2 || rows.some((r,i)=>Number(r.ground)!==i+1) || Number(rows[0].type)!==0 || Number(rows[rows.length-1].type)!==3) throw Error('云游地图配置无效');
    return rows;
  }
  private chooseMap(ctx: GameContext): number {
    const ids = ctx.world.deps.data.records<any>('travel_world_data','2').map(r=>Number(r.maze_id)).filter(id=>Number.isSafeInteger(id)&&id>0);
    if (!ids.length) throw Error('云游地图缺失');
    return ids[Math.min(ids.length-1,Math.floor(Math.random()*ids.length))];
  }
  private resetRound(ctx: GameContext, save: WorldDiceSave): void {
    save.maze_id=this.chooseMap(ctx);save.index=1;save.visited=[];save.accumulated={};
    this.tiles(ctx,save);
  }
  private prepare(ctx: GameContext): WorldDiceSave {
    const save=getWorldDiceSave(ctx.session.player!);
    if (save.completedRounds === undefined) save.completedRounds = completedDiceRounds(ctx.world.deps.data, save);
    if (!Number.isSafeInteger(save.completedRounds) || save.completedRounds < 0) throw Error('云游累计轮次存档无效');
    const day=new Date((ctx.world.now()+8*3600)*1000).toISOString().slice(0,10);
    if (!save.day || day>save.day) {
      save.day=day;save.round=1;save.freeUsed=0;save.buyTimes=0;this.resetRound(ctx,save);
    }
    this.tiles(ctx,save);
    if (!Number.isSafeInteger(save.index)||save.index<1||save.index>this.tiles(ctx,save).length) throw Error('云游存档位置无效');
    return save;
  }
  private maxRounds(ctx: GameContext): number {
    const resets=Number(this.info(ctx,'daily_reset_times'));
    if (!Number.isSafeInteger(resets)||resets<0||resets>=255) throw Error('云游重置配置无效');
    return resets+1;
  }
  private payload(ctx: GameContext,save: WorldDiceSave): Record<string,any> {
    const tiles=this.tiles(ctx,save), last=tiles.length;
    return {maze_id:save.maze_id,round:save.round,max_round:this.maxRounds(ctx),index:save.index,
      percent:Math.floor((save.index-1)*100/(last-1)),left_free_times:Math.max(0,Number(this.info(ctx,'free_times'))-save.freeUsed),
      buy_times:save.buyTimes,treasure_list:tiles.filter(r=>Number(r.type)>=2).map(r=>({index:Number(r.ground),status:save.visited.includes(Number(r.ground))?1:0})),
      is_show:save.index===last?1:0};
  }
  private handle(ctx: GameContext): void {
    const player=ctx.session.player;if(!player)return;
    const session=Object.create(ctx.session);
    session.send=(cmd:number,payload:Record<string,unknown>)=>{const copy=structuredClone(payload);player.afterCommit(()=>ctx.session.send(cmd,copy));};
    try {
      player.commitMutation(()=>{
        if (!this.isOpen(ctx)) {
          if(ctx.cmd===20501) session.send(20501,{maze_id:1,round:1,max_round:2,index:1,percent:0,left_free_times:0,buy_times:0,treasure_list:[],is_show:0});
          else this.reject({...ctx,session},'角色140级开启云游天下');
          return;
        }
        const local={...ctx,session},save=this.prepare(local);
        if(ctx.cmd===20501)session.send(20501,this.payload(local,save));
        else if(ctx.cmd===20502)this.throwDice(local,save);
        else this.reset(local,save);
        player.markDirty('worldDice');
      });
    } catch(error) {
      ctx.world.log.error(`云游保存失败 rid=${player.rid}: ${String(error)}`);
      this.reject(ctx,'云游配置或保存失败，请重试');
    }
  }
  private reject(ctx:GameContext,msg:string):void {
    if(ctx.cmd===20501)ctx.session.send(20501,{maze_id:1,round:1,max_round:2,index:1,percent:0,left_free_times:0,buy_times:0,treasure_list:[],is_show:0});
    else ctx.session.send(ctx.cmd,{res:0,msg,point:0,index:0,percent:0,left_free_times:0,buy_times:0,is_show:0,reward_list:[],acc_list:[]});
  }
  private rewards(ctx:GameContext,type:number):{base_id:number;num:number;bind:number}[] {
    const player=ctx.session.player!;
    const ranges=ctx.world.deps.data.records<any>('travel_world_data','4').filter(r=>Number(r.type)===type&&player.lev>=Number(r.low)&&player.lev<=Number(r.up));
    if(ranges.length!==1)throw Error('云游奖励等级配置无效');
    const groups=String(ranges[0].group).split(',').map(Number),out:{base_id:number;num:number;bind:number}[]=[];
    for(const group of groups){
      const pool=ctx.world.deps.data.record<any>('travel_world_data','5',group);
      if(!pool)throw Error('云游奖励池缺失');
      const id=weighted(pool.award_id),row=ctx.world.deps.data.record<any>('travel_world_data','6',id);
      if(!row||row.limit)throw Error('云游奖励规则缺失或未支持');
      const awards=parseDescriptors(row.award);
      if(row.award && !awards.length)throw Error('云游奖励格式无效');
      for(const a of awards){
        const base=Number(a.base_id),num=Number(a.num);
        if(a.type!=='gain'||a.label!=='item'||!Number.isSafeInteger(base)||base<=0||!Number.isSafeInteger(num)||num<=0||!ctx.world.deps.data.record('item_data','get_data',base))throw Error('云游奖励道具无效');
        out.push({base_id:base,num,bind:Number(a.bind??1)});
      }
    }
    return out;
  }
  private throwDice(ctx:GameContext,save:WorldDiceSave):void {
    const player=ctx.session.player!,tiles=this.tiles(ctx,save),before=this.payload(ctx,save);
    if(before.percent===100)return this.reject(ctx,'当前已到达终点');
    const point=weighted(this.info(ctx,'rand_weight'));
    if(point<1||point>6)throw Error('云游骰子点数配置无效');
    const end=Math.min(tiles.length,save.index+point),reward_list:{index:number;item_list:{item_id:number;num:number}[]}[]=[];
    const grants:{base_id:number;num:number;bind:number}[]=[];
    // Rewards are planned before payment. Every traversed tile is claimed once, including overshoot to the endpoint.
    for(const tile of tiles.filter(t=>t.ground>save.index&&t.ground<=end)){
      if(save.visited.includes(Number(tile.ground)))continue;
      const awards=this.rewards(ctx,Number(tile.type));grants.push(...awards);
      reward_list.push({index:Number(tile.ground),item_list:awards.map(a=>({item_id:a.base_id,num:a.num}))});
    }
    if(before.left_free_times>0)save.freeUsed++;
    else {
      const next=save.buyTimes+1;
      const row=ctx.world.deps.data.records<any>('travel_world_data','7').find(r=>next>=Number(r.low)&&next<=Number(r.up));
      if(!row||!parseDescriptors(row.loss).some(d=>d.type==='loss'&&Number(d.num)>0))throw Error('云游骰子消耗配置缺失');
      if(!costByDesc(player,row.loss))return this.reject(ctx,'云游骰子不足');
      save.buyTimes++;
    }
    grantByDesc(player,Object.fromEntries(grants.map((a,i)=>[String(i),{type:'gain',label:'item',...a}])));
    for(const a of grants)save.accumulated[String(a.base_id)]=(save.accumulated[String(a.base_id)]??0)+a.num;
    save.visited.push(...reward_list.map(r=>r.index));save.index=end;
    if (end === tiles.length) {
      const completed = save.completedRounds! + 1;
      if (!Number.isSafeInteger(completed)) throw Error('云游累计轮次已达上限');
      save.completedRounds = completed;
      dailyTaskProgress(player, DAILY_TASK.cloudTravel, 1);
      player.afterCommit(() => markSystemDirty(player, 'achieve'));
    }
    ctx.session.send(20502,{res:1,msg:'',point,...this.payload(ctx,save),reward_list,
      acc_list:Object.entries(save.accumulated).map(([base_id,num])=>({base_id:Number(base_id),num}))});
    // Native client owns reward animation; sending another gain popup here would duplicate it.
  }
  private reset(ctx:GameContext,save:WorldDiceSave):void {
    if(this.payload(ctx,save).percent!==100)return this.reject(ctx,'请先完成当前轮云游');
    if(save.round>=this.maxRounds(ctx))return this.reject(ctx,'今日云游轮次已用完');
    const required=Number(this.info(ctx,'reset_money'));
    if(!Number.isFinite(required)||required<0)throw Error('云游充值条件无效');
    if(required>0 && (getRechargeSave(ctx.session.player!).daily_date!==save.day || getRes(ctx.session.player!,RES_ATTR.every_day_charge)<required))return this.reject(ctx,`今日充值${required}元后可重置`);
    if(!costByDesc(ctx.session.player!,this.info(ctx,'reset_loss')))return this.reject(ctx,'重置资源不足');
    save.round++;save.buyTimes=0;this.resetRound(ctx,save);
    // Free throws are daily; the paid-cost tier is scoped to the current round (native rule 8202).
    ctx.session.send(20503,{res:1,msg:''});ctx.session.send(20501,this.payload(ctx,save));
  }
}
