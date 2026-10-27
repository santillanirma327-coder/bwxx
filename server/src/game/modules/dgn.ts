/** 龙脉 DgnCtrl / S12601、12604~12609。六个写协议共用持久化事务。 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { Player } from '../player.ts';
import { canAfford, costByDesc, parseDescriptors, type Descriptor } from '../services/rewards.ts';
import { returnEquipItem } from '../services/item.ts';
import { getHeroes, HeroModule } from './hero.ts';
import { pushRoleData } from './role.ts';
import { isHeroReplacing } from './general.ts';
import {storedLinkedIds} from '../services/heroLinkState.ts';
import { dgnPanel, dgnSharing } from '../services/dgnSharing.ts';
import { dgnConst, dgnMaxLevel, dgnSlotCount, dgnView, newDgn, validateDgn, type DgnSave } from '../services/dgnState.ts';

export function getDgn(p:Player):DgnSave{return p.get('dgn',newDgn);}
function integer(v:unknown):number{const n=Number(v);if(!['number','string'].includes(typeof v)||!Number.isSafeInteger(n)||n<1)throw Error('龙脉参数无效');return n;}
function cost(ctx:GameContext,raw:unknown,labels:string[]):Descriptor[]{
  const entries=raw&&typeof raw==='object'?('type' in raw?[raw]:Object.values(raw)):[],ds=parseDescriptors(raw);
  if(!ds.length||ds.length!==entries.length)throw Error('龙脉消耗配置缺失');
  for(const d of ds)if(d.type!=='loss'||!labels.includes(d.label)||!Number.isSafeInteger(Number(d.num))||Number(d.num)<1||
    (d.label==='item'&&!ctx.world.deps.data.record('item_data','get_data',integer(d.base_id))))throw Error('龙脉消耗配置无效');
  return ds;
}
const noShare={share_weapon_status:0,weapon_hero_id:0,weapon_lev:0,all_weapon_lev:0,share_eqm_status:0,eqm_hero_id:0,eqm_color:0,eqm_star:0,reason:0,reason2:0,
  share_seal_lev_status:0,seal_hero_id:0,seal_lev:0,reason3:0,share_destiny_status:0,destiny_hero_id:0,destiny_lev_list:[],reason4:0};
export class DgnModule implements GameModule {
  readonly name='dgn';
  register(reg:ModuleRegistrar):void{reg.on(12601,ctx=>this.pushBase(ctx));for(const cmd of [12604,12605,12606,12607,12608,12609])reg.on(cmd,ctx=>this.mutate(ctx));}
  onEnter(ctx:GameContext):void{if(ctx.session.player&&ctx.session.player.lev>=dgnConst(ctx.world.deps.data,'open_lev'))this.pushBase(ctx);}
  pushBase(ctx:GameContext):void{
    const p=ctx.session.player;if(p)ctx.session.send(12601,dgnPanel(ctx.world.deps.data,p));
  }
  private mutate(ctx:GameContext):void{
    const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);
    session.send=(cmd:number,value:Record<string,unknown>)=>{const payload=structuredClone(value);p.afterCommit(()=>original.send(cmd,payload));};ctx={...ctx,session};
    try{p.commitMutation(()=>{
      const data=ctx.world.deps.data;
      if(p.lev<dgnConst(data,'open_lev'))throw Error(`需要 ${dgnConst(data,'open_lev')} 级开启龙脉`);
      validateDgn(data,p,p.read<DgnSave>('dgn')??newDgn());const reply=this.dispatch(ctx);
      // Default modules created by the role/hero projections must be durable too.
      new HeroModule().pushList(session,false);pushRoleData(session);
      if(ctx.cmd===12608)session.send(ctx.cmd,reply);
      this.pushBase(ctx);
      if(ctx.cmd!==12608)session.send(ctx.cmd,reply);
    });}catch(error){ctx.world.log.error(`龙脉结算失败 rid=${p.rid} cmd=${ctx.cmd}: ${String(error)}`);
      const msg=error instanceof Error&&!/partial SQL|write|database|sqlite/i.test(error.message)?error.message:'龙脉保存失败，请重试';
      original.send(ctx.cmd,{...noShare,res:0,msg,index:Number(ctx.data.index)||0,hero_id:Number(ctx.data.hero_id)||0,dragon_level:p.read<DgnSave>('dgn')?.status===2?p.read<DgnSave>('dgn')!.level:0});}
  }
  private dispatch(ctx:GameContext):Record<string,unknown>{
    const p=ctx.session.player!,data=ctx.world.deps.data,s=getDgn(p),view=dgnView(data,p),cmd=ctx.cmd,now=Math.floor(ctx.world.now());
    if(!Number.isSafeInteger(now)||now<1)throw Error('龙脉时间无效');
    let index=0,hero_id=0;
    if(cmd===12604){
      if(s.status===2)throw Error('龙脉已激活');
      if(p.lev<dgnConst(data,'active_lev'))throw Error(`需要 ${dgnConst(data,'active_lev')} 级才能激活龙脉`);
      const heroes=getHeroes(p).heroes,envoys=view.envoys.map(e=>heroes.find(h=>h.id===e.hero_id)!);
      if(envoys.length!==dgnConst(data,'envoy_num')||envoys.some(h=>h.lev<dgnConst(data,'active_envoy_lev')))throw Error('六名龙脉使者均需达到 330 级');
      const shift=dgnConst(data,'active_slot_add_num');
      s.slots=Object.fromEntries(Object.entries(s.slots).map(([k,v])=>[Number(k)+shift,v]));
      envoys.forEach((h,i)=>{s.slots[i+1]={hero_id:h.id,cd:0,put_lev:1};h.lev=1;h.exp=0;});
      s.status=2;s.level=dgnConst(data,'active_envoy_init_lev_limit');p.markDirty('hero');
    }else if(cmd===12605){
      if(s.status!==2)throw Error('请先激活龙脉');if(s.level>=dgnMaxLevel(data,p))throw Error('觉醒更多不同武将可提高上限');
      const row=data.record<any>('dragon_vein_data','update',s.level),ds=cost(ctx,row?.upgrade_loss,['hero_exp','coin']);
      if(!costByDesc(p,ds))throw Error('武将经验或铜钱不足');s.level++;
    }else{
      index=integer(ctx.data.index);const count=dgnSlotCount(data,s);
      if(cmd===12608){
        if(index!==count+1)throw Error('需要先解锁前面的槽位，不能重复解锁');
        if(s.unlock>=dgnConst(data,'max_unlock_num')-dgnConst(data,'init_slot_num'))throw Error('槽位已全部解锁');
        const row=data.record<any>('dragon_vein_data','slotExtend',s.unlock+1),dragon=cost(ctx,row?.dragon_loss,['item']),gold=cost(ctx,row?.gold_loss,['gold']);
        const payment=canAfford(p,dragon).ok?dragon:gold;if(!costByDesc(p,payment))throw Error('龙魂或元宝不足');s.unlock++;
      }else{
        if(index>count)throw Error('槽位未解锁');const old=s.slots[index];
        if(cmd===12606){
          hero_id=integer(ctx.data.hero_id);const hero=getHeroes(p).heroes.find(h=>h.id===hero_id);if(!hero)throw Error('武将不存在');
          if(data.record<any>('hero_data','heroBase',hero.base_id)?.realm===5||storedLinkedIds(p).has(hero_id))throw Error('魔武将及链接中的武将不能驻留龙脉');
          if(hero.replace_status||isHeroReplacing(p,hero_id))throw Error('请先保存或取消武将置换');
          if(view.envoys.some(e=>e.hero_id===hero_id)||view.slots.some(e=>e.hero_id===hero_id))throw Error('该武将已是使者或已驻留');
          if(view.slots.find(e=>e.index===index)?.hero_id)throw Error('槽位已有武将');if((view.slots.find(e=>e.index===index)?.cd??0)>now)throw Error('槽位冷却中');
          if(s.status!==2||index>dgnConst(data,'envoy_num')){
            const gear=hero.eqm_list??[],bag=p.read<{items:{id:number}[]}>('bag')?.items??[];
            if(new Set(gear.map(e=>e.id)).size!==gear.length||gear.some(e=>!Number.isSafeInteger(e.id)||e.id<=0||bag.some(b=>b.id===e.id)||
              getHeroes(p).heroes.some(h=>h.id!==hero_id&&h.eqm_list?.some(w=>w.id===e.id))))throw Error('装备实例重复，请检查后重试');
            for(const e of hero.eqm_list??[])returnEquipItem(p,e,e.bind??1);hero.eqm_list=[];p.markDirty('hero');
          }
          s.slots[index]={hero_id,cd:0,put_lev:hero.lev};
        }else if(cmd===12607){
          if(!view.slots.find(e=>e.index===index)?.hero_id)throw Error('槽位没有驻留武将');
          s.slots[index]={hero_id:0,cd:now+dgnConst(data,'cancel_cd'),put_lev:0};
        }else{
          const left=old?old.cd-now:0;if(!old||old.hero_id||left<=0)throw Error('槽位不在冷却中');
          const rows=data.records<any>('dragon_vein_data','cdLoss').filter(r=>Number(r.left_low)<=left&&left<=Number(r.left_up));
          if(rows.length!==1)throw Error('龙脉冷却价格配置缺失');
          if(!costByDesc(p,cost(ctx,rows[0].loss,['gold'])))throw Error('元宝不足');s.slots[index]={hero_id:0,cd:0,put_lev:0};
        }
      }
    }
    p.markDirty('dgn');
    return {...dgnSharing(data,p).panel,res:1,msg:'',index,hero_id,dragon_level:s.level};
  }
}
