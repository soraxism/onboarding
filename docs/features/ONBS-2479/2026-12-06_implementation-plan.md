# ONBS-2479 サムネイルの新しい仕組みの実装計画

新しい仕組み（設計メモ `2026-12-05_thumbnail-architecture.md`）を、削らずに一度に作って本番に出す。2026-12-06 に空さんと次のように決めた。

- 施策一覧のサムネイルと、エディタ拡張のツリーの画像（イントロ・ステップ・ランチャー）を、まとめて新しい仕組みに移す
- 古い仕組みは同じリリースで消す。manage-api の撮影 API の呼び出し 25 か所と `/file/upload` の screenshot の分岐、manage-web のブラウザでの撮影と「サムネイルを更新」も含める
- `MainOnbd` には起動を止めるオプションを足す。試作で外から止めた細工は使わない
- 同じ内容の撮り直しは、最初から飛ばす
- サムネイル用ビルドは、顧客向けの配信 JS と同じ `js/` に置く
- 今の Screenshot-Api の上書きの不具合（設計メモの問題④）に、つなぎの修正は入れない。新しい仕組みのリリースで止める。本番での頻度は別に数える

リリースまでは 4〜5 週間を見込む。エディタ拡張は Chrome ウェブストアの審査を待つので、先に出して審査の待ちを済ませる。

## 1. 見直し後の流れ

```mermaid
flowchart LR
  save[保存・作成・複製<br/>manage-api] --> s3[(assets バケットの<br/>*_preview.json)]
  s3 -->|S3 → EventBridge のルール<br/>guides/ で始まり _preview.json で終わる| q[SQS]
  q --> lambda[撮影 Lambda<br/>Onboarding-Screenshot-Api を作り直す]
  lambda -->|処理する時点の最新を読む| s3
  lambda -->|起動時に読む| bundle[(サムネイル用ビルド<br/>js/ に置く)]
  lambda --> img[(固定キーの画像と manifest.json<br/>manage/thumbnail/...)]
  lambda --> db[(screenshots に行を足し<br/>各テーブルの screenshot_id を更新)]
  img --> ext[エディタ拡張のツリー]
  db --> list[施策一覧・詳細]
```

- きっかけは S3 → EventBridge のルールで受ける。dev の assets バケットは EventBridge への通知が有効で、本番は通知の設定がない。S3 の通知設定はバケットに 1 つしか持てないが、EventBridge は既存の設定とぶつからない
- 撮影 Lambda は、イベントが来た時点ではなく、処理する時点の最新の JSON を読んで描く。続けて保存されても最後の状態が残る
- 撮影 Lambda は今の Screenshot-Api のリポジトリと基盤を作り直して使う。VPC 内で DB に書け、Chromium とフォントのレイヤーもある
- フロートの名前・余白、ポップアップのタイトル、ロゴを隠す設定は、撮影 Lambda が DB から読む
- 同時に動く数は、SQS のイベントソースマッピングの同時実行の上限で抑える。既存の全施策を撮り直すときに、アカウントの同時実行の枠を食い潰さないため

### 1-1. 撮るものと置き場

| 施策 | 撮るもの | 施策一覧の画像 |
|---|---|---|
| ツアー | イントロ・ランチャー・全ステップ | イントロ |
| ポップアップ | 全ステップ | 先頭のステップ |
| ヒント | 子ヒントの吹き出しを 1 つずつ | 子ヒントごと |
| フロート | グループ全体 | グループ |

画像は `manage/thumbnail/{tours,hints,onb-float-groups}/{施策の ID}/` の下に、撮るものごとの固定のキーで上書きする。同じ場所に `manifest.json` を置き、撮ったものごとに画像のキー・生成時刻・中身のハッシュを書く。

- 撮り直しを飛ばす: 撮る前に、撮るものごとに中身のハッシュを計算し、`manifest.json` と同じなら撮らない。ハッシュには、そのステップの JSON に加えて、見た目を変えるツアー全体の設定（スタイル・カスタム CSS）とサムネイル用ビルドの版も入れる。スタイルを変えれば全ステップが、ビルドを上げ直せば全施策が撮り直しになる
- 画像の URL には `?v={生成時刻}` を付けて、Cloudflare のキャッシュを切る。`manifest.json` も Cloudflare を通るので、エディタ拡張は取るたびに時刻のクエリを付ける
- 施策一覧の画像は、今と同じ `screenshots` テーブルと `tours`・`hint_widgets`・`onb_float_groups` の `screenshot_id` に書く。施策一覧の画像が撮り直されたときだけ書く。DB の変更と、一覧・詳細 API の変更は要らない
- 置き場は `guides/` の外にする。撮影の結果を書いても、次のイベントにならない

## 2. リポジトリごとの作業

すべて `feature/ONBS-2479` のブランチで、ワークツリーで行う。

| リポジトリ | 作業 | 見込み |
|---|---|---|
| onboarding-web | サムネイル用のエントリ（`src/thumbnail/`）と webpack 設定。`MainOnbd` に起動を止めるオプションを足し、イントロの型を組む 2 関数を別のモジュールへ切り出す。描画のテストを CI に足す ※1 | 4〜6 日 |
| Onboarding-Screenshot-Api | 撮影 Lambda を作り直す。EventBridge のルールと SQS を serverless.yml に足す。`manifest.json` とハッシュでの撮り直しの省略。影で動かす切り替え。`onboarding-html-template` での組み立てと、JSON・履歴テーブルへの書き込みと、`POST /screenshots` を消す | 6〜8 日 |
| Onboarding-Editor-Extension | ツリーの画像を `manifest.json` から引く。`manifest.json` がなければ JSON の `screenshotUrl`、それもなければ既定の画像を出す | 1〜2 日＋審査 |
| onboarding-manage-api | `request_screenshot_api` の呼び出し 25 か所と `lib/screenshots.py`（rest・websocket）、`/file/upload` の screenshot の分岐を消す | 1〜2 日 |
| onboarding-manage-web | `useScreenshot`、詳細画面の `?type=new`・`?thumbnail=update` の処理、「サムネイルを更新」、localStorage の受け渡し、回帰テストの記述を消す。未作成時の案内を直す ※3。リポジトリのハーネス（`/harness-branch`・`/migrate-audit`）を通す | 2〜3 日 |
| assets バケット（本番） | EventBridge への通知を有効にする | 設定のみ |

dev での確認と、本番での影の運用・切り替えに、あわせて 4〜5 日を見る。

※1 試作で入れた 4 つの処理を入れる。テーマ CSS の BOM を取り除く、データの `target` で目印の要素に差し替える、画像の読み込みを待つ、撮影ページの画面を縦に長くする、の 4 つになる。`MainOnbd` のオプションは既定で今の動きのままにし、顧客向けの配信 JS は新旧両方のデモサイトで回帰確認する。

※3 施策一覧のカードの「サムネイルがありません。［サムネイルを更新］で生成されます。」（`app/components/base/ContentCapture/CardEmpty.vue`。ボタンを文中に埋め込んでいる）は、手動の導線をなくすので書き換える。ヒントだけが使っている「サムネイルがありません。編集が行われた際に自動で生成されます。」（`app/components/common/CardItem/index.vue:66`）に、全施策でそろえる。作成中の通知の文言（`message.ts` の `CREATE_THUMBNAIL_IN_PROGRESS`）も消す。

## 3. 出す順番

```mermaid
flowchart LR
  X[⓪ エディタ拡張<br/>manifest.json を読む・なければ今の画像] --> A
  A[① onboarding-web<br/>MainOnbd のオプション・サムネイル用ビルド] --> B[② 撮影 Lambda を影で動かす<br/>DB は更新しない]
  B --> C[③ 既存の全施策を影で撮り直す<br/>失敗率と見た目を確かめる]
  C --> D[④ DB の更新を有効にする]
  D --> E[⑤ manage-web<br/>ブラウザでの撮影を消す]
  E --> F[⑥ manage-api<br/>撮影 API の呼び出しと<br/>/file/upload の分岐を消す]
  F --> G[⑦ 今の Screenshot-Api の<br/>API Gateway・ドメインを片付ける]
```

- ⓪ エディタ拡張は `manifest.json` がなければ今の画像を出すので、ほかより先に出しても困らない。審査に数日かかるので、最初に申請する
- ① 顧客向けの配信 JS（`MainOnbd` のオプションが入る）と、サムネイル用ビルドを、`js/` に同じ手動のアップロードで上げる。上げるのは 3 ファイルになる
- ②③ 影で動かすあいだは、画像と `manifest.json` を置くだけで DB は書かない。施策一覧の見た目は変わらない。エディタ拡張のツリーは、③のあと新しい画像に変わる。本番の全施策を一度撮り、失敗の件数と、抜き出した画像の見た目を確かめる
- ④ 撮影 Lambda の環境変数で、DB の更新を有効にする。③の画像がそのまま施策一覧に出る
- ⑤ ④のあとに出す。先に出すと、新しく作った施策にサムネイルが付かない時間ができる
- ⑥ ⑤のあとに出す。先に出すと、⑤までの manage-web がブラウザで撮った画像を `/file/upload` へ送れずに失敗する（フロートではエラーの通知が出る）。撮影 API の呼び出しを④より前に消すと、ヒントの保存時の自動更新も止まる。⑥で今の Screenshot-Api が呼ばれなくなり、上書きの不具合が止まる
- ⑦ ドメインを消す前に、社外の DNS に参照が残っていないかを確かめる

⓪〜⑥はそれぞれ、`release` へ入れる前と main / master へ出す前に、同じリポジトリを触っている別のセッションへ連絡する。manage-web と manage-api は、アナリティクス対応のセッションと連絡を取り合うことにしてある。実際の順番と手順は、リリースの前に `release-runbook` に残す。

## 4. あとで決めること

- 古い画像（`manage/screenshot/`）を消すか。施策一覧と JSON の `screenshotUrl` から参照されなくなったものは消せるが、`guide_public_status_histories` に公開時の `screenshot_id` が残る
- JSON に残る `screenshotUrl` を消すか。エディタ拡張が `manifest.json` を読むようになれば使われない
