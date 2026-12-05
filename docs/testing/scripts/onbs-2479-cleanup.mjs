/**
 * 検証で作ったツアー・ヒントを消す（ONBS-2479・ONBS-2480 で使用）。
 *
 * 名前が「[自動検証] {チケット番号}_」で始まり、確認用プロダクト（dev は 248、本番は 392）のものだけを消す。
 * 管理画面と同じく、アーカイブ（PUT /v1/{tours|hints}/{id}/state）してから削除する。
 * 削除 API は Cloudflare の配信データのキャッシュを消さないので、公開中のまま消すと配信にキャッシュが残る。
 * アーカイブ（状態の変更）がキャッシュを消す。
 * エージェント用の Chrome（chrome-agent）のログインを使う。
 *
 *   node docs/testing/scripts/onbs-2479-cleanup.mjs --ticket=ONBS-2479 --tour=<ID>
 *   node docs/testing/scripts/onbs-2479-cleanup.mjs --ticket=ONBS-2480 --tour=<ID> --hint=<ID>
 */
import { loadCredentials, loadPlaywright } from './lib/env.mjs'
import { getEnv, applyBasicAuthByHost, openGuideList, isGeneratedTourName } from './lib/manage.mjs'

setTimeout(() => { console.error('global timeout'); process.exit(2) }, 5 * 60 * 1000)

// 本番の確認（リリース後）は --env=prod。確認用プロダクトは dev 248 / 本番 392
const ENV = getEnv(process.argv.find((a) => a.startsWith('--env='))?.split('=')[1] ?? 'dev')
const product = ENV.products.next
const c = loadCredentials(ENV.key)
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
const ticket = arg('ticket') ?? 'ONBS-2479'
const targets = [
  ...(arg('tour') ? [{ kind: 'tours', id: Number(arg('tour')) }] : []),
  ...(arg('hint') ? [{ kind: 'hints', id: Number(arg('hint')) }] : []),
]
if (targets.length === 0) throw new Error('--tour=<ID> か --hint=<ID> を指定する')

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

  for (const { kind, id } of targets) {
    // 名前を確かめてから消す。ツアーは詳細の title、ヒントは取得 API の name
    const detail = await call('GET', kind === 'tours' ? `/tours/${id}/details` : `/hints/${id}`)
    const json = (() => { try { return JSON.parse(detail.text) } catch { return {} } })()
    const name = json.title ?? json.name ?? json.contents?.name ?? json.hint?.name
    console.log(`${kind} ${id}: 取得 ${detail.status} / 名前: ${name}`)
    if (!name || !isGeneratedTourName(name) || !name.includes(`${ticket}_`)) {
      console.log(`  検証用の名前ではないので消さない（キー: ${Object.keys(json).join(', ')}）`)
      continue
    }
    const archived = await call('PUT', `/${kind}/${id}/state`, { product_id: product.productId, state: 'archive' })
    console.log(`  アーカイブ: ${archived.status} ${archived.text.slice(0, 120)}`)
    if (archived.status >= 400) { console.log('  アーカイブに失敗したので消さない'); continue }
    const del = await call('DELETE', `/${kind}/${id}`)
    console.log(`  削除: ${del.status} ${del.text.slice(0, 120)}`)
  }
} catch (e) {
  console.log('ERROR', e.message)
} finally {
  await page.close().catch(() => {})
  await browser.close().catch(() => {})
  process.exit(0)
}
