# ONBS-2487 リリースと古い分の作成の手順

バッチだけを出す。API と画面は変わらない。古い分の作成は 19 時以降に流し、日次（01:35）の前に止める。

## 1. 作業用の表を作る

本番の report_db（writer）に、dev で使ったものと同じ DDL で空の表を作る。

```sql
CREATE TABLE onboarding_report_db.`event_login_visit_backfill` (
  `product_id` int(10) unsigned NOT NULL COMMENT 'プロダクトID',
  `uuid_hash` binary(16) NOT NULL COMMENT 'uuid の WEIGHT_STRING の md5(UNHEX)',
  `date` date NOT NULL COMMENT 'ログインした日(JST, yyyy-mm-dd)',
  PRIMARY KEY (`product_id`,`uuid_hash`,`date`),
  KEY `idx_event_login_visit_backfill_date` (`date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='ONBS-2487 古い分の作成（login-prev-visits-backward）用の来た日。作り終えたら消す';
```

作り終えたら `DROP TABLE onboarding_report_db.event_login_visit_backfill;` で消す（dev も同じ）。

## 2. バッチのリリース

[docs/release/batch-prod-release.md](../../release/batch-prod-release.md) の 1〜2 に沿う。

1. release → main を merge commit でマージし、`gh release create` でタグを打つ（feature を含むので 4.24.0）
2. タグから detached のワークツリーを切り、`echo y | bash scripts/push.sh prod report-event-summary` で push する
3. `docs/release/scripts/batch/register_td.sh prod-report-event-summary-batch <日付タグ>` で新しいリビジョンを作る

日次の処理は、ログの文言に表の名前が足されただけで変わらない。ルール `every_twelve_hours` は、古い分の作成を新しいリビジョンで流して終了コード 0 を確かめてから切り替える。

## 3. 古い分を作る（19:00〜01:00）

新しいリビジョンで `login-prev-visits-backward 2025-12-01 2026-08-26` を流す。ネットワーク設定はルールの prod のターゲットのものを使う（ONBS-2483 の手順書の「3. 過去ぶんを作る」と同じ）。

- 01:00 になっても終わっていなければ止める。次の夜は、ログに最後に出た `login prev visits rebuilt` の日の前日を終了日にして流し直す
- 作業用の表にある日は入れ直さないので、流し直しても最初の準備はほぼかからない
- 1 日約 2 分なら 269 日は約 9 時間かかり、1〜2 晩で終わる見込み

## 4. 照合と片付け

reader で、足した範囲にかかる期間の端末数を `COUNT(DISTINCT uuid)` と比べる（365・148・253・309 の 30 日・92 日）。一致したら作業用の表を消す。

## 実行記録

| 時刻 | 内容 |
|---|---|
| 14:25 | batch #211 → release、#216 → main、4.24.0（ONBS-2490 の #214・#215 と、タグのなかった #210 を含む）。バッチだけの修正なので Slack の告知はしない |
| 14:2x | `20261207.01` を push し、リビジョン 14 を作成。本番の report_db に作業用の表を作成 |
| 14:10〜15:56 | 13:35 の日次の最後で、朝の古い分の作成で来た日の表に残った 5/27〜8/28 を消し始めた。ふだんは 1 日分で数分だが、約 3 か月分あった。15:45 から書き込み側の CPU が 95〜98% に張り付き、管理画面の API はまだ遅くなっていなかったが、空さんの判断で 15:56 に日次のタスクを止めた。集計と作り直しは止める前に済んでいた。消し残った 7/20〜8/28 は 12/8 01:35 の日次で消える。作業用の表に直したので、次からは起きない |
| 19:00〜01:02 | リビジョン 14 で `login-prev-visits-backward 2025-12-01 2026-08-26` を流し、01:00 に止めた。準備（作業用の表へ 92 日分の来た日）に約 45 分。8/26〜2026-02-11 の 197 日分を作成し、1 日あたり約 95 秒（朝の 1 回目は 5〜16 分）。読み込みの IOPS は 60〜90、書き込み側の CPU は最大 90〜96% |
| 12/8 02:40 | 01:35 の日次（リビジョン 13）で、消し残った古い来た日（7/20〜8/29）を消し終えた（3,346 万行）。来た日の表は 8/30〜 |
| 12/8 05:45〜07:39 | 残りの 2025-12-01〜2026-02-10（72 日）を、夜間のバッチが終わってから流し、終了コード 0 で終わった。読み込み側の比較はすべて一致（テスト項目書） |
| 12/8 | `every_twelve_hours` の `prod-report-event-summary-batch` をリビジョン 14 へ切り替え（13:35 の定期実行で確かめる）。本番・dev の作業用の表を DROP（dev の DB は止まっていたので起動し、そのままにしている） |
| 12/8 14:05 | リビジョン 14 での初めての定期実行（13:35）が終了コード 0 で終わった。12/7・12/8 を作り直し、古い来た日の削除は 0 行。Jira を完了にした |
