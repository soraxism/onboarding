# ONBS-2453 リリース手順

概要は [2026-12-04_jira-summary.md](./2026-12-04_jira-summary.md)。

## 順番

| 順 | リポジトリ | 理由 |
|---|---|---|
| 1 | DB マイグレーション（onboarding_db） | `custom_events.url` を 500 文字に広げる。画面と API より先に要る |
| 1 | onboarding-web | 管理画面・エディタが保存する `recent_unit` / `recent_value` を読む側。先に出さないと、直近・今日で保存した条件が「すべての記録」として判定される |
| 2 | onboarding-manage-api | 1 のマイグレーションのあと。URL の検証を 500 文字にする |
| 2 | Onboarding-API-Next | 1 のマイグレーションのあと。ORM の定義をそろえるだけで、順番の制約はほかに無い |
| 3 | onboarding-manage-web | 1 の配信 JS が本番の S3 に上がり、1 のマイグレーションが済んでから出す |
| 3 | Onboarding-Editor-Extension | 1 の配信 JS が本番の S3 に上がってから出す。manage-web と順番の制約はない |

DB マイグレーションと onboarding-web は互いに順番の制約がない。

## 2026-12-05 の状況（12/6 朝にリリース）

- 5 リポジトリの `feature/ONBS-2453` を各 `release` へ squash マージ済み（main / master へは未リリース）
- onboarding-manage-api の `release` には ONBS-2434（#960）も入っている。ONBS-2434 は過去ぶんのデータ作成と 12/6 04:30 の日次バッチの確認が済むまで main に出せないため、ONBS-2453 も 12/6 朝にまとめて出す（空さんの判断）
- manage-api の release → main は、アナリティクス対応のセッション（ONBS-2434）から準備完了の連絡を受けてから。タグは 5.126.0 で 1 つにまとめ、ノートに ONBS-2434 と ONBS-2453 の 2 行を書く
- ONBS-2434 の告知は #onboarding-general に出してある。ONBS-2453 の告知を別にするかまとめるかは 12/6 に決める

## 手順

### 1. DB マイグレーション

人が流す。エージェントは DB のパスワードを扱わない。

```bash
mysql ... < onboarding-manage-api/mysql/migrations/20261204_widen_custom_events_url.sql
```

- `SHOW CREATE TABLE onboarding_db.custom_events` で、`url` が `varchar(500)` になったことを確かめる
- 列を広げるだけなので、旧 API・旧画面には影響しない
- **済み（2026-12-06 0:10 ごろ、空さん）。** 本番の列は `COLLATE utf8mb4_general_ci` と明示されていたため、ファイルの SQL に `COLLATE` を足して流した（`MODIFY` は定義を置き換えるので、無いとテーブルの既定の照合順序に戻るおそれがある）。流した SQL:
  ```sql
  ALTER TABLE `onboarding_db`.`custom_events`
  MODIFY COLUMN `url` varchar(500) COLLATE utf8mb4_general_ci DEFAULT NULL COMMENT 'ページURL';
  ```
  流した後、`url` が `varchar(500)`・`utf8mb4_general_ci` であることを確認。アナリティクス対応セッションへ連絡済み
- dev の `url` の照合順序は `utf8mb4_general_ci` のまま（2026-12-06、読み取り専用ユーザーで確認）。テーブルの既定も `utf8mb4_general_ci` なので、`COLLATE` の無いファイルの SQL でも照合順序は変わらない。ファイルは流し終えた記録として、直さずに残す

### 1. onboarding-web

1. `feature/ONBS-2453` → `release` の PR（squash）。CodeRabbit は `@coderabbitai review` で明示的に呼ぶ
2. `release` に他者のコミットが無いかを `git log --format='%h %an %s' origin/master..origin/release` で確かめる
3. Slack #onboarding-general へ告知する（manage-web・エディタと 1 投稿にまとめる）
4. `release` → `master` の PR（マージコミット）をマージし、`gh release create {X.Y.0} --target master` でタグとリリースノートを作る（feature を含むのでマイナー +1）
5. 配信 JS を本番用にビルドし（`npx webpack --config webpack.prod.js`）、`onboarding-init.js` と `onboarding-init-next.js` の **2 ファイルとも** 本番の S3 へ上げてもらう（人の作業）
6. Cloudflare のキャッシュが残る場合は、配信エンドポイントを prefix でパージする
7. 本番の配信 JS に `onb_custom_event_occurrence_times_` の記録処理が入っていることを確かめる

### 2. onboarding-manage-api・Onboarding-API-Next

1. それぞれ `feature/ONBS-2453` → `release` の PR（squash）。CodeRabbit は `@coderabbitai review` で明示的に呼ぶ
2. `release` → `main` の PR（マージコミット）、`gh release create {X.Y.0} --target main`

### 3. onboarding-manage-web

1. `feature/ONBS-2453` → `release` の PR（squash）。PR の前に `/harness-branch` と `/migrate-audit` を通す
2. `release` → `master` の PR（マージコミット）。Chromatic・typecheck のチェックが通ってからマージする
3. `gh release create {X.Y.0} --target master`

### 3. Onboarding-Editor-Extension

1. `feature/ONBS-2453` → `release` の PR（squash）
2. `release` → `main` の PR（マージコミット）、`gh release create {X.Y.0} --target main`
3. 本番の拡張機能のストア申請（manifest のバージョンは `ext-version-bump` で採番）

### 4. 完了

- #onboarding-general の告知のスレッドに「リリース完了です」と返信する
- Jira ONBS-2453 に結果を残して完了にする

## リリース後の確認

[docs/testing](../../testing/README.md) の方針に従い、検証用プロダクト 391（旧 JS）/ 392（新 TS）だけで行う。作るものは `[自動検証] ONBS-2453_{YYYYMMDD}_{用途}` の名前にし、終わったら消す。

- 391・392 の両方で、カスタムイベントの発生回数の条件を「直近 1 時間」で保存したポップアップを作り、デモサイト（`?env=prod` と `?env=prod&type=new`）でそのイベントを起こすとポップアップが出ること
- 同じ条件を「今日」「直近 1 日」「日付」「すべての記録」に切り替えて保存できること
- エディタ拡張でも同じ条件を開き、期間のチップに保存した期間が出ること
- カスタムイベントのページ URL に 100 文字を超える URL を入れて保存し、開き直すと切られずに出ること
