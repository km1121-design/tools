# 配送アプリ（delivery-route）の道具とテスト

```
cd tests/delivery-route
npm ci
npx playwright install chromium   # 初回だけ
npm test                          # アプリの主な流れ・シートのスクリプト・CSS が最新か
npm run build:css                 # index.html のクラスを変えたら（delivery-route/vendor/app.css を作り直す）
```

- 見た目（Tailwind）と地図（Leaflet 1.9.4）は `delivery-route/vendor/` に同梱している。外のサイトが止まっても、電波が弱くてもアプリが開ける。
- テストでは外のサイトへの通信を止め、シートは `apps-script/delivery-route.gs` を手元で動かした模擬につなぐ。
- 同じプロパティのクラス（例 `bg-white` と `bg-green-50`）を1つの要素に同時に付けない。どちらが効くかが CSS の並び順で決まり、見た目が崩れる。
