/**
 * ONBS-2509 の下調べ（読み取りのみ）。
 * 新 TS（248）のデモサイトで、ガイドのデータを返す応答の URL と JSON の形（opt.tourID の位置、ポップアップのステップの loc）を出す。
 */
import { loadCredentials } from '../lib/env.mjs'
import { getEnv, launchBrowser } from '../lib/manage.mjs'

setTimeout(() => process.exit(2), 90000)

const ENV = getEnv('dev')
const product = ENV.products.next
const c = loadCredentials('dev')
const { browser, context } = await launchBrowser({ credentials: c.demo, headless: true })
await context.route(/log\.gif/, (r) => r.abort())
const page = await context.newPage()

page.on('response', async (res) => {
  const url = res.url()
  if (!/onboarding-app\.io/.test(url) || /\.js(\?|$)|\.css|log\.gif|sync/.test(url)) return
  let shape = ''
  try {
    const j = await res.json()
    const findOpt = (o) => (o && o.res_data && o.res_data.opt ? o.res_data : null)
    const root = findOpt(j)
    shape = JSON.stringify({
      keys: Object.keys(j).slice(0, 15),
      rootKeys: root ? Object.keys(root).slice(0, 20) : null,
      tourID: root?.opt?.tourID,
      popupSteps: root?.steps?.goals
        ?.filter((g) => g.type === 'POPUP')
        .map((g) => ({ id: g.id, steps: g.steps.map((s) => ({ id: s.id, loc: s.loc, target: s.target ?? s.element ?? null })) })),
    })
  } catch {
    shape = '(not json)'
  }
  console.log(res.status(), new URL(url).host + new URL(url).pathname, shape.slice(0, 1500))
})

await page.goto(product.demoUrl, { waitUntil: 'load' })
await page.waitForTimeout(6000)
await browser.close()
process.exit(0)
