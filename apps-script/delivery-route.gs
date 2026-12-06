/**
 * 配送ルート管理（delivery-route）の保存先。Google Apps Script のウェブアプリ。
 *
 * アプリ（スマホ）から直接呼ばれ、次の2つのタブを読み書きする。タブ・見出しが無ければ自動で作る。
 *   配送記録 … 1日×1店舗＝1行（行ID＝日付_店舗ID で上書きするので、何度送っても行は増えない）
 *   店舗情報 … 店舗ごとの注意点とピン位置（全端末で共有）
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

const SCRIPT_VERSION = 2;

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
  records: {
    name: '配送記録',
    header: ['行ID', '日付', '店舗ID', '店舗', '箱数', '状態', '完了時刻', '集金額', '端末', '更新日時']
  },
  stores: {
    name: '店舗情報',
    header: ['店舗ID', '店舗', '注意点', 'ピン緯度', 'ピン経度', '更新者', '更新日時']
  }
};

function token_() {
  return String(PropertiesService.getScriptProperties().getProperty('TOKEN') || '').trim();
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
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
  return json_({ ok: true, stores: readStores_() });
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
    switch (body.action) {
      case 'saveDay': return json_(saveDay_(body));
      case 'saveStore': return json_(saveStore_(body));
      case 'stores': return json_({ ok: true, stores: readStores_() });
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
  const items = Array.isArray(body.items) ? body.items : [];
  const device = String(body.device || '').slice(0, 40);
  const def = TABS.records;
  const width = def.header.length;
  const sh = sheet_(def);
  const at = now_();

  const keep = {};
  const recs = items.map(it => {
    const id = date + '_' + String(it.storeId);
    keep[id] = true;
    return [
      id, date, String(it.storeId), String(it.name || ''), String(Number(it.qty) || 0),
      it.done ? '完了' : '未完', String(it.time || ''),
      it.collection == null ? '' : String(Number(it.collection) || 0), device, at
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
  const id = String(body.storeId || '');
  if (!id) return { ok: false, error: 'storeId' };
  const def = TABS.stores;
  const width = def.header.length;
  const sh = sheet_(def);
  const current = rows_(sh, width).find(r => String(r[0]) === id) || [id, '', '', '', '', '', ''];
  const rec = current.slice();
  rec[0] = id;
  rec[1] = String(body.name || rec[1] || '');
  if ('note' in body) rec[2] = String(body.note || '').slice(0, 2000);
  if ('pin' in body) {
    const pin = body.pin;
    rec[3] = pin ? String(Number(pin.lat)) : '';
    rec[4] = pin ? String(Number(pin.lng)) : '';
  }
  rec[5] = String(body.by || '').slice(0, 40);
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

function readStores_() {
  const def = TABS.stores;
  return rows_(sheet_(def), def.header.length).filter(r => String(r[0]) !== '').map(toStore_);
}
