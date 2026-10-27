import type {GameContext} from '../types.ts';
import type {Player} from '../player.ts';
import type {HeroEntity,HeroSave} from '../modules/hero.ts';
import {HeroModule} from '../modules/hero.ts';
import {pushRoleData} from '../modules/role.ts';
import {BagModule,StorageType,BAG_VOLUME} from '../modules/bag.ts';
import {dgnEffectiveHero,dgnResidentIds} from './dgnState.ts';
import {heroLinkPeer,storedLinkedIds} from './heroLinkState.ts';
import {storedHeroTeams} from './heroLinkEconomy.ts';
import {parseDescriptors,type Descriptor} from './rewards.ts';
import {removeItemById} from './item.ts';

class SoulError extends Error{}
function integer(v:unknown,min=0,max=0x7fffffff):number{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw new SoulError('英魂参数或存档无效');return v;}
const gearKeys=['eqm_list','weapon_list','seal_list','jinnang_list','jade_list','horse_list']as const;
function inventory(p:Player){
 const bag=p.read<any>('bag');if(!bag||!Array.isArray(bag.items))throw new SoulError('英魂背包存档无效');const ids=new Set<number>();let max=0;
 for(const i of bag.items){integer(i.id,1);integer(i.base_id,1);integer(i.num,1);integer(i.bind,0,1);if(ids.has(i.id))throw new SoulError('背包实例重复');ids.add(i.id);max=Math.max(max,i.id);}
 for(const h of p.read<HeroSave>('hero')!.heroes)for(const key of gearKeys)for(const e of h[key]??[])max=Math.max(max,integer(e.id,1));
 if(integer(bag.next_id,1)<=max||bag.items.length+BAG_VOLUME>32767)throw new SoulError('装备序号冲突或背包已满');
 for(const n of Object.values(p.read<any>('wallet')?.res??{}))integer(n,0,0xffffffff);
 return bag;
}
function descriptors(ctx:GameContext,raw:unknown,type:string,empty=false):Descriptor[]{
 if(raw===''||raw===undefined||raw===null){if(empty)return[];throw new SoulError('英魂费用或返还配置缺失');}
 const entries=Array.isArray(raw)?raw:typeof raw==='object'?('type'in raw?[raw]:Object.values(raw)):[],rows=parseDescriptors(raw);
 if(!rows.length||entries.length!==rows.length)throw new SoulError('英魂费用或返还配置无效');
 for(const r of rows){if(r.type!==type||!['item','coin','hero_exp','gold'].includes(r.label))throw new SoulError('英魂费用或返还类型无效');integer(r.num,type==='loss'?1:0,type==='loss'&&r.label==='item'?0x7fffffff:0xffffffff);if(r.label==='item'&&!ctx.world.deps.data.record('item_data','get_data',integer(r.base_id,1)))throw new SoulError('原道具配置缺失');}
 return rows;
}
function pay(ctx:GameContext,fees:Descriptor[]){
 const p=ctx.session.player!,bag=inventory(p),needs=new Map<number,number>();
 for(const r of fees){if(r.label!=='item')throw new SoulError('原英魂消耗必须为游魂道具');const id=integer(r.base_id,1),n=(needs.get(id)??0)+integer(r.num,1);integer(n,1);needs.set(id,n);}
 const selected:{id:number;num:number}[]=[];
 for(const [base,count]of needs){let left=count;for(const i of bag.items.filter((i:any)=>i.base_id===base&&!i.lev&&(!i.exattr||Array.isArray(i.exattr)&&!i.exattr.length)).sort((a:any,b:any)=>b.bind-a.bind||a.id-b.id)){const num=Math.min(left,i.num);if(num){selected.push({id:i.id,num});left-=num;}if(!left)break;}if(left)throw new SoulError('英魂升级或激活所需游魂不足');}
 for(const s of selected)if(!removeItemById(p,s.id,s.num))throw new SoulError('游魂扣除失败');
}
function materialChecks(ctx:GameContext,source:HeroEntity,raw:unknown,count:number){
 const p=ctx.session.player!,data=ctx.world.deps.data;
 if(!count){if(raw!==undefined&&(!Array.isArray(raw)||raw.length))throw new SoulError('此等级无需武将材料');return;}
 if(!Array.isArray(raw)||raw.length!==1||!Array.isArray(raw[0]?.ids)||raw[0].ids.length!==count||!Array.isArray(raw[0].item_ids)||raw[0].item_ids.length)throw new SoulError('请选择原数量的同名五星武将');
 const all=p.read<HeroSave>('hero')!.heroes,ids=new Set<number>(),protectedIds=new Set([...storedLinkedIds(p),...dgnResidentIds(p),...storedHeroTeams(p).flat(),...Object.values<number>(p.read<any>('help')?.sel??{}),...Object.values<number[]>(p.read<any>('help')?.dispatched??{}).flat()]);
 for(const v of raw[0].ids){const id=integer(v?.id,1),h=all.find(h=>h.id===id);if(!h||id===source.id||ids.has(id)||h.base_id!==source.base_id||h.star!==5||h.wake_lev||h.lock_status||h.replace_status||p.read<any>('general')?.pending?.[id]!==undefined||protectedIds.has(id))throw new SoulError('材料武将不符、重复、已保护或正在使用');ids.add(id);
  const base=data.record<any>('hero_data','heroBase',h.base_id),lev=data.record<any>('hero_data','lev',base.career*10000+integer(h.lev,1)),stage=data.records<any>('hero_data','careerstage').find(r=>r.career===base.career&&r.stage===integer(h.stage));if(!lev||!stage)throw new SoulError('材料武将培养返还配置缺失');descriptors(ctx,lev.return,'gain',h.lev===1);descriptors(ctx,stage.return,'gain',h.stage===0);
  for(const e of h.eqm_list){if(!data.record('item_data','get_data',e.base_id)||p.read<any>('bag').items.some((i:any)=>i.id===e.id)||all.reduce((n,h)=>n+gearKeys.reduce((n,k)=>n+(h[k]??[]).filter(i=>i.id===e.id).length,0),0)!==1)throw new SoulError('材料装备引用冲突，不能重复返还');}
 }
}
function settle(ctx:GameContext){
 const p=ctx.session.player!,data=ctx.world.deps.data,heroes=p.read<HeroSave>('hero')?.heroes;if(!Array.isArray(heroes)||new Set(heroes.map(h=>h.id)).size!==heroes.length)throw new SoulError('武将存档缺失或重复');for(const h of heroes)integer(h.id,1);
 const id=integer(ctx.data.hero_id,1),hero=heroes.find(h=>h.id===id);if(!hero)throw new SoulError('武将不存在');const base=data.record<any>('hero_data','heroBase',hero.base_id),soul=data.record<any>('hero_brave_soul_data','soul_data',hero.base_id),info=data.sheet<any>('hero_brave_soul_data','soul_info');if(!base||soul?.is_open!==1)throw new SoulError('该武将未开放英魂');
 const c=(key:string)=>integer(info[key]?.val,1),effective=dgnEffectiveHero(data,p,hero),current=integer(hero.brave_soul_lev??0,0,35),status=integer(hero.brave_soul_status??0,0,1);
 if(p.lev<c('unlock_role_lev')||effective.star<c('active_star')||effective.wake_lev<c('active_wake_lev')||base.realm===5&&!heroLinkPeer(data,p,id))throw new SoulError('需达到原主角等级、十星及觉醒条件；魔武将请先链接');
 if(hero.replace_status||p.read<any>('general')?.pending?.[id]!==undefined)throw new SoulError('请先保存或取消武将置换');inventory(p);
 const module=new HeroModule(),out={removed:[]as number[]};
 if(ctx.cmd===20090){if(status||current)throw new SoulError('英魂已激活或已有培养记录');pay(ctx,descriptors(ctx,soul.loss,'loss'));hero.brave_soul_status=1;hero.brave_soul_lev=0;}
 else{
  if(status!==1)throw new SoulError('英魂还未激活');const row=data.record<any>('hero_brave_soul_data','soul_str',base.career*1000+current),next=data.record<any>('hero_brave_soul_data','soul_str',base.career*1000+current+1);if(current>=35||!row||!next||row.lev!==current||next.lev!==current+1||row.career!==base.career||next.career!==base.career)throw new SoulError('英魂已满级或原升级配置缺失');
  if(current>=c('threshold_lev')&&effective.star<c('threshold_star'))throw new SoulError('英魂30级后需达到15星');const count=integer(row.loss_hero_num,0,2),fees=descriptors(ctx,row.loss,'loss',count>0);materialChecks(ctx,hero,ctx.data.loss_list,count);pay(ctx,fees);
  if(count&&!module.consumeBraveSoulMaterials(p,ctx.data.loss_list,hero,count,data,out))throw new SoulError('材料武将有特殊培养或不满足原材料规则');hero.brave_soul_lev=current+1;
 }
 p.markDirty('hero');inventory(p);
 if(out.removed.length)ctx.session.send(20003,{ids:out.removed.map(id=>({id}))});module.pushList(ctx.session);pushRoleData(ctx.session);ctx.session.send(17000,new BagModule().payload(p,StorageType.backpack));ctx.session.send(ctx.cmd,{res:1,msg:'',hero_id:id,...(ctx.cmd===20090?{brave_soul_status:1}:{brave_soul_lev:hero.brave_soul_lev})});p.afterCommit(()=>ctx.world.invalidateRank?.());
}
export function mutateBraveSoul(ctx:GameContext){
 const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);session.send=(cmd:number,v:Record<string,unknown>)=>{const value=structuredClone(v);p.afterCommit(()=>original.send(cmd,value));};
 try{p.commitMutation(()=>settle({...ctx,session}));}catch(error){ctx.world.log.error('英魂结算失败 rid='+p.rid+': '+String(error));const id=typeof ctx.data.hero_id==='number'&&Number.isSafeInteger(ctx.data.hero_id)&&ctx.data.hero_id>0&&ctx.data.hero_id<=0x7fffffff?ctx.data.hero_id:0,h=p.read<HeroSave>('hero')?.heroes.find(h=>h.id===id);original.send(ctx.cmd,{res:0,msg:error instanceof SoulError?error.message:'英魂保存失败，请重试',hero_id:id,...(ctx.cmd===20090?{brave_soul_status:h?.brave_soul_status===1?1:0}:{brave_soul_lev:Number.isSafeInteger(h?.brave_soul_lev)&&h!.brave_soul_lev!>=0&&h!.brave_soul_lev!<=35?h!.brave_soul_lev:0})});}
}
