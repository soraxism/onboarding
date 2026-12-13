# onboarding プロジェクト共通ルール

このファイルは `/Users/soraxism/Dev/stands/onboarding` 配下のすべてのリポジトリに適用される。

## リポジトリの構成

`onboarding/` は2階層になっている。**どちらで作業しているかでルールが変わる**。

| 階層 | 内容 | 適用ルール |
| --- | --- | --- |
| `onboarding/` 直下 | `docs/` と `CLAUDE.md` のみを管理するドキュメントリポジトリ | 下記「ドキュメントリポジトリの運用」 |
| `onboarding/{プロダクト}/` | `onboarding-web` 等の各プロダクト（個別のgitリポジトリ） | 下記「ブランチ運用」 |

## ドキュメントリポジトリの運用（`onboarding/` 直下）

ドキュメントのみでコードを含まないため、通常のブランチ運用は適用しない。

- **`main` ブランチでの直接作業・コミット・pushを許可する**（グローバル設定の「mainへの直接コミット禁止」「push前に確認」の例外）
- feature / hotfixes ブランチやPRは不要
- 配下のプロダクトリポジトリはこの例外の対象外。必ず「ブランチ運用」に従うこと

## 実装に入る前の確認（要件を満たす最小の手段か）

**実装・提案の前に、「その手段は要件を満たす最小のものか」を必ず確認する。**
要件を満たす手段が1つあるのに、多層防御や念のための対策として別の手段を重ねない。

### 確認すること

| 問い | 落とし穴 |
| --- | --- |
| 解決すべき要件は何か。1文で言えるか | 言えないなら要件が複数混ざっている。分けてから考える |
| その要件を満たす手段は何か。**最小で足りるのはどれか** | 「あると良さそう」で足した手段は、要件に対して効いていないことが多い |
| 足した手段は、要件のどの部分を担うのか | 答えられないなら不要 |
| その手段の副作用を確認したか | **同じリソースを共有する別の経路を壊していないか** |

### なぜこれを置くか

2026-10-22、ONBS-2100 で**本番のAIヒント応答が配信できなくなった**。

- 要件は「Lambda の同時実行枠を食い潰して他システムへ波及させない」こと
- これを満たす手段は `reservedConcurrency` のみで足りた（同時実行の問題であって流量の問題ではない）
- そこへ「多層防御」としてステージのスロットリングを重ねた
- その副作用（応答配信に使う `@connections` が同じステージ設定を共有する）を確認しないままリリースした

**余計な手段を足したことが根本原因で、副作用の見落としも検証漏れもその帰結だった。**
手段を絞っていれば、後続の2つの失敗は起きていない。

### 検証について

**「設定が入ったこと」の確認は動作確認ではない。**
上記では dev で接続と異常系だけを確認し、**正規の応答を1件も通さないままリリースした**。

- 利用者が実際に通る経路を、最低1件は通して確認する
- テスト項目書に書いた項目を未実施のままリリースしない
- 環境の都合（DBの停止など）で確認できない項目があるなら、**それが済むまでリリースしない**

## ブランチ運用（各プロダクトリポジトリ）

作業を開始する前に、必ず以下の手順を踏むこと。

### 1. ブランチ名の規約

| 作業種別 | ブランチ名 |
| --- | --- |
| 機能実装 | `feature/{Jiraチケット番号}` |
| バグ修正 | `hotfixes/{Jiraチケット番号}` |

例: `feature/ABC-123`、`hotfixes/ABC-456`

既存リポジトリには `hotfix/` `fix/` といった表記揺れが存在するが、**新規作成時は必ず `hotfixes/` を使う**。
既存ブランチの表記揺れはそのまま許容し、いずれもバグ修正系として扱う（バージョンの上げ方は「PR・リリース運用」を参照）。

### 2. Jiraチケット番号が不明な場合

- **推測してブランチを作成してはならない**
- ユーザーにJiraチケット番号を質問し、回答を得てから作業を開始する

### 3. ブランチの作成元

- 必ず `main` または `master` ブランチから作成する（リポジトリに存在する側を使う）
- 他のfeature/hotfixesブランチから派生させない

### 4. 作成前に最新化する

`main` / `master` がリモートより古い場合は、最新化してからブランチを作成する。

```bash
# デフォルトブランチ名を確認
git symbolic-ref refs/remotes/origin/HEAD | sed 's@^refs/remotes/origin/@@'

# リモートを最新化（本体のブランチは切り替えない）
git -C {リポジトリ} fetch origin main   # または master

# 最新の main からワークツリーごとブランチを作る（「5. ワークツリーで作業する」を参照）
git -C {リポジトリ} worktree add -b feature/ABC-123 $WT origin/main
```

`git checkout -b` で本体のブランチを切り替える方法は、**本体で他の案件が動いていないと
分かっている場合のみ**にする。

### 5. ワークツリーで作業する（既定）

**同じリポジトリで複数の案件が並行することが増えたため、実装は git worktree で行う。**
本体のチェックアウトは触らない。

本体で `git switch` すると、別案件を進めている作業を巻き込む。ブランチが変わったことに
気づかないままビルド・テストすると、**別ブランチのコードを対象に確認して誤った結論を出す**。

```bash
# scratchpad など、リポジトリの外に作る（リポジトリ内に作ると管理対象が汚れる）
WT=<作業用ディレクトリ>/{リポジトリ名}-{チケット番号}

git -C {リポジトリ} worktree add $WT feature/ABC-123          # 既存ブランチで作業する
git -C {リポジトリ} worktree add -b feature/ABC-123 $WT main  # 新規ブランチを切る
git -C {リポジトリ} worktree add --detach $WT origin/develop  # 読み取り・ビルドだけなら detached

ln -s {リポジトリ}/node_modules $WT/node_modules              # 依存は本体を借りる
```

- **ブランチで作業するなら `--detach` を付けない。** detached だとコミットしてもブランチが進まない
- **読むだけ・ビルドするだけなら `--detach`。** ブランチを占有しない
- `node_modules` は symlink で足りる。`npm ci` をやり直す必要はない

#### 終わったら必ず片付ける

```bash
rm -f $WT/node_modules $WT/.env*        # symlink を先に外す
git -C {リポジトリ} worktree remove --force $WT
git -C {リポジトリ} worktree prune
```

**ブランチをチェックアウトしたワークツリーを残すと、本体で同じブランチに切り替えられなくなる。**
残骸がないかは `git worktree list` で確認する。

#### リポジトリごとの注意

| リポジトリ | ワークツリーで追加に必要なもの |
|---|---|
| `onboarding-manage-web` | テスト前に `npx nuxi prepare`。`.nuxt/tsconfig.json` が無いと vitest が起動しない。Node は `.node-version`（24.22.1）。本体の `node_modules` が古い Node・古い lock で入っているときは、symlink せずワークツリーで `npm ci` する。build・E2E には `app/config/.env.local` の symlink が要る |
| `onboarding-web` | `ext-version-bump` を使うなら `.env.webstore` の symlink（git 管理外で本体にしかない） |

`docs/testing/credentials.local.md` のように **git 管理外で本体にしか無いファイル**は
ワークツリーへ来ない。必要なものは symlink するか、本体のパスを直接指す。

## Jira の運用

Atlassian の MCP コネクタ（`claude.ai Atlassian`）経由で起票・更新する。
未接続なら `/mcp` から `claude.ai Atlassian` を選んで認可する（認可はユーザー操作が必要）。

| 項目 | 値 |
| --- | --- |
| サイト | `https://onboarding-app.atlassian.net` |
| cloudId | `0674bc27-e326-4507-b634-97e31886259e` |
| プロジェクトキー | `ONBS` |

### 起票時の既定値

| 項目 | 設定 |
| --- | --- |
| 課題タイプ | **機能実装（`feature/`）は「タスク」、バグ修正（`hotfixes/`）は「バグ」** |
| スプリント | **すぐ対応するものは今スプリント、残課題はバックログ** |
| 担当者 | **Takehiko Sora**（`6225507a9c3cce00694d5727`） |
| 親 | **エピック「空タスク」（`ONBS-2099`）**。アナリティクス関連は **`ONBS-1765`** |

- **親には必ず「空タスク」エピックを設定する。** 空欄にしない。
  このエピックは、特定の大きな施策に属さないチケットの置き場として使われている
- **アナリティクス関連（施策成果・ガイドレポート・カスタムイベントレポート・サイトアクセス・AI利用レポート・CSV出力と、その集計バッチ）は、エピック `ONBS-1765`「Onboardingの有用性を示すデータを管理画面に追加する」を親にする**（2026-12-05 空さんの指示）。
  セキュリティ全般（`ONBS-2088`）・不正アクセス（`ONBS-2109`）の配下にするものは、そちらを優先する
- **既存チケットのサブタスクにはせず、新規チケットとして作成する**
- 採番は Jira 側で自動。発行された `ONBS-nnnn` をそのままブランチ名・コミット・ドキュメントの
  ディレクトリ名に使う（「ブランチ運用」「ドキュメントの残し方」を参照）

### 起票の内容

`docs/features/{チケット番号}/{YYYY-MM-DD}_jira-summary.md` と同じ粒度で書く。
問題点 / 対応方針 / 影響範囲（対象リポジトリ一覧）を含める。
詳細ドキュメントがある場合は、そのパスを本文から参照する。

### ステータスの更新

**依頼されたチケットのステータスは、作業に合わせて必ず動かす。** コメントを残すだけで済ませない。

| タイミング | ステータス | 補足 |
| --- | --- | --- |
| 着手したとき | **進行中** | 調査だけのチケットも、手を付けた時点で動かす |
| 実装を main / master へ出す前で、リリースを待つとき | リリース待ち | PR がマージ待ち・release で止まっているもの |
| 完了条件を満たしたとき | **完了** | 結果と根拠をコメントに残してから動かす |

- **着手したチケットがバックログにあれば、今スプリントへ移す。** ステータスを進行中にするのと同時に行う
  - スプリントの欄は `customfield_10020`。`editJiraIssue` で `{"customfield_10020": <スプリントID>}` を渡す
  - スプリントID は毎回変わるので固定で書かない。`project = ONBS AND sprint in openSprints()` で検索し、結果の `customfield_10020` から `state` が `active` のものの `id` を使う
- 親子のあるチケットは、子（サブタスク）も同じように動かす。親だけ・子だけを動かして放置しない
- **完了にする前に、完了条件を実体で確かめる。** 実装なら本番へ反映されたこと（main / master のマージと本番の配備）、調査なら結論と根拠がコメントにあること。develop・dev 止まりは完了ではない
- 「完了」から戻すときは、ステータスを進行中にしたうえで解決状況（`resolution`）も空に戻す

**なぜこれを置くか**: 2026-10-27、不正アクセス対応の残課題リスト ONBS-2147 で「対応済み」とされていた行の多くが、確かめると未対応・本番未反映だった。個々のチケットのステータスも実態と合っておらず、証拠の保全（ONBS-2178・2179）は期限が過ぎるまで誰も気づかなかった。

### 不正アクセスインシデント関連の調査

不正アクセス（セキュリティインシデント）関連の調査・対応では、**情報が不足していると感じたら、結論を出す前に必ず次の2箇所を確認する**。断片的な記憶や単一チケットだけで判断しない。

| 情報源 | 場所 |
| --- | --- |
| Slack チャンネル | **#不正アクセス関連**（`C0C9VM48MQ8`）— 対応の本体。顧客通知・個人情報保護委員会への報告・意思決定の経緯が集約されている |
| Jira エピック | **ONBS-2109「不正アクセス関連の対応」配下の子チケット一式** — 調査・是正の記録。インシデント関連の新規調査チケットもこのエピック配下に作る（既定の「空タスク」ではない） |

- 各調査チケットのコメントに実施状況・確定値・証跡が時系列で残っている。結論を出す前に関連チケットのコメントまで読む。
- Slack は意思決定・対外対応の一次情報。Jira に無い確定事項が Slack 側にあること（その逆も）があるため、両方を突き合わせる。
- 横断的な調査サマリ（影響まとめ等）が存在する場合はそれを正本として優先し、各チケットはその裏付け・差分として扱う。

## Slack のエラー・アラート通知の確認（共通）

CloudWatch Alarm（Amazon Q bot）などが Slack のチャンネルへ投稿するエラー・アラート通知を確認するときは、**チャンネルを問わず**次のスタンプの運用に従う。
通知の種類ごとの調べ方と判断は、各チャンネルの canvas が正本。**canvas を読んでから調べる。** canvas が見当たらなければ、チャンネルの説明・ピン留め・ファイル検索で探し、無ければそう伝えてから進める。

| スタンプ | 付けるとき |
| --- | --- |
| 👀（`eyes`） | **調べ始める前**に付ける。他のエンジニアとの重複を防ぐため |
| ✅（`white_check_mark`） | 問題なしと判断したとき。👀 は外さずに足す |
| ⚠️（`warning`） | 要確認と判断したとき。✅ は付けない（人が判断を終えてから付ける） |

- **他の人の 👀 や ✅ が付いている通知には手を付けない。** その人が確認中／確認済み
- **検証・テストで発火したと分かる通知にも手を付けない**（スタンプ・投稿とも不要）。「テスト」のスタンプが付いているもの、通知の本文やスレッドに「テスト」「検証です」などとあるもの
- スタンプを付けられないときは、スレッドに「確認中」と投稿して代える
- **問題なしのとき**: 結論と根拠をスレッドに投稿する（チャンネルのメインには流さない）。根拠は、原因のログの文言・件数・成否・その後に直っているか など
- **要確認のとき**: スレッドに「要確認」と、気になる点・根拠を投稿し、**「以下にも投稿する」を有効にしてメインにも流す**（API では `reply_broadcast=true`）。そのうえで空さんへ上げる
- **調査は読み取りだけで行う。** 再実行・手での実行・権限や設定の変更・遮断などは、canvas に手順があっても独断で行わない
- 古い通知をまとめて確認したときも、1 件ずつ同じように付ける
- **同じアラームの 2 回目以降は、前の通知のスレッドに返信として届くことがある**（Amazon Q がまとめる）。チャンネルのメインに新しい投稿が無くても、スレッドの返信を見る。スタンプはその返信に付ける

**なぜこれを置くか**: 2026-12-08、#log-iceberg-alert-prod（ログ集計バッチ）の確認で、空さんから「セキュリティ通知と同じくスタンプで」と指示があった。エラー通知の確認を、チャンネルごとではなく同じ運用で頼むことにした。

### 主な通知チャンネル

| チャンネル | 中身 | 手順の正本 |
| --- | --- | --- |
| #manage-api-security-alert-prod（`C0C9KEU4GF9`）／-dev（`C0CA0LN9D8A`） | 管理画面・拡張機能 API への攻撃のおそれ | 同チャンネルの canvas と下の「セキュリティアラートの確認」 |
| #log-iceberg-alert-prod（`C0CLLGN3V5K`）／-dev（`C0CLM78NKC3`） | ログ集計バッチ（Iceberg 版）の失敗。ログは `/ecs/prod-{cf,ai}-logs-iceberg` | canvas「log-iceberg-alert-prod について」（`F0CNMP4PRJ6`） |

## セキュリティアラートの確認（#manage-api-security-alert-prod）

管理画面・拡張機能 API への攻撃のおそれを通知する本番アラートの監視・一次対応の手順。2026-10-14 の不正アクセスを受けて新設したもので、当面は日次で確認する。

- 通知先: Slack **#manage-api-security-alert-prod**（`C0C9KEU4GF9`）。CloudWatch Alarm（Amazon Q bot）が ALARM 時に投稿する。
- dev 環境の同じ通知は **#manage-api-security-alert-dev**（`C0CA0LN9D8A`）。**prod と合わせて確認する**。手順は同じで、ロググループは `mngV1*-dev`、WAF ログは ACL `ag-onboarding-manage-api-dev` の配下。dev は社内の検証で発火することが多い（送信元 IP・社内アドレスで見分ける）。
- **対応手順の正本は同チャンネルの canvas**（通知種別ごとの「調べ方／判断と対応」）。必ず canvas を読んでから対応する。
- AWS: アカウント `091413534636` / リージョン `ap-northeast-1`。

### 確認の進め方（1通知ごと）

スタンプ（👀・✅・⚠️）と投稿の運用は、上の「Slack のエラー・アラート通知の確認（共通）」に従う。ここではこのチャンネルに固有のことだけを書く。

1. **調査を始める前に、その通知に 👀 を付ける**（共通の運用どおり）。
2. 通知の種別を canvas「1-2. 通知の一覧」で特定し、対応する節（2-x / 3-x）の手順に従う。
3. **調査（読み取りのみ）**:
   - アプリのログ: CloudWatch Logs Insights。ロググループ `/aws/lambda/mngV1*-prod`（例 `mngV1PwReset-prod`・`mngV1Auth-prod`）。監査ログ `[AUDIT][REQUEST]`/`[AUDIT][RESPONSE]`、`email` 等は伏せ字。
   - 送信元 IP・国: WAF ログ（`s3://aws-waf-logs-stands-onboarding/AWSLogs/091413534636/WAFLogs/ap-northeast-1/ag-onboarding-manage-api-prod/YYYY/MM/DD/HH/MM/`。**時刻は UTC**＝JST−9h、5分パーティション）。
   - **WAF ログの生行は Slack/Jira 等に貼らない**（送信元 IP やクエリ文字列が入り、配信 API の WAF ログにはエンドユーザーの個人データも載る。管理画面 API の WAF は認証用のヘッダを伏せているが、伏せる設定より前の古いログには平文が残っている可能性がある）。`clientIp`・`country`・`uri`・`action` だけを抽出し、**取得ファイルは処理後に必ず削除する**。
4. **判断**: canvas 各節の「判断と対応」に従う。不審点なし（国内 IP・ALLOW・総当たりなし・併発アラートなし 等）→ 正規利用。不審点あり（海外 IP・総当たり・直前のロック/上限通知・2026-10-14 と同じ形 等）→ 乗っ取りとして扱う。
5. **破壊的・対外的な対応（トークン失効・パスワード無効化・IP 遮断・本人連絡）は独断で実行しない。** 不審と判断した場合は ⚠️ を付けてメインにも流し、実行前に空／文へエスカレーションする（canvas に手順はあるが、判断と実行は人が行う）。
6. **問題なしと判断した場合は ✅ を付け、根拠をスレッドに投稿する**（根拠＝件数・成功/失敗・送信元 IP/国・併発アラートの有無・対象アカウント種別）。

### 代表例: 「管理画面 パスワード再設定の成功」（PwResetSuccess / canvas 2-7）

2026-10-14 の侵入経路で、正規利用でも毎回発火する。確認観点:

- `mngV1PwReset-prod` の `[AUDIT]` で対象期間の **pw-reset 総リクエスト数**（総当たりなら数十万件規模／正規なら数件で全て初回成功 200・失敗 0）。
- 伏せ字アドレスのドメインが**正規パートナー**か、**業務時間帯**か。
- WAF ログで**送信元 IP・国**（国内 JP・ALLOW か。海外 IP・BLOCK なら要警戒）。
- 併発アラート（`2-6 照合回数上限`・`3-2 WAF レート制限`）の有無。
- 対象に**システム管理者アカウント**（`admin@onboarding-app.io` 等）が含まれないか（含まれ、かつ続けて `2-2 二要素認証コードのロック` が出たら攻撃者がパスワードを保持＝重大）。

## PR・リリース運用（各プロダクトリポジトリ）

タグ運用のあるプロダクトリポジトリが対象。LP・E2Eテスト・APIドキュメント等、タグを発行していないリポジトリは対象外。

### 0. 全体の流れ

```
feature / hotfixes ブランチ
  └─ PR（squash merge）→ release
       └─ PR（merge commit）→ main / master   ← このマージが実質のリリース
            └─ タグ発行 ＋ GitHubリリースノート作成（1コマンドで同時に行う）
```

`release` は、他者のリリース分を含めて main / master へ一時的に統合するためのブランチ。
`release` が存在しないリポジトリは、作業ブランチから直接 main / master へPRを作成してリリースする（squash merge）。

### 0-1. 同じリポジトリを触っている別のセッションへ先に連絡する

**release へ入れる前と、release → main / master をマージする前に、同じリポジトリを触っている別の Claude セッションを探して一言送る。**
配信 JS を S3 へ上げてもらう前にも送る。管理画面（`onboarding-manage-web`・`onboarding-manage-api`）は、複数のセッションが並行して改修していることが多い。

1. `ListAgents` でセッションの一覧を見て、同じリポジトリを触っていそうなセッションを探す（名前で分からなければ聞く）
2. `SendMessage` で、出すもの（チケット・PR）と時刻、release に入っているものを伝える
3. release に別のセッションの変更が入っていて、そのセッションの確認が済んでいなければ、出す前に止めて確認し合う。別のセッションの PR を release から外すのは、そのセッションに任せる
4. 一緒に出すときは、マージ・タグ・告知・「リリース完了です」の分担を決めてから出す。告知は 1 本にまとめてよい

**なぜこれを置くか**: release は全員の共有のブランチで、release → main / master のマージで、別のセッションの変更も一緒に本番へ出る。
2026-12-05、ONBS-2453 のセッションが、manage-api の release を main へ出そうとした。release には ONBS-2434 の API（#960）が入っていたが、ONBS-2434 は本番のデータを作っている途中だった。
空さんの指示で ONBS-2434 のセッションに確かめたので、出す前に止められた。

### 1. 作業ブランチ → release へのPR

- PR先は必ず `release`（`release` がないリポジトリのみ main / master）
- マージ方式は **squash merge**
- **CodeRabbit は自動でレビューする**（ONBS-2490）。release は組織の画面の設定で自動レビューの対象ブランチにしてある
- 例外として、作業ブランチの `.coderabbit.yaml` に `enabled: false` が残っていると自動では走らない。
  CodeRabbit は作業ブランチ側の yaml を読むため、ONBS-2484 の版（自動レビューを止めていた版）が入った main / master から
  切ったブランチがこれに当たる。main / master へ ONBS-2490 の版が入るまでは、走らなければ明示的にトリガーする
- **PR のタイトルに `Release` を含めない**（大文字・小文字を問わず、`release` も同じ）。release → main / master の PR を
  外すための設定（`ignore_title_keywords`）に当たり、自動レビューされない

```bash
gh pr comment {PR番号} --body "@coderabbitai review"
```

レビュー開始までは3〜4分程度かかる。監視と指摘対応は `stands-babysit-coderabbit` スキルに任せてよい。

#### onboarding-manage-web はハーネスを通せば人のレビュー指定は不要

`onboarding-manage-web` では、PR を作る前にリポジトリのハーネス（`/harness-branch` と `/migrate-audit`）を
両方通したブランチは、レビュワー（谷川さん `yu-kky`）を指定しなくてよい（2026-10-30 谷川さんの周知。
[Slack](https://stands-inc.slack.com/archives/C02RC5FRF47/p1793329148528189)）。CodeRabbit のレビューは従来どおり受ける。

hook はセッションを起動したディレクトリの `.claude/settings.json` からしか読まれないため、
`onboarding/` で起動したセッションでは manage-web の hook が 1 度も走っていない。ブランチの最後に
両コマンドの手順（`.claude/commands/harness-branch.md`・`migrate-audit.md`）を作業ツリーで実行する。

```bash
cd $WT   # 作業ブランチのワークツリー
export NODENV_VERSION=24.22.1   # .node-version に合わせる
git -C {リポジトリ} fetch origin master:master   # ハーネスはローカルの master との分岐点を見る（下記）

# /harness-branch
node .claude/hooks/stop-write-check.mjs --branch    # 止める側。「指摘なし」になるまで直す
node .claude/hooks/post-bash-check.mjs --branch     # 通知側。E2E などは回すか繰り越すかを判断する

# /migrate-audit
npm run test-coverage-gap
npm run coverage-map
```

- **ローカルの `master` を最新にしてから流す。** 分岐点はローカルの `master` で取る。古いままだと、
  他の人がリリースした分まで「このブランチの変更」として検査され、無関係な指摘が大量に出る
- **作業ブランチが古い master から切ってあるなら、先に `origin/master` を取り込む。** ハーネス自体が
  master にしか無いことがある
- 変更には `docs/feature/{チケット番号}/plan.md`（計画）と `result.md`（結果・繰り越し）が要る。無いと指摘される
- E2E（`npm run test:e2e`）のビルドは `app/config/.env.local` を読む。git 管理外で本体にしか無いため、
  ワークツリーでは symlink する（`ln -s {リポジトリ}/app/config/.env.local $WT/app/config/.env.local`）。
  無いと初期化で落ち、spec が全件失敗する
- PR 本文に、両コマンドを通したこと（止める側が「指摘なし」・監査の件数）を書く

#### レート制限は 5 レビュー/時

**枠を超えたときの従量課金は止めている**（2026-12-07 から）。枠を超えると、空くまで待つ。
自動レビューは push のたびにも走るので、**指摘への対応は小分けに push せず、まとめて 1 回で push する。**

トリガーが `⚠️ Action not completed / Review rate limited.` で拒否されることがある。
1時間あたり5レビューまでで、**複数リポジトリを同時にPRすると初回で枠を使い切る**
（5リポジトリ同時なら、その1時間は再レビューを1件も受けられない）。

- レビュー枠の消費時刻は bot のコメント時刻で追える。そこから1時間で復活する
- 拒否されたトリガーは枠を消費しない
- **成否は commit status の description で判定する。** `success` だけでは足りない。
  `Review completed` なら実施済み、`Review rate limited` / `Review skipped: ...` は未実施

```bash
gh api repos/stands/{repo}/commits/{sha}/status \
  --jq '.statuses[] | select(.context=="CodeRabbit") | "\(.state) :: \(.description)"'
```

複数リポジトリにまたがる対応では、**指摘の修正をリポジトリごとに小分けで push せず、
1リポジトリ1コミットにまとめてから再レビューを打つ**と枠を無駄にしない。

#### インラインに出ない指摘がある

差分の外を指す指摘は、レビュー本文の
`⚠️ Outside diff range comments` にしか出ず、**インラインコメントとして投稿されない**。
`stands-babysit-coderabbit` の `fetch_comments.sh` はインラインのスレッドだけを見るため
この分を取りこぼす。レビュー本文も必ず確認すること。

```bash
gh api repos/stands/{repo}/pulls/{PR番号}/reviews \
  --jq '.[] | select(.user.login=="coderabbitai[bot]") | .body' | grep -c 'Outside diff'
```

返信先のスレッドが無いため、この指摘への返信はPRコメントで行う。

### 2. release → main / master へのPR（リリース）

**マージの前に、main / master で同じデプロイの CI が回っていないことを確かめる。** 回っていれば終わるのを待ち、
結果を確かめてからマージする（「dev 環境へのデプロイ」の「デプロイの CI が回っているあいだは出さない」）。

**リリース後の本番での確認は、検証用プロダクト（391 / 392）とデモサイト（`?env=prod`）で行う。**
手順と守ることは「dev 環境へのデプロイ」の「5. 動作確認を始める前に」と同じ。

**ユーザーに影響があるリリースは、main / master へマージする前に、Slack #onboarding-general（`C02RTKLL894`）へリリース内容を投稿する。**
投稿前の確認は不要（リリースの指示が投稿の指示を兼ねる）。複数リポジトリの同時リリースは1投稿にまとめる。

| 告知する | 告知しない |
| --- | --- |
| 管理画面（manage-web・manage-api）、配信 JS、拡張機能など、利用者が触る画面・動きが変わるもの | バッチだけの修正、CI・`.coderabbit.yaml` などの設定、社内向けのツール |

- 告知しないリリースは、スレッドの「リリース完了です」も送らない。タグ・リリースノート・Jira の更新は同じように行う
- どちらか迷うときは、マージの前にユーザーに聞く
- なぜ: 2026-12-07、バッチの修正（ONBS-2487）を出すときに、空さんから「ユーザーに影響があるリリースのみを告知する」と指示があった

形式は次のとおり（[例](https://stands-inc.slack.com/archives/C02RTKLL894/p1795679748926149)）。

````
<!channel>
これより以下のリリースを行います。
```
<リリース内容>
- {利用者から見た変更内容を1行1件}

<影響>
- {影響する画面・機能}
```
````

- コードブロックの1行目に `<リリース内容>` の見出しを置き、空行を挟んで `<影響>` を続ける
- 変更内容の補足（誰に見えるか、いつから使えるか など）は、その項目の次の行に `- ` で1行足す
- **Slack MCP（`slack_send_message`）で投稿するときは、` ``` ` を必ず単独の行に置く。** 例の投稿は Slack 上では
  ` ```<リリース内容> ` と同じ行に見えるが、MCP で本文と同じ行に続けると、Markdown 変換で1行目が崩れ、
  閉じの ` ``` ` が文字のまま残る（2026-11-16 に発生）
- 変更内容と影響は、社内の非エンジニアにも分かる言葉で書く。チケット番号・ファイル名・コミット SHA は書かない
- 秘密情報・個人を特定できる値は書かない
- **リリースが終わったら、その投稿のスレッドに「リリース完了です」と返信する。** 本番への反映を確かめてから送る
  （タグとリリースノートの作成まで済ませ、`onboarding-batch` は「8. onboarding-batch の本番反映」まで終えてから）

- PRタイトルは `{YYYYMMDD} Release`（例: `20260826 Release`）
- 同日2回目以降は連番を付ける（`20260826 Release_01`、`20260826 Release_02` …）
- マージ方式は **マージコミット**。squash するとタグを付ける位置とリリース履歴が壊れるため禁止
- マージ先は main / master のうちリポジトリに存在する側
- **CodeRabbit のレビューは待たずにマージしてよい**。差分は作業ブランチ → `release` のPRで
  すでにレビュー・対応済みであり、同じ内容への重複レビューになる。
  ここで待つと修正が本番へ届くのが遅れるだけなので、`pending` のままマージして差し支えない
  （release のあるリポジトリは `.coderabbit.yaml` でタイトルに `Release` を含む PR を自動レビューから外しているので、このPRでは走らない。ONBS-2490）

### 3. 他者の実装が混じっていないかの確認（必須）

`release` には他者のリリース分が含まれている可能性がある。main / master へのPRを作成する**前に**必ず差分を確認する。

```bash
# デフォルトブランチ名を確認
git symbolic-ref refs/remotes/origin/HEAD | sed 's@^refs/remotes/origin/@@'

# release に入っていて main / master に入っていないコミットを作者付きで列挙
git fetch origin
git log --format='%h %an %s' origin/main..origin/release   # または origin/master..origin/release
```

- 自分以外の作者のコミットが含まれる場合、**その一覧をユーザーに提示し、一緒にリリースしてよいか確認を取る**。回答を得るまでPRを作成・マージしない
- 自分のコミットのみの場合はそのまま進めてよい

### 4. タグの規約

- 形式は `X.Y.Z`。**`v` プレフィックスは付けない**（例: `6.5.3`）
- main / master 上のマージコミットに付与する
- バージョンは直前のタグを基準に上げる

| リリースに含まれるブランチ | 上げ方 | 例 |
| --- | --- | --- |
| `feature/` を1つでも含む | マイナー +1、パッチは 0 | `6.5.2` → `6.6.0` |
| バグ修正系（`hotfixes/` `hotfix/` `fix/`）のみ | パッチ +1 | `6.5.2` → `6.5.3` |

- `package.json` 等のバージョン記載とタグは**同期しない。タグを正とする**

```bash
# 直前のタグを確認
git fetch origin --tags
git tag --sort=-v:refname | head -5
```

### 5. タグ発行とリリースノート作成

main / master へのマージ後、**`gh release create` 1コマンドでタグとリリースノートを同時に作成する**。
`git tag` との併用は二重タグ・タグ漏れの原因になるため行わない。

```bash
gh release create 6.6.0 \
  --target main \
  --title 6.6.0 \
  --notes "ONBS-1968: リリースフローをルール化
ONBS-1958: ランチャーのアイコン色が反映されない不具合を修正"
```

- **Release title**: タグ番号そのまま
- **Release notes**: `{Jiraチケット番号}: {実装内容を簡潔にしたもの}` を1行1件で列挙する
- ブランチ名にJiraチケット番号が含まれない場合は、チケット番号を省いて実装内容のみを書く
- `--target` は main / master のうち存在する側

### 6. develop への同期

GitHub Actions で自動同期される。同期ワークフローがないリポジトリでは何もしない（手動同期は不要）。

### 7. 複数リポジトリの同時リリース

- 依存関係を踏まえたリリース順序を決め、**実装者に提示して確認を取ってから**リリースを開始する（例: API → Batch → Web）
- 決定した順序は `docs/features/{Jiraチケット番号}/{YYYY-MM-DD}_release-runbook.md` に残す

### 8. onboarding-batch の本番反映

**`onboarding-batch` は main へのマージとタグ発行では本番に出ない。** 本番のタスク定義は日付タグの
イメージを、EventBridge ルールはタスク定義のリビジョンを固定で参照している。タグを打ったあと、
[docs/release/batch-prod-release.md](docs/release/batch-prod-release.md) の手順
（ECR へ push → 新しいリビジョン → 手動実行で確認 → ルールの参照先を切り替え）で反映する。

- main には本番に出ていない他者の共通部分の変更が入っていることがある。一緒に出るものを担当者に確認してから進める
- format-cf-logs は出力へ追記するため手動実行しない（二重になる）。切り替えたあと定期実行で確かめる

### 9. onboarding-web の配信 JS の本番反映

**配信 JS（`onboarding-init.js` / `onboarding-init-next.js`）は master へのマージとタグ発行では本番に出ない。**
タグを打ったあと、master を `npx webpack --config webpack.prod.js` でビルドし、`build/prod/s3/` の 2 ファイルを
本番の S3（`assets.onboarding-app.io/js/`）へ上げる。

**上げたら、Cloudflare のキャッシュを onboarding-web の npm scripts で消す。** curl などで自前の API 呼び出しを組まない。

```bash
cd onboarding-web            # .env.local（git 管理外）は本体のチェックアウトにしか無い
npm run purge_cache_prod     # api.onboarding-app.io/v1/onboarding-init を prefix で消す
```

- エンドユーザーのページは、配信 JS を `api.onboarding-app.io/v1/onboarding-init` の応答として受け取る。
  `assets.onboarding-app.io/js/*.js` を消しても届かない
- 消したあと、検証用プロダクト（391 / 392）の配信 API の応答に変更が入っていることを確かめてから「リリース完了です」を送る
- dev（`dev-api`）はキャッシュされないので、消さなくてよい
- なぜ: 2026-12-09、ONBS-2509 のリリースで、空さんから「本番のキャッシュは onboarding-web の npm scripts を使う」と指示があった

## dev 環境へのデプロイ（動作確認の前に行う）

**dev 環境は `develop` ブランチから作られる。** 作業ブランチに実装しただけでは
dev 環境に反映されないため、**動作確認を始める前に作業ブランチを `develop` へマージして push する**。

これはリリース経路（`release` → main / master）とは別の、確認用の経路。
`develop` へのマージはリリースではないので、PR は不要。

### 1. push で何が起きるか

| リポジトリ | `develop` への push で起きること |
| --- | --- |
| `onboarding-manage-web` | dev 環境へデプロイ |
| `onboarding-manage-api` | dev 環境へデプロイ |
| `Onboarding-Editor-Extension` | エディタ拡張（dev）を Chrome ウェブストアへ自動申請 |
| `onboarding-web` | プレビュー拡張・ビューワー拡張（dev）を Chrome ウェブストアへ自動申請 |
| `onboarding-e2e-test` | `develop` が無いため何もしない |

**`onboarding-web` の配信 JS（`onboarding-init.js` / `onboarding-init-next.js`）は
CI では配信されない。** dev / prod とも S3 への手動アップロードが必要。

```bash
# ビルド（build/dev/s3/ に 2 ファイル出力される）
cd onboarding-web && npx webpack --config webpack.dev.js
# → build/dev/s3/onboarding-init.js       を (S3) dev-assets.onboarding-app.io/js/ へ
# → build/dev/s3/onboarding-init-next.js  を 同上へ
```

**2 ファイルとも上げること。** 顧客は `use_refactored_onboarding_init` フラグで
新旧どちらかを読むため、片方だけだと一部にしか届かない。
アップロードは人が行う。エージェントはビルドまで済ませて依頼する。

### 2. 手順

`develop` へのマージは **`origin/develop` から行う**。ローカルの `develop` は
他案件の未 push コミットを抱えていることがあり、そのまま push すると巻き込む。

**マージ用のワークツリーを切って行う**（「5. ワークツリーで作業する」を参照）。
本体のチェックアウトは別案件が使っていることがある。

```bash
WT=<作業用ディレクトリ>/{リポジトリ名}-develop
git -C {リポジトリ} fetch origin develop
git -C {リポジトリ} worktree add --detach $WT origin/develop

git -C $WT merge --no-ff feature/ABC-123 -m "Merge branch 'feature/ABC-123' into develop"
git -C $WT push origin HEAD:develop

git -C {リポジトリ} worktree remove --force $WT   # 片付け
```

**`develop` は release からの取り込みで作り直されることがある。** 以前マージしたはずの
コミットが消えていることがあるので、動作確認の前に反映されているかを確かめる。

```bash
git -C {リポジトリ} merge-base --is-ancestor {マージしたSHA} origin/develop && echo OK || echo 消えている
```

push の前に次の 3 つを済ませる。

1. **テストを流す**（`develop` 側の変更と衝突していないかの確認）
2. 拡張機能のあるリポジトリでは **`ext-version-bump` で採番する**（下記）
3. **同じデプロイの CI が回っていないことを確かめる**（下記「デプロイの CI が回っているあいだは出さない」）

### デプロイの CI が回っているあいだは出さない（dev・prod 共通）

**push やマージで動くデプロイの CI が、別の人・別のセッションの分で回っているあいだは、
同じブランチへ push・マージしない。** dev（`develop` への push）も prod（main / master へのマージ）も同じ。
後から出すと、デプロイが重なったり、先の分の結果を確かめないまま上書きしたりする。

```bash
# 出す前に、そのブランチで終わっていない run が無いかを見る
gh run list -R stands/{repo} --branch develop --limit 5 \
  --json status,conclusion,workflowName,displayTitle \
  --jq '.[] | select(.status!="completed")'
```

- 回っていたら、**終わるのを待ち、結果（成否）を確かめてから**出す。失敗していたら、出す前にユーザーへ伝える
- 待っているあいだに先方の分でブランチが進むので、出す直前に `fetch` し直し、
  進んでいれば最新の `origin/develop`（main / master）の上でマージを作り直して、テストを流し直す
- 複数リポジトリを出すときは、リポジトリごとに確かめる

### 3. 拡張機能の manifest バージョン

**バージョンは手で決めない。** 各リポジトリの `ext-version-bump` スキルを使う。

| リポジトリ | 対象 manifest |
| --- | --- |
| `onboarding-web` | preview / viewer × dev / prod の 4 ファイル |
| `Onboarding-Editor-Extension` | dev / prod の 2 ファイル |

```bash
/ext-version-bump              # 対象を聞かれる
# 直接叩く場合
node .claude/skills/ext-version-bump/scripts/bump-version.mjs --dry-run
```

スキルは **Chrome ウェブストアの現行版（審査待ちドラフトを含む）を基準に**採番する。
ローカルやリポジトリの値からインクリメントしないため、`develop` 側で他者が採番していても
衝突せず、`PKG_INVALID_VERSION_NUMBER` での申請失敗も起きない。
採番種別はブランチ名から決まる（`feature/` → マイナー +1 / `hotfixes/` 等 → パッチ +1）。

実行するタイミングは 2 つある。**どちらも `develop` へ push する前**。

- 実装が一通り終わったとき
- `develop` へマージして manifest がコンフリクトしたとき（衝突は他者の採番と重なったということ。
  どちらかを選ぶのではなく、マージを解決してからスキルを実行して採番し直す）

**ストアへ上がった後に再実行しないこと。** スキルはストアの現行版を基準にするため、
申請が通った直後に実行すると、その値からさらに上がる。中身が同じものを
別バージョンで再申請するだけになる。次の変更に着手するときに実行すればよい。

### 4. 確認

```bash
gh run list --branch develop --limit 3
```

### 5. 動作確認を始める前に

**dev で動作確認を始める前に、[docs/testing/README.md](docs/testing/README.md) と
[manual-test-runbook.md](docs/testing/manual-test-runbook.md) を読み、確認項目を
`docs/features/{Jiraチケット番号}/{YYYY-MM-DD}_test-checklist.md` に書いてから操作する。**

- 操作してよいのは検証用プロダクト（247 / 248）の中だけ。ほかのプロダクトのデータは作らない・触らない
- 作るものは `[自動検証] {チケット番号}_{YYYYMMDD}_{用途}` の名前にし、確認が終わったら消す
- エンドユーザー側の変更は、新旧両方のデモサイトで確かめる
- スクリプトは `docs/testing/scripts/lib` を使う
- **操作の前に、dev の DB が起動しているかを確かめる**（`aws rds describe-db-clusters --db-cluster-identifier onboarding-dev-cluster-2`）。
  dev の DB は時間帯で止まる。止まっていると、管理画面のログインのボタンが読み込み中のまま進まない。止まっていたら起動してから始める
- **dev の管理画面へのログインは、人に頼まずに `node docs/testing/scripts/login-dev-manage.mjs` で行う。** chrome-agent を起動してから流す。
  `credentials.local.md` の一般ユーザー（二要素認証なし）でログインする。確認の途中でログインが切れたら、これを流し直して続ける
  - 人に頼むのは、システム管理者でないと確かめられない項目の、二要素認証のコードだけ。ID とパスワードはエージェントが入れる
  - ログインが進まないときは、人に頼む前に DB の状態を確かめる

**なぜ DB とログインの 2 つを置くか**: 2026-12-09、ONBS-2477 の dev の確認で、ログインが切れるたびにシステム管理者のログインを空さんに頼み、
作業が何度も止まった。一般ユーザーで自動でログインできたのに使っていなかった。dev の DB が止まっていたのに確かめず、
報告に「起動したまま」と書き続け、ログインが進まない原因の切り分けにも時間を使った。

**本番（リリース後の最終確認）も同じ手順で行う。** 本番を使うのはリリース後の最終確認だけで、
検証用プロダクトは 391 / 392、デモサイトは `?env=prod` を付けたもの。作成・編集・削除は検証用に作ったものに限り、
顧客のプロダクトやデータには触らない（[manual-test-runbook.md](docs/testing/manual-test-runbook.md) の「環境」）。

`onboarding/` で起動したセッションでは、dev・本番の管理画面や配信 API、デモサイト、`chrome-agent` に触れる操作の直前に、
フック（`.claude/hooks/dev-testing-reminder.sh`。git 管理外）がこの方針を差し込む。

**なぜこれを置くか**: 2026-12-04、ONBS-2453 で方針を読まずに dev の確認を始め、検証用でないプロダクトに
カスタムイベントを作り、既存のポップアップの条件を触る案まで出した。方針への案内は「ドキュメントの残し方」に
あったが、手を動かしていたこの節には無かった。

## ドキュメントの残し方

置き場所と命名の詳細は [README.md](README.md) にある。
dev 環境での動作確認を行うときは [docs/testing/README.md](docs/testing/README.md) を読むこと。

### 適用範囲の判定

| 作業の範囲 | ドキュメントの置き場所 |
| --- | --- |
| **複数リポジトリにまたがる** | `docs/features/{Jiraチケット番号}/` |
| **単一リポジトリのみ** | そのリポジトリのドキュメントルールに従う（ここでは扱わない） |

複数リポジトリにまたがる作業では、変更が個々のリポジトリに散らばって全体像が追えなくなるため、
横断的な設計・仕様・テスト情報は必ず `docs/features/{Jiraチケット番号}/` に集約する。

### 残すドキュメント

1. **Jira起票用の概要** — `{YYYY-MM-DD}_jira-summary.md`（固定名）
   - Jiraチケットにそのまま貼れる粒度でまとめる
   - 問題点 / 対応方針 / 影響範囲（対象リポジトリ一覧）を含める
   - 詳細ドキュメントがある場合は冒頭で相対パス参照する
2. **実装詳細・テスト項目書・チェックリスト・その他有益な資料**
   - 仕様変更の詳細、テスト項目書、リリース手順（runbook）、調査メモなど
   - 有益と判断したものは積極的に残す

### ファイル命名規約

`{YYYY-MM-DD}_{内容を表すkebab-case}.md`

日付は**そのドキュメントを作成した日**。更新時は日付を変えず、内容を追記・修正する。

```
docs/features/ONBS-1938/
├── 2026-08-10_ai-abandonment-csv-logging-spec-changes.md  # 実装詳細
├── 2026-08-13_jira-summary.md                             # Jira起票用の概要
├── 2026-08-13_test-checklist.md                           # テスト項目書
└── 2026-08-18_release-runbook.md                          # リリース手順
```

## ブラウザでの確認（エージェント用の Chrome）

先方サイトでのタグの動作確認など、ログインが要る画面をエージェントが操作するときは、
**エージェント用の Chrome（`chrome-agent`）を使う。** いつもの Chrome にはつながない。

いつもの Chrome につなぐと、Slack・AWS コンソール・Google などのログインもまとめてエージェントに渡る。
エージェント用の Chrome は別のプロファイル（`~/.chrome-agent-profile`）なので、確認に要るサイトのログインだけを持たせられる。

```bash
chrome-agent start [URL]   # 起動（http://127.0.0.1:9223 でデバッグ用ポートを開く）
chrome-agent status        # 起動中か、つないでいるプロセスが残っていないか
chrome-agent stop          # 停止
```

- 実体は `~/.local/bin/chrome-agent`。いつもの Chrome と同時に起動できる
- **起動・停止はサンドボックスの外で実行する**（`dangerouslyDisableSandbox`）。サンドボックス内からはポートへの接続だけはできる

### 進め方

1. `chrome-agent start` で起動する
2. **そのサイトに初めて入るときは、人にログインしてもらう。** エージェントはパスワードを入力しない。ログインはプロファイルに残るので、次からは不要
   - **dev の管理画面はこの例外。** `docs/testing/scripts/login-dev-manage.mjs` で一般ユーザーとして自動でログインする（「dev 環境へのデプロイ」の「5. 動作確認を始める前に」）
   - **テスト環境（dev の管理画面・デモサイト）の BASIC 認証で止まったら、人に頼まず [docs/testing/README.md](docs/testing/README.md) を読んで通す。**
     `docs/testing/scripts/lib` の `loadCredentials` で `credentials.local.md` から読み、`applyBasicAuthByHost` でリクエストに付ける。
     値はスクリプトの中で使うだけにし、会話・ログ・ファイルに出さない
   - BASIC 認証はプロファイルに残らず、Chrome を起動し直すたびに求められる。アプリのログインは残る
3. Playwright でつなぐ。Playwright は `onboarding-e2e-test/node_modules/playwright` にある

   ```js
   const { chromium } = require('/Users/soraxism/Dev/stands/onboarding/onboarding-e2e-test/node_modules/playwright')
   const browser = await chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 15000 })
   const page = await browser.contexts()[0].newPage()
   ```

4. 終わったら、開いたページを閉じてから `browser.close()` し、`process.exit()` でプロセスを確実に終わらせる。
   `browser.close()` は接続を切るだけで、Chrome は閉じない
5. `chrome-agent status` で、つないだままのプロセスが残っていないことを確かめてから `chrome-agent stop` で止める

### 守ること

- **スクリプト全体にタイムアウトを付ける**（`setTimeout(() => process.exit(2), …)`）。接続に失敗したまま止まったプロセスが、裏でつながり続けることがある
- **先方の本番サイトで当社のタグを試すときは、`api.onboarding-app.io` への送信を止める**（`page.route('https://api.onboarding-app.io/**', r => r.abort())`）。
  本番の onboarding-init へ送ると、顧客のデータに確認の分が混ざる。送るはずだった URL だけを見て判定する
- ユーザーID などの値は、会話にも出さずに件数・桁数・判定結果で報告する
- 使い終わったら止めておく。起動中は、手元のどのプロセスからでも操作できる

**なぜこれを置くか**: 2026-11-26、TimeRex 向けのタグをいつもの Chrome で確かめた。Chrome の「リモートデバッグを許可」は接続のたびに許可のダイアログを出すうえ、接続に失敗したプロセスが残って何度もダイアログが出た。いつもの Chrome のログインがすべてエージェントに渡る点も避けたかった。
2026-12-05、ONBS-2476 の dev の確認で BASIC 認証に止まり、手順書に通し方があるのに人へ入力を頼んだ。

## 本番・dev の DB の読み取り（調査用）

本番 DB（Aurora `onboarding-prod`）を調べるときは、**読み取りだけのユーザーで、読み込みのホストに、エージェントが自分でつなぐ。** 人に SQL を渡して流してもらうことはしない。

テスト環境（dev）の DB にも同じ形のユーザーがある。つなぎ方は同じで、踏み台・クラスター・手元のポート・接続情報のファイルが違う。

| 項目 | 本番 | dev |
|---|---|---|
| ユーザー | `readonly` | `readonly` |
| 権限 | `onboarding_db` の `SELECT` だけ。同時接続は 2 本まで | 同じ |
| 接続元（踏み台） | `ssh onb-gw`（172.31.9.132・VPN 必須） | `ssh onb-gw-dev`（10.0.5.215・VPN 必須） |
| クラスター | `onboarding-prod` | `onboarding-dev-cluster-2` |
| 手元のポート | 13306 | 13307 |
| 接続情報 | `~/.onbs-prod-readonly.cnf` | `~/.onbs-dev-readonly.cnf` |

接続情報のファイルは git 管理外・600 で、Notion の「DB接続情報」にも同じ値がある。中身を表示しない。
どちらも、踏み台を通して読み込みのホスト（`cluster-ro-`）の 3306 を手元のポートへ転送してつなぐ。

```bash
# 本番
EP=$(aws rds describe-db-clusters --region ap-northeast-1 --db-cluster-identifier onboarding-prod \
  --query 'DBClusters[0].ReaderEndpoint' --output text)
ssh -f -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -L 13306:$EP:3306 onb-gw
mysql --defaults-extra-file=$HOME/.onbs-prod-readonly.cnf -e "SET SESSION max_execution_time = 60000; <SQL>"
pkill -f "13306:.*onb-gw"   # 終わったら転送を閉じる

# dev
EP=$(aws rds describe-db-clusters --region ap-northeast-1 --db-cluster-identifier onboarding-dev-cluster-2 \
  --query 'DBClusters[0].ReaderEndpoint' --output text)
ssh -f -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -L 13307:$EP:3306 onb-gw-dev
mysql --defaults-extra-file=$HOME/.onbs-dev-readonly.cnf -e "SET SESSION max_execution_time = 60000; <SQL>"
pkill -f "13307:.*onb-gw-dev"
```

- dev の DB は時間帯で止まっている。止まっていたら起動してよい（`aws rds start-db-cluster`）。**使う予定がなくなったら止める**（`aws rds stop-db-cluster`。2026-12-09 空さんの指示）。ほかのセッションが dev で確認していそうなら、止める前に `ListAgents`・`SendMessage` で確かめる。報告には、そのときの状態（起動中か止めたか）を確かめてから書く。時間帯で止まるので、前に起動したことは根拠にならない
- dev の `onb-gw-dev` には mysql のクライアントが無い。手元のクライアントで転送先につなぐ
- `ssh onb-dev`（デモサイトのサーバー）は本番側の VPC にあり、どちらの DB にも届かない

- ssh・mysql・aws はサンドボックスの外で実行する（`dangerouslyDisableSandbox`）
- `max_execution_time` を毎回付ける。60 秒を超えた問い合わせは DB の側で止まる
- `SELECT @@innodb_read_only` が 1 なら読み込み用のインスタンスにつながっている

### 守ること

- **流す SQL は、流す前に会話に出す。** 更新・削除・DDL は流さない。流してもユーザーの権限がないので DB が拒否する
- **流す前に、代表の 1 本で `EXPLAIN` を見る。** `type` が `ALL` なら組み直す
- **大きな列（`tour_histories_*.steps_json_src` などの JSON）は、ID を先に絞ってから読む。** 1 段目で `id` だけを取り、2 段目で `WHERE id IN (...)` にして JSON を読む。何十本ものテーブルを `UNION ALL` でまとめて引かない
- 結果に、施策の本文や個人の情報（名前・メールアドレス）を出さない。件数・長さ・ID・時刻・ハッシュで比べる。個人の名前は空さんが管理画面で確かめる
- 結果は scratchpad に置き、リポジトリ・Slack・Jira に生の結果を貼らない
- 重い問い合わせが残ったら、`information_schema.PROCESSLIST` で ID を見て `KILL QUERY` で止める。クライアントを閉じるだけでは止まらないことがある
- 負荷は CloudWatch（`CPUUtilization`・`ReadIOPS`）と Performance Insights（`db.load.avg` を `db.sql_tokenized` で分ける）で見る

**なぜこれを置くか**: 2026-12-06、ONBS-2482 の調査で、エージェントが作った SQL（大きな JSON を持つ履歴テーブル 58 本の `UNION ALL`）を、人が root・書き込みのホストで流した。書き込み用のインスタンスの読み込みの IOPS がふだんの約 1,000 倍、CPU が約 50% になり、アナリティクスの集計バッチと重なって 90% 前後まで上がった。EXPLAIN もリーダーの指定もせずに SQL を渡したのが原因で、読み取りだけのユーザーを作り、エージェントが自分で流す形にした。

## 朝会の報告まとめ

「朝会で報告するのでまとめて」「今日やったことをまとめて」と言われたら、**このセッションだけでなく他のセッションも含めて**拾い、朝会でさっと読み上げられる形にまとめる。

### 拾い方

- 対象: `~/.claude/projects/*/*.jsonl` のうち、対象日（JST）に更新されたセッション。onboarding 以外のプロジェクトも含める
- 対象日の発言だけを抜き出し、ユーザーの依頼と、Jira・PR・push・AWS 変更などの結果から「何をしたか」を拾う
- `git log --since` で、ドキュメントリポジトリへのコミットも確かめる
- 対象日が明示されなければ当日。朝に聞かれた場合は前営業日

### 書き方

- **見出し1つ＋テーマ別の箇条書き**。テーマは 5〜7 個、各テーマの子項目は 1〜5 行
- 1 行に 1 つの成果。経緯・根拠・時刻・ファイルパス・コミット SHA は書かない
- チケット番号・PR 番号・リリースのバージョンは残す（聞かれたときに辿れるように）
- 未完了のものは「明日」「待ち」など、次の状態を一言添える
- 表は使わない

### 投稿先

まとめたら、会話に出すのと同時に Slack **#times-sora**（`C02SCVA8NTT`）へ投稿する。

- 投稿前の確認は不要（まとめの指示が投稿の指示を兼ねる）
- Slack の書式に合わせる。太字は `*…*`、見出しの `**…**` は使わない
- 秘密情報・WAF ログの生行・個人を特定できる値（メールアドレス・users.id 等）は書かない

```
**10/27 やったこと**

- **Lambda のサポート切れ対応**
  - ONBS-2254: PKSHA 連携を 3.11 に移行し、秘密情報を Secrets Manager へ移して本番リリース（2.55.0）
  - ONBS-2255: 未使用の36関数と旧 API を削除。稼働中の3関数は dev を 3.13 に切り替え済みで、prod は明日
- **レビュー**
  - Manage-API の PR 4件をレビューし、Approve
- **起票**: ONBS-2273（規程に照らした点検手順）、ONBS-2274（セキュリティ対策の一覧）
```

## 全社 MTG の DEV のまとめ

「全社MTGの内容をまとめて」と言われたら、毎週月曜の全社会議のページの「DEV」に、先週のリリース物をまとめて書く。
会議での報告は空さんが行う。エージェントはページを書くところまで。

| 項目 | 値 |
| --- | --- |
| Notion のデータベース | 「全社会議」（[全社会議](https://app.notion.com/p/30b1f2e8ea3b4a2f9c59be2f35090dcf)・data source `collection://df4c3e4f-7728-47fa-83a8-efc7e3ea79f6`） |
| 対象のページ | 会議の日付の名前のページ（例 `2026.12.07`）。月曜の朝に、前の週のページを複製して作られる |
| 書く場所 | `## DEV` の下の `### 先週のリリース物` だけ |
| 拾う元 | Slack **#onboarding-general**（`C02RTKLL894`）のリリースの告知 |

### 進め方

1. 「全社会議」のデータベースから、会議の日付の名前のページを探す。まだ無ければ、作られていないことを伝えて止まる。前の週のページに書かない
2. 対象の期間は、**前回の会議の日 0:00 〜 今回の会議の前日 24:00（JST）**。前回の会議の日は、「全社会議」のデータベースで対象のページの 1 つ前のページの名前から取る
   - ふだんは前の週の月曜〜日曜になる
   - 月曜が祝日などで会議が開かれなかった週は、ページが作られない。その週の分も今回にまとめる（例: 11/23 が祝日で休みだったので、`2026.11.30` のページは 11/16〜11/29 の 2 週分）
   - 会議の日が月曜でないとき（火曜にずれたなど）も、ページの名前の日付で数える
   - **期間が決まったら、拾い始める前に「〇/〇（〇）〜〇/〇（〇）の分をまとめます」と会話で伝える。** 返事は待たずに、そのまま続けてよい
3. #onboarding-general から、期間内の「これより以下のリリースを行います」の投稿を拾い、コードブロックの `<リリース内容>` を読む
   - スレッドに「リリース完了です」があるかも見る。無いものは、まとめに入れずに会話で知らせる
   - 期間の外の告知は入れない。複製元のページに残っている前の週の分は消す
4. 拾ったものを、次の 4 つに分ける

| 見出し | 入れるもの |
| --- | --- |
| 新機能・アップデート | 新しくできるようになったこと、画面や機能の追加・一般公開 |
| 改善 | 速さ・使いやすさ・表示の見直しなど、今ある機能を良くしたもの |
| バグ | 不具合の修正 |
| その他 | 上のどれにも当たらないもの（運用・セキュリティの変更など） |

5. **Notion に書き込む前に、まとめた内容を会話に出し、OK をもらう。** あわせて、拾った告知の件数と、まとめから外したもの（「リリース完了です」が無いもの・期間外のもの）を添える。直しを頼まれたら、直したものをもう一度出す
6. OK をもらったら、`### 先週のリリース物` の中身だけを書き換える（`update_content` で、その見出しから `### 今週のリリース予定/実施すること` の手前まで）。ほかの見出し・セクションは触らない
7. 書き込んだことと、ページのリンクを会話に出す

### 書き方

- 前の週のページと同じ形にする。見出しは 4 つの箇条書きにし、各項目はその子の箇条書きにする
- 1 行に 1 件。告知の文を、全社の人が聞いて分かる短い言葉にする。チケット番号・PR 番号・バージョン・リポジトリ名は書かない
- 同じ対応を複数回に分けて出したもの（例: 先に一部、あとで残り）は 1 行にまとめる。残っている作業があれば、その下に子の行で「〜は対応中」と添える
- 該当が無い見出しは「なし」と書く
- 秘密情報・個人を特定できる値・顧客から聞いた非公開の情報は書かない（ページは全社に見える）

```
### 先週のリリース物

- 新機能・アップデート
  - AI利用レポート（一般公開）
- 改善
  - ガイドレポートのサマリー・カスタムイベントレポートの速度改善
    - ガイドレポートのヒント・施策成果・CSV出力は対応中
- バグ
  - ステップ進行バグ
- その他
  - ヘルプページを管理画面にログインしている人だけが見られるように変更
```

**なぜこれを置くか**: 2026-12-13、空さんから、毎週の全社会議の DEV のリリース物のまとめを代行してほしいと依頼があった。告知は #onboarding-general に揃っているので、そこから前の週の分だけを拾えばよい。
