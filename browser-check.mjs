// Run from the project checkout with Node and @playwright/test installed.
// BS_SCREENSHOTS=1 node browser-check.mjs
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { createRoomServer } from './server.mjs'

const out = fileURLToPath(new URL('./output/blind-test/', import.meta.url))
const snapshots = process.env.BS_SCREENSHOTS === '1'
const errors = []
const action = (page, name) => page.locator('[data-do="' + name + '"]')
const click = (page, name) => action(page, name).click()
const cell = (page, board, index) => page.locator('.' + board + ' [data-cell="' + index + '"]')
const shots = (page, board = 'attack') => page.locator('.' + board + ' [data-cell]:is(.hit,.miss)')
const both = (pages, fn) => Promise.all(pages.map(fn))

async function open(browser, url, label, mobile = false) {
  // Each page has a separate cookie jar, session storage and reconnect identity.
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 768 },
    isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce'
  })
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(label + ' ' + error.message))
  page.on('response', res => {
    if (res.status() >= 400) errors.push(label + ' HTTP ' + res.status() + ' ' + new URL(res.url()).pathname)
  })
  await page.goto(url)
  await expect(action(page, 'begin')).toBeVisible()
  await click(page, 'sound')
  return page
}

async function inspect(page, name) {
  const issues = await page.evaluate(() => {
    const issues = []
    if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('page overflows horizontally')
    for (const board of document.querySelectorAll('.board')) {
      const slots = [...board.querySelectorAll('[data-cell]')]
      if (slots.length !== 81) issues.push(board.className + ' cells=' + slots.length)
      for (const slot of slots) {
        const { left, right, width, height } = slot.getBoundingClientRect()
        if (!width || !height || left < -1 || right > innerWidth + 1) {
          issues.push(board.className + ' ' + slot.getAttribute('aria-label'))
          break
        }
      }
    }
    return issues
  })
  assert.deepEqual(issues, [], name)
  if (snapshots) await page.screenshot({ path: join(out, name + '.png'), fullPage: true, animations: 'disabled' })
}

async function aim(page, indices) {
  for (const i of indices) await cell(page, 'attack', i).click()
  await expect(action(page, 'fire')).toBeEnabled()
}

async function fire(page, indices) {
  await aim(page, indices)
  await click(page, 'fire')
}

async function prepare(page) {
  await expect(page.locator('.place .plane')).toHaveCount(21)
  await click(page, 'shuffle')
  await expect(action(page, 'lock')).toBeEnabled()
  await click(page, 'clear')
  await expect(action(page, 'lock')).toBeDisabled()
  // Use the same legal formation as in the printed example. The layout is
  // entered solely through the board, so this also checks placement controls.
  for (const [t, center] of [['S', 64], ['F', 61], ['B', 31]]) {
    if (!await page.locator('[data-do="pick:' + t + '"].chosen').count()) await click(page, 'pick:' + t)
    await cell(page, 'place', center).click()
  }
  await expect(page.locator('.place .plane')).toHaveCount(21)
  await expect(action(page, 'lock')).toBeEnabled()
}

async function mobileMatch(browser, url) {
  const p = await open(browser, url, 'solo', true)
  await inspect(p, 'mobile-lobby')
  await click(p, 'rules')
  await expect(p.locator('dialog[open]')).toContainText('双向雷达')
  await p.keyboard.press('Escape')
  await click(p, 'mode:mind')
  await click(p, 'begin')
  await prepare(p)
  await inspect(p, 'mobile-deploy')
  await click(p, 'lock')
  await expect(p.locator('.attack button[data-cell]')).toHaveCount(81)
  await expect(p.locator('.attack .plane')).toHaveCount(0)
  await click(p, 'mark')
  await click(p, 'sketch:F')
  await click(p, 'rotGhost')
  await cell(p, 'attack', 40).click()
  await expect(p.locator('.attack .ghost')).toHaveCount(6)
  await expect(shots(p)).toHaveCount(0)
  await click(p, 'mark')
  await click(p, 'erase')
  await expect(p.locator('.attack .ghost')).toHaveCount(0)
  await p.locator('.target [data-do="mark"]').click()
  await click(p, 'action:radar')
  await cell(p, 'attack', 40).click()
  await expect(p.locator('.attack .scan')).toHaveCount(9)
  await aim(p, [20, 60])
  await inspect(p, 'mobile-radar')
  await click(p, 'fire')
  await expect(shots(p)).toHaveCount(2)
  await click(p, 'action:sweep')
  const burst = [22, 29, 30, 31, 32]
  await fire(p, burst)
  await expect(cell(p, 'attack', 22)).toHaveClass(/\b(hit|miss)\b/)
  let count = 2
  for (const i of burst) {
    count++
    if (await cell(p, 'attack', i).evaluate(el => el.classList.contains('miss'))) break
    await expect(cell(p, 'attack', i)).toHaveClass(/\bhit\b/)
  }
  await expect(shots(p)).toHaveCount(count)
  await click(p, 'history')
  await expect(p.locator('dialog[open]')).toContainText('雷达 E5')
  await p.keyboard.press('Escape')
  await inspect(p, 'mobile-battle')

  // Take ordinary shots at unknown cells, without reading game state or the
  // bot's board. Even if the opponent never scores, the full board is finite.
  let rounds = 2
  while (!await action(p, 'again').isVisible()) {
    assert.ok(rounds < 30, 'match did not finish after covering the board')
    const cells = await p.locator('.attack [data-cell]:not(.hit):not(.miss)').evaluateAll(
      nodes => nodes.map(n => Number(n.dataset.cell)).slice(0, 3)
    )
    assert.ok(cells.length, 'no unplayed cells and match has not ended')
    await fire(p, cells)
    rounds++
    count += cells.length
    await expect(p.locator('[data-do="again"], .attack [data-cell="' + cells[0] + '"]:is(.hit,.miss)').first()).toBeVisible()
    if (!await action(p, 'again').isVisible()) {
      await expect(shots(p)).toHaveCount(count)
      await expect(p.locator('.attack .plane')).toHaveCount(0)
    }
  }
  await inspect(p, 'mobile-result')
  await expect(p.locator('.review .plane')).toHaveCount(42)
  await click(p,'impacts')
  await expect(p.locator('.review .airframe')).toHaveCount(6)
  await expect(p.locator('.review .hit, .review .miss')).toHaveCount(0)
  await click(p,'impacts')
  const film = p.locator('.film input')
  await expect(film).toHaveValue(String(rounds))
  await click(p, 'prev')
  await expect(film).toHaveValue(String(rounds - 1))
  await click(p, 'next')
  await expect(film).toHaveValue(String(rounds))
  await click(p, 'again')
  await expect(action(p, 'lock')).toBeVisible()
  await p.close()
  console.log('Passed mobile mind match, radar, sweep and rematch (' + rounds + ' rounds)')
}

async function handoff(p, seat) {
  await expect(action(p, 'ready')).toBeVisible()
  await expect(p.locator('#app')).toContainText('飞行员 ' + seat)
  await expect(p.locator('[data-cell]')).toHaveCount(0)
  await click(p, 'ready')
}

async function classicPass(browser, url) {
  const p = await open(browser, url, 'local')
  await inspect(p, 'desktop-lobby')
  for (const name of ['play:local', 'mode:classic', 'speed:1', 'order:turn', 'begin', 'lock']) await click(p, name)
  await handoff(p, 2)
  await prepare(p)
  await click(p, 'lock')
  await handoff(p, 1)
  await expect(action(p, 'action:radar')).toHaveCount(0)
  await fire(p, [40])
  await handoff(p, 2)
  await expect(cell(p, 'own', 40)).toHaveClass(/\bhit\b/)
  await expect(shots(p)).toHaveCount(0)
  await fire(p, [0])
  await handoff(p, 1)
  await expect(cell(p, 'attack', 40)).toHaveClass(/\bhit\b/)
  await expect(cell(p, 'own', 0)).toHaveClass(/\bmiss\b/)
  await inspect(p, 'classic-local')
  await p.close()
  console.log('Passed classic one-shot alternating turns and private handoff')
}

async function splitAttack(browser, url) {
  const p = await open(browser, url, 'split', true)
  await p.setViewportSize({ width: 320, height: 568 })
  for (const name of ['mode:tactical', 'level:pro', 'begin', 'lock', 'skip', 'action:split']) await click(p, name)
  await aim(p, [22, 29, 30, 55, 63])
  await inspect(p, 'small-split')
  await click(p, 'fire')
  // Both groups must launch even if the first group immediately misses.
  for (const i of [22, 55]) await expect(cell(p, 'attack', i)).toHaveClass(/\b(hit|miss)\b/)
  await expect(action(p, 'action:split')).toBeDisabled()
  await expect(action(p, 'action:radar')).toBeEnabled()
  await p.close()
  console.log('Passed 320px tactical split volley and shared cooldown')
}

async function room(browser, url, mode) {
  const host = await open(browser, url, mode + '-host')
  const guest = await open(browser, url, mode + '-guest', true)
  const players = [host, guest]
  await both(players, p => click(p, 'play:net'))
  await click(host, 'mode:' + mode)
  if (mode === 'classic') await click(host, 'speed:5')
  await click(host, 'begin')
  const code = (await action(host, 'copy').innerText()).match(/[A-Z0-9]{6}/)?.[0]
  assert.ok(code, 'missing room number')
  await guest.locator('#join input').fill(code)
  await click(guest, 'join')
  await expect(action(guest, 'copy')).toContainText(code)
  await both(players, prepare)
  await both(players, p => click(p, 'lock'))
  return { host, guest, players, code }
}

async function friendMatch(browser, url) {
  const { host, guest, players, code } = await room(browser, url, 'tactical')
  await both(players, p => expect(action(p, 'skip')).toBeVisible())
  await cell(host, 'own', 40).click()
  await expect(host.locator('.own .zone')).toHaveCount(9)
  await click(host, 'declare')
  await expect(action(host, 'declare')).toHaveCount(0)
  await expect(guest.locator('.attack .zone')).toHaveCount(0)
  await click(guest, 'skip')
  await expect(guest.locator('.attack .zone')).toHaveCount(9)
  await expect(host.locator('.attack button[data-cell]')).toHaveCount(81)
  await aim(host, [22, 29, 30, 31])
  await inspect(host, 'host-guard')
  await click(host, 'fire')
  await expect(action(host, 'fire')).toHaveCount(0)
  await host.reload()
  await expect(host.locator('.room')).toContainText(code)
  await expect(action(host, 'fire')).toHaveCount(0)
  await expect(shots(guest, 'own')).toHaveCount(0)
  await fire(guest, [40, 48, 49])
  await expect(action(guest, 'skip')).toBeVisible()
  await click(guest, 'skip')
  await both(players, p => expect(p.locator('.attack button[data-cell]')).toHaveCount(81))
  await expect(shots(host)).toHaveCount(4)
  await expect(shots(guest)).toHaveCount(3)
  await expect(cell(host, 'attack', 31)).toHaveClass(/\bhit\b/)
  await expect(cell(guest, 'own', 31)).toHaveClass(/\bhit\b/)
  await expect(host.locator('#app .report')).toContainText('反击 E4')
  await expect(action(host, 'action:split')).toBeDisabled()
  await guest.reload()
  await expect(action(guest, 'copy')).toContainText(code)
  await expect(shots(guest)).toHaveCount(3)
  await expect(shots(guest, 'own')).toHaveCount(4)
  await inspect(guest, 'guest-reconnected')
  await click(guest, 'action:identify')
  await fire(guest, [40, 48, 50, 22, 29])
  await fire(host, [0, 1, 2])
  await both(players, p => expect(p.locator('#app .round')).toContainText('第 03 回合'))
  await expect(guest.locator('#app .report')).toContainText('属于同一架')
  await expect(host.locator('#app .report')).not.toContainText('属于同一架')
  await both(players, p => p.close())
  console.log('Passed isolated friend sessions, hidden declarations, guard, reload and private identification')
}

async function friendRematch(browser, url) {
  const { host, guest, players, code } = await room(browser, url, 'classic')
  // Both pilots deliberately use the formation entered in prepare(). Their
  // last occupied cell is destroyed on the same fifth round.
  const volleys = [
    [22, 29, 30, 31, 32], [33, 40, 48, 49, 50], [55, 63, 64, 65, 73],
    [52, 60, 61, 62, 70], [79, 0, 1, 2, 3]
  ]
  for (const [turn, salvo] of volleys.entries()) {
    await both(players, async p => {
      await expect(p.locator('#app .round')).toContainText('第 0' + (turn + 1) + ' 回合')
      await fire(p, salvo)
    })
  }
  await both(players, async p => {
    await expect(p.locator('.finish h2')).toContainText('平局')
    await expect(p.locator('.review .hit')).toHaveCount(42)
  })
  await click(host, 'again')
  await expect(action(host, 'again')).toBeDisabled()
  await click(guest, 'again')
  await both(players, async p => {
    await expect(p.locator('.place .plane')).toHaveCount(21)
    await expect(p.locator('.room')).toContainText(code)
    await expect(p.locator('.review')).toHaveCount(0)
    await p.close()
  })
  console.log('Passed simultaneous five-shot draw and same-room rematch')
}

async function hangarAndDrag(browser, url) {
  const p = await open(browser, url, 'hangar')
  await click(p,'look:B')
  await expect(p.locator('.displayJet img')).toHaveAttribute('alt','轰炸机')
  await click(p.locator('dialog'),'look:F')
  await click(p,'look:F1')
  await expect(p.locator('.displayJet img')).toHaveAttribute('alt','战斗机')
  await inspect(p,'hangar')
  await click(p,'close')
  await click(p,'begin')
  await click(p,'clear')
  await action(p,'pick:B').dragTo(cell(p,'place',40))
  await expect(p.locator('.place .B.plane')).toHaveCount(10)
  await cell(p,'place',40).dragTo(cell(p,'place',31))
  await expect(cell(p,'place',22)).toHaveClass(/plane/)
  await click(p, 'pick:S')
  await cell(p,'place',31).click()
  await click(p,'rotate')
  await expect(cell(p,'place',13)).toHaveClass(/plane/)
  await inspect(p,'rotated')
  await p.close()
  console.log('Passed hangar, placement by drag and in-place rotation')
}

const server = createRoomServer()
let browser
try {
  if (snapshots) await mkdir(out, { recursive: true })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome', headless: true, args: ['--mute-audio'] })
  const results = await Promise.allSettled([
    mobileMatch(browser, url), classicPass(browser, url), splitAttack(browser, url),
    friendMatch(browser, url), friendRematch(browser, url), hangarAndDrag(browser,url)
  ])
  const failures = results.filter(r => r.status === 'rejected').map(r => r.reason)
  if (errors.length) failures.push(new Error(errors.join('\n')))
  if (failures.length) throw new AggregateError(failures, 'Blind Skies browser checks failed')
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections?.()
}
