# ONBS-2474 リリース手順

概要は [2026-12-04_jira-summary.md](./2026-12-04_jira-summary.md) にある。

## 順番

| 順 | 対象 | 理由 |
|---|---|---|
| 1 | DB マイグレーション（report_db） | バッチと API が読み書きする 2 つの表が先に要る |
| 2 | onboarding-batch（イメージ・タスク定義・ルールの切り替え） | 以後の夜間バッチが 2 つの表を書く |
| 3 | 全日付の作成（`page-visits`） | API を切り替える前に 92 日ぶんがそろっていないと、ページ別一覧が空になる期間ができる |
| 4 | onboarding-manage-api | ページ別一覧の読み先を 2 つの表に替える |
| 5 | onboarding-manage-web | 表の下の注記。API と同じ日に出す |

ONBS-2433 と違い、ルールは 3 の前に切り替える。新しいリビジョンが足すのは新しい表への書き込みだけで、旧 API はその表を読まない。先に切り替えれば、3 の途中で夜間バッチが走っても、その日のぶんが欠けない。

## 0. 事前に確かめること

- dev で、ページ別一覧の数が期間全体の `COUNT(DISTINCT)` と一致し、「直近 7 日間」がまとめた表から返ること
- 3 リポジトリの `release` に、ほかの人のコミットが入っていないこと（`git log --format='%h %an %s' origin/main..origin/release`）
- onboarding-batch の main に入っている、本番に出ていない他の人の変更
- Slack #onboarding-general へ、3 リポジトリまとめてリリースを告知する

## 1. DB マイグレーション

エージェントは DB のパスワードを扱わない。本番のバッチの ECS タスクから流す（ONBS-2433 と同じ）。

```bash
onboarding-manage-api/mysql/migrations/20261204_create_event_page_view_by_page_prev_visit.sql
```

- 2 つの表に日付のパーティションがあることを `INFORMATION_SCHEMA.PARTITIONS` で確かめる
- 表を作るだけなので、旧バッチ・旧 API には影響しない

## 2. onboarding-batch

`release` → `main` をマージし、タグ（直前のタグのマイナー +1）を作る。そのあと [docs/release/batch-prod-release.md](../../release/batch-prod-release.md) の手順で、`report-site-access` のイメージを push し、タスク定義の新しいリビジョンを作り、ルールの参照先を切り替える。実行時刻（03:30）と説明は変えない。

## 3. 全日付の作成

新しいリビジョンを、コマンドを `page-visits <今日−92 日> <今日>` に差し替えて 1 回だけ動かす。ネットワークはルールのターゲットと同じにする。

```bash
REV=prod-report-site-access-batch:<新しいリビジョン>
START=$(date -v-92d +%F); END=$(date +%F)
T=$(aws events list-targets-by-rule --rule prod-report-site-access-batch --output json | jq '.Targets[0]')
aws ecs run-task --cluster prod-report-site-access-batch --launch-type FARGATE \
  --task-definition "$REV" \
  --network-configuration "$(echo "$T" | jq -c '.EcsParameters.NetworkConfiguration | {awsvpcConfiguration: {subnets: .awsvpcConfiguration.Subnets, securityGroups: .awsvpcConfiguration.SecurityGroups, assignPublicIp: .awsvpcConfiguration.AssignPublicIp}}')" \
  --overrides "{\"containerOverrides\":[{\"name\":\"prod-report-site-access\",\"command\":[\"python\",\"./report-site-access.py\",\"page-visits\",\"$START\",\"$END\"]}]}" \
  --query 'tasks[0].taskArn' --output text
```

- 1 日ごとに Athena で 7 日ぶんのログを読むので、1 日あたり数分、92 日で数時間かかる。Athena の費用は 17 ドルほど
- ログ（`/ecs/prod-report-site-access-batch`）に日ごとの `loaded csv. table=event_page_view_by_page_prev_visit` が出て、最後に `recent pages built` が 2 回出る
- 途中の日で失敗すると非ゼロで終わる。その日を開始日にして同じコマンドをやり直す
- 終わったら、365 の「直近 7 日間」で、まとめた表から上位 20 件と総数を取るクエリの時間を測る

## 4. onboarding-manage-api

`release` → `main` をマージし、タグを作る。`production.yml` の成功と、`mngV1SiteAccessReportPages-prod` の更新日時を確かめる。

## 5. onboarding-manage-web

`release` → `master` の PR を作る。CodeRabbit 以外のチェック（chromatic・typecheck・format）が通ってからマージし、タグを作る。本番への反映を確かめたら、告知のスレッドに「リリース完了です」と返信する。

## リリース後の確認

- データの多いプロダクト（365・148）でページ別アクセスを開き、「直近 7 日間」が数秒で出ること。期間を変えると 10 秒前後かかるのは想定どおり
- 数がサマリーカードの値を超えないこと。ページ別の端末数は、そのページを見た端末だけを数える
- 翌朝 03:30 の定期実行が成功し、所要時間がどれだけ延びたか
- 表の下の注記が「期間全体で重複を除いた数」になっていること

## 戻すとき

- API：1 つ前のタグのコードを `main` に戻して出し直す。ページ別一覧は延べの数に戻る
- バッチ：ルールの参照先を 1 つ前のリビジョンに戻す
- 2 つの表は消さずに残してよい。旧バッチ・旧 API は読まない
