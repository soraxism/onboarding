/**
 * ONBS-2509 の確認の下調べ（読み取りのみ）。
 *
 * 新 TS（248）のデモサイトのトップと、リンク先のページを開き、
 * 配信されるツアー（tourID）・ゴールの ID と種別・件数を出す。
 * log.gif は送らない（落として URL だけ記録する）。
 */
import { loadCredentials, prepareArtifactDir } from '../lib/env.mjs'
import { getEnv, launchBrowser, shoot } from '../lib/manage.mjs'

setTimeout(() => process.exit(2), 120000)

const ENV = getEnv(process.argv.find((a) => a.startsWith('--env='))?.split('=')[1] ?? 'dev')
const product = ENV.products[process.argv.find((a) => a.startsWith('--product='))?.split('=')[1] ?? 'next']
const c = loadCredentials(ENV.key)
const dir = prepareArtifactDir('onbs-2509-probe')
const { browser, context } = await launchBrowser({ credentials: c.demo, headless: true })
await context.route(/log\.gif/, (r) => r.abort())

const page = await context.newPage()
const summarize = async () =>
  page.evaluate(() => {
    const u = window.STANDSUnit
    if (!u || !u.opt) return { loaded: false }
    return {
      loaded: true,
      tourID: u.opt.tourID,
      tour_id: u.tour_id,
      goals: (u.steps?.goals ?? []).map((g) => ({ id: g.id, type: g.type, steps: g.steps?.length ?? 0, title: g.title })),
      onbGoalKeys: Object.keys(localStorage).filter((k) => k.startsWith('onb_goal_')),
    }
  })

await page.goto(product.demoUrl, { waitUntil: 'load' })
await page.waitForTimeout(6000)
console.log('TOP', JSON.stringify(await summarize(), null, 1))
await shoot(page, dir, '01_top')

const links = await page.$$eval('a', (as) => as.map((a) => ({ text: a.textContent.trim(), href: a.href })).filter((a) => a.href.includes('onb-web-refactor')))
console.log('LINKS', JSON.stringify(links, null, 1))

for (const l of links.slice(0, 4)) {
  if (!l.href || l.href === product.demoUrl) continue
  const url = new URL(l.href)
  url.searchParams.set('type', 'new')
  await page.goto(url.toString(), { waitUntil: 'load' })
  await page.waitForTimeout(5000)
  console.log('PAGE', url.toString(), JSON.stringify(await summarize(), null, 1))
}

await page.close()
await browser.close()
process.exit(0)
