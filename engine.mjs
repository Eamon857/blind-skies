// The only authoritative state is Game. Every client operation uses its own View.
export const types = Object.freeze(['S', 'F', 'B'])
const side = 9
const size = side * side
const patterns = {
  S: ['.#.', '###', '.#.'],
  F: ['.#.', '###', '.#.', '.#.'],
  B: ['..#..', '#####', '..#..', '.###.']
}
const cell = n => Number.isInteger(n) && n >= 0 && n < size
const record = x => x !== null && typeof x === 'object' &&
  (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null)
const onlyKeys = (obj, keys) => record(obj) && Object.keys(obj).every(k => keys.includes(k))
const keyOf = cells => [...cells].sort((a, b) => a - b).join(',')

export function coord(index) {
  if (!cell(index)) throw new RangeError('坐标超出棋盘')
  return String.fromCharCode(65 + index % side) + (1 + Math.floor(index / side))
}

export function shape(type, rot = 0) {
  if (!types.includes(type) || !Number.isInteger(rot)) throw new RangeError('机型或方向无效')
  let points = []
  patterns[type].forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') points.push([x, y])
  })
  for (let i = 0; i < (rot % 4 + 4) % 4; i++) {
    const bottom = Math.max(...points.map(p => p[1]))
    points = points.map(([x, y]) => [bottom - y, x])
  }
  return points.sort(([x, y], [a, b]) => y - b || x - a)
}

function enumerate(type) {
  const result = new Map()
  for (let rot = 0; rot < 4; rot++) {
    const offsets = shape(type, rot)
    const right = Math.max(...offsets.map(p => p[0]))
    const bottom = Math.max(...offsets.map(p => p[1]))
    for (let y = 0; y + bottom < side; y++) {
      for (let x = 0; x + right < side; x++) {
        const cells = offsets.map(([dx, dy]) => (y + dy) * side + x + dx)
        result.set(cells.join(','), cells)
      }
    }
  }
  return result
}

const layouts = Object.fromEntries(types.map(t => [t, enumerate(t)]))
const templates = types.flatMap(t => [...layouts[t].values()])
const through = Array.from({ length: size }, (_, i) => templates.filter(c => c.includes(i)))
const fits = cells => through[cells[0]].some(t => cells.every(c => t.includes(c)))

export function placements(type) {
  if (!types.includes(type)) throw new RangeError('机型无效')
  return Array.from(layouts[type].values(), cells => [...cells])
}

export function zone(center) {
  if (!cell(center) || center < side || center >= size - side ||
      center % side === 0 || center % side === side - 1) return []
  return [-10, -9, -8, -1, 0, 1, 8, 9, 10].map(d => center + d)
}

export function randomFleet(rng = Math.random) {
  // Try large planes first. Even a constant random source must make progress.
  function place(index, occupied) {
    if (index < 0) return {}
    const t = types[index]
    const options = [...layouts[t].values()].filter(cells => cells.every(c => !occupied.has(c)))
    if (!options.length) return null
    const start = Math.floor(rng() * options.length)
    for (let i = 0; i < options.length; i++) {
      const cells = options[(start + i) % options.length]
      const rest = place(index - 1, new Set([...occupied, ...cells]))
      if (rest) return { ...rest, [t]: [...cells] }
    }
    return null
  }
  return place(types.length - 1, new Set())
}

function distinctCells(cells, count) {
  return Array.isArray(cells) && cells.length === count &&
    new Set(cells).size === count && [...cells].every(cell)
}

export function validFleet(fleet) {
  if (!onlyKeys(fleet, types)) return false
  for (const t of types) {
    if (!Object.hasOwn(fleet, t) || !distinctCells(fleet[t], shape(t).length) ||
        !layouts[t].has(keyOf(fleet[t]))) return false
  }
  return new Set(types.flatMap(t => fleet[t])).size === 21
}

const copyFleet = fleet => Object.fromEntries(types.map(t => [t, [...fleet[t]]]))

export function create(config, fleets) {
  if (!onlyKeys(config, ['mode', 'speed', 'alternate']) ||
      !['classic', 'mind', 'tactical'].includes(config.mode) ||
      ![1, 3, 5].includes(config.speed) || typeof config.alternate !== 'boolean' ||
      (config.mode !== 'classic' && (config.speed !== 3 || config.alternate))) {
    throw new Error('模式、炮数或行动方式无效')
  }
  if (!Array.isArray(fleets) || fleets.length !== 2 || !validFleet(fleets[0]) || !validFleet(fleets[1])) {
    throw new Error('双方各需三架合法且互不重叠的飞机')
  }
  return {
    config: { ...config }, round: 1, winner: null, fleets: fleets.map(copyFleet),
    players: [0, 1].map(() => ({
      shots: [], hits: [], kills: [], radars: config.mode === 'classic' ? 0 : 2, cooldown: 0
    })),
    history: []
  }
}

function perspective(game, seat) {
  const me = game.players[seat]
  const enemy = game.players[1 - seat]
  return {
    config: { ...game.config }, seat, round: game.round,
    turn: game.winner === null && (!game.config.alternate || (game.round - 1) % 2 === seat),
    own: copyFleet(game.fleets[seat]), shots: [...me.shots], hits: [...me.hits],
    incoming: [...enemy.shots], lost: [...enemy.kills], kills: [...me.kills],
    radars: me.radars, cooldown: me.cooldown, enemyCooldown: enemy.cooldown,
    guard: null, winner: game.winner
  }
}

function publicOutcome(outcome, mine) {
  const { kind, shots, hits, kills, radar, identify, guard, counter } = outcome
  const out = { kind, shots: [...shots], hits: [...hits], kills: [...kills] }
  if (radar) out.radar = { ...radar }
  if (mine && identify) out.identify = { cells: [...identify.cells], same: identify.same }
  if (guard !== undefined) out.guard = guard
  if (counter !== undefined) out.counter = counter
  return out
}

export function view(game, seat) {
  if (seat !== 0 && seat !== 1) throw new RangeError('座位无效')
  const result = perspective(game, seat)
  result.history = game.history.map((pair, i) => ({
    round: i + 1, me: publicOutcome(pair[seat], true), them: publicOutcome(pair[1 - seat], false)
  }))
  if (game.winner !== null) result.enemy = copyFleet(game.fleets[1 - seat])
  return result
}

const planFields = ['kind', 'shots', 'radar', 'identify', 'guard', 'counter']
const skillOf = plan => plan.kind === 'split' ? 'B' : Object.hasOwn(plan, 'guard') ? 'F'
  : Object.hasOwn(plan, 'identify') ? 'S' : null

// Check before a public guard declaration. A fourth fresh cell is the reserve.
export function canGuard(v) {
  return v.turn && v.winner === null && v.config.mode === 'tactical' && v.cooldown === 0 &&
    !v.lost.includes('F') && v.shots.length < size - v.config.speed
}

export function validate(v, plan) {
  if (v.winner !== null) return '本局已结束'
  if (!v.turn) return plan === null ? null : '请等待对手行动'
  if (!onlyKeys(plan, planFields) || !['normal', 'sweep', 'split'].includes(plan.kind)) {
    return '请选择有效的攻击方式'
  }
  const { kind, shots } = plan
  const radar = Object.hasOwn(plan, 'radar')
  const guard = Object.hasOwn(plan, 'guard')
  const identify = Object.hasOwn(plan, 'identify')
  const skill = skillOf(plan)
  if (guard !== Object.hasOwn(plan, 'counter')) return '护航区和反击坐标必须一起选择'
  if (Number(guard) + Number(identify) + Number(radar) > 1 ||
      (kind !== 'normal' && (guard || identify || radar))) return '同一轮只能选择一种特殊行动'
  if (v.config.mode === 'classic' && (kind !== 'normal' || skill || radar)) return '经典模式只允许普通炮击'
  if (radar && !v.radars) return '雷达次数已用尽'
  if (radar && !zone(plan.radar).length) return '雷达必须覆盖完整的 3×3 区域'
  if (skill) {
    if (v.config.mode !== 'tactical') return '机型能力仅限战术模式'
    if (v.lost.includes(skill)) return '对应飞机已被击落'
    if (v.cooldown > 0) return '机型能力仍在冷却中'
  }
  if (identify && (!distinctCells(plan.identify, 2) || !plan.identify.every(c => v.hits.includes(c)))) {
    return '请选择两个不同的已命中坐标进行信号识别'
  }
  if (guard && !zone(plan.guard).length) return '护航区必须覆盖完整的 3×3 区域'
  if (guard && !canGuard(v)) return '没有足够的未攻击坐标用于反击'
  const count = kind === 'normal' ? Math.min(v.config.speed, size - v.shots.length) - Number(radar) : 5
  if (!distinctCells(shots, count)) return '请选择 ' + count + ' 个不同的有效坐标'
  if (shots.some(c => v.shots.includes(c))) return '不能重复炮击已经打过的坐标'
  if (guard && (!cell(plan.counter) || shots.includes(plan.counter) || v.shots.includes(plan.counter))) {
    return '反击需要一个独立且未攻击过的坐标'
  }
  if (kind === 'sweep' && !fits(shots)) return '五个坐标须位于同一个飞机轮廓内'
  if (kind === 'split' && (!fits(shots.slice(0, 3)) || !fits(shots.slice(3)))) {
    return '前三发与后两发各须符合一个飞机轮廓'
  }
  return null
}

function fire(out, target, c) {
  out.shots.push(c)
  const hit = types.some(t => target[t].includes(c))
  if (hit) out.hits.push(c)
  return hit
}

function launch(plan, own, enemy) {
  const out = { kind: plan?.kind ?? 'pass', shots: [], hits: [], kills: [] }
  if (!plan) return out
  const { kind, shots, radar, identify, guard } = plan
  if (radar !== undefined) {
    const area = zone(radar)
    const count = fleet => types.flatMap(t => fleet[t]).filter(c => area.includes(c)).length
    out.radar = { center: radar, own: count(own), enemy: count(enemy) }
  }
  if (identify) out.identify = {
    cells: [...identify], same: types.some(t => identify.every(c => enemy[t].includes(c)))
  }
  if (guard !== undefined) out.guard = guard
  const groups = kind === 'split' ? [shots.slice(0, 3), shots.slice(3)] : [shots]
  for (const group of groups) {
    for (const c of group) if (!fire(out, enemy, c) && kind !== 'normal') break
  }
  return out
}

export function resolve(game, plans) {
  if (game.winner !== null) throw new Error('本局已结束')
  if (!Array.isArray(plans) || plans.length !== 2) throw new Error('需要双方的行动')
  const seats = [0, 1]
  for (const i of seats) {
    const error = validate(perspective(game, i), plans[i])
    if (error) throw new Error(error)
  }
  // Both volleys and both guard triggers are fixed before any counters or kills.
  const pair = seats.map(i => launch(plans[i], game.fleets[i], game.fleets[1 - i]))
  const triggered = seats.map(i => {
    const area = zone(pair[i].guard)
    return pair[1 - i].shots.some(c => area.includes(c))
  })
  const players = seats.map(i => {
    const prev = game.players[i]
    const out = pair[i]
    const target = game.fleets[1 - i]
    if (triggered[i]) {
      out.counter = plans[i].counter
      fire(out, target, out.counter)
    }
    const hits = prev.hits.concat(out.hits)
    out.kills = types.filter(t => !prev.kills.includes(t) && target[t].every(c => hits.includes(c)))
    return {
      shots: prev.shots.concat(out.shots), hits, kills: prev.kills.concat(out.kills),
      radars: prev.radars - Number(!!out.radar),
      cooldown: plans[i] && skillOf(plans[i]) ? 3 : Math.max(0, prev.cooldown - 1)
    }
  })
  const [a, b] = players.map(p => p.kills.length === types.length)
  const winner = a && b ? 'draw' : a ? 0 : b ? 1 : null
  return { ...game, round: game.round + 1, history: [...game.history, pair], players, winner }
}
