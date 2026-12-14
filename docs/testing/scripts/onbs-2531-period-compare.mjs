/**
 * ONBS-2531 の確認: 施策成果の期間別比較で、期間のメニューがモーダルに切られないこと。
 * 項目番号はドキュメントリポジトリの docs/features/ONBS-2531/2026-12-14_test-checklist.md。
 *
 * 検証用プロダクトの施策成果を開き、期間別比較のモーダルで期間の一覧とカレンダーが画面に収まるか、
 * 前の月へ移って比較できるかを見る。期間を選んで比較するだけで、データは作らない。
 *
 *   node docs/testing/scripts/onbs-2531-period-compare.mjs [--env prod]
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadCredentials, ARTIFACT_DIR } from './lib/env.mjs'
import { getEnv, launchBrowser, loginToManage, switchToProduct } from './lib/manage.mjs'

setTimeout(() => {
  console.error('タイムアウト')
  process.exit(2)
}, 300000)

const envKey = process.argv.includes('--env') ? process.argv[process.argv.indexOf('--env') + 1] : 'dev'
const env = getEnv(envKey)
const credentials = loadCredentials(envKey)
const product = env.products.next

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
const outDir = path.join(ARTIFACT_DIR, `${stamp}_onbs-2531-${envKey}`)
fs.mkdirSync(outDir, { recursive: true })
const results = []
const record = (id, ok, detail) => {
  results.push({ id, ok, detail })
  console.log(`  ${ok ? 'OK ' : 'NG '} ${id} — ${detail}`)
}

const { browser, context } = await launchBrowser({ credentials: credentials.manage, headless: false })
const page = await context.newPage()
const shoot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) })

const MODAL = '.engagementModalPeriodCompare'

/** 開いている期間のメニュー（見えているドロップダウン）の位置と向き */
const openMenu = (scope) =>
  page.evaluate((scopeSelector) => {
    const root = document.querySelector(scopeSelector) ?? document
    const menu = [...root.querySelectorAll('.dropdown__content')].find(
      (element) => getComputedStyle(element).display !== 'none'
    )
    if (!menu) return null
    const rect = menu.getBoundingClientRect()
    const prev = menu.querySelector('.vc-prev')?.getBoundingClientRect()
    const apply = menu.querySelector('.periodPicker__apply')?.getBoundingClientRect()
    const inView = (r) => !!r && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth
    return {
      direction: menu.className.match(/dropdown__content--(\w+)/)?.[1],
      top: Math.round(rect.top),
      bottom: Math.round(rect.bottom),
      viewport: innerHeight,
      inView: inView(rect),
      prevInView: prev ? inView(prev) : null,
      applyInView: apply ? inView(apply) : null,
      panes: menu.querySelectorAll('.vc-pane').length,
    }
  }, scope)

/** モーダルの期間の行に出ている日付（期間A が 0、期間B が 1） */
const chipText = (index) => page.locator(`${MODAL} .periodPicker__chip`).nth(index).innerText()

const openCompareModal = async () => {
  // 比較を始めたあとは「期間別比較中」になる
  await page.getByText(/^期間別比較(中)?$/).first().click()
  await page.locator(`${MODAL} .periodPicker__btn`).first().waitFor({ state: 'visible', timeout: 15000 })
  await page.waitForTimeout(500)
}
const openPicker = async (index) => {
  await page.locator(`${MODAL} .periodPicker__btn`).nth(index).click()
  await page.waitForTimeout(400)
}
const chooseInOpenMenu = async (label) => {
  await page.locator(`${MODAL} .dropdown__content:visible`).getByText(label, { exact: true }).click()
  await page.waitForTimeout(500)
}

try {
  await loginToManage(page, credentials.manage)
  await page.goto(new URL('/guides', credentials.manage.url).href, { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
  await switchToProduct(page, product, env.accountName)
  await page.goto(new URL('/analytics/engagement', credentials.manage.url).href, { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
  if (!page.url().includes('/analytics/engagement')) throw new Error(`施策成果を開けない（${new URL(page.url()).pathname}）`)
  await page.getByText('期間別比較', { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 })

  // 1・2: 高さ 700px で期間B の一覧
  await page.setViewportSize({ width: 1440, height: 700 })
  await openCompareModal()
  await openPicker(1)
  const presetMenu = await openMenu(MODAL)
  await shoot('1_period-b-presets-700')
  record('1', !!presetMenu?.inView, `向き ${presetMenu?.direction}・上端 ${presetMenu?.top}・下端 ${presetMenu?.bottom}／画面 ${presetMenu?.viewport}`)
  const beforeB = await chipText(1)
  await chooseInOpenMenu('先月')
  const afterB = await chipText(1)
  const closedAfterPreset = !(await openMenu(MODAL))
  record('2', closedAfterPreset && afterB !== beforeB, `一覧が閉じた ${closedAfterPreset}・期間B ${beforeB} → ${afterB}`)

  // 3・4: 高さ 700px で期間A のカスタム
  await openPicker(0)
  await chooseInOpenMenu('カスタム')
  const calendar700 = await openMenu(MODAL)
  await shoot('3_period-a-custom-700')
  record(
    '3',
    // 700px ではどちらにも収まりきらないので、前の月の矢印と「適用」が見えていればよい
    !!calendar700?.prevInView && !!calendar700?.applyInView,
    `向き ${calendar700?.direction}・上端 ${calendar700?.top}・下端 ${calendar700?.bottom}／画面 ${calendar700?.viewport}・前の月の矢印 ${calendar700?.prevInView}・適用 ${calendar700?.applyInView}・${calendar700?.panes} か月`
  )
  const menu = page.locator(`${MODAL} .dropdown__content:visible`)
  const firstTitle = await menu.locator('.vc-title').first().innerText()
  await menu.locator('.vc-prev').click()
  await page.waitForTimeout(600)
  const movedTitle = await menu.locator('.vc-title').first().innerText()
  // 前の月へ移った左の月の 5 日〜11 日を選ぶ
  const leftDays = menu.locator('.vc-pane').first().locator('.vc-day:not(.is-not-in-month) .vc-day-content')
  await leftDays.nth(4).click()
  await leftDays.nth(10).click()
  await page.waitForTimeout(300)
  await menu.getByText('適用', { exact: true }).click()
  await page.waitForTimeout(600)
  const afterA = await chipText(0)
  // 2 か月表示の矢印は 2 か月ずつ動く（v-calendar の既定。ほかの画面も同じ）
  record('4', firstTitle !== movedTitle && /05 〜 .*11$/.test(afterA.trim()), `左の月 ${firstTitle} → ${movedTitle}・期間A ${afterA}`)

  // 5: 比較する
  await page.locator(MODAL).getByText('比較する', { exact: true }).click()
  await page.waitForTimeout(3000)
  const modalClosed = !(await page.locator(`${MODAL} .periodPicker__btn`).first().isVisible().catch(() => false))
  const comparing = await page.getByText('期間別比較中', { exact: true }).first().isVisible().catch(() => false)
  await shoot('5_comparing')
  record('5', modalClosed && comparing, `モーダルが閉じた ${modalClosed}・比較中の表示 ${comparing}`)

  // 6: 高さ 900px で期間A のカスタム
  await page.setViewportSize({ width: 1440, height: 900 })
  await openCompareModal()
  await openPicker(0)
  await chooseInOpenMenu('カスタム')
  const calendar900 = await openMenu(MODAL)
  await shoot('6_period-a-custom-900')
  record(
    '6',
    calendar900?.direction?.startsWith('bottom') && !!calendar900?.inView,
    `向き ${calendar900?.direction}・上端 ${calendar900?.top}・下端 ${calendar900?.bottom}／画面 ${calendar900?.viewport}・${calendar900?.panes} か月`
  )
  // 8: 月を移って週の数（高さ）が変わっても、メニューが画面に収まる向きに付け直される
  // 810px は 5 週の月なら下に収まり、6 週の月（約 32px 高い）だと下に収まらない高さ
  await page.setViewportSize({ width: 1440, height: 810 })
  await page.waitForTimeout(300)
  const moves = []
  for (let i = 0; i < 6; i++) {
    await page.locator(`${MODAL} .dropdown__content:visible .vc-prev`).click()
    await page.waitForTimeout(500)
    const m = await openMenu(MODAL)
    moves.push(m)
  }
  const heights = [...new Set(moves.map((m) => m.bottom - m.top))]
  await shoot('8_after-moves-900')
  record(
    '8',
    moves.every((m) => m.inView) && heights.length > 1,
    `6 回移って、高さ ${heights.join('・')}px・向き ${[...new Set(moves.map((m) => m.direction))].join('・')}・全部画面の中 ${moves.every((m) => m.inView)}`
  )

  // カレンダーを閉じてから比較をやめる（比較中はページの期間ピッカーが出ない）
  await page.locator(`${MODAL} .engagementModalPeriodCompare__tag--b`).click()
  await page.waitForTimeout(300)
  await page.locator(MODAL).getByText('比較をやめる', { exact: true }).click()
  await page.waitForTimeout(1500)

  // 7: モーダルの外の期間ピッカー
  // モーダルは閉じて消えているので、画面に残るピッカーはページのものだけ
  await page.locator('.periodPicker__btn').first().click()
  await page.waitForTimeout(400)
  await page.locator('.dropdown__content:visible').getByText('カスタム', { exact: true }).click()
  await page.waitForTimeout(500)
  const pageCalendar = await openMenu('body')
  await shoot('7_page-picker-custom')
  record('7', pageCalendar?.direction === 'bottomRight' && pageCalendar?.panes === 2, `向き ${pageCalendar?.direction}・${pageCalendar?.panes} か月`)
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
