# ONBS-2432 リリース手順

概要は [2026-12-03_jira-summary.md](./2026-12-03_jira-summary.md)。

## リリースするもの

| 順 | リポジトリ | release に入っているもの | PR タイトル | タグ |
|---|---|---|---|---|
| 1 | onboarding-manage-api | #950 | `20261203 Release` | 5.122.0 → 5.123.0 |
| 2 | onboarding-manage-web | #1281 | `20261203 Release` | 7.123.0 → 7.124.0 |

- どちらの `release` にも、ほかの人のコミットは入っていない（2026-12-03 に `origin/main..origin/release` と `origin/master..origin/release` で確認）
- API を先に出す。新しい画面は `part` を付けて呼ぶので、古い API だと両方の呼び出しで全部の集計が走る。逆に古い画面は `part` を付けないので、新しい API でも従来どおり動く

## 手順

1. Slack #onboarding-general へリリースを告知する
2. manage-api: `release` → `main` の PR を作り、マージコミットでマージする
3. `gh release create 5.123.0 --target main` でタグとリリースノートを作る
4. 本番の反映を確かめる（`production.yml` の成功と、`mngV1SiteAccessReport-prod` の更新日時）
5. manage-web: `release` → `master` の PR を作り、CodeRabbit 以外のチェック（chromatic・typecheck・format）が通ってからマージコミットでマージする
6. `gh release create 7.124.0 --target master` でタグとリリースノートを作る
7. 本番の反映を確かめ、告知のスレッドに「リリース完了です」と返信する

## リリース後の確認

- データ量の多いプロダクト（365・148）でサイトアクセス画面を開き、推移グラフが表示されること
- サマリーが 25 秒で打ち切られた場合に、カードが「取得できませんでした」になり、サマリーの呼び出しが 1 回であること
- 推移の応答時間、打ち切り後の reader の CPU
