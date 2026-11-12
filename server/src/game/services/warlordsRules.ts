/** Original local tournament contracts. No players, periods, coins or synthetic entrants are created here. */
import type {GameData} from '../../data/configLoader.ts';
import type {Descriptor} from './rewards.ts';
import {resourceLabelOfItem} from './attrs.ts';
export class WarlordsRulesError extends Error {}
export const WARLORDS_RULES=Object.freeze({openLevel:8,serverDays:3,rosterMax:128,qualifierRounds:7,finalists:32,groups:4,bestOf:3,maxRounds:20,guessInitial:100,payoutNumerator:3,payoutDenominator:2});
export interface WarlordsTitle {id:number;name:string;attrs:Record<string,number>}
export interface WarlordsPrize {id:number;low:number;up:number;awards:Descriptor[];title?:WarlordsTitle}
type Row=Record<string,any>;
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=(message='群雄逐鹿配置或规则异常'):never=>{throw new WarlordsRulesError(message);};
const ranges=[[1,1],[2,2],[3,3],[4,4],[5,8],[9,16],[17,32],[33,50],[51,80],[81,100],[101,128]];
const titles=[3000005,3000011,3000012,3000013],titleCritical=[400,300,200,200];
function gains(data:GameData,raw:unknown):Descriptor[]{
  if(!object(raw)||!Object.keys(raw).length)fail();
  return Object.entries(raw).map(([key,d],i)=>{
    if(key!==String(i)||!object(d)||d.type!=='gain'||d.label!=='item'||!integer(d.base_id,1)||!integer(d.num,1)||d.bind!==1||!data.record('item_data','get_data',d.base_id))fail();
    return{type:'gain',label:'item',base_id:d.base_id,bind:1,num:d.num};
  });
}
/** Complete rank1..128 partition and display/actual rewards must agree, including separately earned titles. */
export function warlordsCatalog(data:GameData):WarlordsPrize[]{
  const sheet=data.sheet<unknown>('warlords_data','2');if(!object(sheet)||Object.keys(sheet).length!==11)fail();
  const rows=Object.entries(sheet).map(([key,row])=>{
    if(!object(row)||!integer(row.id,1,11)||String(row.id)!==key||row.low!==ranges[row.id-1][0]||row.up!==ranges[row.id-1][1])fail();
    const awards=gains(data,row.award),show=gains(data,row.show_award),titleId=titles[row.id-1];
    if(awards.length!==2||awards[0].base_id!==6||awards[1].base_id!==4)fail();
    for(const [id,label]of [[6,'prestige'],[4,'coin']] as const){const item=data.record<Row>('item_data','get_data',id);if(!item||item.group!==17||item.type!==id||resourceLabelOfItem(id)!==label)fail();}
    let title:WarlordsTitle|undefined;
    if(titleId){
      const cfg=data.record<Row>('designation_data','1',titleId),raw=cfg?.attr?.['77'];
      // Original designation attributes are canonical decimal strings, unlike descriptor quantities.
      const critical=typeof raw==='string'&&/^[1-9]\d*$/.test(raw)?Number(raw):raw;
      if(row.designation_id!==titleId||!object(cfg)||cfg.id!==titleId||typeof cfg.name!=='string'||!cfg.name.trim()||cfg.is_unique!==1||cfg.time!==0||typeof cfg.txt!=='string'||!cfg.txt.trim()||
        !object(cfg.attr)||Object.keys(cfg.attr).length!==1||critical!==titleCritical[row.id-1])fail();
      // Actual designation data wins over contradictory item prose; time0 is not a permanent-title grant.
      title={id:titleId,name:cfg.name,attrs:{'77':critical}};
    }else if(row.designation_id!=='')fail();
    const expected=[...(titleId?[{type:'gain',label:'item',base_id:titleId,bind:1,num:1}]:[]),...awards];
    if(JSON.stringify(show)!==JSON.stringify(expected))fail();
    return{id:row.id,low:row.low,up:row.up,awards,title};
  }).sort((a,b)=>a.id-b.id);
  if(rows.some((r,i)=>r.id!==i+1))fail();return rows;
}
export function warlordsPrize(catalog:readonly WarlordsPrize[],rank:unknown):WarlordsPrize|undefined {
  if(rank===0)return;
  if(!integer(rank,1,WARLORDS_RULES.rosterMax))fail('逐鹿名次无效');
  const row=catalog.find(r=>r.low<=rank&&rank<=r.up);if(!row)fail();return structuredClone(row);
}
/** Captured original award policy is checked without substituting a later live configuration for an earlier event. */
export function assertWarlordsPrizeCatalog(raw:unknown):asserts raw is WarlordsPrize[]{
 if(!Array.isArray(raw)||raw.length!==11)fail();
 for(const [i,row]of raw.entries()){
  if(!object(row)||row.id!==i+1||row.low!==ranges[i][0]||row.up!==ranges[i][1]||!Array.isArray(row.awards)||row.awards.length!==2)fail();
  for(const [j,id]of [6,4].entries()){const d=row.awards[j];if(!object(d)||d.type!=='gain'||d.label!=='item'||d.base_id!==id||d.bind!==1||!integer(d.num,1))fail();}
  const expected=titles[i];if(!expected){if(row.title!==undefined)fail();continue;}
  if(!object(row.title)||row.title.id!==expected||typeof row.title.name!=='string'||!row.title.name.trim()||!object(row.title.attrs)||Object.keys(row.title.attrs).length!==1||row.title.attrs['77']!==titleCritical[i])fail();
 }
}
const DAY=86400,OFFSET=28800;
function scheduled(day:number):boolean {return [2,4].includes(new Date((day+OFFSET)*1000).getUTCDay());}
/** Original Tue/Thu21 Shanghai; local precision policy interprets three server days as72 elapsed hours. */
export function warlordsSchedule(openTime:number,now:number):{eligibleAt:number;previous?:number;next:number}{
  if(!integer(openTime)||!integer(now)||!integer(openTime+WARLORDS_RULES.serverDays*DAY))fail('逐鹿开服时间或服务器时间无效');
  const eligibleAt=openTime+WARLORDS_RULES.serverDays*DAY,lower=Math.max(now,eligibleAt),origin=Math.floor((lower+OFFSET)/DAY)*DAY-OFFSET;let next:number|undefined;
  for(let i=0;i<8;i++){const day=origin+i*DAY,candidate=day+21*3600;if(scheduled(day)&&candidate>=eligibleAt&&candidate>now){if(!integer(candidate))fail('逐鹿下一排期超出原协议范围');next=candidate;break;}}
  if(next===undefined)fail();let previous:number|undefined;
  if(now>=eligibleAt){const start=Math.floor((now+OFFSET)/DAY)*DAY-OFFSET;for(let i=0;i<8;i++){const day=start-i*DAY,candidate=day+21*3600;if(scheduled(day)&&candidate>=eligibleAt&&candidate<=now){previous=candidate;break;}}}
  return{eligibleAt,previous,next};
}
/** Integer coins: floor the original1.5 gross return (explicit local rounding), refuse unwireable balances. */
export function warlordsGuessBalance(balance:unknown,stake:unknown,win:unknown):number {
  if(!integer(balance,0,32767)||!integer(stake,1,32767)||stake>balance||typeof win!=='boolean')fail('逐鹿竞猜金额或比赛结果无效');
  const next=balance-stake+(win?Math.floor(stake*WARLORDS_RULES.payoutNumerator/WARLORDS_RULES.payoutDenominator):0);
  if(!integer(next,0,32767))fail('逐鹿竞猜余额超出原协议范围');return next;
}
