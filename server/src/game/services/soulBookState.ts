/** 将星录只读计算。starInfo.return 是累计返还，soul_value 是每次点亮/升星增加的阵图值。 */
import type { GameData } from '../../data/configLoader.ts';
import type { Player } from '../player.ts';
export interface SoulBookGroup { souls: Record<string, number>; skills: Record<string, number> }
export interface SoulBookSave { groups: Record<string, SoulBookGroup>; resetAt: Record<string, number>; collections: number[] }
export type SoulRow = Record<string, any>;
export function soulRows(data: GameData, sheet: string): SoulRow[] { return data.records<SoulRow>('hero_soul_book_data', sheet); }
export function soulConst(data: GameData, key: string): number {
  const n=Number(data.sheet<any>('hero_soul_book_data','constInfo')?.[key]?.val);
  if(!Number.isSafeInteger(n)||n<0)throw Error('将星录常量配置无效');return n;
}
export const soulIds = (value: unknown): number[] => String(value??'').split(',').map(Number).filter(n=>Number.isSafeInteger(n)&&n>0);
const indexes=new WeakMap<GameData,{groups:Map<number,SoulRow>;cbs:Map<string,SoulRow>;stars:Map<string,SoulRow>;skills:Map<string,SoulRow>}>();
function index(data:GameData){
  let result=indexes.get(data);if(result)return result;
  const groups=new Map(soulRows(data,'groupInfo').map(r=>[r.group_id,r])),cbs=new Map<string,SoulRow>(),stars=new Map<string,SoulRow>(),skills=new Map<string,SoulRow>();
  for(const r of soulRows(data,'cbInfo'))if(soulIds(groups.get(r.group_id)?.id_list).includes(r.id))cbs.set(r.group_id+':'+r.id,r);
  for(const r of soulRows(data,'starInfo'))stars.set(r.id+':'+r.star,r);
  for(const r of soulRows(data,'skillInfo'))skills.set(r.skill_id+':'+r.step,r);
  result={groups,cbs,stars,skills};indexes.set(data,result);return result;
}
export function soulGroup(data: GameData, id: number): SoulRow | undefined { return index(data).groups.get(id); }
export function soulCb(data: GameData, group: number, id: number): SoulRow | undefined {
  return index(data).cbs.get(group+':'+id);
}
export function soulStar(data: GameData,id:number,star:number): SoulRow | undefined { return index(data).stars.get(id+':'+star); }
export function soulSkill(data: GameData,group:number,id:number,step:number): SoulRow | undefined {
  if(!soulIds(soulGroup(data,group)?.skill_list).includes(id))return undefined;
  return index(data).skills.get(id+':'+step);
}
export function soulBookView(data: GameData,p: Pick<Player,'read'>) {
  const s=typeof p.read==='function'?p.read<SoulBookSave>('soulBook'):undefined,total=new Map<number,number>();
  const group_list=soulRows(data,'groupInfo').map(config=>{
    const group_id=Number(config.group_id),g=s?.groups?.[group_id],attrs=new Map<number,number>();
    const add=(raw:any)=>{if(!raw||typeof raw!=='object')return;for(const [k,v]of Object.entries(raw)){const key=Number(k),value=Number(v);if(Number.isSafeInteger(key)&&key>0&&Number.isFinite(value))attrs.set(key,(attrs.get(key)??0)+value);}};
    let soul_book_value=0;const soul_list:{soul_id:number;star:number}[]=[],skill_list:{skill_id:number;step:number}[]=[];
    for(const [sid,star]of Object.entries(g?.souls??{})){
      const soul_id=Number(sid),cb=soulCb(data,group_id,soul_id);
      if(sid!==String(soul_id)||!cb||!Number.isSafeInteger(star)||star<0||star>cb.step_max)continue;
      const row=soulStar(data,soul_id,star);if(!row)continue;
      let value=0,valid=true;for(let n=0;n<=star;n++){const r=soulStar(data,soul_id,n);if(!r||!Number.isSafeInteger(r.soul_value)||r.soul_value<=0){valid=false;break;}value+=r.soul_value;}
      if(!valid)continue;soul_book_value+=value;add(row.attr);soul_list.push({soul_id,star});
    }
    for(const [sid,step]of Object.entries(g?.skills??{})){
      if(!Number.isSafeInteger(step)||step<1)continue;const skill_id=Number(sid),row=soulSkill(data,group_id,skill_id,step);if(!row||sid!==String(skill_id))continue;
      add(row.attr);skill_list.push({skill_id,step});
    }
    const collection_list=[...new Set(Array.isArray(s?.collections)?s.collections:[])].filter(id=>!!soulCb(data,group_id,id)).sort((a,b)=>a-b).map(soul_id=>({soul_id}));
    for(const [key,value]of attrs)total.set(key,(total.get(key)??0)+value);
    return {group_id,soul_book_value,attr_list:[...attrs].sort((a,b)=>a[0]-b[0]).map(([key,value])=>({key,value})),soul_list:soul_list.sort((a,b)=>a.soul_id-b.soul_id),skill_list:skill_list.sort((a,b)=>a.skill_id-b.skill_id),collection_list};
  });
  return {group_list,attr_list:[...total].sort((a,b)=>a[0]-b[0]).map(([key,value])=>({key,value}))};
}
/** 150~154 store skill ids, rather than numeric bonuses. Keep them out of arithmetic. */
export function soulBookFlat(data:GameData,p:Pick<Player,'read'>):Record<string,number>{return Object.fromEntries(soulBookView(data,p).attr_list.filter(a=>a.key<150).map(a=>[a.key,a.value]));}
