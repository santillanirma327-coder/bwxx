import type http from 'node:http';

export function writeJson(res: http.ServerResponse, code: number, data: unknown): void {
  const text = JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}
