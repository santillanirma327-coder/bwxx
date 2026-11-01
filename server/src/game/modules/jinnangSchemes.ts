import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {HeroModule} from './hero.ts';
import {BagModule,StorageType} from './bag.ts';
import {pushRoleData} from './role.ts';
import {costRes} from '../services/wallet.ts';
import {RES_ATTR} from '../services/attrs.ts';
import {notifyBagChange} from '../services/item.ts';
import {markSystemDirty} from '../services/systemSync.ts';
import {previewPlayer} from '../services/previewPlayer.ts';
import {createHeroRosterProjection} from '../services/heroRosterProjection.ts';
import {schemeQueryPlayer,assertSchemeWriteState} from '../services/jinnangSchemeState.ts';
import {SCHEME_LOCAL,SchemeError,schemeInt,schemeName,schemeState,schemeBounds,schemeInventory,schemeHero,schemeNormal,schemeList,schemeCandidates,schemeRequestedSlots,schemeEquipPlan,schemeAutoSlots,type JinnangScheme} from '../services/jinnangSchemes.ts';

/** Native 12902 is push-only. Presets reference real items and never grant copies. */
export class JinnangSchemesModule implements GameModule{
 readonly name='jinnangSchemes';
 register(reg:ModuleRegistrar):void{reg.on(12901,c=>this.list(c));reg.on(12907,c=>this.candidates(c));for(const cmd of [12903,12904,12905,12906,12908,12909,12910,12911])reg.on(cmd,c=>this.mutate(c));}
 private list(c:GameContext):void{const p=c.session.player;if(!p)return;try{c.session.send(12901,schemeList(c.world.deps.data,schemeQueryPlayer(c)));}catch(error){c.world.log.error('锦囊方案查询失败: '+String(error));c.session.send(12901,{limit:0,next_cost:0,scheme_list:[]});}}
 private candidates(c:GameContext):void{const p=c.session.player;if(!p)return;try{c.session.send(12907,{jinnang_list:schemeCandidates(c.world.deps.data,schemeQueryPlayer(c),c.data.hero_id)});}catch(error){c.world.log.error('锦囊方案候选查询失败: '+String(error));c.session.send(12907,{jinnang_list:[]});}}
 private mutate(c:GameContext):void{
  const p=c.session.player;if(!p)return;const original=c.session,session=Object.create(original);session.send=(cmd:number,v:Record<string,unknown>)=>{const copy=structuredClone(v);p.afterCommit(()=>original.send(cmd,copy));};
  try{assertSchemeWriteState(c);p.commitMutation(()=>{
   const data=c.world.deps.data,save=structuredClone(schemeState(data,p)),inv=schemeInventory(data,p);let id=0,gearChanged=false,stateChanged=false;
   const row=()=>{id=schemeInt(c.data.scheme_id);const s=save.schemes.find(s=>s.id===id);if(!s)throw new SchemeError('方案不存在，请刷新');return s;};
   const create=(name:unknown,slots:JinnangScheme['slots'],edit=0)=>{const title=schemeName(name);if(!slots.length)throw new SchemeError('方案内锦囊不能为空');if(!edit&&save.schemes.length>=save.limit)throw new SchemeError('方案数量已达上限，请删除或扩展方案后再试');id=edit||schemeInt(save.nextId);if(!edit){if(id===0x7fffffff)throw new SchemeError('方案编号已满');save.nextId++;}const time=new Date((c.world.now()+8*3600)*1000).toISOString().replace('T',' ').slice(0,19),s={id,name:title,time,slots};if(edit)save.schemes[save.schemes.findIndex(r=>r.id===id)]=s;else save.schemes.push(s);stateChanged=true;};
   if(c.cmd===12903){const edit=schemeInt(c.data.scheme_id,0);if(edit)row();create(c.data.name,schemeRequestedSlots(data,p,c.data.jinnang_list,inv),edit);}
   else if(c.cmd===12904){const hero=schemeHero(inv,c.data.hero_id),raw=hero.jinnang_list.filter(e=>schemeNormal(data,{entry:e,hero,pos:e.pos})).map(e=>({id:e.id,pos:e.pos,src_hero_id:hero.id,src_pos:e.pos}));create(c.data.name,schemeRequestedSlots(data,p,raw,inv));}
   else if(c.cmd===12905){row();save.schemes=save.schemes.filter(s=>s.id!==id);stateChanged=true;}
   else if(c.cmd===12910){row().name=schemeName(c.data.name);stateChanged=true;}
   else if(c.cmd===12909){if(save.limit>=schemeBounds(data).max)throw new SchemeError('方案可扩展数量已达上限');const gold=p.read<{res:Record<string,number>}>('wallet')?.res?.[String(RES_ATTR.gold)]??0;if(!Number.isSafeInteger(gold)||gold<SCHEME_LOCAL.expandGold||gold>0xffffffff||!costRes(p,RES_ATTR.gold,SCHEME_LOCAL.expandGold))throw new SchemeError('元宝不足');save.limit++;stateChanged=true;}
   else{
    const hero=schemeHero(inv,c.data.hero_id),scheme=c.cmd===12906?row():undefined,slots=scheme?.slots??(c.cmd===12911?schemeAutoSlots(data,p,hero.id):[]);
    if(c.cmd===12908&&!hero.jinnang_list.length)throw new SchemeError('该武将没有可卸下的锦囊');
    let plan;try{plan=schemeEquipPlan(data,p,hero.id,slots,c.cmd===12908);}catch(error){throw new SchemeError((error as Error).message);}
    if(scheme){scheme.slots=plan.slots;stateChanged=true;}
    p.set('hero',plan.roster);p.set('bag',plan.bag);gearChanged=true;
   }
   if(stateChanged)p.set('jinnangSchemes',save);
   const view=previewPlayer(p),snapshotSession=Object.create(session);snapshotSession.player=view;
   if(gearChanged){const module=new HeroModule(),projection=createHeroRosterProjection(data,view);session.send(20002,{flag:1,list:planHeroes(view).map(h=>module.heroToProto(h,data,view,projection))});session.send(17000,new BagModule().payload(view,StorageType.backpack));p.afterCommit(()=>{notifyBagChange(p);markSystemDirty(p,'hero');c.world.invalidateRank?.();});}
   if(gearChanged||c.cmd===12909)pushRoleData(snapshotSession);
   // Full snapshot before ack: the native success callbacks may immediately query again.
   session.send(12901,schemeList(data,view));session.send(c.cmd,{res:1,msg:'',...([12903,12905,12906].includes(c.cmd)?{scheme_id:id}:{})});
  });}catch(error){c.world.log.error('锦囊配装结算失败 rid='+p.rid+' cmd='+c.cmd+': '+String(error));original.send(c.cmd,{res:0,msg:error instanceof SchemeError?error.message:'锦囊方案保存失败，请重试',...([12903,12905,12906].includes(c.cmd)?{scheme_id:typeof c.data.scheme_id==='number'&&Number.isSafeInteger(c.data.scheme_id)&&c.data.scheme_id>=0&&c.data.scheme_id<=0x7fffffff?c.data.scheme_id:0}:{})});}
 }
}
function planHeroes(p:import('../player.ts').Player):import('./hero.ts').HeroEntity[]{return p.read<import('./hero.ts').HeroSave>('hero')?.heroes??[];}
