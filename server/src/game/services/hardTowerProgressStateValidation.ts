export interface HardTowerProgressLimits {maxStage?: number; claims?: readonly number[]}
type Progress={hard_pass?: number; draws?: number[]};
function fail():never {throw Error('困难塔通关存档异常，请联系管理员修复');}

/** Permanent progress and claimed milestones never roll back, including across daily resets. */
export function assertHardTowerProgressSave(raw:unknown,previous?:unknown,limits?:HardTowerProgressLimits):void {
  const max=limits?.maxStage??1200;
  for(const value of [raw,previous]){
    if(value===undefined)continue;
    if(!value||typeof value!=='object'||Array.isArray(value))return fail();
    const s=value as Progress;
    if(s.hard_pass!==undefined&&(typeof s.hard_pass!=='number'||!Number.isSafeInteger(s.hard_pass)||s.hard_pass<0||s.hard_pass>max))return fail();
    if(s.draws!==undefined){
      if(!Array.isArray(s.draws)||s.draws.length>120||new Set(s.draws).size!==s.draws.length)return fail();
      for(const id of s.draws)if(typeof id!=='number'||!Number.isSafeInteger(id)||id<=0||id>(s.hard_pass??0)
        ||(limits?.claims?!limits.claims.includes(id):id>1200||id%10!==0))return fail();
    }
  }
  const before=previous as Progress|undefined,after=raw as Progress|undefined;
  if((after?.hard_pass??0)<(before?.hard_pass??0))return fail();
  if(before?.draws?.some(id=>!after?.draws?.includes(id)))return fail();
}
