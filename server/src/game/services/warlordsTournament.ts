/** Pure tournament topology. Actual record existence/result is validated by the durable coordinator, never invented here. */
import {WarlordsRulesError} from './warlordsRules.ts';
export interface WarlordsSeed {id:number;rank:number;fc:number}
export interface WarlordsPair {id:number;left:number;right:number}
export interface WarlordsGame {recordId:number;winner:number}
export interface WarlordsMatchResult extends WarlordsPair {winner:number;games:WarlordsGame[]}
export interface WarlordsRoundResult {stage:number;round:number;matches:WarlordsMatchResult[]}
export interface WarlordsRoundPlan {stage:number;round:number;pairs:WarlordsPair[]}
export interface WarlordsScore extends WarlordsSeed {points:number;wins:number;losses:number;byes:number;place:number}
export interface WarlordsTournamentView {next?:WarlordsRoundPlan;qualifiers:WarlordsScore[];standings?:{id:number;rank:number}[];wins:Record<string,number>;losses:Record<string,number>}
const integer=(v:unknown,min=1,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=():never=>{throw new WarlordsRulesError('逐鹿配对或真实赛果账本异常');};
const key=(a:number,b:number)=>[a,b].sort((a,b)=>a-b).join(':');
// Local reconstruction: balanced original32 slots, four contiguous groups of8; empty slots are explicit byes.
const bracketSeeds=[1,32,16,17,8,25,9,24,4,29,13,20,5,28,12,21,2,31,15,18,7,26,10,23,3,30,14,19,6,27,11,22];
const compare=(a:WarlordsScore,b:WarlordsScore)=>b.points-a.points||b.fc-a.fc||a.rank-b.rank||a.id-b.id;
function swiss(scores:WarlordsScore[],played:Set<string>,round:number):WarlordsPair[]{
 const waiting=[...scores].sort(compare),pairs:WarlordsPair[]=[];let bye:WarlordsScore|undefined;
 if(waiting.length%2){bye=[...waiting].sort((a,b)=>a.byes-b.byes||a.points-b.points||a.fc-b.fc||b.rank-a.rank||b.id-a.id)[0];waiting.splice(waiting.indexOf(bye),1);}
 while(waiting.length){const a=waiting.shift()!,index=waiting.findIndex(b=>!played.has(key(a.id,b.id))),b=waiting.splice(index<0?0:index,1)[0];if(!b)fail();const reverse=(round+pairs.length)%2===0;pairs.push({id:pairs.length+1,left:reverse?b.id:a.id,right:reverse?a.id:b.id});}
 if(bye)pairs.push({id:pairs.length+1,left:bye.id,right:0});return pairs;
}
function plan(index:number,scores:WarlordsScore[],played:Set<string>,history:readonly WarlordsRoundResult[]):WarlordsRoundPlan|undefined {
 if(index<7)return{stage:1,round:index+1,pairs:swiss(scores,played,index+1)};
 if(index===7){const ranked=[...scores].sort(compare).slice(0,32),slots=bracketSeeds.map(seed=>ranked[seed-1]?.id??0);return{stage:2,round:1,pairs:Array.from({length:16},(_,i)=>({id:i+1,left:slots[i*2],right:slots[i*2+1]}))};}
 if(index>=12)return;
 const previous=history[index-1].matches,winners=previous.map(m=>m.winner),pairs=Array.from({length:winners.length/2},(_,i)=>({id:i+1,left:winners[i*2],right:winners[i*2+1]}));
 if(index===11){const losers=previous.map(m=>m.left&&m.right?(m.winner===m.left?m.right:m.left):0);pairs.push({id:2,left:losers[0],right:losers[1]});}
 return{stage:index-5,round:1,pairs};
}
function checked(plan:WarlordsRoundPlan,result:WarlordsRoundResult,records:Set<number>):void {
 if(!result||result.stage!==plan.stage||result.round!==plan.round||!Array.isArray(result.matches)||result.matches.length!==plan.pairs.length)fail();
 for(const [i,pair]of plan.pairs.entries()){
  const m=result.matches[i];if(!m||m.id!==pair.id||m.left!==pair.left||m.right!==pair.right||!Array.isArray(m.games))fail();
  if(!pair.left||!pair.right){if(m.games.length||m.winner!==(pair.left||pair.right))fail();continue;}
  if(m.games.length<(plan.stage===1?1:2)||m.games.length>(plan.stage===1?1:3))fail();let a=0,b=0;
  for(const g of m.games){if(!g||!integer(g.recordId,1,Number.MAX_SAFE_INTEGER)||records.has(g.recordId)||![pair.left,pair.right].includes(g.winner)||a>=2||b>=2)fail();records.add(g.recordId);if(g.winner===pair.left)a++;else b++;}
  const winner=plan.stage===1?m.games[0].winner:a===2?pair.left:b===2?pair.right:0;if(!winner||m.winner!==winner)fail();
 }
}
/** One win/bye point, no loss point. A bye advances but is never counted as an actual battle win. */
export function warlordsTournament(seeds:readonly WarlordsSeed[],history:readonly WarlordsRoundResult[]):WarlordsTournamentView {
 if(!Array.isArray(seeds)||seeds.length<2||seeds.length>128||!Array.isArray(history)||history.length>12)fail();const ids=new Set<number>(),ranks=new Set<number>();
 const scores:WarlordsScore[]=seeds.map(s=>{if(!s||!integer(s.id,1,Number.MAX_SAFE_INTEGER)||ids.has(s.id)||!integer(s.rank,1,128)||ranks.has(s.rank)||!integer(s.fc,1,0xffffffff))fail();ids.add(s.id);ranks.add(s.rank);return{...s,points:0,wins:0,losses:0,byes:0,place:0};});
 const played=new Set<string>(),records=new Set<number>(),wins:Record<string,number>={},losses:Record<string,number>={};
 for(const s of scores){wins[s.id]=0;losses[s.id]=0;}
 for(const [i,result]of history.entries()){
  const expected=plan(i,scores,played,history);if(!expected)fail();checked(expected,result,records);
  for(const m of result.matches){
   for(const g of m.games){wins[g.winner]++;losses[g.winner===m.left?m.right:m.left]++;}
   if(result.stage!==1)continue;
   if(m.left&&m.right){played.add(key(m.left,m.right));const winner=scores.find(s=>s.id===m.winner)!,loser=scores.find(s=>s.id===(m.winner===m.left?m.right:m.left))!;winner.points++;winner.wins++;loser.losses++;}
   else if(m.winner){const winner=scores.find(s=>s.id===m.winner)!;winner.points++;winner.byes++;}
  }
 }
 const qualifiers=[...scores].sort(compare).map((s,i)=>({...s,place:i+1})),next=plan(history.length,scores,played,history);let standings:WarlordsTournamentView['standings'];
 if(!next){
  const final=history[11].matches,champion=final[0].winner,runner=final[0].winner===final[0].left?final[0].right:final[0].left,bronze=final[1],third=bronze.winner,fourth=bronze.left&&bronze.right?(third===bronze.left?bronze.right:bronze.left):0,ordered=[champion,runner,third,fourth].filter(Boolean);
  for(const stage of [4,3,2]){
   const result=history.find(r=>r.stage===stage)!,eliminated=result.matches.filter(m=>m.left&&m.right).map(m=>m.winner===m.left?m.right:m.left);
   ordered.push(...qualifiers.filter(s=>eliminated.includes(s.id)).map(s=>s.id));
  }
  ordered.push(...qualifiers.slice(32).map(s=>s.id));if(ordered.length!==seeds.length||new Set(ordered).size!==ordered.length||ordered.some(id=>!ids.has(id)))fail();standings=ordered.map((id,i)=>({id,rank:i+1}));
 }
 return{next,qualifiers,standings,wins,losses};
}
