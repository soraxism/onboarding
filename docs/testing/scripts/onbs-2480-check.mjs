/**
 * ONBS-2480: 撮影 API の書き戻しを止めた修正を dev で確かめるための操作をする。
 *
 * - 248（新版）に検証用のツアーとヒントを管理画面で作る
 * - ツアーに editor-api で続けて保存する（ステップの追加・カバー画像・ステップの追加を数秒のうちに）
 * - 作った ID と、保存を始めた時刻を出す。S3 のバージョンと撮影 Lambda のログは、このあと手で確かめる
 *
 * エージェント用の Chrome（chrome-agent）のログインを使う。消すのは onbs-2479-cleanup.mjs と同じ手順（アーカイブしてから削除）。
 *
 *   chrome-agent start
 *   node docs/testing/scripts/onbs-2480-check.mjs
 */
import { loadCredentials, loadPlaywright } from './lib/env.mjs'
import { getEnv, applyBasicAuthByHost, openGuideList, buildTourName } from './lib/manage.mjs'

setTimeout(() => { console.error('global timeout'); process.exit(2) }, 18 * 60 * 1000)

// 本番の確認（リリース後）は --env=prod。確認用プロダクトは dev 248 / 本番 392
const ENV = getEnv(process.argv.find((a) => a.startsWith('--env='))?.split('=')[1] ?? 'dev')
const product = ENV.products.next
const c = loadCredentials(ENV.key)
const IMAGE_URL = `https://${ENV.key === 'prod' ? '' : 'dev-'}assets.onboarding-app.io/img/logo_o_glay.svg`

const browser = await loadPlaywright().chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 15000 })
const context = browser.contexts()[0]
await applyBasicAuthByHost(context, c)
const page = await context.newPage()

// 作成メニューから施策を作り、作成 API の応答の ID を返す
const createGuide = async (kind, name, startUrl, apiPath) => {
  await page.getByRole('button', { name: /作成/ }).first().click()
  await page.waitForTimeout(800)
  await page.locator('.listRow').filter({ hasText: kind }).locator('visible=true').first().click()
  await page.waitForTimeout(800)
  // ツアーは「管理画面で作成」のサブメニューが出る。ヒントは出ないことがある
  const adminCreate = page.locator('.listRow').filter({ hasText: '管理画面で作成' }).locator('visible=true').first()
  if (await adminCreate.isVisible().catch(() => false)) {
    await adminCreate.click()
    await page.waitForTimeout(1000)
  }
  const inputs = page.locator('input:visible')
  await inputs.first().waitFor({ state: 'visible', timeout: 15000 })
  await inputs.nth(0).fill(name)
  const urlInput = page.locator('input[placeholder*="https"]:visible').first()
  if (await urlInput.isVisible().catch(() => false)) await urlInput.fill(startUrl)
  const res = page.waitForResponse((r) => r.request().method() === 'POST' && new RegExp(`${apiPath}(\\?|$)`).test(r.url()), { timeout: 30000 })
  await page.getByRole('button', { name: '作成', exact: true }).last().click()
  const id = (await (await res).json()).id
  if (!id) throw new Error(`${kind} の id が取れない`)
  console.log(`作成: ${name} id = ${id}`)
  // 作成直後は管理画面のブラウザでのサムネイル生成が走るので、終わるまで待つ
  await page.waitForTimeout(8000)
  return id
}

try {
  // ログインが切れていたら、人がログインするのを待つ（WAF がヘッドレスのログインを止めるため）
  await page.goto(new URL('/guides', c.manage.url).href, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(4000)
  if (/\/login/.test(new URL(page.url()).pathname)) {
    console.log('ログイン待ち（エージェント用の Chrome でログインしてください）')
    await page.waitForURL((u) => !/\/login/.test(u.pathname) && !/two-factor|tfa|auth/.test(u.pathname), { timeout: 8 * 60 * 1000 })
    await page.waitForFunction(() => !!localStorage.getItem('api_token'), null, { timeout: 60000 })
    console.log('ログインを確認した')
  }
  await openGuideList(page, product, c.manage, ENV.accountName)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(3000)

  const tourId = await createGuide('ツアー', buildTourName('ONBS-2480', '書き戻し'), `${product.demoUrl}&onbs2480=1`, '/tours')

  // ===== ツアーに editor-api で続けて保存する =====
  await openGuideList(page, product, c.manage, ENV.accountName)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(3000)
  const token = await page.evaluate(async ({ productId, manageApi }) => {
    const res = await fetch(`${manageApi}/v1/operation-token`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Onboarding-API-Token': localStorage.getItem('api_token') ?? '' },
      body: JSON.stringify({ product_id: productId, operation_token: '' }),
    })
    return (await res.json()).operation_token
  }, { productId: product.productId, manageApi: ENV.manageApiBase })
  if (!token) throw new Error('operation_token が取れない')
  const api = async (method, path, body) => {
    const out = await page.evaluate(async ({ base, method, path, body, token }) => {
      const res = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'x-onboarding-operation-token': token },
        body: body ? JSON.stringify(body) : undefined,
      })
      return { status: res.status, text: await res.text() }
    }, { base: ENV.editorApiBase, method, path, body, token })
    console.log(`  ${new Date().toISOString()} ${method} ${path} -> ${out.status}`)
    if (out.status >= 400) throw new Error(`${method} ${path} 失敗: ${out.text.slice(0, 200)}`)
    try { return JSON.parse(out.text) } catch { return out.text }
  }
  const tour = await api('GET', `/tours/${tourId}`)
  const goalId = tour.steps_json_src.goals[0].id
  console.log('保存を始めた時刻:', new Date().toISOString())
  // 撮影は保存ごとに走り、数秒かかる。その間に次の保存が入るよう、待たずに続ける
  await api('POST', '/steps', { tour_id: tourId, goal_id: goalId, step_index: 1 })
  await api('PUT', `/tours/${tourId}/intro-cover-image`, { tour_id: String(tourId), cover: IMAGE_URL })
  await api('POST', '/steps', { tour_id: tourId, goal_id: goalId, step_index: 2 })
  console.log('保存を終えた時刻:', new Date().toISOString())

  // ===== ヒントを作る（作成時に撮影 API がヒントを撮る）=====
  await openGuideList(page, product, c.manage, ENV.accountName)
  const hintId = await createGuide('ヒント', buildTourName('ONBS-2480', 'ヒントの撮影'), `${product.demoUrl}&onbs2480=1`, '/hints')
  console.log('ヒントを作った時刻:', new Date().toISOString())

  console.log(JSON.stringify({ tourId, hintId }))
} catch (e) {
  console.log('ERROR', e.message)
} finally {
  await page.close().catch(() => {})
  await browser.close().catch(() => {})
  process.exit(0)
}
