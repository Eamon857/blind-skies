// Two-seat rooms in a single Node process. No persistent server-side storage.
import { randomBytes, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { canGuard, create, resolve, validFleet, validate, view, zone } from './engine.mjs';

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.mjs', ['app.mjs', 'text/javascript']],
  ['/engine.mjs', ['engine.mjs', 'text/javascript']],
  ['/bot.mjs', ['bot.mjs', 'text/javascript']],
  ['/app.css', ['app.css', 'text/css']],
  ...['sky', 'S', 'F', 'B'].map(name => [`/assets/${name}.webp`, [`assets/${name}.webp`, 'image/webp']]),
]);
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => Array.from({length: 6}, () => alphabet[randomInt(alphabet.length)]).join('');
const seats = [0, 1];
const object = v => v != null && typeof v === 'object' && !Array.isArray(v);

class RequestError extends Error {
  constructor(message, code = 'invalid', status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
function check(ok, message, code, status) {
  if (!ok) throw new RequestError(message, code, status);
}
function current(ok, message = '对局状态已更新，请刷新后重试。') {
  check(ok, message, 'stale', 409);
}
function settings(config) {
  check(object(config), '缺少对局设置。');
  const {mode, speed, alternate} = config;
  check(['classic','mind','tactical'].includes(mode) && [1,3,5].includes(speed)
    && typeof alternate === 'boolean' && (mode === 'classic' || (speed === 3 && !alternate)),
    '对局模式或齐射设置无效。');
  return {mode, speed, alternate};
}
function player(name, seat, now) {
  check(name == null || typeof name === 'string', '昵称格式无效。');
  const text = (name ?? '').trim();
  check([...text].length <= 16 && !/[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(text),
    '请使用 16 字以内的普通文字作为昵称。');
  return {name: text || ('飞行员 ' + (seat + 1)), token: randomBytes(24).toString('base64url'), seen: now};
}

function startRound(room) {
  room.guards = [null, null];
  room.declared = [false, false];
  room.plans = [null, null];
  room.phase = room.config.mode === 'tactical' ? 'declare' : 'plan';
}
function newMatch(room) {
  room.match++;
  room.fleets = [null, null];
  room.game = null;
  room.rematch = [false, false];
  startRound(room);
  room.phase = room.players[1] ? 'placement' : 'waiting';
}
function perspective(room, seat) {
  if (!room.game) return null;
  const guard = room.phase === 'plan' ? room.guards[1 - seat] : null;
  return {...view(room.game, seat), guard};
}
// Only this explicit allow-list crosses the network. In particular, never serialize
// room.game, pending orders, a second token or an unrevealed enemy declaration.
function snapshot(room, seat, now) {
  return {
    room: room.code, token: room.players[seat].token, seat,
    config: room.config, match: room.match, version: room.version, phase: room.phase,
    names: room.players.map(p => p?.name ?? null),
    online: room.players.map(p => !!p && now - p.seen <= 15000),
    placed: room.fleets.map(Boolean), fleet: room.fleets[seat],
    declared: room.declared, myGuard: room.guards[seat],
    submitted: room.plans.map(Boolean), rematch: room.rematch, view: perspective(room, seat),
  };
}

function place(room, seat, fleet) {
  current(room.phase === 'waiting' || room.phase === 'placement');
  current(!room.fleets[seat], '本局布阵已锁定。');
  check(validFleet(fleet), '布阵无效，请检查机型、方向和重叠。');
  const fleets = room.fleets.slice();
  fleets[seat] = fleet;
  if (fleets.every(Boolean)) {
    room.game = create(room.config, fleets);
    startRound(room);
  }
  room.fleets = fleets;
}
function declare(room, seat, {round, guard}) {
  current(room.phase === 'declare' && !room.declared[seat]);
  const v = perspective(room, seat);
  current(v.round === round);
  if (guard !== null) {
    check(canGuard(v), '本轮无法发动护航。');
    check(zone(guard).length === 9, '请声明完整的 3×3 护航区，或选择不护航。');
  }
  room.guards[seat] = guard;
  room.declared[seat] = true;
  if (room.declared.every(Boolean)) room.phase = 'plan';
}
function order(room, seat, {round, plan}) {
  current(room.phase === 'plan' && !room.plans[seat]);
  const v = perspective(room, seat);
  current(v.round === round && v.turn, '轮次已更新，或尚未轮到你。');
  const reason = validate(v, plan);
  check(!reason, reason);
  check((plan.guard ?? null) === room.guards[seat], '护航必须与本轮宣告一致。');
  const plans = room.plans.slice();
  plans[seat] = plan;
  if (!room.config.alternate && !plans.every(Boolean)) {
    room.plans = plans;
    return;
  }
  // The engine applies a simultaneous volley once, after both inputs are fixed.
  room.game = resolve(room.game, plans);
  startRound(room);
  if (view(room.game, seat).winner !== null) room.phase = 'ended';
}

function lobby(now, ttl, maxRooms) {
  const rooms = new Map();
  function expire() {
    const cutoff = now() - ttl;
    for (const [code, room] of rooms) if (room.seen <= cutoff) rooms.delete(code);
  }
  function dispatch(req) {
    check(object(req), '请求格式无效。');
    const time = now();
    if (req.action === 'create') {
      expire();
      check(rooms.size < maxRooms, '当前房间已满，请稍后再试。', 'busy', 503);
      let code;
      do { code = makeCode(); } while (rooms.has(code));
      const room = {
        code, config: settings(req.config), players: [player(req.name, 0, time), null],
        match: 0, version: 1, seen: time,
      };
      newMatch(room);
      rooms.set(code, room);
      return snapshot(room, 0, time);
    }
    const code = typeof req.room === 'string' ? req.room.trim().toUpperCase() : '';
    const room = rooms.get(code);
    if (room && time - room.seen >= ttl) rooms.delete(code);
    check(rooms.has(code), '房间不存在，或已关闭。', 'gone', 404);
    if (req.action === 'join') {
      check(!room.players[1], '房间已满，请让好友另开一局。', 'full', 409);
      room.players[1] = player(req.name, 1, time);
      room.phase = 'placement';
      room.seen = time;
      room.version++;
      return snapshot(room, 1, time);
    }
    const seat = seats.find(i => room.players[i] && room.players[i].token === req.token);
    check(seat !== undefined, '座位已失效，请重新进入房间。', 'gone', 403);
    room.players[seat].seen = room.seen = time;
    if (req.action === 'poll') return snapshot(room, seat, time);
    if (req.action === 'leave') {
      rooms.delete(code);
      return {ok:true};
    }
    current(req.match === room.match);
    switch (req.action) {
      case 'place': place(room, seat, req.fleet); break;
      case 'declare': declare(room, seat, req); break;
      case 'plan': order(room, seat, req); break;
      case 'rematch':
        current(room.phase === 'ended' && !room.rematch[seat]);
        room.rematch[seat] = true;
        if (room.rematch.every(Boolean)) newMatch(room);
        break;
      default: throw new RequestError('未知操作。');
    }
    room.version++;
    return snapshot(room, seat, time);
  }
  return {dispatch, expire};
}

function body(req) {
  check(req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json',
    '请使用 JSON 请求。', 'invalid', 415);
  return new Promise((accept, reject) => {
    const chunks = [];
    let size = 0;
    req.on('error', reject);
    req.on('data', chunk => {
      if (size > 8192) return;
      size += chunk.length;
      if (size > 8192) reject(new RequestError('请求过大。', 'invalid', 413));
      else chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > 8192) return;
      try { accept(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new RequestError('请求格式无效。')); }
    });
  });
}
function json(res, status, payload) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(payload));
}

export function createRoomServer({now = Date.now, ttl = 30 * 60_000, maxRooms = 256} = {}) {
  const rooms = lobby(now, ttl, maxRooms);
  const server = createServer({requestTimeout: 15000, headersTimeout: 10000}, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const path = req.url.split('?')[0];
      if (path === '/health' && (req.method === 'GET' || req.method === 'HEAD')) {
        return json(res, 200, {ok: true});
      }
      if (path === '/api') {
        check(req.method === 'POST', '仅接受 POST。', 'invalid', 405);
        check(!req.headers.origin || ['http://','https://'].some(s => req.headers.origin === s + req.headers.host),
          '仅接受同源请求。', 'invalid', 403);
        const payload = await body(req);
        json(res, 200, rooms.dispatch(payload));
        return;
      }
      const file = files.get(path);
      check(file && (req.method === 'GET' || req.method === 'HEAD'), '找不到页面。', 'missing', 404);
      const content = await readFile(new URL(file[0], import.meta.url));
      res.writeHead(200, {'Content-Type': file[1] + (file[1].startsWith('text/') ? '; charset=utf-8' : ''), 'Content-Length': content.length, ...(file[1] === 'image/webp' ? {'Cache-Control':'private, no-cache'} : {})});
      res.end(req.method === 'GET' ? content : undefined);
    } catch (error) {
      if (error instanceof RequestError) json(res, error.status, {error: error.message, code: error.code});
      else if (error.code === 'ENOENT') json(res, 404, {error: '文件不存在。', code: 'missing'});
      else {
        console.error('房间服务异常', error);
        json(res, 500, {error: '房间服务异常，请重试。', code: 'server'});
      }
    }
  });
  const timer = setInterval(rooms.expire, 60_000);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  return server;
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = process.env.HOST || '0.0.0.0';
  const port = Number(process.env.PORT || 4399);
  const server = createRoomServer();
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? '端口已占用，请换一个 PORT。' : error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const actual = server.address().port;
    const all = host === '0.0.0.0' || host === '::';
    const local = all ? 'localhost' : host.includes(':') ? '[' + host + ']' : host;
    console.log('本机打开 http://' + local + ':' + actual + '/');
    if (all) {
      for (const info of Object.values(networkInterfaces()).flat()) {
        if (info?.family === 'IPv4' && !info.internal) {
          console.log('同网好友可打开 http://' + info.address + ':' + actual + '/');
        }
      }
    }
  });
}
