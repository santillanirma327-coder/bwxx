import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2] ?? 'local';
const url = process.argv[3];
if (mode === 'network' && url !== 'ws://127.0.0.1:19001') throw new Error('Network acceptance requires isolated server on 19001');
const out = path.join(root, 'data', `acceptance-${mode}-${Date.now()}`);
fs.mkdirSync(out, { recursive: true });
console.log(out);
const results = [];
const files = ['tests', 'tools'].flatMap(dir => fs.readdirSync(path.join(root, dir))
  .filter(f => /(?:Test\d*|\.test)\.ts$/.test(f)).map(f => `${dir}/${f}`));
for (const file of files) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const network = /WsClient|WebSocket|fetch\(/.test(source);
  if (network !== (mode === 'network')) continue;
  // These require an existing specific account or a cross-restart workflow.
  if (/guildRealAccountTest|guildPersistTest/.test(file) || /rid:\s*100000000027n/.test(source)) {
    results.push({ file, status: 'manual', reason: 'Existing-account / restart fixture required' });
    continue;
  }
  if (network && !source.includes("process.argv[2] ?? 'ws://127.0.0.1:9001'")) {
    results.push({ file, status: 'manual', reason: 'Endpoint needs audit' });
    continue;
  }
  const start = Date.now();
  const result = await new Promise(resolve => {
    const child = spawn(process.execPath, [file, ...(network ? [url] : [])], { cwd: root, windowsHide: true });
    let output = ''; let timedOut = false;
    child.stdout.on('data', b => output += b.toString());
    child.stderr.on('data', b => output += b.toString());
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 120000);
    child.on('error', e => output += String(e));
    child.on('close', code => {
      clearTimeout(timer);
      const log = file.replaceAll('/', '_') + '.log';
      fs.writeFileSync(path.join(out, log), output);
      // Several legacy scripts exit zero even after printing failed assertions.
      const assertionFailure = /\[NG\]|❌|\bFAIL(?:ED)?\b|(?:^|[/／,，])\s*[1-9]\d*\s*失败|失败\s*[:：]\s*[1-9]|[1-9]\d*项未通过/m.test(output);
      const hasChecks = /check\(|assert[.(]|throw new Error/.test(source);
      resolve({ file, status: timedOut ? 'timeout' : code !== 0 || assertionFailure ? 'fail' : hasChecks ? 'pass' : 'observed', code, seconds: (Date.now() - start) / 1000, log });
    });
  });
  results.push(result);
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`${result.status}: ${file} (${result.seconds}s)`);
}
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.reduce((a, r) => { a[r.status] = (a[r.status] ?? 0) + 1; return a; }, {})));
process.exitCode = results.some(r => r.status === 'fail' || r.status === 'timeout') ? 1 : 0;
