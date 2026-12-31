// The pilot receives a single public View. It never needs a Game, another
// player's plan, or a randomFleet seed to reconstruct its hypotheses.
import { canGuard, placements, types, zone } from './engine.mjs'

const cells = Array.from({ length: 81 }, (_, i) => i)
const zones = cells.map(zone)
const centers = cells.filter(i => zones[i].length)
const planes = []
const byType = types.map(type => placements(type).map(points => {
  // Three 32-bit words suffice for intersections on a 9 by 9 board.
  const mask = [0, 0, 0]
  for (const i of points) mask[i >>> 5] |= 1 << i
  const counts = new Uint8Array(81)
  for (const c of centers) for (const i of zones[c]) counts[c] += points.includes(i)
  const plane = { id: planes.length, type, points, mask, counts }
  planes.push(plane)
  return plane
}))

function overlap(a, b) {
  return (a[0] & b[0]) | (a[1] & b[1]) | (a[2] & b[2])
}

// Infer a player's beliefs, or reconstruct what they could infer about us
// from their attacks. Their private identifications are never available.
function evidence(v, defense) {
  const shots = defense ? v.incoming : v.shots
  const hits = defense ? types.flatMap(t => v.own[t]).filter(i => shots.includes(i)) : v.hits
  const kills = defense ? v.lost : v.kills
  const scans = [], pairs = [], down = {}
  const when = new Uint16Array(81)
  for (const { round, me, them } of v.history) {
    const report = defense ? them : me
    const other = defense ? me : them
    if (report.radar) scans.push([report.radar.center, report.radar.enemy])
    if (other.radar) scans.push([other.radar.center, other.radar.own])
    if (report.identify) pairs.push(report.identify)
    for (const c of report.hits) when[c] = round
    for (const t of report.kills) down[t] = round
  }
  return { shots, hits, kills, scans, pairs, down, when }
}

let opening
function infer(v, defense = false) {
  const { shots, hits, kills, scans, pairs, down, when } = evidence(v, defense)
  const fresh = !shots.length && !scans.length
  if (fresh && opening) return opening

  const seen = new Uint8Array(81)
  for (const i of shots) seen[i] = 1
  for (const i of hits) seen[i] = 2
  // In a legal fleet the planes are disjoint. That makes the number of
  // covered hits and all four possible radar counts additive. Pack them
  // into one lookup key (5 bits for 21 hits, 4 for each 3x3 count).
  const key = (hitsCovered, plane) => {
    let result = hitsCovered
    for (let j = 0; j < scans.length; j++) {
      const [c, count] = scans[j]
      result += (plane ? plane.counts[c] : count) << (5 + j * 4)
    }
    return result
  }
  const target = key(hits.length)
  const keys = new Int32Array(planes.length)
  const candidates = byType.map(options => options.filter(p => {
    let covered = 0, last = 0
    for (const i of p.points) {
      if (seen[i] === 1) return false
      if (seen[i] === 2) covered++
      last = Math.max(last, when[i])
    }
    if ((covered === p.points.length) !== kills.includes(p.type)) return false
    if (down[p.type] && last !== down[p.type]) return false
    for (const { cells: [a, b], same } of pairs) {
      const x = p.points.includes(a), y = p.points.includes(b)
      if (same ? x !== y : x && y) return false
    }
    keys[p.id] = key(covered, p)
    return true
  })).sort((a, b) => a.length - b.length)

  const [first, second, last] = candidates
  const buckets = new Map()
  for (const p of last) {
    if (!buckets.has(keys[p.id])) buckets.set(keys[p.id], [])
    buckets.get(keys[p.id]).push(p)
  }
  const support = new Uint32Array(planes.length)
  // Exact marginal counts. Keep a bounded, evenly spaced sample only for
  // joint estimates (radar entropy and the chance a burst survives).
  let total = 0, stride = 1
  let sample = []
  for (const a of first) for (const b of second) {
    if (overlap(a.mask, b.mask)) continue
    const group = buckets.get(target - keys[a.id] - keys[b.id])
    if (!group) continue
    for (const c of group) {
      if (overlap(a.mask, c.mask) || overlap(b.mask, c.mask)) continue
      support[a.id]++
      support[b.id]++
      support[c.id]++
      if (total % stride === 0) {
        if (sample.length === 256) {
          stride *= 2
          sample = sample.filter((_, i) => !(i % 2))
        }
        sample.push([a, b, c])
      }
      total++
    }
  }
  const prob = new Float64Array(81)
  const finish = new Float64Array(81)
  for (const p of planes) {
    if (!support[p.id]) continue
    const weight = support[p.id] / total
    const free = p.points.filter(i => !seen[i])
    for (const i of free) prob[i] += weight
    if (free.length === 1) finish[free[0]] += weight
  }
  const result = { prob, finish, support, total, sample, free: cells.filter(i => !seen[i]) }
  if (fresh) opening = result
  return result
}

// A guard is announced before seeing the other declaration. Cover likely
// targets, especially where the opponent can finish a plane. Reserve some
// ready turns for split fire and identification instead of guarding on loop.
export function chooseGuard(v, rng = Math.random) {
  if (!canGuard(v) || !v.incoming.length) return null
  const { prob, finish } = infer(v, true)
  let best = null, pressure = 0
  for (const c of centers) {
    let score = rng() * 0.08
    for (const i of zones[c]) score += prob[i] ** 3 + 0.5 * finish[i]
    if (score > pressure) { best = c; pressure = score }
  }
  const alternatives = !v.lost.includes('B') || (!v.lost.includes('S') && v.hits.length >= 2)
  const chance = alternatives ? Math.min(0.5, pressure * 0.24) : 0.95
  return rng() < chance ? best : null
}

function identify(hits, model) {
  let pick, uncertainty = 0.12
  for (let i = 0; i < hits.length; i++) for (let j = 0; j < i; j++) {
    let n = 0
    for (const p of planes) {
      if (model.support[p.id] && p.points.includes(hits[i]) && p.points.includes(hits[j])) {
        n += model.support[p.id]
      }
    }
    const minority = Math.min(n, model.total - n) / model.total
    if (minority > uncertainty) { pick = [hits[j], hits[i]]; uncertainty = minority }
  }
  return pick
}

function scan(v, model, chosen, rng) {
  const incoming = new Set(v.incoming)
  const own = new Set(types.flatMap(t => v.own[t]))
  let pick, best = 1.35
  for (const center of centers) {
    const histogram = new Uint16Array(10)
    for (const [a, b, c] of model.sample) {
      histogram[a.counts[center] + b.counts[center] + c.counts[center]]++
    }
    let score = rng() * 0.12
    for (const n of histogram) if (n) {
      const p = n / model.sample.length
      score -= p * Math.log2(p)
    }
    // Prefer not to reveal a completely empty/full region to the other pilot,
    // and avoid scanning the very area our normal shots are probing.
    const area = zones[center]
    const unknown = area.filter(i => !incoming.has(i))
    const count = unknown.filter(i => own.has(i)).length
    if (count === 0 || count === unknown.length) score -= 0.06 * unknown.length
    score -= 0.13 * chosen.filter(i => area.includes(i)).length
    if (score > best) { best = score; pick = center }
  }
  return pick
}

function riskShots(model, order, danger, splitReady, baseline) {
  const ranks = new Uint8Array(81).fill(255)
  order.forEach((c, i) => { ranks[c] = i })
  const options = planes.map(p => p.points.filter(i => ranks[i] !== 255)
    .sort((a, b) => ranks[a] - ranks[b]))
  const boards = model.sample.map(([a, b, c]) =>
    a.mask.map((word, i) => word | b.mask[i] | c.mask[i]))
  // Rank candidate bursts by expected actual hits, stopping at the first
  // miss on each possible board. Order is committed before any feedback.
  function bestRun(length, exclude = []) {
    let best = null
    for (const list of options) {
      if (list.length < length) continue
      const shots = []
      let ceiling = 0
      for (const i of list) {
        if (exclude.includes(i)) continue
        shots.push(i)
        ceiling += model.prob[i]
        if (shots.length === length) break
      }
      if (shots.length < length || ceiling <= (best?.score ?? 0)) continue
      let hits = 0, exposed = 0
      for (const board of boards) {
        let triggered = false
        for (const i of shots) {
          if (danger.has(i)) triggered = true
          if (!(board[i >>> 5] & (1 << i))) break
          hits++
        }
        if (triggered) exposed++
      }
      const score = (hits - 0.6 * exposed) / boards.length
      if (score > (best?.score ?? 0)) best = { shots, score }
    }
    return best
  }
  let plan, threshold = baseline + 0.08
  const full = bestRun(5)
  if (full && full.score > threshold) {
    plan = { kind: 'sweep', shots: full.shots }
    threshold = full.score + 0.12 // conserve the shared skill cooldown on ties
  }
  if (splitReady) for (const first of [3, 2]) {
    const a = bestRun(first)
    if (!a) continue
    const b = bestRun(5 - first, a.shots)
    if (!b || a.score + b.score <= threshold) continue
    threshold = a.score + b.score
    plan = { kind: 'split', shots: first === 3 ? a.shots.concat(b.shots) : b.shots.concat(a.shots) }
  }
  return plan
}

export function choosePlan(v, rng = Math.random, myGuard = null) {
  if (!v.turn || v.winner !== null) return null
  const model = infer(v)
  const { prob, finish, free } = model
  const count = Math.min(v.config.speed, free.length)
  const ready = v.config.mode === 'tactical' && !v.cooldown
  // Break near-ties differently each game. Never let jitter put an impossible
  // target ahead of a possible one, or a speculative shot ahead of a sure hit.
  const rank = new Float64Array(81)
  for (const i of free) {
    const p = prob[i]
    rank[i] = p > 0.999999 ? 2 + finish[i] + rng() * 0.01 :
      p + (p ? rng() * 0.09 : -rng() * 0.01) + finish[i] * 0.12
  }
  const order = free.slice().sort((a, b) => rank[b] - rank[a])
  const danger = new Set(zones[v.guard] ?? [])
  const value = shots => shots.reduce((s, i) => s + prob[i], 0) - (shots.some(i => danger.has(i)) ? 0.6 : 0)
  let shots = order.slice(0, count)
  if (danger.size && shots.some(i => danger.has(i))) {
    const safe = order.filter(i => !danger.has(i)).slice(0, count)
    if (safe.length === count && value(safe) > value(shots)) shots = safe
  }
  const normal = { kind: 'normal', shots }
  if (myGuard !== null) {
    return { ...normal, guard: myGuard, counter: order.find(i => !shots.includes(i)) }
  }
  if (v.config.mode === 'classic' || !model.total || free.length === count) return normal
  const pair = ready && !v.lost.includes('S') && v.hits.length > 1 && model.total > 1
    ? identify(v.hits, model) : null
  // If even the best three marks are uncertain, learn whether the apparent
  // wing is real before risking a barrage on it.
  if (pair && model.total > 10 && value(shots) < 2.25) return { ...normal, identify: pair }
  const splitReady = ready && !v.lost.includes('B')
  if (free.length >= 5 && v.hits.length && v.hits.length < 18) {
    const burst = riskShots(model, order, danger, splitReady, value(shots))
    if (burst) return burst
  }
  if (pair) return { ...normal, identify: pair }
  if (v.radars && model.total > 12 && count > 1 && prob[shots[count - 1]] < 0.58 &&
      (v.shots.length || rng() < 0.5)) {
    const radar = scan(v, model, shots.slice(0, -1), rng)
    if (radar !== undefined) return { ...normal, shots: shots.slice(0, -1), radar }
  }
  return normal
}

// A more relaxed pilot. Score individual outlines around the hits rather
// than combining them into complete fleets. A nice-looking false wing can
// fool this player even if a distant clue would rule it out.
export function chooseCasual(v, rng = Math.random, myGuard = null) {
  if (!v.turn || v.winner !== null) return null
  const { shots, hits, kills, scans, pairs } = evidence(v, false)
  const tried = new Set(shots), struck = new Set(hits)
  const danger = new Set(zones[v.guard] ?? [])
  const impossible = new Set(shots.filter(i => !struck.has(i)))
  const density = new Float64Array(81).fill(1)
  for (const [center, count] of scans) {
    const area = zones[center]
    const remaining = count - area.filter(i => struck.has(i)).length
    const unknown = area.filter(i => !tried.has(i))
    for (const i of unknown) {
      if (!remaining) impossible.add(i)
      else density[i] *= 0.6 + 2 * remaining / unknown.length
    }
  }
  const heat = new Float64Array(81)
  const leads = []
  for (const { type, points } of planes) {
    if (kills.includes(type) || points.some(i => impossible.has(i))) continue
    if (pairs.some(({ cells: [a, b], same }) => same
      ? points.includes(a) !== points.includes(b)
      : points.includes(a) && points.includes(b))) continue
    const open = points.filter(i => !tried.has(i))
    const n = points.length - open.length
    if (!open.length) continue
    for (const i of open) heat[i] += (1 + n * n) / open.length
    if (n > 0) leads.push({ points, open, n })
  }
  const score = new Float64Array(81)
  const free = cells.filter(i => !tried.has(i))
  for (const i of free) {
    score[i] = heat[i] ? heat[i] * density[i] * (danger.has(i) ? 0.4 : 1) : -rng()
  }
  // Keep a mix of searching and following clues, without firing into regions
  // that a scan or every remaining outline has already ruled out.
  const aimed = free.filter(i => heat[i] > 0)
  const count = Math.min(v.config.speed, free.length)
  const pick = []
  while (pick.length < count + Number(myGuard !== null)) {
    let target, best = -Infinity
    const search = rng() < 0.66
    for (const i of aimed) {
      const weight = search ? rng() : score[i] * (0.25 + rng())
      if (weight > best) { target = i; best = weight }
    }
    if (target === undefined) target = free.find(i => !pick.includes(i))
    pick.push(target)
    if (aimed.includes(target)) aimed.splice(aimed.indexOf(target), 1)
  }
  if (myGuard !== null) return { kind: 'normal', counter: pick.pop(), guard: myGuard, shots: pick }
  const normal = { kind: 'normal', shots: pick }
  if (v.config.mode === 'classic' || free.length === count) return normal

  const ready = v.config.mode === 'tactical' && !v.cooldown
  leads.sort((a, b) => b.n - a.n)
  const aim = points => points.slice().sort((a, b) => score[b] - score[a])
  if (ready && !v.lost.includes('B') && rng() < 0.32) {
    const first = leads.find(l => l.n >= 2 && l.open.length >= 3)
    if (first) {
      const a = aim(first.open).slice(0, 3)
      for (const other of leads) {
        if (other === first) continue
        const b = aim(other.open.filter(i => !a.includes(i))).slice(0, 2)
        if (b.length === 2) return { kind: 'split', shots: a.concat(b) }
      }
    }
  }
  if (rng() < 0.16) {
    const lead = leads.find(l => l.n >= 2 && l.open.length >= 5)
    if (lead) return { kind: 'sweep', shots: aim(lead.open).slice(0, 5) }
  }
  if (ready && !v.lost.includes('S') && rng() < 0.45) {
    for (const lead of leads) {
      if (lead.n < 2) break
      const pair = lead.points.filter(i => struck.has(i)).slice(0, 2)
      if (!pairs.some(p => pair.every(i => p.cells.includes(i)))) return { ...normal, identify: pair }
    }
  }
  if (v.radars && count > 1 && rng() < 0.24) {
    const options = centers.filter(c => !scans.some(([previous]) => previous === c) &&
      zones[c].filter(i => heat[i] > 0).length >= 6)
    if (options.length) {
      return { kind: 'normal', shots: pick.slice(0, -1), radar: options[Math.floor(rng() * options.length)] }
    }
  }
  return normal
}
