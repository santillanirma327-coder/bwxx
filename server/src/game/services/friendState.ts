import type { Repo } from '../../db/repo.ts';

export interface FriendNode {
  friends: number[]; blocked: number[]; requests: number[]; given: number[]; accepted: number[]; inbox: number[];
  signature: string; givenTotal?: number;
}
export interface FriendState { day: string; users: Record<string, FriendNode> }
export const friendStateKey = (zone: number) => `friend:${zone}`;

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Validate the shared achievement sources without changing daily state or inventing old history. */
export function assertFriendProgressState(value: unknown): asserts value is FriendState {
  if (!object(value) || !object(value.users)) throw Error('好友进度存档异常');
  for (const user of Object.values(value.users)) {
    if (!object(user) || !Array.isArray(user.friends) || !user.friends.every(integer) ||
        (user.givenTotal !== undefined && !integer(user.givenTotal))) throw Error('好友进度存档异常');
  }
}

/** The graph has no Player cache: every read checks the actual zone-wide SQL row. */
export function readFriendState(repo: Repo, zone: number): FriendState | undefined {
  const raw = repo.getGlobal(friendStateKey(zone));
  if (raw === undefined) return undefined;
  const state: unknown = JSON.parse(raw);
  assertFriendProgressState(state);
  return state;
}

/** Friendship achievements read durable relations, including offline players. Old history is not invented. */
export function friendProgress(repo: Repo, zone: number, rid: number): { count: number; given: number } {
  const user = readFriendState(repo, zone)?.users[String(rid)];
  return { count: user?.friends.length ?? 0, given: user?.givenTotal ?? 0 };
}
