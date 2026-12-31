import test from 'node:test'
import assert from 'node:assert/strict'
import { canGuard, create, randomFleet, resolve, validate, view, zone } from './engine.mjs'
import { chooseGuard, choosePlan, chooseCasual } from './bot.mjs'
import { simulate } from './sim.mjs'

const tactical = { mode: 'tactical', speed: 3, alternate: false }
const a = { S: [55, 63, 64, 65, 73], F: [52, 60, 61, 62, 70, 79],
  B: [22, 29, 30, 31, 32, 33, 40, 48, 49, 50] }
const b = { S: [21, 29, 30, 31, 39], F: [14, 22, 23, 24, 32, 41],
  B: [51, 58, 59, 60, 61, 62, 69, 77, 78, 79] }
const normal = (shots, extras = {}) => ({ kind: 'normal', shots, ...extras })
const pilots = [chooseCasual, choosePlan]
function stream(seed) {
  let n = seed
  return () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296)
}

test('two different secret layouts with the same observed wing yield identical decisions', () => {
  const views = [a, b].map(enemy => view(resolve(create(tactical, [a, enemy]), [
    { kind: 'sweep', shots: [22, 29, 30, 31, 32] }, normal([38, 39, 40])
  ]), 0))
  assert.deepEqual(views[0], views[1])
  for (const pilot of pilots) {
    const choices = views.map(v => {
      const before = structuredClone(v)
      const rng = stream(12)
      const guard = chooseGuard(v, rng)
      const plan = pilot(v, rng, guard)
      assert.deepEqual(v, before)
      assert.equal(validate(v, plan), null)
      return plan
    })
    assert.deepEqual(choices[0], choices[1])
  }
})

test('an empty sector revealed by either side is excluded from targeting', () => {
  for (const side of [0, 1]) {
    const orders = [normal([75, 76, 77]), normal([56, 57, 58])]
    orders[side] = normal([75, 76], { radar: 10 })
    const v = view(resolve(create(tactical, [b, a]), orders), 0)
    const area = zone(10)
    for (const pilot of pilots) for (let i = 1; i <= 16; i++) {
      const plan = pilot(v, stream(i))
      assert.ok(plan.shots.every(c => !area.includes(c)))
      assert.equal(validate(v, plan), null)
    }
  }
})

test('a forced last target is found without enemy data, with no illegal fourth shot', () => {
  const v = view(create(tactical, [b, a]), 0)
  v.shots = Array.from({ length: 81 }, (_, i) => i).filter(i => i !== 73)
  v.hits = [...a.F, ...a.B, ...a.S.slice(0, -1)]
  v.kills = ['F', 'B']
  assert.equal(chooseGuard(v, () => 0), null)
  for (const pilot of pilots) {
    assert.deepEqual(pilot(v, () => 0), normal([73]))
    assert.deepEqual(pilot({ ...v, turn: false }), null)
    assert.deepEqual(pilot({ ...v, winner: 'draw' }), null)
  }
})

test('both pilots honor the public guard commitment, cooldown and disabled abilities', () => {
  const v = view(resolve(create(tactical, [a, b]), [
    normal([22, 29, 30]), normal([52, 60, 62])
  ]), 0)
  const center = chooseGuard(v, () => 0)
  assert.ok(zone(center).length === 9)
  for (const pilot of pilots) {
    const p = pilot(v, () => 0, center)
    assert.equal(validate(v, p), null)
    assert.equal(p.guard, center)
    assert.equal(new Set([...p.shots, p.counter]).size, 4)
    for (const disabled of [{ ...v, cooldown: 2 }, { ...v, lost: ['F', 'S', 'B'] }]) {
      assert.equal(chooseGuard(disabled, () => 0), null)
      const action = pilot(disabled, () => 0)
      assert.equal(validate(disabled, action), null)
      assert.equal(action.identify, undefined)
      assert.notEqual(action.kind, 'split')
    }
  }
})

test('mixed skill matches honor both declarations, end legally and exercise every ability', () => {
  const rng = stream(19327)
  const used = new Set()
  for (let n = 0; n < 24; n++) {
    let g = create(tactical, [randomFleet(rng), randomFleet(rng)])
    while (g.winner === null) {
      assert.ok(g.round <= 81)
      const views = [view(g, 0), view(g, 1)]
      const guards = views.map(v => chooseGuard(v, rng))
      const plans = views.map((v, i) => {
        v.guard = guards[1 - i]
        const p = pilots[(n + i) % 2](v, rng, guards[i])
        if (guards[i] !== null) assert.ok(canGuard(v))
        assert.equal(p.guard ?? null, guards[i])
        assert.equal(validate(v, p), null)
        used.add(p.kind)
        for (const k of ['identify', 'radar', 'guard']) if (p[k] !== undefined) used.add(k)
        return p
      })
      g = resolve(g, plans)
    }
  }
  for (const kind of ['normal', 'sweep', 'split', 'identify', 'radar', 'guard']) assert.ok(used.has(kind), kind)
})

test('seeded simulator replays every speed and turn order for both difficulties', () => {
  for (const casual of [false, true]) {
    const report = simulate(2, 501, casual)
    assert.deepEqual(report, simulate(2, 501, casual))
    assert.equal(report.results.length, 8)
    for (const r of report.results) {
      assert.equal(r.wins[0] + r.wins[1] + r.draws, 2)
      assert.ok(r.hits <= r.fired && r.hits >= 42)
      assert.ok(r.meanRounds > 0 && r.meanRounds <= 162)
      if (r.alternate) assert.equal(r.draws, 0)
      if (r.mode === 'classic') assert.equal(r.actions.radar + r.actions.sweep, 0)
      if (r.mode !== 'tactical') assert.equal(r.actions.split + r.actions.identify + r.actions.guard, 0)
      assert.ok(r.actions.counter <= r.actions.guard)
    }
  }
  assert.throws(() => simulate(-1))
  assert.throws(() => simulate(1, 4294967296))
})
