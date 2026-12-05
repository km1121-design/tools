# 社内ツール（GitHub Pages 公開用）

ブラウザから使う社内ツールを GitHub Pages で公開するためのリポジトリ。
`main` への push で `.github/workflows/deploy-pages.yml` が動き、自動デプロイされる。

| ディレクトリ | 内容 | 公開パス |
|---|---|---|
| `pages-root/` | トップページ（ツール一覧） | `/` |
| `dashboard/` | Gooner運送事業部 経営分析ダッシュボード（Vite + React。ビルドして配置） | `/dashboard/` |
| `invoice-tool/` | 請求書作成ツール（静的HTML/JS） | `/invoice-tool/` |
| `delivery-route/` | 配送ルート管理（静的HTML。スマホ向け） | `/delivery-route/` |
| `apps-script/delivery-route.gs` | 配送ルート管理のシート連携（Google Apps Script。公開はしない） | — |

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

1. スプレッドシートで「拡張機能 → Apps Script」を開き、`apps-script/delivery-route.gs` の全文を貼って保存
2. 「プロジェクトの設定 → スクリプト プロパティ」に `TOKEN` ＝ 長い合言葉 を足す
3. 「デプロイ → 新しいデプロイ → ウェブアプリ」（実行: 自分 ／ アクセス: 全員）→ URL（…/exec）を控える
4. アプリの「報告 → シート連携」に URL・合言葉・名前を入れて「保存してつなぐ」（端末ごとに1回）

URL と合言葉はアプリのコードに書かず、各端末にだけ保存する（このリポジトリは公開のため）。
.gs を書き換えたら「デプロイを管理 → 編集 → 新しいバージョン」で出し直す（URL は変わらない）。
