import type { GameContext,GameModule,ModuleRegistrar } from '../types.ts';
import type { Player } from '../player.ts';
import { NProto } from '../../protocol/consts.ts';
import { canAfford,costByDesc,parseDescriptors,pushGainPopup } from '../services/rewards.ts';
import { addByLabel } from '../services/wallet.ts';
import { vipLevel } from './recharge.ts';
import { previewPlayer } from '../services/previewPlayer.ts';

interface TaxUse { at:number; used:number }
export interface TaxSave { buckets:Record<string,TaxUse> }
export function taxSave(player:Player):TaxSave {
  return player.get<TaxSave>('tax',()=>({buckets:{}}));
}
interface TaxConfig {type:number;hour:string;add_times:number;activity_add:number;loss:unknown}
function hours(config:TaxConfig):number[]{
  const values=String(config.hour).split(',').map(Number);
  if(!values.length||values.some(h=>!Number.isSafeInteger(h)||h<0||h>23))throw Error('征收刷新配置无效');
  return [...new Set(values)].sort((a,b)=>a-b);
}
function bucket(now:number,config:TaxConfig):{at:number;next:number}{
  const hs=hours(config),day=Math.floor((now+28800)/86400)*86400-28800;
  const points=[...hs.map(h=>day-86400+h*3600),...hs.map(h=>day+h*3600),...hs.map(h=>day+86400+h*3600)];
  return {at:points.filter(t=>t<=now).at(-1)!,next:points.find(t=>t>now)!};
}
function configs(ctx:GameContext):TaxConfig[]{
  return ctx.world.deps.data.records<TaxConfig>('tax_data','1').filter(row=>
    [1,2,3].includes(row.type)&&Number.isSafeInteger(row.add_times)&&row.add_times>=0&&row.add_times<=127);
}
function status(ctx:GameContext,row:TaxConfig):{at:number;next:number;left:number;used:number;invalid?:boolean}{
  const saved=ctx.session.player!.read<TaxSave>('tax')?.buckets?.[row.type],current=bucket(ctx.world.now(),row);
  if(saved!==undefined&&(!saved||!Number.isSafeInteger(saved.at)||saved.at<0||saved.at>0xffffffff||
    !Number.isSafeInteger(saved.used)||saved.used<0))
    return {...current,left:0,used:0,invalid:true};
  const at=Math.max(current.at,saved?.at??0),used=saved&&saved.at>=current.at?saved.used:0;
  return {at,next:bucket(at,row).next,left:Math.max(0,row.add_times-used),used};
}
export class TaxModule implements GameModule {
  readonly name='tax';
  register(reg:ModuleRegistrar):void {
    reg.on(NProto.S30701,ctx=>this.info(ctx));
    reg.on(NProto.S30702,ctx=>this.claim(ctx));
  }
  private info(ctx:GameContext):void{
    if(!ctx.session.player)return;
    // The native client dereferences getCfg(type); never advertise a tier missing at this level.
    const available=ctx.world.deps.data.records<{type:number;level_lower:number;level_upper:number}>('tax_data','2');
    const rows=configs(ctx).filter(row=>available.some(r=>r.type===row.type&&ctx.session.player!.lev>=r.level_lower&&ctx.session.player!.lev<=r.level_upper));
    const states=rows.map(row=>({type:row.type,...status(ctx,row)}));
    ctx.session.send(NProto.R30701,{tax_list:states.map(s=>({type:s.type,left_times:s.left})),
      left_refresh_time:states.length?Math.min(...states.map(s=>s.next)):0});
  }
  private claim(ctx:GameContext):void{
    const p=ctx.session.player;if(!p)return;
    const type=Number(ctx.data.type),row=configs(ctx).find(r=>r.type===type);
    const reply=(res:number,msg:string)=>ctx.session.send(NProto.R30702,{res,msg,type,left_times:row?status(ctx,row).left:0});
    if(!Number.isSafeInteger(type)||!row)return reply(0,'征收类型不存在');
    const current=status(ctx,row);
    if(current.invalid)return reply(0,'征收次数存档无效，请联系管理员');
    if(current.left<=0)return reply(0,'本时段征收次数已用完');
    const rewards=ctx.world.deps.data.records<{type:number;level_lower:number;level_upper:number;award:unknown}>('tax_data','2')
      .filter(r=>r.type===type&&p.lev>=r.level_lower&&p.lev<=r.level_upper);
    if(rewards.length!==1)return reply(0,'征收等级奖励配置缺失');
    const ds=parseDescriptors(rewards[0].award);
    if(!ds.length||ds.some(d=>d.type!=='gain'||d.label!=='coin'||!Number.isSafeInteger(Number(d.num))||Number(d.num)<=0))
      return reply(0,'征收奖励配置无效');
    // Highest unlocked VIP tier is the total bonus; lower tier values are not added again.
    const bonus=ctx.world.deps.data.records<{type:string;lev:number;value:number}>('vip_data','2')
      .filter(r=>r.type==='goldpointing_pro'&&r.lev<=vipLevel(p)).sort((a,b)=>b.lev-a.lev)[0]?.value??0;
    const coin=Math.floor(ds.reduce((n,d)=>n+Number(d.num),0)*(10000+bonus)/10000);
    if(!Number.isSafeInteger(coin)||coin<=0||coin>0x7fffffff)return reply(0,'征收奖励配置无效');
    const balance=p.read<{res?:Record<string,unknown>}>('wallet')?.res?.['-2']??0;
    if(typeof balance!=='number'||!Number.isSafeInteger(balance)||balance<0||balance>0xffffffff-coin)
      return reply(0,'铜钱余额异常或超过上限，无法征收');
    if(type===1&&parseDescriptors(row.loss).length)return reply(0,'免费征收配置无效');
    if(type!==1&&!parseDescriptors(row.loss).some(d=>d.type==='loss'&&Number(d.num)>0))return reply(0,'征收费用配置缺失');
    if(!canAfford(previewPlayer(p),row.loss).ok)return reply(0,'征收所需资源不足');
    try{
      p.commitMutation(()=>{
        if(!costByDesc(p,row.loss)||!addByLabel(p,'coin',coin))throw Error('征收资源结算失败');
        taxSave(p).buckets[type]={at:current.at,used:current.used+1};p.markDirty('tax');
      });
    }catch(error){ctx.world.log.error('征收保存失败: '+String(error));return reply(0,'征收保存失败，请重试');}
    reply(1,'');pushGainPopup(ctx.session,{items:[],assets:[{label:'coin',num:coin}]});
  }
}
