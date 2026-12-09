# ONBS-2510 確認項目

旧版の配信 JS（`onboarding-init.js`）で、別のツアーで起動したポップアップをページ遷移（loc 指定）で復帰したときに、
遷移先のツアーの古いゴールでログ・分岐・連結を判定しないことを確かめる。新 TS 版は ONBS-2509 で直し済み。

- 修正: onboarding-web `hotfixes/ONBS-2510`（`src/js/utils/restore.js`・`src/js/stands.onbd_base.js`）
- 環境: dev。検証用プロダクト 247（旧版）。デモサイト `https://dev.onboarding.co.jp/demo/onb-web-refactor/`
- スクリプト: `docs/testing/scripts/onbs-2509/verify.mjs --product=legacy`、確認用ポップアップは `docs/testing/scripts/onbs-2509/popup.mjs --product=legacy`
- 状況の作り方は ONBS-2509 と同じ（`docs/features/ONBS-2509/2026-12-09_test-checklist.md`）。sub_page の tourID とポップアップのステップ 2 の loc は応答の書き換えで作る

## 手順

1. 247 に確認用ポップアップ（`[自動検証] ONBS-2509_20261209_確認用ポップアップ`・2 ステップ）を作って公開する
2. 修正前（dev の S3 の `onboarding-init.js`）と修正版（ワークツリーで `webpack.dev.js` でビルドした `onboarding-init.js` を dev-api の応答に差し込み）で流す
3. 確認後にポップアップを削除する

## 確認項目

| # | 項目 | 期待 | 修正前 | 修正版 |
|---|---|---|---|---|
| 1 | ポップアップがトップと sub_page の両方に配信される | 配信される | 配信された | 配信された ✅ |
| 2 | 手順の前に `onb_goal_{ツアー B 役}` に B のゴールが残っている | 3ad10d84… | 3ad10d84… | 3ad10d84… ✅ |
| 3 | sub_page での表示ログ | ty=popup・gid=ポップアップ | **ty=step・gid=3ad10d84…・total_steps=3**（不具合を再現） | ty=popup・gid=5baa57f0…・total_steps=2 ✅ |
| 4 | sub_page での `STANDSUnit.opt.goal`・`onb_goal_{ツアー B 役}` | ポップアップ | 3ad10d84… | 5baa57f0… ✅ |
| 5 | ポップアップを最後まで進めて閉じられる | 閉じられる | 閉じられた | 閉じられた ✅ |
| 6 | 確認後にポップアップを削除した | 削除した | — | 1513 をアーカイブして削除 ✅ |

## 結果

2026-12-09 実施。全項目を満たした。

- 作ったもの: ポップアップ 1513（ゴール 5baa57f071b54a0660b7cd895f3acac4）。作成・公開・削除ともスクリプトで行った
- 成果物: `docs/testing/artifacts/20261209091443_onbs-2509-verify-dev-legacy-deployed/`（修正前）、`docs/testing/artifacts/20261209091510_onbs-2509-verify-dev-legacy-engine-override/`（修正版）
- 復帰をやめる 3 経路（リダイレクトが要る・`canRestore` が false）で元に戻ることは、単体テスト（`tests/unit/js/utils/restore-align.test.ts`）で関数の振る舞いを確かめた。呼び出し側の 3 経路は実機では通していない

## 本番（リリース後）

6.22.2 を本番の S3 へ上げ、`npm run purge_cache_prod` でキャッシュを消したあとに確かめた（2026-12-09）。

| # | 項目 | 期待 | 6.22.1（修正前を差し込み） | 6.22.2（本番の配信） |
|---|---|---|---|---|
| P1 | 配信 API の応答が 6.22.2 のビルドと一致する | 一致 | — | 391（旧版）・392（新版）・41（フリーウェイ・新版）とも一致 ✅ |
| P2 | sub_page での表示ログ | ty=popup・gid=ポップアップ | **ty=step・gid=81c345b5…（ツアー B 役のゴール）**（不具合を再現） | ty=popup・gid=d92f43eb…・total_steps=2 ✅ |
| P3 | sub_page での `STANDSUnit.opt.goal`・`onb_goal_{ツアー B 役}` | ポップアップ | 81c345b5… | d92f43eb… ✅ |
| P4 | 最後まで進めて閉じられる | 閉じられる | 閉じられた | 閉じられた ✅ |
| P5 | 確認後に作ったものを削除した | 削除した | — | ポップアップ 9593・ツアー 9594 をアーカイブして削除 ✅ |

- 391 にはツアー B 役に使える TOUR のゴールも配信されていなかったため、確認用ツアー（9594・`[自動検証] ONBS-2509_20261209_確認用ツアー`）も作った（`popup.mjs --type=TOUR`）
- 成果物: `docs/testing/artifacts/20261209093337_onbs-2509-verify-prod-legacy-engine-override/`（修正前）、`docs/testing/artifacts/20261209093401_onbs-2509-verify-prod-legacy-deployed/`（修正後）
