# デプロイ用の AWS 認証をリポジトリごとの専用ユーザーへ切り替えた

GitHub Actions のデプロイは、2026-12-17 まで空さんの個人 IAM ユーザー `takehiko_sora`（管理者）のキーで動いていた。
組織のシークレット `DEPLOYER_AWS_ACCESS_KEY_ID` / `DEPLOYER_AWS_SECRET_ACCESS_KEY` にこのキーが入っていて、4 リポジトリが使っていた。
2026-12-17 に、4 リポジトリとも、専用ユーザーへ切り替えた。ユーザーには、そのリポジトリのデプロイに要る権限だけを付けている。
manage-web は ONBS-2539、残り 3 つは ONBS-2557 で対応している。

## どのリポジトリがどのユーザーで動くか

リポジトリのシークレットに組織のシークレットと同じ名前で置いたので、workflow は変えていない。
GitHub はリポジトリのシークレットを組織のシークレットより優先する。

| リポジトリ | IAM ユーザー | ポリシー |
|---|---|---|
| onboarding-manage-web | `manage_web_deployer` | `CustomMngWebDeploy` |
| Onboarding-API | `onboarding_api_deployer` | `CustomOnbApiDeploy` |
| Onboarding-AI-Server | `ai_server_deployer` | `CustomAiServerDeploy` |
| Onboarding-Manage-API | `manage_api_deployer` | `CustomMngApiDeploy`、`CustomMngApiDeployResources` |

ポリシーの JSON は [policies/](policies/) に置いた。
Manage-API は 1 本では管理ポリシーの上限（6,144 文字）に収まらないので、2 本に分けた。
1 本目にスタック・Lambda・API Gateway、2 本目に IAM ロール・DynamoDB・CloudTrail・S3・EventBridge・アラーム・WAF の権限を入れた。

## 権限の絞り方

ポリシーは、各スタックに今あるリソースの名前で絞っている。
Lambda は関数名の接頭辞（`mngV1*` など）、API Gateway は API の ID、IAM はロール名で指定した。
Serverless のデプロイでは CloudFormation が呼び出し元のキーでリソースを作り変えるので、CloudFormation が触るリソースにも権限が要る。

そのため、テンプレートに新しい種類のリソースや、接頭辞の違う関数・新しい API を足すと、デプロイが `AccessDenied` で止まり、スタックはロールバックする。
そうなったら、CloudFormation のスタックのイベントにあるエラーから足りない操作と対象を読み、ポリシーに新しい版を作って足す。
dev のデプロイで先に止まるので、本番へ出る前に気づける。
ポリシーを変えたら、[policies/](policies/) の控えも直す。

Manage-API のユーザーは、`onboarding-csv-export-*` と `onboarding-security-monitor-*` のロールを作り変えて Lambda に渡せる。
テンプレートの中にこれらのロールがあるためで、外すとデプロイできない。
デプロイできれば、どのみちデータに触れる関数を出せるので、この権限は受け入れている。

## dev と本番で通ることの確かめ方

Serverless は中身に変更がないと「No changes to deploy」で何もしない。
空のコミットでは読み取りしか通らないので、レイヤーと関数に中身のない変更を入れて develop へ push し、実際に更新させた。
デプロイが通ったことと、CloudTrail の実行者が専用ユーザーになっていて `AccessDenied` がないことを確かめてから、変更を revert した。

| リポジトリ | dev の結果 |
|---|---|
| onboarding-manage-web | 通った（CloudFront のキャッシュ削除の実行者を確認） |
| Onboarding-API | 通った。関数・レイヤー・API Gateway のデプロイを更新 |
| Onboarding-AI-Server | 通った。関数・レイヤーを更新 |
| Onboarding-Manage-API | 通った。6 サービスとも関数・レイヤーを更新 |

Manage-API は、キーを入れる前に IAM のシミュレーターでも確かめた。
2026-12-16 の dev のデプロイで CloudTrail に残った操作と対象を、新しいユーザーに当てて、すべて許可されることを見た。

本番は、次のリリースを待たずに IAM のシミュレーターで確かめた。
各リポジトリの直近の本番デプロイは旧キーで動いているので、その時間帯の CloudTrail から GitHub の runner と CloudFormation が呼んだ操作と対象を集め、新しいユーザーに当てた。
S3 へのファイルの書き込みと PassRole は CloudTrail の管理イベントに残らないので、本番のバケットと関数のロールから手で足した。

| リポジトリ | 当てた本番デプロイ | 結果 |
|---|---|---|
| onboarding-manage-web | 2026-12-17 | 3 件すべて許可 |
| Onboarding-API | 2026-10-30 | 114 件すべて許可 |
| Onboarding-AI-Server | 2026-10-29 | 69 件すべて許可 |
| Onboarding-Manage-API | 2026-12-16 | 1,065 件すべて許可 |

AI-Server の時間帯には Manage-API と Onboarding-API の本番デプロイも走っていたので、AI-Server のリソースと共通の操作だけに絞った。
KMS の復号は、Lambda 用の AWS 管理キーのキーポリシーで許可されるので、IAM ポリシーには入れていない。本番の関数も同じキーを使っている。
前回の本番デプロイで呼ばれなかった操作は、この方法では確かめられない。同じテンプレートを dev の実際のデプロイで通しているので、漏れは少ないとみている。
本番のデプロイが `AccessDenied` で止まったら、そのリポジトリのシークレットを消せば、組織のシークレットの旧キーに戻る。

## 残っている作業

ONBS-2564 で行う。

- 4 リポジトリとも、切り替えたあとの本番のデプロイが 1 回通るのを待つ。それまでは戻し先として組織のシークレットを残す
  - onboarding-manage-web は 2026-12-18 の 7.140.0 で通った。CloudFront のキャッシュ削除の実行者が `manage_web_deployer` になっていた
  - Onboarding-API・Onboarding-AI-Server・Onboarding-Manage-API は、まだ本番のデプロイがない
- 組織の設定画面で、このシークレットを使えるリポジトリの一覧を空さんが見て、ほかに使っているものがなければ消す
- そのあと、`takehiko_sora` のアクセスキーを失効させるか作り直すかを決める
- AWS の日毎のコスト予算の閾値（$150）の見直しは、ここまで終わってから空さんが検討する
