import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import {replayDuanRecord} from '../services/duanMatches.ts';
import {replayMirrorRecord} from '../services/duanMirrorMatches.ts';
import {mirrorMasterRecord} from '../services/duanMirrorRanking.ts';
import {replayWarlordsRecord} from '../services/warlordsHistory.ts';
import {hasWarlordsRecordReference} from '../services/warlordsEvent.ts';

export class BattleRecordsModule implements GameModule {
  readonly name = 'battleRecords';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S14009, ctx => this.query(ctx, false));
    reg.on(NProto.S14013, ctx => this.query(ctx, true));
    reg.on(NProto.S14047, ctx => this.query(ctx, false, Number(ctx.data.type)));
  }

  private query(ctx: GameContext, stats: boolean, expectedType?: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const cmd = stats ? NProto.R14013 : NProto.R14009;
    const id = Number(ctx.data.record_id);
    let record: Record<string, unknown> | undefined;
    let tournament = false;
    try {
      record = ctx.world.deps.repo.getBattleRecord(player.row.zone_id, id);
      // Native ranked history sends14047/type101; the stored actual combat remains type18.
      // This path also guards14009/14013, without acknowledging a pending live result.
      if(record&&hasWarlordsRecordReference(ctx.world,id)){
        if(expectedType!==undefined&&![11,99].includes(expectedType))throw Error('逐鹿回放类型异常');
        record=replayWarlordsRecord(ctx,id);tournament=true;expectedType=99;
      }else if(record&&(record.mirror||record.duan||[18,101,105].includes(Number(record.type)))){
        const mirror=!!record.mirror;
        if(expectedType!==undefined&&expectedType!==(mirror?105:101))throw Error('段位赛回放类型异常');
        if(mirror){const owner=player.repo.db.get<{rid:number}>('SELECT rid FROM battle_record WHERE zone_id=? AND id=?',player.row.zone_id,id);record=owner?.rid===player.rid?replayMirrorRecord(ctx,id,true):mirrorMasterRecord(ctx,id);}else record=replayDuanRecord(ctx,id,true);
      }else if(record&&(record.warlords||Number(record.type)===11)){
        if(expectedType!==undefined&&![11,99].includes(expectedType))throw Error('逐鹿回放类型异常');
        record=replayWarlordsRecord(ctx,id);tournament=true;expectedType=99;
      }
    } catch (error) {
      ctx.world.log.error(`读取战报失败: ${String(error)}`);
      ctx.session.send(cmd, { res: 0, msg: '战报读取失败，请稍后重试' });
      return;
    }
    if (!record || (expectedType !== undefined && Number(record.type) !== expectedType)) {
      ctx.session.send(cmd, { res: 0, msg: '战报不存在或已过期' });
      return;
    }
    ctx.session.send(cmd, { res: 1, msg: '' });
    if (!stats) {
      const type = Number(record.type);
      if(type===101||type===105||tournament){ctx.session.send(NProto.R14002,record);return;}
      ctx.session.send(NProto.R14002, { ...record, record_type: type === 7 ? 5 : type === 32 ? 16 : 4, is_skip: 1 });
      return;
    }
    const roles = record.role_list as { group: number; zone_id: number; name: string }[];
    const source = roles.find(role => role.group === 1);
    const target = roles.find(role => role.group === 2);
    ctx.session.send(NProto.R14014, {
      record_id: id, s_zone_id: source?.zone_id ?? 0, s_name: source?.name ?? '',
      t_zone_id: target?.zone_id ?? 0, t_name: target?.name ?? '',
      hero_stat: record.hero_stat ?? [], ga_stat: record.ga_stat ?? [],
    });
  }
}
