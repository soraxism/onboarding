# ONBS-2477・ONBS-2502 リリース手順

CSV 出力の依頼制（ONBS-2477）とアナリティクスの一般公開（ONBS-2502）を、2026-12-10 に一緒に出す。時刻は空さんが決める。設計は [2026-12-08_design.md](2026-12-08_design.md)、dev の確認は [2026-12-08_test-checklist.md](2026-12-08_test-checklist.md) と [ONBS-2502 の確認項目](../ONBS-2502/2026-12-09_test-checklist.md) にある。

| リポジトリ | PR | 中身 |
|---|---|---|
| onboarding-manage-api | #980 | CSV の依頼・一覧・ダウンロード・削除の API、作成用の Lambda、バケット・テーブル・アラーム |
| onboarding-manage-web | #1299 | アナリティクスの一般公開、ナビのガイド・チャットの出し分け、チャットのレポート画面の削除、成果計測の欄 |
| onboarding-manage-web | #1301 | 作成を開始・作成済みの CSV の一覧・削除・ダウンロード済み（#1299 の上に乗せている） |

## 順番

| 順 | 対象 | 理由 |
|---|---|---|
| 1 | manage-api を main へ | 新しい API とリソースができる。画面はまだ同期の API を使うので、利用者から見た変化はない |
| 2 | canvas に 2-8 を足す | 1 日の依頼数のアラームが本番で鳴りうるようになる。文案は [2026-12-08_canvas-draft.md](2026-12-08_canvas-draft.md) にある |
| 3 | manage-web を master へ | #1299 → #1301 の順で release へ入れ、release → master は 1 回で出す |

**manage-web を manage-api より先に出さない。** 画面が呼ぶ新しい API がなく、CSV を作れなくなる。
**#1299 だけを先に master へ出さない。** #1301 がないと、一般のユーザーが CSV 出力の画面で同期のダウンロードを使い、作成が途中で止まる元の問題に当たる。
Chromatic の枠を減らさないよう、manage-web の master へのマージは 1 回にまとめる。2026-12-09 に谷川さんから頼まれた。

告知は 1 本にまとめ、1 の main へのマージの前に #onboarding-general へ流す。文案は [2026-12-09_release-announcement-draft.md](2026-12-09_release-announcement-draft.md) にある。

## 0. 出す前に

- 両リポジトリで `git log --format='%h %an %s' origin/{main,master}..origin/release` を見て、他の人の分が入っていないかを確かめる。入っていたら一覧を空さんに見せて、一緒に出してよいかを聞く
- `ListAgents` で manage-api・manage-web を触っているセッションを探し、出すものと時刻を `SendMessage` で伝える
- #980・#1301 の CodeRabbit の指摘が残っていないこと、#1301 の Chromatic（UI Tests）が通っていることを確かめる
- 直前のタグを確かめる。2026-12-09 時点では manage-api が 5.132.0、manage-web が 7.130.0 なので、どちらも feature を含むため 5.133.0・7.131.0 になる

## 1. manage-api

1. #980 を release へ squash マージする
2. ダウンロードの通知のルール `onboarding-csv-download-notify-prod` に、新しいバケットを 1 件足す（下の「ダウンロードの通知」）。バケットがまだなくても足してよい
3. main で同じデプロイの CI が回っていないことを確かめる
4. #onboarding-general に告知する
5. release → main の PR（`20261210 Release`）を作り、マージコミットでマージする
6. 本番のデプロイが終わったら、できたものを確かめる
   - バケット `prod-onboarding-csv-export`。公開アクセスの停止、暗号化、ライフサイクル（`exports/` 7 日・`athena-results/` 1 日）、バケットポリシーが入っている
   - テーブル `csv_export_jobs_prod`（TTL）
   - 関数 4 つ（`mngV1ReportCsvExports`・`mngV1ReportCsvExportsDownloadUrl`・`mngV1ReportCsvExportsExportId`・`mngV1ReportCsvExportWorker`）と失敗の送り先 `mngV1ReportCsvExportWorkerFailure`
   - アラーム `[PROD] 管理画面 CSV 作成の依頼数の上限`（通知先が manage-api-security-alert-prod）
   - 作成用の Lambda のロールで、SES の送信が `support@onboarding-app.io`・`onboarding-app.io` だけ allowed になる（IAM のシミュレーター）
   - 証跡 `onboarding-csv-download-prod` の対象に `prod-onboarding-csv-export/exports/` が入っている
7. `gh release create 5.133.0 --target main` でタグとリリースノートを作る

### ダウンロードの通知

#manage-api-csv-download-prod は、署名付き URL で CSV が取られるたびに通知する。仕組みは S3 の `GetObject` → 証跡 `onboarding-csv-download-prod` → EventBridge のルール `onboarding-csv-download-notify-prod` → SNS `manage-api-csv-download-prod` → Chatbot で、2026-12-10 に鈴木さんから手順をもらった。証跡は #980 の `serverless.yml` に入っているが、ルールは serverless の外にあり AWS CLI で直す。ルールを直さないと、新しい CSV 出力のダウンロードは通知されない。

ルールの条件の `detail` → `$or` の最後に、次の 1 件を足す。`exports/` で絞るのは、同じバケットの `athena-results/` を通知しないため。

```
{"requestParameters": {"bucketName": ["prod-onboarding-csv-export"], "key": [{"prefix": "exports/"}]}}
```

1. `aws events describe-rule --name onboarding-csv-download-notify-prod --region ap-northeast-1 --query EventPattern --output text >| before-prod.json` で今の条件を控える
2. 控えに上の 1 件を足した `event-pattern-prod.json` を作る
3. `aws events put-rule --name onboarding-csv-download-notify-prod --event-pattern file://event-pattern-prod.json --state ENABLED --region ap-northeast-1`
4. `aws events list-targets-by-rule --rule onboarding-csv-download-notify-prod --region ap-northeast-1` で、送信先が SNS `manage-api-csv-download-prod` の 1 件だけのままであることを確かめる

古い場所（3 バケットの `aggregated-download-src/`）は、同期の API が残るあいだは通知を続けるので、ここでは外さない。外すのは ONBS-2511 で、証跡の 3 行とルールの 1 件を一緒に外す。

2026-12-09 時点で、本番にバケットとテーブルはまだなく、名前は衝突しない。

## 2. canvas

#manage-api-security-alert-prod の canvas「セキュリティ通知の対応マニュアル」に、文案の 1（通知の一覧の 1 行）と 2（2-8 の章）を足す。

## 3. manage-web

1. #1299 を release へ squash マージし、続けて #1301 を squash マージする。#1301 の差分には #1299 の分も入っているが、同じ中身なので衝突しない。衝突したら止めて確かめる
2. master で同じデプロイの CI が回っていないことを確かめる
3. release → master の PR を作る。タイトルは `20261210 Release` で、同じ日の 2 本目なら `20261210 Release_01` にする。Chromatic と typecheck が通るのを待ってから、マージコミットでマージする。待たずにマージすると、Chromatic が「master 未取り込み」で失敗する
4. 本番のデプロイが終わったら、下の「本番の確認」を進める
5. `gh release create 7.131.0 --target master` でタグとリリースノートを作る

## 本番の確認

検証用プロダクト（391 / 392）で、`credentials.local.md` の本番の確認用ユーザー（一般ユーザー・二要素認証なし）で行う。chrome-agent につなぎ、ログインは人に頼まない。顧客のプロダクトには触らない。

| # | 確認すること | 期待 |
|---|---|---|
| 1 | 一般ユーザーで左のメニューのアナリティクスを開く | ガイドのタブで施策成果・ガイドレポート・カスタムイベントレポート・サイトアクセス・AI利用レポート・CSV出力が出て、開ける。チャットのタブではサイトアクセス・AI利用レポート・CSV出力だけが出る |
| 2 | チャットのタブのメニュー | 「レポート」がない。`/ai/report` を開いても、チャットのレポートの画面は出ない |
| 3 | 391 の CSV 出力で、ログイン数・直近 7 日を「作成を開始」 | 受け付けの通知が出て、一覧に作成中で並ぶ。開いたままで自動で作成済みに変わり、［ダウンロード］が出る |
| 4 | 作成用の Lambda のログ | 送信 1 件・SES の応答 200・ERROR 0 件 |
| 5 | ［ダウンロード］ | CSV が保存され、状態が「ダウンロード済み」に変わる。ファイル名と BOM が今までと同じ |
| 6 | ［削除］→ 確認の［OK］ | 「CSVを削除しました。」が出て、一覧から消える |
| 7 | 旧レポートメニュー（`/report`）の CSV | 同じく「作成を開始」と一覧が出る |
| 8 | 392 で施策の公開設定を開く | 一般ユーザーでも「成果計測」の欄が出る。設定はしない（閉じる） |
| 9 | ⓘ の注記 | 「CSVは「作成を開始」をクリックしたユーザーに限りダウンロードできます。作成から7日後に削除されます。」 |
| 10 | 5 のダウンロードのあと、#manage-api-csv-download-prod | 数分で通知が届き、バケットが `prod-onboarding-csv-export`、キーが `exports/` で始まる |

確認で作った CSV は、6 で消したもの以外も 7 日で消える。

大きなデータでメモリが増えないことは、自社プロダクト「オンボーディング管理画面」（148）で CSV を 1 件作って見てよい（2026-12-08 空さんの了承）。148 は一般の確認用ユーザーでは開けないので、システム管理者でのログイン（二要素認証のコードは人が入れる）が要る。必須にはしない。

すべて済んだら、告知のスレッドに「リリース完了です」と返信し、Jira の ONBS-2502・ONBS-2477 を完了にする。

## 戻すとき

- manage-web だけを戻せば、画面は同期の CSV ダウンロードに戻る。同期の API は manage-api に残してある
- manage-api を戻すと、作成済みの CSV が取れなくなる。manage-web を先に戻してから戻す
- バケットとテーブルは CloudFormation の削除で消える。バケットに CSV が残っていると削除に失敗するので、戻すときは中身を確かめてから決める

## 出したあと

- E2E のレビュー（`e2e-checklist-reviewer`）を、manage-web で起動したセッションで通す
- 同期の API（`/v1/report`・`/v1/error-report`）と、使わなくなった画面のコードの片付けを、本番に出して 1 週間ほどで ONBS-2511 で行う（設計の「同期の API は依頼制を出してから 1 週間ほどで消す」）。ダウンロードの通知の証跡とルールから `aggregated-download-src/` を外すのも、このときに行う
- 旧レポートの導線をシステム管理者だけにする ONBS-2503 は、12/18 15:00 ごろに出す。#1299 より先に release へ入れない

## 実行記録

| 時刻 | 内容 |
|---|---|
| 11:08 | release に他の人の分がないことを確かめ、manage-api・manage-web を触っていそうなセッション（AIチャットの会話上限・LLM追加対応・汎用・コードレビュー）に連絡した |
| 11:09 | manage-api #980 を release へ squash マージ。本番の通知のルール `onboarding-csv-download-notify-prod` に `prod-onboarding-csv-export` の `exports/` を足した（送信先は SNS の 1 件のまま） |
| 11:10 | #onboarding-general に告知 |
| 11:11 | manage-api #981（20261210 Release）をマージコミットでマージ。本番のデプロイは成功 |
| 11:2x | バケット・テーブル（TTL）・関数 5 つ（ロールも）・アラーム・証跡を確かめた。作成用のロールの SES は `support@onboarding-app.io`・`onboarding-app.io` だけ allowed。タグ 5.133.0 |
| 11:1x | manage-web #1299 を release へ squash マージ。#1301 が release と衝突した（#1299 を squash したため）。#1301 は #1299 の最新を含み、release の中身は #1299 の最新と同じだったので、release を取り込むマージ（中身は a2b5a19a2 のまま）を空さんの了承を得て push し、#1301 を squash マージ。release の中身がレビュー済みの #1301 と同じことを確かめた |
| 11:2x | canvas に 1-2 の 1 行と 2-8 を足した。2-8 の対応の 3 に、ダウンロードが #manage-api-csv-download-prod にも通知されることを書き足した |
| 11:20 | manage-web #1303（20261210 Release）をマージコミットでマージ。Chromatic・typecheck は通過。本番のデプロイは 11:29 に成功。タグ 7.131.0 |
| 11:5x | 本番の確認。確認用ユーザー（一般ユーザー）でヘッドレスのブラウザを使うと、WAF の `AWS-AWSManagedRulesBotControlRuleSet` で止まる（3 件）。ヘッドありのブラウザで確かめた。結果は下 |

本番の確認の結果（2026-12-10）

| # | 結果 |
|---|---|
| 1 | OK。ガイドのタブに施策成果・ガイドレポート・カスタムイベントレポート・サイトアクセス・AI利用レポート・CSV出力、チャットのタブにサイトアクセス・AI利用レポート・CSV出力。6 画面とも開けた。ガイドレポートで目標の集計 API が 404 を返したが、391 に目標の集計データがないときのもともとの応答で、画面にエラーは出ない |
| 2 | OK。チャットのタブに「レポート」がなく、`/ai/report` は 404 Not Found |
| 3 | OK。受け付けの通知が出て一覧に作成中で並び、12 秒で自動で作成済みに変わった |
| 4 | OK。作成用の Lambda のログは成功 1 件・SES の送信 1 件（MessageId あり）・ERROR 0 件 |
| 5 | OK。ファイル名 `ログイン数-2026120400-2026121009.csv`、BOM あり、状態が「ダウンロード済み」に変わった。ファイルはすぐ消した |
| 6 | OK。「CSVを削除しました。」が出て一覧から消えた |
| 7 | OK。`/report` に「作成を開始」と一覧が出る |
| 8 | OK。392 の施策は公開中のツアーとヒントだけで公開設定を開けなかったので、空さんの了承を得て `[自動検証] ONBS-2502_20261210_公開設定` のポップアップを下書きで作り、公開設定を開いた。一般ユーザーで「成果計測」の欄が出て、「あとで設定する」が選ばれていた。キャンセルし、ポップアップは消した（削除 200・取得 404） |
| 9 | OK。注記の文言がある |
| 10 | OK。ダウンロードの 9 秒後に #manage-api-csv-download-prod に通知。バケット `prod-onboarding-csv-export`、キーは `exports/` で始まり、署名したロールは `onboarding-csv-export-download-prod` |

12:14 に #onboarding-general の告知のスレッドへ「リリース完了です」を返し、Jira の ONBS-2502・ONBS-2477 を完了にした。
