# 施策一覧のサムネイル作成の仕組みの見直し

管理画面の施策一覧のサムネイルを、保存した内容が自動で反映される仕組みに作り直す。2026-12-05 に空さんと次の方針で進めることになった。

- 撮影はサーバー側の 1 本にまとめ、ブラウザで撮る仕組みは消す
- 描画には、エンドユーザーに配信している JS そのものを使う
- 手動の「サムネイルを更新」は消し、撮るのはプレビュー（編集中）の内容にする

配信 JS にデータを渡して表示だけさせられるかは、まだ確かめていない。これが次の作業になる。

## 1. 2026-12-05 時点では撮影の仕組みが 2 つ並んで動いている

サムネイルは、管理画面のブラウザで撮るものと、サーバー（`Onboarding-Screenshot-Api`）で撮るものの 2 系統がある。ブラウザ側が先にあり（2023-01 時点で存在）、エディタ拡張での編集に合わせてサーバー側が 2023-09 に足され、2024-05 にヒントへ広げられた。

```mermaid
flowchart LR
  user([管理画面の利用者])
  ext([エディタ拡張の利用者])

  subgraph web[onboarding-manage-web]
    detail[詳細画面を別窓で開く<br/>?type=new / ?thumbnail=update]
    h2i[html-to-image で<br/>DOM を PNG にする]
  end

  subgraph api[onboarding-manage-api]
    upload[/file/upload/]
    ws[WebSocket の保存<br/>ヒントのみ呼ぶ]
    rext[rest-ext-editor の保存]
  end

  subgraph ss[Onboarding-Screenshot-Api]
    q[POST /screenshots → SQS]
    pup[puppeteer で撮影<br/>onboarding-html-template 0.3.0]
  end

  user -->|新規作成・手動更新| detail --> h2i --> upload
  user -->|ヒントを保存| ws --> q
  ext -->|ツアーを保存| rext --> q
  q --> pup
  upload --> db1[(tours / hint_widgets /<br/>onb_float_groups の screenshot_id)]
  pup -->|ヒント| db1
  pup -->|ツアー| json[(steps_preview.json の<br/>screenshotUrl)]
```

| 画像 | いつ撮るか | どこで撮るか | 保存先 |
|---|---|---|---|
| 一覧のツアー・ポップアップ・フロート | 新規作成時と手動更新時だけ | ブラウザ | `tours.screenshot_id`・`onb_float_groups.screenshot_id` |
| 一覧のヒント | 作成時・手動更新時と、保存のたび | 作成と手動はブラウザ、保存時はサーバー | `hint_widgets.screenshot_id` |
| エディタ拡張のツリーの画像 | 拡張から保存したとき | サーバー | `steps_preview.json` の `screenshotUrl` |

ウィジェットの描画も 3 つの実装に分かれている。管理画面は配信 JS の DOM を Vue で手作業で写したものを使い、`Onboarding-Screenshot-Api` は `@stands/onboarding-html-template` の 0.3.0 を使う。エンドユーザーが見るのは配信 JS の描画で、ほかの 2 つはこれに見た目を寄せた写しにすぎない。

## 2. 2 系統あることで起きている問題

### 問題①：新規作成のたびに待たされ、操作した状態が写る

新規作成すると詳細画面が `?type=new` で開き、画面に描いたウィジェットをそのまま撮る。撮り終えるまで「サムネイル生成中」の通知が出て待たされ、そのあいだに操作すると操作中の状態が画像に入る。このとき撮っているのは作成 API が入れたテンプレートの初期値（「ツアーを作成しましょう」など）で、利用者が作った内容ではない。

### 問題②：ツアー・ポップアップ・フロートは編集しても一覧が古いまま

管理画面の保存（WebSocket）は、ツアーとフロートについてはサムネイルを撮らない。一覧を最新にするには「サムネイルを更新」で別窓を開き直すしかなく、手間がかかるので更新が滞る。エディタ拡張から保存したときはサーバー側で撮るが、書くのは `steps_preview.json` の `screenshotUrl` だけで、一覧の `tours.screenshot_id` は変わらない。

「サイト上で作成」（エディタ拡張）から作ったツアー・ポップアップ・フロートは `?type=new` を通らないため、手動で更新するまで一覧のサムネイルが付かない。

### 問題③：ヒントは 2 つの実装で撮った画像が混ざる

ヒントは作成時と手動更新時は管理画面の写しで撮り、保存時は `onboarding-html-template` で撮る。どちらも配信 JS とは別の実装なので、どちらで撮ったかで見た目が変わる。`Onboarding-Screenshot-Api` はカスタム CSS（makeup）を読み込んでいない。

### 問題④：`Onboarding-Screenshot-Api` の作りが原因の不具合

- 撮るたびに `tour_histories_{productCode}` へ行を足し、`tours.updated_at` と `updated_by` を書き換える。サムネイルを撮っただけで履歴と最終更新者が変わる
- 失敗を握りつぶすので、SQS の再試行も効かず、Lambda の Errors メトリクスは常に 0 になる。DLQ もない
- 本番の直近 7 日（2026-11-28〜12-04）で 1533 件中 43 件（約 2.8%）が失敗している。すべて撮る要素の大きさが 0 のときのエラー（`Node is either not visible or not an HTMLElement`）
- フロートには対応していない

### 問題⑤：古い画像が消えない

どちらの経路も撮るたびに新しいキー（`manage/screenshot/{ランダム}.png`）で S3 に置き、古い画像と `screenshots` の行を消さない。

## 3. 見直し後の仕組み

プレビュー JSON が書き換わったことをきっかけにして、サーバー側で撮る 1 本にする。きっかけを保存 API の呼び出しに置くと、2026-12-05 時点の 25 か所のように呼び出しが散らばり、ツアーの WebSocket 保存のような漏れが出る。プレビュー JSON の更新を合図にすれば、保存の経路に関係なく漏れない。

```mermaid
flowchart LR
  user([管理画面・エディタ拡張の利用者])
  save[保存・作成・複製<br/>WebSocket / REST / rest-ext-editor]
  s3[(S3 の *_preview.json)]
  q[S3 イベント → SQS]
  shot[撮影 Lambda<br/>配信 JS で描画して撮る]
  img[(S3 の固定キーの画像)]
  db[(DB に生成時刻を記録)]
  list[一覧・拡張のツリー<br/>URL に ?v=生成時刻]

  user --> save --> s3 --> q --> shot
  shot -->|その時点の最新の JSON を読む| s3
  shot --> img
  shot --> db
  db --> list
```

- 撮影 Lambda は、イベントが来た時点の JSON ではなく、処理する時点の最新の JSON を読んで描く。続けて保存されても最後の状態が残る
- 画像は施策ごと・撮る対象ごとに決まったキーへ上書きする。古い画像が溜まらず、問題⑤も片付く
- 一覧の画像は Cloudflare を通るので、URL に生成時刻を付けてキャッシュを切る
- 撮影の結果をプレビュー JSON に書き戻さない。書き戻すとそれが次のイベントになり、撮影が繰り返される。エディタ拡張のツリーの画像も、JSON の `screenshotUrl` ではなく決まったキーから引く
- 履歴テーブルと `updated_by` には触らない
- 失敗は投げ直して SQS の再試行に乗せ、DLQ を付ける
- 切り替えるときに、既存の施策の画像を一度まとめて作り直す

撮る対象は今と変えない。ツアーはイントロ、ポップアップは先頭ゴールの先頭ステップ、ヒントは子ヒントの吹き出しを 1 つずつ、フロートはグループ全体を撮る。エディタ拡張のツリー用に、ツアーの各ステップとランチャーも撮る。

## 4. 消すもの

| リポジトリ | 消すもの |
|---|---|
| onboarding-manage-web | `useScreenshot`、詳細画面の `?type=new` と `?thumbnail=update` の処理、「サムネイルを更新」メニュー、localStorage の `CREATE_THUMBNAIL_STATUS` |
| onboarding-manage-api | `/file/upload` の screenshot の分岐、`request_screenshot_api` の呼び出し 25 か所 |
| Onboarding-Screenshot-Api | `onboarding-html-template` での HTML の組み立て、`steps_preview.json` と履歴テーブルへの書き込み |
| Onboarding-Editor-Extension | `screenshotUrl` を JSON から読む処理 |

`Onboarding-Screenshot-Api` を作り直すか、新しく作るかは、配信 JS で描く方式が決まってから決める。

## 5. 決まっていないこと

- 配信 JS にデータを渡し、指定したウィジェットだけを強制表示できるか。顧客サイトのない空のページで、ヒントのように要素に吸着するウィジェットを描けるか。配信 JS のうちどれ（`onboarding-init.js`・`onboarding-init-next.js`・Onboarding-Web-Next）を使うか
- WebSocket の保存がどのくらいの頻度で JSON を書くか。頻度が高ければ、同じ施策の撮影をまとめる仕組みが要る
- 生成時刻を記録する DB のカラム

## 補足：調べ方と細かい数字

コードは 2026-12-05 時点の onboarding-manage-web（master）、onboarding-manage-api（main）、Onboarding-Screenshot-Api（main）、Onboarding-Editor-Extension（feature/ONBS-1991）を読んだ。動かしてはいない。件数と所要時間は本番の CloudWatch のメトリクスと Logs Insights から取った。

- `generateScreenshot-prod` の呼び出しは、直近 90 日の平日でおおむね 100〜570 回/日で、12/03 は 324 回、12/04 は 576 回だった
- 所要時間は直近 7 日で平均 1.77 秒、p95 が 4.28 秒で、直近 30 日では最大 20.9 秒かかっている。メモリは割り当て 2048MB のうち最大 1116MB を使っている
- `Onboarding-Screenshot-Api` は CI がなく、手動でデプロイしている
- `onboarding-html-template` は 2026-01-29 の 0.7.0 を最後に更新が止まっている。onboarding-web は 0.7.0、`Onboarding-Screenshot-Api` は 0.3.0 を使い、Onboarding-Web-Next は使っていない
- ヒントの手動更新は、親ヒントの詳細画面を `hint_widget_id` なしで開くため、どの子ヒントで押しても先頭の子を撮り直しているように読める。実機では確かめていない
