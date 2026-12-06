/**
 * ONBS-2479: 配信 JS の処理を共通の関数へ切り出した変更で、表示が変わらないことを確かめる。
 *
 * 新旧のデモサイト（247 / 248）を、変更前の配信 JS（origin/master のビルド）と今の配信 JS（dev の S3 から取ったもの）で開き、
 * 画面に出たガイドの要素（クラス・位置・大きさ）を、読み込み直後・ランチャーを押したあと・イントロのゴールの行を押したあとで比べる。
 * どちらも dev-api の onboarding-init の応答を差し替えて流し込む。施策は作らない。
 * あわせて、dev の S3 の onboarding-thumbnail.js を読み込み、window.OnbThumbnail.render が関数になるかを見る。
 *
 *   node docs/testing/scripts/onbs-2479-delivery.mjs --before-dir=<origin/master の build/dev/s3>
 *   node docs/testing/scripts/onbs-2479-delivery.mjs --env=prod --before-dir=<本番の S3 から控えた 1 つ前の版>   # リリース後の本番の確認（391・392）
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadPlaywright, loadCredentials, prepareArtifactDir } from './lib/env.mjs'
import { getEnv } from './lib/manage.mjs'

setTimeout(() => { console.error('global timeout'); process.exit(2) }, 10 * 60 * 1000)

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
const beforeDir = arg('before-dir')
if (!beforeDir) throw new Error('--before-dir=<origin/master の build/dev/s3> を指定する')

const envKey = arg('env') ?? 'dev'
const env = getEnv(envKey)
const ASSETS = envKey === 'prod' ? 'https://assets.onboarding-app.io' : 'https://dev-assets.onboarding-app.io'
// 配信 JS を返すエンドポイント（dev-api / api）。この応答を差し替えて、変更前・今の配信 JS を流し込む
const IGNITION_ROUTE = new RegExp(`^${env.ignitionBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
const credentials = loadCredentials('dev')
const outDir = prepareArtifactDir(`onbs-2479-delivery-${envKey}`)
const JS_FILE = { legacy: 'onboarding-init.js', next: 'onboarding-init-next.js' }

const results = []
const record = (ok, label, detail = '') => {
  results.push({ ok, label, detail })
  console.log(`  ${ok ? 'OK ' : 'NG '} ${label}${detail ? ` — ${detail}` : ''}`)
}

// 画面に出ているガイドの要素を、クラス・位置・大きさの文字列にして並べる（数字の入った ID は除く）
const takeSignature = (page) => page.evaluate(() => {
  const pattern = /onb|iguider|stands|introjs|g-shape|float|hint|launcher/i
  const out = []
  for (const el of document.querySelectorAll('body *')) {
    const cls = typeof el.className === 'string' ? el.className : ''
    if (!pattern.test(cls) && !pattern.test(el.id)) continue
    const r = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    if (r.width === 0 || r.height === 0 || style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue
    const name = `${el.tagName.toLowerCase()}.${cls.trim().split(/\s+/).sort().join('.')}${el.id && !/\d/.test(el.id) ? `#${el.id}` : ''}`
    out.push(`${name}@${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`)
  }
  return out.sort()
})

const summarizeData = (page) => page.evaluate(() => {
  const d = window.STANDSUnit?.responseData
  if (!d) return null
  const r = d.res_data ?? {}
  // ヒントとフロートは JSON の文字列で届く
  const parse = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v) } catch { return null } }
  const count = (v) => (Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : 0)
  return { goals: count(r.steps?.goals), hints: count(parse(r.hints)), floats: count(parse(r.onb_floats)) }
})

const { chromium } = loadPlaywright()
const browser = await chromium.launch({ headless: true })

// 1 回分: デモサイトを開き、3 つの時点の要素を取る
const runOnce = async (product, variant) => {
  const context = await browser.newContext({
    httpCredentials: { username: credentials.demo.basicId, password: credentials.demo.basicPw },
    locale: 'ja-JP',
    viewport: { width: 1280, height: 900 },
  })
  const page = await context.newPage()
  // 読み込み方で表示の時刻がずれる（ネットワーク越しだとフロートが 0.8 秒遅れて出る）ので、
  // 今の版も dev の S3 から取ってきて、変更前と同じ差し替えで流し込む
  const body = variant === 'before'
    ? fs.readFileSync(path.join(beforeDir, JS_FILE[product.key]), 'utf-8')
    : await (await context.request.get(`${ASSETS}/js/${JS_FILE[product.key]}?t=${Date.now()}`)).text()
  await page.route(IGNITION_ROUTE, (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body }))
  const errors = []
  page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text().slice(0, 120)))
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 120)}`))

  const stages = {}
  try {
    await page.goto(product.demoUrl, { waitUntil: 'load' })
    await page.waitForFunction(() => typeof window.STANDSUnit !== 'undefined', null, { timeout: 30000 })
    await page.waitForTimeout(6000)
    const data = await summarizeData(page)
    stages.load = await takeSignature(page)
    await page.screenshot({ path: path.join(outDir, `${product.key}_${variant}_1load.png`) })

    const launcher = page.locator('.iguider-btn').first()
    if (await launcher.isVisible().catch(() => false)) {
      await launcher.click()
      await page.waitForTimeout(2500)
      stages.launcher = await takeSignature(page)
      await page.screenshot({ path: path.join(outDir, `${product.key}_${variant}_2launcher.png`) })

      // イントロのゴールの一覧（.stands-gGoals）の先頭の行を押して、ツアーを始める
      const start = page.locator('.stands-gGoals > *:visible').first()
      if (await start.isVisible().catch(() => false)) {
        stages.startLabel = 'ゴールの一覧の先頭の行'
        await start.click()
        await page.waitForTimeout(2500)
        stages.start = await takeSignature(page)
        await page.screenshot({ path: path.join(outDir, `${product.key}_${variant}_3start.png`) })
      }
    }
    return { data, stages, errors }
  } finally {
    await context.close()
  }
}

const diff = (a = [], b = []) => {
  const onlyA = a.filter((x) => !b.includes(x))
  const onlyB = b.filter((x) => !a.includes(x))
  return { same: onlyA.length === 0 && onlyB.length === 0, onlyA, onlyB }
}

for (const product of Object.values(env.products)) {
  console.log(`\n=== ${product.label}（pid=${product.productId}）===`)
  const before = await runOnce(product, 'before')
  const after = await runOnce(product, 'after')
  console.log(`  配信データ: 変更前 ${JSON.stringify(before.data)} / 今 ${JSON.stringify(after.data)}`)
  record(JSON.stringify(before.data) === JSON.stringify(after.data), '配信データの件数が同じ')
  for (const stage of ['load', 'launcher', 'start']) {
    if (!before.stages[stage] && !after.stages[stage]) {
      console.log(`  -- ${stage}: 変更前・今とも、この操作ができなかった（ランチャー・ゴールの行が無い）`)
      continue
    }
    const d = diff(before.stages[stage], after.stages[stage])
    record(d.same, `${stage}: ガイドの要素が同じ`, `変更前 ${before.stages[stage]?.length ?? '-'} 個 / 今 ${after.stages[stage]?.length ?? '-'} 個`)
    if (!d.same) {
      d.onlyA.slice(0, 5).forEach((x) => console.log(`      変更前だけ: ${x}`))
      d.onlyB.slice(0, 5).forEach((x) => console.log(`      今だけ:     ${x}`))
    }
  }
  if (before.stages.startLabel) console.log(`  開始のボタン: 「${before.stages.startLabel}」/「${after.stages.startLabel ?? '-'}」`)
  const newErrors = after.errors.filter((e) => !before.errors.includes(e))
  record(newErrors.length === 0, 'コンソールのエラーが増えていない', `変更前 ${before.errors.length} 件 / 今 ${after.errors.length} 件${newErrors.length ? ` / 増えた: ${newErrors.slice(0, 3).join(' | ')}` : ''}`)
}

// D5: サムネイル用ビルド
console.log('\n=== サムネイル用ビルド ===')
{
  const context = await browser.newContext()
  const page = await context.newPage()
  const res = await context.request.get(`${ASSETS}/js/onboarding-thumbnail.js?t=${Date.now()}`)
  record(res.status() === 200, `${envKey} の S3 の onboarding-thumbnail.js が取れる`, String(res.status()))
  await page.setContent('<!doctype html><html><head></head><body></body></html>')
  await page.addScriptTag({ content: await res.text() })
  const type = await page.evaluate(() => typeof window.OnbThumbnail?.render)
  record(type === 'function', 'window.OnbThumbnail.render が関数', type)
  await context.close()
}

await browser.close()
const ng = results.filter((r) => !r.ok).length
console.log(`\n${results.length - ng}/${results.length} 件 OK（成果物: ${outDir}）`)
process.exit(ng ? 1 : 0)
