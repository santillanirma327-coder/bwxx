/** 寻宝（XunBCtrl，S30601~30604）。原消费/槽位权重来自treasure_data；缺失奖池明确本地配置。 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { canAfford, costByDesc, grantByDesc, parseDescriptors, pushGainPopup } from '../services/rewards.ts';
import { labelToAttr } from '../services/attrs.ts';
import { TREASURE_LOCAL, treasureDay, treasureStat, type TreasureSave, type TreasureBoard } from '../services/treasureState.ts';
import {observeSevenGoal} from '../services/sevenGoalProgress.ts';
type Row = Record<string, any>;
const RECORD_MAX = 20;
function positive(n: unknown): number { const value=Number(n); if(!Number.isSafeInteger(value)||value<=0)throw Error('寻宝配置数值无效');return value; }
function band(ctx: GameContext, type: number): Row {
 const row=ctx.world.deps.data.records<Row>('treasure_data','1').find(r=>r.type===type&&ctx.session.player!.lev>=r.level_lower&&ctx.session.player!.lev<=r.level_upper);
 if(!row||![1,2].includes(type))throw Error('寻宝类型或等级档位不存在');return row;
}
function descriptors(ctx:GameContext,raw:unknown,kind:'gain'|'loss') {
 const parsed=parseDescriptors(raw),entries=raw&&typeof raw==='object'?('type' in raw?[raw]:Object.values(raw)):[];
 if(!parsed.length||parsed.length!==entries.length)throw Error('寻宝奖励或消耗配置不完整');
 for(const d of parsed){positive(d.num);if(d.type!==kind||(d.label==='item'?!ctx.world.deps.data.record('item_data','get_data',positive(d.base_id)):labelToAttr(d.label)===undefined||labelToAttr(d.label)!>=0))throw Error('寻宝奖励或消耗配置无效');}
 return parsed;
}
function gain(ctx:GameContext,raw:unknown){const plan=descriptors(ctx,raw,'gain'),got=grantByDesc(ctx.session.player!,raw);if(got.items.length+got.assets.length!==plan.length)throw Error('寻宝奖励发放不完整');return got;}
function pool(ctx:GameContext,type:number,row=band(ctx,type)) {
 const items=TREASURE_LOCAL.pools[type], ids=String(row.reward_ids??'').split(',').map(Number);
 if(positive(row.total)!==8||items?.length!==8||ids.length!==8||new Set(ids).size!==8)throw Error('寻宝八格奖池配置不完整');
 const result=ids.map((id,index)=>{const r=ctx.world.deps.data.record<Row>('treasure_data','4',id);const item=items[index];
  if(!r||positive(r.box)!==index+1||!ctx.world.deps.data.record('item_data','get_data',positive(item.base_id)))throw Error('寻宝格子或道具配置无效');
  return {...item,num:positive(item.num),weight:positive(r.weight)};});return result;
}
function layout(ctx:GameContext,type:number,row:Row){return pool(ctx,type,row).map(({base_id,num})=>({base_id,num,is_reward:1}));}
function prepare(ctx:GameContext):TreasureSave {
 const p=ctx.session.player!,s=p.get<TreasureSave>('treasure',()=>({boards:{},accDraw:0,dailyUsed:0})),day=treasureDay(ctx.world.now());s.boards??={};
 const newDay=!!s.day&&s.day<day;if(!s.day||newDay){s.day=day;s.dailyUsed=0;}
 for(const type of [1,2]){const row=band(ctx,type),key=String(type);let b=s.boards[key];
  if(!b)b=s.boards[key]={boxes:[],luck:0,luckList:[],records:[],nextFree:0};
  b.luck??=0;b.luckList??=[];b.records??=[];b.nextFree??=0;
  const expected=pool(ctx,type,row);
  if(newDay||b.bandId!==row.id||b.boxes?.length!==8||b.boxes.some((box,i)=>box.base_id!==expected[i].base_id||box.num!==expected[i].num))b.boxes=layout(ctx,type,row);
  if(newDay)b.nextFree=0;b.bandId=row.id;
 }
 s.accDraw??=0;s.dailyUsed??=0;p.markDirty('treasure');return s;
}
function active(ctx:GameContext,s:TreasureSave){if(s.day!>treasureDay(ctx.world.now()))throw Error('寻宝时间尚未同步，请稍后再试');}
function entry(type:number,b:TreasureBoard){return{type,item_list:b.boxes.map((x,i)=>({...x,num:x.num??1,box_index:i+1}))};}
function milestones(ctx:GameContext){return ctx.world.deps.data.records<Row>('treasure_data','2');}
function claims(s:TreasureSave){return Object.values(s.boards).flatMap(b=>b.luckList).sort((a,b)=>a-b).map(luck_id=>({luck_id}));}
function pick(weights:number[]){let roll=Math.random()*weights.reduce((a,b)=>a+b,0);for(let i=0;i<weights.length;i++){roll-=weights[i];if(roll<0)return i;}return weights.length-1;}
export class TreasureModule implements GameModule {
 readonly name='treasure';
 register(reg:ModuleRegistrar){for(const cmd of [30601,30602,30603,30604])reg.on(cmd,ctx=>this.mutate(ctx));}
 private mutate(ctx:GameContext){const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);
  session.send=(cmd:number,payload:Record<string,unknown>)=>{const copy=structuredClone(payload);p.afterCommit(()=>original.send(cmd,copy));};
  const send=original.send;ctx={...ctx,session};
  try{p.commitMutation(()=>{this.dispatch(ctx);});}catch(error){ctx.world.log.error('寻宝结算失败 rid='+p.rid+' cmd='+ctx.cmd+': '+String(error));
   const message=error instanceof Error&&!/partial SQL|write|database|sqlite/i.test(error.message)?error.message:'寻宝保存失败，请重试';
   const saved=p.read<TreasureSave>('treasure'),type=Number(ctx.data.type),b=saved?.boards?.[type];
   const payload=ctx.cmd===30601?{luck_val:0,advance_luck_val:0,luck_list:[],treasure_list:[],left_luck_time:0,left_advance_time:0,record_list:[]}:
    ctx.cmd===30602?{res:0,msg:message,type,num_type:Number(ctx.data.num_type),item_list:[],record_list:[],stop_base_id:0,luck:b?.luck??0}:
    ctx.cmd===30603?{res:0,msg:message,luck_id:Number(ctx.data.luck_id),luck:0,luck_list:saved?claims(saved):[]}:
    {res:0,msg:message,type,item_list:[],next_time:b?.nextFree??0};send.call(original,ctx.cmd,payload);
  }
 }
 private dispatch(ctx:GameContext){switch(ctx.cmd){case 30601:return this.panel(ctx);case 30602:return this.draw(ctx);case 30603:return this.claim(ctx);case 30604:return this.refresh(ctx);}}
 private panel(ctx:GameContext){const s=prepare(ctx);ctx.session.send(30601,{luck_val:s.boards[1].luck,advance_luck_val:s.boards[2].luck,luck_list:claims(s),treasure_list:[entry(1,s.boards[1]),entry(2,s.boards[2])],left_luck_time:s.boards[1].nextFree,left_advance_time:s.boards[2].nextFree,record_list:Object.values(s.boards).flatMap(b=>b.records).slice(-RECORD_MAX)});}
 private draw(ctx:GameContext){const type=Number(ctx.data.type),numType=Number(ctx.data.num_type);if(![1,2].includes(type)||![1,2].includes(numType))throw Error('寻宝参数无效');
  const row=band(ctx,type),times=numType===1?1:positive(row.times),cost=numType===1?row.single:row.multiple;descriptors(ctx,cost,'loss');descriptors(ctx,row.reward,'gain');
  const s=prepare(ctx);active(ctx,s);if(s.dailyUsed!+times>TREASURE_LOCAL.dailyDrawLimit)throw Error('今日寻宝次数已用完');
  if(!canAfford(ctx.session.player!,cost).ok)throw Error('藏宝图不足');if(!costByDesc(ctx.session.player!,cost))throw Error('藏宝图不足');
  const b=s.boards[type],weights=pool(ctx,type,row).map(r=>r.weight),drawn:{base_id:number;box_index:number}[]=[],records:{type:number;name:string;base_id:number}[]=[],got={items:[] as {base_id:number;num:number}[],assets:[] as {label:string;num:number}[]};
  for(let i=0;i<times;i++){const index=pick(weights),box=b.boxes[index];box.is_reward=0;drawn.push({base_id:box.base_id,box_index:index+1});
   const g=gain(ctx,{0:{type:'gain',label:'item',base_id:box.base_id,num:box.num??1,bind:1}});got.items.push(...g.items);got.assets.push(...g.assets);
   const bonus=structuredClone(row.reward);for(const d of Object.values(bonus) as any[])d.num=positive(d.num);const r=gain(ctx,bonus);got.items.push(...r.items);got.assets.push(...r.assets);
   if(Number(ctx.world.deps.data.record<Row>('item_data','get_data',box.base_id)?.color)>=4)records.push({type,name:ctx.session.player!.name,base_id:box.base_id});
  }
  const max=Math.max(...milestones(ctx).filter(r=>r.type===type).map(r=>positive(r.luck_value)));if(!Number.isSafeInteger(max))throw Error('寻宝幸运值档位缺失');
  b.luck=Math.min(max,b.luck+TREASURE_LOCAL.luckPerDraw*times);b.records.push(...records);b.records=b.records.slice(-RECORD_MAX);s.accDraw!+=times;s.dailyUsed!+=times;
  observeSevenGoal(ctx);
  const items=new Map<number,number>(),assets=new Map<string,number>();
  for(const item of got.items)items.set(item.base_id,(items.get(item.base_id)??0)+item.num);
  for(const item of got.assets)assets.set(item.label,(assets.get(item.label)??0)+item.num);
  // The original client caches type8 until its wheel animation ends (including fast/repeat draws).
  pushGainPopup({send:(cmd,payload)=>ctx.session.send(cmd,{...payload,notice_type:8})},
    {items:[...items].map(([base_id,num])=>({base_id,num})),assets:[...assets].map(([label,num])=>({label,num}))});
  ctx.session.send(30602,{res:1,msg:'',type,num_type:numType,item_list:drawn,record_list:records,stop_base_id:drawn.at(-1)!.box_index,luck:b.luck});
  ctx.session.send(12391,{stat_list:[treasureStat(ctx.world,ctx.session.player!)]});
 }
 private claim(ctx:GameContext){const id=Number(ctx.data.luck_id),row=milestones(ctx).find(r=>r.id===id);if(!Number.isSafeInteger(id)||!row)throw Error('幸运值奖励不存在');
  const s=prepare(ctx);active(ctx,s);const b=s.boards[row.type],need=positive(row.luck_value);if(!b||b.luck<need)throw Error('幸运值不足');if(b.luckList.includes(id))throw Error('幸运值奖励已领取');
  const got=gain(ctx,row.award);b.luckList.push(id);const all=milestones(ctx).filter(r=>r.type===row.type),max=Math.max(...all.map(r=>positive(r.luck_value)));
  if(b.luck>=max&&all.every(r=>b.luckList.includes(r.id))){b.luck=Math.max(0,b.luck-max);b.luckList=[];}
  ctx.session.send(30603,{res:1,msg:'',luck_id:id,luck:b.luck,luck_list:claims(s)});pushGainPopup(ctx.session,got);
 }
 private refresh(ctx:GameContext){const type=Number(ctx.data.type);if(![1,2].includes(type))throw Error('寻宝类型不存在');const row=band(ctx,type),s=prepare(ctx);active(ctx,s);
  const b=s.boards[type],now=Math.floor(ctx.world.now());if(b.nextFree>now){descriptors(ctx,row.refresh_consume,'loss');if(!canAfford(ctx.session.player!,row.refresh_consume).ok||!costByDesc(ctx.session.player!,row.refresh_consume))throw Error('刷新元宝不足');}
  else b.nextFree=Math.floor((now+28800)/86400)*86400-28800+86400;
  b.boxes=layout(ctx,type,row);ctx.session.send(30604,{res:1,msg:'',type,item_list:entry(type,b).item_list,next_time:b.nextFree});
 }
}
