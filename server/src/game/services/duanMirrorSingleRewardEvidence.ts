/** Pure v1 local reward promise. The original mirror selection rule is not established. */
import {isDeepStrictEqual} from 'node:util';
export interface MirrorSingleReward {policy:1;owner:number;zone:number;nonce:number;event:{id:string;start:number;end:number};pool:{base_id:number;bind:1;num:number}[];index:0|1|2}
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown,max=Number.MAX_SAFE_INTEGER):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=max;
export const mirrorRewardFailure=():never=>{throw Error('镜像单场奖励快照或发放收据来源异常');};
export const mirrorRewardIndex=(win:boolean,oldLevel:number,nextLevel:number):0|1|2=>!win?0:nextLevel>oldLevel?2:1;
export function assertMirrorSingleReward(v:unknown):asserts v is MirrorSingleReward {
 if(!object(v)||v.policy!==1||!integer(v.owner)||!integer(v.zone,0xffffffff)||!integer(v.nonce)||!object(v.event)||typeof v.event.id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(v.event.id)||!Number.isSafeInteger(v.event.start)||v.event.start<0||!integer(v.event.end,0x7fffffff)||v.event.end<=v.event.start||![0,1,2].includes(v.index)||!Array.isArray(v.pool)||v.pool.length!==3)mirrorRewardFailure();
 for(const item of v.pool)if(!object(item)||Object.keys(item).length!==3||item.base_id!==8001001||item.bind!==1||!integer(item.num,0x7fffffff))mirrorRewardFailure();
}
export function mirrorSingleAward(reward?:MirrorSingleReward):{base_id:number;num:number}[]{if(reward===undefined)return[];assertMirrorSingleReward(reward);const item=reward.pool[reward.index];return[{base_id:item.base_id,num:item.num}];}
export function assertMirrorRewardBinding(reward:MirrorSingleReward,owner:number,nonce:number,event:{id:string;start:number;end:number}):void {assertMirrorSingleReward(reward);if(reward.owner!==owner||reward.nonce!==nonce||!isDeepStrictEqual(reward.event,event))mirrorRewardFailure();}
