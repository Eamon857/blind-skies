// node online-check.mjs https://your-service.onrender.com
// Creates one disposable room. All play, reconnection and replay use the UI.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as playwrightExpect } from '@playwright/test'

if (!process.argv[2]) throw new Error('Usage: node online-check.mjs <baseUrl>')
const base = new URL(process.argv[2])
if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password) throw new Error('Expected an HTTP(S) game URL')
base.hash = ''
base.search = ''
const out = fileURLToPath(new URL('./output/blind-online/', import.meta.url))
const expect = playwrightExpect.configure({ timeout: 30000 })
const action = (page, name) => page.locator('[data-do="' + name + '"]')
const tap = (page, name) => action(page, name).tap()
const square = (page, grid, i) => page.locator('.board.' + grid + ' [data-cell="' + i + '"]')
const errors = []

// Different fleets share their first five hit positions. Test salvos are fixed
// in advance so each mobile client can play without seeing its opponent's data.
const layouts = [
  { centers: [31, 64, 61], cells: [22,29,30,31,32, 33,40,48,49,50, 55,63,64,65,73, 52,60,61,62,70, 79] },
  { centers: [60, 30, 23], cells: [22,29,30,31,32, 21,39,14,23,24, 41,51,58,59,60, 61,62,69,77,78, 79] }
]

async function mobile(browser, width, height) {
  const page = await browser.newPage({
    viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce',
    serviceWorkers: 'block'
  })
  page.setDefaultTimeout(30000)
  page.setDefaultNavigationTimeout(120000)
  page.on('pageerror', e => errors.push(width + 'px ' + e.message))
  return page
}

async function capture(page, name) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(Array.from(document.images, img => img.decode()))
  })
  await page.screenshot({ path: join(out, name + '.png'), fullPage: true, animations: 'disabled' })
}

async function roomAction(page, name, locator) {
  const [response] = await Promise.all([
    page.waitForResponse(res => {
      const req = res.request()
      return req.method() === 'POST' && new URL(res.url()).pathname === '/api' &&
        req.postDataJSON()?.action === name
    }),
    locator.tap()
  ])
  assert.ok(response.ok(), name + ' failed with HTTP ' + response.status())
  return response.json()
}

async function place(page, seat) {
  await expect(page.locator('.board.place')).toBeVisible()
  await tap(page, 'clear')
  // Clearing selects B first, then S and F in turn.
  for (const center of layouts[seat].centers) await square(page, 'place', center).tap()
  await expect(page.locator('.place .airframe')).toHaveCount(3)
  await expect(page.locator('.place .cell.plane')).toHaveCount(21)
  await capture(page, seat ? 'guest-360-place' : 'host-390-place')
  await tap(page, 'lock')
}

async function checkTurn(page, seat, round) {
  await expect(page.locator('#app .round')).toContainText('第 0' + round + ' 回合')
  await expect(page.locator('.board.attack button[data-cell]')).toHaveCount(81)
  await expect(page.locator('.attack .airframe, .attack .cell.plane')).toHaveCount(0)
  await expect(page.locator('.own .airframe')).toHaveCount(3)
  const mine = await page.locator('.own .cell.plane').evaluateAll(nodes => nodes.map(n => +n.dataset.cell))
  assert.deepEqual(mine.sort((a, b) => a - b), [...layouts[seat].cells].sort((a, b) => a - b))
  for (const board of ['own', 'attack']) {
    await expect(page.locator('.' + board + ' .hit')).toHaveCount((round - 1) * 5)
  }
}

async function aim(page, seat, round) {
  await checkTurn(page, seat, round)
  const targets = layouts[1 - seat].cells.concat(0, 1, 2, 3)
  for (const i of targets.slice((round - 1) * 5, round * 5)) await square(page, 'attack', i).tap()
  await expect(action(page, 'fire')).toBeEnabled()
}

async function replay(page, seat) {
  await expect(page.locator('.finish h2')).toContainText('平局')
  await expect(page.locator('.review .airframe')).toHaveCount(6)
  await expect(page.locator('.review .hit')).toHaveCount(42)
  await capture(page, seat ? 'guest-360-result' : 'host-390-result')
  await tap(page, 'prev')
  await expect(page.locator('.film input')).toHaveValue('4')
  await expect(page.locator('.review .hit')).toHaveCount(40)
  await tap(page, 'impacts')
  await expect(page.locator('.review .hit')).toHaveCount(0)
  await expect(page.locator('.review .airframe')).toHaveCount(6)
  if (seat) await capture(page, 'guest-360-replay')
  await tap(page, 'impacts')
  await tap(page, 'next')
  await expect(page.locator('.review .hit')).toHaveCount(42)
}

await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
let host, guest, cleanup
try {
  host = await mobile(browser, 390, 844)
  guest = await mobile(browser, 360, 800)
  // Capture the game's actual share link without touching the system clipboard.
  await host.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: {writeText: async value => { window.testInvitation = value }}
    })
  })
  const both = fn => Promise.all([host, guest].map((page, i) => fn(page, i)))
  // Allow one cold start for a sleeping service before making any changes.
  console.log('Opening', base.origin)
  await host.goto(base.href)
  await expect(action(host, 'play:net')).toBeVisible({ timeout: 90000 })
  for (const name of ['play:net', 'mode:classic', 'speed:5', 'order:sync']) await tap(host, name)
  const created = await roomAction(host, 'create', action(host, 'begin'))
  assert.ok(created.seat === 0 && /^[A-Z0-9]{6}$/.test(created.room) && created.token, 'Invalid new room')
  const api = new URL('/api', host.url()).href
  cleanup = { api, data: { action: 'leave', room: created.room, token: created.token } }
  const label = host.locator('.room [data-do="copy"]')
  await expect(label).toContainText(created.room)
  await label.tap()
  const invite = await host.evaluate(() => window.testInvitation)
  assert.equal(invite, base.href + '#' + created.room)
  await guest.goto(invite)
  await expect(guest.locator('#join input')).toHaveValue(created.room)
  await capture(guest, 'guest-360-invite')
  const joined = await roomAction(guest, 'join', action(guest, 'join'))
  assert.ok(joined.room === created.room && joined.seat === 1 && joined.token &&
    joined.token !== created.token && joined.fleet === null, 'Guest did not receive an independent seat')
  console.log('Invitation accepted in an independent 360px mobile session')
  await both(place)
  for (let round = 1; round <= 5; round++) {
    await both((page, seat) => aim(page, seat, round))
    if (round === 1) {
      await tap(host, 'fire')
      await expect(host.locator('.centerbox h2')).toContainText('等待对手行动')
      await host.reload()
      await expect(host.locator('.room')).toContainText(created.room)
      await expect(host.locator('.centerbox h2')).toContainText('等待对手行动')
      await expect(guest.locator('.own .hit, .own .miss')).toHaveCount(0)
      await expect(guest.locator('.attack .aim')).toHaveCount(5)
      await tap(guest, 'fire')
      await checkTurn(guest, 1, 2)
      await guest.reload()
      await checkTurn(guest, 1, 2)
      await capture(guest, 'guest-360-reconnected')
      console.log('Restored a locked order and the other player’s resolved board after refresh')
    } else {
      if (round === 3) await capture(host, 'host-390-battle')
      await both(page => tap(page, 'fire'))
    }
  }
  await both(replay)
  assert.deepEqual(errors, [])
  console.log('Five simultaneous salvos, private boards, draw and replay passed')
  const left = await roomAction(host, 'leave', host.locator('.finish [data-do="home"]'))
  assert.equal(left.ok, true)
  cleanup = null
  await both(page => expect(action(page, 'begin')).toBeVisible())
  console.log('Test room closed. Screenshots:', out)
} catch (error) {
  for (const [name, page] of [['host', host], ['guest', guest]]) {
    if (page && !page.isClosed()) await page.screenshot({
      path: join(out, name + '-failed.png'), fullPage: true, timeout: 5000
    }).catch(() => {})
  }
  throw error
} finally {
  // A failed UI check may leave the test match open. This fallback only knows
  // the room and owner credentials obtained by this invocation's create action.
  if (cleanup) {
    try {
      const res = await host.request.post(cleanup.api, { data: cleanup.data, timeout: 12000, maxRedirects: 0 })
      if (!res.ok() && res.status() !== 404) console.warn('Room cleanup HTTP ' + res.status())
    } catch { console.warn('Could not confirm cleanup of the temporary room') }
  }
  await browser.close()
}
