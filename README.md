# 社内ツール（GitHub Pages 公開用）

ブラウザから使う社内ツールを GitHub Pages で公開するためのリポジトリ。
`main` への push で `.github/workflows/deploy-pages.yml` が動き、自動デプロイされる。

| ディレクトリ | 内容 | 公開パス |
|---|---|---|
| `pages-root/` | トップページ（ツール一覧） | `/` |
| `dashboard/` | Gooner運送事業部 経営分析ダッシュボード（Vite + React。ビルドして配置） | `/dashboard/` |
| `invoice-tool/` | 請求書作成ツール（静的HTML/JS） | `/invoice-tool/` |
| `delivery-route/` | 海老徳 配送（配送ルート管理。静的HTML。スマホ向け） | `/delivery-route/` |
| `apps-script/` | 配送ルート管理のシート連携（Google Apps Script。公開はしない。main に入ると自動で更新） | — |

## 経緯

もとは `km1121-design/test` に同居していたが、同リポジトリにBAR事業の
スタッフ名・売上目標・時給が含まれるため private 化することになり、
**公開が必要なツールだけをこちらへ分離**した。

BAR 日報・経営分析アプリは `km1121-design/bar-app`（private）へ移行済み。

## ローカルでの確認

```bash
# dashboard（Vite）
cd dashboard && npm install && npm run dev

# invoice-tool / delivery-route / pages-root は静的なのでファイルを直接開くだけ
```

リンクはすべて相対パス（`./dashboard/` や Vite の `base: './'`）にしてあるため、
リポジトリ名が変わっても公開パスの修正は不要。

## 配送ルート管理のシート連携

履歴（配送記録）と、店舗ごとの注意点・ピン位置をスプレッドシート「海老徳 配送ルート（データ）」に保存する。
スマホから Apps Script のウェブアプリを直接呼ぶ（サーバーは無い）。

1. Apps Script のプロジェクト（シートの「拡張機能 → Apps Script」から作っても、script.google.com で単独で作ってもよい）に `apps-script/delivery-route.gs` の全文を貼って保存。保存先のシートは .gs の `DEFAULT_SHEET_ID`（スクリプト プロパティ `SHEET_ID` があればそちら）で開く
2. 「プロジェクトの設定 → スクリプト プロパティ」に `TOKEN` ＝ 長い合言葉 を足す
3. 「デプロイ → 新しいデプロイ → ウェブアプリ」（実行: 自分 ／ アクセス: 全員）→ URL（…/exec）を控える
4. URL を `delivery-route/index.html` の `BUILTIN_SYNC.url` に入れる（合言葉は `BUILTIN_SYNC.token` と同じものを TOKEN に）。
   各スマホでは何も入れない（記録の「端末」には、スマホごとに自動で決めた名前「スマホ-XXXX」が入る）

接続先と合言葉はアプリに組み込んでいる（各スマホで入力しないため）。このページは公開なので合言葉は荒らし除け程度で、
シート側（.gs）で店舗ID・日付・数・ピンの範囲を確かめ、数式として動く文字は文字のまま書く。
### スクリプトの自動更新（GitHub Actions）

`apps-script/` を変えて main に入ると、`.github/workflows/apps-script.yml` が clasp でスクリプトを書き換え、
同じデプロイを新しいバージョンで出し直す（URL は変わらない）。縁アプリ（Vegetable-tool）と同じ仕組み。
スクリプト ID・デプロイ ID はワークフローに書いてある。GitHub の Settings → Secrets and variables → Actions に
`CLASPRC_JSON`（`npx @google/clasp@2.4.2 login` で作られた `~/.clasprc.json` の中身。縁アプリと同じ Google アカウントなら同じもの）
を1つ入れると動く（未設定のあいだは飛ばす）。

### 鍵・キーボックスの番号

公開ページ（`delivery-route/index.html` の店舗データ）には書かない。シートの「店舗情報」タブの「注意点」
（アプリの「📝 注意点」）に書く。こちらは利用コードでログインした人しか読めない。

### 利用コード

シートの「利用者」タブに 名前 / 利用コード / 有効（空欄で有効、止めるときは「停止」）を書く。
アプリは最初の1回だけ利用コードを聞き、記録の「端末」と注意点の「更新者」に名簿の名前が入る（縁アプリ・SBS配送ツールと同じ）。

Google 側で「Apps Script API」をオンにしておく（https://script.google.com/home/usersettings）。
自動更新が使えないときは、手で全文を貼り直し「デプロイを管理 → 編集 → 新しいバージョン」で出し直す。
