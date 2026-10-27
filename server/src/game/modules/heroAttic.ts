import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {HeroModule} from './hero.ts';import {pushRoleData} from './role.ts';
import {BagModule,StorageType} from './bag.ts';import {removeItemById} from '../services/item.ts';
import {markSystemDirty} from '../services/systemSync.ts';
import {ATTIC_LOCAL,AtticError,atticInteger,atticIds,atticState,atticEntries,atticNewSave,atticDraw,atticValue,type AtticSave} from '../services/heroAtticState.ts';
/** The original wire has no client transaction token. Every accepted operation settles current state. */
export class HeroAtticModule implements GameModule {
 readonly name='heroAttic';
 register(reg:ModuleRegistrar):void{reg.on(12801,ctx=>this.list(ctx));reg.on(12803,ctx=>this.mutate(ctx,false));reg.on(12804,ctx=>this.mutate(ctx,true));}
 onEnter(ctx:GameContext):void{if(ctx.session.player)this.list(ctx);}
 private list(ctx:GameContext):void{const p=ctx.session.player;if(p)ctx.session.send(12801,{is_open:p.lev>=ATTIC_LOCAL.openLevel?1:0,hero_attic_list:atticEntries(ctx.world.deps.data,p)});}
 private mutate(ctx:GameContext,starUp:boolean):void{
  const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);
  session.send=(cmd:number,v:Record<string,unknown>)=>{const copy=structuredClone(v);p.afterCommit(()=>original.send(cmd,copy));};
  try{p.commitMutation(()=>{
   const data=ctx.world.deps.data,id=atticInteger(ctx.data.id,1,4),times=starUp?1:atticInteger(ctx.data.times,1,ATTIC_LOCAL.maxBatch);
   if(p.lev<ATTIC_LOCAL.openLevel)throw new AtticError(ATTIC_LOCAL.openLevel+'级开启武阁');
   if(!atticIds(data).includes(id))throw new AtticError('武阁不存在');
   const save:AtticSave=structuredClone(atticState(data,p)??atticNewSave()),entry=save.buildings[id]??{star:0,progress:{}};
   if(entry.star>=5)throw new AtticError('武阁已满星');
   const recipe=data.record<any>('hero_attic_data',starUp?'attic_star':'attic_lev',id*100+entry.star+1);
   const fees=Object.values<any>(recipe?.loss??{});if(!fees.length)throw new AtticError('武阁原费用缺失');
   let runs=0,crit=1;const add_list:{type:number}[]=[];
   if(starUp){
    if([1,2,3,4].some(type=>(entry.progress[type]??0)!==atticValue(data,id,entry.star,type)?.max))throw new AtticError('所有属性培养满后可升星');
    entry.star++;runs=1;
   }else for(let n=0;n<times;n++){
    const candidates=[1,2,3,4].filter(type=>(entry.progress[type]??0)<atticValue(data,id,entry.star,type)?.max);if(!candidates.length)break;
    const type=candidates[atticDraw(save,p.rid,candidates.length)],room=atticValue(data,id,entry.star,type).max-(entry.progress[type]??0),growth=Math.min(room,atticDraw(save,p.rid,100)<ATTIC_LOCAL.doubleGrowthPercent?2:1);
    entry.progress[type]=(entry.progress[type]??0)+growth;for(let k=0;k<growth;k++)add_list.push({type});crit=Math.max(crit,growth);runs++;
   }
   if(!runs)throw new AtticError('属性已满，请先升星');
   const totals=new Map<number,number>();for(const fee of fees){const base=atticInteger(fee.base_id,1);if(fee.type!=='loss'||fee.label!=='item'||base!==(starUp?8001002:8001001))throw new AtticError('武阁原费用无效');totals.set(base,atticInteger((totals.get(base)??0)+atticInteger(fee.num,1)*runs,1));}
   const items=p.read<any>('bag')?.items??[];if(!Array.isArray(items)||new Set(items.map(i=>i?.id)).size!==items.length)throw new AtticError('武阁材料实例冲突');
   const references=new Set<number>();for(const h of p.read<any>('hero')?.heroes??[])for(const [key,list]of Object.entries(h))if(key.endsWith('_list')&&key!=='field_list'&&Array.isArray(list))for(const item of list)if(item?.id)references.add(item.id);
   const plans:{id:number;num:number}[]=[];
   for(const [base,num]of totals){let left=num;const stacks=items.filter(i=>i?.base_id===base&&Number.isSafeInteger(i.id)&&i.id>0&&Number.isSafeInteger(i.num)&&i.num>0&&[0,1].includes(i.bind)&&!(i.lev??0)&&(i.exattr==null||Array.isArray(i.exattr)&&i.exattr.length===0)&&!references.has(i.id)).sort((a,b)=>b.bind-a.bind||a.id-b.id);
    atticInteger(stacks.reduce((s,i)=>s+i.num,0),0,0xffffffff);for(const i of stacks){const take=Math.min(left,i.num);if(take)plans.push({id:i.id,num:take});left-=take;}if(left)throw new AtticError(starUp?'武阁令不足':'武牌不足');}
   for(const plan of plans)if(!removeItemById(p,plan.id,plan.num))throw new AtticError('武阁材料扣除失败');
   save.buildings[id]=entry;p.set('heroAttic',save);new HeroModule().pushList(session);pushRoleData(session);session.send(17000,new BagModule().payload(p,StorageType.backpack));
   session.send(ctx.cmd,starUp?{res:1,msg:''}:{res:1,msg:'',crit,add_list});
   session.send(12802,{hero_attic_list:atticEntries(data,p).filter(e=>e.id===id),update_type:starUp?1:0});
   session.send(12801,{is_open:1,hero_attic_list:atticEntries(data,p)});
   p.afterCommit(()=>{ctx.world.invalidateRank?.();markSystemDirty(p,'achieve');});
  });}catch(error){ctx.world.log.error('武阁结算失败 rid='+p.rid+': '+String(error));original.send(ctx.cmd,starUp?{res:0,msg:error instanceof AtticError?error.message:'武阁保存失败，请重试'}:{res:0,msg:error instanceof AtticError?error.message:'武阁保存失败，请重试',crit:0,add_list:[]});}
 }
}
