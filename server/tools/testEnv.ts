/**
 * 测试用的最小依赖环境（给配置级/战斗级自检脚本共用）。
 * 不连服务端、不碰数据库。
 */
import type { GameData } from '../src/data/configLoader.ts';

/** 构造 world.deps 的最小实现（战斗/配置代码只用到 data / config / zoneId） */
export function WORLD_DEPS(data: GameData): Record<string, unknown> {
  return {
    data,
    config: { zoneId: 1, publicHost: '127.0.0.1' },
    repo: {},
    protocol: { name: (n: number) => String(n) },
  };
}
