// シートのスクリプト（apps-script/delivery-route.gs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, TOKEN } from './helpers.mjs';

test('同じ日・同じ店でも、ドライバーごとに別の行になる', () => {
  const { post, sheets } = loadGas();
  const item = { storeId: 1, name: '白樺', qty: 1, done: true, time: '09:40' };
  assert.equal(post({ action: 'saveDay', code: '1111', date: '2026-12-07', items: [item] }).ok, true);
  assert.equal(post({ action: 'saveDay', code: '2222', date: '2026-12-07', items: [item] }).ok, true);
  assert.deepEqual(sheets['配送記録'].data.slice(1).map(r => r[0]).sort(), ['2026-12-07_1_テスト', '2026-12-07_1_八木']);
});

test('間違った利用コードが続いたら、しばらく誰のコードも確かめない', () => {
  const { post, value } = loadGas();
  assert.equal(post({ action: 'login', code: '1111' }).user, 'テスト');
  for (let i = 0; i < value('FAIL_LIMIT') - 1; i++) assert.equal(post({ action: 'login', code: String(900000 + i) }).error, 'user');
  assert.equal(post({ action: 'login', code: '999999' }).error, 'user');
  // 上限に達したので、正しいコードでも当たり外れを教えない
  assert.equal(post({ action: 'login', code: '1111' }).error, 'locked');
  assert.equal(post({ action: 'login', code: '123456' }).error, 'locked');
});

test('合言葉が違えば数えない', () => {
  const { ctx } = loadGas();
  for (let i = 0; i < 50; i++) JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ token: 'wrong', action: 'login', code: '1' }) } }).text);
  const ok = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ token: TOKEN, action: 'login', code: '1111' }) } }).text);
  assert.equal(ok.user, 'テスト');
});
