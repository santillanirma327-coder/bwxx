/** 将星录（SbCtrl，S20800~20807；20801 为面板增量推送）。 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { canAfford, costByDesc, grantByDesc, parseDescriptors, pushGainPopup, type Descriptor } from '../services/rewards.ts';
import { soulBookView, soulCb, soulConst, soulGroup, soulSkill, soulStar, type SoulBookSave, type SoulBookGroup } from '../services/soulBookState.ts';
import { markSystemDirty } from '../services/systemSync.ts';
import { pushRoleData } from './role.ts';
function integer(value:unknown):number { const n=Number(value);if(!['number','string'].includes(typeof value)||!Number.isSafeInteger(n)||n<=0)throw Error('将星录参数无效');return n; }
function descriptors(ctx:GameContext,raw:unknown,type:'gain'|'loss'):Descriptor[] {
  const parsed=parseDescriptors(raw),entries=raw&&typeof raw==='object'?('type' in raw?[raw]:Object.values(raw)):[];
  if(!parsed.length||parsed.length!==entries.length)throw Error('将星录材料配置不完整');
  for(const d of parsed)if(d.type!==type||d.label!=='item'||!ctx.world.deps.data.record('item_data','get_data',integer(d.base_id))||!Number.isSafeInteger(d.num)||d.num!<=0)throw Error('将星录材料配置无效');
  return parsed;
}
function aggregate(ctx:GameContext,raws:unknown[]):Descriptor[]{
  const items=new Map<number,number>();for(const raw of raws)for(const d of descriptors(ctx,raw,'gain'))items.set(d.base_id!,(items.get(d.base_id!)??0)+d.num!);
  return [...items].map(([base_id,num])=>({type:'gain',label:'item',base_id,num,bind:1}));
}
export class SoulBookModule implements GameModule {
  readonly name='soulBook';
  register(reg:ModuleRegistrar):void {
    reg.on(20800,ctx=>this.panel(ctx));
    for(const cmd of [20802,20803,20804,20805,20806,20807])reg.on(cmd,ctx=>this.mutate(ctx));
  }
  onEnter(ctx:GameContext):void {if(ctx.session.player&&ctx.session.player.lev>=soulConst(ctx.world.deps.data,'open_level'))this.panel(ctx);}
  private panel(ctx:GameContext):void {if(ctx.session.player)ctx.session.send(20800,soulBookView(ctx.world.deps.data,ctx.session.player));}
  private mutate(ctx:GameContext):void {
    const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);
    session.send=(cmd:number,value:Record<string,unknown>)=>{const copy=structuredClone(value);p.afterCommit(()=>original.send(cmd,copy));};ctx={...ctx,session};
    try{p.commitMutation(()=>{this.dispatch(ctx);if(ctx.cmd!==20807){pushRoleData(ctx.session);p.afterCommit(()=>markSystemDirty(p,'hero'));}});}catch(error){ctx.world.log.error('将星录结算失败 rid='+p.rid+' cmd='+ctx.cmd+': '+String(error));
      const msg=error instanceof Error&&!/partial SQL|write|database|sqlite/i.test(error.message)?error.message:'将星录保存失败，请重试';
      original.send(ctx.cmd,{res:0,msg,group_id:Number(ctx.data.group_id)||0,soul_id:Number(ctx.data.soul_id)||0,type:Number(ctx.data.type)||0});
    }
  }
  private dispatch(ctx:GameContext):void {
    const p=ctx.session.player!,data=ctx.world.deps.data,group=integer(ctx.data.group_id),config=soulGroup(data,group);
    if(p.lev<soulConst(data,'open_level'))throw Error('等级不足，暂未开启将星录');
    if(!config)throw Error('阵图不存在');
    const view=soulBookView(data,p);
    if(ctx.cmd!==20806&&Number(config.open_soul)>view.group_list.filter(g=>g.group_id!==group).reduce((n,g)=>n+g.soul_book_value,0))throw Error('前置阵图值不足，尚未解锁本章');
    const save=p.get<SoulBookSave>('soulBook',()=>({groups:{},resetAt:{},collections:[]}));save.groups??={};save.resetAt??={};save.collections??=[];
    const g=save.groups[group]??={souls:{},skills:{}};g.souls??={};g.skills??={};
    if(ctx.cmd===20802||ctx.cmd===20803)this.star(ctx,group,g);
    else if(ctx.cmd===20804||ctx.cmd===20805)this.skill(ctx,group,g,view);
    else if(ctx.cmd===20806)this.reset(ctx,group,g,save);
    else this.wishlist(ctx,group,save);
    p.markDirty('soulBook');
    // The native client refreshes open chapter/skill panels only on R20801.
    ctx.session.send(20801,soulBookView(data,p));
    ctx.session.send(ctx.cmd,{res:1,msg:'',group_id:group,soul_id:Number(ctx.data.soul_id)||0,type:Number(ctx.data.type)||0});
  }
  private star(ctx:GameContext,group:number,g:SoulBookGroup):void {
    const data=ctx.world.deps.data,id=integer(ctx.data.soul_id),cb=soulCb(data,group,id),current=g.souls[id];
    if(!cb)throw Error('将星不属于该阵图');
    const activating=ctx.cmd===20802;
    if(activating&&current!==undefined)throw Error('将星已激活');
    if(!activating&&(current===undefined||!Number.isSafeInteger(current)||current<0))throw Error('请先激活将星');
    if(!activating&&ctx.session.player!.lev<soulConst(data,'open_star_level'))throw Error('升星等级不足');
    const next=activating?0:current+1;
    if(next>cb.step_max||!soulStar(data,id,next))throw Error('将星已满星');
    descriptors(ctx,soulStar(data,id,next)!.return,'gain');
    const cost=descriptors(ctx,cb.loss,'loss');
    if(!canAfford(ctx.session.player!,cost).ok||!costByDesc(ctx.session.player!,cost))throw Error('将星材料不足');
    g.souls[id]=next;
  }
  private skill(ctx:GameContext,group:number,g:SoulBookGroup,view:ReturnType<typeof soulBookView>):void {
    const data=ctx.world.deps.data,id=integer(ctx.data.skill_id),current=g.skills[id]??0;
    if(ctx.cmd===20804&&current!==0)throw Error('技能已激活');
    if(ctx.cmd===20805&&(!Number.isSafeInteger(current)||current<1))throw Error('请先激活技能');
    const row=soulSkill(data,group,id,current+1);if(!row)throw Error('技能不属于该阵图或已满阶');
    if(!Number.isSafeInteger(row.soul_value)||row.soul_value<1||(view.group_list.find(g=>g.group_id===group)?.soul_book_value??0)<row.soul_value)throw Error('阵图值不足');
    const need=Number(row.other_need_step);
    if(!Number.isSafeInteger(need)||need<0)throw Error('技能前置配置无效');
    if(need>0){const trained=new Set(view.group_list.filter(g=>g.group_id<=3).flatMap(g=>g.skill_list.filter(k=>k.step>=need).map(k=>k.skill_id)));if(![1,2,3,4,5,6].every(id=>trained.has(id)))throw Error('前三章全部六个技能需达到指定阶数');}
    descriptors(ctx,row.return,'gain');
    const cost=descriptors(ctx,row.loss,'loss');if(!canAfford(ctx.session.player!,cost).ok||!costByDesc(ctx.session.player!,cost))throw Error('技能材料不足');g.skills[id]=current+1;
  }
  private wishlist(ctx:GameContext,group:number,save:SoulBookSave):void {
    const id=integer(ctx.data.soul_id),type=Number(ctx.data.type);if(!soulCb(ctx.world.deps.data,group,id)||![0,1].includes(type))throw Error('心愿单参数无效');
    const set=new Set(save.collections);if(type===1)set.add(id);else set.delete(id);save.collections=[...set].sort((a,b)=>a-b);
  }
  private reset(ctx:GameContext,group:number,g:SoulBookGroup,save:SoulBookSave):void {
    const data=ctx.world.deps.data,now=Math.floor(ctx.world.now()),last=save.resetAt[group]??0,cd=soulConst(data,'reset_soul_cd')*86400;
    if(last>0&&now<last+cd)throw Error('阵图重置冷却中');
    if(!Object.keys(g.souls).length&&!Object.keys(g.skills).length)throw Error('本章没有可重置的养成');
    const returns:unknown[]=[];
    for(const [sid,star]of Object.entries(g.souls)){
      const id=integer(sid),cb=soulCb(data,group,id),row=soulStar(data,id,star);
      if(sid!==String(id)||!cb||!Number.isSafeInteger(star)||star<0||star>cb.step_max||!row)throw Error('将星存档与配置不匹配，请检查后重试');returns.push(row.return);
    }
    for(const [sid,step]of Object.entries(g.skills)){
      const row=soulSkill(data,group,integer(sid),step);if(sid!==String(Number(sid))||!Number.isSafeInteger(step)||step<1||!row)throw Error('技能存档与配置不匹配，请检查后重试');returns.push(row.return);
    }
    const refund=aggregate(ctx,returns),got=grantByDesc(ctx.session.player!,refund);if(got.items.length+got.assets.length!==refund.length)throw Error('返还配置发放不完整');
    g.souls={};g.skills={};save.resetAt[group]=now;pushGainPopup(ctx.session,got);
  }
  totalAttrsOf(ctx:GameContext,player:NonNullable<GameContext['session']['player']>){return soulBookView(ctx.world.deps.data,player).attr_list;}
}
