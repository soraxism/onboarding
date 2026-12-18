/**
 * ONBS-2503 の確認: ガイドのメインメニューの「レポート」（旧レポート）が、システム管理者にだけ出ること。
 * 項目番号は docs/features/ONBS-2503/2026-12-18_test-checklist.md。メニューを見るだけで、データは作らない。
 *
 *   node docs/testing/scripts/onbs-2503-report-menu.mjs [--env prod]          # 一般ユーザー（自動でログイン）
 *   node docs/testing/scripts/onbs-2503-report-menu.mjs [--env prod] --admin  # システム管理者
 *
 * システム管理者は credentials.local.md の「管理画面（{env}）」の節でログインし、二要素認証のコードは人にもらう。
 * コードは --tfa-file のファイル（1 行）に書いてもらい、書かれるまで待つ。
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadCredentials, ARTIFACT_DIR, TESTING_DIR } from './lib/env.mjs'
import { getEnv, launchBrowser, loginToManage, switchToProduct } from './lib/manage.mjs'

setTimeout(() => {
  console.error('タイムアウト')
  process.exit(2)
}, 720000)

const envKey = process.argv.includes('--env') ? process.argv[process.argv.indexOf('--env') + 1] : 'dev'
const asAdmin = process.argv.includes('--admin')
const env = getEnv(envKey)
const credentials = loadCredentials(envKey)
const product = env.products.next

// ガイドのメインメニューに、誰にでも出る項目（この順で並ぶ）
const COMMON_ITEMS = ['ダッシュボード', '施策一覧', 'アクティブ', '下書き', 'アーカイブ', 'カスタムイベント', '通知ルール', '通知ログ', 'ステップエラー']

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
const outDir = path.join(ARTIFACT_DIR, `${stamp}_onbs-2503-${envKey}-${asAdmin ? 'admin' : 'user'}`)
fs.mkdirSync(outDir, { recursive: true })
const results = []
const record = (id, ok, detail) => {
  results.push({ id, ok, detail })
  console.log(`  ${ok ? 'OK ' : 'NG '} ${id} — ${detail}`)
}

const tfaFile = process.argv.includes('--tfa-file') ? process.argv[process.argv.indexOf('--tfa-file') + 1] : null

/** credentials.local.md の「管理画面（{env}）」の節（システム管理者）のログイン ID・PW。値は表示しない */
const adminLogin = () => {
  const text = fs.readFileSync(path.join(TESTING_DIR, 'credentials.local.md'), 'utf-8')
  const section = text.split(/^## /m).find((s) => s.startsWith(`管理画面（${envKey}）`))
  const value = (label) => section?.split('\n').find((l) => l.startsWith('|') && l.includes(label))?.split('|')[2]?.trim()
  return { ...credentials.manage, loginId: value('ログイン ID'), loginPw: value('ログイン PW') }
}

/** 二要素認証のコードがファイルに書かれるまで待って入れる */
const enterTfaCode = async () => {
  if (!tfaFile) throw new Error('--tfa-file が無い')
  console.log('  二要素認証のコードを待っています')
  const deadline = Date.now() + 600000
  let code = ''
  while (Date.now() < deadline) {
    code = fs.existsSync(tfaFile) ? fs.readFileSync(tfaFile, 'utf-8').trim() : ''
    if (code) break
    await page.waitForTimeout(1000)
  }
  if (!code) throw new Error('二要素認証のコードが届かない')
  const input = page.locator('input:visible').first()
  await input.fill(code)
  fs.rmSync(tfaFile, { force: true })
  await page.waitForTimeout(500)
  const submit = page.locator('button[type="submit"]:visible')
  if (await submit.count()) await submit.first().click()
  else await input.press('Enter')
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30000 })
}

const { browser, context } = await launchBrowser({ credentials: credentials.manage, headless: false })
const page = await context.newPage()
const shoot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) })
const manageUrl = (p) => new URL(p, credentials.manage.url).href

/** ガイドのメインメニューに出ている項目の名前 */
const guideMenuLabels = () =>
  page.locator('.navigation .navigationItems').first().locator('.navigationItem').allInnerTexts()
    .then((texts) => texts.map((t) => t.replace(/\s+/g, ' ').trim()).map((t) => t.replace(/^\S+ /, '')))

try {
  if (asAdmin) {
    // ID・PW のあと二要素認証の画面に移るので、ログインの完了は待たない
    await loginToManage(page, adminLogin()).catch(() => {})
    if (new URL(page.url()).pathname.startsWith('/login')) await enterTfaCode()
  } else {
    await loginToManage(page, credentials.manage)
  }
  await page.goto(manageUrl('/guides'), { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {})
  if (new URL(page.url()).pathname.startsWith('/login')) throw new Error('ログインしていない')
  await switchToProduct(page, product, env.accountName)
  await page.locator('.navigation .navigationItem').first().waitFor({ state: 'visible', timeout: 20000 })
  await page.waitForTimeout(1000)

  const labels = await guideMenuLabels()
  const hasReport = labels.some((l) => l.endsWith('レポート') && !l.includes('イベント') && !l.includes('ガイド'))
  const commonOk = COMMON_ITEMS.every((item) => labels.some((l) => l.endsWith(item)))
  await shoot(asAdmin ? '2_admin-menu' : '1_user-menu')
  if (asAdmin) {
    record('2', hasReport && commonOk, `「レポート」${hasReport ? 'あり' : 'なし'}・誰にでも出る ${COMMON_ITEMS.length} 項目 ${commonOk ? 'すべてあり' : '欠けあり'}（項目 ${labels.length}）`)
    // 3: 押すと旧レポートが開く
    await page.locator('.navigation .navigationItem').filter({ hasText: /^\s*\S*\s*レポート\s*$/ }).first().click()
    await page.waitForURL((url) => url.pathname.startsWith('/report'), { timeout: 20000 }).catch(() => {})
    await page.waitForTimeout(2000)
    await shoot('3_admin-report-opened')
    record('3', new URL(page.url()).pathname.startsWith('/report'), `押したあとの画面 ${new URL(page.url()).pathname}`)
  } else {
    record('1', !hasReport && commonOk, `「レポート」${hasReport ? 'あり' : 'なし'}・誰にでも出る ${COMMON_ITEMS.length} 項目 ${commonOk ? 'すべてあり' : '欠けあり'}（項目 ${labels.length}）`)
  }
} catch (error) {
  await shoot('error').catch(() => {})
  console.error('エラー:', String(error?.message ?? error).slice(0, 300))
} finally {
  const ng = results.filter((r) => !r.ok).length
  console.log(`結果: OK ${results.length - ng} / NG ${ng}（画像 ${outDir}）`)
  await page.close().catch(() => {})
  await browser.close()
  process.exit(0)
}
