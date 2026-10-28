/** Native 19336 uses yuan prices and RechargeCtrl.rechargeMoney. Cloth shop1101 uses the separate12101 route. */
import type { GameContext, GameModule, ModuleRegistrar } from '../../types.ts';
import type { Player } from '../../player.ts';
import { NProto } from '../../../protocol/consts.ts';
import { grantByDesc, type GrantResult } from '../../services/rewards.ts';
import { markSystemDirty, registerSystemPush, qctx } from '../../services/systemSync.ts';

type Row = Record<string, unknown>;
interface Offer {
  product: Row;
  skins: Row[];
  hero: number;
  skin: number;
  resource: string;
}
export class SkinShopError extends Error {}
function offers(ctx:GameContext):Offer[]{
 const skins=ctx.world.deps.data.records<Row>('hero_skin_data','skin');
 return ctx.world.deps.data.records<Row>('charge_data','product').filter(p=>Number(p.type)===34)
  .sort((a,b)=>Number(a.id)-Number(b.id)).flatMap(product=>{
   const name=/[（(]([^）)]+)[）)]/.exec(String(product.name??''))?.[1]?.trim();
   const rows=skins.filter(s=>Number(s.item_id)>0&&String(s.title_name??'').split(/\s+/)[0]===name)
    .sort((a,b)=>Number(a.time)-Number(b.time)||Number(a.id)-Number(b.id));
   if(!name||!Number.isSafeInteger(product.id)||!Number.isSafeInteger(product.price)||Number(product.price)<=0||rows.length!==2||Number(rows[0].time)!==0||Number(rows[1].time)<=0||rows.some(s=>!ctx.world.deps.data.record('item_data','get_data',Number(s.item_id))))return [];
   const hero=Number(rows[0].hero_id),skin=Number(rows[0].skin_id);
   if(rows.some(s=>Number(s.hero_id)!==hero||Number(s.skin_id)!==skin))return [];
   const realm=Number(ctx.world.deps.data.record<Row>('hero_data','heroBase',hero)?.realm),extra=Number(ctx.world.deps.data.record<Row>('item_data','get_data',Number(rows[1].item_id))?.extra);
   if(!Number.isSafeInteger(realm)||realm<=0||!Number.isSafeInteger(extra)||extra<=0)return [];
   return [{product,skins:rows,hero,skin,resource:String(realm)+String(extra)}];
  });
}
function permanentlyOwned(player:Player,offer:Offer):boolean{
 const saved=player.read<{owned?:Record<string,Record<string,number>>}>('skin');
 if(saved?.owned?.[offer.hero]?.[offer.skin]===0)return true;
 const items=player.read<{items?:{base_id:number;num:number}[]}>('bag')?.items??[];
 return items.some(i=>i.base_id===Number(offer.skins[0].item_id)&&Number(i.num)>0);
}
export function validateSkinShopCharge(ctx:GameContext,player:Player,productId:number,quantity=1):Offer{
 const offer=offers(ctx).find(o=>Number(o.product.id)===productId);
 if(!offer||quantity!==1)throw new SkinShopError('时装商品不存在或数量无效');
 if(permanentlyOwned(player,offer))throw new SkinShopError('已拥有该皮肤，不可重复购买');
 const items=player.read<{items?:{base_id:number;num:number}[]}>('bag')?.items??[];
 for(const skin of offer.skins)for(const item of items.filter(i=>i.base_id===Number(skin.item_id)))
  if(typeof item.num!=='number'||!Number.isSafeInteger(item.num)||item.num<0||item.num>=0xffffffff)throw new SkinShopError('时装道具数量异常或已达上限');
 return offer;
}
/** Retains the incoming module's advertised permanent/trial pair; caller's recharge transaction saves both with its receipt. */
export function deliverSkinShopCharge(ctx:GameContext,player:Player,productId:number):GrantResult{
 const offer=validateSkinShopCharge(ctx,player,productId);
 const got=grantByDesc(player,offer.skins.map(s=>({type:'gain',label:'item',base_id:Number(s.item_id),bind:1,num:1})));
 player.afterCommit(()=>markSystemDirty(player,'dsoSkin'));
 return got;
}
export class DsoSkinModule implements GameModule{
 readonly name='dsoSkin';
 register(reg:ModuleRegistrar):void{
  reg.on(NProto.S19336,ctx=>this.onPanel(ctx));
  registerSystemPush('dsoSkin',session=>this.onPanel(qctx(session)));
 }
 private onPanel(ctx:GameContext):void{
  const player=ctx.session.player;if(!player)return;
  const heroes=player.read<{heroes?:{base_id:number}[]}>('hero')?.heroes??[];
  ctx.session.send(NProto.R19336,{skin_list:offers(ctx).map(offer=>({
   id:Number(offer.skins[0].id),sort:Number(offer.product.id),gift_id:Number(offer.product.id),
   gift_name:String(offer.skins[0].title_name),price:Number(offer.product.price),
   realm:Number(ctx.world.deps.data.record<Row>('hero_data','heroBase',offer.hero)?.realm??0),
   resource:offer.resource,
   items:offer.skins.map(s=>({base_id:Number(s.item_id),quantity:1})),
   is_buy:permanentlyOwned(player,offer)?0:1,has_hero:heroes.some(h=>Number(h.base_id)===offer.hero)?1:0,
  }))});
 }
}
