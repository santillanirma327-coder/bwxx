import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {heroLinkCreatePlan,heroLinkRemovePlan,HeroLinkError,HERO_LINK_UNLINK_GOLD} from '../services/heroLinkEconomy.ts';
import {HeroModule} from './hero.ts';
import {BagModule,StorageType,BAG_VOLUME} from './bag.ts';
import {pushRoleData} from './role.ts';
import {returnEquipItem,addEquipItem} from '../services/item.ts';
import {costRes} from '../services/wallet.ts';
import {RES_ATTR} from '../services/attrs.ts';
export class HeroLinkModule implements GameModule{
 readonly name='heroLink';register(reg:ModuleRegistrar){reg.on(20080,ctx=>this.mutate(ctx));reg.on(20081,ctx=>this.mutate(ctx));}
 private mutate(ctx:GameContext){const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);session.send=(cmd:number,value:Record<string,unknown>)=>{const copy=structuredClone(value);p.afterCommit(()=>original.send(cmd,copy));};ctx={...ctx,session};
  const echo=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=0x7fffffff?v:0;
  try{p.commitMutation(()=>{
   if(ctx.cmd===20080){const q=heroLinkCreatePlan(ctx);for(const e of q.returns)returnEquipItem(p,e,e.bind??1);q.avatar.eqm_list=[];q.avatar.weapon_list=[];q.avatar.seal_list=[];q.avatar.link_id=q.donor.id;q.donor.link_id=q.avatar.id;
   }else{const q=heroLinkRemovePlan(ctx);if(!costRes(p,RES_ATTR.gold,HERO_LINK_UNLINK_GOLD))throw new HeroLinkError('解除羁绊链接需要100元宝');for(const e of q.returns)returnEquipItem(p,e,e.bind??1);for(const bid of q.soulItems){const items=p.read<any>('bag').items,clean=items.find((i:any)=>i.base_id===bid&&i.bind===1&&!i.lev&&(!i.exattr||Array.isArray(i.exattr)&&!i.exattr.length));if(clean){clean.num++;p.markDirty('bag');}else addEquipItem(p,bid,[],0,1);}
    for(const key of ['eqm_list','weapon_list','seal_list','jinnang_list','jade_list','horse_list','dragon_eqm_list','dragon_seal_list','soul_list']as const)q.avatar[key]=[];
    q.avatar.tactics_list=(q.avatar.tactics_list??[]).map(slot=>({...slot,base_id:0}));
    q.avatar.lev=1;q.avatar.exp=0;q.avatar.star=5;q.avatar.stage=0;q.avatar.wake_lev=0;q.avatar.rune_id=0;q.avatar.link_id=0;q.donor.link_id=0;
    const tactics=p.read<any>('tactics'),wear=tactics?.wear?.[String(q.avatar.id)];if(wear){for(const pos of Object.keys(wear))wear[pos]=0;p.markDirty('tactics');}
   }
   p.markDirty('hero');const bag=p.read<any>('bag');if(!bag||bag.items.length+BAG_VOLUME>32767||!Number.isSafeInteger(bag.next_id)||bag.next_id>0x7fffffff||bag.items.some((i:any)=>!Number.isSafeInteger(i.num)||i.num<1||i.num>0x7fffffff))throw new HeroLinkError('自身装备退回超出背包上限');
   new HeroModule().pushList(session);pushRoleData(session);session.send(17000,new BagModule().payload(p,StorageType.backpack));
   if(ctx.cmd===20081){const owned=p.read<any>('rune')?.runes??[],heroes=p.read<any>('hero').heroes;session.send(20901,{rune_list:owned.map((base_id:number)=>({base_id,hero_id:heroes.find((h:any)=>h.rune_id===base_id)?.id??0}))});}
   session.send(ctx.cmd,{res:1,msg:'',hero_id:echo(ctx.data.hero_id),...(ctx.cmd===20080?{link_hero_id:echo(ctx.data.link_hero_id)}:{})});
  });}catch(error){ctx.world.log.error('羁绊链接结算失败 rid='+p.rid+': '+String(error));original.send(ctx.cmd,{res:0,msg:error instanceof HeroLinkError?error.message:'羁绊链接保存失败，请重试',hero_id:echo(ctx.data.hero_id),...(ctx.cmd===20080?{link_hero_id:echo(ctx.data.link_hero_id)}:{})});}
 }
}
