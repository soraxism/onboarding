# ONBS-2479 サムネイルの新しい仕組みの仕様

サムネイル用ビルド（onboarding-web）・撮影 Lambda（Onboarding-Screenshot-Api）・エディタ拡張（Onboarding-Editor-Extension）のあいだの取り決めを書く。3 つは並行して作るので、ここを変えるときは 3 つの担当にそろえて伝える。背景と出す順番は `2026-12-05_thumbnail-architecture.md` と `2026-12-06_implementation-plan.md` にある。

## 1. サムネイル用ビルド

onboarding-web の webpack の entry を 1 つ足し、`window.OnbThumbnail` を公開するバンドルを作る。顧客向けの配信 JS と同じ `js/` に、同じ手動のアップロードで上げる。

| 項目 | 値 |
|---|---|
| ソース | `src/thumbnail/index.ts`（エントリ）・`src/thumbnail/convert.ts`（データの変換） |
| 出力 | `build/{dev,prod}/s3/onboarding-thumbnail.js` |
| S3 のキー | `js/onboarding-thumbnail.js`（dev は dev-assets、本番は assets） |
| 版 | `window.OnbThumbnail.version`。ビルドしたコミットの短い SHA。撮影ログ用で、撮影 Lambda のハッシュにはバンドルの中身の sha256 を入れる |

### 1-1. `render()`

```ts
window.OnbThumbnail.render(params: {
  type: 'intro' | 'step' | 'launcher' | 'hint' | 'float'
  json: object          // *_preview.json の中身。フロートは onb-float_preview.json
  stepId?: string       // type が step のとき。goals[].steps[].id
  hintWidgetId?: string // type が hint のとき。hints[].id（= hint_widgets.hint_widget_id）
  meta?: {
    tourType?: 'TOUR' | 'POPUP' // ポップアップは DB の tour_type で分かる
    popupTitle?: string         // ポップアップのタイトル（DB の tours.title）
    floatGroupId?: number
    floatGroupName?: string
    floatContentSpacing?: unknown // onb_float_groups の余白の設定
    hideOnboardingLogo?: boolean  // products の設定
  }
  themeCss?: string     // assets の /themes/material/iGuider-theme-material.css の中身
  customCss?: string    // ツアーの makeup_preview.css の中身。ヒント・フロートは渡さない
}): Promise<{ selector: string; clip: { x: number; y: number; width: number; height: number } }>
```

- 1 ページで 1 回だけ呼ぶ。撮るものごとにページを開き直す
- ポップアップは `type: 'step'` に `meta.tourType: 'POPUP'` を付けて呼ぶ
- ステップは、データの `target` が空でなければ撮影ページの目印の要素（`#onb-thumb-target`）に差し替えて描き、空ならモーダルのまま描く。ヒント・フロートは `target` が空でも目印の要素に向けて描く。対象を決めていない作りかけの施策にもサムネイルが要るため
- CSS を `<style>` に入れるときは、先頭の BOM を取り除く
- 撮る範囲の画像の読み込みと、位置・大きさ・不透明度が落ち着くのを待ってから返す
- 送信先（計測・API・WebSocket）は env で名前解決できないドメインに向ける。撮影側でも assets への GET 以外を遮断する

### 1-2. 撮影ページ

撮影 Lambda は、空のページに次の 2 つを置いて `render()` を呼ぶ。

- 目印の要素 `<div id="onb-thumb-target">`（試作の `scripts/thumbnail-poc/harness.html` と同じ位置と大きさ）
- `<script src>` でサムネイル用ビルド

画面は幅 1280px・高さ 2000px、`deviceScaleFactor` は 2 にし、背景は透明で撮る。高さを 2000px にするのは、カードの最大の高さ（画面の高さ − 20px）で長いステップが切れないため。

## 2. 画像と `manifest.json`

撮った画像は assets バケットの次のキーに上書きする。`guides/` の外なので、書いても次のイベントにならない。

| 施策 | 撮るもの | キー |
|---|---|---|
| ツアー | イントロ | `manage/thumbnail/tours/{tourId}/intro.png` |
| ツアー | ランチャー | `manage/thumbnail/tours/{tourId}/launcher.png` |
| ツアー・ポップアップ | 各ステップ | `manage/thumbnail/tours/{tourId}/steps/{stepId}.png` |
| ヒント | 各子ヒント | `manage/thumbnail/hints/{hintId}/widgets/{hintWidgetId}.png` |
| フロート | グループ | `manage/thumbnail/onb-float-groups/{groupId}/group.png` |

`{hintId}` は `guides/hints/{hintId}/hint_preview.json` の ID、`{groupId}` は `guides/onb-floats/{groupId}/onb-float_preview.json` の ID と同じ。ポップアップにイントロ・ランチャーは撮らない。

施策ごとに、同じ場所に `manifest.json` を置く（`manage/thumbnail/tours/{tourId}/manifest.json` など）。

```json
{
  "schema": 1,
  "items": {
    "intro":         { "key": "manage/thumbnail/tours/123/intro.png",         "hash": "<sha256>", "generatedAt": 1765000000000 },
    "launcher":      { "key": "manage/thumbnail/tours/123/launcher.png",      "hash": "<sha256>", "generatedAt": 1765000000000 },
    "steps/<stepId>": { "key": "manage/thumbnail/tours/123/steps/<stepId>.png", "hash": "<sha256>", "generatedAt": 1765000000000 }
  }
}
```

- `items` のキーは、ツアーが `intro`・`launcher`・`steps/{stepId}`、ヒントが `widgets/{hintWidgetId}`、フロートが `group`
- 画像の URL は `{assets の URL}/{key}?v={generatedAt}`。`?v=` で Cloudflare のキャッシュを切る
- `manifest.json` も Cloudflare を通るので、読む側は `?t={今の時刻}` を付けて取る
- JSON から消えたステップ・子ヒントは、`items` からも画像からも消す
- データから描けなかったもの（3-2 の手順 6）は、`"unrenderable": true` と `error`（理由）を付けて `hash` を書く。前に撮れた画像があれば `key`・`generatedAt` を残し、無ければ `key` を書かない。読む側は `key` の無い行を無いものとして扱う

## 3. 撮影 Lambda

Onboarding-Screenshot-Api を作り直す。今の `addScreenshotTaskQueue`（`POST /screenshots`）と、`onboarding-html-template` での HTML の組み立て、JSON と履歴テーブルへの書き込みは消す。

### 3-1. きっかけ

- assets バケットの EventBridge への通知を使う（dev は有効、本番は有効にする）
- EventBridge のルール: `Object Created`、キーが `guides/tours/*/steps_preview.json`・`guides/hints/*/hint_preview.json`・`guides/onb-floats/*/onb-float_preview.json`・`guides/tours/*/makeup_preview.css` のどれかに当たるもの。`makeup_preview.css` は管理画面からは編集できないが、社内で S3 に直接置き換えることがあるので入れる
- ルールの宛先は SQS。撮影 Lambda は SQS から受ける
- 同時に動く数は、イベントソースマッピングの `MaximumConcurrency` で抑える
- 失敗したメッセージは例外を投げて SQS の再試行に乗せ、決まった回数で DLQ に送る。再試行に乗せるのは、ブラウザ・接続の失敗と、残り時間が足りずに撮らなかったものだけ（3-2 の手順 6）

### 3-2. 1 件の処理

1. キーから施策の種類と ID を取る。同じバッチに同じ施策が複数あれば 1 回にまとめる
2. S3 から最新の `*_preview.json` を読む（イベントの時点のものではなく、処理する時点のもの）。ツアーは `makeup_preview.css` も読む
3. DB から `meta` に要る値を読む（ツアーの種類・ポップアップのタイトル、フロートの名前・余白、プロダクトのロゴの設定）。施策が見つからない・削除済みなら何もしない
4. 撮るものごとにハッシュを計算する。入れるのは、撮るものの JSON（ステップならそのステップとゴールの中の位置、ヒントならその子）、施策全体の `settings`・`customCss`・`meta`、テーマ CSS、サムネイル用ビルドの中身の sha256、撮影側の版の定数。`screenshotUrl` は入れない（今の Screenshot-Api が書き戻しても撮り直しにならないように）
5. `manifest.json` を読み、ハッシュが同じものは飛ばす
6. 残ったものを撮り、画像を上書きする。撮り終えたら JSON の ETag を確かめ、撮っているあいだに保存し直されていれば書かない（次のイベントに任せる）
   - 撮影ページの中で `render()` が投げた・描けた範囲が空だったものは、データから描けない（古い形のデータ・壊れた並びなど）ので再試行しない。`manifest.json` にハッシュと理由を書き、中身が変わるまで撮らない
   - Lambda の残り時間が 60 秒を切ったら、撮れた分を書いて残りを再試行へ回す。次の回は続きから撮る
7. `manifest.json` を書き直す
8. 施策一覧の画像（ツアーはイントロ、ポップアップは先頭のステップ、ヒントは各子、フロートはグループ）が撮り直されたときだけ、DB を更新する。`screenshots` に行を足し（`url` は `?v=` 付きの URL）、`tours.screenshot_id`・`hint_widgets.screenshot_id`（`hint_widget_id` で引く）・`onb_float_groups.screenshot_id` を書き換える。履歴テーブルと `updated_at`・`updated_by` には触らない

### 3-3. 設定

| 環境変数 | 意味 |
|---|---|
| `THUMBNAIL_DB_WRITE` | `false` のあいだは手順 8 をしない（影で動かす）。`true` で施策一覧に出る |
| `THUMBNAIL_BUNDLE_KEY` | サムネイル用ビルドのキー。既定は `js/onboarding-thumbnail.js` |
| `ASSETS_URL`・`S3_BUCKET_ASSETS` | 今と同じ |

サムネイル用ビルドとテーマ CSS は S3 から読んでメモリに持ち、呼び出しのたびに ETag で上げ直しを確かめる。ポップアップかどうかは `popups` テーブルの行の有無、タイトルは `tours.name` で取る。DB は作った直後の施策を読み落とさないよう、書き込み用のインスタンスから読む。

### 3-4. 既存の施策の撮り直し

一度だけ、全施策の `*_preview.json` のキーを SQS に入れるスクリプト（`app/scripts/enqueue-all-thumbnails.mjs`）を用意する。既定は数えるだけで、`--send` で入れる。キューに入れる速さと `MaximumConcurrency` で負荷を抑える。影で撮った画像は中身が同じなので、`THUMBNAIL_DB_WRITE` を true にしたあとは `--sync-db` を付けて流し、撮り直しを飛ばしたものも DB に書く。

## 4. エディタ拡張

ツリーの画像（イントロ・ステップ・ランチャー）を `manifest.json` から引く。

- ツアーを開いたときに `{assets の URL}/manage/thumbnail/tours/{tourId}/manifest.json?t={今の時刻}` を取る
- `items` にあればその URL、なければ今の JSON の `screenshotUrl`、それもなければ既定の画像（`/images/thumbnail_{launcher|intro|step}_fallback.png`）を出す
- 保存のあと、撮影が終わるまで数秒かかる。保存したら少し待って `manifest.json` を取り直す
