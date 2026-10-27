import type { GameData } from '../../data/configLoader.ts'; import type { Player } from '../player.ts';
export interface MethodProgress { id:number; star:number; step:number; level:number }
export interface HeroMethodSave { books:Record<string,MethodProgress> }
export const METHOD_RESOURCES:Record<number,{key:string;label:string}>={1000140:{key:'-93',label:'method_1'},1000141:{key:'-94',label:'method_2'}};
export function methodItemClean(item:any):boolean{return Number.isSafeInteger(item?.id)&&item.id>0&&Number.isSafeInteger(item.num)&&item.num>0&&[0,1].includes(item.bind)&&!(item.lev??0)&&!(item.exattr?.length??0);}
export function methodItemReferences(p:Pick<Player,'read'>):Set<number>{
 const refs=new Set<number>();for(const h of p.read?.<any>('hero')?.heroes??[])for(const [key,list]of Object.entries(h))if(key.endsWith('_list')&&key!=='field_list'&&Array.isArray(list))for(const e of list)if(e?.id)refs.add(e.id);return refs;
}
/** Existing Yanshan rewards are real bag items; retain compatible legacy wallet grants too. */
export function methodBalance(p:Pick<Player,'read'>,baseId:number):number{
 const resource=METHOD_RESOURCES[baseId];if(!resource)return 0;
 const legacy=Number(p.read?.<any>('wallet')?.res?.[resource.key]??0),items=p.read?.<any>('bag')?.items??[];
 if(!Number.isSafeInteger(legacy)||legacy<0||!Array.isArray(items)||new Set(items.map(i=>i?.id)).size!==items.length)return 0;
 const refs=methodItemReferences(p);
 const total=legacy+items.filter(i=>i?.base_id===baseId&&methodItemClean(i)&&!refs.has(i.id)).reduce((sum,i)=>sum+i.num,0);
 return Number.isSafeInteger(total)&&total>=0&&total<=0xffffffff?total:0;
}
export function methodRow(data:GameData,progress:MethodProgress){const info=data.record<any>('hero_method_data','2',progress.id);return info?data.record<any>('hero_method_data','3',info.type*100000+progress.star*1000+progress.step*100+progress.level):undefined;}
export function methodList(data:GameData,p:Pick<Player,'read'> & {lev?:number}) : MethodProgress[]{
 if((p.lev??0)<Number(data.record<any>('hero_method_data','1','open_level')?.val??185))return[];
 const stored=p.read?.<HeroMethodSave>('heroMethod')?.books??{},out:MethodProgress[]=[];
 for(const info of data.records<any>('hero_method_data','2').sort((a,b)=>a.id-b.id)){
  const previous=out.find(v=>v.id===info.id-1);if(info.open_star&&(!previous||previous.star<info.open_star))continue;
  const v=stored[info.id]??{id:info.id,star:0,step:0,level:0};
  if(v&&v.id===info.id&&[v.star,v.step,v.level].every(n=>Number.isSafeInteger(n)&&n>=0)&&v.star<=info.max_star&&v.step<10&&v.level<=6&&methodRow(data,v))out.push({...v});
 }
 return out;
}
export function heroMethodFlat(data:GameData,p:Pick<Player,'read'> & {lev?:number}):Record<string,number>{
 const flat:Record<string,number>={};for(const progress of methodList(data,p))for(const [key,value]of Object.entries(methodRow(data,progress)?.attr??{})){const n=Number(value);if(Number.isFinite(n))flat[key]=(flat[key]??0)+n;}return flat;
}
