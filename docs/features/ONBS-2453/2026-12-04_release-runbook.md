# ONBS-2453 リリース手順

概要は [2026-12-04_jira-summary.md](./2026-12-04_jira-summary.md)。

## 順番

| 順 | リポジトリ | 理由 |
|---|---|---|
| 1 | onboarding-web | 管理画面・エディタが保存する `recent_unit` / `recent_value` を読む側。先に出さないと、直近・今日で保存した条件が「すべての記録」として判定される |
| 2 | onboarding-manage-web | 1 の配信 JS が本番の S3 に上がってから出す |
| 2 | Onboarding-Editor-Extension | 同上。manage-web と順番の制約はない |

onboarding-manage-api は変更なし。

## 手順

### 1. onboarding-web

1. `feature/ONBS-2453` → `release` の PR（squash）。CodeRabbit は `@coderabbitai review` で明示的に呼ぶ
2. `release` に他者のコミットが無いかを `git log --format='%h %an %s' origin/master..origin/release` で確かめる
3. Slack #onboarding-general へ告知する（manage-web・エディタと 1 投稿にまとめる）
4. `release` → `master` の PR（マージコミット）をマージし、`gh release create {X.Y.0} --target master` でタグとリリースノートを作る（feature を含むのでマイナー +1）
5. 配信 JS を本番用にビルドし（`npx webpack --config webpack.prod.js`）、`onboarding-init.js` と `onboarding-init-next.js` の **2 ファイルとも** 本番の S3 へ上げてもらう（人の作業）
6. Cloudflare のキャッシュが残る場合は、配信エンドポイントを prefix でパージする
7. 本番の配信 JS に `onb_custom_event_occurrence_times_` の記録処理が入っていることを確かめる

### 2. onboarding-manage-web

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

- 本番の管理画面で、カスタムイベントの発生回数の条件を「直近 1 時間」で保存し、そのイベントを発生させたブラウザでポップアップが出ること
- 同じ条件を「今日」「直近 1 日」「日付」「すべての記録」に切り替えて保存できること
- エディタ拡張でも同じ条件を開き、期間のチップに保存した期間が出ること
