/**
 * 配送ルート管理（delivery-route）の保存先。Google Apps Script のウェブアプリ。
 *
 * アプリ（スマホ）から直接呼ばれ、次の2つのタブを読み書きする。タブ・見出しが無ければ自動で作る。
 *   配送記録 … 1日×1店舗＝1行（行ID＝日付_店舗ID で上書きするので、何度送っても行は増えない）
 *   店舗情報 … 店舗ごとの注意点とピン位置（全端末で共有）
 *   店舗一覧 … お店の一覧と標準ルート（管理者が直す。アプリは開くたびに読み、全員に反映）
 *
 * 利用コード：「利用者」タブに 名前 / 利用コード / 有効（空欄で有効。止めるときは「停止」）を書く。
 *   アプリは最初に利用コードを聞き、以後は記録・注意点に名簿の名前が入る。
 *
 * 使い方（はじめの1回）
 *   1. Apps Script のプロジェクト（シートから作っても、単独で作ってもよい）に、この全文を貼って保存
 *      保存先のシートは DEFAULT_SHEET_ID（またはスクリプト プロパティ SHEET_ID）で決まる
 *   2. 「プロジェクトの設定 → スクリプト プロパティ」に TOKEN ＝ 長くて推測できない合言葉 を足す
 *      （合言葉はコードに書かない。アプリの「シート連携」に同じものを入れる）
 *   3. 「デプロイ → 新しいデプロイ → 種類: ウェブアプリ」 実行ユーザー: 自分 ／ アクセスできるユーザー: 全員
 *   4. 出てきた URL（…/exec）を、アプリの「シート連携」に入れる
 *   書き換えたら「デプロイを管理 → 編集 → バージョン: 新しいバージョン」で出し直す（URL は変わらない）
 */

const SCRIPT_VERSION = 7;

/**
 * 保存先のスプレッドシート「海老徳 配送ルート（データ）」の ID。
 * シートから作ったスクリプトでも、単独で作ったスクリプトでも、このシートに書く。
 * 別のシートに変えるときは、スクリプト プロパティ SHEET_ID に ID を入れる（こちらが優先）。
 */
const DEFAULT_SHEET_ID = '1LEymtT8i9uA12iSpbNm0xHFGRNYEtlkk_p0BC62u4E4';

function spreadsheet_() {
  const id = String(PropertiesService.getScriptProperties().getProperty('SHEET_ID') || '').trim() || DEFAULT_SHEET_ID;
  return SpreadsheetApp.openById(id);
}

const TABS = {
  // 利用コードの名簿（縁アプリ・SBS配送ツールと同じ形）。この表は読み書きの API からは見えない
  users: {
    name: '利用者',
    header: ['名前', '利用コード', '有効', '区分', 'メモ']
  },
  records: {
    name: '配送記録',
    header: ['行ID', '日付', '店舗ID', '店舗', '箱数', '状態', '完了時刻', '集金額', '端末', '更新日時']
  },
  stores: {
    name: '店舗情報',
    header: ['店舗ID', '店舗', '注意点', 'ピン緯度', 'ピン経度', '更新者', '更新日時']
  },
  // お店の一覧と標準ルート（順番の小さい順に回る）。店舗IDは記録とつながっているので変えない
  catalog: {
    name: '店舗一覧',
    header: ['順番', '店舗ID', '店舗', '住所', '種類', '集金', '頻度', '時間指定', '理想時刻', '締め切り', '出発の目安', '注意書き', '使う']
  }
};

function token_() {
  return String(PropertiesService.getScriptProperties().getProperty('TOKEN') || '').trim();
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** 「有効」列で停止を意味する値。空欄は有効。 */
const DISABLED_VALUES = ['false', '×', '✕', 'x', '停止', '無効', '0', 'いいえ', 'no', 'off'];

/** コードの表記ゆれ（全角・空白・ハイフン）を吸収する。 */
function normalizeCode_(code) {
  return String(code == null ? '' : code)
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s　-]/g, '')
    .trim();
}

/** 利用コードが有効なら {name}、無効なら null。呼び出しのたびに名簿を見るので、止めればすぐ使えなくなる。 */
function userOf_(code) {
  const wanted = normalizeCode_(code);
  if (!wanted) return null;
  const def = TABS.users;
  const rows = rows_(sheet_(def), def.header.length);
  for (let i = 0; i < rows.length; i++) {
    const name = String(rows[i][0] || '').trim();
    if (normalizeCode_(rows[i][1]) !== wanted) continue;
    const enabled = rows[i][2] !== false && DISABLED_VALUES.indexOf(String(rows[i][2]).trim().toLowerCase()) < 0;
    if (!name || !enabled) return null;
    return { name: name };
  }
  return null;
}

/**
 * 利用コードの総当たり対策。
 * 間違ったコードが FAIL_LIMIT 回（FAIL_WINDOW_SEC 秒のあいだ、全員の合計）続いたら、LOCK_SEC 秒は
 * どのコードも確かめずに 'locked' を返す（当たっているかどうかを教えない）。
 * 正しいコードの人も、その間は記録の保存が止まる（アプリは手元に残して、あとで自動でやり直す）。
 */
const FAIL_LIMIT = 20;
const FAIL_WINDOW_SEC = 600;
const LOCK_SEC = 900;

function isLocked_() {
  return CacheService.getScriptCache().get('code_locked') === '1';
}

function noteFailure_() {
  const cache = CacheService.getScriptCache();
  const key = 'code_fail_' + Math.floor(Date.now() / (FAIL_WINDOW_SEC * 1000));
  const count = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(count), FAIL_WINDOW_SEC);
  if (count >= FAIL_LIMIT) cache.put('code_locked', '1', LOCK_SEC);
}

/** 利用コードを確かめる。{user} か {error: 'user' | 'locked'}。間違いは数える。スクリプトのロック中に呼ぶ。 */
function checkCode_(code) {
  if (isLocked_()) return { error: 'locked' };
  const user = userOf_(code);
  if (user) return { user: user };
  noteFailure_();
  return { error: 'user' };
}

/** シートに書く文字。= + - @ で始まると数式として動くので、先頭に ' を付けて文字のままにする。 */
function text_(value, max) {
  let t = String(value == null ? '' : value).slice(0, max || 200);
  if (/^[=+\-@]/.test(t)) t = "'" + t;
  return t;
}

/** 店舗IDは数字だけ（アプリの店舗）。 */
function storeId_(value) {
  const id = String(value == null ? '' : value).trim();
  return /^\d{1,4}$/.test(id) ? id : '';
}

function now_() {
  return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss');
}

/** タブを取り出す（無ければ作り、見出しを書く）。 */
function sheet_(def) {
  const ss = spreadsheet_();
  let sh = ss.getSheetByName(def.name);
  if (!sh) sh = ss.insertSheet(def.name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, def.header.length).setValues([def.header]);
    sh.setFrozenRows(1);
    // 日付や番号を勝手に変換されないよう、書式なしテキストにする
    sh.getRange(1, 1, sh.getMaxRows(), def.header.length).setNumberFormat('@');
  }
  return sh;
}

function rows_(sh, width) {
  const n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  return sh.getRange(2, 1, n, width).getValues();
}

/** 1列目を ID として上書き（無ければ末尾に足す）。 */
function upsert_(sh, width, records) {
  const existing = rows_(sh, width);
  const index = {};
  existing.forEach((r, i) => { index[String(r[0])] = i + 2; });
  const append = [];
  records.forEach(rec => {
    const row = index[String(rec[0])];
    if (row) {
      sh.getRange(row, 1, 1, width).setValues([rec]);
    } else {
      append.push(rec);
    }
  });
  if (append.length) {
    sh.getRange(sh.getLastRow() + 1, 1, append.length, width).setNumberFormat('@').setValues(append);
  }
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action !== 'stores') {
    let sheet = '';
    try { sheet = spreadsheet_().getName(); } catch (err) { sheet = ''; }
    return json_({ ok: true, version: SCRIPT_VERSION, ready: token_() !== '' && sheet !== '', sheet: sheet });
  }
  if (!token_() || p.token !== token_()) return json_({ ok: false, error: 'token' });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let checked;
  try {
    checked = checkCode_(p.code);
  } finally {
    lock.releaseLock();
  }
  if (checked.error) return json_({ ok: false, error: checked.error });
  return json_({ ok: true, stores: readStores_(), catalog: readCatalog_() });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'body' });
  }
  if (!token_() || body.token !== token_()) return json_({ ok: false, error: 'token' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // 利用コードで本人を確かめる。記録の「端末」・注意点の「更新者」は名簿の名前にする
    const checked = checkCode_(body.code);
    if (checked.error) return json_({ ok: false, error: checked.error });
    const user = checked.user;
    switch (body.action) {
      case 'login': return json_({ ok: true, user: user.name });
      case 'saveDay': return json_(saveDay_(Object.assign({}, body, { device: user.name })));
      case 'saveStore': return json_(saveStore_(Object.assign({}, body, { by: user.name })));
      case 'stores': return json_({ ok: true, stores: readStores_(), catalog: readCatalog_() });
      default: return json_({ ok: false, error: 'action' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/** その日の記録をまとめて上書き。この端末が前に送り、今回送られてこなかった店舗の行は消す。 */
function saveDay_(body) {
  const date = String(body.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'date' };
  // 合言葉はアプリに組み込んでいて公開されているので、入力の形をここで確かめる
  const day = new Date(date + 'T00:00:00+09:00');
  if (isNaN(day) || Math.abs(Date.now() - day.getTime()) > 400 * 86400000) return { ok: false, error: 'date' };
  const items = (Array.isArray(body.items) ? body.items : []).filter(it => it && storeId_(it.storeId)).slice(0, 100);
  const device = text_(body.device, 40);
  const def = TABS.records;
  const width = def.header.length;
  const sh = sheet_(def);
  const at = now_();

  const keep = {};
  const recs = items.map(it => {
    const sid = storeId_(it.storeId);
    // 研修などで2台が同じ日に同じ店舗を回っても上書きしないよう、ドライバーごとに1行
    const id = date + '_' + sid + '_' + device;
    keep[id] = true;
    const qty = Math.max(0, Math.min(999, Math.floor(Number(it.qty) || 0)));
    const money = it.collection == null ? '' : String(Math.max(0, Math.min(10000000, Math.floor(Number(it.collection) || 0))));
    return [
      id, date, sid, text_(it.name, 60), String(qty),
      it.done ? '完了' : '未完', /^\d{1,2}:\d{2}$/.test(String(it.time || '')) ? String(it.time) : '',
      money, device, at
    ];
  });
  upsert_(sh, width, recs);

  // その日にこの端末が送った行のうち、今回送られてこなかったもの（配送なしに変えた等）を消す。
  // ほかの端末（別のドライバー）の行は消さない。下の行から消す
  const all = rows_(sh, width);
  for (let i = all.length - 1; i >= 0; i--) {
    if (String(all[i][1]) === date && String(all[i][8]) === device && !keep[String(all[i][0])]) sh.deleteRow(i + 2);
  }
  return { ok: true, saved: recs.length };
}

/** 店舗の注意点・ピン位置を保存。送られてきた項目だけ書き換える。 */
function saveStore_(body) {
  const id = storeId_(body.storeId);
  if (!id) return { ok: false, error: 'storeId' };
  const def = TABS.stores;
  const width = def.header.length;
  const sh = sheet_(def);
  const current = rows_(sh, width).find(r => String(r[0]) === id) || [id, '', '', '', '', '', ''];
  const rec = current.slice();
  rec[0] = id;
  rec[1] = text_(body.name || rec[1] || '', 60);
  if ('note' in body) rec[2] = text_(body.note, 2000);
  if ('pin' in body) {
    const pin = body.pin;
    const lat = pin ? Number(pin.lat) : NaN;
    const lng = pin ? Number(pin.lng) : NaN;
    // 日本の範囲だけ受け付ける
    const ok = lat > 20 && lat < 46 && lng > 122 && lng < 154;
    rec[3] = ok ? String(lat) : '';
    rec[4] = ok ? String(lng) : '';
  }
  rec[5] = text_(body.by, 40);
  rec[6] = now_();
  upsert_(sh, width, [rec]);
  return { ok: true, store: toStore_(rec) };
}

function toStore_(r) {
  const lat = parseFloat(r[3]);
  const lng = parseFloat(r[4]);
  return {
    storeId: String(r[0]),
    name: String(r[1]),
    note: String(r[2] || ''),
    pin: isFinite(lat) && isFinite(lng) ? { lat: lat, lng: lng } : null,
    by: String(r[5] || ''),
    at: String(r[6] || '')
  };
}

/** 店舗一覧（並べ替えや確かめはアプリ側でする）。 */
function readCatalog_() {
  const def = TABS.catalog;
  const cell = v => (v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'HH:mm') : String(v == null ? '' : v).trim());
  return rows_(sheet_(def), def.header.length)
    .filter(r => cell(r[1]) !== '')
    .map(r => ({
      order: cell(r[0]), id: cell(r[1]), name: cell(r[2]), address: cell(r[3]), category: cell(r[4]),
      payment: cell(r[5]), frequency: cell(r[6]), timeLimit: cell(r[7]),
      ideal: cell(r[8]), latest: cell(r[9]), departBy: cell(r[10]), note: cell(r[11]), use: cell(r[12])
    }));
}

function readStores_() {
  const def = TABS.stores;
  return rows_(sheet_(def), def.header.length).filter(r => String(r[0]) !== '').map(toStore_);
}
