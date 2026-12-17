/**
 * ONBS-2536 Cloudflare の WAF で配信を止めたときの見え方を確かめる（dev のみ・読み取りだけ）。
 *
 * 新旧のデモサイト（dev）を開き、配信の入口（dev-api の v1/onboarding-init）と
 * データの取得（dev-v2api の onboarding-init）の応答、STANDSUnit の有無、
 * ガイドの要素の有無、ページのエラー、コンソールのエラーを記録する。
 * あわせて、両方の入口を node から直接呼び、ルールに当たっているか（403）を確かめる。
 *
 *   node docs/testing/scripts/onbs-2536-delivery-block.mjs --phase blocked   # ルールが有効のとき
 *   node docs/testing/scripts/onbs-2536-delivery-block.mjs --phase restored  # ルールを消したあと
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadPlaywright, loadCredentials, ARTIFACT_DIR } from './lib/env.mjs'
import { getEnv } from './lib/manage.mjs'

const phase = process.argv.includes('--phase') ? process.argv[process.argv.indexOf('--phase') + 1] : 'blocked'
if (!['blocked', 'restored'].includes(phase)) {
  console.error('--phase は blocked か restored')
  process.exit(1)
}
const expectBlocked = phase === 'blocked'
const env = getEnv('dev')
const credentials = loadCredentials('dev')

// 接続に失敗したまま残らないように、全体にタイムアウトを付ける
setTimeout(() => {
  console.error('タイムアウト')
  process.exit(2)
}, 180000)

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
const outDir = path.join(ARTIFACT_DIR, `${stamp}_onbs-2536-${phase}`)
fs.mkdirSync(outDir, { recursive: true })

const results = []
const record = (ok, label, detail = '') => {
  results.push({ ok, label, detail })
  console.log(`  ${ok ? 'OK ' : 'NG '} ${label}${detail ? ` — ${detail}` : ''}`)
}

// 1. 入口を直接呼ぶ（ブラウザを通さず、WAF に当たるかだけを見る）
console.log(`\n=== 入口への直接の呼び出し（${phase}）===`)
const direct = [
  { label: 'dev-api /v1/onboarding-init', url: `${env.ignitionBase}?aid=146&pid=247` },
  { label: 'dev-v2api /onboarding-init', url: 'https://dev-v2api.onboarding-app.io/onboarding-init?aid=146&pid=247' },
]
for (const d of direct) {
  const res = await fetch(d.url, { headers: { Referer: env.products.legacy.demoUrl } }).catch((e) => ({ status: `ERR ${e.message}` }))
  const blocked = res.status === 403
  record(expectBlocked ? blocked : !blocked, `${d.label} が${expectBlocked ? '403' : '403 以外'}`, String(res.status))
}

// 2. デモサイトを開いて見え方を記録する
const isV1Init = (url) => /dev-api\.onboarding-app\.io\/v1\/onboarding-init/.test(url)
const isV2Init = (url) => /dev-v2api\.onboarding-app\.io\/onboarding-init/.test(url)

const { chromium } = loadPlaywright()
const browser = await chromium.launch({ headless: true })

for (const product of Object.values(env.products)) {
  console.log(`\n=== ${product.label}（pid=${product.productId}）===`)
  const context = await browser.newContext({
    httpCredentials: { username: credentials.demo.basicId, password: credentials.demo.basicPw },
    locale: 'ja-JP',
    viewport: { width: 1280, height: 900 },
  })
  const page = await context.newPage()
  const v1 = []
  const v2 = []
  page.on('response', (res) => {
    if (isV1Init(res.url())) v1.push(res.status())
    if (isV2Init(res.url())) v2.push(res.status())
  })
  page.on('requestfailed', (req) => {
    if (isV1Init(req.url())) v1.push(`failed:${req.failure()?.errorText}`)
    if (isV2Init(req.url())) v2.push(`failed:${req.failure()?.errorText}`)
  })
  const consoleErrors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 160))
  })
  const pageErrors = []
  page.on('pageerror', (err) => pageErrors.push(String(err.message).slice(0, 160)))

  try {
    await page.goto(product.demoUrl, { waitUntil: 'load' })
    if (expectBlocked) {
      // 止まっているときは STANDSUnit が作られない。作られないことを確かめるため、一定時間だけ待つ
      await page.waitForTimeout(8000)
    } else {
      await page.waitForFunction(() => typeof window.STANDSUnit !== 'undefined', { timeout: 30000 })
      await page.waitForTimeout(6000)
    }

    const state = await page.evaluate(() => ({
      hasUnit: typeof window.STANDSUnit !== 'undefined',
      onbElements: document.querySelectorAll('[class*="stands-"], [id*="stands-"], [class*="onb-"]:not(.onb-link), [id^="onb"]').length,
      bodyTextLength: document.body?.innerText?.length ?? 0,
      title: document.title,
    }))

    record(v1.length > 0, '配信の入口（v1）を呼んでいる', v1.join(',') || '呼んでいない')
    if (expectBlocked) {
      // ブラウザは 403 の HTML をスクリプトとして受け取らず、ORB で読み込みを止める（コンソールにも出ない）
      record(v1.every((s) => s === 403 || s === 'failed:net::ERR_BLOCKED_BY_ORB'), '配信の入口（v1）が 403 か ORB で止まる', v1.join(','))
      record(!state.hasUnit, 'STANDSUnit が作られない', String(state.hasUnit))
      record(v2.length === 0, 'データの取得（v2api）に進まない', v2.join(',') || '0 回')
      record(state.onbElements === 0, 'ガイドの要素が無い', `${state.onbElements} 件`)
    } else {
      record(v1.every((s) => s === 200 || s === 304), '配信の入口（v1）が 200/304', v1.join(','))
      record(state.hasUnit, 'STANDSUnit が作られる', String(state.hasUnit))
      record(v2.length > 0 && v2.every((s) => s === 200), 'データの取得（v2api）が 200', v2.join(',') || '0 回')
    }
    record(state.bodyTextLength > 0, 'ページの本文が表示されている', `${state.bodyTextLength} 文字`)
    record(pageErrors.length === 0, 'ページの JS が例外で落ちていない', pageErrors.join(' / ') || 'なし')
    console.log(`  -- コンソールのエラー ${consoleErrors.length} 件`)
    for (const e of consoleErrors) console.log(`     ${e}`)

    await page.screenshot({ path: path.join(outDir, `${product.key}.png`), fullPage: false })
  } catch (e) {
    record(false, '確認の途中で失敗', e.message.slice(0, 200))
  } finally {
    await page.close()
    await context.close()
  }
}

await browser.close()
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2))
const ng = results.filter((r) => !r.ok).length
console.log(`\n${results.length - ng}/${results.length} 件 OK（${outDir}）`)
process.exit(ng === 0 ? 0 : 1)
