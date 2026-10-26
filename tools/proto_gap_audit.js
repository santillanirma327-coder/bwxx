#!/usr/bin/env node
/**
 * proto_gap_audit.js -- **缺口审计**：客户端会发、但服务端没注册处理器的协议。
 *
 *   node tools/proto_gap_audit.js            # 打印摘要
 *   node tools/proto_gap_audit.js --full     # 打印全部缺口（含客户端宿主函数与行号）
 *   node tools/proto_gap_audit.js --md       # 生成 docs/reverse/protocol-gaps.md
 *
 * ## 判据（比按函数名扫更可靠）
 *
 * ① **客户端会发什么** = `server/data/protocol/send.json` 的全部键
 *    （这张表就是从客户端 `NProtoNum.S<号>` 导出的，994 条）；
 * ② **服务端注册了什么** = createModules启用模块的实际register调用（包含数字/循环注册）；
 * ③ 候选缺口 = 客户端静态引用且不在实际注册表中的协议。
 *
 * ⚠️ 缺口**不等于**"功能不可用"：网关默认不回应未注册协议；仅显式打开defaultReply后才按schema回默认包
 *    （code/res为1，其他数值0、数组为空），不代表业务执行成功。
 *    真正要判断优先级，还得看客户端宿主函数名（本脚本会带出来）。
 */
'use strict';
const fs = require('fs');
const path = require('path');

async function main() {
const ROOT = path.resolve(__dirname, '..');
const SEND = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/protocol/send.json'), 'utf8'));
const CLIENT = path.join(ROOT, 'reference/third-party/main.beautified.js');


const client = fs.readFileSync(CLIENT, 'utf8');
/** 行首表（用于把 offset 换成行号；客户端 16 万行，逐次线性扫会慢到不可用） */
const lineStarts = [0];
for (let i = 0; i < client.length; i++) if (client.charCodeAt(i) === 10) lineStarts.push(i + 1);
const lineOf = (off) => {
  let lo = 0, hi = lineStarts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= off) lo = mid; else hi = mid - 1; }
  return lo + 1;
};
/** 向前找最近的 `prototype.名字=function`（谁发的） */
const ownerFn = (off) => {
  const seg = client.slice(Math.max(0, off - 4000), off);
  const m = [...seg.matchAll(/prototype\.(\w+)\s*=\s*function/g)].pop();
  const end=client.indexOf('__reflect(',off),owner=end>=0?client.slice(end,end+180).match(/__reflect\(([\w$]+)\.prototype/):null;
  return (owner?owner[1]+'.':'')+(m?m[1]:'?');
};

/** Run exactly the enabled module registry, including numeric and loop registrations. */
const {pathToFileURL}=require('node:url');
const {createModules}=await import(pathToFileURL(path.join(ROOT,'server/src/game/modules/index.ts')).href);
const {createRegistry}=await import(pathToFileURL(path.join(ROOT,'server/src/net/gateway.ts')).href);
const registry=createRegistry(),srv=new Map();
for(const mod of createModules())mod.register({on(cmd,handler){registry.set(cmd,handler);srv.set(cmd,[mod.name]);}});
const registeredNotInSend=[...srv.keys()].filter(c=>!Object.hasOwn(SEND,c)).sort((a,b)=>a-b);
if(!process.argv.includes('--json'))console.log('启用模块实际注册：'+registry.size+' 个协议，重复注册0；未出现在发送表 '+registeredNotInSend.length+' 个');

const all = Object.keys(SEND).map(Number).sort((a, b) => a - b);

/**
 * ★★ **"客户端真的会发"集合** —— 光看 `send.json` 会把一堆历史遗留/被裁剪的协议算进缺口
 * （994 条里有一大半客户端代码里根本没有发送点）。这里扫两种真实写法：
 *   ① `NProtoNum.S<号>`（正常写法）  ② `snMsg(<号>, …)`（HeroCtrl 里的简写壳）
 */
const liveSent = new Set();
for (const m of client.matchAll(/NProtoNum\.S(\d{3,5})\b/g)) liveSent.add(Number(m[1]));
for (const m of client.matchAll(/\bsnMsg\(\s*(\d{3,5})\s*,/g)) liveSent.add(Number(m[1]));

const missing = all.filter((c) => !srv.has(c));
/** 真缺口 = 客户端有发送点 && 服务端没注册 */
const realGaps = missing.filter((c) => liveSent.has(c));
const deadEntries = all.filter((c) => !liveSent.has(c));

/** 给缺口协议带上客户端宿主函数（`NProtoNum.S<号>` 与 `snMsg(<号>,…)` 两种写法都收） */
function clientSenders(cmd) {
  const out = [];
  for (const m of client.matchAll(new RegExp(`NProtoNum\\.S${cmd}\\b`, 'g'))) out.push(`${ownerFn(m.index)}@${lineOf(m.index)}`);
  for (const m of client.matchAll(new RegExp(`\\bsnMsg\\(\\s*${cmd}\\s*,`, 'g'))) out.push(`${ownerFn(m.index)}@${lineOf(m.index)}`);
  return [...new Set(out)];
}

const byPrefix = new Map();
for (const c of realGaps) {
  const p = String(c).slice(0, 2);
  if (!byPrefix.has(p)) byPrefix.set(p, []);
  byPrefix.get(p).push(c);
}

const auditDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const revision=require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8'}).trim();
const summary={date:auditDate,revision,registered:registry.size,registeredInSend:all.length-missing.length,registeredNotInSend,
 sendSchema:all.length,clientReferences:liveSent.size,missing:missing.length,candidateGaps:realGaps.length,
 schemaWithoutClientReference:deadEntries.length,duplicates:0,
 gaps:realGaps.map(cmd=>({cmd,senders:clientSenders(cmd)})),
 modules:[...new Set([...srv.values()].flat())]};
if(process.argv.includes('--json')){console.log(JSON.stringify(summary));return;}
console.log('协议表 '+all.length+' 条；已注册其中 '+summary.registeredInSend+' 条，未注册 '+missing.length+' 条');
console.log('客户端静态引用 '+liveSent.size+' 个协议，候选缺口 '+realGaps.length+' 条；不保证入口可达或功能已开放。');
console.log('段  候选缺口数   号段示例');
for (const [p,list]of [...byPrefix.entries()].sort((a,b)=>b[1].length-a[1].length))console.log(p+'xx '+list.length+' '+list.slice(0,14).join(' ')+(list.length>14?' …':''));

if (process.argv.includes('--full') || process.argv.includes('--md')) {
  const lines = [];
  lines.push('# 协议入口候选缺口（当前启用模块运行注册对照）', '');
  lines.push(`> 由 \`node tools/proto_gap_audit.js --md\` 生成（${auditDate}，代码${revision.slice(0,7)}）。`);
  lines.push(`> 协议表 ${all.length} 条 ⇒ 已注册 ${all.length - missing.length} 条、未注册 ${missing.length} 条；`);
  lines.push(`> 客户端有静态引用的 ${liveSent.size} 条 ⇒ **候选缺口 ${realGaps.length} 条**。`);
  lines.push('>', '> 通过createModules逐个register到真实createRegistry计数，包含数字/循环注册，不统计未启用模块；重复注册会使脚本失败。', '> 静态引用不保证运行时可达或功能已开放；已注册也不等于业务完整，仍须验真实效果/收益/存档。', '>', '> 默认defaultReply=false，未注册协议只记诊断而不回包；仅显式开启且有回包schema时返回默认值（code/res为1，其他数值0、数组空），不代表业务成功。');
  lines.push('> 挑优先级时需核对客户端宿主、功能门槛和实际入口。', '');
  for (const [p, list] of [...byPrefix.entries()].sort((a, b) => a[1][0] - b[1][0])) {
    lines.push(`## ${p}xx（${list.length} 条）`, '');
    lines.push('| 协议 | 客户端发送点（宿主函数@行） |', '|---|---|');
    for (const c of list) {
      const s = clientSenders(c);
      lines.push(`| \`S${c}\` | ${s.length ? s.join('<br>') : '(找不到发送点)'} |`);
    }
    lines.push('');
  }
  const out = path.join(ROOT, 'docs/reverse/protocol-gaps.md');
  if(process.argv.includes('--md')){fs.writeFileSync(out,lines.join('\n').trimEnd()+'\n','utf8');console.log('清单写到 '+path.relative(ROOT,out)+'（候选缺口 '+realGaps.length+' 条）');}
  if (process.argv.includes('--full')) for (const c of realGaps) console.log(`  S${c}  ${clientSenders(c).join(', ')}`);
}

}
main().catch(error=>{console.error(error);process.exitCode=1});
