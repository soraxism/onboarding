# ONBS-2433 リリース手順

概要は [2026-12-04_jira-summary.md](./2026-12-04_jira-summary.md)。

## 順番

| 順 | 対象 | 理由 |
|---|---|---|
| 1 | DB マイグレーション（report_db） | バッチと API が読み書きする 2 つの表が先に要る |
| 2 | onboarding-batch（イメージとタスク定義） | 新しいリビジョンで全日付を作る |
| 3 | 全日付の作成（`visits`） | API を切り替える前に 92 日ぶんがそろっていないと、サマリーが 0 を返す期間ができる |
| 4 | EventBridge ルールの切り替えと時刻の変更 | 以後の夜間バッチが 2 つの表を書く |
| 5 | onboarding-manage-api | サマリーの読み先を事前集計の表に替える |
| 6 | onboarding-manage-web | 取得失敗時の通知の文言。ほかと独立しているが、同じ日に出す |

2〜5 は同じ日に続けて行う。3 のあと 4 までに夜間バッチ（旧リビジョン）が走ると、その日の来た日が 2 つの表に入らない。3 は夜間バッチと重ならないよう、20 時台までに始める。

## 0. 事前に確かめること

- dev で、2 つの表が夜間バッチで埋まり、サマリーの数が `COUNT(DISTINCT)` と一致すること
- onboarding-batch の main に入っている、本番に出ていない他の人の変更を鈴木くんに確かめる。2026-12-04 時点では、本番のイメージ（`20261116.01`）のあとに Iceberg まわり（`src/common/log_iceberg/`）の追加と `src/common/pd_utils.py` の引数の追加がある。サイトアクセスのバッチはどちらも import していない
- 3 リポジトリの `release` に、ほかの人のコミットが入っていないこと（`git log --format='%h %an %s' origin/main..origin/release`）
- Slack #onboarding-general へ、3 リポジトリまとめてリリースを告知する

## 1. DB マイグレーション

人が流す。エージェントは DB のパスワードを扱わない。

```bash
mysql ... < onboarding-manage-api/mysql/migrations/20261203_create_event_page_view_by_prev_visit.sql
```

- `SHOW CREATE TABLE` で、`event_page_view_visit` にパーティションがなく、`event_page_view_by_prev_visit` に日付のパーティションがあることを確かめる
- 表を作るだけなので、旧バッチ・旧 API には影響しない

## 2. onboarding-batch

`release` → `main` をマージし、タグ（直前のタグのマイナー +1）を作る。そのあとは [docs/release/batch-prod-release.md](../../release/batch-prod-release.md) の 1〜2 で、`report-site-access` のイメージを push し、タスク定義の新しいリビジョンを作る。ルールの参照先はまだ切り替えない。

## 3. 全日付の作成

新しいリビジョンを、コマンドを `visits <今日−92 日> <今日>` に差し替えて 1 回だけ動かす。ネットワークはルールのターゲットと同じにする。

```bash
REV=prod-report-site-access-batch:<新しいリビジョン>
START=$(date -v-92d +%F); END=$(date +%F)
T=$(aws events list-targets-by-rule --rule prod-report-site-access-batch --output json | jq '.Targets[0]')
aws ecs run-task --cluster "$(echo "$T" | jq -r .Arn)" --launch-type FARGATE \
  --task-definition "$REV" \
  --network-configuration "$(echo "$T" | jq -c '.EcsParameters.NetworkConfiguration | {awsvpcConfiguration: {subnets: .awsvpcConfiguration.Subnets, securityGroups: .awsvpcConfiguration.SecurityGroups, assignPublicIp: .awsvpcConfiguration.AssignPublicIp}}')" \
  --overrides "{\"containerOverrides\":[{\"name\":\"prod-report-site-access\",\"command\":[\"python\",\"./report-site-access.py\",\"visits\",\"$START\",\"$END\"]}]}" \
  --query 'tasks[0].taskArn' --output text
```

- 2 時間前後かかる。ログ（`/ecs/prod-report-site-access-batch`）に日ごとの `visits updated` と `prev visits rebuilt` が出る
- 終わったら、データの多いプロダクトの直近 30 日で、事前集計の表から出した数と `COUNT(DISTINCT)` が一致することを確かめる。クローンで使った SQL は [2026-12-03_clone-measurement.md](./2026-12-03_clone-measurement.md) にある
- 途中で失敗しても、同じコマンドで最初からやり直せる（日ごとに消してから入れる）

## 4. ルールの切り替えと時刻の変更

```bash
docs/release/scripts/batch/rule_target.sh switch prod-report-site-access-batch prod-report-site-access-batch "$REV"
aws events put-rule --name prod-report-site-access-batch \
  --schedule-expression 'cron(30 18 * * ? *)' --state ENABLED \
  --description 'サイトアクセス 集計バッチ (03:30 JST 日次 / 集計済み最終日の翌日から当日まで最大7日を洗い替え / 施策成果計測の04:30〜と重ならない時間)'
```

- `put-rule` は、渡さなかった項目（説明など）を空で上書きする。上の 3 つは必ず渡す
- [docs/release/batch-prod-release.md](../../release/batch-prod-release.md) の一覧の時刻を 03:30 に直す

## 5. onboarding-manage-api

`release` → `main` をマージし、タグ（直前のタグのマイナー +1）を作る。`production.yml` の成功と、`mngV1SiteAccessReport-prod` の更新日時を確かめる。

## 6. onboarding-manage-web

`release` → `master` の PR を作る。CodeRabbit 以外のチェック（chromatic・typecheck・format）が通ってからマージし、タグを作る。本番への反映を確かめたら、告知のスレッドに「リリース完了です」と返信する。

## リリース後の確認

- データ量の多いプロダクト（365・148・309）でサイトアクセス画面を開くと、サマリーカードに数が出ること。応答時間も見る
- 翌朝 03:30 の定期実行が成功していること。所要時間はいまの 2 分前後から 7〜8 分に延びる見込みなので、それに収まるかを見る
- 03:30 前後の書き込み側インスタンスの CPU・ReadIOPS・`BufferCacheHitRatio`。リリース後 1 週間は毎日見る
- サマリーの取得に失敗したときのトーストが「サイトアクセスのサマリーの取得に失敗しました。」になること

## 戻すとき

- API：1 つ前のタグのコードを `main` に戻して出し直す。サマリーは元の集計に戻る（データ量の多いプロダクトでは出なくなる）
- バッチ：4 のコマンドで、旧リビジョン（`prod-report-site-access-batch:2`）と元の時刻（`cron(0 20 * * ? *)`）・元の説明に戻す
- 2 つの表は消さずに残してよい。旧バッチ・旧 API は読まない
