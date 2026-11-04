import type { Player } from '../player.ts';
import {assertConsumeActivitySave, assertConsumeAuthority} from './activityConsumeStateValidation.ts';
import {assertUpLevelActivitySave, assertUpLevelAuthority} from './activityUpLevelStateValidation.ts';
import {assertChargeActivitySave, assertChargeAuthority} from './activityChargeStateValidation.ts';
import {assertWeekendActivitySave, assertWeekendAuthority} from './activityWeekendStateValidation.ts';

/** Older shared activity saves omit individual horse fields; validate only present evidence. */
export function assertHorseDrawActivitySave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = (): never => { throw Error('决胜马庄存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail();
  const save = (raw as Record<string, unknown>).charger;
  if (save === undefined) return;
  if (!save || typeof save !== 'object' || Array.isArray(save)) return fail();
  const horse = save as Record<string, unknown>;
  for (const key of ['total', 'term_start', 'term_id', 'free_at', 'gold_used']) {
    const value = horse[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > (key === 'total' ? 32767 : 0x7fffffff)) fail();
  }
  if (horse.claimed !== undefined && (!Array.isArray(horse.claimed) || horse.claimed.some(value => typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0))) fail();
  const day = horse.gold_date;
  if (day !== undefined && day !== '') {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail();
    const date = new Date(day + 'T00:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) fail();
  }
}


/** Keep older optional fields and retired wish libraries; reject malformed present evidence. */
export function assertJadeDrawActivitySave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = (): never => { throw Error('天工原石存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail();
  const save = (raw as Record<string, unknown>).jade;
  if (save === undefined) return;
  if (!save || typeof save !== 'object' || Array.isArray(save)) return fail();
  const jade = save as Record<string, unknown>;
  for (const key of ['total', 'term_start', 'term_id', 'free_at', 'gold_used']) {
    const value = jade[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > (key === 'total' ? 32767 : 0x7fffffff)) fail();
  }
  if (jade.claimed !== undefined && (!Array.isArray(jade.claimed) || jade.claimed.some(value => typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0))) fail();
  const day = jade.gold_date;
  if (day !== undefined && day !== '') {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail();
    const date = new Date(day + 'T00:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) fail();
  }
  if (jade.first_red !== undefined && jade.first_red !== 0 && jade.first_red !== 1) fail();
  const wish = jade.wish;
  if (wish !== undefined) {
    if (!wish || typeof wish !== 'object' || Array.isArray(wish)) return fail();
    for (const [key, value] of Object.entries(wish)) {
      if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) > 0x7fffffff || typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 0x7fffffff) fail();
    }
  }
}

export function assertActivityDrawSave(raw: unknown, previous?: unknown): void {
  assertHorseDrawActivitySave(raw);
  assertJadeDrawActivitySave(raw);
  assertPointDrawActivitySave(raw);
  assertConsumeActivitySave(raw, previous);
  assertUpLevelActivitySave(raw, previous);
  assertChargeActivitySave(raw, previous);
  assertWeekendActivitySave(raw, previous);
}

/** Preserve old optional point counters and retired wish histories without coercion. */
export function assertPointDrawActivitySave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = (): never => { throw Error('点将台存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail();
  const save = (raw as Record<string, unknown>).pjsets;
  if (save === undefined) return;
  if (!save || typeof save !== 'object' || Array.isArray(save)) return fail();
  const point = save as Record<string, unknown>;
  for (const key of ['term_start', 'term_id', 'wish', 'remain', 'free_at', 'gold_used']) {
    const value = point[key];
    if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 0x7fffffff)) fail();
  }
  if (point.first_red !== undefined && point.first_red !== 0 && point.first_red !== 1) fail();
  if (point.had !== undefined) {
    if (!point.had || typeof point.had !== 'object' || Array.isArray(point.had)) return fail();
    for (const [key, value] of Object.entries(point.had)) {
      if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) > 0x7fffffff || typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 0x7fffffff) fail();
    }
  }
  const day = point.gold_date;
  if (day !== undefined && day !== '') {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail();
    const date = new Date(day + 'T00:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) fail();
  }
}

function assertDrawState(player: Player, validate: (raw: unknown) => void): void {
  try { player.readValidated('activity', validate); }
  finally { player.repo.setModuleValidator('activity', assertActivityDrawSave); }
}
export function assertHorseDrawState(player: Player): void {
  assertDrawState(player, assertHorseDrawActivitySave);
}
export function assertJadeDrawState(player: Player): void {
  assertDrawState(player, assertJadeDrawActivitySave);
}
export function assertPointDrawState(player: Player): void {
  assertDrawState(player, assertPointDrawActivitySave);
}
export function assertConsumeState(player: Player): void {
  try { assertConsumeAuthority(player); }
  finally { player.repo.setModuleValidator('activity', assertActivityDrawSave); }
}
export function assertUpLevelState(player: Player): void {
  try { assertUpLevelAuthority(player); }
  finally { player.repo.setModuleValidator('activity', assertActivityDrawSave); }
}
export function assertChargeState(player: Player): void {
  try { assertChargeAuthority(player); }
  finally { player.repo.setModuleValidator('activity', assertActivityDrawSave); }
}
export function assertWeekendState(player: Player): void {
  try { assertWeekendAuthority(player); }
  finally { player.repo.setModuleValidator('activity', assertActivityDrawSave); }
}
