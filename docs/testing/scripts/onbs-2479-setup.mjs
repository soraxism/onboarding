/**
 * ONBS-2479: サムネイル用ビルドの確認に使う検証用ツアーを 248（新版）に作る。
 *
 * - エージェント用の Chrome（chrome-agent）につなぎ、dev の管理画面のログイン画面を開いて、
 *   人がログインするのを待つ（WAF がヘッドレスのログインを止めるため）
 * - ログインできたら、ツアーを「管理画面で作成」で作り、editor-api で
 *   先頭ステップに画像・アンケート（ラジオ・NPS・自由記述）のブロックを、イントロにカバー画像を足す
 * - 公開して、デモサイトで本物の表示と見比べられるようにする。
 *   既存の公開ツアーと取り合わないよう、開始 URL にクエリを足して棲み分ける
 *
 *   chrome-agent start   # 先に起動しておく
 *   node docs/testing/scripts/onbs-2479-setup.mjs [--tour=<既存のID>]
 */
import { loadCredentials, loadPlaywright } from './lib/env.mjs'
import { getEnv, applyBasicAuthByHost, openGuideList, buildTourName } from './lib/manage.mjs'
import { publishTour } from './onbs-1991/lib.mjs'

setTimeout(() => { console.error('global timeout'); process.exit(2) }, 20 * 60 * 1000)

const ENV = getEnv('dev')
const product = ENV.products.next
const c = loadCredentials('dev')
const START_URL = `${product.demoUrl}&onbs2479=1`
const IMAGE_URL = 'https://dev-assets.onboarding-app.io/img/logo_o_glay.svg'
const existingTourId = process.argv.find((a) => a.startsWith('--tour='))?.split('=')[1]

const { chromium } = loadPlaywright()
const browser = await chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 15000 })
const context = browser.contexts()[0]
await applyBasicAuthByHost(context, c)
const page = await context.newPage()
// 失敗したリクエストは理由ごと出す（fetch の Failed to fetch だけでは原因が分からない）
page.on('requestfailed', (r) => /api\.onboarding/.test(r.url()) && console.log('  requestfailed', r.method(), r.url().split('?')[0], r.failure()?.errorText))

try {
  // ===== 1. ログインを待つ =====
  await page.goto(new URL('/login/', c.manage.url).href, { waitUntil: 'domcontentloaded' })
  console.log('ログイン待ち（エージェント用の Chrome でログインしてください）')
  await page.waitForURL((u) => !/\/login/.test(u.pathname) && !/two-factor|tfa|auth/.test(u.pathname), { timeout: 10 * 60 * 1000 })
  await page.waitForFunction(() => !!localStorage.getItem('api_token'), null, { timeout: 60000 })
  console.log('ログインを確認した')

  await openGuideList(page, product, c.manage, ENV.accountName)

  // ===== 2. ツアーを作る =====
  let tourId = existingTourId ? Number(existingTourId) : null
  const name = buildTourName('ONBS-2479', '画像とアンケート')
  if (!tourId) {
    await page.getByRole('button', { name: /作成/ }).first().click()
    await page.waitForTimeout(800)
    await page.locator('.listRow').filter({ hasText: 'ツアー' }).locator('visible=true').first().click()
    await page.waitForTimeout(800)
    await page.locator('.listRow').filter({ hasText: '管理画面で作成' }).locator('visible=true').first().click()
    await page.waitForTimeout(1000)
    const inputs = page.locator('input:visible')
    await inputs.first().waitFor({ state: 'visible', timeout: 15000 })
    await inputs.nth(0).fill(name)
    await page.locator('input[placeholder*="https"]:visible').first().fill(START_URL)
    const createdRes = page.waitForResponse((r) => r.request().method() === 'POST' && /\/tours?(\?|$)/.test(r.url()), { timeout: 30000 })
    await page.getByRole('button', { name: '作成', exact: true }).last().click()
    tourId = (await (await createdRes).json()).id
    if (!tourId) throw new Error('tour id が取れない')
    console.log('作成:', name, 'tour id =', tourId)
    // 作成直後は今の仕組みのサムネイル生成が走るので、終わるまで待つ
    await page.waitForTimeout(8000)
  }

  // ===== 3. editor-api でブロックとカバー画像を足す =====
  // プロダクトの切り替え直後は画面が読み込み直される。その最中に fetch すると打ち切られる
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
    console.log(`  ${method} ${path} -> ${out.status}`)
    if (out.status >= 400) throw new Error(`${method} ${path} 失敗: ${out.text.slice(0, 300)}`)
    try { return JSON.parse(out.text) } catch { return out.text }
  }

  // content が null のアンケートブロックがあると GET が 500 になる（editor-api の method_get.py）。
  // その場合はブロックの追加を飛ばし、カバー画像の保存と公開だけ行う
  const tour = await api('GET', `/tours/${tourId}`).catch((e) => { console.log('  GET 失敗のためブロックの追加を飛ばす:', e.message.slice(0, 80)); return null })
  if (tour) {
  const goal = tour.steps_json_src.goals[0]
  const step = goal.steps[0]
  const base = (step.content_blocks ?? []).length
  const block = (i, content_block) => ({ goal_id: goal.id, step_id: step.id, block_index: base + i, content_block: { id: null, ...content_block } })
  // どのブロックで落ちたかが分かるよう、1 つずつ足す
  const blocks = [
    { type: 'image', content: IMAGE_URL },
    { type: 'surveyRadio', content: null, surveySetting: { layout: 'vertical', color: '#46a6ff', options: [{ value: '満足' }, { value: 'ふつう' }, { value: '不満' }] } },
    { type: 'surveyNps', content: null, surveySetting: { color: '#46a6ff', boundary: { left: '勧めない', center: 'どちらでもない', right: '勧める' } } },
    { type: 'surveyFreeform', content: null, surveySetting: { placeholder: 'ご意見をどうぞ' } },
  ]
  const have = new Set((step.content_blocks ?? []).map((b) => b.type))
  for (const [i, cb] of blocks.entries()) {
    if (have.has(cb.type)) { console.log('  既にある:', cb.type); continue }
    try {
      await api('PUT', '/blocks', { tour_id: tourId, block_data: [block(i, cb)] })
    } catch (e) {
      console.log('  NG', cb.type, e.message)
    }
  }
  }
  await api('PUT', `/tours/${tourId}/intro-cover-image`, { tour_id: String(tourId), cover: IMAGE_URL })

  // ===== 4. 公開する =====
  await page.goto(new URL(`/tours/${tourId}`, c.manage.url).href, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(4000)
  await publishTour(page)
  console.log('公開した。tour id =', tourId, '/ 開始 URL =', START_URL)
} catch (e) {
  console.log('ERROR', e.message)
} finally {
  await page.close().catch(() => {})
  await browser.close().catch(() => {})
  process.exit(0)
}
