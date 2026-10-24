import type { Player } from '../player.ts';

export function systemSettings(player: Player): Record<string, unknown> {
  return player.get<Record<string, unknown>>('systemSettings', () => ({}));
}

export function rankDetailsHidden(player: Player, type: number): boolean {
  return systemSettings(player)['kf_rank_' + type] === 'hidden';
}
