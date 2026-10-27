import {readFileSync} from 'node:fs';
import type {GameContext, GameModule, ModuleRegistrar} from '../types.ts';
import type {HeroSave, EquipEntry} from './hero.ts';
import type {BagSave} from './initialSave.ts';

const policy = JSON.parse(readFileSync(new URL('../../../data/local-gameplay/equipment-share.json',import.meta.url),'utf8'));
if (![policy.keepSeconds,policy.cooldownSeconds].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error('Invalid equipment share policy');
const lists = [[3,'eqm_list'],[5,'jinnang_list'],[11,'weapon_list'],[22,'seal_list'],[25,'jade_list']] as const;
const tags: Record<number,string> = {3:'equip_show',5:'spSilk_show',11:'magical_show',22:'seal_show',25:'jade_show'};
const positiveInt = (n:unknown,max=0x7fffffff): n is number => typeof n==='number'&&Number.isInteger(n)&&n>0&&n<=max;
export const equipmentTokenPattern = /\{(equip_show|spSilk_show|magical_show|seal_show|jade_show),([1-9]\d*),([1-9]\d*),([^,{}]+),([1-9]\d*),([1-9]\d*)\}/g;
export const hasEquipmentCacheToken = (msg:string) => /\{(?:magical_show|spSilk_show|seal_show),|\{(?:equip_show|jade_show),[^{}]*,[^{}]*,/.test(msg);

/** A saved physical item may have one worn reference. Display-only loans never establish ownership. */
function ownedEntries(ctx:GameContext,includeBag=false) {
  const p=ctx.session.player!,heroes=p.read<HeroSave>('hero')?.heroes??[],bag=p.read<BagSave>('bag')?.items??[];
  if (!Array.isArray(heroes)||!Array.isArray(bag)) throw Error('物品存档无效');
  const entries: {hero_id:number;group:number;id:number;base_id:number;exattr:NonNullable<EquipEntry['exattr']>}[]=[];
  const seenHeroes=new Set<number>(),seenItems=new Set<number>();
  for(const hero of heroes){
    if(!positiveInt(hero.id)||seenHeroes.has(hero.id))throw Error('武将编号冲突');
    seenHeroes.add(hero.id);
    for(const [group,key] of lists){
      if(!Array.isArray(hero[key]))throw Error('装备列表无效');
      for(const item of hero[key]){
        if(!positiveInt(item.id)||!positiveInt(item.base_id)||seenItems.has(item.id))throw Error('装备实例无效或重复');
        seenItems.add(item.id);
        const cfg=ctx.world.deps.data.record<{group:number}>('item_data','get_data',item.base_id);
        if(Number(cfg?.group)!==group)throw Error('装备类型无效');
        const mirrors=bag.filter(i=>i.id===item.id);
        // Weapons intentionally stay in the bag. Other equipment is moved out of it.
        if(mirrors.length>(group===11?1:0)||mirrors.some(i=>i.base_id!==item.base_id||i.num!==1))throw Error('装备归属冲突');
        const source=group===11&&mirrors.length?mirrors[0]:item;
        const exattr=structuredClone(source.exattr??[]);
        if(!Array.isArray(exattr)||exattr.length>32767||exattr.some(e=>!e||!Number.isInteger(e.type)||e.type< -32768||e.type>32767||![e.target,e.value].every(v=>Number.isInteger(v)&&v>=-2147483648&&v<=2147483647)||typeof e.desc!=='string'))throw Error('装备属性无效');
        if(group===11){
          const lev=source.lev??exattr.find(e=>e.type===2)?.value??0;
          if(!Number.isInteger(lev)||lev<0||lev>2147483647)throw Error('神兵等级无效');
          const old=exattr.find(e=>e.type===2);
          if(old)old.value=lev;else exattr.push({type:2,target:0,value:lev,desc:''});
        }
        entries.push({hero_id:hero.id,group,id:item.id,base_id:item.base_id,exattr});
      }
    }
  }
  if(includeBag){
    const bagIds=new Set<number>();
    for(const item of bag){
      if(!positiveInt(item.id)||bagIds.has(item.id))throw Error('背包编号冲突');
      bagIds.add(item.id);
      if(seenItems.has(item.id))continue;
      const cfg=ctx.world.deps.data.record<{group:number}>('item_data','get_data',item.base_id),group=Number(cfg?.group);
      if(!lists.some(([g])=>g===group))continue;
      if(!positiveInt(item.num)||!positiveInt(item.base_id))throw Error('背包物品无效');
      const exattr=structuredClone(item.exattr??[]);
      if(!Array.isArray(exattr)||exattr.length>32767||exattr.some(e=>!e||!Number.isInteger(e.type)||e.type< -32768||e.type>32767||![e.target,e.value].every(v=>Number.isInteger(v)&&v>=-2147483648&&v<=2147483647)||typeof e.desc!=='string'))throw Error('装备属性无效');
      if(group===11){
        const lev=item.lev??exattr.find(e=>e.type===2)?.value??0;
        if(!Number.isInteger(lev)||lev<0||lev>2147483647)throw Error('神兵等级无效');
        const old=exattr.find(e=>e.type===2);if(old)old.value=lev;else exattr.push({type:2,target:0,value:lev,desc:''});
      }
      entries.push({hero_id:0,group,id:item.id,base_id:item.base_id,exattr});
    }
  }
  return entries;
}

export function findEquipmentShare(ctx:GameContext,id:unknown){
  const p=ctx.session.player;
  if(!p||!positiveInt(id,0xffffffff))return undefined;
  const share=ctx.world.deps.repo.getEquipmentShare(p.row.zone_id,ctx.world.deps.config.platform,id,ctx.world.now());
  if(!share)return undefined;
  const m=share.message;
  if(!m)return share.rid===p.rid?share:undefined;
  if(m.channel===4&&(!m._guildId||m._guildId!==p.row.guild_id))return undefined;
  if(m.channel===16&&m._realm!==p.row.realm)return undefined;
  return share;
}

/** Returns the one owned cache token; surrounding ordinary text is allowed by the native composer. */
export function equipmentPublication(ctx:GameContext,msg:string){
  const tokens=[...msg.matchAll(equipmentTokenPattern)];
  if(tokens.length!==1)throw Error('分享标签无效');
  const token=tokens[0],id=Number(token[6]),share=findEquipmentShare(ctx,id),s=share?.snapshot;
  if(!share||share.rid!==ctx.session.player!.rid||share.message||tags[s!.group]!==token[1]||s!.id!==Number(token[2])||s!.base_id!==Number(token[3])||token[4]!==ctx.world.deps.config.platform||Number(token[5])!==ctx.session.player!.row.zone_id)throw Error('分享不存在或无权发送');
  // Reject a second malformed cached tag too, while preserving short config-only tags.
  const rest=msg.replace(token[0],'');
  if(/\{(?:equip_show|spSilk_show|magical_show|seal_show|jade_show),[^{}]*,[^{}]*,[^{}]*\}/.test(rest))throw Error('分享标签重复');
  return id;
}

export class EquipmentShareModule implements GameModule {
  readonly name='equipmentShare';
  register(reg:ModuleRegistrar):void{
    reg.on(10415,ctx=>{if(!ctx.session.player)return;try{ctx.session.send(10415,{eqm_list:ownedEntries(ctx)});}catch{ctx.session.send(10415,{eqm_list:[]});}});
    reg.on(10416,ctx=>this.create(ctx));
    reg.on(10417,ctx=>this.query(ctx));
  }
  private create(ctx:GameContext):void{
    const p=ctx.session.player;if(!p)return;
    try{
      if(!(ctx.data.hero_id===0||positiveInt(ctx.data.hero_id))||!positiveInt(ctx.data.id)||!lists.some(([g])=>g===ctx.data.group))throw Error('分享参数无效');
      const item=ownedEntries(ctx,true).find(e=>e.hero_id===ctx.data.hero_id&&e.group===ctx.data.group&&e.id===ctx.data.id);
      if(!item)throw Error('所选位置没有此物品');
      const {hero_id,...snapshot}=item;
      const cache_id=ctx.world.deps.repo.createEquipmentShare({zoneId:p.row.zone_id,platform:ctx.world.deps.config.platform,rid:p.rid,snapshot,now:ctx.world.now(),...policy});
      ctx.session.send(10416,{res:1,msg:'',base_id:item.base_id,platform:ctx.world.deps.config.platform,zone_id:p.row.zone_id,id:item.id,cache_id});
    }catch(e){ctx.session.send(10416,{res:0,msg:e instanceof Error?e.message:'分享失败',base_id:0,platform:ctx.world.deps.config.platform,zone_id:p.row.zone_id,id:0,cache_id:0});}
  }
  private query(ctx:GameContext):void{
    const p=ctx.session.player;if(!p)return;
    try{
      if(ctx.data.platform!==ctx.world.deps.config.platform||ctx.data.zone_id!==p.row.zone_id)throw Error('分享不属于当前区服');
      const share=findEquipmentShare(ctx,ctx.data.query_id);
      if(!share)throw Error('分享不存在、已过期或无权查看');
      ctx.session.send(10417,{res:1,msg:'',...share.snapshot});
    }catch(e){ctx.session.send(10417,{res:0,msg:e instanceof Error?e.message:'查看分享失败',group:0,id:0,base_id:0,exattr:[]});}
  }
}
