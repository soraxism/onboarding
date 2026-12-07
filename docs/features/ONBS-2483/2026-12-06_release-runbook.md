# ONBS-2483 本番リリースの手順

表を作り、バッチで過去ぶんを入れてから日次を切り替える。API は表が空のあいだ、または表より古い開始日の期間を従来の数え方で返すので、API と画面はどの順で出しても数字は変わらない。

| 順 | リポジトリ | やること | 本番への影響 |
|---|---|---|---|
| 1 | onboarding-manage-api | マイグレーションで 2 つの表を作る（中身は空） | なし |
| 2 | onboarding-batch | release → main、タグ、report-event-summary のイメージ push、タスク定義の新しいリビジョン | なし（ルールは古いリビジョンのまま） |
| 3 | onboarding-batch | 新しいリビジョンで `login-prev-visits` を流し、過去ぶんを作る | writer の書き込みが 3〜4 時間増える |
| 4 | onboarding-batch | 新しいリビジョンで引数なしを 1 回流してから、ルールを切り替える | 01:35・13:35 の実行が数十秒延びる |
| 5 | onboarding-manage-api・onboarding-manage-web | release → main | ポップアップのサマリーが表を読む。ガイドレポートの期間が 92 日まで |

Slack #onboarding-general への告知は、2 と 5 の main へのマージの前に 1 投稿でまとめて出す。「リリース完了です」は 5 の確認のあとに返す。

## 0. 前に確かめること

- 本番の report-event-summary は `prod-report-event-summary-batch:11`、イメージは 4.16.0 の `20261116.01`。ルールは `every_twelve_hours`（01:35・13:35 JST）で、dev のターゲットも同じルールに入っている。切り替えるターゲットの ID は `prod-report-event-summary-batch`
- report-event-summary の 4.16.0 以降の変更は ONBS-2483 だけか、`git log 4.16.0..origin/main -- src/report_event_summary src/report-event-summary.py src/common` で確かめる
- 各リポジトリの release に、ほかの人のコミットが入っていないかを `git log origin/main..origin/release` で確かめる。manage-api・manage-web は別のセッションが触っていることが多いので、CLAUDE.md の 0-1 に沿って先に連絡する

## 1. 表を作る

`mysql/migrations/20261206_create_event_login_prev_visit.sql` を本番の report_db（writer）に流す。空の表を作るだけ。

## 2. バッチのリリース

[docs/release/batch-prod-release.md](../../release/batch-prod-release.md) の 1〜2 に沿う。

1. onboarding-batch の release → main を merge commit でマージし、`gh release create` でタグを打つ（feature を含むので 4.22.0）
2. タグから detached のワークツリーを切り、`echo y | bash scripts/push.sh prod report-event-summary` で push する
3. `docs/release/scripts/batch/register_td.sh prod-report-event-summary-batch <日付タグ>` で新しいリビジョンを作る

## 3. 過去ぶんを作る

新しいリビジョンで、command を上書きして 1 回流す。ルールの prod のターゲットのネットワーク設定を使う。

```bash
NC=$(aws events list-targets-by-rule --rule every_twelve_hours \
  --query "Targets[?Id=='prod-report-event-summary-batch'].EcsParameters.NetworkConfiguration.awsvpcConfiguration | [0]" --output json)
NET=$(python3 -c "import json,sys;n=json.loads(sys.argv[1]);print(json.dumps({'awsvpcConfiguration':{'subnets':n['Subnets'],'securityGroups':n['SecurityGroups'],'assignPublicIp':n.get('AssignPublicIp','DISABLED')}}))" "$NC")
aws ecs run-task --cluster prod-report-event-summary-batch --launch-type FARGATE \
  --task-definition prod-report-event-summary-batch:<新しいリビジョン> --network-configuration "$NET" --started-by ONBS-2483-backfill \
  --overrides '{"containerOverrides":[{"name":"prod-report-event-summary","command":["python","report-event-summary.py","login-prev-visits","<開始日>","<終了日>"]}]}'
```

- 開始日は、画面で選べる 365 日前より少し前にする（リリース日の 370 日前）。終了日はリリースの前日
- 来た日は開始日の 92 日前から入れ始めるので、全体で約 460 日ぶん `event_login` を読む。1 日 20〜30 秒とみて 3〜4 時間
- writer で動くので、ほかのバッチ（01:35・01:45・03:30・04:30・13:35・13:45）と重ならないように始める。終わらないときは途中で止め、止まった日を開始日にして流し直す（同じ日は消してから入れ直す）
- 日次のルールを切り替える前に流す。新しいリビジョンの日次は、100 日より古い来た日を消すため、過去ぶんの作成と重なると探す履歴が欠ける

```sql
-- 確認（reader）
SELECT COUNT(*), COUNT(DISTINCT date), MIN(date), MAX(date) FROM onboarding_report_db.event_login_by_prev_visit;
```

上位のプロダクト（365・148・253）の直近 30 日を、表の足し上げと `event_login` の `COUNT(DISTINCT uuid)` で比べる。reader で、1 本 60 秒の上限を付けて流す。

## 4. 日次ルールを切り替える

新しいリビジョンで引数なしを 1 回流し、`login prev visits rebuilt` が昨日・今日の 2 日ぶん出て、終了コードが 0 であることを確かめてから切り替える。

```bash
docs/release/scripts/batch/rule_target.sh switch every_twelve_hours \
  prod-report-event-summary-batch prod-report-event-summary-batch:<新しいリビジョン> --dry-run
docs/release/scripts/batch/rule_target.sh switch every_twelve_hours \
  prod-report-event-summary-batch prod-report-event-summary-batch:<新しいリビジョン>
```

## 5. API と画面のリリース

manage-api・manage-web の release → main を merge commit でマージし、タグを打つ（feature を含むのでマイナー +1）。

| 項目 | 確かめ方 |
|---|---|
| 391・392 のガイドレポートのポップアップのサマリーが 200 で返る | 画面（管理者） |
| 自社プロダクトのログインの端末数が、`event_login` の `COUNT(DISTINCT uuid)` と一致する | 画面（管理者で閲覧のみ）・DB（reader） |
| 365 のポップアップのサマリーが打ち切られない | 監査ログ・DB で API と同じ形のクエリの時間（顧客のプロダクトなので画面は開かない） |
| 93 日のカスタム期間を適用できない | 画面 |

## 戻すとき

- API・画面: 1 つ前のタグの main へ戻す。表は残っても害はない
- バッチ: ルールを `prod-report-event-summary-batch:11` へ戻す。表の更新が止まると、API は表の最新の日が最終集計日時の日より前になった時点で従来の数え方に戻る

## 2026-12-06 の実施記録

| 時刻 | 内容 |
|---|---|
| 19:4x | release へ batch #204・manage-api #962・manage-web #1289 をマージ。本番の report_db に 2 つの表を作成 |
| 19:4x | #onboarding-general に告知。batch #206 → main、4.22.0。`20261206.01` を push、リビジョン 12 |
| 19:51 | リビジョン 12 で `login-prev-visits 2025-12-01 2026-12-05` を開始 |
| 20:26 | 1 日ぶんに約 70 秒（来た日 35 秒・件数 33 秒）かかり、370 日では 03:30 ごろまで writer の CPU が 90% 台のまま続くと分かった。空さんの判断で範囲を 2026-09-01 以降に絞る |
| 20:30 | タスクを止め、作りかけの 2 つの表を TRUNCATE（API は未リリースで誰も読んでいない） |
| 20:32 | `login-prev-visits 2026-09-01 2026-12-05` で流し直し |
| 21:2x | 残りの古い分を新しい日から足す `login-prev-visits-backward` を追加（#207 → #208、4.23.0）。`20261206.02` を push、リビジョン 13。dev で、9/1 以降を作ってから 8 月を新しい日から足し、表の範囲の期間がすべて従来の数え方と一致することを確かめた |
| 0:14 | 9/1〜12/5 の 96 日を作り終えた（終了コード 0）。日を進めるたびに一番古い来た日を消すぶん、1 日約 105 秒かかった |
| 0:20 | reader で 365・148・253・309 の 30 日、148・253・309 の 92 日が `COUNT(DISTINCT uuid)` と一致 |
| 0:34 | リビジョン 13 で引数なしを 1 回流し、12/06・12/07 を作り直して終了コード 0。ルール `every_twelve_hours` をリビジョン 13 へ切り替え |
| 0:35〜0:48 | manage-api #963 → main、5.127.0。manage-web #1290 → master、7.128.0。本番のデプロイまで完了 |
| 0:55 | chrome-agent に管理者のログインが無く、画面の確認は朝に回す |
| 1:10 | 管理者のログインをもらい、391・392・自社プロダクトで画面を確認。端末数は DB と一致、93 日は適用不可。#onboarding-general に「リリース完了です」 |
| 1:35 | 切り替え後はじめての定期実行（リビジョン 13）。12/06・12/07 の来た日と件数を作り直し、終了コード 0（12 分） |

古い日から作る `login-prev-visits` で表を前に広げると、作り始めた時点で表の最も古い日が下がり、API がまだ作っていない日も表にあるものとして数える。そのため、すでに作った範囲より前は `login-prev-visits-backward` で新しい日から足す。途中で止めても作り終えた範囲は途切れない。

### 残りの古い分（2025-12-01〜2026-08-31）

夜間のバッチが終わる 05:45 ごろから 9:00 まで、リビジョン 13 で流す。1 日 70〜80 秒で、1 回に 140 日前後進む。日次（01:35・13:35）と重ねない。

```bash
# 1 回目（12/7 朝）
... --overrides '{"containerOverrides":[{"name":"prod-report-event-summary","command":["python","report-event-summary.py","login-prev-visits-backward","2025-12-01","2026-08-31"]}]}'
```

9:00 にタスクを止め、ログに最後に出た `login prev visits rebuilt` の日の前日を終了日にして、翌朝に流し直す。

#### 12/7 朝の 1 回目は 5 日しか進まなかった

05:45 に流し始め、9:00 に止めた時点で作り終えたのは 8/31〜8/27 の 5 日だった。表の最も古い日は 2026-08-27 になっている。

- 始めの 2 時間半（05:46〜08:15）は、8/31 から 92 日前までの来た日を作る準備に使った。止めて流し直すたびに、この準備をやり直す
- 準備のあとは 1 日に 5〜16 分かかった。9 月以降を作ったときの約 105 秒を大きく上回る
- 書き込み側の CPU は 06:00〜06:30 に 85〜96% まで上がった。施策成果のバッチの直後と重なっている

残りの 269 日（2025-12-01〜2026-08-26）は、この速さだと 45 時間ほどかかり、朝の時間帯では 1 か月近く続く。2 回目は流さず、続けるかどうかを空さんと決める。

