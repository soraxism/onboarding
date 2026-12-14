/**
 * ONBS-2528 の確認: AI チャットの AI モデルの表記を「スピード重視・複雑な処理向け」に変えた。
 * 項目番号はドキュメントリポジトリの docs/features/ONBS-2528/2026-12-14_test-checklist.md。
 *
 * 検証用プロダクトに AI チャットを 1 件作り、表記（D1・D2）と、選んだものが保存されること（D3・D4）を見る。
 * プレビューからの質問はしない。管理画面のログインは chrome-agent に済ませておく（login-dev-manage.mjs）。
 *
 *   node docs/testing/scripts/onbs-2528-label.mjs [--env prod] [--labels-only]
 *   node docs/testing/scripts/onbs-2528-label.mjs [--env prod] --cleanup
 *
 * `--labels-only`: D1・D2 だけ見る（本番の確認）。dev は他の人も使うため、確認が終わったら `--cleanup` で消す。
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadCredentials, loadPlaywright, ARTIFACT_DIR } from './lib/env.mjs'
import { getEnv, applyBasicAuthByHost, loginToManage, blockSelfGuides, switchToProduct, buildTourName } from './lib/manage.mjs'

setTimeout(() => {
  console.error('タイムアウト')
  process.exit(2)
}, 300000)

const envKey = process.argv.includes('--env') ? process.argv[process.argv.indexOf('--env') + 1] : 'dev'
const cleanup = process.argv.includes('--cleanup')
const labelsOnly = process.argv.includes('--labels-only')
const env = getEnv(envKey)
const credentials = loadCredentials(envKey)
const product = env.products.next
const CHAT_NAME = buildTourName('ONBS-2528', '表記')

/** 画面の表記（manage-web の toLLMModelLabel と同じ規則） */
const toLabel = (m) =>
  !m.reasoning_effort ? m.model : `${m.model}（${m.reasoning_effort === 'none' ? 'スピード重視' : '複雑な処理向け'}）`
const toLlm = (m) => (m.reasoning_effort ? { model: m.model, reasoning_effort: m.reasoning_effort } : { model: m.model })
const sameLlm = (actual, expected) => JSON.stringify(actual ?? {}) === JSON.stringify(expected)

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
const outDir = path.join(ARTIFACT_DIR, `${stamp}_onbs-2528-${envKey}`)
fs.mkdirSync(outDir, { recursive: true })
const log = (message) => console.log(`  ${message}`)
const results = []
const record = (id, ok, detail) => {
  results.push({ id, ok, detail })
  log(`${ok ? 'OK ' : 'NG '} ${id} — ${detail}`)
}


/**
 * プロダクトを切り替えてから目的のページへ移る。
 *
 * Why: 先にページを開いてから切り替えると、切替の再読み込みでダッシュボードへ流される。
 */
const gotoWithProduct = async (page, pathname) => {
  await page.goto(new URL('/guides', credentials.manage.url).href, {
    waitUntil: 'domcontentloaded',
  })
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
  await switchToProduct(page, product, env.accountName)
  await page.goto(new URL(pathname, credentials.manage.url).href, {
    waitUntil: 'domcontentloaded',
  })
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
  await page.waitForTimeout(2500)
}

/**
 * チャット詳細を開き、詳細取得 API のレスポンスを返す。
 *
 * Why: 保存された設定（settings.llm）は画面に出ない。画面が受け取ったレスポンスで確かめる
 */
const openChat = async (page, chatId) => {
  const responsePromise = page.waitForResponse(
    (res) =>
      res.request().method() === 'GET' &&
      // ページ自体（/ai/chats/{id}）ではなく API（/v1/products/{pid}/chats/{id}）を拾う
      new RegExp(`/v1/products/\\d+/chats/${chatId}(\\?|$)`).test(res.url()),
    { timeout: 30000 }
  )
  await page.goto(new URL(`/ai/chats/${chatId}`, credentials.manage.url).href, {
    waitUntil: 'domcontentloaded',
  })
  const body = await (await responsePromise).json()
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
  await page.waitForTimeout(2500)
  return body
}

const modelSelector = (page) => page.locator('.c-dropdownSelect__selector').first()

const doCleanup = async (page) => {
  await gotoWithProduct(page, '/ai/chats')
  const isTarget = (t) => t.startsWith('[自動検証] ONBS-2528')

  // 公開中のものは削除できないため、先に下書きへ戻す
  for (;;) {
    const active = page.locator('li.listDataRow', { hasText: '[自動検証] ONBS-2528' }).filter({ hasText: 'アクティブ' }).first()
    if ((await active.count()) === 0) break
    await active.locator('.listDataColumn', { hasText: '[自動検証] ONBS-2528' }).first().click()
    await page.waitForURL(/\/ai\/chats\/[0-9a-f]{8,}/, { timeout: 30000 })
    await page.waitForTimeout(2500)
    // Why: 未公開の変更があると「下書きにする」は公開ボタン横のメニューに隠れる。見えなければ開いてから探す
    let toDraft = page.getByRole('button', { name: /下書きにする/ }).first()
    if (!(await toDraft.isVisible().catch(() => false))) {
      const headerButtons = page.locator('header, [class*="Header" i]').first().locator('button')
      const n = await headerButtons.count()
      if (n > 0) await headerButtons.nth(n - 1).click()
      await page.waitForTimeout(1500)
      toDraft = page.getByText(/下書きにする/).first()
    }
    await toDraft.click()
    await page.waitForTimeout(1200)
    const confirm = page.getByRole('button', { name: /下書きにする|はい|OK/ }).last()
    if (await confirm.isVisible().catch(() => false)) await confirm.click()
    await page.waitForTimeout(2500)
    log('下書きに戻した')
    await gotoWithProduct(page, '/ai/chats')
  }

  // 同じ名前のチャットが複数あることがあるため、名前ではなく行ごとにチェックを入れる
  const rows = page.locator('li.listDataRow').filter({ hasText: '[自動検証] ONBS-2528' })
  const count = await rows.count()
  if (count === 0) {
    log('消す対象はない')
    return
  }
  for (let i = 0; i < count; i++) {
    const row = rows.nth(i)
    const name = (await row.locator('.listDataColumn').first().innerText()).trim()
    if (!isTarget(name)) continue
    const input = row.locator('input[type="checkbox"]').first()
    const label = row.locator('label').first()
    if (await label.isVisible().catch(() => false)) await label.click()
    await page.waitForTimeout(500)
    if (!(await input.isChecked().catch(() => false))) await input.check({ force: true })
  }
  log(`消す対象: ${count} 件`)
  await page.getByRole('button', { name: /削除/ }).first().click()
  await page.waitForTimeout(1200)
  const confirm = page.getByRole('button', { name: /削除する|はい|OK/ }).last()
  if (await confirm.isVisible().catch(() => false)) await confirm.click()
  await page.waitForTimeout(2500)
  await gotoWithProduct(page, '/ai/chats')
  const left = await page.locator('li.listDataRow').filter({ hasText: '[自動検証] ONBS-2528' }).count()
  await page.screenshot({ path: path.join(outDir, 'cleanup.png'), fullPage: true })
  log(`削除した（残り ${left} 件）`)
}

const createChat = async (page) => {
  await gotoWithProduct(page, '/ai/chats')
  await page.getByRole('button', { name: /作成する/ }).click()
  await page.waitForURL(/\/ai\/chats\/[0-9a-f]{8,}/, { timeout: 30000 })
  await page.waitForTimeout(2500)
  const chatId = page.url().match(/\/ai\/chats\/([0-9a-f]+)/)?.[1] ?? ''
  log(`チャットID: ${chatId}`)

  await page.getByText('名称未設定').first().click()
  await page.waitForTimeout(800)
  const nameInput = page.locator('input:visible').first()
  await nameInput.fill(CHAT_NAME)
  await nameInput.press('Enter')
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.waitForTimeout(1500)

  const prompt = page.getByPlaceholder(/命令文/).first()
  if (await prompt.isVisible().catch(() => false)) {
    await prompt.fill('ONBS-2528 の動作確認用です。質問には 1 文で簡潔に答えてください。')
    await prompt.blur()
    await page.waitForTimeout(1500)
  }
  return chatId
}

const selectModel = async (page, label) => {
  await modelSelector(page).scrollIntoViewIfNeeded()
  await modelSelector(page).click()
  await page.waitForTimeout(800)
  const saved = page.waitForResponse(
    (res) => res.request().method() === 'PATCH' && /\/provider_code/.test(res.url()),
    { timeout: 30000 }
  )
  await page.locator('.c-dropdownSelect__item', { hasText: new RegExp(`^${label.replace(/[()（）.]/g, '\\$&')}$`) }).first().click()
  const res = await saved
  return { status: res.status(), body: res.request().postDataJSON() }
}


const main = async () => {
  const { chromium } = loadPlaywright()
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 15000 })
  const context = browser.contexts()[0]
  await applyBasicAuthByHost(context, credentials)
  await blockSelfGuides(context, envKey)
  const page = await context.newPage()
  try {
    await page.goto(new URL('/dashboard', credentials.manage.url).href, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    if (page.url().includes('/login')) {
      if (envKey !== 'dev') throw new Error('本番の管理画面にログインしていない。人に chrome-agent でログインしてもらう')
      await loginToManage(page, credentials.manage)
    }
    log(`対象: ${product.label}（pid=${product.productId}）`)
    if (cleanup) {
      await doCleanup(page)
      return
    }
    const chatId = await createChat(page)
    const detail = await openChat(page, chatId)
    const shown = (await modelSelector(page).innerText()).trim()
    record('D1', shown === 'gpt-6.1-terra（スピード重視）' && sameLlm(detail.data?.llm, { model: 'gpt-6.1-terra', reasoning_effort: 'none' }),
      `表示「${shown}」 / data.llm=${JSON.stringify(detail.data?.llm)}`)

    const available = detail.llm_models.filter((m) => m.is_available).sort((a, b) => a.priority - b.priority)
    await modelSelector(page).scrollIntoViewIfNeeded()
    await modelSelector(page).click()
    await page.waitForTimeout(800)
    const options = (await page.locator('.c-dropdownSelect__item').allInnerTexts()).map((t) => t.trim())
    await page.screenshot({ path: path.join(outDir, 'd2-options.png') })
    await page.keyboard.press('Escape')
    record('D2', JSON.stringify(options) === JSON.stringify(available.map(toLabel)) && !options.some((o) => /推論/.test(o)),
      options.join(' / '))
    if (labelsOnly) return

    for (const [id, m] of [['D3', available.find((x) => x.reasoning_effort === 'medium')], ['D4', available.find((x) => x.reasoning_effort === 'none')]]) {
      if (!m) {
        record(id, false, '対象のモデルが選択肢に無い')
        continue
      }
      await openChat(page, chatId)
      const saved = await selectModel(page, toLabel(m))
      const after = await openChat(page, chatId)
      const label = (await modelSelector(page).innerText()).trim()
      await page.screenshot({ path: path.join(outDir, `${id.toLowerCase()}-saved.png`) })
      record(id, saved.status === 200 && sameLlm(saved.body?.options, toLlm(m)) && sameLlm(after.data?.llm, toLlm(m)) && label === toLabel(m),
        `PATCH ${saved.status} options=${JSON.stringify(saved.body?.options)} / 開き直した表示「${label}」 / data.llm=${JSON.stringify(after.data?.llm)}`)
    }
  } finally {
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2))
    await page.close().catch(() => {})
    await browser.close()
  }
  console.log(`成果物: ${outDir}`)
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
