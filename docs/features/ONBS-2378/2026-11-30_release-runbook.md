# ONBS-2378 本番の切り替え手順

設計は [2026-11-19_help-gating-design.md](2026-11-19_help-gating-design.md)。dev（`help-stg.onboarding-app.io` × `dev-manage`）での確認は済んでいる。

本番では次の順に進める。**DNS の切り替え（手順 5）より前は、ヘルプは今までどおり誰でも見られる。** 1〜4 を入れても利用者から見える変化は無い（中継ページへ送られる人がまだいないため）。

| # | 作業 | 誰が | 戻し方 |
| --- | --- | --- | --- |
| 1 | 署名用の鍵を作る | エージェント | Secrets Manager から消す |
| 2 | Worker（prod）を置き、鍵を入れる | エージェント | Worker を消す |
| 3 | manage-api をリリースする | エージェント | 次のリリースで戻す |
| 4 | manage-web をリリースする | エージェント | 次のリリースで戻す |
| 5 | DNS を Cloudflare へ切り替える | エージェント（Route53・Cloudflare） | Route53 の `help` を `cname.super.so` へ戻す |
| 6 | 本番で経路を通す | エージェント | — |
| 7 | 検証用の設定を片付ける | エージェント | — |

## 1. 署名用の鍵を作る

Secrets Manager に `prod/help-gate`（キー `HELP_COOKIE_SIGNING_KEY`）を作る。値は画面にもファイルにも出さず、標準入力で渡す。

```bash
python3 -I -c 'import json,secrets; print(json.dumps({"HELP_COOKIE_SIGNING_KEY": secrets.token_urlsafe(32)}))' \
  | aws secretsmanager create-secret --name prod/help-gate \
      --description "ONBS-2378 ヘルプページの Cookie の署名用の鍵（prod）。Cloudflare Worker help-gate-prod の SIGNING_KEY と同じ値" \
      --tags Key=ticket,Value=ONBS-2378 --secret-string file:///dev/stdin --query Name --output text
```

**manage-api のリリース（手順 3）より前に作る。** `mngV1HelpSession-prod` は鍵を Lambda の起動時に読むため、鍵が無いと起動で落ちる。

## 2. Worker（prod）を置き、鍵を入れる

manage-api の `cloudflare/help-gate`（README の手順）。ルートは `help.onboarding-app.io/*` だが、DNS が Cloudflare を向くまでは Worker に通信が届かない。

```bash
cd cloudflare/help-gate
export CLOUDFLARE_API_TOKEN=...   # キーチェーン cloudflare-onbs-2378（12/4 失効。過ぎていたら作り直す）
npx wrangler@4.161.0 deploy --env prod
aws secretsmanager get-secret-value --secret-id prod/help-gate --query SecretString --output text \
  | python3 -I -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)["HELP_COOKIE_SIGNING_KEY"])' \
  | npx wrangler@4.161.0 secret put SIGNING_KEY --env prod
```

## 3〜4. manage-api → manage-web の順にリリースする

CLAUDE.md の「PR・リリース運用」に従う（release → main / master、タグ、Slack #onboarding-general への投稿）。manage-web の中継ページが manage-api の `POST /v1/help-session` を呼ぶので、API を先に出す。

リリース後、DNS を切り替える前に確かめる。

- 本番の管理画面にログインした状態で `https://manage.onboarding-app.io/help-auth?return=https%3A%2F%2Fhelp.onboarding-app.io%2Ffaq` を開く
- `onb_help` の Cookie（`.onboarding-app.io`・HttpOnly・Secure・Lax）が付き、`help.onboarding-app.io/faq` が開く（まだ Super へ直接つながっているので、Cookie が無くても開く）

## 5. DNS を Cloudflare へ切り替える

### 5-1. 前日まで: TTL を下げる

Route53 の `help.onboarding-app.io`（CNAME `cname.super.so`、TTL 300）を TTL 60 にする。戻すときに早く効かせるため。

### 5-2. Cloudflare にレコードを作る

`help` CNAME → `cname.super.so`、プロキシ有効。Route53 がまだ Super を向いているので、このあいだ利用者への影響は無い。

### 5-3. 証明書の扱い

dev では、Route53 を Cloudflare へ向けてから証明書が発行されるまで**約 10 分、TLS が通らなかった**。本番で同じ時間ヘルプが開けなくなるのを避けたい。

- 先に、Cloudflare の SSL/TLS → Edge Certificates で `help.onboarding-app.io` の証明書の状態を見る。発行待ちで TXT の検証レコードが示されていれば、Route53 に TXT を入れて先に発行させ、Active になってから 5-4 へ進む
- 先に発行できない場合は、利用の少ない時間帯（夜間）に切り替え、約 10 分の間ヘルプが開けないことを許容する

### 5-4. Route53 を切り替える

`help` CNAME → `help.onboarding-app.io.cdn.cloudflare.net`。

### 5-5. 切り替え直後の確認

- Super のドメインの状態（Super MCP の `get_domain_status`）が READY のままか
- `curl -sI https://help.onboarding-app.io/` が Worker の 302（`Location: https://manage.onboarding-app.io/help-auth?return=…`）を返すか
- `/.well-known/acme-challenge/test` が Worker を通らずに Super へ届くか（Super の 404 が返る）

## 6. 本番で経路を通す

dev 用の `docs/testing/scripts/onbs-2378-help-gate-check.mjs` と同じ 4 経路を本番の一般ユーザーで通す。

1. 未ログインでヘルプを開く → ログイン画面 → ログイン → 元のヘルプのページ
2. Cookie が有効 → 管理画面を経由せずに表示
3. ログイン済みで Cookie だけ無い → ログイン画面を出さずに戻る
4. 戻り先がヘルプ以外 → 外へ飛ばない

あわせて、Slack のリンクから開けること（ログイン済みのブラウザ）と、ログインしていないブラウザでは中身が見えないことを確かめる。

## 戻し方

**Route53 の `help` を `cname.super.so` に戻せば、ヘルプは元どおり誰でも見られる状態に戻る**（TTL 60 なら 1 分ほど）。Worker・manage-api・manage-web はそのままでよい（中継ページへ送られる人がいなくなるだけ）。

## 7. 検証用の設定を片付ける

| 対象 | 片付け方 |
| --- | --- |
| Super のカスタムドメイン `help-stg.onboarding-app.io` | Super MCP の `remove_domain` |
| Cloudflare の `help-stg` レコード | API または画面で削除 |
| Route53 の `help-stg` CNAME | 削除 |
| Worker `help-gate-dev` | 残す（本移行 ONBS-2379 まで dev の確認に使う）か、上の 3 つと合わせて消す |
| Cloudflare API トークン（`onbs-2378-help-gating`） | 失効（12/4 に自動で失効） |
| Route53 の `help` の TTL | 300 に戻す |

## 実施結果（2026-11-30）

- 1〜4 は手順どおり。manage-api 5.120.0・manage-web 7.120.0
- 5: 証明書は先に発行できず（トークンに SSL の権限がない）、夜間に切り替えた。**20:53〜21:00 の約 7 分、ヘルプが開けなかった**
- 6: 本番の一般ユーザーで `ENV=prod node docs/testing/scripts/onbs-2378-help-gate-check.mjs` を通し、10/10 件 OK

### 想定と違ったこと

- **Super のドメイン一覧は、最後に足したドメインしか返さない。** `help-stg` を足したあとは `help.onboarding-app.io` が一覧から消えて見えたが、外れてはいなかった。`help-stg` を外すと READY で見えた
- **Super の既定ドメインのリダイレクト（`redirectSubdomain`）が効かない。** 既定ドメイン `regional-hare.super.site` がヘルプの中身をそのまま返し、Worker を素通りできた。サイトの再公開でも直らなかった
  - 既定ドメインをランダムな名前に変えた（名前は Super の管理画面で確かめる。知られないことが守りなので、ここには書かない）
  - ただし旧ドメインは、Super の配信（Vercel）のキャッシュから中身を返し続けている（キャッシュの経過時間が増え続けるだけで、待っても消えない。クエリを付けても同じキャッシュが返る）。Super のサポートに消してもらう
  - **12/1 14:26 に解決。** Super のサポート（チャット）経由でエンジニアリングチームが対応し、旧ドメインは 404、新しい既定ドメインは `help.onboarding-app.io` へ 308 でリダイレクトするようになった
