/**
 * ONBS-2479: onbs-2479-setup.mjs で作った検証用ツアーを消す。
 *
 * 名前が「[自動検証] ONBS-2479_」で始まり、プロダクトが 248 のものだけを消す。
 * 管理画面と同じく、アーカイブ（PUT /v1/tours/{id}/state）してから削除する。
 * 削除 API は Cloudflare の配信データのキャッシュを消さないので、公開中のまま消すと配信にキャッシュが残る。
 * アーカイブ（状態の変更）がキャッシュを消す
 * エージェント用の Chrome（chrome-agent）のログインを使う。
 *
 *   node docs/testing/scripts/onbs-2479-cleanup.mjs --tour=<ID>
 */
import { loadCredentials, loadPlaywright } from './lib/env.mjs'
import { getEnv, applyBasicAuthByHost, openGuideList, isGeneratedTourName } from './lib/manage.mjs'

setTimeout(() => { console.error('global timeout'); process.exit(2) }, 5 * 60 * 1000)

const ENV = getEnv('dev')
const product = ENV.products.next
const c = loadCredentials('dev')
const tourId = Number(process.argv.find((a) => a.startsWith('--tour='))?.split('=')[1])
if (!tourId) throw new Error('--tour=<ID> を指定する')

const browser = await loadPlaywright().chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 15000 })
const context = browser.contexts()[0]
await applyBasicAuthByHost(context, c)
const page = await context.newPage()
try {
  await openGuideList(page, product, c.manage, ENV.accountName)
  // プロダクトの切り替え直後は画面が読み込み直される。その最中に fetch すると打ち切られる
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(3000)

  const call = (method, path, body) => page.evaluate(async ({ base, method, path, body }) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Onboarding-API-Token': localStorage.getItem('api_token') ?? '' }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, text: await res.text() }
  }, { base: `${ENV.manageApiBase}/v1`, method, path, body })

  const detail = await call('GET', `/tours/${tourId}/details`)
  const name = (() => { try { return JSON.parse(detail.text)?.title } catch { return null } })()
  console.log('詳細の取得:', detail.status, '/ 名前:', name)
  if (!name || !isGeneratedTourName(name) || !name.includes('ONBS-2479_')) throw new Error('検証用の名前ではないので消さない')

  const archived = await call('PUT', `/tours/${tourId}/state`, { product_id: product.productId, state: 'archive' })
  console.log('アーカイブ:', archived.status, archived.text.slice(0, 200))
  if (archived.status >= 400) throw new Error('アーカイブに失敗したので消さない')

  const del = await call('DELETE', `/tours/${tourId}`)
  console.log('削除:', del.status, del.text.slice(0, 200))
} catch (e) {
  console.log('ERROR', e.message)
} finally {
  await page.close().catch(() => {})
  await browser.close().catch(() => {})
  process.exit(0)
}
