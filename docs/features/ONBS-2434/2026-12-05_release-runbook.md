# ONBS-2434 本番リリースの手順

新しい表を作り、過去ぶんを入れてから API を出す。API を先に出すと、表が空のあいだサマリーとイベント別集計の端末数などが 0 になる。

| 順 | リポジトリ | やること | 本番への影響 |
|---|---|---|---|
| 1 | onboarding-manage-api | マイグレーションで表を作る（中身は空） | なし（まだ誰も読まない） |
| 2 | onboarding-batch | release → main、タグ、イメージ push、タスク定義の新しいリビジョン | なし（ルールは古いリビジョンのまま） |
| 3 | onboarding-batch | 新しいリビジョンで `prev-visits` を流し、過去ぶんを作る | Athena と report_db の書き込みが増える |
| 4 | onboarding-batch | 過去ぶんを確かめ、新しいリビジョンで日次と同じ処理を 1 回流してから、日次ルールを切り替える | 翌朝 04:30 から直近 8 日を毎日作り直す |
| 5 | onboarding-manage-api | release → main（API のデプロイ） | 画面が新しい表を読む |

Slack #onboarding-general への告知は、2 と 5 の main へのマージの前に 1 投稿でまとめて出す。「リリース完了です」は 5 の確認のあとに返す。

## 0. 前に確かめること

- 本番の施策成果バッチは `prod-report-guide-outcome-batch:5` で、イメージは 4.16.0 の `20261116.01`
  - 4.16.0 のあと main に入った共通部分は `src/common/log_iceberg/`（新規）と `pd_utils.py` だけで、施策成果バッチ（`common.classes.athena`・`db`・`logger`）は読まない
  - 新しいイメージには施策成果バッチの変更として ONBS-2434 だけが入る
- 両リポジトリの release に、ほかの人のコミットが入っていないかを `git log origin/main..origin/release` で確かめる
- 時間帯は、施策成果の日次（04:30）・ポップアップの集計（01:45・13:45）と重ならない日中にする

## 1. 表を作る

`mysql/migrations/20261205_create_custom_event_fire_by_prev_visit.sql` を本番の report_db（writer）に流す。空の表を作るだけなので一瞬で終わる。サイトアクセスのタスク定義に SQL を埋め込んで流す。接続先が本番の writer でなければ止まるようにしておく。

```sql
-- 確認
SELECT partition_name, partition_description FROM information_schema.partitions
WHERE table_schema = 'onboarding_report_db' AND table_name = 'custom_event_fire_by_prev_visit';
-- → p20210101 の 1 行
```

## 2. バッチのリリース

[docs/release/batch-prod-release.md](../../release/batch-prod-release.md) の 1〜2 に沿う。

1. onboarding-batch の release → main を merge commit でマージし、`gh release create` でタグを打つ（feature を含むので 4.21.0）
2. タグから detached のワークツリーを切り、`echo y | bash scripts/push.sh prod report-guide-outcome` で push する（その日 2 回目なら `TAG=YYYYMMDD.02`）
3. `docs/release/scripts/batch/register_td.sh prod-report-guide-outcome-batch <日付タグ>` でリビジョン 6 を作る

日次ルールはリビジョン 5 を固定で参照しているので、push しただけでは本番は変わらない。

## 3. 過去ぶんを作る

リビジョン 6 で、command を上書きして 1 回流す。`rule_target.sh run` は command を上書きできないので、ルールのネットワーク設定を読んで `run-task` を直接叩く（dev でも同じ形で流した）。

```bash
NC=$(aws events list-targets-by-rule --rule prod-report-guide-outcome-batch-daily \
  --query 'Targets[0].EcsParameters.NetworkConfiguration.awsvpcConfiguration' --output json)
NET=$(python3 -c "import json,sys;n=json.loads(sys.argv[1]);print(json.dumps({'awsvpcConfiguration':{'subnets':n['Subnets'],'securityGroups':n['SecurityGroups'],'assignPublicIp':n.get('AssignPublicIp','DISABLED')}}))" "$NC")
aws ecs run-task --cluster prod-report-guide-outcome-batch --launch-type FARGATE \
  --task-definition prod-report-guide-outcome-batch:6 --network-configuration "$NET" --started-by ONBS-2434-backfill \
  --overrides '{"containerOverrides":[{"name":"prod-report-guide-outcome","command":["python","report-guide-outcome.py","prev-visits","<開始日>","<終了日>"]}]}'
```

- 開始日は、画面で遡れる 92 日と前期間の 31 日より前にする。リリース日から 130 日ほど前（12/7 なら 2026-07-30）
- 終了日はリリースの前日
- **古い日から 1 日ずつ作る（`prev-visits` がその順に流す）。** RANGE パーティションは末尾より上にしか足せない
- 所要時間の見込み: 1 日ぶんで 31 日ぶんのログ（約 1.6GB）を読む。dev は 1 日 3.5 秒だった。本番は 1 日 30〜60 秒、全体で 1〜2 時間とみている
- 途中で失敗したら、失敗した日から流し直す。同じ日は DELETE してから入れ直すので、重ねて流しても値は変わらない。ただし、失敗した日より新しい日のパーティションができていたら、その日から先を消してから流す

```sql
-- 確認（reader）。日数と、上位のプロダクトの値
SELECT COUNT(DISTINCT date), MIN(date), MAX(date), COUNT(*) FROM onboarding_report_db.custom_event_fire_by_prev_visit;
```

上位 5 プロダクト（148・173・293・97・152）の直近 30 日を、新しい表の足し上げと `custom_event_fire_by_user` の `COUNT(DISTINCT)` で比べ、発火回数・端末・ユーザー・グループが一致することを確かめる。reader で、1 本 60 秒の上限を付けて流す。

## 4. 日次ルールを切り替える

切り替える前に、リビジョン 6 で日次と同じ処理（引数なし）を手で 1 回流す。施策成果のバッチは、ある日の処理の中で 1 本でもクエリが失敗すると、その日の施策成果すべてを失敗として扱い、メタも進めない。新しいクエリが本番で通ることを、定期実行に載せる前に確かめておく。

- 3 の `run-task` から `--overrides` を外して流す。直近 8 日を作り直すだけなので、04:30 の実行と同じ結果になる
- いまの日次は 61 分かかる。新しいクエリのぶん 5〜10 分増える見込み
- ポップアップの集計（13:45）と重なっても止める必要はない。重い処理はほとんど Athena 側で動く
- `finalize done` で終わり、終了コードが 0 であることを確かめてから切り替える

```bash
docs/release/scripts/batch/rule_target.sh switch prod-report-guide-outcome-batch-daily \
  prod-report-guide-outcome-batch prod-report-guide-outcome-batch:6 --dry-run   # 差分が TaskDefinitionArn だけか見る
docs/release/scripts/batch/rule_target.sh switch prod-report-guide-outcome-batch-daily \
  prod-report-guide-outcome-batch prod-report-guide-outcome-batch:6
```

翌朝 04:30 の実行で、直近 8 日の新しい表が作り直され、`finalize done` まで通ることをログで確かめる。

## 5. API のリリース

onboarding-manage-api の release → main を merge commit でマージし、タグを打つ（feature を含むのでマイナー +1）。デプロイの CI が終わったら確かめる。

| 項目 | 確かめ方 |
|---|---|
| 391・392 のカスタムイベントレポートが 200 で返る | 画面（一般ユーザーで開けなければ管理者で） |
| 実データでサマリー・イベント別集計が返る | 画面（管理者で自社プロダクト「オンボーディング管理画面」を閲覧のみ） |
| 148 のサマリー・イベント別集計が打ち切られない | 監査ログ・Lambda の REPORT（顧客のプロダクトなので画面は開かない） |

## 戻すとき

- API: 1 つ前のタグの main へ戻す。新しい表は残っても害はない
- バッチ: 日次ルールをリビジョン 5 へ戻す。新しい表は更新が止まるだけ

## 2026-12-05 の実施記録

| 時刻 | 内容 |
|---|---|
| 22:0x | #onboarding-general に告知。本番の report_db に表を作成（`p20210101` の 1 つ） |
| 22:1x | batch #199 → main、4.21.0。手元の Docker が固まり push が止まったので、OrbStack を再起動してから `20261205.01` を push。リビジョン 6 |
| 22:2x | リビジョン 6 で `prev-visits 2026-07-28 2026-12-04` を流すと、1 日目で失敗して止まった |
| 23:0x | 修正（#200）→ main（#201）、4.21.1。`TAG=20261205.02` で push。リビジョン 7 で `prev-visits` を流し直し |
| 12/6 00:15 | 過去ぶん 130 日を作り終えた（エラー 0、1 日平均 46 秒・最大 65 秒）。上位 5 プロダクトの照合でユニーク数がすべて一致 |
| 12/6 00:24 | リビジョン 7 で引数なしの手動実行。01:32 に終了コード 1（下記） |
| 12/6 01:35 | 日次ルールをリビジョン 7 へ切り替え。API は 12/6 10:00 ごろ、04:30 の実行を確かめてから出す |

新しいクエリは本番では 1 日ぶんで 61.5 秒かかり、1.0GB を読む。dev では 3.5 秒だった。バッチは Athena の完了を既定で 60 秒しか待たないので、1 日目が失敗扱いで止まった。Athena 側のクエリは成功していた。4.21.1 で、このクエリだけ最長 900 秒待つようにした。

日次ルールを切り替える前の初回投入で見つかったので、施策成果の日次には影響していない。切り替えていたら、毎朝その日の事実の取り込み全体が失敗していた。dev のデータ量では再現しないため、手動の日次（4 の前半）を本番で流してから切り替える手順は残す。

リビジョン 6 は使わない。4 以降は、上の手順のリビジョン 6 をリビジョン 7 に読み替える。

手動実行は、新しいクエリが 8 日とも成功した。12/06（当日）だけ、既存の成果のクエリ（link_id=51）が `HIVE_CANNOT_OPEN_SPLIT` で失敗した。当日のログは 1 時間に 13 回ほど消して作り直されていて（ONBS-2411）、その最中に読んだため。古いリビジョンでも同じ確率で起きるので、切り替えた。失敗した日があったのでメタは進んでおらず、画面は前の集計のままになっている。

## 2026-12-06 の実施記録

| 時刻 | 内容 |
|---|---|
| 04:30〜05:38 | リビジョン 7 の定期実行。直近 8 日を作り直し、`finalize done`（エラーなし） |
| 16:4x | #onboarding-general に告知（ONBS-2453・ONBS-2480 とまとめて 1 本） |
| 16:4x | manage-api #961（20261206 Release）→ main、5.126.0。ONBS-2453 の #954 も一緒に出た |
| 16:52 | 本番のデプロイの CI が成功 |
| 16:5x | 391・392・自社プロダクトの画面を確認。自社の値は従来の数え方と一致。148 は API と同じ形のクエリで 0.1 秒未満 |

