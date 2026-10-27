import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts'; import {HeroModule} from './hero.ts';import {pushRoleData} from './role.ts';
import {addByLabel} from '../services/wallet.ts';import {removeItemById} from '../services/item.ts';import {BagModule,StorageType} from './bag.ts';
import {methodList,methodRow,methodBalance,METHOD_RESOURCES,methodItemClean,methodItemReferences,type HeroMethodSave,type MethodProgress} from '../services/heroMethodState.ts';
class MethodError extends Error{}
function integer(n:unknown,min=0,max=0x7fffffff):number{if(typeof n!=='number'||!Number.isSafeInteger(n)||n<min||n>max)throw new MethodError('兵法参数或存档无效');return n;}
export class HeroMethodModule implements GameModule{
 readonly name='heroMethod';
 register(reg:ModuleRegistrar):void{reg.on(21101,ctx=>this.list(ctx));reg.on(21102,ctx=>this.research(ctx));}
 onEnter(ctx:GameContext):void{if(ctx.session.player&&ctx.session.player.lev>=185)this.list(ctx);}
 private list(ctx:GameContext):void{const p=ctx.session.player;if(p){ctx.session.send(21101,{method_list:methodList(ctx.world.deps.data,p)});ctx.session.send(12001,{attrs:[{key:-93,val:methodBalance(p,1000140)},{key:-94,val:methodBalance(p,1000141)}]});}}
 private research(ctx:GameContext):void{
  const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);
  session.send=(cmd:number,v:Record<string,unknown>)=>{const copy=structuredClone(v);p.afterCommit(()=>original.send(cmd,copy));};
  try{p.commitMutation(()=>{
   const data=ctx.world.deps.data,id=integer(ctx.data.id,1,32767),open=integer(data.record<any>('hero_method_data','1','open_level')?.val,1);
   if(p.lev<open)throw new MethodError('185级开启兵法');
   const info=data.record<any>('hero_method_data','2',id);if(!info)throw new MethodError('兵法不存在');
   const save=structuredClone(p.read<HeroMethodSave>('heroMethod')??{books:{}}),list=methodList(data,p);
   if(!save.books||typeof save.books!=='object'||Array.isArray(save.books))throw new MethodError('兵法存档无效');
   for(const [key,v]of Object.entries(save.books)){if(String(integer(v?.id,1))!==key||!list.some(s=>s.id===v.id&&s.star===v.star&&s.step===v.step&&s.level===v.level))throw new MethodError('兵法进度不符或前置未解锁');}
   const current=list.find(s=>s.id===id);if(!current)throw new MethodError('前一个兵法达到1星后解锁');
   if(current.star>=info.max_star)throw new MethodError('兵法已满星');
   const row=methodRow(data,current),raw=row?.cost,fees=raw&&typeof raw==='object'?Object.values<any>(raw):[];if(!fees.length)throw new MethodError('兵法原研习费用缺失');
   const total=new Map<number,number>();for(const fee of fees){const base=integer(fee.base_id,1);if(fee.type!=='loss'||fee.label!=='item'||!METHOD_RESOURCES[base])throw new MethodError('兵法原费用无效');total.set(base,integer((total.get(base)??0)+integer(fee.num,1),1));}
   const wallet=p.read<any>('wallet')?.res??{},items=p.read<any>('bag')?.items??[],plans:{id:number;num:number}[]=[],walletFees=new Map<string,number>();
   if(!Array.isArray(items)||new Set(items.map(i=>i?.id)).size!==items.length)throw new MethodError('兵法道具实例冲突');
   const refs=methodItemReferences(p);
   for(const [base,num]of total){const resource=METHOD_RESOURCES[base],legacy=integer(wallet[resource.key]??0,0,0xffffffff),stacks=items.filter(i=>i?.base_id===base&&methodItemClean(i)&&!refs.has(i.id)).sort((a,b)=>b.bind-a.bind||a.id-b.id),available=integer(legacy+stacks.reduce((sum,i)=>sum+i.num,0),0,0xffffffff);if(available<num)throw new MethodError('兵法残卷或通卷不足');let left=num;for(const item of stacks){const take=Math.min(left,item.num);if(take)plans.push({id:item.id,num:take});left-=take;}if(left)walletFees.set(resource.label,left);}
   const next:MethodProgress=current.level<6?{...current,level:current.level+1}:current.step<9?{...current,step:current.step+1,level:0}:{...current,star:current.star+1,step:0,level:0};
   if(!methodRow(data,next))throw new MethodError('兵法下一阶段原配置缺失');
   for(const plan of plans)if(!removeItemById(p,plan.id,plan.num))throw new MethodError('兵法道具扣费失败');
   for(const [label,num]of walletFees)if(!addByLabel(p,label,-num))throw new MethodError('兵法扣费失败');
   save.books[id]=next;p.set('heroMethod',save);new HeroModule().pushList(session);pushRoleData(session);
   if(plans.length)session.send(17000,new BagModule().payload(p,StorageType.backpack));session.send(21102,{res:1,msg:'',...next});session.send(21101,{method_list:methodList(data,p)});p.afterCommit(()=>ctx.world.invalidateRank?.());
  });}catch(error){ctx.world.log.error('兵法研习结算失败 rid='+p.rid+': '+String(error));const id=typeof ctx.data.id==='number'&&Number.isSafeInteger(ctx.data.id)&&ctx.data.id>0&&ctx.data.id<=32767?ctx.data.id:0,old=methodList(ctx.world.deps.data,p).find(s=>s.id===id);original.send(21102,{res:0,msg:error instanceof MethodError?error.message:'兵法保存失败，请重试',id,star:old?.star??0,step:old?.step??0,level:old?.level??0});}
 }
}
