import type {GameContext} from '../types.ts';
import type {BagSave} from '../modules/initialSave.ts';
import {artifactCountOf,artifactProgressOf,artifactWarehouseItems,getArtifactSave} from './artifactState.ts';
import {getBag,addItem,countItem,removeItem} from './item.ts';
import {grantByDesc,parseDescriptors,type Descriptor} from './rewards.ts';
import {labelToAttr} from './attrs.ts';
import {assertEconomicState,assertEconomicRewardState} from './welfareValidation.ts';

const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0x7fffffff;
function fail(message='神器分解存档或配置异常，请联系管理员修复'):never{throw Error(message);}

/** Preserve optional legacy fields and unrelated search metadata; validate actual inventory evidence. */
function assertInventory(raw:unknown):void{
  if(raw===undefined)return;if(!object(raw))fail();
  for(const key of ['owned','progress','equips'])if(raw[key]!==undefined&&!object(raw[key]))fail();
  for(const [id,count] of Object.entries(raw.owned??{}))if(!/^[1-9]\d*$/.test(id)||!integer(Number(id))||!integer(count))fail();
  const progress=(value:unknown)=>{
    if(!object(value))fail();
    for(const key of ['lev','star','change_lev'])if(value[key]!==undefined&&!integer(value[key]))fail();
  };
  for(const [id,value] of Object.entries(raw.progress??{})){if(!/^[1-9]\d*$/.test(id)||!integer(Number(id)))fail();progress(value);}
  for(const [pos,eq] of Object.entries(raw.equips??{})){
    if(!/^[1-6]$/.test(pos)||!object(eq)||!integer(eq.id)||eq.help_id!==undefined&&!integer(eq.help_id))fail();progress(eq);
  }
}

/** Native storage-4 identities select one artifact each, including one untrained spare per alias. */
export function dismantleArtifacts(ctx:GameContext){
  const player=ctx.session.player!,data=ctx.world.deps.data;
  const list=ctx.data.list;
  if(player.row.lev<80)fail('80级开启神器分解');
  if(!Array.isArray(list)||!list.length||list.length>8||list.some(item=>!object(item)||!integer(item.id)||item.id===0)||new Set(list.map(item=>item.id)).size!==list.length)
    fail('请选择1至8个不重复的神器');
  // The caller's transaction starts before these reads, so rejected requests do not create defaults.
  player.readValidated('artifact',assertInventory);
  assertEconomicState(ctx,['wallet','bag']);
  const save=getArtifactSave(player),warehouse=new Map(artifactWarehouseItems(player).map(item=>[item.id,item]));
  const counts=new Map<number,number>(),primaries=new Set<number>(),rewards:Descriptor[]=[];
  const append=(raw:unknown,sourceType='gain',empty=false,multiplier=1)=>{
    if(empty&&raw==='')return;
    if(!raw||typeof raw!=='object')fail();
    const entries='type' in raw?[raw]:Object.values(raw),parsed=parseDescriptors(raw);
    if(!entries.length||entries.length!==parsed.length)fail();
    for(const d of parsed){
      const scalar=(v:unknown)=>typeof v==='number'||typeof v==='string'&&v.trim()!=='';
      if(d.type!==sourceType||typeof d.label!=='string'||!scalar(d.num))fail();
      const amount=Number(d.num)*(d.label==='item'&&Number(d.base_id)===62?multiplier:1),id=Number(d.base_id),attr=labelToAttr(d.label);
      if(!Number.isSafeInteger(amount)||amount<=0||amount>0xffffffff)fail();
      if(d.label==='item'?!scalar(d.base_id)||!integer(id)||id===0||!data.record('item_data','get_data',id)||d.bind!==undefined&&d.bind!==0&&d.bind!==1
        :attr===undefined||attr>=0)fail();
      rewards.push({...d,type:'gain',num:amount});
    }
  };
  for(const {id} of list){
    const item=warehouse.get(id);if(!item)fail('神器不存在或已分解，请刷新后重试');
    const baseId=item.base_id,primary=id===baseId;
    if(primary&&Object.values(save.equips??{}).some(eq=>eq.id===baseId||eq.help_id===baseId))fail('已上阵或协阵的神器无法分解');
    const base=data.record<any>('god_animal_data','1',baseId),p=primary?artifactProgressOf(save,baseId):{};
    const lev=Math.max(1,p.lev??1),star=p.star??0,changed=p.change_lev??0,color=Number(String(baseId)[3]);
    const level=data.record<any>('god_animal_data','3',color*1000+lev),stars=data.record<any>('god_animal_data','4',color*100+star);
    const maxStar=changed?Number(data.record<any>('base_data','1',201)?.value):5;
    if(!base||!level||!stars||!integer(lev)||!integer(star)||changed!==0&&changed!==1||changed&&!base.can_change||
      lev>Number(changed?base.change_max_lev:base.max_lev)||star>maxStar||!integer(stars.num)||stars.num<1)fail();
    append(base.soul_score,'gain',false,stars.num);
    append(level.return,'gain',lev===1);
    append(stars.return,'gain',star===0);
    if(changed)append(data.record<any>('god_animal_data','9',1)?.item_loss,'loss');
    counts.set(baseId,(counts.get(baseId)??0)+1);if(primary)primaries.add(baseId);
  }
  const wallet={...player.read<{res:Record<string,number>}>('wallet')?.res};
  const quantities=new Map(player.read<BagSave>('bag')?.items.map(item=>[item.id,item.num])??[]);
  for(const [id,num] of counts){
    const total=artifactCountOf(player,id);if(!integer(total)||total<num)fail('神器数量不足');
    const mirror=countItem(player,id);if(mirror<total)addItem(player,id,total-mirror);
    if(!removeItem(player,id,num))fail('神器数量异常');
    save.owned[String(id)]=total-num;
    if(primaries.has(id))delete save.progress![String(id)];
  }
  player.markDirty('artifact');
  const got=grantByDesc(player,rewards);if(got.assets.length+got.items.length!==rewards.length)fail();
  assertEconomicRewardState(ctx,wallet);
  for(const item of getBag(player).items){
    if(quantities.get(item.id)===item.num)continue;
    if(!integer(item.id)||item.id===0||!integer(item.num)||item.num===0)fail('分解返还超出背包数量或实例上限，请先整理背包');
  }
  return got;
}
