// node visual-check.mjs
// Optional overrides: BS_URL (deployed build), BS_HTML (single-file build),
// BS_VISUAL_DIR (screenshots and JSON report) and PW_CHANNEL (defaults to Chrome).
import { chromium, expect } from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { createRoomServer } from './server.mjs'

const here = fileURLToPath(new URL('./', import.meta.url))
const out = resolve(process.env.BS_VISUAL_DIR || join(here, './output/blind-visual'))
const screens = [[390, 844], [320, 568], [1366, 768], [900, 720], [1440, 900], [768, 1024]]
const html = process.env.BS_HTML ? resolve(process.env.BS_HTML) :
  ['.', './output', './output/blind-test']
    .map(folder => resolve(here, folder, '盲空.html')).find(p => existsSync(p))
const action = (page, name) => page.locator('[data-do="' + name + '"]')
const click = (page, name) => action(page, name).click()
const cell = (page, board, i) => page.locator('.board.' + board + ' [data-cell="' + i + '"]')
const boards = {
  home: [], placement: ['place'], guard: ['own'], battle: ['attack', 'own'],
  result: ['review', 'review'], replay: ['review', 'review']
}

// Runs entirely against the rendered document. No access to game state,
// hidden fleet data or bot logic is required for any of the checks.
async function inspect({ width, stage, expected }) {
  const errors = []
  const images = Array.from(document.images)
  const loaded = await Promise.all(images.map(async img => {
    try {
      await img.decode()
      return img.complete && img.naturalWidth > 0 && img.naturalHeight > 0
    } catch { return false }
  }))
  loaded.forEach((ok, i) => {
    if (!ok) errors.push('Image did not decode: ' + (images[i].currentSrc || images[i].src).slice(0, 100))
  })
  await document.fonts.ready
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)
  if (scrollWidth > width + 1 || innerWidth > width + 1) {
    errors.push('Horizontal overflow: viewport ' + width + ', inner ' + innerWidth + ', document ' + scrollWidth)
  }
  const grids = [...document.querySelectorAll('.board')]
  const actual = grids.map(b => b.dataset.board)
  if (actual.join() !== expected.join()) errors.push('Boards: expected ' + expected + ', got ' + actual)
  const details = []
  for (const board of grids) {
    const key = board.dataset.board
    const cells = [...board.querySelectorAll('[data-cell]')]
    const occupied = cells.filter(c => c.classList.contains('plane'))
    const frames = [...board.querySelectorAll('.airframe')]
    const secret = key === 'attack'
    if (cells.length !== 81) errors.push(key + ' grid has ' + cells.length + ' cells')
    if (occupied.length !== (secret ? 0 : 21)) errors.push(key + ' occupied cells: ' + occupied.length)
    if (frames.length !== (secret ? 0 : 3)) errors.push(key + ' visible aircraft: ' + frames.length)
    if (secret && cells.some(c => /侦察机|战斗机|轰炸机/.test(c.getAttribute('aria-label')))) {
      errors.push('Enemy model disclosed through accessible labels')
    }
    board.scrollIntoView({ block: 'center', behavior: 'instant' })
    const rect = board.getBoundingClientRect()
    const planeBoxes = frames.map(f => f.getBoundingClientRect())
    const inside = (box, x, y) => box.left <= x && x <= box.right && box.top <= y && y <= box.bottom
    for (const [i, frame] of frames.entries()) {
      const box = planeBoxes[i]
      const style = getComputedStyle(frame)
      const image = 'img, picture, svg, image, use, canvas'
      const artwork = frame.matches(image) || frame.querySelector(image) ||
        style.backgroundImage.includes('url(') || style.maskImage.includes('url(')
      if (!artwork || box.width < 2 || box.height < 2 || style.visibility === 'hidden' ||
          Number(style.opacity) === 0 || !inside(rect, box.left + box.width / 2, box.top + box.height / 2)) {
        errors.push(key + ' aircraft ' + (i + 1) + ' missing artwork, invisible or outside the board')
      }
    }
    // A transparent overlay can still steal clicks. Hit-test the actual
    // center of every cell, including occupied cells on the declaration board.
    const blocked = [], clipped = []
    for (const c of cells) {
      let box = c.getBoundingClientRect()
      if (box.top < 0 || box.bottom > innerHeight) {
        c.scrollIntoView({ block: 'center', behavior: 'instant' })
        box = c.getBoundingClientRect()
      }
      const x = box.left + box.width / 2, y = box.top + box.height / 2
      if (box.width < 1 || box.height < 1 || box.left < -1 || box.right > width + 1) clipped.push(c.dataset.cell)
      const top = document.elementFromPoint(x, y)
      if (top?.closest('.airframe') || (c.matches('button') && !c.contains(top))) blocked.push(c.dataset.cell)
    }
    if (clipped.length) errors.push(key + ' clipped cells: ' + clipped.join(','))
    if (blocked.length) errors.push(key + ' blocked cells: ' + blocked.join(','))
    // Verify that the artwork follows all three aircraft, not just that
    // there are three images piled up somewhere on the board.
    for (const type of secret ? [] : ['S', 'F', 'B']) {
      const points = occupied.filter(c => c.classList.contains(type))
      if (!points.length) {
        errors.push(key + ' has no cells for ' + type)
        continue
      }
      const centers = points.map(c => {
        const box = c.getBoundingClientRect()
        return [box.left + box.width / 2, box.top + box.height / 2]
      })
      const x = centers.reduce((sum, p) => sum + p[0], 0) / centers.length
      const y = centers.reduce((sum, p) => sum + p[1], 0) / centers.length
      if (!frames.some(f => inside(f.getBoundingClientRect(), x, y))) errors.push(key + ' misaligned ' + type)
    }
    details.push({ key, cells: cells.length, occupied: occupied.length, planes: frames.length, blocked })
  }
  window.scrollTo({ left: 0, top: 0, behavior: 'instant' })
  return { stage, images: images.length, scrollWidth, height: document.documentElement.scrollHeight, boards: details, errors }
}

async function run(browser, url, [width, height], index, offline = false) {
  const id = (offline ? 'offline-' : 'online-') + width + 'x' + height
  const result = { id, checks: [], errors: [] }
  const mobile = width <= 768
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
    reducedMotion: 'reduce', serviceWorkers: 'block', offline
  })
  page.setDefaultTimeout(8000)
  page.on('pageerror', e => result.errors.push(e.message))
  page.on('response', r => {
    if (r.status() >= 400) result.errors.push('HTTP ' + r.status() + ' ' + r.url().slice(0, 130))
  })
  if (offline) page.on('request', req => {
    const target = req.url()
    if (target !== url && !/^(data:|blob:)/.test(target)) {
      result.errors.push('Offline dependency: ' + target.slice(0, 130))
    }
  })
  async function capture(stage) {
    const check = await page.evaluate(inspect, { width, stage, expected: boards[stage] })
    result.checks.push(check)
    result.errors.push(...check.errors.map(error => stage + ' ' + error))
    await page.screenshot({ path: join(out, id + '-' + stage + '.png'), fullPage: true, animations: 'disabled' })
  }
  try {
    await page.goto(url, { waitUntil: 'load' })
    await expect(action(page, 'begin')).toBeVisible()
    if (offline) await expect(action(page, 'play:net')).toBeHidden()
    else await expect(action(page, 'play:net')).toBeVisible()
    await capture('home')
    await click(page, 'sound')
    await click(page, 'mode:tactical')
    await click(page, 'begin')
    await click(page, 'clear')
    // Vary the rotations, retaining the same centers for consistent comparisons.
    for (const [type, center, turns] of [['B', 31, index % 4], ['S', 64, 0], ['F', 61, 1]]) {
      if (!await action(page, 'pick:' + type).evaluate(el => el.classList.contains('chosen'))) {
        await click(page, 'pick:' + type)
      }
      for (let r = 0; r < turns; r++) await click(page, 'rotate')
      await cell(page, 'place', center).click()
    }
    await expect(action(page, 'lock')).toBeEnabled()
    await capture('placement')
    // Actually select an aircraft through the overlay, then put it back.
    await cell(page, 'place', 61).click()
    await expect(action(page, 'pick:F')).toHaveClass(/\bchosen\b/)
    await cell(page, 'place', 61).click()
    await click(page, 'lock')
    await cell(page, 'own', 31).click()
    await expect(page.locator('.board.own .zone')).toHaveCount(9)
    await capture('guard')
    await click(page, 'declare')
    for (const i of [22, 29, 30, 31]) await cell(page, 'attack', i).click()
    await click(page, 'fire')
    await expect(page.locator('.board.attack .cell.hit,.board.attack .cell.miss').first()).toBeVisible()
    await capture('battle')
    let rounds = 1
    while (!await action(page, 'again').isVisible()) {
      if (rounds >= 27) throw new Error('Still playing after covering the board')
      if (await action(page, 'skip').isVisible()) await click(page, 'skip')
      await expect(page.locator('.board.attack .airframe')).toHaveCount(0)
      const targets = await page.locator('.board.attack [data-cell]:not(.hit):not(.miss)')
        .evaluateAll(nodes => nodes.slice(0, 3).map(n => Number(n.dataset.cell)))
      if (!targets.length) throw new Error('No remaining targets')
      for (const i of targets) await cell(page, 'attack', i).click()
      await click(page, 'fire')
      rounds++
    }
    result.rounds = rounds
    await capture('result')
    await click(page, 'prev')
    await expect(page.locator('.film input')).toHaveValue(String(rounds - 1))
    await capture('replay')
  } catch (e) {
    result.errors.push(e.message.slice(0, 1200))
    await page.screenshot({ path: join(out, id + '-failure.png'), fullPage: true }).catch(() => {})
  } finally {
    await page.close()
  }
  console.log(id, result.errors.length ? result.errors : 'passed, ' + result.rounds + ' rounds')
  return result
}

const results = []
let server, browser
try {
  await mkdir(out, { recursive: true })
  let url = process.env.BS_URL
  if (!url) {
    server = createRoomServer()
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    url = 'http://127.0.0.1:' + server.address().port + '/'
  }
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome', headless: true, args: ['--mute-audio'] })
  for (let i = 0; i < screens.length; i += 3) {
    results.push(...await Promise.all(screens.slice(i, i + 3).map((size, j) => run(browser, url, size, i + j))))
  }
  if (html) results.push(await run(browser, pathToFileURL(html).href, screens[0], 0, true))
  else console.log('No 盲空.html found. Set BS_HTML to check a different location.')
  await writeFile(join(out, 'report.json'), JSON.stringify(results, null, 2) + '\n')
  console.log('Visual report:', join(out, 'report.json'))
  if (results.some(r => r.errors.length)) process.exitCode = 1
} finally {
  await browser?.close()
  server?.close()
  server?.closeAllConnections?.()
}
