# ONBS-2495 リリース手順

概要は [2026-12-08_jira-summary.md](2026-12-08_jira-summary.md) にある。

## 順番

| 順 | 対象 | 理由 |
|---|---|---|
| 1 | DB マイグレーション（report_db） | まとめた表を空にして開始日を足す。旧バッチの行は開始日が既定値（1000-01-01）になり、旧 API は終了日だけで引くのでそのまま動く |
| 2 | onboarding-manage-api | 開始日と終了日の組で引く。旧バッチの行には当たらないので、3 が済むまでは前に来た日の表からまとめる（遅いが値は正しい） |
| 3 | onboarding-batch（イメージ・タスク定義・ルールの切り替え）と、まとめ直し | 以後の夜間バッチが今週・先週もまとめる |

**新バッチを旧 API より先に出さない。** 旧 API は終了日だけで引くため、同じ終了日の直近 7 日間と今週が混ざって返る。

1〜3 は 19 時以降にまとめて行う。3 のまとめ直しは書き込み側に 10 分前後の負荷をかける。

## 1. DB マイグレーション

エージェントは DB のパスワードを扱わない。ECS のタスクから流す（ONBS-2474 と同じ）。

```
onboarding-manage-api/mysql/migrations/20261208_add_start_date_to_event_page_view_recent_pages.sql
```

- `SHOW CREATE TABLE event_page_view_recent_pages` で、主キーと 4 つの索引に `start_date` が入り、`built_through` の列があることを確かめる

## 2. onboarding-manage-api

release から main へマージし、タグを作る。管理画面の API なので Slack #onboarding-general で告知する。

## 3. onboarding-batch

`release` → `main` をマージし、タグを作る。[docs/release/batch-prod-release.md](../../release/batch-prod-release.md) の手順で `report-site-access` のイメージを push し、タスク定義の新しいリビジョンを作り、ルールの参照先を切り替える。

続けて、新しいリビジョンで `page-visits <当日> <当日>` を 1 回流し、まとめた表を作る。ログに `recent pages built. start_date=… end_date=…` が期間の数だけ出ることを確かめる。

## 実行記録

| 時刻 | 内容 |
|---|---|
| 18:59 | manage-api #974・batch #218 を release へ squash マージ（再レビューの指摘 0 件） |
| 19:01 | 本番 report_db にマイグレーションを適用（`prod_launch.py`）。表を空にする前は 7,895,534 行。主キーと 4 つの索引に `start_date`、`built_through` 列ができたことを確かめた |
| 19:02 | #onboarding-general に告知。manage-api を main へマージ（#979）、5.132.0 |
| 19:05 | batch を main へマージ（#219）、4.25.0。`report-site-access` のイメージ 20261208.01 を push、タスク定義 rev 5 |
| 19:09 | manage-api の本番デプロイ成功（`mngV1SiteAccessReportPages-prod` 19:07 更新） |
| 19:10〜19:42 | rev 5 で `page-visits 2026-12-08 2026-12-08` を手動実行。終了コード 0、`recent pages built` が 5 期間分出た。32 分かかった（見込みは 10 分前後） |
| 19:44 | `prod-report-site-access-batch` ルールを rev 5 へ切り替え |
| 19:45〜19:51 | 本番の確認（確認項目書の本番の節）。「リリース完了です」を返信 |
