import type {GameData} from '../../data/configLoader.ts';
import type {Player} from '../player.ts';
import {assertHardTowerProgressSave,type HardTowerProgressLimits} from './hardTowerProgressStateValidation.ts';
import {assertHardTowerTeamSave} from './hardTowerTeamStateValidation.ts';
import {assertHardTowerReplaySave} from './hardTowerReplayStateValidation.ts';

export interface HardTowerQuotaLimits extends HardTowerProgressLimits {free: number; buy: number}
type Quota = {day?: string; free_used?: number; buy?: number; buy_used?: number};
const configuredByRepo=new WeakMap<object,HardTowerQuotaLimits>();
function fail():never {throw Error('困难塔次数存档异常，请联系管理员修复');}

export function hardTowerQuotaLimits(data:GameData):HardTowerQuotaLimits {
  const raw=data.sheet<any>('dungeon_data','typeConfig')['1']?.count,free=raw===undefined||Number(raw)<=0?2:Number(raw);
  const tiers=data.sheet<any>('hard_tower_data','4'),keys=Object.keys(tiers).map(Number).sort((a,b)=>a-b),buy=keys.length;
  if(!Number.isSafeInteger(free)||free<0||free>32767||buy>32767||keys.some((key,index)=>key!==index+1))throw Error('困难塔次数配置异常');
  const stages=Object.keys(data.sheet<any>('hard_tower_data','2')).map(Number),claims=Object.keys(data.sheet<any>('hard_tower_data','3')).map(Number);
  const maxStage=Math.max(0,...stages);
  if(stages.some(id=>!Number.isSafeInteger(id)||id<1||id>1200)||claims.some(id=>!Number.isSafeInteger(id)||id<1||id>maxStage)||claims.length>120)throw Error('困难塔通关配置异常');
  return{free,buy,maxStage,claims};
}

/** Accept original unpadded dates only when they denote a real calendar day. */
function canonicalDay(value:unknown):string {
  if(value===undefined||value==='')return '';
  if(typeof value!=='string')return fail();
  const match=/^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);if(!match)return fail();
  const day=`${match[1]}-${match[2].padStart(2,'0')}-${match[3].padStart(2,'0')}`,date=new Date(day+'T00:00:00Z');
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day)return fail();
  return day;
}

export function assertHardTowerQuotaSave(raw:unknown,previous?:unknown,limits?:HardTowerQuotaLimits):void {
  for(const value of [raw,previous]){
    if(value===undefined)continue;
    if(!value||typeof value!=='object'||Array.isArray(value))return fail();
    const s=value as Quota;canonicalDay(s.day);
    for(const key of ['free_used','buy','buy_used'] as const){
      const n=s[key],max=limits?(key==='free_used'?limits.free:limits.buy):32767;
      if(n!==undefined&&(typeof n!=='number'||!Number.isSafeInteger(n)||n<0||n>max))return fail();
    }
    if((s.buy_used??0)>(s.buy??0))return fail();
  }
  const before=previous as Quota|undefined,after=raw as Quota|undefined,oldDay=canonicalDay(before?.day),newDay=canonicalDay(after?.day);
  if(newDay<oldDay)return fail();
  if(!oldDay||newDay===oldDay)for(const key of ['free_used','buy','buy_used'] as const)if((after?.[key]??0)<(before?.[key]??0))return fail();
}

/** The repository guard also protects timer flush, logout and unrelated transactions. */
export function assertHardTowerQuotaState(player:Player,limits?:HardTowerQuotaLimits):void {
  if(limits)configuredByRepo.set(player.repo,{...limits});
  const configured=configuredByRepo.get(player.repo),validate=(raw:unknown,previous?:unknown)=>{
    assertHardTowerQuotaSave(raw,previous,configured);
    assertHardTowerProgressSave(raw,previous,configured);
    assertHardTowerTeamSave(raw,previous);
    assertHardTowerReplaySave(raw,previous);
  };
  player.repo.setModuleValidator('rgman',validate);
  const durable=player.repo.loadModule<unknown>(player.rid,'rgman',undefined);
  if(durable===undefined&&player.repo.listModules(player.rid).includes('rgman'))return fail();
  validate(durable);validate(player.read('rgman'),durable);
}
