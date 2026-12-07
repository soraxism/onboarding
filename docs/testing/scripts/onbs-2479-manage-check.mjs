/**
 * ONBS-2479: manage-web からブラウザでのサムネイルの撮影を外したあとの、管理画面の確認。
 *
 * - 248（本番は 392。どちらも新版）の施策一覧のカードの画像が、撮影 Lambda の画像（manage/thumbnail/...）か（M1）
 * - カードのメニューと施策の詳細に「サムネイルを更新」が無いか（M2）
 * - ツアーを作ると /tours/{id} へ移り、「サムネイルを作成中」の通知が出ないか（M3）。
 *   そのツアーの施策一覧の画像が撮影 Lambda で付くか（M4）。付く前のカードの案内も見る（M6）
 * - ヒントを作ると、セレクターが空の警告が出て、オプションのパネルが開くか（M5）
 *
 * 本番（リリース後の確認）は --env=prod を付ける。392（新版）で操作する。
 * エージェント用の Chrome（chrome-agent）のログインを使う。作った施策は onbs-2479-cleanup.mjs で消す。
 *
 *   chrome-agent start
 *   node docs/testing/scripts/onbs-2479-manage-check.mjs
 *   node docs/testing/scripts/onbs-2479-manage-check.mjs --menu-of='<施策の名前>'   # M1・M2 だけ
 *   node docs/testing/scripts/onbs-2479-manage-check.mjs --hint-only               # M1・M5 だけ
 *   node docs/testing/scripts/onbs-2479-manage-check.mjs --list-only               # M1 だけ
 */
import path from 'node:path'
import { loadCredentials, loadPlaywright, prepareArtifactDir } from './lib/env.mjs'
import { getEnv, applyBasicAuthByHost, openGuideList, buildTourName, blockSelfGuides } from './lib/manage.mjs'

setTimeout(() => { console.error('global timeout'); process.exit(2) }, 15 * 60 * 1000)

const ENV = getEnv(process.argv.find((a) => a.startsWith('--env='))?.split('=')[1] ?? 'dev')
const product = ENV.products.next
const c = loadCredentials(ENV.key)
const outDir = prepareArtifactDir('onbs-2479-manage')
const HINT_WARNING = 'このヒントは対象要素のセレクターが設定されていないため'

const results = []
const record = (ok, label, detail = '') => {
  results.push({ ok, label, detail })
  console.log(`  ${ok ? 'OK ' : 'NG '} ${label}${detail ? ` — ${detail}` : ''}`)
}

const browser = await loadPlaywright().chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 15000 })
const context = browser.contexts()[0]
await applyBasicAuthByHost(context, c)
// dev の管理画面には本番の埋め込みタグが入っていて、ガイドのオーバーレイがクリックを遮る
await blockSelfGuides(context, ENV.key)
const page = await context.newPage()
const shoot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) }).catch(() => {})

// 施策の名前のカードを探し、画像の src と空のときの案内を返す
const readCard = (name) => page.evaluate((name) => {
  const el = [...document.querySelectorAll('body *')].find((e) => e.children.length === 0 && e.textContent?.trim() === name)
  let card = el
  while (card && !card.querySelector?.('.contentCapture')) card = card.parentElement
  if (!card) return null
  const img = card.querySelector('.contentCapture__image img, img.contentCapture__image, .contentCapture img')
  return { src: img?.getAttribute('src') ?? null, empty: card.querySelector('.cardEmpty')?.textContent?.replace(/\s+/g, ' ').trim() ?? null }
}, name)

// M2: 施策のカードのメニューと、カードを押して開く詳細に「サムネイルを更新」が無いか
const checkMenuAndDetail = async (name) => {
  await openGuideList(page, product, c.manage, ENV.accountName)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(2000)
  // グループのカードも .cardItem で、中の施策の名前を含む。名前を含むいちばん内側のカードを選ぶ
  const card = page.locator('.cardItem', { hasText: name }).filter({ hasNot: page.locator('.cardItem') }).first()
  await card.waitFor({ state: 'visible', timeout: 30000 })
  await card.click({ button: 'right' })
  await page.waitForTimeout(800)
  // 作成のメニューの .menuSheet も画面に置かれているので、施策のメニュー（「複製」を含む）に絞る
  const sheet = page.locator('.menuSheet', { hasText: '複製' }).filter({ visible: true }).first()
  const menu = (await sheet.locator('.listRow').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
  await shoot('2_menu')
  record(menu.some((t) => t.endsWith('複製')) && !menu.some((t) => t.includes('サムネイルを更新')), 'M2 施策のカードのメニューに「サムネイルを更新」が無い', menu.join(' / '))
  // メニューは画面の外を押して閉じる。カードの名前を押して詳細を開く
  await page.mouse.click(5, 300)
  await page.waitForTimeout(800)
  await card.getByText(name, { exact: true }).click()
  await page.waitForTimeout(2500)
  await shoot('2_detail')
  const button = await page.getByRole('button', { name: 'サムネイルを更新' }).count()
  const detailOpen = await page.locator('.sectionContent:visible').count()
  record(detailOpen > 0 && button === 0, 'M2 詳細に「サムネイルを更新」のボタンが無い', `詳細 ${detailOpen} / ボタン ${button}`)
}

const menuOf = process.argv.find((a) => a.startsWith('--menu-of='))?.split('=').slice(1).join('=')

// 作成メニューから施策を作り、作成 API の応答の ID を返す
const createGuide = async (kind, name, apiPath) => {
  await page.getByRole('button', { name: /作成/ }).first().click()
  await page.waitForTimeout(800)
  await page.locator('.listRow').filter({ hasText: kind }).locator('visible=true').first().click()
  await page.waitForTimeout(800)
  const adminCreate = page.locator('.listRow').filter({ hasText: '管理画面で作成' }).locator('visible=true').first()
  if (await adminCreate.isVisible().catch(() => false)) {
    await adminCreate.click()
    await page.waitForTimeout(1000)
  }
  const inputs = page.locator('input:visible')
  await inputs.first().waitFor({ state: 'visible', timeout: 15000 })
  await inputs.nth(0).fill(name)
  const urlInput = page.locator('input[placeholder*="https"]:visible').first()
  if (await urlInput.isVisible().catch(() => false)) await urlInput.fill(`${product.demoUrl}&onbs2479=1`)
  const res = page.waitForResponse((r) => r.request().method() === 'POST' && new RegExp(`${apiPath}(\\?|$)`).test(r.url()), { timeout: 30000 })
  await page.getByRole('button', { name: '作成', exact: true }).last().click()
  const id = (await (await res).json()).id
  if (!id) throw new Error(`${kind} の id が取れない`)
  console.log(`作成: ${name} id = ${id}`)
  return id
}

// 詳細画面に移ってから数秒のあいだに出た通知の文言を集める
const collectNotices = async (ms) => {
  const seen = new Set()
  const end = Date.now() + ms
  while (Date.now() < end) {
    for (const t of await page.locator('.c-notice__txt').allInnerTexts().catch(() => [])) seen.add(t.trim())
    await page.waitForTimeout(300)
  }
  return [...seen]
}

try {
  // ログインが切れていたら、人がログインするのを待つ（WAF がヘッドレスのログインを止めるため）
  await page.goto(new URL('/guides', c.manage.url).href, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(4000)
  if (/\/login/.test(new URL(page.url()).pathname)) {
    console.log('ログイン待ち（エージェント用の Chrome でログインしてください）')
    await page.waitForURL((u) => !/\/login/.test(u.pathname) && !/two-factor|tfa|auth/.test(u.pathname), { timeout: 8 * 60 * 1000 })
    await page.waitForFunction(() => !!localStorage.getItem('api_token'), null, { timeout: 60000 })
  }
  await openGuideList(page, product, c.manage, ENV.accountName)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(3000)
  await shoot('1_list')

  // M1: カードの画像
  const srcs = await page.locator('.contentCapture img').evaluateAll((els) => els.map((e) => e.getAttribute('src') ?? ''))
  const fresh = srcs.filter((s) => s.includes('/manage/thumbnail/'))
  const old = srcs.filter((s) => s.includes('/manage/screenshot/'))
  record(srcs.length > 0 && old.length === 0, 'M1 カードの画像が撮影 Lambda の画像', `画像 ${srcs.length} 枚 / 新しい仕組み ${fresh.length} / 古い仕組み ${old.length}`)
  if (process.argv.includes('--list-only')) throw Object.assign(new Error('done'), { done: true })
  if (process.argv.includes('--hint-only')) {
    const hintName = buildTourName('ONBS-2479', 'ヒントの警告')
    const hintId = await createGuide('ヒント', hintName, '/hints')
    await page.waitForURL(/\/hints\/\d+/, { timeout: 30000 })
    const hintNotices = await collectNotices(6000)
    record(hintNotices.some((t) => t.includes(HINT_WARNING)), 'M5 セレクターが空の警告が出る', hintNotices.join(' / ') || '通知なし')
    record((await page.locator('.c-guideEditOption.is-open').count()) > 0, 'M5 オプションのパネルが開く')
    console.log(JSON.stringify({ hintId }))
    throw Object.assign(new Error('done'), { done: true })
  }
  if (menuOf) {
    await checkMenuAndDetail(menuOf)
    throw Object.assign(new Error('done'), { done: true })
  }

  // M3・M5 の前に一覧へ戻る
  await openGuideList(page, product, c.manage, ENV.accountName)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(2000)

  // M3: ツアーを作る
  const tourName = buildTourName('ONBS-2479', 'サムネイル')
  const tourId = await createGuide('ツアー', tourName, '/tours')
  await page.waitForURL(new RegExp(`/tours/${tourId}`), { timeout: 30000 })
  const tourUrl = new URL(page.url())
  const tourNotices = await collectNotices(5000)
  await shoot('3_tour_detail')
  record(tourUrl.search === '', 'M3 作成後の URL に ?type=new が付かない', `${tourUrl.pathname}${tourUrl.search}`)
  record(!tourNotices.some((t) => t.includes('サムネイル')), 'M3 「サムネイルを作成中」の通知が出ない', tourNotices.join(' / ') || '通知なし')

  // M6・M4: 一覧で、作ったツアーのカードを見る（撮影 Lambda が付けるまで待つ）
  let card = null
  let emptyText = null
  for (let i = 0; i < 12; i++) {
    await openGuideList(page, product, c.manage, ENV.accountName)
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.waitForTimeout(2000)
    card = await readCard(tourName)
    if (card?.empty && !emptyText) emptyText = card.empty
    if (card?.src) break
    await page.waitForTimeout(5000)
  }
  await shoot('4_list_after_create')
  record(Boolean(card?.src?.includes(`/manage/thumbnail/tours/${tourId}/`)), 'M4 作ったツアーに撮影 Lambda の画像が付く', card?.src ?? 'まだ付いていない')
  // A2: エディタ API でステップを 1 つ足す（エディタ拡張の保存と同じ経路。今の撮影 API を呼んでいた所）
  const token = await page.evaluate(async ({ productId, manageApi }) => {
    const res = await fetch(`${manageApi}/v1/operation-token`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Onboarding-API-Token': localStorage.getItem('api_token') ?? '' },
      body: JSON.stringify({ product_id: productId, operation_token: '' }),
    })
    return (await res.json()).operation_token
  }, { productId: product.productId, manageApi: ENV.manageApiBase })
  const editorApi = (method, p, body) => page.evaluate(async ({ base, method, p, body, token }) => {
    const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'x-onboarding-operation-token': token }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, json: await res.json().catch(() => null) }
  }, { base: ENV.editorApiBase, method, p, body, token })
  const tour = await editorApi('GET', `/tours/${tourId}`)
  const goalId = tour.json?.steps_json_src?.goals?.[0]?.id
  const added = await editorApi('POST', '/steps', { tour_id: tourId, goal_id: goalId, step_index: 1 })
  console.log(`エディタ API でステップを足した: ${added.status} ${new Date().toISOString()}`)
  record(added.status < 400, 'A2 エディタ API でステップを足せる', String(added.status))

  await checkMenuAndDetail(tourName)
  record(emptyText === null || /サムネイルがありません。.*作成・編集のあと、少し待つと自動で生成されます。/.test(emptyText), 'M6 付く前のカードの案内', emptyText ?? '付く前のカードを見られなかった（すぐ付いた）')

  // M5: ヒントを作る（M2 で開いた詳細を閉じるため、一覧を開き直してから作る）
  await openGuideList(page, product, c.manage, ENV.accountName)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(2000)
  const hintName = buildTourName('ONBS-2479', 'ヒントの警告')
  const hintId = await createGuide('ヒント', hintName, '/hints')
  await page.waitForURL(/\/hints\/\d+/, { timeout: 30000 })
  const hintNotices = await collectNotices(6000)
  const optionOpen = await page.locator('.c-guideEditOption.is-open').count()
  await shoot('5_hint_detail')
  record(hintNotices.some((t) => t.includes(HINT_WARNING)), 'M5 セレクターが空の警告が出る', hintNotices.join(' / ') || '通知なし')
  record(optionOpen > 0, 'M5 オプションのパネルが開く', `開いているパネル ${optionOpen}`)

  console.log(JSON.stringify({ tourId, hintId }))
} catch (e) {
  if (!e?.done) record(false, '実行中に失敗', String(e?.message ?? e).slice(0, 200))
} finally {
  await page.close().catch(() => {})
  await browser.close().catch(() => {})
  const ng = results.filter((r) => !r.ok).length
  console.log(`\n${results.length - ng}/${results.length} 件 OK（成果物: ${outDir}）`)
  process.exit(ng ? 1 : 0)
}
