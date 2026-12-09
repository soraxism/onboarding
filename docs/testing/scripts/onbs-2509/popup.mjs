/**
 * ONBS-2509 の確認用ポップアップを、検証用プロダクト（新 TS: dev 248 / 本番 392）に作る・公開する・消す。
 *
 * 管理画面のログインは人が chrome-agent で済ませておく（WAF の Bot Control が headless のログインを止めるため）。
 * このスクリプトは chrome-agent（127.0.0.1:9223）につなぎ、ログイン済みの画面から管理 API・editor API を呼ぶ。
 *
 *   node docs/testing/scripts/onbs-2509/popup.mjs --env=prod --action=create          # 作成して 2 ステップにする（--product=legacy で旧版）
 *   node docs/testing/scripts/onbs-2509/popup.mjs --env=prod --action=publish --tour=<ID>
 *   node docs/testing/scripts/onbs-2509/popup.mjs --env=prod --action=delete --tour=<ID>  # アーカイブして削除
 *
 * 名前は「[自動検証] ONBS-2509_YYYYMMDD_確認用ポップアップ」。delete は、この名前のものしか消さない。
 *
 * 注意: 自動表示条件の無いポップアップは、公開のときに「自動表示条件が設定されていません」の確認が出て、
 * OK のあとにもう 1 つ確認が続く。publish は、画面でいちばん手前の「OK」の位置をマウスで押すのを繰り返す
 * （Playwright のロケーターでは押せなかった。2026-12-09）。止まったら chrome-agent の画面で人に公開してもらう。
 * 止まったまま閉じると「公開設定中」のロックが残ることがある。
 * chrome-agent は全セッションで共有なので、起動中なら使う前にほかのセッションが使っていないかを確かめる。
 */
import { loadCredentials, loadPlaywright, prepareArtifactDir } from '../lib/env.mjs'
import { getEnv, applyBasicAuthByHost, openGuideList, buildTourName, isGeneratedTourName, shoot } from '../lib/manage.mjs'

setTimeout(() => {
  console.error('タイムアウト')
  process.exit(2)
}, 240000)

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const ENV = getEnv(arg('env') ?? 'dev')
// --product=legacy で旧版（dev 247 / 本番 391）。既定は新 TS（dev 248 / 本番 392）
const product = ENV.products[arg('product') ?? 'next']
const action = arg('action')
const tourIdArg = arg('tour') ? Number(arg('tour')) : null
// --type=TOUR で確認用のツアー（ツアー B 役のゴール用）を作る。既定はポップアップ
const guideType = arg('type') === 'TOUR' ? 'TOUR' : 'POPUP'
if (!['create', 'publish', 'delete'].includes(action)) throw new Error('--action=create|publish|delete が必要')
if (action !== 'create' && !tourIdArg) throw new Error('--tour=<ID> が必要')

const c = loadCredentials(ENV.key)
const dir = prepareArtifactDir(`onbs-2509-popup-${ENV.key}-${action}`)
const browser = await loadPlaywright().chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 15000 })
const context = browser.contexts()[0]
await applyBasicAuthByHost(context, c)
const page = await context.newPage()

const manageApi = (method, path, body) =>
  page.evaluate(async ({ base, method, path, body }) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Onboarding-API-Token': localStorage.getItem('api_token') ?? '' },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: res.status, text: await res.text() }
  }, { base: `${ENV.manageApiBase}/v1`, method, path, body })
const parse = (r) => {
  try {
    return JSON.parse(r.text)
  } catch {
    return {}
  }
}

try {
  await openGuideList(page, product, c.manage, ENV.accountName)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(3000)

  if (action === 'create') {
    const name = buildTourName('ONBS-2509', guideType === 'TOUR' ? '確認用ツアー' : '確認用ポップアップ')
    const created = await manageApi('POST', '/tours', {
      guide_title: name,
      device: 'PC',
      start_url: product.demoUrl,
      memo: 'ONBS-2509 の本番確認用。確認後に削除する',
      product_id: product.productId,
      content_block_class_name: 'onb-content-block',
      tour_type: guideType,
    })
    console.log('作成:', created.status, created.text.slice(0, 200))
    const tourId = parse(created).id
    if (!tourId) throw new Error('作成に失敗')

    // editor-api でステップを 1 つ足して 2 ステップにする
    const token = await page.evaluate(async ({ productId, base }) => {
      const res = await fetch(`${base}/v1/operation-token`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Onboarding-API-Token': localStorage.getItem('api_token') ?? '' },
        body: JSON.stringify({ product_id: productId, operation_token: '' }),
      })
      return (await res.json()).operation_token
    }, { productId: product.productId, base: ENV.manageApiBase })
    if (!token) throw new Error('operation_token が取れない')
    const editor = (method, path, body) =>
      page.evaluate(async ({ base, method, path, body, token }) => {
        const res = await fetch(base + path, {
          method,
          headers: { 'Content-Type': 'application/json', 'x-onboarding-operation-token': token },
          body: body ? JSON.stringify(body) : undefined,
        })
        return { status: res.status, text: await res.text() }
      }, { base: ENV.editorApiBase, method, path, body, token })
    const tour = parse(await editor('GET', `/tours/${tourId}`))
    const goal = tour.steps_json_src?.goals?.[0]
    console.log('ゴール:', goal?.id, goal?.type, 'steps=', goal?.steps?.length)
    if ((goal?.steps?.length ?? 0) < 2) {
      const add = await editor('POST', '/steps', { tour_id: tourId, goal_id: goal.id, step_index: 2 })
      console.log('ステップ追加:', add.status)
    }
    const after = parse(await editor('GET', `/tours/${tourId}`))
    const g = after.steps_json_src?.goals?.[0]
    console.log('最終:', g?.id, g?.type, 'steps=', g?.steps?.length)
    console.log('\ntourId:', tourId, '/ goalId:', g?.id)
  }

  if (action === 'publish') {
    const detail = parse(await manageApi('GET', `/tours/${tourIdArg}/details`))
    if (!isGeneratedTourName(detail.title ?? '') || !(detail.title ?? '').includes('ONBS-2509_')) throw new Error(`検証用の名前ではない: ${detail.title}`)
    // ポップアップの編集画面は /popups/{id}（ツアーの /tours/{id} とは別）
    const kindPath = detail.type === 'POPUP' || guideType === 'POPUP' ? 'popups' : 'tours'
    await page.goto(new URL(`/${kindPath}/${tourIdArg}`, c.manage.url).href, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.locator('.publishBtn__base, .publishBtn__b').first().waitFor({ state: 'visible', timeout: 30000 })
    await page.waitForTimeout(1000)
    await shoot(page, dir, '01_edit')
    // ヘッダーの「公開する」→「公開設定」ダイアログの「公開する」
    await page.locator('.publishBtn__base, .publishBtn__b').first().click()
    const modal = page.locator('.c-modal', { has: page.getByText('公開設定', { exact: true }) })
    await modal.getByRole('button', { name: /^(再)?公開する$/ }).first().click()
    // ポップアップは自動表示条件が無いと「自動表示条件が設定されていません」の確認が出て、OK のあとにも確認が続く。
    // 確認では changeGoal で起動するので条件は要らない。出てくる OK を順に押す。
    // OK は Playwright のロケーターで引くと押せないことがあった（2026-12-09）ので、
    // 画面上でいちばん手前にある「OK」の位置を求めて、マウスで押す
    const findTopmostOk = () =>
      page.evaluate(() => {
        const hits = []
        const walk = (root) => {
          for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) walk(el.shadowRoot)
            if ((el.textContent ?? '').trim() !== 'OK') continue
            if ([...el.children].some((ch) => (ch.textContent ?? '').trim() === 'OK')) continue
            const r = el.getBoundingClientRect()
            if (r.width === 0 || r.height === 0) continue
            const x = r.left + r.width / 2
            const y = r.top + r.height / 2
            const top = document.elementFromPoint(x, y)
            if (top && (top === el || el.contains(top) || top.contains(el))) hits.push({ x, y, tag: el.tagName })
          }
        }
        walk(document)
        return hits[hits.length - 1] ?? null
      })
    const settingsVisible = () => page.getByText('公開設定', { exact: true }).first().isVisible().catch(() => false)
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(2500)
      if (!(await settingsVisible())) break
      const ok = await findTopmostOk()
      console.log(`確認 ${i + 1}:`, ok ? `OK（${ok.tag}）を押す` : 'OK が見つからない')
      await shoot(page, dir, `02_confirm-${i + 1}`)
      if (!ok) continue
      await page.mouse.click(ok.x, ok.y)
    }
    await page.getByText('公開設定', { exact: true }).first().waitFor({ state: 'hidden', timeout: 120000 })
    await shoot(page, dir, '02_published')
    console.log('公開した:', tourIdArg)
  }

  if (action === 'delete') {
    const detail = parse(await manageApi('GET', `/tours/${tourIdArg}/details`))
    const name = detail.title ?? ''
    console.log('名前:', name)
    if (!isGeneratedTourName(name) || !name.includes('ONBS-2509_')) throw new Error('検証用の名前ではないので消さない')
    const archived = await manageApi('PUT', `/tours/${tourIdArg}/state`, { product_id: product.productId, state: 'archive' })
    console.log('アーカイブ:', archived.status)
    if (archived.status >= 400) throw new Error('アーカイブに失敗')
    const del = await manageApi('DELETE', `/tours/${tourIdArg}`)
    console.log('削除:', del.status, del.text.slice(0, 120))
  }
} catch (e) {
  console.log('ERROR', e.message)
  await shoot(page, dir, 'error').catch(() => {})
} finally {
  await page.close().catch(() => {})
  await browser.close().catch(() => {})
  process.exit(0)
}
