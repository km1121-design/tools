// アプリの主な流れ（ブラウザで実際に動かす）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, openApp, setTime, shared, lastShared, pick, names, loadGas } from './helpers.mjs';

let srv, browser;
before(async () => { srv = await startServer(); browser = await launch(); });
after(async () => { await browser.close(); srv.server.close(); });

const DAY = '2026-12-07';
const at = hm => `${DAY}T${hm}:00+09:00`;

test('同梱の部品だけで開ける（外のサイトに取りに行かない）', async () => {
  const { page, context, errors, external } = await openApp(browser, srv.base, { time: at('09:00') });
  assert.equal(await page.locator('text=今日の配送準備').count() > 0, true);
  assert.equal(await page.evaluate(() => typeof L), 'object', '地図の部品（Leaflet）が読めていない');
  const bg = await page.evaluate(() => getComputedStyle(document.querySelector('button[onclick^="prepToggle"]')).borderRadius);
  assert.notEqual(bg, '0px', '見た目の CSS が効いていない');
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('出発報告 → 納品完了（LINEなし）→ 完了報告済み', async () => {
  const { page, context, gas, errors } = await openApp(browser, srv.base, { time: at('09:10') });
  await pick(page, [1, 2]);
  await page.click('text=配送先を決定してLINEで出発報告');
  await page.waitForTimeout(300);
  assert.match(await lastShared(page), /^【海老徳出発報告】2026\/12\/7 テスト/);
  await page.click('button[onclick="completeStore(1)"]');
  await page.click('button[onclick="completeStore(2)"]');
  assert.equal((await shared(page)).length, 1, '納品完了でLINEを開いた');
  await page.locator('button[onclick="sendCompletion()"]').first().click();
  await page.waitForTimeout(300);
  assert.match(await lastShared(page), /^【海老徳完了報告】2026\/12\/7 テスト/);
  assert.equal(await page.locator('text=✓ 完了報告済み').count(), 1);
  await page.waitForTimeout(3000);
  const rows = gas.sheets['配送記録'].data.slice(1).map(r => r[0]);
  assert.deepEqual(rows.sort(), ['2026-12-07_1_テスト', '2026-12-07_2_テスト']);
  await page.reload();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('text=✓ 完了報告済み').count(), 1, '開き直すと完了報告済みが消えた');
  assert.deepEqual(errors, []);
  await context.close();
});

test('出発後に箱数を変えたら、訂正の出発報告を案内する', async () => {
  const { page, context } = await openApp(browser, srv.base, { time: at('09:10') });
  await pick(page, [1, 2]);
  await page.click('text=配送先を決定してLINEで出発報告');
  await page.waitForTimeout(300);
  await page.evaluate(() => { quantities[1] = 3; saveState(); render(); });
  await page.click('text=出発報告（訂正）をLINEで送る');
  await page.waitForTimeout(300);
  assert.match(await lastShared(page), /^【海老徳出発報告（訂正）】/);
  assert.match(await lastShared(page), /白樺: 3箱/);
  assert.equal(await page.locator('text=出発報告のあとに配送先').count(), 0);
  await context.close();
});

test('桃源郷があって10時15分を過ぎたら、出発前に確認を出す', async () => {
  const { page, context } = await openApp(browser, srv.base, { time: at('10:30') });
  await pick(page, [1, 13]);
  await page.click('text=配送先を決定してLINEで出発報告');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#late').isVisible(), true);
  assert.equal((await shared(page)).length, 0);
  await page.click('button[onclick="lateConfirmed()"]');
  await page.waitForTimeout(300);
  assert.equal((await shared(page)).length, 1);
  assert.equal(await page.locator('#alert').isVisible(), true, '時間指定のお知らせが出ない');
  await context.close();
});

test('おすすめ順（故郷・焼き三昧がある日）と、今日の店だけの順序変更', async () => {
  const { page, context } = await openApp(browser, srv.base, { time: at('09:00') });
  await pick(page, [1, 2, 4, 5, 7, 8, 10, 25, 11, 13, 14, 17, 19, 21]);
  await page.click('button[onclick="applyRecommendation()"]');
  assert.deepEqual(await names(page), ['白樺', 'エスペロ', '福炎や', 'ダイヤモンドフィッシュ', '多助', 'のとじ 能登治', 'とうげんきょう 桃源郷', 'ふじみ 藤海', '和食の故郷', '大衆酒場 焼き三昧 神田店', '赤兵衛', 'カポペリカーノ', 'いっそん 一村', 'ぱんから 蛮殼']);
  await page.evaluate(() => toggleEdit());
  assert.equal(await page.locator('button[onclick^="moveItem("]').count() > 0, true);
  assert.equal(await page.evaluate(() => routeList.filter(editVisible).length), 14);
  await context.close();
});

test('開いたまま日付が変わったら、今日の準備から始める（前日の内容を今日の記録にしない）', async () => {
  const gas = loadGas();
  const { page, context } = await openApp(browser, srv.base, { time: at('09:10'), gas });
  await pick(page, [1, 2]);
  await page.click('text=配送先を決定してLINEで出発報告');
  await page.click('button[onclick="completeStore(1)"]');
  await page.waitForTimeout(3000);
  await setTime(page, '2026-12-08T08:30:00+09:00');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => dayPhase), 'prep');
  assert.equal(await page.evaluate(() => Object.keys(itemStatuses).length), 0);
  await page.waitForTimeout(3000);
  const hist = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('delivery-route-history-v1') || '{}')));
  assert.deepEqual(hist, ['2026-12-07']);
  assert.equal(gas.sheets['配送記録'].data.slice(1).some(r => r[1] === '2026-12-08'), false);
  await context.close();
});
