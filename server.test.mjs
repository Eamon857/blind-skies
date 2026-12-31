import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { placements, randomFleet, types } from './engine.mjs';
import { createRoomServer } from './server.mjs';

const classic = {mode:'classic', speed:3, alternate:false};
const fleets = [randomFleet(() => 0), randomFleet(() => .63)];
const targets = fleet => types.flatMap(t => fleet[t]);
const normal = (...shots) => ({kind:'normal', shots});

async function setup(t, options) {
  const server = createRoomServer(options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections?.();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  async function post(data, expected = 200, headers = {}) {
    const res = await fetch(base + '/api', {
      method: 'POST', headers: {'Content-Type': 'application/json', ...headers},
      body: typeof data === 'string' ? data : JSON.stringify(data),
    });
    const out = await res.json();
    assert.equal(res.status, expected, out.error);
    if (expected !== 200) assert.deepEqual(Object.keys(out).sort(), ['code','error']);
    return out;
  }
  function actor({room, token, match}) {
    return (action, data = {}, status = 200) => post({room, token, match, action, ...data}, status);
  }
  async function start(config) {
    const first = await post({action:'create', config});
    const a = actor(first), b = actor(await post({action:'join', room:first.room}));
    await a('place', {fleet:fleets[0]});
    await b('place', {fleet:fleets[1]});
    return [a, b];
  }
  return {base, post, actor, start};
}

test('房号、令牌和布阵彼此隔离，离线可回座，关闭和超时释放房间', async t => {
  let time = 0;
  const {post, actor} = await setup(t, {now:() => time, ttl:60_000, maxRooms:1});
  const create = {action:'create', config:classic, name:'  一  '};
  const first = await post(create);
  const {room, token} = first, a = actor(first);
  assert.match(room, /^[A-Z0-9]{6}$/);
  assert.equal(first.phase, 'waiting');
  assert.deepEqual(first.names, ['一', null]);
  assert.equal((await post(create, 503)).code, 'busy');
  await post({action:'poll', room}, 403);
  await post({action:'place', room, token:'xxx', fleet:fleets[0]}, 403);
  await a('place', {fleet:{...fleets[0], S:[0]}}, 400);
  const locked = await a('place', {fleet:fleets[0]});
  assert.deepEqual(locked.placed, [true,false]);
  await a('place', {fleet:fleets[1]}, 409);
  const second = await post({action:'join', room:room.toLowerCase(), name:'二'});
  const b = actor(second);
  assert.equal(second.phase, 'placement');
  assert.equal(second.fleet, null);
  assert.equal(second.view, null);
  assert.equal(JSON.stringify(second).includes(token), false);
  assert.equal(JSON.stringify(second).includes(JSON.stringify(fleets[0].S)), false);
  await post({action:'join', room}, 409);
  time += 16000;
  assert.deepEqual((await b('poll')).online, [false,true]);
  const reconnect = await post({action:'poll', room, token});
  assert.deepEqual(reconnect.online, [true,true]);
  assert.deepEqual(reconnect.fleet, fleets[0]);
  const battle = await b('place', {fleet:fleets[1]});
  assert.equal(battle.phase, 'plan');
  assert.deepEqual(battle.view.own, fleets[1]);
  assert.ok(!('enemy' in battle.view));
  assert.deepEqual(await b('leave'), {ok:true});
  assert.equal((await a('poll', {}, 404)).code, 'gone');
  const c = actor(await post(create));
  time += 60_001;
  assert.equal((await c('poll', {}, 404)).code, 'gone');
  await post(create);
});

test('齐射先锁后结算，同轮清空判平，双方同意后重置且拒绝上一局的请求', async t => {
  const {start} = await setup(t);
  const [a,b] = await start(classic);
  let result;
  for (let round = 1; round <= 7; round++) {
    const volley = f => normal(...targets(f).slice((round - 1) * 3, round * 3));
    const first = {round, plan:volley(fleets[1])};
    const waiting = await a('plan', first);
    await a('plan', first, 409);
    const opponent = await b('poll');
    assert.deepEqual(opponent.submitted, [true,false]);
    assert.equal(opponent.view.history.length, round - 1);
    assert.equal(opponent.view.incoming.length, (round - 1) * 3);
    assert.equal(waiting.version, opponent.version);
    assert.ok(!('enemy' in opponent.view));
    result = await b('plan', {round, plan:volley(fleets[0])});
    assert.equal(result.view.round, round + 1);
    assert.equal(result.view.history.length, round);
    await a('plan', first, 409);
  }
  assert.equal(result.phase, 'ended');
  assert.equal(result.view.winner, 'draw');
  assert.deepEqual(result.view.enemy, fleets[0]);
  assert.deepEqual((await b('rematch')).rematch, [false,true]);
  const fresh = await a('rematch');
  assert.equal(fresh.phase, 'placement');
  assert.equal(fresh.match, 2);
  assert.equal(fresh.view, null);
  assert.deepEqual(fresh.placed, [false,false]);
  assert.deepEqual(fresh.rematch, [false,false]);
  await a('place', {fleet:fleets[0]}, 409);
  await a('place', {match:2, fleet:fleets[0]});
});

test('经典轮流炮击仅当前玩家能下令，重复和过期指令不能推进对局', async t => {
  const {start} = await setup(t);
  const [a,b] = await start({...classic, speed:1, alternate:true});
  const first = {round:1, plan:normal(7)};
  await b('plan', first, 409);
  await a('plan', {round:1, plan:null}, 400);
  await a('plan', {round:1, plan:normal(0,1)}, 400);
  const after = await a('plan', first);
  assert.equal(after.view.turn, false);
  assert.equal(after.view.history[0].them.kind, 'pass');
  await a('plan', first, 409);
  await b('plan', {...first, round:2});
  await a('plan', {...first, round:3}, 400);
  assert.equal((await a('poll')).view.round, 3);
});

test('推理局只披露实际扫射坐标，雷达计数双方可见，重连保持次数', async t => {
  const {start} = await setup(t);
  const [a,b] = await start({...classic, mode:'mind'});
  const shots = placements('S').find(s => !targets(fleets[1]).includes(s[0]));
  await a('plan', {round:1, plan:{kind:'sweep', shots}});
  const first = await b('plan', {round:1, plan:{...normal(0,1), radar:10}});
  assert.deepEqual(first.view.history[0].them.shots, [shots[0]]);
  assert.deepEqual(first.view.incoming, [shots[0]]);
  const reconnected = await a('poll');
  assert.deepEqual(reconnected.view.history[0].them.radar, first.view.history[0].me.radar);
  assert.equal(first.view.history[0].me.radar.center, 10);
  assert.equal(reconnected.view.radars, 2);
  assert.equal((await b('poll')).view.radars, 1);
  await a('plan', {round:2, plan:normal(...shots.slice(1,4))});
});

test('战术宣告同时揭晓，不能偷换护航，冷却有效，辨识结果只传给施术者', async t => {
  const {start} = await setup(t);
  const [a,b] = await start({...classic, mode:'tactical'});
  await a('plan', {round:1, plan:normal(0,1,2)}, 409);
  await a('declare', {round:1, guard:0}, 400);
  await a('declare', {round:1, guard:10});
  await a('declare', {round:1, guard:null}, 409);
  const secret = await b('poll');
  assert.equal(secret.view.guard, null);
  assert.equal(secret.myGuard, null);
  assert.deepEqual(secret.declared, [true,false]);
  const publicGuard = await b('declare', {round:1, guard:null});
  assert.equal(publicGuard.view.guard, 10);
  assert.equal(publicGuard.phase, 'plan');
  await a('plan', {round:1, plan:normal(0,1,2)}, 400);
  await a('plan', {round:1, plan:{...normal(0,1,2), guard:11, counter:3}}, 400);
  await b('plan', {round:1, plan:{...normal(0,1,2), guard:11, counter:3}}, 400);
  const hits = fleets[0].S.slice(0,2);
  const pivot = [0,1,9].find(c => !hits.includes(c));
  await b('plan', {round:1, plan:normal(...hits,pivot)});
  const next = await a('plan', {round:1, plan:{...normal(0,1,2), guard:10, counter:3}});
  assert.equal(next.phase, 'declare');
  assert.equal(next.myGuard, null);
  assert.equal(next.view.history[0].me.counter, 3);
  await a('declare', {round:2, guard:10}, 400);
  await a('declare', {round:2, guard:null});
  await b('declare', {round:2, guard:null});
  const rest = Array.from({length:81}, (_,i) => i).filter(i => !hits.includes(i) && i !== pivot);
  await b('plan', {round:2, plan:{...normal(...rest.slice(0,3)), identify:hits}});
  const aView = (await a('plan', {round:2, plan:normal(4,5,6)})).view;
  assert.ok(!('identify' in aView.history[1].them));
  assert.deepEqual((await b('poll')).view.history[1].me.identify, {cells:hits, same:true});
});

test('仅接受白名单静态路径和格式合法的同源 JSON 请求', async t => {
  const {base,post} = await setup(t);
  assert.deepEqual(await (await fetch(base + '/health')).json(), {ok:true});
  assert.equal((await fetch(base + '/health', {method:'HEAD'})).status, 200);
  assert.equal((await fetch(base + '/health', {method:'POST'})).status, 404);
  for (const path of ['/', '/engine.mjs?v=1']) {
    const result = await fetch(base + path);
    assert.equal(result.status, 200);
    await result.text();
  }
  for (const path of ['/server.mjs', '/network.md', '/index.html', '/.git/config', '/%2Fserver.mjs']) {
    assert.equal((await fetch(base + path)).status, 404);
  }
  assert.equal((await fetch(base + '/api')).status, 405);
  await post('bad', 400);
  await post(null, 400);
  await post('x'.repeat(8193), 413);
  await post({}, 415, {'Content-Type':'text/plain'});
  await post({}, 403, {Origin:'https://example.org'});
  await post({action:'create',config:{...classic,mode:'mind',speed:1}}, 400);
  await post({action:'create',config:classic,name:'<script>'}, 400);
  await post({action:'create',config:classic}, 200, {Origin:base});
  await post({action:'create',config:classic}, 200, {Origin:base.replace('http:', 'https:')});
});
