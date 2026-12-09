/**
 * ONBS-2509 の確認（docs/features/ONBS-2509/2026-12-09_test-checklist.md）。
 *
 * 新 TS（248）のデモサイトで、dev-v2api の応答を書き換えて
 * 「トップとsub_page で別のツアーが配信される」状況を作り、
 * 別のツアーで起動したポップアップを loc 遷移で復帰したときの表示ログ・状態を見る。
 * プロダクトのデータは作らない・変えない。log.gif は送らずに URL だけ記録する。
 *
 * 使い方:
 *   node docs/testing/scripts/onbs-2509/verify.mjs                 # dev の S3 の配信 JS（修正後）
 *   node docs/testing/scripts/onbs-2509/verify.mjs --engine=<path> # 指定のファイルを dev-api の応答に差し込む（修正前の陽性対照）
 *   node docs/testing/scripts/onbs-2509/verify.mjs --env=prod      # 本番の検証用プロダクト 392（リリース後の最終確認）
 *
 * ポップアップ（2 ステップ以上）とツアー B 役のゴール（TOUR）は、配信されたデータから先頭のものを選ぶ。
 */
import fs from 'fs'
import { loadCredentials, prepareArtifactDir } from '../lib/env.mjs'
import { getEnv, launchBrowser, shoot } from '../lib/manage.mjs'

setTimeout(() => {
  console.error('タイムアウト')
  process.exit(2)
}, 180000)

const enginePath = process.argv.find((a) => a.startsWith('--engine='))?.slice('--engine='.length)
const envKey = process.argv.find((a) => a.startsWith('--env='))?.split('=')[1] ?? 'dev'
const label = `${envKey}-${process.argv.find((a) => a.startsWith('--product='))?.split('=')[1] ?? 'next'}-${enginePath ? 'engine-override' : 'deployed'}`
const hostPrefix = envKey === 'prod' ? '' : 'dev-'

const ENV = getEnv(envKey)
// --product=legacy で旧版（dev 247 / 本番 391）。既定は新 TS（dev 248 / 本番 392）
const productKey = process.argv.find((a) => a.startsWith('--product='))?.split('=')[1] ?? 'next'
const product = ENV.products[productKey]
const TOP = product.demoUrl
const subUrl = new URL(TOP)
subUrl.pathname += 'sub_page/'
const SUB = subUrl.toString()
// 配信されたデータから選ぶ（dev と本番でゴール ID が違うため）
// --popup=<goal id> で指定できる（本番で作った確認用ポップアップを使うとき）
let POPUP_GOAL = process.argv.find((a) => a.startsWith('--popup='))?.slice('--popup='.length) ?? null // 2 ステップ以上のポップアップ
let TOUR_B_GOAL = null // ツアー B 役のゴール（TOUR）
const TOUR_B_ID = 'onbs2509-tour-b'
const SYNTHETIC_POPUP_ID = 'onbs2509popup0000000000000000000'

const c = loadCredentials(envKey)
const dir = prepareArtifactDir(`onbs-2509-verify-${label}`)
console.log('成果物:', dir)
const { browser, context } = await launchBrowser({ credentials: c.demo, headless: true })

// 表示ログは送らず、URL の中身だけ記録する
const logs = []
await context.route(/log\.gif/, (route) => {
  const u = new URL(route.request().url())
  const p = Object.fromEntries(u.searchParams)
  logs.push({ at: Date.now(), ref: p.ref, ev: p.ev, ty: p.ty, gid: p.gid, tid: p.tid, tn: p.tn, sid: p.sid, sindex: p.sindex, total_steps: p.total_steps })
  return route.abort()
})

const engineHits = []
const popupDelivered = []
const engineRequests = []
context.on('request', (req) => {
  if (/onboarding-init/.test(req.url()) && !/v2api/.test(req.url())) engineRequests.push(req.url().split('?')[0])
})
// 修正前の陽性対照: dev-api が返すエンジン本体を差し替える
if (enginePath) {
  const body = fs.readFileSync(enginePath, 'utf-8')
  await context.route(`**/${hostPrefix}api.onboarding-app.io/v1/onboarding-init*`, (route) => {
    engineHits.push(route.request().url().split('?')[0])
    return route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body })
  })
}

// ガイドのデータを書き換えて、ページごとに別のツアーが配信される状況を作る
await context.route(`**/${hostPrefix}v2api.onboarding-app.io/onboarding-init*`, async (route) => {
  const res = await route.fetch()
  const json = await res.json()
  let from = ''
  try {
    from = route.request().frame()?.url() ?? ''
  } catch {}
  const rd = json.res_data
  const goals = rd?.steps?.goals ?? []
  // 2 ステップ以上のポップアップが公開されていないとき（本番の 392）は、TOUR のゴールを複製した
  // 確認用のポップアップをこの応答にだけ差し込む。プロダクトのデータは変えない
  if (!POPUP_GOAL && !goals.some((g) => g.type === 'POPUP' && (g.steps?.length ?? 0) >= 2)) {
    const base = goals.find((g) => g.type === 'TOUR' && (g.steps?.length ?? 0) >= 2)
    if (base) {
      const clone = JSON.parse(JSON.stringify(base))
      clone.id = SYNTHETIC_POPUP_ID
      clone.type = 'POPUP'
      clone.title = '[自動検証] ONBS-2509_20261209_確認用ポップアップ'
      goals.push(clone)
    }
  }
  POPUP_GOAL ??= goals.find((g) => g.type === 'POPUP' && (g.steps?.length ?? 0) >= 2)?.id ?? null
  TOUR_B_GOAL ??= goals.find((g) => g.type === 'TOUR' && (g.steps?.length ?? 0) >= 1)?.id ?? null
  const popup = rd?.steps?.goals?.find((g) => g.id === POPUP_GOAL)
  popupDelivered.push({ page: from.includes('/sub_page/') ? 'sub' : 'top', delivered: !!popup })
  if (popup?.steps?.[1]) popup.steps[1].loc = SUB
  if (from.includes('/sub_page/') && rd?.opt) rd.opt.tourID = TOUR_B_ID
  return route.fulfill({ response: res, json })
})

const page = await context.newPage()
const waitEngine = () =>
  // 旧版には isOnboardingJsLoaded が無いので、データと changeGoal が揃ったかで待つ
  page.waitForFunction(() => window.STANDSUnit?.opt?.tourID && window.STANDSUnit?.steps?.goals && typeof window.STANDSMotion?.changeGoal === 'function', null, { timeout: 30000 })
const state = () =>
  page.evaluate((tourB) => ({
    url: location.pathname,
    tourID: window.STANDSUnit?.opt?.tourID,
    optGoal: window.STANDSUnit?.opt?.goal,
    onbGoalB: localStorage.getItem('onb_goal_' + tourB),
    modalVisible: !!document.querySelector('.g-modal-pos'),
    modalText: (document.querySelector('.g-modal-pos')?.textContent ?? '').trim().slice(0, 40),
  }), TOUR_B_ID)
const closeModal = async () => {
  const close = page.locator('.g-modal-pos .gAction > .g-modal-close')
  if (await close.count()) await close.first().click({ force: true }).catch(() => {})
  await page.waitForTimeout(1500)
}

const result = { label }
const requireGoals = () => {
  if (!POPUP_GOAL || !TOUR_B_GOAL) throw new Error(`ゴールが見つからない: popup=${POPUP_GOAL} tour=${TOUR_B_GOAL}`)
  result.goals = { popup: POPUP_GOAL, tourB: TOUR_B_GOAL }
}

// 1. sub_page（ツアー B 役）で TOUR ゴールを起動して閉じ、履歴を作る
await page.goto(SUB, { waitUntil: 'domcontentloaded' })
await waitEngine()
await page.waitForTimeout(2000)
requireGoals()
await page.evaluate((g) => window.STANDSMotion.changeGoal(g), TOUR_B_GOAL)
await page.waitForTimeout(3000)
result.step1 = await state()
await shoot(page, dir, '01_sub_tourB_goal')
await closeModal()

// 2. トップでポップアップを changeGoal で起動する
await page.goto(TOP, { waitUntil: 'domcontentloaded' })
await waitEngine()
await page.waitForTimeout(2000)
await page.evaluate((g) => window.STANDSMotion.changeGoal(g), POPUP_GOAL)
await page.locator('.g-modal-pos .g-modal-next').first().waitFor({ state: 'attached', timeout: 15000 })
await page.waitForTimeout(3000)
result.step2 = await state()
await shoot(page, dir, '02_top_popup_step1')

// 3. ステップ 1 の「次へ」で sub_page へ移る
const logsBefore = logs.length
await Promise.all([
  page.waitForURL(/sub_page/, { timeout: 20000 }),
  page.locator('.g-modal-pos .g-modal-next').first().click({ force: true }),
])
await waitEngine()
await page.waitForTimeout(6000)
result.step3 = await state()
result.subPageLogs = logs.slice(logsBefore).filter((l) => (l.ref ?? '').includes('sub_page') || true)
await shoot(page, dir, '03_sub_popup_step2')

// 7. 最後まで進めて閉じる
for (let i = 0; i < 3; i++) {
  const next = page.locator('.g-modal-pos .g-modal-next')
  if (!(await next.count())) break
  await next.first().click({ force: true }).catch(() => {})
  await page.waitForTimeout(2000)
}
result.end = await state()
await shoot(page, dir, '04_end')

result.engineHits = engineHits.length
result.popupDelivered = popupDelivered
result.engineRequests = [...new Set(engineRequests)]
console.log(JSON.stringify(result, null, 1))
fs.writeFileSync(`${dir}/result.json`, JSON.stringify(result, null, 1))
await page.close()
await browser.close()
process.exit(0)
