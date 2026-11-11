/** Explicit local participation bundle, not an assertion about the original reward-selection rule. */
import {isDeepStrictEqual} from 'node:util';import {duanWindow} from './duanRules.ts';
export interface DuanSingleReward {policy:1;owner:number;zone:number;nonce:number;kind:1|2;season:ReturnType<typeof duanWindow>&{anchor:number};items:{base_id:number;bind:1;num:number}[]}
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown,max=Number.MAX_SAFE_INTEGER):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=max;
export const duanSingleFailure=():never=>{throw Error('段位赛单场奖励快照或发放收据来源异常');};
export function assertDuanSingleReward(v:unknown):asserts v is DuanSingleReward {
 if(!object(v)||v.policy!==1||!integer(v.owner)||!integer(v.zone,0xffffffff)||!integer(v.nonce)||![1,2].includes(v.kind)||!object(v.season)||!Number.isSafeInteger(v.season.anchor)||v.season.anchor<0||!Number.isSafeInteger(v.season.start)||v.season.start<0||!Array.isArray(v.items)||v.items.length!==3)duanSingleFailure();
 const window=duanWindow(v.season.anchor,v.season.start);for(const key of ['id','start','half','king','end'] as const)if(v.season[key]!==window[key])duanSingleFailure();
 for(const [i,item]of v.items.entries())if(!object(item)||Object.keys(item).length!==3||item.base_id!==[63,20,62][i]||item.bind!==1||!integer(item.num,0x7fffffff))duanSingleFailure();
}
export function assertDuanSingleBinding(r:DuanSingleReward,owner:number,nonce:number,kind:number,season:DuanSingleReward['season']):void {assertDuanSingleReward(r);if(r.owner!==owner||r.nonce!==nonce||r.kind!==kind||!isDeepStrictEqual(r.season,season))duanSingleFailure();}
export function duanSingleAward(r?:DuanSingleReward):{base_id:number;num:number}[]{if(r===undefined)return[];assertDuanSingleReward(r);return r.items.map(({base_id,num})=>({base_id,num}));}
