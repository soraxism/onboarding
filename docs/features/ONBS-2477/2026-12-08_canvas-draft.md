# ONBS-2477 セキュリティ通知の対応マニュアル（Slack canvas）に足す文案

#manage-api-security-alert-prod の canvas「セキュリティ通知の対応マニュアル」に、CSV の依頼数の通知の節を足すための文案。2026-12-08 に空さんが了承した。2026-12-09 に、削除の機能を足したのに合わせて、2-8 の調べ方の 2 と対応の 3 を直した（S3 の CSV を人が消せなくなったため、記録に削除済みの印を付けて取れなくする手順にした。空さん了承）。1 日の上限 50 回は 2026-12-08 に空さんが了承した。canvas へは本番リリースのときに反映する。

## 1. 「1-2. 通知の一覧」の「アプリのログから数える通知」の末尾に足す

```
* **管理画面 CSV 作成の依頼数の上限**: 同じ利用者からの CSV の作成の依頼が、1 日に 50 回を超えた。依頼は止めずに通知だけする。→ 2-8
```

## 2. 「2-7」のあとに足す

```
### 2-8. 管理画面 CSV 作成の依頼数の上限

* 何が起きたか: 同じ利用者からの CSV の作成の依頼（`POST /v1/report/csv-exports`）が、日本時間の 1 日に 50 回を超えた。依頼は止めていないので、CSV は作られ、本人が管理画面から取れる状態になっている。CSV には利用者の ID などの個人情報が入る。
* 調べ方
    1. 誰が、どのプロダクトの CSV を、何件頼んだか（`/aws/lambda/mngV1ReportCsvExports-prod`）
        filter message = "[AUDIT][REQUEST]"
        | stats count(*) by user_id, body.product_id, body.type
    2. そのうち何件をダウンロードしたか（`/aws/lambda/mngV1ReportCsvExportsDownloadUrl-prod`）。ダウンロードしていなければ、まだ持ち出されていない。DynamoDB `csv_export_jobs_prod` の記録の `downloaded_at`（URL を初めて出した時刻）でも見られる。利用者が自分で消した CSV は `/aws/lambda/mngV1ReportCsvExportsExportId-prod` の `[CSV_EXPORT] deleted` に残る。
        filter message = "[AUDIT][REQUEST]" and user_id = "<1 で見た user_id>"
        | stats count(*) by body.product_id
    3. どの利用者か（DB）。システム管理者か、二要素認証を使っているか。名前は管理画面で確かめる。
        SELECT id, is_system_admin, mfa_type FROM users WHERE id = <1 で見た user_id>;
    4. 送信元（WAF のログ。パスは `/v1/report/csv-exports$`）。国、IP、User-Agent を見る。
    5. 直前に、その利用者で 2-1・2-2・2-7 の通知や、見慣れないログイン（`/aws/lambda/mngV1Auth-prod` の監査ログ）がないか。
* 判断と対応
    * 国内の IP で、ふだん使っているプロダクトの CSV を期間を変えながら頼んでいるだけなら、正規の利用。対応しない。月初の集計などで増えることがある。
    * 次のどれかがあれば、乗っ取りとして扱う。
        * 海外の IP や見慣れない User-Agent からの依頼
        * ふだん触らないプロダクトの CSV の依頼
        * 直前の 2-1・2-2・2-7 の通知
        * 業務時間外のまとまった依頼
    * 乗っ取りとして扱うときは、次の順に進める。
        1. その利用者のトークンをすぐに消す（1-3 の「ログイン状態を手で切る」）。
        2. その利用者のパスワードを使えなくする（1-3 の「パスワードを使えなくする」）。
        3. まだダウンロードされていない CSV を取れなくする。DynamoDB `csv_export_jobs_prod` をその user_id で引き、`downloaded_at` の無い記録に、削除済みの印（API が付けるのと同じ形）を付ける。印が付くとダウンロードの API は取れないと返し（404）、S3 のファイルは専用のロールしか読めないので、取る手段がなくなる。ファイルは 7 日で自動で消える。S3 の CSV は人が消せない（`aws s3 rm` は拒否される）。取られたかどうかは CloudTrail `onboarding-csv-download-prod` の `GetObject` で見る（まだ試していない）。
            # その利用者の記録を一覧する（<user_id> を置き換える）
            aws dynamodb query --region ap-northeast-1 --table-name csv_export_jobs_prod \
              --key-condition-expression 'user_id = :u' \
              --expression-attribute-values '{":u":{"S":"<user_id>"}}' \
              --projection-expression 'export_id, product_id, #s, requested_at, downloaded_at' \
              --expression-attribute-names '{"#s":"status"}'
            # downloaded_at の無い記録 1 件ずつに印を付ける（<user_id>・<export_id>・<いまの日本時間。例 2026-12-09T18:00:00+09:00> を置き換える）
            aws dynamodb update-item --region ap-northeast-1 --table-name csv_export_jobs_prod \
              --key '{"user_id":{"S":"<user_id>"},"export_id":{"S":"<export_id>"}}' \
              --update-expression 'SET #s = :deleted, deleted_at = :now REMOVE s3_key' \
              --condition-expression 'attribute_exists(export_id)' \
              --expression-attribute-names '{"#s":"status"}' \
              --expression-attribute-values '{":deleted":{"S":"deleted"},":now":{"S":"<いまの日本時間>"}}'
        4. ダウンロードされた CSV について、どのプロダクトの・どの期間の・何件かを 2 の監査ログで洗い出す。個人情報が持ち出された可能性があるので、#不正アクセス関連 に報告する。
        5. そのうえで本人に連絡する。
    * トークンを消す・パスワードを使えなくする・CSV を消す・本人に連絡するのは、実行の前に空・文へ知らせて判断してもらう。
```

CloudWatch Alarm の名前は `[PROD] 管理画面 CSV 作成の依頼数の上限`（dev は `[DEV] ...`）にし、1-2 の通知名とそろえる。
