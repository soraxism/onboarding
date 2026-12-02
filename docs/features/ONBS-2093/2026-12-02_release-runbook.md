# ONBS-2093 リリース手順

概要は [2026-12-02_jira-summary.md](./2026-12-02_jira-summary.md)。

## リリースするもの

| 順 | リポジトリ | release に入っているもの | PR タイトル | タグ |
|---|---|---|---|---|
| 1 | onboarding-manage-api | #948（集計クエリ・CSV の置き場所） | `20261202 Release` | 5.121.0 → 5.122.0 |
| 2 | onboarding-manage-web | #1279（コメントのみ） | `20261202 Release_02` | 7.122.1 → 7.123.0 |

- どちらの `release` にも、ほかの人のコミットは入っていない（2026-12-02 に `origin/main..origin/release` と `origin/master..origin/release` で確認）
- 順番の制約はない。画面は `{ type: '', event: 'page_view', pivot: 'user' }` を送るだけで、行の単位を持っていない。API を先に出すのは、動作が変わる側を先に確かめるため

## 手順

1. Slack #onboarding-general へリリースを告知する
2. manage-api: `release` → `main` の PR を作り、マージコミットでマージする
3. `gh release create 5.122.0 --target main` でタグとリリースノートを作る
4. 本番の反映を確かめる（`production.yml` の成功と、`mngV1Report-prod` の更新日時）
5. manage-web: `release` → `master` の PR を作り、CodeRabbit 以外のチェック（chromatic・typecheck・format）が通ってからマージコミットでマージする
6. `gh release create 7.123.0 --target master` でタグとリリースノートを作る
7. 本番の反映を確かめ、告知のスレッドに「リリース完了です」と返信する
8. Jira ONBS-2093 に結果を残して完了にする

## リリース後の確認

- 本番の管理画面の CSV 出力で「ユーザーPV数」を出し、1行＝1 uuid になっていること
- 置き場所は `aggregated-download-src/{aid}/{pid}/page_view_user/csv-sanitized-v1/period-total-v1/`
