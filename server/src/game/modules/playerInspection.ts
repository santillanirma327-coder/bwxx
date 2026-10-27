import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {Player} from '../player.ts';
import {HeroModule,type HeroSave} from './hero.ts';
import {buildLooks} from './role.ts';
import {vipLevel} from './recharge.ts';
import {equippedArtifactsOf} from './artifact.ts';
import {guildOf} from './guild.ts';
import {previewPlayer} from '../services/previewPlayer.ts';
import {heroLinkConflict} from '../services/heroLinkState.ts';
import {sendError} from './error.ts';

/** Original 12064 has no res/msg; invalid lookups use the existing generic error channel. */
export class PlayerInspectionModule implements GameModule{
 readonly name='playerInspection';
 register(reg:ModuleRegistrar):void{reg.on(12064,c=>this.inspect(c));}
 private inspect(c:GameContext):void{
  const own=c.session.player;if(!own)return;
  try{
   const raw=c.data.role_id,rid=typeof raw==='bigint'?raw:typeof raw==='number'&&Number.isSafeInteger(raw)?BigInt(raw):0n,type=c.data.type;
   if(rid<=0n||rid>BigInt(Number.MAX_SAFE_INTEGER)||typeof type!=='number'||![1,6].includes(type))throw Error('invalid player or formation');
   const online=c.world.getOnline?.(Number(rid))?.player,row=online?.row??c.world.deps.repo.getRole(Number(rid));
   if(!row||row.zone_id!==own.row.zone_id||row.rid!==Number(rid))throw Error('role not in this zone');
   const source=online??new Player(c.world.deps.repo,row,()=>c.world.now()),view=previewPlayer(source),heroes=view.read<HeroSave>('hero')?.heroes??[],positions=view.read<{pos:Record<string,number>}>('formation')?.pos??{};
   if(!Array.isArray(heroes)||!positions||typeof positions!=='object'||Array.isArray(positions))throw Error('invalid formation');
   const heroIds=new Set<number>(),pos_list=Object.entries(positions).map(([key,id])=>{const pos=Number(key);if(String(pos)!==key||!Number.isInteger(pos)||pos<1||pos>6||typeof id!=='number'||!Number.isSafeInteger(id)||id<=0||heroIds.has(id)||heroes.filter(h=>h.id===id).length!==1)throw Error('invalid formation member');heroIds.add(id);return{pos,id};}).sort((a,b)=>a.pos-b.pos);
   if(heroLinkConflict(c.world.deps.data,view,heroIds))throw Error('linked pair cannot share formation');
   const data=c.world.deps.data,module=new HeroModule(),hero_list=pos_list.map(e=>module.heroToProto(heroes.find(h=>h.id===e.id)!,data,view)),guild=guildOf(view),guild_skill_list=[];
   // This compact original field has one level per career; local display uses its highest learned cell.
   for(let career=1;career<=4;career++){const levels=Object.entries(guild?.skills??{}).filter(([key])=>key.includes(':')?Number(key.split(':')[0])===career:(Number(row.career)||1)===career).map(([,lev])=>Number(lev));const lev=Math.max(0,...levels);if(!Number.isInteger(lev)||lev>32767)throw Error('invalid guild skill');if(lev)guild_skill_list.push({career,lev});}
   const fc=hero_list.reduce((sum,h)=>sum+Number(h.fc),0);if(!Number.isSafeInteger(fc)||fc<0)throw Error('invalid fighting capacity');
   c.session.send(12064,{rid:Number(rid),zone_id:row.zone_id,name:row.name,sex:row.sex,classes:row.career,platform:c.world.deps.config.platform??'',lev:row.lev,fc:Math.min(0xffffffff,fc),guild_name:row.guild_name??'',vip:vipLevel(view),hero_list,looks:buildLooks(view),pos_list,guild_skill_list,ga_list:equippedArtifactsOf(data,view).map(a=>({base_id:a.base_id,lev:a.lev,star:a.star,change_state:a.change_lev})),kfdan_level:0,type});
  }catch(error){c.world.log.error('玩家资料查询拒绝: '+String(error));sendError(c,228);}
 }
}
