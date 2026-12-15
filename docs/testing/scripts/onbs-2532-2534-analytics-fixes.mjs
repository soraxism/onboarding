/**
 * ONBS-2532・2533・2534 の確認: AI利用レポートの期間の上限と「1ユーザーあたり」、施策成果の「12時間以内」の紐づけ。
 * 項目番号はドキュメントリポジトリの docs/features/ONBS-253x/2026-12-15_test-checklist.md。
 *
 * AI利用レポートは期間を選んで見るだけ。施策成果は既存のカスタムイベントに既存の施策を「12時間以内」で紐づけ、
 * 確かめたらすぐ解除する。施策とカスタムイベントは作らない・変えない。
 *
 *   node docs/testing/scripts/onbs-2532-2534-analytics-fixes.mjs [--env prod] [--product legacy] [--skip-link]
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadCredentials, ARTIFACT_DIR } from './lib/env.mjs'
import { blockSelfGuides, getEnv, launchBrowser, loginToManage, switchToProduct } from './lib/manage.mjs'

setTimeout(() => {
  console.error('タイムアウト')
  process.exit(2)
}, 420000)

const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null)
const envKey = arg('--env') ?? 'dev'
const env = getEnv(envKey)
const credentials = loadCredentials(envKey)
const product = env.products[arg('--product') ?? 'next']
const skipLink = process.argv.includes('--skip-link')

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
const outDir = path.join(ARTIFACT_DIR, `${stamp}_onbs-2532-2534-${envKey}`)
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

/** AI利用レポートの集計（KPI など）の GET。タイトル・履歴・CSV の API は除く */
const isReportSummary = (response) => {
  const url = new URL(response.url())
  return response.request().method() === 'GET' && /\/ai-usage-report$/.test(url.pathname)
}

/** 期間ピッカーで「先月」を選び、集計の応答を返す。項目は「先月 (10/1〜10/31)」のように期間を添えて出るので頭で一致させる */
const chooseLastMonth = async () => {
  const waiting = page.waitForResponse(isReportSummary, { timeout: 30000 })
  waiting.catch(() => {}) // クリックで落ちたときに、待ちだけが未処理のまま残らないようにする
  await page.locator('.periodPicker__btn').first().click()
  await page.waitForTimeout(400)
  await page.locator('.dropdown__content:visible').getByText(/^先月/).click()
  const response = await waiting
  const url = new URL(response.url())
  const body = response.ok() ? await response.json() : null
  await page.waitForTimeout(1500)
  return {
    status: response.status(),
    start: url.searchParams.get('start_date'),
    end: url.searchParams.get('end_date'),
    body,
  }
}

const openAiUsageReport = async () => {
  await page.goto(manageUrl('/analytics/ai_usage_report'), { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
  if (!page.url().includes('/analytics/ai_usage_report')) throw new Error(`AI利用レポートを開けない（${new URL(page.url()).pathname}）`)
  await page.locator('.periodPicker__btn').first().waitFor({ state: 'visible', timeout: 20000 })
}

const daysBetween = (start, end) => Math.round((new Date(end) - new Date(start)) / 86400000) + 1
const roundHalfUp = (n, d) => (d ? Math.round((n / d) * 10 + 1e-9) / 10 : 0)

/**
 * ONBS-2534: 「12時間以内」で紐づけて、解除する。
 * ブラウザの時計を固定する前に流す。固定すると、施策のカードのメニューが開かない（開閉が時刻を見ている）
 */
async function checkLink(p, shoot2) {
  let createdLink = false
  try {
    // ---- ONBS-2534: 「12時間以内」で紐づけて、解除する
    await p.goto(manageUrl('/analytics/engagement'), { waitUntil: 'domcontentloaded' })
    await p.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
    // 行はラジオの見た目の部分で選ぶ。選べなければ名前のセルの左端を座標で押す
    const nameCell = p.locator('.engagementTableCustomEvent__nameCell').first()
    await nameCell.waitFor({ state: 'visible', timeout: 30000 })
    await nameCell.locator('.c-radio__replace').click({ force: true }).catch(() => {})
    await p.waitForTimeout(800)
    if (!(await p.locator('.ecardAdd').first().isVisible().catch(() => false))) {
      const box = await nameCell.boundingBox()
      await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await p.waitForTimeout(800)
    }
    await p.locator('.ecardAdd').first().click()
    const modal = p.locator('.engagementModalGuideLinkCreate')
    await modal.waitFor({ state: 'visible', timeout: 15000 })
    await modal.locator('.engagementModalGuideLinkCreate__loading').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {})

    // 種別ごとに、紐づけられる施策があるものを探す（ポップアップ・AIチャット・ツアーのゴールの順）
    const selects = modal.locator('select')
    let guideLabel = null
    for (const type of ['popup', 'ai_chat', 'goal']) {
      await selects.nth(0).selectOption(type)
      await p.waitForTimeout(500)
      const options = await selects.nth(1).locator('option').evaluateAll((els) =>
        els.filter((el) => el.value && !el.disabled).map((el) => ({ value: el.value, text: el.textContent.trim() }))
      )
      if (!options.length) continue
      await selects.nth(1).selectOption(options[0].value)
      await p.waitForTimeout(500)
      if (type === 'goal') {
        const goals = await selects.nth(2).locator('option').evaluateAll((els) =>
          els.filter((el) => el.value && !el.disabled).map((el) => ({ value: el.value, text: el.textContent.trim() }))
        )
        if (!goals.length) continue
        await selects.nth(2).selectOption(goals[0].value)
      }
      guideLabel = { type, text: options[0].text }
      break
    }
    if (!guideLabel) throw new Error('紐づけられる施策が無い')
    // 成果とみなす時間はモーダルの最後のセレクト
    await selects.last().selectOption('43200')
    const selectedWindow = await selects.last().evaluate((el) => el.options[el.selectedIndex].textContent.trim())
    await shoot2('2534-0_modal')

    const creating = p.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/guide-custom-event-links$/.test(new URL(r.url()).pathname),
      { timeout: 30000 }
    )
    await modal.getByText('紐づける', { exact: true }).click()
    const created = await creating
    createdLink = created.ok()
    await p.waitForTimeout(2500)
    const modalClosed = !(await modal.isVisible().catch(() => false))
    const errorText = modalClosed ? '' : await modal.locator('.engagementModalGuideLinkCreate__error').innerText().catch(() => '')
    await shoot2('2534-1_created')
    record('2534-1', created.ok() && modalClosed, `種別 ${guideLabel.type}・選んだ時間「${selectedWindow}」・HTTP ${created.status()}・モーダルが閉じた ${modalClosed}${errorText ? `・エラー「${errorText}」` : ''}`)
    if (!modalClosed) await modal.getByText('キャンセル', { exact: true }).click().catch(() => {})

    // 紐づけた施策のカード（成果とみなす期間が 12時間以内のもの）
    const card = p.locator('.engagementCardGuide').filter({ hasText: '接触後 12時間以内' })
    const cardCount = await card.count()
    record('2534-2', cardCount === 1, `「接触後 12時間以内」のカード ${cardCount} 枚`)

    if (cardCount === 1) {
      // メニューのボタンは見た目の要素ではなく、ボタンの役割と名前で押す（見た目の要素を押しても開かない）
      // 作成のあとのレポートの読み直しでカードが描き直されると、開いたメニューが閉じる。落ち着いてから開き、開かなければ押し直す
      await p.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
      await p.waitForTimeout(1500)
      const unlinkItem = p.locator('.dropdown__content:visible').getByText('紐づけを解除する')
      for (let i = 0; i < 3 && !(await unlinkItem.isVisible().catch(() => false)); i++) {
        await card.getByRole('button', { name: 'この施策の操作' }).click()
        await p.waitForTimeout(800)
      }
      await unlinkItem.click()
      await p.waitForTimeout(400)
      const deleting = p.waitForResponse(
        (r) => r.request().method() === 'DELETE' && /\/guide-custom-event-links\//.test(new URL(r.url()).pathname),
        { timeout: 30000 }
      )
      await p.getByRole('button', { name: '紐づけを解除', exact: true }).click()
      const deleted = await deleting
      await p.waitForTimeout(2500)
      const left = await p.locator('.engagementCardGuide').filter({ hasText: '接触後 12時間以内' }).count()
      if (deleted.ok()) createdLink = false
      await shoot2('2534-3_unlinked')
      record('2534-3', deleted.ok() && left === 0, `HTTP ${deleted.status()}・残ったカード ${left} 枚`)
    }
  } catch (error) {
    await shoot2('error-2534').catch(() => {})
    console.error('エラー（ONBS-2534）:', String(error?.message ?? error).slice(0, 300))
  } finally {
    if (createdLink) console.error('⚠️ 確認のための紐づけが残っている。施策成果の画面で解除すること')
  }
}

try {
  await loginToManage(page, credentials.manage)
  await page.goto(manageUrl('/guides'), { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
  await switchToProduct(page, product, env.accountName)
  if (!skipLink) await checkLink(page, shoot)

  // ---- ONBS-2532: 31 日ある月の「先月」
  // 12/15 の「先月」は 30 日しかないので、ブラウザの日付を 11/10 にして「先月」を 10 月（31 日）にする
  await page.clock.setFixedTime(new Date('2026-11-10T12:00:00+09:00'))
  await openAiUsageReport()
  const october = await chooseLastMonth()
  const errorShown = await page.locator('.aiUsageReportContents__error').isVisible().catch(() => false)
  await shoot('2532-1_last-month-october')
  record(
    '2532-1',
    october.status === 200 && daysBetween(october.start, october.end) === 31 && !errorShown,
    `${october.start}〜${october.end}（${daysBetween(october.start, october.end)} 日）・HTTP ${october.status}・期間のエラー表示 ${errorShown}`
  )

} catch (error) {
  await shoot('error-2532').catch(() => {})
  console.error('エラー（ONBS-2532 の 1）:', String(error?.message ?? error).slice(0, 300))
}

// 時計は context ごとに効くので、新しいページでも今日の日付に固定し直す（ログインは同じ context が持つ）
await page.close().catch(() => {})
const p = await context.newPage()
await p.clock.setFixedTime(new Date())
const shoot2 = (name) => p.screenshot({ path: path.join(outDir, `${name}.png`) })

/** このページで受けた集計の応答（期間と KPI）。新旧の計算で値が分かれる応答で比べるために全部持つ */
const summaries = []
p.on('response', async (response) => {
  if (!isReportSummary(response) || !response.ok()) return
  const url = new URL(response.url())
  const body = await response.json().catch(() => null)
  if (body?.kpi) summaries.push({ start: url.searchParams.get('start_date'), end: url.searchParams.get('end_date'), kpi: body.kpi })
})

try {
  // ---- ONBS-2532 の 2: 今日の日付で「先月」。開いたときの「直近30日間」の応答も ONBS-2533 で使う
  await p.goto(manageUrl('/analytics/ai_usage_report'), { waitUntil: 'domcontentloaded' })
  await p.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
  await p.locator('.periodPicker__btn').first().waitFor({ state: 'visible', timeout: 20000 })
  const waiting = p.waitForResponse(isReportSummary, { timeout: 30000 })
  waiting.catch(() => {})
  await p.locator('.periodPicker__btn').first().click()
  await p.waitForTimeout(400)
  await p.locator('.dropdown__content:visible').getByText(/^先月/).click()
  const response = await waiting
  const url = new URL(response.url())
  const lastMonth = { status: response.status(), start: url.searchParams.get('start_date'), end: url.searchParams.get('end_date') }
  await p.waitForTimeout(2000)
  await shoot2('2532-2_last-month')
  record('2532-2', lastMonth.status === 200, `${lastMonth.start}〜${lastMonth.end}（${daysBetween(lastMonth.start, lastMonth.end)} 日）・HTTP ${lastMonth.status}`)

  // ---- ONBS-2533: averagePerUser が 利用開始数 ÷ 利用ユーザー数 か
  // 件数だけを出す（集計の数で、個人を特定する値ではない）
  const judged = summaries.map(({ start, end, kpi }) => {
    const keys = ['total', 'chat', 'hint'].map((key) => ({
      key,
      actual: kpi.averagePerUser[key],
      expected: roundHalfUp(kpi.usageCount[key], kpi.userCount[key]),
      old: roundHalfUp(kpi.messageCount[key], kpi.userCount[key]),
    }))
    return {
      label: `${start}〜${end}`,
      ok: keys.every((k) => Math.abs(k.actual - k.expected) < 1e-9),
      // 新旧で値が分かれる応答でないと、直ったかどうかが分からない
      separates: keys.some((k) => k.expected !== k.old),
      text: keys.map((k) => `${k.key} ${k.actual}（新 ${k.expected}・旧 ${k.old}）`).join('／'),
      users: kpi.userCount.total,
    }
  })
  for (const j of judged) console.log(`      ${j.label}: ${j.text}・利用ユーザー ${j.users}`)
  record(
    '2533-1',
    judged.length > 0 && judged.every((j) => j.ok) && judged.some((j) => j.separates),
    `応答 ${judged.length} 件・全部が利用開始数÷ユーザー ${judged.every((j) => j.ok)}・新旧で値が分かれる応答 ${judged.filter((j) => j.separates).length} 件`
  )
  const shownKpi = summaries.at(-1)?.kpi
  const perUnit = await p
    .locator('.aiUsageReportTabUsage__stat')
    .filter({ has: p.locator('.aiUsageReportTabUsage__statLabel', { hasText: '利用開始数' }) })
    .locator('.aiUsageReportTabUsage__statPerUnit')
    .innerText()
    .catch(() => '')
  const shown = Number(perUnit.match(/あたり\s*([\d.]+)/)?.[1])
  record('2533-2', perUnit !== '' && shown === shownKpi?.averagePerUser.total, `画面「${perUnit.replace(/\s+/g, ' ').trim()}」・API ${shownKpi?.averagePerUser.total}`)
} catch (error) {
  await shoot2('error-2533').catch(() => {})
  console.error('エラー（ONBS-2532 の 2・ONBS-2533）:', String(error?.message ?? error).slice(0, 300))
}

const ng = results.filter((r) => !r.ok).length
console.log(`結果: OK ${results.length - ng} / NG ${ng}（画像 ${outDir}）`)
await p.close().catch(() => {})
await browser.close()
process.exit(0)
