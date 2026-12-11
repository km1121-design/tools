// delivery-route/index.html の中で使っているクラスだけを CSS にする。
// index.html のクラスを変えたら `npm run build:css` で delivery-route/vendor/app.css を作り直す（テストで古いと落ちる）。
module.exports = {
  content: ['../../delivery-route/index.html'],
  theme: { extend: {} },
  plugins: []
};
