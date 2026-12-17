# ONBS-2536 配信を止める WAF のルールの確認項目

Cloudflare の WAF のカスタムルールで配信の入口を遮断したとき、エンドユーザーのページがどう見えるかと、
ルールを外すと元に戻ることを dev で確かめる。本番のルールは無効のまま作るだけで、本番では止めない。

- 環境: dev（検証用プロダクト 247 / 248、新旧のデモサイト）
- ルール（dev 用・確認が終わったら消す）: `【検証】配信の停止（ONBS-2536）`
  - `(http.host eq "dev-api.onboarding-app.io" and starts_with(http.request.uri.path, "/v1/onboarding-init")) or (http.host eq "dev-v2api.onboarding-app.io" and starts_with(http.request.uri.path, "/onboarding-init"))`
  - ブロック（既定の 403）・順番は最初
- スクリプト: `docs/testing/scripts/onbs-2536-delivery-block.mjs`（読み取りだけ。データは作らない）

## ルールが有効のとき（`--phase blocked`）

| # | 項目 | 結果 |
|---|---|---|
| 1 | `dev-api` の `/v1/onboarding-init` を直接呼ぶと 403 | OK（403） |
| 2 | `dev-v2api` の `/onboarding-init` を直接呼ぶと 403 | OK（403） |
| 3 | 旧デモサイト: 配信の入口が 403 で、STANDSUnit が作られず、ガイドの要素が無い | OK。ブラウザでは 403 の HTML を ORB が止める（`ERR_BLOCKED_BY_ORB`）。v2api には進まない |
| 4 | 新デモサイト: 同上 | OK（旧と同じ） |
| 5 | 新旧とも、ページの本文は表示され、ページの JS が例外で落ちていない | OK。画面はガイドが無いだけで崩れない |
| 6 | コンソールに出るエラーの内容を記録する（403 / CORS） | 配信によるエラーは出ない。出たのは、もとからある管理画面の iframe の X-Frame-Options の 1 件だけ |

## ルールを消したあと（`--phase restored`）

| # | 項目 | 結果 |
|---|---|---|
| 7 | 両方の入口が 403 でなくなる | OK（v1 200・v2api はパラメーター不足の 422） |
| 8 | 新旧のデモサイトで、配信の入口が 200/304、v2api が 200、STANDSUnit が作られる | OK |

## 確かめないこと

- 開いたままのページ（SPA）で、読み込み済みの JS がデータを取り直すときの見え方。
  コード上は `updateGuideData` が v2api の失敗を握りつぶし、表示中のものは再読み込みまで残る
- 本番での遮断（本番のルールは無効のまま作るだけ）

## 結果（2026-12-17）

- 止める前の基準: 14/14 OK（`artifacts/20261217022142_onbs-2536-restored`）
- 止めているとき: 12/16。NG の 4 件はスクリプトの判定の誤りで、ORB で止まる場合を合格にし、デモサイト自身の `.onb-link` を外して直した（`artifacts/20261217022257_onbs-2536-blocked`）
- ルールを消したあと: 14/14 OK（`artifacts/20261217022515_onbs-2536-restored`）
- 告知と終了の連絡: #onboarding-engineer（2026-12-17 11:22 のスレッド）

## 2 回目: VPN からは配信したまま止める（2026-12-17）

社内の VPN からは配信を通し、止めているあいだも中身を確かめられるようにした。

- Cloudflare の「STANDS VPN IP許可」（`ip.src eq` VPN の出口の IP、アクションはスキップ）に「残りのすべてのカスタム ルール」を足した（空さんが他のルールへの影響を確認済み）
- 遮断のルールは式を変えず、「STANDS VPN IP許可」のすぐ後ろに置いた

| # | 項目 | 結果 |
|---|---|---|
| 9 | VPN からは、ルールが有効でも配信される（新旧のデモサイト） | OK 14/14（`artifacts/20261217023513_onbs-2536-restored`） |
| 10 | VPN 以外からは止まる（入口 403・ORB・STANDSUnit なし・ページは崩れない） | OK 16/16（`artifacts/20261217023648_onbs-2536-blocked`） |
| 11 | ルールを消したあと、VPN 以外からも元どおり配信される | OK 14/14（`artifacts/20261217023912_onbs-2536-restored`） |

本番のルール「【緊急停止】エンドユーザーへの配信を止める」は、「STANDS VPN IP許可」のすぐ後ろ（2 番目）に**無効**で作った。作ったあと、本番の入口が 403 になっていない（v1 200）ことを確かめた。
