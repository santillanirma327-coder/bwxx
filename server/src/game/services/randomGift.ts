/** Original random rows and explicit virtual nested pools; never auto-open real item rewards. */
import {createHmac,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import type {GameContext} from '../types.ts';
import type {ConsumableReward} from './ordinaryConsumables.ts';
import {resourceLabelOfItem} from './attrs.ts';
import {ConsumableError} from './consumableError.ts';
import {ErrorCode} from '../../core/errorCode.ts';
export const RANDOM_GIFT_LOCAL=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/random-gifts.json',import.meta.url),'utf8').replace(/^\uFEFF/,'')) as {probabilityPolicy:string;maxRandomDrawsPerUse:number;maxNestedDepth:number;virtualPoolIds:number[]};
if(RANDOM_GIFT_LOCAL.probabilityPolicy!=='uniform-original-rows-with-replacement'||!Number.isSafeInteger(RANDOM_GIFT_LOCAL.maxRandomDrawsPerUse)||RANDOM_GIFT_LOCAL.maxRandomDrawsPerUse<1||!Number.isSafeInteger(RANDOM_GIFT_LOCAL.maxNestedDepth)||RANDOM_GIFT_LOCAL.maxNestedDepth<1||!Array.isArray(RANDOM_GIFT_LOCAL.virtualPoolIds))throw Error('Invalid local random gift policy');
export interface RandomGiftState {version:1;seed:string;draws:number}
function assertRandomGiftSave(value:unknown):void {
 if(value===undefined)return;
 const saved=value as RandomGiftState;
 if(!saved||typeof saved!=='object'||Array.isArray(saved)||saved.version!==1||typeof saved.seed!=='string'||!/^([0-9a-f]{64})$/.test(saved.seed)||!Number.isSafeInteger(saved.draws)||saved.draws<0)throw new ConsumableError('礼包抽取存档无效');
}
function randomGiftState(ctx:GameContext):RandomGiftState|undefined {
 const player=ctx.session.player!,repo=ctx.world.deps.repo;
 // Register before reading, so even a refused use protects later background saves.
 repo.setModuleValidator('randomGifts',assertRandomGiftSave);
 const durable=repo.loadModule<unknown>(player.rid,'randomGifts',undefined);
 if(durable===undefined&&repo.listModules(player.rid).includes('randomGifts'))throw new ConsumableError('礼包抽取持久存档无法读取');
 assertRandomGiftSave(durable);const saved=player.read<RandomGiftState>('randomGifts');assertRandomGiftSave(saved);return saved;
}
type Node={kind:'leaf';reward:ConsumableReward;maxDraws:0}|{kind:'all'|'one';children:{node:Node;times:number}[];maxDraws:number};
function integer(value:unknown,min=1,max=0x7fffffff):number{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw new ConsumableError('礼包数量或配置无效');return value;}
function tree(ctx:GameContext,bid:number,path:number[]=[]):Node {
 if(path.includes(bid)||path.length>=RANDOM_GIFT_LOCAL.maxNestedDepth)throw new ConsumableError('礼包嵌套循环或深度无效');
 const row=ctx.world.deps.data.record<any>('item_gift_data','@1',bid),rules=row?.rule;
 if(!rules||typeof rules!=='object'||Array.isArray(rules)||!Object.keys(rules).length||row.cond!==''||row.loss!=='')throw new ConsumableError('礼包奖励或条件配置缺失');
 const entries=Object.values<any>(rules),count=integer(row.num);if(count!==1&&count!==entries.length)throw new ConsumableError('礼包抽取数量尚未支持');
 const ids=new Set<number>(),children=entries.map(r=>{
  const id=integer(r?.id),base_id=integer(r?.base_id),times=integer(r?.num),bind=integer(r?.bind,0,1);if(ids.has(id))throw new ConsumableError('礼包奖项编号重复');ids.add(id);
  const cfg=ctx.world.deps.data.record<any>('item_data','get_data',base_id);
  if(cfg){const label=resourceLabelOfItem(base_id);if(cfg.group===17&&!label)throw new ConsumableError('礼包资源未支持');return{node:{kind:'leaf',reward:{base_id,num:1,bind,...(label?{label}:{})},maxDraws:0}as Node,times};}
  if(!RANDOM_GIFT_LOCAL.virtualPoolIds.includes(base_id))throw new ConsumableError('礼包奖励道具缺失');
  return{node:tree(ctx,base_id,[...path,bid]),times};
 });
 const kind=count===entries.length?'all':'one',nested=children.map(c=>integer(c.node.maxDraws*c.times,0,Number.MAX_SAFE_INTEGER));
 const maxDraws=integer(kind==='one'?1+Math.max(...nested):nested.reduce((n,v)=>integer(n+v,0,Number.MAX_SAFE_INTEGER),0),0,Number.MAX_SAFE_INTEGER);
 return{kind,children,maxDraws};
}
export function giftRewardsPlan(ctx:GameContext,bid:number,quantity:number):{rewards:ConsumableReward[];random?:RandomGiftState}{
 const root=tree(ctx,bid),budget=integer(root.maxDraws*quantity,0,Number.MAX_SAFE_INTEGER);
 if(budget>RANDOM_GIFT_LOCAL.maxRandomDrawsPerUse)throw new ConsumableError('单次随机礼包数量超出本地上限',ErrorCode.LIMIT_REACHED);
 let random:RandomGiftState|undefined;
 if(budget){const saved=randomGiftState(ctx);
  random=saved?{...saved}:{version:1,seed:randomBytes(32).toString('hex'),draws:0};integer(random.draws+budget,0,Number.MAX_SAFE_INTEGER);
 }
 const rewards:ConsumableReward[]=[];
 const draw=(size:number)=>{const limit=0x100000000-0x100000000%size,cursor=random!.draws;for(let attempt=0;attempt<64;attempt++){
  const n=createHmac('sha256',random!.seed).update('random-gift-v1:'+ctx.session.player!.rid+':'+cursor+':'+attempt).digest().readUInt32BE(0);
  if(n<limit){random!.draws++;return n%size;}
 }throw new ConsumableError('礼包抽取失败，请重试');};
 const visit=(node:Node,times:number)=>{integer(times,1,Number.MAX_SAFE_INTEGER);if(node.kind==='leaf'){rewards.push({...node.reward,num:integer(node.reward.num*times,1,node.reward.label==='exp'?Number.MAX_SAFE_INTEGER:node.reward.label?0xffffffff:0x7fffffff)});return;}
  if(node.kind==='all'){for(const child of node.children)visit(child.node,integer(times*child.times,1,Number.MAX_SAFE_INTEGER));}
  else for(let n=0;n<times;n++){const child=node.children[draw(node.children.length)];visit(child.node,child.times);}
 };
 visit(root,quantity);return{rewards,...(random?{random}:{})};
}
