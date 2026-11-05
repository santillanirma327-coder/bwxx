type Ref={record_ids:number[]};
type Battle=Ref&{id:number;played:number[]};
type Save={hard_pass?:number;battle?:Battle;records?:Record<string,Ref&{fc:number}>};
function fail():never{throw Error('困难塔战报存档异常，请联系管理员修复');}
function pair(ref:unknown):ref is Ref{
  if(!ref||typeof ref!=='object'||Array.isArray(ref))return false;
  const ids=(ref as Ref).record_ids;
  return Array.isArray(ids)&&ids.length===2&&ids.every(id=>typeof id==='number'&&Number.isSafeInteger(id)&&id>0)&&ids[0]!==ids[1];
}
const same=(a:Ref,b:Ref)=>a.record_ids.every((id,index)=>id===b.record_ids[index]);

/** AUTOINCREMENT references cannot move backwards; historical clears and scene acknowledgements persist. */
export function assertHardTowerReplaySave(raw:unknown,previous?:unknown):void{
  for(const value of [raw,previous]){
    if(value===undefined)continue;
    if(!value||typeof value!=='object'||Array.isArray(value))return fail();
    const s=value as Save,b=s.battle;
    if(b!==undefined){
      if(!pair(b)||typeof b.id!=='number'||!Number.isSafeInteger(b.id)||b.id<1||b.id>1200||b.id>(s.hard_pass??0)+1
        ||!Array.isArray(b.played)||b.played.length>2||b.played.some((index,n)=>index!==n+1))return fail();
    }
    if(s.records!==undefined){
      if(!s.records||typeof s.records!=='object'||Array.isArray(s.records))return fail();
      for(const [key,entry] of Object.entries(s.records)){
        const id=Number(key);
        if(String(id)!==key||!Number.isSafeInteger(id)||id<1||id>1200||id>(s.hard_pass??0)||!pair(entry)
          ||typeof entry.fc!=='number'||!Number.isSafeInteger(entry.fc)||entry.fc<1||entry.fc>0xffffffff)return fail();
      }
    }
  }
  const before=previous as Save|undefined,after=raw as Save|undefined;
  const oldRefs=[...(before?.battle?[before.battle]:[]),...Object.values(before?.records??{})],max=Math.max(0,...oldRefs.flatMap(ref=>ref.record_ids));
  if(before?.battle){
    const b=after?.battle;if(!b)return fail();
    if(same(b,before.battle)){
      if(b.id!==before.battle.id||before.battle.played.some(index=>!b.played.includes(index)))return fail();
    }else if(b.record_ids.some(id=>id<=max))return fail();
  }
  for(const [key,entry] of Object.entries(before?.records??{})){
    const next=after?.records?.[key];if(!next||!same(entry,next)||next.fc!==entry.fc)return fail();
  }
  for(const [key,entry] of Object.entries(after?.records??{}))if(!before?.records?.[key]&&previous!==undefined&&entry.record_ids.some(id=>id<=max))return fail();
}
