import type { Repo } from '../../db/repo.ts';

export interface FriendNode {
  friends: number[]; blocked: number[]; requests: number[]; given: number[]; accepted: number[]; inbox: number[];
  signature: string; givenTotal?: number;
}
export interface FriendState { day: string; users: Record<string, FriendNode> }
export const friendStateKey = (zone: number) => `friend:${zone}`;

/** Friendship achievements read durable relations, including offline players. Old history is not invented. */
export function friendProgress(repo: Repo, zone: number, rid: number): { count: number; given: number } {
  const raw = repo.getGlobal(friendStateKey(zone));
  if (!raw) return { count: 0, given: 0 };
  const user = (JSON.parse(raw) as FriendState).users[String(rid)];
  return { count: user?.friends.length ?? 0, given: Number(user?.givenTotal ?? 0) };
}
