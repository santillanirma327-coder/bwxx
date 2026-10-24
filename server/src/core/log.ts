/** 极简日志（零依赖），带颜色与等级过滤 */
import fs from 'node:fs';
import path from 'node:path';

export const LogLevel = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 99,
} as const;

export type LogLevelName = keyof typeof LogLevel;

const COLOR: Record<string, string> = {
  debug: '\x1b[90m',
  info: '\x1b[36m',
  warn: '\x1b[33m',
  error: '\x1b[31m',
  reset: '\x1b[0m',
};

let currentLevel: number = LogLevel.info;
let fileStream: fs.WriteStream | null = null;

export function initLog(level: LogLevelName = 'info', file?: string): void {
  currentLevel = LogLevel[level];
  if (file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fileStream = fs.createWriteStream(file, { flags: 'a' });
  }
}

function ts(): string {
  const d = new Date();
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

function write(level: LogLevelName, tag: string, args: unknown[]): void {
  if (LogLevel[level] < currentLevel) return;
  const text = args
    .map((a) => {
      if (typeof a === 'string') return a;
      if (a instanceof Error) return a.stack ?? a.message;
      if (typeof a === 'bigint') return a.toString();
      try {
        return JSON.stringify(a, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
      } catch {
        return String(a);
      }
    })
    .join(' ');
  const line = `${ts()} [${level.toUpperCase().padEnd(5)}] [${tag}] ${text}`;
  const color = COLOR[level] ?? '';
  const out = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
  out.write(`${color}${line}${COLOR.reset}\n`);
  if (fileStream) fileStream.write(line + '\n');
}

export interface Logger {
  debug(...a: unknown[]): void;
  info(...a: unknown[]): void;
  warn(...a: unknown[]): void;
  error(...a: unknown[]): void;
  child(tag: string): Logger;
}

export function createLogger(tag: string): Logger {
  return {
    debug: (...a) => write('debug', tag, a),
    info: (...a) => write('info', tag, a),
    warn: (...a) => write('warn', tag, a),
    error: (...a) => write('error', tag, a),
    child: (sub: string) => createLogger(`${tag}:${sub}`),
  };
}

export const log = createLogger('main');
