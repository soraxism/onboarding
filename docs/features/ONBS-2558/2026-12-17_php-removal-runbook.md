# ONBS-2558 onb-dev から PHP を取り除く（2026-12-17 実施）

PHP の脆弱性がまた出たのを受けて、社内で唯一 PHP が動いていた onb-dev（デモ環境）から PHP を外した。
デモのページは、PHP が返していた HTML をそのまま静的なファイルに書き出して置き換えたので、URL も中身も変わらない。

## 外してよいと判断した根拠

- 公開ディレクトリの `.php` は 133 本で、すべて `/demo/` 配下。内訳はページ 72 本と、ヘッダー・フッター・CSP の部品
- PHP がしていたのは、共通のヘッダー・フッターの読み込みと、`?tag=gtm` のときにタグを GTM 経由に切り替えることだけ。DB・外部通信・フォーム処理・cron は無い
- アクセスログ（11/15〜12/17）
  - PHP を通る正常なアクセスは 8,838 件で、すべて BASIC 認証を通った社内の利用。うち E2E テスト用の `e2e` が 8,215 件
  - `?tag=gtm` は 0 件、`.php` を直接指すアクセスも 0 件
- E2E テストと手順書は、ディレクトリの URL（`/demo/e2e/?id=…` など）だけを使っている。`?id=`・`?env=`・`?type=` は JavaScript 側で読んでいる
- PHP があるのは onb-dev だけ。踏み台 2 台・Lambda・リポジトリには無い（使っていない `onboarding-lp` を除く）

## やったこと

1. バックアップを取った（`/root/php-removal-20261217/`）
   - `html-before.tgz`：公開ディレクトリ全体
   - `opt-php-8.3.tgz`：PHP 本体
   - `php.conf`・`php83-fpm.service`：Apache と systemd の設定
2. 公開ディレクトリのコピー（`/var/tmp/onbs2558-build`）で、各ページを PHP CLI で `?tag=gtm` なしの状態で実行し、`.php` と同じ名前の `.html` に書き出した
   - 書き出しで止める条件は致命的なエラーだけにした。未定義の変数の警告は、FPM でも画面に出ずに空文字になっていたため
3. GTM 経由で確かめる用のページを、新しいデモサイトに 1 組作った
   - `/demo/onb-web-refactor/gtm.html` と `/demo/onb-web-refactor/sub_page/gtm.html`
   - 中身は `?tag=gtm` で開いたときの PHP の出力と同じ。ページ間のリンクだけ `?tag=gtm` から `gtm.html` に向け直した
4. 書き出した `.html` を公開ディレクトリに追加した。この時点では `.php` が残っていて、Apache は `index.php` を優先するので、表示は変わらない
5. `.html` を直接開き、作業前の配信内容と比べた（下記）
6. 公開ディレクトリの `.php` をすべて消し、`/etc/httpd/conf.d/php.conf` を外して `httpd -t` のあと reload した
7. `php83-fpm` を停止・無効化し、ユニットファイル、`/usr/local/bin/php`、`/opt/php-8.3` を消した

`index.html` を先に置いてから `.php` を消したので、ページが開けなくなる時間は無かった。

## 確認の結果

| 確認 | 結果 |
|---|---|
| 作業前に正常に表示されていた 62 ページ | 書き出した HTML が作業前の配信内容と **バイト単位で一致**。切り替え後のディレクトリの URL でも一致 |
| 作業前から 500 エラーだった 10 ページ | 9 ページは表示されるようになった（下記）。`/demo/sub_page/` は 403（元は中身が空の 500） |
| GTM 用のページ | `?tag=gtm` で開いた PHP の出力と、リンク以外は一致。ブラウザで `gtm.js` の読み込みと `STANDSUnit` の生成を確認 |
| 新旧のデモサイト（`onb-web-refactor/` と `?type=new`、それぞれの `sub_page/`） | ブラウザで 200、`STANDSUnit` が生成され、JavaScript のエラーなし |
| `.php` の URL（`/demo/e2e/index.php` など） | 404。PHP のコードは外から見えない |
| サーバー | `php` コマンド・`php-fpm` のプロセス・ソケット・`/opt/php-8.3` すべて無し。httpd は active |

E2E テストの一式は流していない。E2E が開くページの HTML は作業前とバイト単位で同じで、読み込む JavaScript などのファイルにも手を入れていないため、結果は変わらない。

### 作業前から 500 だったページ

`dev`・`fujisawa`・`suzuki`・`tanikawa`・`watanabe` のヘッダーは、CSP の部品を `../common_php/csp.php` で読み込んでいる。
`sub_page/` などの一段深いページから呼ばれると、この部品が見つからずに 500 エラーになっていた。

書き出しのときだけ部品が見えるようにして、本来の表示で書き出した。対象は次の 9 ページ。

- `dev/sub_page/`
- `fujisawa/sub_page/`
- `suzuki/sub_page/`
- `suzuki/ONBS-981-test/`
- `suzuki/web_notification_test/`
- `tanikawa/sub_page/`
- `watanabe/sub_page/`
- `watanabe/sub_page_2/`
- `watanabe/frame/`

`/demo/sub_page/` は親のディレクトリに `header.php` が無く、もともと中身を返していなかったので書き出していない。

## 残っているもの

- `/var/www/api/` と `/var/www/html.bk_20250411/` に `.php` が残っている。どのサイトからも公開されていない
- `/var/log/php-fpm/`・`/var/lib/php/` は残してある
- バックアップは `/root/php-removal-20261217/` に残してある。ディスクは 8GB で、空きは約 1.7GB

## 戻すとき

```bash
B=/root/php-removal-20261217
sudo tar xzf $B/opt-php-8.3.tgz -C /opt
sudo ln -s /opt/php-8.3/bin/php /usr/local/bin/php
sudo cp $B/php83-fpm.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now php83-fpm
sudo cp $B/php.conf /etc/httpd/conf.d/ && sudo httpd -t && sudo systemctl reload httpd
# .php を戻す（書き出した .html は残しても index.php が優先される）
sudo tar xzf $B/html-before.tgz -C /home/ftpuser --wildcards '*.php'
```

## これからデモのページを足すとき

PHP はもう動かない。`header.php` を読み込む形の新しいページは作れないので、HTML に直接書く。
GTM 経由で確かめたいときは `/demo/onb-web-refactor/gtm.html` を使う。
