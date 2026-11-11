/** Save-time integrity of prepared combat. No player, protocol, configuration or defaults. */
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {BattleRecord} from './battle.ts';
import type {DuanProgress,DuanResult} from './duanRules.ts';
import {assertDuanSingleReward,type DuanSingleReward} from './duanSingleRewardEvidence.ts';
export interface DuanPrepared {
 policy:1;owner:number;nonce:number;season:number;kind:1|2;opponentId:number;opponentLevel:number;
 ownFc:number;foeFc:number;roles:Record<string,any>[];records:BattleRecord[];old:DuanProgress;result:DuanResult;digest:string;singleReward?:DuanSingleReward;
}
export const duanCombatDigest=(v:Omit<DuanPrepared,'digest'>)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const fail=():never=>{throw Error('段位赛待结算战报来源异常');};
export function assertDuanCombatEnvelope(p:unknown):asserts p is DuanPrepared {
 if(!object(p)||!positive(p.owner)||!positive(p.nonce)||!positive(p.season)||![1,2].includes(p.kind)||!Number.isSafeInteger(p.opponentId)||p.opponentId<0||!positive(p.opponentLevel)||p.opponentLevel>22||!positive(p.ownFc)||!positive(p.foeFc)||p.policy!==1||!object(p.old)||!object(p.result)||typeof p.result.win!=='boolean'||!Array.isArray(p.records)||p.records.length<1||p.records.length>(p.kind===1?1:3)||!Array.isArray(p.roles)||p.roles.length!==2)fail();
 const {digest,...payload}=p;if(digest!==duanCombatDigest(payload as Omit<DuanPrepared,'digest'>))fail();
 if(p.roles[0]?.role_id!==p.owner||p.roles[1]?.role_id!==p.opponentId||p.roles[0]?.fc!==p.ownFc||p.roles[1]?.fc!==p.foeFc)fail();
 if(p.singleReward!==undefined){assertDuanSingleReward(p.singleReward);if(p.singleReward.owner!==p.owner||p.singleReward.nonce!==p.nonce||p.singleReward.kind!==p.kind||p.singleReward.season.id!==p.season)fail();}
 let a=1,b=1;for(const [i,r]of p.records.entries()){
  if(!object(r)||r.type!==18||![0,1].includes(r.result)||!Array.isArray(r.round_list)||!r.round_list.length||!Array.isArray(r.hero_stat)||!r.hero_stat.some((h:any)=>h.group===1&&positive(h.id))||!Array.isArray(r.role_list)||r.role_list.length!==2||
   !isDeepStrictEqual(r.duan,{owner:p.owner,nonce:p.nonce,season:p.season,kind:p.kind,index:i+1,ourTeam:a,foeTeam:b})||Number(r.role_list[0]?.id)!==p.owner||Number(r.role_list[1]?.id)!==p.opponentId)fail();
  if(r.duanProfiles!==undefined){const expected=p.roles.map((role:Record<string,any>,side:number)=>{const team=(side===0?a:b)-1,{embattle_list,ga_list,...brief}=role;return{...brief,...embattle_list[team],teamFcs:embattle_list.map((t:any)=>t.fc),index:team+1};});if(!isDeepStrictEqual(r.duanProfiles,expected))fail();}
  for(const h of r.hero_stat)if(!object(h)||!Number.isSafeInteger(h.total_dmg)||h.total_dmg<0)fail();if(r.result===1)b++;else a++;
  if(!isDeepStrictEqual(r.singleReward,p.singleReward))fail();
 }
 if(a<=p.kind&&b<=p.kind||p.result.win!==(b>p.kind))fail();
}
