import test from 'node:test'
import assert from 'node:assert/strict'
import {
  types, coord, shape, placements, zone, randomFleet, validFleet,
  create, view, validate, canGuard, resolve
} from './engine.mjs'

// Same C4–F4 and E3 silhouette, formed by a bomber or two smaller planes.
const A = {
  S: [55, 63, 64, 65, 73], F: [52, 60, 61, 62, 70, 79],
  B: [22, 29, 30, 31, 32, 33, 40, 48, 49, 50]
}
const B = {
  S: [21, 29, 30, 31, 39], F: [14, 22, 23, 24, 32, 41],
  B: [51, 58, 59, 60, 61, 62, 69, 77, 78, 79]
}
const board = Array.from({ length: 81 }, (_, i) => i)
const first = [22, 29, 30, 31, 32]
const second = [33, 40, 48, 49, 50]
const normal = (shots, extras = {}) => ({ kind: 'normal', shots, ...extras })
const sweep = shots => ({ kind: 'sweep', shots })
const split = shots => ({ kind: 'split', shots })
const config = (mode = 'tactical', speed = 3, alternate = false) => ({ mode, speed, alternate })
const start = (opts = config(), fleets = [A, B]) => create(opts, fleets)
const report = (game, seat = 0) => view(game, seat).history.at(-1)
const reject = (v, plan) => assert.match(validate(v, plan), /[\u4e00-\u9fff]/)

test('geometry, clockwise rotation, unique footprints, intact radar zones', () => {
  assert.deepEqual([coord(0), coord(40), coord(80)], ['A1', 'E5', 'I9'])
  assert.throws(() => coord(81))
  assert.deepEqual(shape('F', 1), [[2, 0], [0, 1], [1, 1], [2, 1], [3, 1], [2, 2]])
  assert.deepEqual(shape('B', 4), shape('B'))
  assert.deepEqual(types.map(t => placements(t).length), [49, 168, 120])
  for (const type of types) {
    const options = placements(type)
    assert.equal(new Set(options.map(c => c.join(','))).size, options.length)
    assert.ok(options.every(c => c.length === shape(type).length && c.every(n => board.includes(n))))
    options[0].length = 0
    assert.ok(placements(type)[0].length)
  }
  assert.deepEqual(zone(10), [0, 1, 2, 9, 10, 11, 18, 19, 20])
  assert.deepEqual(zone(70), [60, 61, 62, 69, 70, 71, 78, 79, 80])
  assert.equal(board.filter(c => zone(c).length > 0).length, 49)
  for (const c of [null, 9, 17, 0, 80, 13.5, '10']) assert.deepEqual(zone(c), [])
})

test('fleets can touch and rotate, never overlap, wrap or carry extra data', () => {
  assert.ok(validFleet(A) && validFleet(B))
  assert.ok(validFleet({ ...A, S: [...A.S].reverse() }))
  for (const v of [null, [], {}, { ...A, B: [] }, { ...A, S: B.S },
    { ...A, S: [17, 25, 26, 27, 35] }, { ...A, S: [55, 63, 64, 65, '73'] },
    { ...A, F: Array(6) }, { ...A, order: [] }]) {
    assert.equal(validFleet(v), false)
    assert.throws(() => start(config(), [A, v]))
  }
  for (let i = 0; i < 100; i++) assert.ok(validFleet(randomFleet(() => i / 100)))
})

test('invalid configurations, seats, turn ownership and malformed plans fail closed', () => {
  for (const c of [{}, config('unknown'), config('classic', 2), config('mind', 5),
    config('tactical', 3, true), config('mind', 3, 0)]) assert.throws(() => start(c))
  const g = start()
  assert.throws(() => view(g, '0'))
  assert.throws(() => resolve(g, []))
  const v = view(g, 0)
  for (const p of [
    null, [], 0, 'normal', { kind: 'none', shots: [0, 1, 2] },
    normal([0, 1, 2], { extra: [] }), normal([0, 1, 1]), normal([0, 2]),
    normal([0, 1, 2, 3]), normal([0, 1, -1]), normal([0, 1, 81]), normal([2, 3, '4']),
    normal([0, 1, null]), normal([0, 1, 2.1]), normal([0, 1, ,]), normal(null),
    normal([0, 1], { radar: 0 }), normal([0, 1, 2], { radar: 10 }),
    normal([0, 1], { radar: 10, guard: 10, counter: 3 }),
    normal([0, 1, 2], { identify: [22, 29] }), normal([0, 1, 2], { guard: 10 }),
    normal([0, 1, 2], { counter: 10 }), normal([0, 1, 2], { guard: 9, counter: 40 }),
    normal([0, 1, 2], { guard: 40, counter: 1 }), normal([0, 1, 2], { guard: 40, counter: 81 }),
    { ...sweep(first), radar: 10 }, { ...split(first), guard: 10, counter: 40 },
    sweep([0, 1, 2, 3, 80]), split([0, 1, 80, 3, 4]), split([22, 29, 30, 0, 80])
  ]) {
    reject(v, p)
    assert.throws(() => resolve(g, [normal([0, 1, 2]), p]))
  }
  assert.equal(g.history.length, 0)
})

test('classic permits original pure play with alternate turns and no powers', () => {
  let g = start(config('classic', 1, true))
  const a = view(g, 0), b = view(g, 1)
  assert.equal(a.turn, true)
  assert.equal(b.turn, false)
  assert.equal(a.radars, 0)
  assert.equal(validate(b, null), null)
  reject(a, null)
  reject(b, normal([0]))
  reject(a, normal([], { radar: 40 }))
  reject(a, sweep(first))
  reject(a, split(first))
  reject(a, normal([0], { guard: 10, counter: 1 }))
  g = resolve(g, [normal([22]), null])
  assert.equal(view(g, 1).turn, true)
  assert.deepEqual(report(g, 1).me, { kind: 'pass', shots: [], hits: [], kills: [] })
  g = resolve(g, [null, normal([22])])
  reject(view(g, 0), normal([22]))
  assert.deepEqual(view(g, 1).incoming, [22])
  assert.deepEqual(view(g, 1).hits, [22])
})

test('same hit silhouette does not reveal the underlying fleet or hidden unexecuted shots', () => {
  const opts = config('mind')
  const turn = [sweep(first), normal([0, 1, 2])]
  const p = resolve(start(opts, [A, A]), turn)
  const q = resolve(start(opts, [A, B]), turn)
  assert.deepEqual(view(p, 0), view(q, 0))
  assert.equal('enemy' in view(p, 0), false)
  reject(view(p, 0), split(second))
  reject(view(p, 0), normal([3, 4, 5], { identify: [22, 29] }))
  const follow = [sweep(second), normal([3, 4, 5])]
  const success = resolve(p, follow)
  const fail = resolve(q, follow)
  assert.deepEqual(report(success).me.kills, ['B'])
  assert.deepEqual(view(success, 0).kills, ['B'])
  assert.deepEqual(view(success, 1).lost, ['B'])
  assert.equal('enemy' in view(success, 0), false)
  assert.deepEqual(report(fail, 1).them, { kind: 'sweep', shots: [33], hits: [], kills: [] })
  assert.equal(validate(view(fail, 0), normal([40, 48, 49])), null)
  reject(view(fail, 0), normal([33, 48, 49]))
})

test('split branches fit separately and stop independently, even after a first-shot miss', () => {
  const plan = split([33, 40, 48, 14, 22])
  const g = resolve(start(), [plan, sweep(first)])
  assert.deepEqual(report(g).me.shots, [33, 14, 22])
  assert.deepEqual(report(g).me.hits, [14, 22])
  assert.equal(validate(view(g, 0), normal([40, 48, 49])), null)
  const miss = resolve(start(), [split([33, 40, 48, 1, 10]), sweep(first)])
  assert.deepEqual(report(miss).me.shots, [33, 1])
})

test('radar spends one shot, counts original occupied cells on both boards, twice per side', () => {
  let g = resolve(start(), [sweep(first), sweep(first)])
  for (const shots of [[0, 1], [2, 3]]) {
    g = resolve(g, [normal(shots, { radar: 40 }), normal(shots, { radar: 40 })])
    const { me, them } = report(g)
    assert.deepEqual(me.radar, { center: 40, own: 7, enemy: 5 })
    assert.deepEqual(them.radar, { center: 40, own: 5, enemy: 7 })
    assert.deepEqual(report(g, 1).them.radar, me.radar)
    assert.equal(view(g, 0).cooldown, 0)
  }
  assert.equal(view(g, 0).radars, 0)
  reject(view(g, 0), normal([4, 5], { radar: 40 }))
})

test('identification is private, only earlier hits count, and a simultaneous kill does not cancel it', () => {
  let g = resolve(start(), [normal([22, 29, 0]), normal(A.S.slice(0, 3))])
  const v = view(g, 0)
  for (const pair of [[22, 22], [22, 0], [22, 30], [22], [], null]) {
    reject(v, normal([30, 31, 32], { identify: pair }))
  }
  reject(v, normal([30, 31], { identify: [22, 29], radar: 40 }))
  g = resolve(g, [
    normal([30, 31, 32], { identify: [22, 29] }),
    normal([65, 73, 4], { identify: [55, 63] })
  ])
  assert.deepEqual(report(g).me.identify, { cells: [22, 29], same: false })
  assert.deepEqual(report(g, 1).me.identify, { cells: [55, 63], same: true })
  assert.deepEqual(view(g, 0).lost, ['S'])
  for (const i of [0, 1]) assert.equal('identify' in report(g, i).them, false)
  assert.equal(view(g, 0).cooldown, 3)
  assert.equal(view(g, 1).enemyCooldown, 3)
  assert.equal(canGuard(view(g, 0)), false)
  for (let i = 0; i < 3; i++) {
    reject(view(g, 1), split(second))
    const p = normal([6 + i * 3, 7 + i * 3, 8 + i * 3])
    g = resolve(g, [p, p])
  }
  assert.equal(g.round, 6)
  assert.equal(view(g, 0).cooldown, 0)
  assert.ok(canGuard(view(g, 0)))
  reject(view(g, 0), normal([1, 2, 3], { identify: [22, 29] }))
  assert.equal(validate(view(g, 1), split(second)), null)
})

test('guard triggers once even on misses, never chains, and an unused reserve stays secret', () => {
  const plans = [
    normal([3, 4, 5], { guard: 10, counter: 40 }),
    normal([0, 1, 2], { guard: 40, counter: 22 })
  ]
  for (const seat of [0, 1]) {
    const g = resolve(start(config(), [A, A]), seat ? [...plans].reverse() : plans)
    const { me, them } = report(g, seat)
    assert.deepEqual(me, { kind: 'normal', shots: [3, 4, 5, 40], hits: [40], kills: [], guard: 10, counter: 40 })
    assert.deepEqual(them, { kind: 'normal', shots: [0, 1, 2], hits: [], kills: [], guard: 40 })
    assert.deepEqual(view(g, seat).incoming, [0, 1, 2])
    assert.equal(view(g, seat).enemyCooldown, 3)
    assert.equal(validate(view(g, 1 - seat), normal([22, 6, 7])), null)
  }
})

test('guard ignores canceled sweep shots and spent guard still incurs cooldown', () => {
  const g = resolve(start(), [sweep(second), normal([3, 4, 5], { guard: 40, counter: 22 })])
  assert.deepEqual(report(g).me.shots, [33])
  assert.equal('counter' in report(g).them, false)
  assert.equal(view(g, 1).cooldown, 3)
})

test('fighter loss disables guard, bomber loss disables split, and remaining basic attacks still work', () => {
  let g = resolve(start(config(), [A, A]), [sweep(first), normal(A.F.slice(0, 3))])
  g = resolve(g, [sweep(second), normal(A.F.slice(3))])
  assert.deepEqual(view(g, 0).lost, ['F'])
  assert.deepEqual(view(g, 1).lost, ['B'])
  assert.equal(canGuard(view(g, 0)), false)
  reject(view(g, 0), normal([0, 1, 2], { guard: 40, counter: 3 }))
  reject(view(g, 1), split(first))
  assert.equal(validate(view(g, 1), sweep(first)), null)
  assert.equal(validate(view(g, 0), normal([0, 1], { radar: 40 })), null)
})

test('simultaneous final kills draw. A counter can also decide the last kill', () => {
  let g = start(config(), [A, A])
  const remaining = [...A.S, ...A.F, ...A.B]
  for (let i = 0; i < 18; i += 3) {
    const p = normal(remaining.slice(i, i + 3))
    g = resolve(g, [p, p])
  }
  const finish = normal(remaining.slice(18))
  const tied = resolve(g, [finish, finish])
  assert.equal(tied.winner, 'draw')
  assert.deepEqual(report(tied).me.kills, ['B'])
  assert.equal(view(tied, 0).turn, false)
  assert.throws(() => resolve(tied, [null, null]))
  // Shift the order: reserve the fighter as the last plane on both sides.
  g = start(config(), [A, A])
  const order = [...A.B, ...A.S, ...A.F]
  for (let i = 0; i < 18; i += 3) {
    const p = normal(order.slice(i, i + 3))
    g = resolve(g, [p, p])
  }
  const guarded = normal([62, 70, 0], { guard: 10, counter: 79 })
  const win = resolve(g, [guarded, normal([0, 1, 2])])
  assert.equal(win.winner, 0)
  assert.deepEqual(report(win).me.kills, ['F'])
  assert.deepEqual(view(win, 1).enemy, A)
  assert.equal(resolve(g, [normal([0, 1, 2]), guarded]).winner, 1)
})

test('late games shrink the salvo and guard cannot strand the last three cells', () => {
  let g = start(config('classic', 5), [A, A])
  const order = board.filter(c => c !== 79).concat(79)
  for (let i = 0; i < 80; i += 5) {
    const p = normal(order.slice(i, i + 5))
    g = resolve(g, [p, p])
  }
  const p = normal([79])
  assert.equal(resolve(g, [p, p]).winner, 'draw')
  g = start(config(), [A, A])
  for (let i = 0; i < 78; i += 3) {
    const q = normal(order.slice(i, i + 3))
    g = resolve(g, [q, q])
  }
  assert.equal(canGuard(view(g, 0)), false)
  const r = normal(order.slice(78, 80), { radar: 40 })
  g = resolve(g, [r, r])
  assert.equal(resolve(g, [p, p]).winner, 'draw')
})

test('inputs, plans, reports and view arrays cannot mutate game state or replay history', () => {
  const opts = config()
  const fleets = structuredClone([A, B])
  const g = start(opts, fleets)
  const snapshot = structuredClone(g)
  opts.mode = 'classic'
  fleets[0].S.pop()
  const pair = [normal([22, 29, 0]), normal([0, 1], { radar: 40 })]
  const next = resolve(g, pair)
  assert.deepEqual(g, snapshot)
  const more = [normal([30, 31, 32], { identify: [22, 29] }), normal([2, 3, 4])]
  const final = resolve(next, more)
  const expected = view(final, 0)
  const v = view(final, 0)
  pair[0].shots.length = 0
  more[0].identify.reverse()
  v.guard = 40
  v.config.mode = 'classic'
  v.own.B.pop()
  v.hits.pop()
  v.history[0].them.radar.own = 99
  v.history[1].me.identify.cells.length = 0
  v.history[0].me.shots.reverse()
  assert.deepEqual(view(final, 0), expected)
  assert.deepEqual(view(final, 0).history[0], report(next))
  assert.deepEqual(expected.history.map(h => h.round), [1, 2])
})
