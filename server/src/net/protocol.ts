/**
 * 协议表加载与访问。
 * 协议表由 tools/extract_protocol.js 从客户端 main.min js 中导出。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Schema, SchemaTable } from './codec.ts';
import type { ServerConfig } from '../core/config.ts';

export interface ProtocolRegistry {
  /** 客户端 -> 服务器 */
  send: SchemaTable;
  /** 服务器 -> 客户端 */
  recv: SchemaTable;
  /** 协议号 -> 常量名列表（同时存在 S/R 两个名字） */
  cmds: Record<string, string[]>;
  name(cmd: number): string;
  sendSchema(cmd: number): Schema | undefined;
  recvSchema(cmd: number): Schema | undefined;
  stats(): { send: number; recv: number };
}

function loadJson(file: string): Record<string, unknown> {
  if (!fs.existsSync(file)) {
    throw new Error(`协议表缺失: ${file}（请先运行 tools/extract_protocol.js 导出）`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
}

function normalize(raw: Record<string, unknown>): SchemaTable {
  const out: SchemaTable = {};
  for (const [k, v] of Object.entries(raw)) {
    out[Number(k)] = v as Schema;
  }
  return out;
}

export function loadProtocol(cfg: ServerConfig): ProtocolRegistry {
  const dir = cfg.protocolDir;
  const send = normalize(loadJson(path.join(dir, 'send.json')));
  const recv = normalize(loadJson(path.join(dir, 'recv.json')));
  const cmds = loadJson(path.join(dir, 'cmds.json')) as Record<string, string[]>;

  const namesByCmd = new Map<number, string>();
  for (const [num, list] of Object.entries(cmds)) {
    const n = Number(num);
    const names = Array.isArray(list) ? list : [String(list)];
    // 优先用 R 前缀名（服务端视角，下发的协议名更常用）
    const pick = names.find((x) => x.startsWith('R')) ?? names[0];
    namesByCmd.set(n, pick ?? String(n));
  }

  return {
    send,
    recv,
    cmds,
    name(cmd: number): string {
      return namesByCmd.get(cmd) ?? String(cmd);
    },
    sendSchema(cmd: number): Schema | undefined {
      return send[cmd];
    },
    recvSchema(cmd: number): Schema | undefined {
      return recv[cmd];
    },
    stats() {
      return { send: Object.keys(send).length, recv: Object.keys(recv).length };
    },
  };
}
