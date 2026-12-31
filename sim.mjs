// node sim.mjs [games per configuration] [seed] [--casual] [--json]  (Node 18+)
import { pathToFileURL } from 'node:url'
import { create, randomFleet, resolve, view } from './engine.mjs'
import { chooseGuard, choosePlan, chooseCasual } from './bot.mjs'

const modes = [
  ...[false, true].flatMap(alternate =>
    [1, 3, 5].map(speed => ({ mode: 'classic', alternate, speed }))),
  ...['mind', 'tactical'].map(mode => ({ mode, speed: 3, alternate: false }))
]
const names = { classic: '经典', mind: '心战', tactical: '战术' }
const defaultSeed = 20261231
const rate = (n, d) => d ? Number((100 * n / d).toFixed(2)) : null

// A small deterministic PRNG, with separate streams for placement and each
// pilot. The same trial across different rules gets exactly the same fleets.
function random(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ state >>> 15, 1 | state)
    t ^= t + Math.imul(t ^ t >>> 7, t | 61)
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}

function play(config, seed, pilot) {
  const placement = random(seed)
  const rng = [random(seed ^ 0x21f0aaad), random(seed ^ 0x735a2d97)]
  let game = create(config, [randomFleet(placement), randomFleet(placement)])
  while (game.winner === null) {
    const views = [view(game, 0), view(game, 1)]
    const guards = views.map((v, i) => chooseGuard(v, rng[i]))
    const orders = views.map((v, i) => {
      v.guard = guards[1 - i]
      return pilot(v, rng[i], guards[i])
    })
    game = resolve(game, orders)
    // Even a stopped burst fires one fresh cell, so there can never be
    // more than two 81-cell boards' worth of individual turns.
    if (game.history.length > 162) throw new Error('游戏没有正常结束')
  }
  return game
}

function summarize(config, seeds, pilot) {
  const wins = [0, 0]
  const rounds = []
  const actions = { normal: 0, radar: 0, sweep: 0, identify: 0, guard: 0, counter: 0, split: 0 }
  let draws = 0, fired = 0, hits = 0, leaders = 0, leaderWins = 0
  for (const seed of seeds) {
    const game = play(config, seed, pilot)
    if (game.winner === 'draw') draws++
    else wins[game.winner]++
    rounds.push(game.history.length)
    const first = game.history.find(pair => pair.some(out => out.kills.length))
    if (first?.filter(out => out.kills.length).length === 1) {
      leaders++
      if (game.winner === first.findIndex(out => out.kills.length)) leaderWins++
    }
    for (const pair of game.history) for (const out of pair) {
      if (out.kind === 'pass') continue
      fired += out.shots.length
      hits += out.hits.length
      actions[out.kind]++
      for (const k of ['radar', 'identify', 'guard', 'counter']) {
        if (out[k] !== undefined) actions[k]++
      }
    }
  }
  rounds.sort((a, b) => a - b)
  const games = seeds.length
  return {
    ...config, games, wins, draws,
    winPct: wins.map(n => rate(n, games)), drawPct: rate(draws, games),
    meanRounds: Number((rounds.reduce((a, b) => a + b, 0) / games).toFixed(2)),
    medianRounds: (rounds[Math.floor((games - 1) / 2)] + rounds[Math.floor(games / 2)]) / 2,
    p90Rounds: rounds[Math.ceil(games * 0.9) - 1], fired, hits, hitPct: rate(hits, fired),
    actions, guardTriggerPct: rate(actions.counter, actions.guard),
    soloFirstKills: leaders, firstKillWins: leaderWins, firstKillWinPct: rate(leaderWins, leaders)
  }
}

export function simulate(games = 100, seed = defaultSeed, casual = false) {
  if (!Number.isSafeInteger(games) || games < 1 || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('每组局数须为正整数，种子须为 0 至 4294967295 的整数')
  }
  const rng = random(seed)
  const seeds = Array.from({ length: games }, () => Math.floor(rng() * 4294967296))
  const pilot = casual ? chooseCasual : choosePlan
  return { games, seed, casual, results: modes.map(config => summarize(config, seeds, pilot)) }
}

function report({ games, seed, casual, results }) {
  console.log('盲空 · ' + (casual ? '普通' : '高手') + ' AI 对战 | 每组 ' + games + ' 局，共 ' + results.length * games + ' 局 | 种子 ' + seed)
  console.log('各组使用相同的随机机队。同步双方齐射算一轮，交替单方行动算一轮。')
  console.table(results.map(r => ({
    模式: names[r.mode] + (r.alternate ? '交替' : '同步'), 发数: r.speed,
    '席一胜%': r.winPct[0], '席二胜%': r.winPct[1], '平%': r.drawPct,
    平均轮数: r.meanRounds, 中位数: r.medianRounds, P90: r.p90Rounds,
    '命中%': r.hitPct, '先击落胜%': r.firstKillWinPct ?? '—', 可比较局数: r.soloFirstKills
  })))
  console.log('先击落胜率只统计首个击落轮中恰好一方取得击落的对局。以下为双方累计次数。')
  console.table(results.filter(r => r.mode !== 'classic').map(r => ({
    模式: names[r.mode], 双向雷达: r.actions.radar, 冒险扫射: r.actions.sweep,
    信号识别: r.actions.identify, 空域护航: r.actions.guard, 反击: r.actions.counter,
    '反击触发%': r.guardTriggerPct ?? '—', 分路轰炸: r.actions.split
  })))
  console.log('这是同一策略的自我对战结果，不能直接推断真人对局时长或胜率。')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const positional = args.filter(x => x !== '--json' && x !== '--casual')
  try {
    if (positional.length > 2) throw new Error('用法为 node sim.mjs [每组局数] [种子] [--casual] [--json]')
    const [games, seed] = positional.map(Number)
    const data = simulate(games, seed, args.includes('--casual'))
    if (args.includes('--json')) console.log(JSON.stringify(data, null, 2))
    else report(data)
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
