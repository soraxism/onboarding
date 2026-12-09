// dev の管理画面に、credentials.local.md の一般ユーザー（二要素認証なし）で chrome-agent からログインする。
// ログインが切れたら、人に頼まずにこれを流し直す。人に頼むのは、システム管理者でないと確かめられない項目の
// 二要素認証のコードだけ。
//
//   chrome-agent start            # サンドボックスの外で
//   node docs/testing/scripts/login-dev-manage.mjs
//
// ヘッドレスの Chrome は dev の WAF（Bot Control）にログインの API を 403 で止められるので、chrome-agent につなぐ。
// ID・パスワード・トークンは出さない。結果はログインできたかとパスだけを出す。
import { loginToManage, applyBasicAuthByHost, isLoggedIn } from './lib/manage.mjs'
import { loadCredentials, loadPlaywright } from './lib/env.mjs'

setTimeout(() => {
  console.log('TIMEOUT')
  process.exit(2)
}, 120000)

const cred = loadCredentials('dev')
const { chromium } = loadPlaywright()
const browser = await chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 15000 })
const context = browser.contexts()[0]
await applyBasicAuthByHost(context, cred)
const page = context.pages().find((p) => p.url().includes('dev-manage')) || (await context.newPage())
let code = 0
try {
  // ログインが残っていれば、ログイン画面はダッシュボードへ移る。そのときは入れ直さない
  await page.goto(new URL('/dashboard', cred.manage.url).href, { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => {})
  if (!page.url().includes('/login')) {
    console.log('already_logged_in path=', new URL(page.url()).pathname)
    await context.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {})
    await browser.close()
    process.exit(0)
  }
  await loginToManage(page, cred.manage)
  await page.waitForTimeout(3000)
  console.log('logged_in=', isLoggedIn(page), 'path=', new URL(page.url()).pathname)
} catch (e) {
  console.log('LOGIN_FAILED', e.name, String(e.message).split('\n')[0].slice(0, 120), 'path=', new URL(page.url()).pathname)
  // ログインのボタンが読み込み中のまま /login に残るのは、dev の DB が止まっているときに多い
  console.log('HINT: dev の DB（onboarding-dev-cluster-2）が止まっていないかを確かめる。止まっていたら起動して流し直す')
  code = 1
}
await context.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {})
await browser.close()
process.exit(code)
