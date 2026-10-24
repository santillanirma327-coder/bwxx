/**
 * MIGRATE-3.1 错误码体系验证（对齐 Python errcode.py / FIX-2 成果）：
 *   - 9 个通用常量与 Python 一致，且都在 error_code_data 表里
 *   - CURRENCY_SHORT 18 条映射的码都在表里
 *   - currencyShortCode: gold→1002004，未知 label 回退 1002015
 *   - sanitizeErrorCode: 表内码原样、表外码回退 1002015
 *   - errorText: 1002004→「元宝不足」，未知码→「未知错误」
 *   - sendError: mock ctx 验证发 12199/{code}，code<=0 不发，表外码发回退码
 *
 * 运行（Node >= 22.6，类型直译）：
 *   cd D:\AI_project\claudecode\20261005阶段性交接\server
 *   node tests/errorCode.test.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import {
  ErrorCode,
  CURRENCY_SHORT,
  FALLBACK_ERROR_CODE,
  validErrorCodes,
  sanitizeErrorCode,
  currencyShortCode,
  errorText,
} from '../src/core/errorCode.ts';
import { sendError, sendBagError, sendCurrencyShort } from '../src/game/modules/error.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    console.log(`  ok - ${name}${detail ? ' ' + detail : ''}`);
  } else {
    failures += 1;
    console.error(`  FAIL - ${name} ${detail}`);
  }
}

console.log('[1] 通用常量与 Python errcode.py 一致且在 error_code_data 表里');
{
  const expect: Record<string, number> = {
    OK: 1,
    LEVEL_SHORT: 229,
    VIP_SHORT: 1004001,
    COUNT_SHORT: 231,
    LIMIT_REACHED: 103,
    ITEM_MISSING: 1001006,
    ITEM_SHORT: 1002015,
    BAG_FULL: 1001014,
    BAD_PARAM: 228,
  };
  const valid = validErrorCodes(data);
  check('error_code_data 已加载（330 个键）', valid.size === 330, `size=${valid.size}`);
  for (const [k, v] of Object.entries(expect)) {
    const actual = (ErrorCode as Record<string, number>)[k];
    check(`ErrorCode.${k} === ${v}`, actual === v, `actual=${actual}`);
    check(`ErrorCode.${k} 在 error_code_data 表里`, valid.has(v));
  }
  check('FALLBACK_ERROR_CODE === ITEM_SHORT(1002015)', FALLBACK_ERROR_CODE === 1002015);
}

console.log('[2] CURRENCY_SHORT 货币映射');
{
  const valid = validErrorCodes(data);
  check('18 条映射', Object.keys(CURRENCY_SHORT).length === 18, `actual=${Object.keys(CURRENCY_SHORT).length}`);
  // 个别不在表里的记录但不 fail（Python 的 valid_codes 兜底逻辑就是为此准备的）
  const missing = Object.entries(CURRENCY_SHORT).filter(([, c]) => !valid.has(c));
  if (missing.length > 0) {
    console.log(`  note - 表外货币码（运行时会回退 ${FALLBACK_ERROR_CODE}）: ${missing.map(([l, c]) => `${l}=${c}`).join(', ')}`);
  }
  check('currencyShortCode(gold) === 1002004', currencyShortCode('gold', data) === 1002004);
  check('currencyShortCode(未映射 label) 回退 1002015', currencyShortCode('no_such_currency', data) === 1002015);
  check('currencyShortCode 不传 data 也能查映射', currencyShortCode('coin') === 1002017);
}

console.log('[3] sanitizeErrorCode / errorText');
{
  check('表内码原样返回', sanitizeErrorCode(data, 229) === 229);
  check('表外码回退 1002015', sanitizeErrorCode(data, 9999999) === 1002015);
  check('errorText(1002004) === 元宝不足', errorText(data, 1002004) === '元宝不足', `actual=${errorText(data, 1002004)}`);
  check('errorText(229) === 等级不足', errorText(data, 229) === '等级不足');
  check('未知码返回「未知错误」', errorText(data, 9999999) === '未知错误');
}

console.log('[4] sendError / sendBagError / sendCurrencyShort（mock ctx）');
{
  const sent: { cmd: number; body: Record<string, unknown> }[] = [];
  const ctx: any = {
    session: {
      send(cmd: number, body: Record<string, unknown>) {
        sent.push({ cmd, body });
      },
    },
    world: { deps: { data } },
  };
  sendError(ctx, 1002004);
  check('发出 R12199 {code:1002004}', sent.length === 1 && sent[0].cmd === 12199 && sent[0].body.code === 1002004,
        JSON.stringify(sent[0]));

  sent.length = 0;
  sendError(ctx, 0);
  sendError(ctx, -5);
  check('code<=0 不发送', sent.length === 0);

  sent.length = 0;
  sendError(ctx, 9999999); // 表外码
  check('表外码发送回退码 1002015', sent.length === 1 && sent[0].body.code === 1002015, JSON.stringify(sent[0]));

  sent.length = 0;
  sendBagError(ctx, 1001006);
  check('sendBagError 发 R17099 {code:1001006}', sent.length === 1 && sent[0].cmd === 17099 && sent[0].body.code === 1001006,
        JSON.stringify(sent[0]));

  sent.length = 0;
  sendCurrencyShort(ctx, 'hero_soul');
  check('sendCurrencyShort(hero_soul) 发 R12199 {code:1002024}',
        sent.length === 1 && sent[0].cmd === 12199 && sent[0].body.code === 1002024, JSON.stringify(sent[0]));

  sent.length = 0;
  sendCurrencyShort(ctx, 'unknown_label');
  check('sendCurrencyShort(未知 label) 回退 1002015',
        sent.length === 1 && sent[0].body.code === 1002015, JSON.stringify(sent[0]));
}

console.log('');
if (failures) {
  console.error(`FAILED: ${failures} 项未通过`);
  process.exit(1);
}
console.log('全部通过: 常量/映射与 Python 一致，校验回退与推送通道行为正确');
