# ONBS-2509 確認項目

別のツアーで起動したポップアップを、ページ遷移（loc 指定）で復帰したときに、
遷移先のツアーの古いゴールでログ・分岐・連結を判定しないことを確かめる。

- 修正: onboarding-web `hotfixes/ONBS-2509`（新 TS 版 `onboarding-init-next.js` の `TourRestore.ts`）
- 環境: dev。検証用プロダクト 248（新 TS）。デモサイト `https://dev.onboarding.co.jp/demo/onb-web-refactor/?type=new`
- スクリプト: `docs/testing/scripts/onbs-2509/verify.mjs`

## 状況の作り方

フリーウェイと同じ「ページごとに別のツアーが配信される」状況は、248 のデータには無い（トップも sub_page も同じツアー）。
手順書の「配信JSを S3 アップロード前に確認する」にある方法で、`dev-v2api` の応答（`res_data`）を書き換えて作る。
プロダクトのデータは作らない・変えない。

| ページ | 書き換え |
|---|---|
| トップ | 既存のポップアップ「空テスト」（2243aed6…）のステップ 2 の `loc` を sub_page にする |
| sub_page | `res_data.opt.tourID` を `onbs2509-tour-b`（ツアー B 役）にする。ポップアップのステップ 2 の `loc` も同じにする |

手順:

1. sub_page で、ツアー B 役のゴール（既存の TOUR「ゴールタイトル」ff75ead2…）を `changeGoal` で起動し、閉じる
   → `onb_goal_onbs2509-tour-b` にこのゴールが残る（フリーウェイの「年末調整ツアーを使った履歴」に当たる）
2. トップで `STANDSMotion.changeGoal('2243aed6…')` でポップアップを起動する
3. ステップ 1 の「次へ」を押す → sub_page へ移り、ステップ 2 が出る
4. sub_page での log.gif（送らずに URL だけ記録）と、`STANDSUnit.opt.goal`・`onb_goal_onbs2509-tour-b` を見る

log.gif は送らない（`route.abort()`）。dev のログに確認の分を混ぜないため。

## 確認項目

| # | 項目 | 期待 | 修正前（陽性対照） | 修正後 |
|---|---|---|---|---|
| 1 | 手順 1 のあと `onb_goal_onbs2509-tour-b` | ff75ead2…（ゴールタイトル） | ff75ead2… | ff75ead2… ✅ |
| 2 | sub_page でポップアップのステップ 2 が表示される | 表示される | 表示された | 表示された ✅ |
| 3 | sub_page での表示ログの `gid` | 2243aed6…（ポップアップ）。修正前は ff75ead2… または送られない | **ff75ead2…**（不具合を再現） | 2243aed6… ✅ |
| 4 | sub_page での表示ログの `ty` | popup。修正前は step | **step**（sindex=2・total_steps=3） | popup（sindex=2・total_steps=2）✅ |
| 5 | sub_page での `STANDSUnit.opt.goal` | 2243aed6… | ff75ead2… | 2243aed6… ✅ |
| 6 | sub_page での `onb_goal_onbs2509-tour-b` | 2243aed6… | ff75ead2… | 2243aed6… ✅ |
| 7 | ポップアップを最後まで進めて閉じられる | 閉じられる | 閉じられた | 閉じられた ✅ |

修正前は、dev の S3 に上げる前のファイル（`s3dev/onboarding-init-next.js`）を `dev-api` の応答に差し込んで流す。

## 本番（リリース後の最終確認）

6.22.1 を本番の S3 へ上げ、`npm run purge_cache_prod` でキャッシュを消したあとに確かめる。
検証用プロダクト 392（新 TS）、デモサイト `?env=prod&type=new`。dev と同じく応答の書き換えだけで状況を作り、
データは作らない・変えない。log.gif は送らない。`node docs/testing/scripts/onbs-2509/verify.mjs --env=prod`

| # | 項目 | 期待 | 結果 |
|---|---|---|---|
| P1 | 392 の配信 API（`api.onboarding-app.io/v1/onboarding-init`）の応答が 6.22.1 のビルドと一致する | 一致 | 一致 ✅（391 も 6.22.1 の旧版と一致。報告元のプロダクト 41 も 6.22.1 の新版と一致） |
| P2 | 上の確認項目 1〜7 を本番の 392 で通す | dev の修正後と同じ | ⚠️ 判定できず（下記） |

P2 について: 392 には 2 ステップ以上の公開中のポップアップが無いため、TOUR のゴールを複製した確認用のポップアップを応答に差し込んで流した。
修正後はポップアップとして送られ（ty=popup）、エラーなく進んだ。ただし修正前のファイル（6.22.0）を差し込んでも同じ結果になった。
ページを移る前の時点で `onb_goal_{ツアー B 役}` がすでにポップアップを指しており、不具合の前提（別のゴールが残っている）が成り立っていなかった。
複製したポップアップは実物と振る舞いが違うためと見られる。修正の効果は dev の実物のポップアップで確かめた結果（上表）を正とし、
本番は配信されているのが dev で確かめたものと同じビルド（P1）であることで確認とした。

### 本番で確認用のポップアップを作って確かめる（P3）

空さんの依頼で、392 に実物のポップアップを作って、dev と同じ確認をする。

- 作るもの: `[自動検証] ONBS-2509_20261209_確認用ポップアップ`（2 ステップ・392 のみ）。`docs/testing/scripts/onbs-2509/popup.mjs` で作成・公開・削除
- 管理画面のログインは人が chrome-agent で行う
- ツアー B 役（sub_page の tourID）と、ポップアップのステップ 2 の loc は、dev と同じく応答の書き換えで作る
- 修正前（6.22.0 の `onboarding-init-next.js` を差し込み）と修正後（本番の配信）の両方を流す
- 確認が終わったら削除する

| # | 項目 | 期待 | 修正前（陽性対照） | 修正後 |
|---|---|---|---|---|
| P3-1 | 作ったポップアップがトップと sub_page の両方に配信される | 配信される | 配信された | 配信された ✅ |
| P3-2 | sub_page での表示ログ | ty=popup・gid=ポップアップ | **ty=step・gid=74460da1…（ツアー B 役のゴール）**（不具合を再現） | ty=popup・gid=7401069893…（sindex=2・total_steps=2）✅ |
| P3-2 | sub_page での `STANDSUnit.opt.goal`・`onb_goal_{ツアー B 役}` | ポップアップ | 74460da1… | 7401069893… ✅ |
| P3-2 | 最後まで進めて閉じられる | 閉じられる | 閉じられた | 閉じられた ✅ |
| P3-3 | 確認後にポップアップを削除した | 削除した | — | 9590 をアーカイブして削除。取得すると 404 ✅ |

- 作ったもの: ポップアップ 9590（ゴール 7401069893236e5fffe38cf901ff2891）。2026-12-09 に作成・公開し、確認後に削除した
- 公開は空さんが chrome-agent の画面で行った。自動表示条件が無いポップアップは、公開設定の「公開する」のあとに
  「自動表示条件が設定されていません」の確認が出て、スクリプトからは OK を押して進められなかった
- 成果物: `docs/testing/artifacts/20261209081928_onbs-2509-verify-prod-engine-override/`（修正前）、`docs/testing/artifacts/20261209081955_onbs-2509-verify-prod-deployed/`（修正後）

**本番でも、実物のポップアップで修正前は不具合が出て、修正後は直っていることを確かめた。** 上の P2（複製のポップアップ）が判定できなかったのは、複製では前提が作れなかったためで、実物では前提どおりになった。

## 旧版（247・`onboarding-init.js`）でも起きるか（空さんの依頼で追加）

旧版は今回直していない。コードは新版と同じ作りで、書く側（`src/js/stands.onbd_base.js` の `onb_goal_` + `$.iGuider.opt.tourID`）と
読む側（`src/js/stands.onbd.js` の `getGoalData()` の `onb_goal_` + `STANDSUnit.opt['tourID']`）でツアーが違い、
loc 遷移の復帰（`stands.onbd_base.js` の `iGuider_go` の分岐）はページのツアーの値を合わせていない。

247 に公開中のポップアップが無いため、確認用ポップアップ（1512・ゴール 1ea2bbb1ac25ef998585c9b3d0ccb695・2 ステップ）を作って公開し（公開は空さんが chrome-agent の画面で実施）、
dev と同じシナリオを旧版の配信（dev の S3 の `onboarding-init.js`）で流した。`node docs/testing/scripts/onbs-2509/verify.mjs --product=legacy --popup=<ゴールID>`

| 項目 | 結果 |
|---|---|
| ポップアップがトップと sub_page の両方に配信される | 配信された |
| sub_page での表示ログ | **ty=step・gid=3ad10d84…（ツアー B 役のゴール）・total_steps=3**。新版の修正前と同じ不具合が起きる |
| sub_page での `STANDSUnit.opt.goal`・`onb_goal_{ツアー B 役}` | 3ad10d84…（B のゴールのまま） |
| 確認後の削除 | 1512 をアーカイブして削除した |

成果物: `docs/testing/artifacts/20261209090510_onbs-2509-verify-dev-legacy-deployed/`

**旧版にも同じ不具合がある。** 旧版を使うプロダクトで同じ作り（別のツアーのページへ loc で移るポップアップ）をしていると起きる。

## 対象外

- 旧版（247・`onboarding-init.js`）は今回直していない。同じ不具合が残っている見込み（コードレビュー AR-S005）
- 実データでのツアーの作成（管理画面へのログインが要るため）。本番リリース後に、フリーウェイの状況（ツアー 23 → 年度選択ページ）での再発がないかを先方に確かめてもらう

## 結果

2026-12-09 実施。全項目を満たした。

- 修正前（dev の S3 に上げる前の `onboarding-init-next.js` を差し込み）: sub_page での表示ログが、ツアー B 役のゴール（ff75ead2…・ty=step・total_steps=3）として送られた。
  フリーウェイの報告（年末調整ツアーのゴールとして送られる）と同じ現象を再現した
- 修正後（dev の S3 の `onboarding-init-next.js`。develop `dbe337ac` のビルド）: ポップアップ（2243aed6…・ty=popup・total_steps=2）として送られ、
  `STANDSUnit.opt.goal` と `onb_goal_{ページのツアー}` もポップアップに合った
- 成果物: `docs/testing/artifacts/20261209071251_onbs-2509-verify-engine-override/`（修正前）、`docs/testing/artifacts/20261209071323_onbs-2509-verify-dev-s3/`（修正後）
- 作成・変更したデータは無い（応答の書き換えだけ）ので、後始末は不要
