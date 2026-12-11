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

// シートの「店舗一覧」に、アプリに入っている一覧を書き写す（順番は id の並びで指定）
async function seedCatalog(page, gas, order, edit = () => {}) {
  const stores = await page.evaluate(() => BUILTIN_STORES);
  const byId = new Map(stores.map(s => [s.id, s]));
  const sh = gas.sheets['店舗一覧'];
  sh.data.splice(1);
  order.forEach((id, i) => {
    const s = Object.assign({ use: '' }, byId.get(id) || { id, name: '新しいお店', address: '千代田区1-1' });
    edit(s);
    const d = s.deadline || {};
    sh.data.push([String(i + 1), String(s.id), s.name, s.address || '', s.category || '', s.payment || '', s.frequency || '', s.timeLimit || '', d.ideal || '', d.latest || '', d.departBy || '', s.note || '', s.use]);
  });
}

test('シートの店舗一覧を直すと、準備中のスマホは新しい標準ルートになる', async () => {
  const gas = loadGas();
  const { page, context, errors } = await openApp(browser, srv.base, { time: at('09:00'), gas });
  assert.ok(gas.sheets['店舗一覧'], '店舗一覧のタブができていない');
  const builtin = await page.evaluate(() => BUILTIN_STORES.map(s => s.id));
  // 白樺とエスペロを入れ替え、新しい店(99)を3番目に、相馬屋(24)は「停止」
  const order = [2, 1, 99, ...builtin.filter(id => ![1, 2].includes(id))];
  await seedCatalog(page, gas, order, s => { if (s.id === 24) s.use = '停止'; if (s.id === 2) s.note = 'シートで直した注意書き'; });
  await page.evaluate(() => loadStoreInfo());
  await page.waitForTimeout(300);
  const ids = await page.evaluate(() => routeList.map(i => i.id));
  assert.deepEqual(ids.slice(0, 3), [2, 1, 99]);
  assert.equal(ids.includes(24), false);
  assert.equal(await page.evaluate(() => routeList.find(i => i.id === 2).note), 'シートで直した注意書き');
  // 開き直しても（電波が無くても）スマホに残した一覧を使う
  await page.reload();
  await page.waitForTimeout(500);
  assert.deepEqual((await page.evaluate(() => routeList.map(i => i.id))).slice(0, 3), [2, 1, 99]);
  // 桃源郷の時間指定もシートから
  assert.deepEqual(await page.evaluate(() => routeList.find(i => i.id === 13).deadline), { ideal: '11:00', latest: '11:30', departBy: '10:15' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('配送中のスマホは、店舗一覧が変わってもその日の順番のまま', async () => {
  const gas = loadGas();
  const { page, context } = await openApp(browser, srv.base, { time: at('09:00'), gas });
  await pick(page, [1, 2, 3]);
  await page.click('text=配送先を決定してLINEで出発報告');
  const builtin = await page.evaluate(() => BUILTIN_STORES.map(s => s.id));
  await seedCatalog(page, gas, [3, 2, ...builtin.filter(id => ![2, 3].includes(id))], s => { if (s.id === 1) s.use = '停止'; });
  await page.evaluate(() => loadStoreInfo());
  await page.waitForTimeout(300);
  assert.deepEqual(await names(page), ['白樺', 'エスペロ', 'わびさび本店'], '配送中に順番が変わった／今日の店が消えた');
  await context.close();
});

test('店舗一覧が空・壊れているときは、アプリに入っている一覧を使う', async () => {
  const gas = loadGas();
  const { page, context } = await openApp(browser, srv.base, { time: at('09:00'), gas });
  gas.sheets['店舗一覧'].data.push(['1', 'abc', '', '', '', '', '', '', '', '', '', '', '']);
  await page.evaluate(() => loadStoreInfo());
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => routeList.length), await page.evaluate(() => BUILTIN_STORES.length));
  await context.close();
});
