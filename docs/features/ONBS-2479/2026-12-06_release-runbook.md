# ONBS-2479 本番リリースの手順

出す順番は [実装計画](./2026-12-06_implementation-plan.md) の 3 章（⓪〜⑦）のとおり。この手順書は、本番でそれぞれに何をするかと、既存の施策の撮り直しの進め方を書く。

2026-12-07 に空さんと次のことを決めた。

- 順番と日程は下の「出す順番と日程」の案のとおりにする
- 本番の S3 への配信 JS 2 本とサムネイル用ビルドの配置は Claude が行う。Cloudflare のキャッシュは、onboarding-web の `npm run purge_cache_prod` にならって配信エンドポイントを prefix でパージする
- release への PR は、manage-web 以外の 4 本を先に作る。manage-web は、release に入っているアナリティクス対応（ONBS-2483、#1289）が master へ出てから作る

| リポジトリ | PR |
|---|---|
| Onboarding-Editor-Extension | #416 |
| onboarding-web | #1489 |
| Onboarding-Screenshot-Api | #23 |
| onboarding-manage-api | #964 |
| onboarding-manage-web | #1291（#1289 が master へ出たあと、master を取り込んで作成） |

各段は、`release` へ入れる前と main / master へ出す前に、同じリポジトリを触っている別のセッションへ連絡する（CLAUDE.md「0-1」）。

## 出す順番と日程

⓪〜⑥ はどれも dev で確かめ終えている（[test-checklist](./2026-12-06_test-checklist.md)）。

| 日 | 段 | リポジトリ | 本番でする操作 | 顧客から見える変化 |
|---|---|---|---|---|
| 1 日目 | ⓪ | Onboarding-Editor-Extension | release → main、ストアへ申請 | 審査が通るまで無し。通ったあとも manifest.json が無いうちは今の画像 |
| 1 日目 | ① | onboarding-web | release → master、配信 JS 2 本とサムネイル用ビルドを S3 に上げてパージ | 無し（配信 JS は処理の切り出しだけ） |
| 1 日目 | ② | Onboarding-Screenshot-Api | release → main、本番の assets バケットの EventBridge 通知を有効にし、本番へデプロイ（DB は書かない） | 無し |
| 1 日目 | ③ | （撮り直し） | 同時実行を 10 にし、施策一覧の画像だけを撮る（約 1 万枚・1 時間前後） | 無し（DB を書かない） |
| 2 日目 | ④ | Onboarding-Screenshot-Api | 撮った画像の失敗の件数と見た目を確かめ、`THUMBNAIL_DB_WRITE=true` でデプロイし直し、`--sync-db` で施策一覧へ反映 | 施策一覧の画像が新しい仕組みの画像に変わる |
| 2 日目 | ⑤ | onboarding-manage-web | release → master | 「サムネイルを更新」が消える。作成直後の撮影と通知が無くなる。作った直後のヒントで空セレクターの警告が出る |
| 2 日目 | ⑥ | onboarding-manage-api | release → main（⑤の直後） | 無し（今の撮影 API が呼ばれなくなる） |
| 2 日目の夜 | ③' | （撮り直し） | `--list-only` を付けずに流し直し、ツリーの画像を撮る（3〜6 時間）。終わったら同時実行を 5 に戻す | エディタ拡張のツリーの画像が新しくなる |
| 後日 | ⑦ | Onboarding-Screenshot-Api ほか | 今の撮影 API の API Gateway・カスタムドメインを外す。manage-api の security-monitor の除外も外す | 無し |

- ④〜⑥ は同じ日に続けて出す。④のあと⑥までは、ヒントの保存で今の撮影 API が施策一覧の画像を上書きすることがある
- ⑤は、release に入っているアナリティクス対応（ONBS-2483、#1289）が master へ出たあとに release へ入れる
- ③と④のあいだを 1 晩空けるのは、本番の撮影の失敗の件数と画像の見た目を、DB に書く前に確かめるため
- Slack #onboarding-general の告知は、顧客から見える変化のある 2 日目（④〜⑥）の前に 1 本出す
- ⑤⑥ の release → master / main の PR では、head のコミットの CodeRabbit のステータスが `Review skipped: automatic reviews are disabled` になるかを見る（ONBS-2484 の確認）。レビューが走ってもマージは進め、空さんと汎用セッションに知らせる

## ⓪ エディタ拡張

- feature/ONBS-2479 を release → main へ出す。prod の manifest は 1.58.0 に採番済み（ストアの現行より上か、出す前に `ext-version-bump --dry-run` で確かめ直す）
- `manifest.json` が無いツアーは今の画像を出すので、ほかより先に出してよい。審査を待つ

## ① onboarding-web

- release → master へ出し、prod 用にビルドした 3 ファイルを `assets.onboarding-app.io/js/` へ上げる
  - `onboarding-init.js`・`onboarding-init-next.js`（配信 JS。処理を関数へ切り出しただけで、表示は変わらない）
  - `onboarding-thumbnail.js`（サムネイル用ビルド。顧客には配信しない）
- 上げる前に、S3 の今の版が master のビルドと同じかを確かめる。別の作業のブランチのビルドが上がっていたら、持ち主に知らせてから上げる
- 配信 JS を上げたら、配信エンドポイントを prefix でパージする（`npm run purge_cache_prod`）
- 本番のデモサイト（`?env=prod`）で、`docs/testing/scripts/onbs-2479-delivery.mjs` と同じ見比べをする

## ② 撮影 Lambda を本番に出す（DB は書かない）

1. 本番の assets バケットで、EventBridge への通知を有効にする。既存の通知の設定を読み、`EventBridgeConfiguration` を足して書き戻す（`put-bucket-notification-configuration` は設定を丸ごと置き換えるため、既存の Lambda・SQS の通知を消さない）
2. Onboarding-Screenshot-Api を release → main へ出し、Docker から `serverless deploy --stage prod` を実行する。`THUMBNAIL_DB_WRITE=false` のまま
3. 本番の確認用プロダクト 392 で、施策を保存して 1 件撮れることを確かめる（`[自動検証]` の施策を作り、終わったらアーカイブしてから消す）

## ③ 既存の施策の撮り直し（影で）

本番で撮る枚数は約 5.9 万枚（ツアー・ポップアップ 50,692、ヒント 7,861、フロート 27。2026-12-06 時点の生きている施策 7,709 件）。施策一覧の画像（約 1 万枚）を先に撮り、ツリーの画像はあとで撮る。

1. 撮影の同時実行を上げる。イベントソースマッピングの `MaximumConcurrency` を CLI で 10 にする。デプロイしても CLI で変えた値は残るので、⑤の最後で必ず 5 に戻す
2. 施策一覧の画像だけを撮る
   ```bash
   node scripts/enqueue-all-thumbnails.mjs --bucket assets.onboarding-app.io \
     --queue-url https://sqs.ap-northeast-1.amazonaws.com/091413534636/ThumbnailQueue-prod --list-only --rate 5 --send
   ```
3. 失敗の件数と DLQ を確かめ、抜き出した画像の見た目を確かめる。データから描けない施策（古い形のデータ・壊れた並び）は `manifest.json` に `unrenderable` で残り、再試行しない

プレビュー JSON の無い生きている施策は撮れない（撮るきっかけも、撮るもとのデータも無い）。2026-12-07 時点で、ツアー 25（プロダクト 44）・ツアー 27（プロダクト 46）・フロート 3（プロダクト 50）の 3 件。施策一覧は今の画像のまま残る。中身を保存し直せばプレビュー JSON が作られて撮られる

## ④ DB の更新を有効にする

1. 撮影 Lambda の `THUMBNAIL_DB_WRITE` を `true` にして、本番へデプロイし直す
2. ③で撮った施策一覧の画像を DB に書く（撮り直さない）
   ```bash
   node scripts/enqueue-all-thumbnails.mjs ... --list-only --sync-db --rate 5 --send
   ```
3. 管理画面の施策一覧で、新しい画像が出ていることを確かめる

- ④から⑥までのあいだは、ヒントを保存すると今の撮影 API（`generateScreenshot`）も撮って、施策一覧の画像を上書きすることがある（dev で確認。画像は付くので表示は壊れない）。⑥を④のあとあまり空けずに出す

## ③' ツリーの画像を撮る

- `--list-only` を付けずに流し直す。施策一覧の画像は撮り直さずに飛ばし、ステップ・ランチャーなどを撮る。同時 10 本で 3〜6 時間かかる見込みなので、夜のうちに流す
- 終わったら、同時実行を 5 に戻す

## ⑤〜⑦

- ⑤ manage-web: ブラウザでの撮影と「サムネイルを更新」を外す。カードの「サムネイルがありません」の案内も直す
- ⑥ manage-api: 撮影 API の呼び出し 25 か所と `/file/upload` の screenshot の分岐を外す
- ⑦ 今の Screenshot-Api の API Gateway・カスタムドメインを外す。先に社外の DNS に参照が残っていないかを確かめる

## dev の撮り直しで分かったこと（2026-12-06）

| 見つかったこと | 直し |
|---|---|
| Lambda の Chromium は `--single-process` で、撮るたびに作るコンテキストでページを開けない | 既定のコンテキストで開き、保存データを消す |
| ステップの `loc` で、配信 JS が別のページへ移動する | サムネイル用ビルドで `loc` を空にする |
| `isAutoSearchFocusElement` が false のステップは `delayBefore` を待つ | `delayBefore` を 0 にする |
| ランチャーを出さない設定のツアーは描けない | 出したときの見た目を描く |
| ツアーからポップアップに変えた施策は、2 つ目以降のゴールが残る | ポップアップは先頭のゴールだけを撮る |
| ステップが 100 を超える施策は 300 秒に収まらない | 残り 60 秒で打ち切り、続きをキューへ入れ直す |
| 古い形のデータ（`settings` が無い・`goals` だけ・消えたカテゴリを指す並び）は描けない | 再試行せず、`manifest.json` に `unrenderable` で残す |
| dev の DB は夜に止まる | 撮り直しの途中で止まると DB を読めずに失敗する。dev で流すときは DB の状態を見る |
