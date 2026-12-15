/**
 * ONBS-2534 の本番の確認: 検証用プロダクトに確認用のカスタムイベントを作り、既存の施策を「12時間以内」で紐づけ、
 * 解除してカスタムイベントを消す。項目番号は docs/features/ONBS-2534/2026-12-15_test-checklist.md の P1〜P3。
 *
 * カスタムイベントは非公開で作るので配信には載らない。消すと紐づけも一緒に消えるので、途中で落ちても最後に必ず消す。
 *
 *   node docs/testing/scripts/onbs-2534-prod-link.mjs [--env dev]
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadCredentials, ARTIFACT_DIR } from './lib/env.mjs'
import { blockSelfGuides, getEnv, launchBrowser, loginToManage, switchToProduct } from './lib/manage.mjs'

setTimeout(() => {
  console.error('タイムアウト。確認用のカスタムイベントが残っていないか、管理画面で確かめること')
  process.exit(2)
}, 420000)

const envKey = process.argv.includes('--env') ? process.argv[process.argv.indexOf('--env') + 1] : 'prod'
const env = getEnv(envKey)
const credentials = loadCredentials(envKey)
const product = env.products.next

const TITLE = '[自動検証] ONBS-2534_20261215_紐づけ'
// 非公開なので配信には使われない。存在しないページでよい
const URL_FOR_EVENT = 'https://dev.onboarding.co.jp/demo/onb-web-refactor/onbs-2534-verify'

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
const outDir = path.join(ARTIFACT_DIR, `${stamp}_onbs-2534-${envKey}`)
fs.mkdirSync(outDir, { recursive: true })
const results = []
const record = (id, ok, detail) => {
  results.push({ id, ok, detail })
  console.log(`  ${ok ? 'OK ' : 'NG '} ${id} — ${detail}`)
}

const { browser, context } = await launchBrowser({ credentials: credentials.manage, headless: false })
// 本番の管理画面には自社のお知らせのポップアップが出て、押下をふさぐので止める
await blockSelfGuides(context, envKey)
const page = await context.newPage()
const shoot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) })
const manageUrl = (p) => new URL(p, credentials.manage.url).href
const isApi = (method, pattern) => (r) => r.request().method() === method && pattern.test(new URL(r.url()).pathname)

const openCustomEvents = async () => {
  await page.goto(manageUrl('/custom_events'), { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
  await page.getByText('作成', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 })
}

/**
 * 一覧の削除ボタンのうち、確認用のカスタムイベントの行にあるもの。
 * ボタンから親をたどり、削除ボタンが 1 つだけでタイトルを含む要素を行とみなす（行の要素のクラス名に頼らない）
 */
const OWN_DELETE_BUTTONS = (buttons, title) =>
  buttons.filter((button) => {
    for (let el = button.parentElement; el; el = el.parentElement) {
      if (el.querySelectorAll('button[aria-label="カスタムイベントを削除"]').length > 1) return false
      if (el.textContent.includes(title)) return true
    }
    return false
  })

/** 一覧で確認用のカスタムイベントの行の数 */
const countOwnEvents = () =>
  page
    .locator('button[aria-label="カスタムイベントを削除"]')
    .evaluateAll((buttons, [title, finder]) => new Function(`return ${finder}`)()(buttons, title).length, [TITLE, OWN_DELETE_BUTTONS.toString()])

/** 確認用のカスタムイベントを一覧から消す。紐づけが残っていれば 2 段目の確認が出るので、それも OK する */
const deleteOwnEvent = async () => {
  await openCustomEvents()
  let deleted = 0
  for (let i = 0; i < 3 && (await countOwnEvents()) > 0; i++) {
    const clicked = await page.locator('button[aria-label="カスタムイベントを削除"]').evaluateAll((buttons, [title, finder]) => {
      const target = new Function(`return ${finder}`)()(buttons, title)[0]
      if (!target) return false
      target.click()
      return true
    }, [TITLE, OWN_DELETE_BUTTONS.toString()])
    if (!clicked) break
    await page.waitForTimeout(600)
    const deleting = page.waitForResponse(isApi('DELETE', /\/custom[-_]events\//), { timeout: 30000 })
    deleting.catch(() => {})
    await page.getByRole('button', { name: 'OK', exact: true }).click()
    await page.waitForTimeout(1500)
    // 施策成果の計測対象に使われていると 2 段目の確認が出る
    const second = page.getByRole('button', { name: 'OK', exact: true })
    if (await second.isVisible().catch(() => false)) await second.click()
    const response = await deleting.catch(() => null)
    if (response?.ok()) deleted++
    await page.waitForTimeout(1500)
  }
  return { deleted, left: await countOwnEvents() }
}

let created = false
try {
  await loginToManage(page, credentials.manage)
  await page.goto(manageUrl('/guides'), { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
  await switchToProduct(page, product, env.accountName)

  // ---- P1: 確認用のカスタムイベントを作る（前の回の残りがあれば先に消す）
  await openCustomEvents()
  if ((await countOwnEvents()) > 0) {
    const before = await deleteOwnEvent()
    console.log(`  前の回の確認用のカスタムイベントを消した: ${before.deleted} 件（残り ${before.left}）`)
  }
  await page.getByText('作成', { exact: true }).first().click()
  const modal = page.locator('.c-modal').filter({ hasText: 'カスタムイベントの作成' })
  await modal.waitFor({ state: 'visible', timeout: 15000 })
  await modal.locator('#title').fill(TITLE)
  await modal.locator('#url').fill(URL_FOR_EVENT)
  await page.waitForTimeout(500)
  const creatingEvent = page.waitForResponse(isApi('POST', /\/custom[-_]events$/), { timeout: 30000 })
  creatingEvent.catch(() => {})
  await modal.getByRole('button', { name: '保存' }).click()
  const eventResponse = await creatingEvent
  created = eventResponse.ok()
  await page.waitForTimeout(2000)
  await shoot('P1_custom-event-created')
  record('P1', created, `HTTP ${eventResponse.status()}・非公開・一覧の確認用の行 ${await countOwnEvents()}`)
  if (!created) throw new Error('カスタムイベントを作れない')

  // ---- P2: 施策成果で「12時間以内」で紐づける
  await page.goto(manageUrl('/analytics/engagement'), { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
  const nameCell = page.locator('.engagementTableCustomEvent__nameCell').filter({ hasText: TITLE }).first()
  await nameCell.waitFor({ state: 'visible', timeout: 30000 })
  await nameCell.locator('.c-radio__replace').click({ force: true })
  await page.waitForTimeout(1000)
  await page.locator('.ecardAdd').first().click()
  const linkModal = page.locator('.engagementModalGuideLinkCreate')
  await linkModal.waitFor({ state: 'visible', timeout: 15000 })
  await linkModal.locator('.engagementModalGuideLinkCreate__loading').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {})

  // 種別ごとに、紐づけられる施策があるものを探す（ポップアップ・AIチャット・ツアーのゴールの順）
  const selects = linkModal.locator('select')
  const enabledOptions = (select) =>
    select.locator('option').evaluateAll((els) => els.filter((el) => el.value && !el.disabled).map((el) => el.value))
  let guideType = null
  for (const type of ['popup', 'ai_chat', 'goal']) {
    await selects.nth(0).selectOption(type)
    await page.waitForTimeout(500)
    const options = await enabledOptions(selects.nth(1))
    if (!options.length) continue
    await selects.nth(1).selectOption(options[0])
    await page.waitForTimeout(500)
    if (type === 'goal') {
      const goals = await enabledOptions(selects.nth(2))
      if (!goals.length) continue
      await selects.nth(2).selectOption(goals[0])
    }
    guideType = type
    break
  }
  if (!guideType) throw new Error('紐づけられる施策が無い')
  await selects.last().selectOption('43200')
  const selectedWindow = await selects.last().evaluate((el) => el.options[el.selectedIndex].textContent.trim())
  const creatingLink = page.waitForResponse(isApi('POST', /\/guide-custom-event-links$/), { timeout: 30000 })
  creatingLink.catch(() => {})
  await linkModal.getByText('紐づける', { exact: true }).click()
  const linkResponse = await creatingLink
  await page.waitForTimeout(2500)
  const modalClosed = !(await linkModal.isVisible().catch(() => false))
  const card = page.locator('.engagementCardGuide').filter({ hasText: '接触後 12時間以内' })
  const cardCount = await card.count()
  await shoot('P2_linked')
  record(
    'P2',
    linkResponse.ok() && modalClosed && cardCount === 1,
    `種別 ${guideType}・選んだ時間「${selectedWindow}」・HTTP ${linkResponse.status()}・モーダルが閉じた ${modalClosed}・「接触後 12時間以内」のカード ${cardCount} 枚`
  )
  if (!modalClosed) await linkModal.getByText('キャンセル', { exact: true }).click().catch(() => {})

  // ---- P3 の前半: 紐づけを解除する
  let unlinkStatus = '-'
  if (cardCount === 1) {
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
    await page.waitForTimeout(1500)
    const unlinkItem = page.locator('.dropdown__content:visible').getByText('紐づけを解除する')
    for (let i = 0; i < 3 && !(await unlinkItem.isVisible().catch(() => false)); i++) {
      await card.getByRole('button', { name: 'この施策の操作' }).click()
      await page.waitForTimeout(800)
    }
    await unlinkItem.click()
    await page.waitForTimeout(600)
    const deletingLink = page.waitForResponse(isApi('DELETE', /\/guide-custom-event-links\//), { timeout: 30000 })
    deletingLink.catch(() => {})
    await page.getByRole('button', { name: '紐づけを解除', exact: true }).click()
    unlinkStatus = (await deletingLink).status()
    await page.waitForTimeout(2000)
  }
  globalThis.__unlinkStatus = unlinkStatus
} catch (error) {
  await shoot('error').catch(() => {})
  console.error('エラー:', String(error?.message ?? error).slice(0, 300))
} finally {
  // ---- P3 の後半: カスタムイベントを消す（落ちたときも必ず消す。紐づけも一緒に消える）
  if (created) {
    try {
      const result = await deleteOwnEvent()
      await shoot('P3_deleted')
      const unlink = globalThis.__unlinkStatus ?? '-'
      record('P3', String(unlink).startsWith('2') && result.deleted >= 1 && result.left === 0, `紐づけの解除 HTTP ${unlink}・カスタムイベントの削除 ${result.deleted} 件・一覧の残り ${result.left}`)
      if (result.left > 0) console.error('⚠️ 確認用のカスタムイベントが残っている。管理画面で消すこと')
    } catch (error) {
      await shoot('error-cleanup').catch(() => {})
      console.error('⚠️ 片付けに失敗。確認用のカスタムイベントが残っている:', String(error?.message ?? error).slice(0, 300))
    }
  }
  const ng = results.filter((r) => !r.ok).length
  console.log(`結果: OK ${results.length - ng} / NG ${ng}（画像 ${outDir}）`)
  await page.close().catch(() => {})
  await browser.close()
  process.exit(0)
}
