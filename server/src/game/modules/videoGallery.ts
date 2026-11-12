/** Original VdoCtrl14040..46. Shared battle/statistics protocols remain with BattleRecordsModule. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {VIDEO_RULES,VideoGalleryError,videoFilter,videoGalleryCatalog,videoRecordId} from '../services/videoGalleryRules.ts';
import {videoCandidates,videoMatchesFilter,videoRecord,videoVisible} from '../services/videoGalleryRecords.ts';
import {VideoLegacyProjectionMissing} from '../services/videoGalleryRanked.ts';
import {WarlordsVideoRead} from '../services/videoGalleryWarlords.ts';
import {collectVideo,countVideoPlay,likeVideo,videoActor,videoCounters,videoLikesLeft,assertVideoLikes} from '../services/videoGalleryState.ts';
import {sendBadParam} from './error.ts';
import {confirmVideoChat} from '../services/videoGalleryChat.ts';

export class VideoGalleryModule implements GameModule {
  readonly name='videoGallery';
  register(reg:ModuleRegistrar):void {
    reg.on(14040,ctx=>this.list(ctx));
    for(const cmd of [14041,14042,14043,14044,14045])reg.on(cmd,ctx=>this.action(ctx,cmd));
    reg.on(14046,ctx=>this.quota(ctx));
  }
  private send(ctx:GameContext,cmd:number,value:Record<string,unknown>):void {
    try{ctx.session.send(cmd,value);}catch(error){ctx.world.log.error(`录像馆已处理，通知待重试: ${String(error)}`);}
  }
  private open(ctx:GameContext):void {
    if(!ctx.session.player||ctx.session.player.lev<VIDEO_RULES.openLevel)throw new VideoGalleryError('10级开启录像馆');
    videoGalleryCatalog(ctx.world.deps.data);
  }
  private quota(ctx:GameContext):void {
    if(!ctx.session.player)return;
    try{this.open(ctx);this.send(ctx,14046,{like_num:videoLikesLeft(ctx)});}
    catch(error){ctx.world.log.warn(`录像馆配额暂不可用: ${String(error)}`);this.send(ctx,14046,{like_num:0});}
  }
  private list(ctx:GameContext):void {
    if(!ctx.session.player)return;
    try{
      this.open(ctx);const filter=videoFilter(videoGalleryCatalog(ctx.world.deps.data),ctx.data.id),actor=videoActor(ctx),read=new WarlordsVideoRead(ctx);assertVideoLikes(ctx,actor,read);
      const ids=filter.kind===8?[...actor.stored].reverse():videoCandidates(ctx,filter.kind,read),rows=[];
      for(const id of ids){
        let source;try{source=videoRecord(ctx,id,read);}catch(error){if(error instanceof VideoLegacyProjectionMissing)continue;throw error;}
        const {publication:pub,record}=source;
        // A former public collection keeps its already-known metadata so the original cancel button remains usable.
        if((!videoVisible(ctx,pub)&&!(filter.kind===8&&actor.stored.includes(id)))||!videoMatchesFilter(ctx,filter,pub,actor.stored))continue;
        const {play_num,share_num,like_num,had_liked,had_stored}=videoCounters(ctx,id,actor);
        rows.push({type:pub.kind,record_id:id,time:pub.at,play_num,share_num,like_num,had_liked,had_stored,round_now:record.round,max_round:record.max_round,result:record.result===1?1:2,combat_type:pub.combatType??0,fighter_list:pub.fighters});
      }
      this.send(ctx,14040,{id:filter.id,record_list:rows});
    }catch(error){ctx.world.log.warn(`录像馆列表拒绝: ${String(error)}`);sendBadParam(ctx);}
  }
  private action(ctx:GameContext,cmd:number):void {
    if(!ctx.session.player)return;let id=0,filterId=0;
    try{
      this.open(ctx);id=videoRecordId(ctx.data.record_id);
      const {publication,record}=videoRecord(ctx,id),actor=videoActor(ctx);
      const removeStored=cmd===14042&&ctx.data.type===2&&actor.stored.includes(id);
      if(!videoVisible(ctx,publication)&&!removeStored)throw new VideoGalleryError('录像当前未公开或无权查看');
      if(cmd!==14045){
        const filter=videoFilter(videoGalleryCatalog(ctx.world.deps.data),ctx.data.id);filterId=filter.id;
        if(!videoMatchesFilter(ctx,filter,publication,actor.stored))throw new VideoGalleryError('录像不属于当前分类');
      }else if(publication.at>ctx.world.now())throw new VideoGalleryError('录像尚未公开');
      if(cmd===14041){const n=likeVideo(ctx,id);this.send(ctx,cmd,{res:1,msg:'',record_id:id,new_like_num:n,id:filterId});this.quota(ctx);return;}
      if(cmd===14042){collectVideo(ctx,id,ctx.data.type);this.send(ctx,cmd,{res:1,msg:'',record_id:id,id:filterId,type:ctx.data.type});return;}
      if(cmd===14043){const n=confirmVideoChat(ctx,id);this.send(ctx,cmd,{res:1,msg:'',record_id:id,share_num:n,id:filterId});return;}
      // A detached99 replay never changes saved live record_type/type or ranked pending journals.
      const replay={...structuredClone(record),type:99,record_type:0,is_skip:0};
      const n=countVideoPlay(ctx,id);
      if(cmd===14044)this.send(ctx,cmd,{res:1,msg:'',record_id:id,share_num:n,id:filterId});
      this.send(ctx,14002,replay);
    }catch(error){
      ctx.world.log.warn(`录像馆${cmd}拒绝: ${String(error)}`);
      if(cmd===14045){sendBadParam(ctx);return;}
      const response:Record<string,unknown>={res:0,msg:error instanceof VideoGalleryError?error.message:'录像读取或保存失败，请稍后重试',record_id:id,id:filterId};
      if(cmd===14041)response.new_like_num=0;
      if(cmd===14042)response.type=ctx.data.type===2?2:1;
      if(cmd===14043||cmd===14044)response.share_num=0;
      this.send(ctx,cmd,response);
    }
  }
}
