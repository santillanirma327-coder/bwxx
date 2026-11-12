/** Pure persisted mirror-combat envelope, also checked before background saves. */
import {isDeepStrictEqual} from 'node:util';
import {assertDuanCombatEnvelope,type DuanPrepared} from './duanCombatEvidence.ts';
import {assertMirrorRewardBinding,type MirrorSingleReward} from './duanMirrorSingleRewardEvidence.ts';
export interface MirrorPrepared extends DuanPrepared {event:string;start:number;end:number;mirrorReward?:MirrorSingleReward}
export function assertMirrorCombatEnvelope(value:unknown):asserts value is MirrorPrepared {
 assertDuanCombatEnvelope(value);const p=value as MirrorPrepared;
 if(typeof p.event!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(p.event)||!Number.isSafeInteger(p.start)||!Number.isSafeInteger(p.end)||p.start<0||p.end<=p.start||p.end>0x7fffffff||p.season!==1||p.kind!==1||p.opponentLevel>15||p.records.length!==1||p.roles.some(r=>!Array.isArray(r.embattle_list)||r.embattle_list.length!==1))throw Error('镜像待结算战报来源异常');
 for(const r of p.records)if(r.start_time<p.start||r.start_time>=p.end||!isDeepStrictEqual((r as any).mirror,{event:p.event,start:p.start,end:p.end}))throw Error('镜像待结算战报活动来源异常');
 if(p.mirrorReward!==undefined)assertMirrorRewardBinding(p.mirrorReward,p.owner,p.nonce,{id:p.event,start:p.start,end:p.end});
 if(!isDeepStrictEqual((p.records[0] as any).mirrorReward,p.mirrorReward))throw Error('镜像待结算奖励来源异常');
}
