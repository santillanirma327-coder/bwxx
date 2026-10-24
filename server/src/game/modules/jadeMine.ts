/** 玉石矿场201xx. Candidate rewards/times/slots/costs come from BWXX.
 * Drop weights and monthly order schedule are local provisional rules, not verified 8827 probabilities.
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { Player } from '../player.ts';
import { addItem, countItem, removeItem } from '../services/item.ts';
import { costByDesc, grantByDesc, parseDescriptors, pushGainPopup } from '../services/rewards.ts';
import { registerSystemPush, qctx } from '../services/systemSync.ts';
import { getRechargeSave, PRIVILEGE } from './recharge.ts';

interface MineSlot { id:number; item_id:number; shovel_id:number; end_time:number }
interface MineOrder { period:string; id:number; end_time:number; count:number; is_adv:number; normal:number[]; advanced:number[] }
export interface JadeMineSave { slots:MineSlot[]; firstClaimed:boolean; freeSpeedUsed:boolean; order:MineOrder }
export function getJadeMineSave(player:Player):JadeMineSave {
  return player.get<JadeMineSave>('jadeMine',()=>({slots:[],firstClaimed:false,freeSpeedUsed:false,
    order:{period:'',id:3,end_time:0,count:0,is_adv:0,normal:[],advanced:[]}}));
}
function rows(ctx:GameContext,sheet:string):any[]{return ctx.world.deps.data.records('jade_mine_data',sheet);}
function info(ctx:GameContext,key:number):number{return Number(ctx.world.deps.data.record<any>('jade_mine_data','1',key)?.val);}
function prepare(ctx:GameContext):JadeMineSave {
  const save=getJadeMineSave(ctx.session.player!);
  for(const row of rows(ctx,'2'))if(!save.slots.some(s=>s.id===Number(row.id)))save.slots.push({id:Number(row.id),item_id:0,shovel_id:0,end_time:0});
  save.slots.sort((a,b)=>a.id-b.id);
  const date=new Date((ctx.world.now()+8*3600)*1000),period=date.toISOString().slice(0,7);
  if(!save.order.period||period>save.order.period){
    const config=ctx.world.deps.data.record<any>('jade_mine_runtime_data','settings',1),id=Number(config?.order_term);
    if(!ctx.world.deps.data.record('jade_mine_order_data','yszlinfo',id))throw Error('采集之证排期配置缺失');
    save.order={period,id,end_time:Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1)/1000-8*3600,
      count:0,is_adv:0,normal:[],advanced:[]};
  }
  return save;
}
function open(ctx:GameContext):boolean{return ctx.session.player!.lev>=info(ctx,1);}
function orderRows(ctx:GameContext,save:JadeMineSave):any[]{
  return ctx.world.deps.data.records<any>('jade_mine_order_data','yszlreward').filter(r=>Number(r.term_id)===save.order.id).sort((a,b)=>a.num-b.num);
}
function orderActive(ctx:GameContext,save:JadeMineSave):boolean {
  const start=Date.parse(save.order.period+'-01T00:00:00+08:00')/1000;
  return open(ctx)&&ctx.world.now()>=start&&ctx.world.now()<save.order.end_time;
}
function orderPayload(ctx:GameContext,save:JadeMineSave):Record<string,unknown>{
  const o=save.order;
  return {id:o.id,end_time:o.end_time,status:orderActive(ctx,save)?1:0,count:o.count,is_adv:o.is_adv,
    count_award:orderRows(ctx,save).map(r=>({count:Number(r.num),is_reward:o.normal.includes(Number(r.num))?1:0,is_adv_reward:o.advanced.includes(Number(r.num))?1:0}))};
}
/** Recharge fulfillment runs inside the recharge module's existing transaction. */
export function purchaseMineOrder(ctx:GameContext,quantity:number):ReturnType<typeof grantByDesc>{
  if(quantity!==1||!open(ctx))throw Error('采集之证购买条件未满足');
  const save=prepare(ctx),o=save.order;
  if(!orderActive(ctx,save)||o.is_adv)throw Error('本期采集之证已激活或未开放');
  const row=ctx.world.deps.data.record<any>('jade_mine_order_data','yszlinfo',o.id);
  // The matching charge_data SKU already grants its 1280 gold; gift_award repeats that preview amount.
  o.is_adv=1;const got=grantByDesc(ctx.session.player!,parseDescriptors(row.gift_award).filter(d=>!(d.label==='item'&&Number(d.base_id)===2)));
  ctx.session.player!.markDirty('jadeMine');ctx.session.send(20110,orderPayload(ctx,save));return got;
}
export class JadeMineModule implements GameModule {
  readonly name='jadeMine';
  register(reg:ModuleRegistrar):void {
    for(const cmd of [17057,20101,20102,20103,20104,20105,20106,20110,20112])reg.on(cmd,ctx=>this.handle(ctx));
    registerSystemPush('jadeMine',session=>this.handle({...qctx(session),cmd:20101}));
  }
  onEnter(ctx:GameContext):void{if(ctx.session.player&&open(ctx)){this.handle({...ctx,cmd:20101});this.handle({...ctx,cmd:20110});}}
  private privilege(ctx:GameContext):number{return Number(getRechargeSave(ctx.session.player!).privilege[String(PRIVILEGE.jade)]??0);}
  private snapshot(ctx:GameContext,save:JadeMineSave):Record<string,unknown>{
    const expiry=this.privilege(ctx);
    return {is_active_privilege:expiry>ctx.world.now()?1:0,privilege_expire_time:expiry,
      list:save.slots,is_free:save.freeSpeedUsed?0:1,frist_award:save.firstClaimed?1:0};
  }
  private reject(ctx:GameContext,msg:string):void{ctx.session.send(ctx.cmd,{res:0,msg,id:Number(ctx.data.id??0),shovel_id:Number(ctx.data.shovel_id??0),count:Number(ctx.data.count??0)});}
  private handle(ctx:GameContext):void {
    const player=ctx.session.player;if(!player)return;
    const session=Object.create(ctx.session);
    session.send=(cmd:number,payload:Record<string,unknown>)=>{const copy=structuredClone(payload);player.afterCommit(()=>ctx.session.send(cmd,copy));};
    const local={...ctx,session};
    try{player.commitMutation(()=>{
      const save=prepare(local);
      if(ctx.cmd===20101)session.send(20101,this.snapshot(local,save));
      else if(ctx.cmd===20110)session.send(20110,orderPayload(local,save));
      else if(!open(local))this.reject(local,'角色125级开启玉石矿场');
      else if(ctx.cmd===17057)this.combine(local);
      else if(ctx.cmd===20102)this.start(local,save);
      else if(ctx.cmd===20103)this.speed(local,save);
      else if(ctx.cmd===20104||ctx.cmd===20106)this.collect(local,save);
      else if(ctx.cmd===20105)this.first(local,save);
      else this.claim(local,save);
      player.markDirty('jadeMine');
    });}catch(error){ctx.world.log.error(`矿场保存失败 rid=${player.rid}: ${String(error)}`);this.reject(ctx,'矿场配置或保存失败，请重试');}
  }
  private getSlot(ctx:GameContext,save:JadeMineSave):MineSlot|undefined {
    const id=Number(ctx.data.id);return Number.isSafeInteger(id)?save.slots.find(s=>s.id===id):undefined;
  }
  private combine(ctx:GameContext):void {
    const base=Number(ctx.data.base_id),num=Number(ctx.data.num),row=ctx.world.deps.data.record<any>('comb_data','8',base);
    if(!Number.isSafeInteger(base)||!Number.isSafeInteger(num)||num<=0||num>32767||!row)return this.reject(ctx,'矿镐合成参数无效');
    const count=Number(row.num)*num,price=Number(row.price)*num,target=Number(row.comb_id);
    if(!Number.isSafeInteger(count)||count<=0||!Number.isSafeInteger(price)||price<0||!ctx.world.deps.data.record('item_data','get_data',target))throw Error('矿镐合成配置无效');
    if(!costByDesc(ctx.session.player!,[{type:'loss',label:'item',base_id:base,num:count},{type:'loss',label:'item',base_id:4,num:price}]))return this.reject(ctx,'矿镐或铜钱不足');
    addItem(ctx.session.player!,target,num);ctx.session.send(17057,{res:1,msg:''});
    ctx.session.player!.afterCommit(()=>pushGainPopup(ctx.session,{items:[{base_id:target,num}],assets:[]}));
  }
  private start(ctx:GameContext,save:JadeMineSave):void {
    const player=ctx.session.player!,slot=this.getSlot(ctx,save),shovel=Number(ctx.data.shovel_id),now=ctx.world.now();
    if(!slot)return this.reject(ctx,'矿位不存在');
    const cfg=rows(ctx,'2').find(r=>Number(r.id)===slot.id);
    if(player.lev<Number(cfg.lev_limit)||Number(cfg.privilege_active)&&this.privilege(ctx)<=now)return this.reject(ctx,'矿位尚未解锁');
    if(slot.shovel_id||slot.item_id)return this.reject(ctx,'矿位正在开采或尚未收集');
    if(!Number.isSafeInteger(shovel)||!String(cfg.shovel_list).split(',').map(Number).includes(shovel))return this.reject(ctx,'该矿位不能使用此矿镐');
    const time=Number(ctx.world.deps.data.record<any>('jade_mine_data','3',shovel)?.time);
    const pool=rows(ctx,'4').filter(r=>Number(r.shovel_id)===shovel&&slot.id>=Number(r.min_id)&&slot.id<=Number(r.max_id));
    if(!pool.length||!Number.isSafeInteger(time)||time<=0)throw Error('采矿奖励或时间配置缺失');
    // BWXX publishes candidate items but no weights. Equal local weights until independently verified.
    const item=Number(pool[Math.min(pool.length-1,Math.floor(Math.random()*pool.length))].item_id);
    if(!ctx.world.deps.data.record('item_data','get_data',item))throw Error('采矿道具配置缺失');
    if(countItem(player,shovel)<1||!removeItem(player,shovel,1))return this.reject(ctx,'矿镐不足');
    slot.shovel_id=shovel;slot.item_id=item;slot.end_time=Math.floor(now)+time;
    ctx.session.send(20102,{res:1,msg:'',shovel_id:shovel,id:slot.id});ctx.session.send(20101,this.snapshot(ctx,save));
  }
  private speed(ctx:GameContext,save:JadeMineSave):void {
    const slot=this.getSlot(ctx,save),now=Math.floor(ctx.world.now());
    if(!slot||!slot.shovel_id||!slot.item_id||slot.end_time<=now)return this.reject(ctx,'当前矿位无需加速');
    if(save.freeSpeedUsed){
      const left=slot.end_time-now,row=rows(ctx,'5').find(r=>left>=Number(r.start)&&left<=Number(r.end));
      if(!row||!Number.isSafeInteger(Number(row.gold))||Number(row.gold)<0)throw Error('采矿加速配置无效');
      if(!costByDesc(ctx.session.player!,{type:'loss',label:'item',base_id:2,num:Number(row.gold),bind:1}))return this.reject(ctx,'元宝不足');
    }else save.freeSpeedUsed=true;
    slot.end_time=now;ctx.session.send(20103,{res:1,msg:'',id:slot.id});ctx.session.send(20101,this.snapshot(ctx,save));
  }
  private points(ctx:GameContext,shovel:number):number {
    const raw=ctx.world.deps.data.record<any>('jade_mine_data','1',7)?.val;
    const pair=[...String(raw).matchAll(/\{(\d+),(\d+)\}/g)].find(m=>Number(m[1])===shovel);
    if(!pair)throw Error('采集积分配置缺失');return Number(pair[2]);
  }
  private collect(ctx:GameContext,save:JadeMineSave):void {
    const slot=ctx.cmd===20104?this.getSlot(ctx,save):undefined,now=ctx.world.now();
    const ready=(ctx.cmd===20104?(slot?[slot]:[]):save.slots).filter(s=>s.item_id>0&&s.shovel_id>0&&s.end_time<=now);
    if(!ready.length)return this.reject(ctx,'当前暂无可收集的玉石');
    const grants:{base_id:number;num:number}[]=[];
    for(const s of ready){
      if(!ctx.world.deps.data.record('item_data','get_data',s.item_id))throw Error('玉石奖励缺失');
      const points=this.points(ctx,s.shovel_id);addItem(ctx.session.player!,s.item_id,1);grants.push({base_id:s.item_id,num:1});
      if(orderActive(ctx,save))save.order.count=Math.min(65535,save.order.count+points);
      s.item_id=0;s.shovel_id=0;s.end_time=0;
    }
    ctx.session.send(ctx.cmd,{res:1,msg:'',id:slot?.id??0});ctx.session.send(20101,this.snapshot(ctx,save));ctx.session.send(20110,orderPayload(ctx,save));
    ctx.session.player!.afterCommit(()=>pushGainPopup(ctx.session,{items:grants,assets:[]}));
  }
  private first(ctx:GameContext,save:JadeMineSave):void {
    if(save.firstClaimed)return this.reject(ctx,'首次矿镐已领取');
    const id=info(ctx,6),num=info(ctx,2);
    if(!Number.isSafeInteger(id)||!Number.isSafeInteger(num)||num<=0||!ctx.world.deps.data.record('item_data','get_data',id))throw Error('首次矿镐配置无效');
    addItem(ctx.session.player!,id,num);save.firstClaimed=true;ctx.session.send(20105,{res:1,msg:''});ctx.session.send(20101,this.snapshot(ctx,save));
    ctx.session.player!.afterCommit(()=>pushGainPopup(ctx.session,{items:[{base_id:id,num}],assets:[]}));
  }
  private claim(ctx:GameContext,save:JadeMineSave):void {
    const count=Number(ctx.data.count),o=save.order,row=orderRows(ctx,save).find(r=>Number(r.num)===count);
    if(!Number.isSafeInteger(count)||!row||count>o.count||!orderActive(ctx,save))return this.reject(ctx,'采集次数未达标或本期未开放');
    const normal=!o.normal.includes(count),advanced=!!o.is_adv&&!o.advanced.includes(count);
    if(!normal&&!advanced)return this.reject(ctx,'本档奖励已领取');
    const grants:ReturnType<typeof grantByDesc>[]=[];
    if(normal){grants.push(grantByDesc(ctx.session.player!,row.award));o.normal.push(count);}
    if(advanced){grants.push(grantByDesc(ctx.session.player!,row.award2));o.advanced.push(count);}
    ctx.session.send(20112,{res:1,msg:'',count});ctx.session.send(20111,{count_award:orderPayload(ctx,save).count_award});
    ctx.session.player!.afterCommit(()=>pushGainPopup(ctx.session,{items:grants.flatMap(g=>g.items),assets:grants.flatMap(g=>g.assets)}));
  }
}
