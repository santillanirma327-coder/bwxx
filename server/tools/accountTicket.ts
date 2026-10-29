// Trusted local issuer. Never put AUTH_SECRET in client assets or the repository.
import {loadConfig} from '../src/core/config.ts';
import {issueLoginTicket} from '../src/game/services/accessPolicy.ts';
const args = process.argv.slice(2), cfg = loadConfig();
const option = (key: string, fallback: string) => args.includes(key) ? args[args.indexOf(key) + 1] : fallback;
const account = option('--account', '');
if (!account) throw Error('用法：node tools/accountTicket.ts --account 账号 [--zone 1] [--ttl 900] [--url] [--origin https://游戏域名]');
const ticket = issueLoginTicket(cfg.authSecret, account, Number(option('--zone', String(cfg.zoneId))), Number(option('--ttl', '900')));
if (args.includes('--url')) {
  const origin = new URL(option('--origin', `http://${cfg.publicHost}:${cfg.httpPort}`));
  if (!['http:', 'https:'].includes(origin.protocol)) throw Error('登录链接仅支持HTTP/HTTPS');
  const url = new URL('/index.html', origin);
  url.hash = new URLSearchParams({'bwxx-account': account, 'bwxx-ticket': ticket}).toString();
  console.log(url.href);
} else console.log(ticket);
