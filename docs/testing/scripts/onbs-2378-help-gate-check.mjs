// ONBS-2378: ヘルプページの Cookie 検証の経路を通す。dev は help-stg × dev-manage、prod は help × manage
//
//   node docs/testing/scripts/onbs-2378-help-gate-check.mjs            # dev
//   ENV=prod node docs/testing/scripts/onbs-2378-help-gate-check.mjs   # prod（一般ユーザーで通す）
//
// 1. 未ログインでヘルプを開く → 中継ページ → ログイン画面 → ログイン → 元のヘルプのページ
// 2. Cookie が有効 → 管理画面を経由せずにそのまま表示
// 3. ログイン済みで Cookie だけ無い → ログイン画面を出さずに元のヘルプのページへ戻る
// 4. 戻り先がヘルプ以外 → 外へ飛ばずにログイン後の画面へ
import path from 'node:path'
import fs from 'node:fs'
import { ARTIFACT_DIR, loadCredentials } from './lib/env.mjs'
import { launchBrowser, loginToManage, shoot } from './lib/manage.mjs'

const ENV = process.env.ENV === 'prod' ? 'prod' : 'dev'
const HELP = ENV === 'prod' ? 'https://help.onboarding-app.io' : 'https://help-stg.onboarding-app.io'
const COOKIE_NAME = ENV === 'prod' ? 'onb_help' : 'onb_help_dev'
const HELP_HOST_PREFIX = new URL(HELP).host
const RETURN_KEY = 'help_return_url'

const timer = setTimeout(() => {
  console.error('タイムアウト')
  process.exit(2)
}, 180000)

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
const dir = path.join(ARTIFACT_DIR, `${stamp}_onbs-2378-${ENV}`)
fs.mkdirSync(dir, { recursive: true })

const { manage } = loadCredentials(ENV)
const { browser, context } = await launchBrowser({ credentials: manage })
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'OK  ' : 'NG  '} ${name}${detail ? ` — ${detail}` : ''}`)
}

/** ページが辿ったトップレベルの URL（ホスト＋パス。クエリは残さない） */
const trackNavigations = (page) => {
  const visited = []
  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return
    const url = new URL(frame.url())
    visited.push(`${url.host}${url.pathname}`)
  })
  return visited
}

const helpCookie = async () => (await context.cookies(HELP)).find((c) => c.name === COOKIE_NAME)

try {
  // 1. 未ログイン → ログイン → 元のヘルプ
  {
    const page = await context.newPage()
    const visited = trackNavigations(page)
    await page.goto(`${HELP}/faq`, { waitUntil: 'domcontentloaded' })
    await page.waitForURL((url) => url.pathname.startsWith('/login'), { timeout: 30000 })
    // 戻り先は { url, savedAt } の JSON で預ける（15 分の期限つき）
    const raw = await page.evaluate((key) => sessionStorage.getItem(key), RETURN_KEY)
    const saved = raw ? JSON.parse(raw).url : null
    check('1-1 未ログインはログイン画面へ送られ、戻り先を預けている', saved === `${HELP}/faq`)
    check('1-2 中継ページを経由している', visited.some((v) => v.endsWith('/help-auth')))

    await loginToManage(page, manage)
    await page.waitForURL((url) => url.origin === HELP, { timeout: 30000 })
    await page.waitForLoadState('domcontentloaded')
    check('1-3 ログインすると元のヘルプのページが開く', new URL(page.url()).pathname === '/faq', await page.title())
    const cookie = await helpCookie()
    check(
      '1-4 Cookie が付いている（.onboarding-app.io・HttpOnly・Secure・Lax）',
      !!cookie && cookie.domain === '.onboarding-app.io' && cookie.httpOnly && cookie.secure && cookie.sameSite === 'Lax'
    )
    await shoot(page, dir, '1_after_login')
    await page.close()

    const manageTab = await context.newPage()
    await manageTab.goto(new URL('/dashboard', manage.url).href, { waitUntil: 'domcontentloaded' })
    const left = await manageTab.evaluate((key) => sessionStorage.getItem(key), RETURN_KEY)
    check('1-5 別のタブには戻り先が残らない', left === null)
    await manageTab.close()
  }

  // 2. Cookie が有効 → そのまま
  {
    const page = await context.newPage()
    const visited = trackNavigations(page)
    const res = await page.goto(`${HELP}/tips`, { waitUntil: 'domcontentloaded' })
    check(
      '2-1 Cookie が有効なら管理画面を経由せずに表示する',
      res?.status() === 200 && visited.every((v) => v.startsWith(HELP_HOST_PREFIX)),
      `${res?.status()} ${visited.join(' → ')}`
    )
    await page.close()
  }

  // 3. ログイン済みで Cookie だけ無い → ログイン画面を出さずに戻る
  {
    await context.clearCookies({ name: COOKIE_NAME })
    const page = await context.newPage()
    const visited = trackNavigations(page)
    const documentLoads = []
    const issued = []
    page.on('request', (req) => {
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
        documentLoads.push(new URL(req.url()).host + new URL(req.url()).pathname)
      }
      if (req.method() === 'POST' && req.url().endsWith('/help-session')) issued.push(req.url())
    })
    await page.goto(`${HELP}/tips`, { waitUntil: 'domcontentloaded' })
    await page.waitForURL((url) => url.origin === HELP && url.pathname === '/tips', { timeout: 30000 })
    check('3-0 Cookie の発行は 1 回だけ', issued.length === 1, `POST ${issued.length} 回 / 文書の読み込み ${documentLoads.join(' → ')}`)
    check(
      '3-1 中継ページで Cookie を発行し直して戻り、ログイン画面は出ない',
      visited.some((v) => v.endsWith('/help-auth')) && !visited.some((v) => v.endsWith('/login')),
      visited.join(' → ')
    )
    check('3-2 Cookie が付き直している', !!(await helpCookie()))
    await page.close()
  }

  // 4. 戻り先がヘルプ以外 → 飛ばない
  {
    const page = await context.newPage()
    await page.goto(new URL('/help-auth?return=https://evil.example.com/', manage.url).href, {
      waitUntil: 'domcontentloaded',
    })
    await page.waitForURL((url) => !url.pathname.startsWith('/help-auth'), { timeout: 30000 })
    const url = new URL(page.url())
    check('4-1 ヘルプ以外の戻り先へは飛ばず、管理画面にとどまる', url.origin === new URL(manage.url).origin, url.pathname)
    await page.close()
  }
} catch (error) {
  console.error(error)
  results.push({ name: '例外', ok: false })
} finally {
  await browser.close()
  clearTimeout(timer)
}

const ng = results.filter((r) => !r.ok).length
console.log(`\n${results.length - ng}/${results.length} 件 OK（スクリーンショット: ${path.relative(process.cwd(), dir)}）`)
process.exit(ng ? 1 : 0)
