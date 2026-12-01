const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static('public'));

// ---------- Course layout ----------
const COURSE = {
  halfWidth: 10,
  finishZ: 300,
  doorCount: 3,
  floors: [[-4, 80], [104, 145], [185, 216], [228, 276], [294, 316]],
  gateZs: [35, 115, 195],
  checkpoints: [107, 188, 232, 272],
  sweepers: [{ z: 20, speed: 1.6 }, { z: 245, speed: -2.1 }],
  pushers: [
    { z: 122, speed: 1.8, range: 7 },
    { z: 130, speed: -2.3, range: 7 },
  ],
  hammer: { pivotY: 10, len: 9, amp: 1.1, r: 1.4 },
  hammers: [
    { z: 50, speed: 1.7, phase: 0 },
    { z: 60, speed: 1.7, phase: 2.1 },
    { z: 70, speed: 1.7, phase: 4.2 },
    { z: 258, speed: 2.2, phase: 0 },
    { z: 268, speed: 2.2, phase: 3.1 },
  ],
  tiles: { z0: 80, rows: 6, cols: 5, size: 4 },
  discs: [
    { x: -2, z: 151, r: 5.5, speed: 0.8 },
    { x: 2, z: 165, r: 5.5, speed: -1.1 },
    { x: -2, z: 179, r: 5.5, speed: 1.3 },
  ],
  pads: [{ z: 213, depth: 4 }],
  pool: { z0: 276, z1: 294, y: -0.7, current: 3, waveSpeed: 6, waveGap: 9, waveCount: 2 },
};
const DOOR_W = (COURSE.halfWidth * 2) / COURSE.doorCount;
const PUSHER = { hx: 1.6, hz: 1.2, h: 2 };
const POOL = COURSE.pool;
const POOL_LEN = POOL.z1 - POOL.z0;

// ---------- Physics / game constants ----------
const R = 0.6, SPEED = 8, JUMP_V = 9, GRAVITY = 25, DIVE_V = 13;
const SWIM_SPEED = 4.5, SWIM_JUMP = 7;
const BOUNCE_V = 17, BOUNCE_FWD = 13;
const TILE_SHAKE = 700, TILE_GONE = 3500;
const TICK = 1000 / 30, ROUND_TIME = 120, MIN_PLAYERS = 2; // use 1 to test alone
const MAX_PLAYERS = 30;
const T0 = Date.now();

// ---------- Skills ----------
const SKILLS = {
  punch: { cd: 3000 },
  dash: { cd: 4000 },
  bomb: { cd: 5000 },
  shield: { cd: 8000 },
  superpunch: { cd: 2000 }, // Guardian-only skill
};

// 🛡️ Guardian settings
const GUARDIAN_NAMES = ['syahirah', 'fauzan', 'nicole', 'khairi'];
const HOST_NAME = 'syahirah';      // only this player can start/end the round
const SUPER_PUNCH_RANGE = 4;       // normal punch is 2.6
const SUPER_PUNCH_FORCE = 28;      // normal punch is 15
const SUPER_PUNCH_UP = 12;         // upward launch
const GUARDIAN_LEASH = 6;          // how far a guardian can wander from their post

const PUNCH_RANGE = 2.6, PUNCH_FORCE = 15;
const DASH_V = 20, DASH_MS = 250;
const SHIELD_MS = 3000;
const FRIENDLY_PUNCH = true; // solo race: punches and bombs hit everyone

// 🎨 One unique bean color per runner (gold is reserved for guardians)
const PLAYER_COLORS = [
  0xff4d4d, 0x4d79ff, 0x2ecc71, 0xff9f1a, 0xb84dff, 0x00d2d3, 0xff6bcb, 0x8bc34a,
  0x795548, 0x1abc9c, 0xe84393, 0x3742fa, 0xffffff, 0x2f3542, 0xa4b0be, 0xff7f50,
  // 14 extra for 30 players
  0x800000, 0x000080, 0x006400, 0xff1493, 0x7fffd4, 0xdda0dd, 0x9acd32, 0xcd853f,
  0x4b0082, 0x40e0d0, 0xf08080, 0x556b2f, 0xc0c0c0, 0x8b008b,
];
const GUARDIAN_COLOR = 0xffd700;

// 💣 Bomb settings
const BOMB_THROW_V = 12;   // forward throw speed
const BOMB_UP_V = 8;       // upward throw speed (arc height)
const BOMB_FUSE = 1200;    // ms until it explodes
const BOMB_RADIUS = 4;     // blast radius
const BOMB_FORCE = 16;     // knockback strength

// answer = position in options, counting from 0
const QUESTION_BANK = [
  { q: 'What has keys but cannot open locks?', options: ['Piano', 'Map', 'Door'], answer: 0 },
  { q: 'What gets wetter the more it dries?', options: ['Sponge', 'Towel', 'Rain'], answer: 1 },
  { q: 'I have hands but cannot clap. What am I?', options: ['Robot', 'Glove', 'Clock'], answer: 2 },
  { q: 'What kind of ship has two mates but no captain?', options: ['Scholarship', 'Situationship', 'Relationship'], answer: 2 },
  { q: 'What can you catch but not throw?', options: ['Ball', 'A cold', 'Fish'], answer: 1 },
  { q: 'What has to be broken before you can use it?', options: ['Glass', 'Rule', 'Egg'], answer: 2 },
  { q: 'Throw away the outside and cook the inside, then eat the outside and throw away the inside. What is it?', options: ['Banana', 'Corn on the cob', 'Potato'], answer: 1 },
  { q: 'What goes up but never comes down?', options: ['Balloon', 'Your age', 'Smoke'], answer: 1 },
  { q: 'What has one eye but cannot see?', options: ['Pirate', 'Storm', 'Needle'], answer: 2 },
  { q: 'I sometimes run, but I cannot walk. What am I?', options: ['Foot', 'Nose', 'Shoes'], answer: 1 },
];

// ---------- State ----------
let phase = 'lobby';
let players = {};
let gates = [];
let tiles = [];
let bombs = [];
let bombSeq = 0;
let results = []; // 🏆 final leaderboard of the last round
let finishOrder = [];
let roundEnd = 0, resultsUntil = 0, winner = null;

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function buildGates() {
  const picks = shuffle([...QUESTION_BANK]).slice(0, COURSE.gateZs.length);
  return picks.map((item, i) => {
    const correct = item.options[item.answer];
    const options = shuffle([...item.options]);
    return { z: COURSE.gateZs[i], q: item.q, options, answer: options.indexOf(correct) };
  });
}
const publicGates = () => gates.map(({ z, q, options }) => ({ z, q, options }));

function resetTiles() {
  const T = COURSE.tiles;
  tiles = Array.from({ length: T.rows * T.cols }, () => ({ s: 0, until: 0 }));
}
function updateTiles(now) {
  for (const tl of tiles) {
    if (tl.s === 1 && now >= tl.until) { tl.s = 2; tl.until = now + TILE_GONE; }
    else if (tl.s === 2 && now >= tl.until) tl.s = 0;
  }
}
resetTiles();

const waveZ = (k, t) => POOL.z1 - (((t * POOL.waveSpeed + k * POOL.waveGap) % POOL_LEN) + POOL_LEN) % POOL_LEN;

function surfaceAt(x, z) {
  const hw = COURSE.halfWidth;
  if (Math.abs(x) <= hw) {
    for (const [a, b] of COURSE.floors) if (z >= a && z <= b) return { type: 'floor' };
    if (z >= POOL.z0 && z <= POOL.z1) return { type: 'water' };
    const T = COURSE.tiles;
    const row = Math.floor((z - T.z0) / T.size);
    const col = Math.min(T.cols - 1, Math.floor((x + hw) / T.size));
    if (row >= 0 && row < T.rows && col >= 0) {
      const i = row * T.cols + col;
      return tiles[i].s < 2 ? { type: 'tile', i } : null;
    }
  }
  for (const d of COURSE.discs)
    if (Math.hypot(x - d.x, z - d.z) <= d.r) return { type: 'disc', d };
  return null;
}

// 🎨 First color that no current player is using
function pickColor() {
  const used = new Set(Object.values(players).map(p => p.color));
  const free = PLAYER_COLORS.find(c => !used.has(c));
  return free !== undefined ? free : PLAYER_COLORS[Object.keys(players).length % PLAYER_COLORS.length];
}

// 🏅 Ranking: finishers first (by finish order), then by gates passed, then by distance
function rankRunners() {
  const runners = Object.values(players).filter(p => !p.guardian && !p.spectating);
  return runners.sort((a, b) => {
    const fa = finishOrder.indexOf(a.id), fb = finishOrder.indexOf(b.id);
    if (fa !== -1 || fb !== -1) return (fa === -1 ? Infinity : fa) - (fb === -1 ? Infinity : fb);
    if (b.gateIndex !== a.gateIndex) return b.gateIndex - a.gateIndex;
    return b.z - a.z;
  });
}

function spawn(p, i) {
  p.x = COURSE.halfWidth - 2 - (i % 8) * 2.2; p.y = 0;
  p.z = 2 - (Math.floor(i / 8) % 3) * 2;
  p.vx = p.vy = p.vz = 0;
  p.facing = 0; p.anim = 'idle'; p.grounded = true; p.launched = false;
  p.checkpointZ = 2; p.gateIndex = 0; p.finished = false;
  p.stunUntil = 0; p.hitUntil = 0; p.spectating = false;
  p.input = {};
  p.skillReadyAt = 0; p.skillHeld = false;
  p.shieldUntil = 0; p.dashUntil = 0; p.punchUntil = 0;
  p.wet = false; p.swimming = false;
  p.watching = false; // 👀 reset every round

  // 🛡️ Guardians stand in front of a gate, facing incoming runners
  if (p.guardian) {
    const gi = p.guardianSlot % COURSE.gateZs.length; // syahirah→gate 1, fauzan→2, nicole→3, khairi→1
    p.guardGate = gi;
    p.postZ = COURSE.gateZs[gi] - 3;
    p.x = Math.floor(p.guardianSlot / COURSE.gateZs.length) ? -4 : 4;
    p.z = p.postZ;
    p.checkpointZ = p.postZ; // respawn at their post if they fall
    p.facing = Math.PI;      // face toward -z (where runners come from)
  }
}

function sfx(p, type, onlyMe = false) {
  const e = { type, id: p.id, x: +p.x.toFixed(1), z: +p.z.toFixed(1) };
  if (onlyMe) io.to(p.id).emit('sfx', e);
  else io.emit('sfx', e);
}

function knock(p, now, vx, vy, vz, ms, sound = 'hit', force = false) {
  if (!force && now < p.shieldUntil) {
    p.hitUntil = now + 400;
    sfx(p, 'block');
    return;
  }
  p.vx = vx; p.vy = vy; p.vz = vz;
  p.stunUntil = now + ms; p.hitUntil = now + 400;
  p.anim = 'tumble'; p.grounded = false; p.launched = false; p.dashUntil = 0;
  if (sound) sfx(p, sound);
}

// ---------- Skills ----------
function useSkill(p, now, others) {
  const sk = SKILLS[p.skill];
  if (!sk || now < p.skillReadyAt || now < p.stunUntil) return;
  const fx = Math.sin(p.facing), fz = Math.cos(p.facing);

  if (p.skill === 'punch') {
    p.punchUntil = now + 250;
    let hit = false;
    for (const q of others) {
      if (q === p || q.finished || (!FRIENDLY_PUNCH && q.team === p.team)) continue;
      const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz);
      if (d > PUNCH_RANGE || Math.abs(q.y - p.y) > 1.5) continue;
      if (d > 0.01 && (dx * fx + dz * fz) / d < 0.3) continue;
      const nx = d > 0.01 ? dx / d : fx, nz = d > 0.01 ? dz / d : fz;
      knock(q, now, nx * PUNCH_FORCE, 7, nz * PUNCH_FORCE, 900, 'punch');
      hit = true;
    }
    if (!hit) sfx(p, 'swing');
  } else if (p.skill === 'dash') {
    p.vx = fx * DASH_V; p.vz = fz * DASH_V;
    p.vy = Math.max(p.vy, 2);
    p.dashUntil = now + DASH_MS;
    p.grounded = false; p.launched = false;
    sfx(p, 'dash');
  } else if (p.skill === 'bomb') {
    p.punchUntil = now + 250; // reuse the arm-swing animation
    bombs.push({
      id: ++bombSeq, owner: p.id, team: p.team,
      x: p.x + fx * 0.8, y: p.y + 1.4, z: p.z + fz * 0.8,
      vx: fx * BOMB_THROW_V + p.vx * 0.3,
      vy: BOMB_UP_V,
      vz: fz * BOMB_THROW_V + p.vz * 0.3,
      explodeAt: now + BOMB_FUSE,
    });
    sfx(p, 'throw');
  } else if (p.skill === 'shield') {
    p.shieldUntil = now + SHIELD_MS;
    sfx(p, 'shield');
  } else if (p.skill === 'superpunch') {
    p.punchUntil = now + 300; // reuse the fist animation
    let hit = false;
    for (const q of others) {
      if (q === p || q.finished || q.guardian) continue; // don't hit other guardians
      const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz);
      if (d > SUPER_PUNCH_RANGE || Math.abs(q.y - p.y) > 2) continue;
      if (d > 0.01 && (dx * fx + dz * fz) / d < 0.2) continue; // must be in front
      const nx = d > 0.01 ? dx / d : fx, nz = d > 0.01 ? dz / d : fz;
      knock(q, now, nx * SUPER_PUNCH_FORCE, SUPER_PUNCH_UP, nz * SUPER_PUNCH_FORCE, 1400, 'punch');
      hit = true;
    }
    if (!hit) sfx(p, 'swing');
  }
  p.skillReadyAt = now + sk.cd;
}

// ---------- Bombs ----------
function explode(b, now, list) {
  io.emit('explode', { x: +b.x.toFixed(2), y: +b.y.toFixed(2), z: +b.z.toFixed(2) });
  io.emit('sfx', { type: 'boom', id: null, x: +b.x.toFixed(1), z: +b.z.toFixed(1) });
  for (const q of list) {
    if (q.finished) continue;
    if (!FRIENDLY_PUNCH && q.team === b.team && q.id !== b.owner) continue;
    const dx = q.x - b.x, dy = q.y + 0.9 - b.y, dz = q.z - b.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > BOMB_RADIUS) continue;
    const hd = Math.hypot(dx, dz);
    const a = Math.random() * Math.PI * 2;
    const nx = hd > 0.1 ? dx / hd : Math.cos(a), nz = hd > 0.1 ? dz / hd : Math.sin(a);
    const s = 1 - (d / BOMB_RADIUS) * 0.5; // closer = stronger
    knock(q, now, nx * BOMB_FORCE * s, 6 + 6 * s, nz * BOMB_FORCE * s, 1100, 'hit');
  }
}

function updateBombs(now, dt, list) {
  for (let i = bombs.length - 1; i >= 0; i--) {
    const b = bombs[i];
    b.vy -= GRAVITY * dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    const surf = surfaceAt(b.x, b.z);
    const groundY = (surf && surf.type === 'water' ? POOL.y : 0) + 0.3;
    if (surf && b.y <= groundY && b.y > groundY - 0.8 && b.vy <= 0) {
      b.y = groundY; b.vy = 0;
      const f = Math.max(0, 1 - 6 * dt); // roll and slow down
      b.vx *= f; b.vz *= f;
    }
    if (now >= b.explodeAt) { explode(b, now, list); bombs.splice(i, 1); }
    else if (b.y < -20) bombs.splice(i, 1); // fell off the course
  }
}

function startRound() {
  phase = 'playing';
  gates = buildGates();
  resetTiles();
  bombs = [];
  results = [];
  finishOrder = []; winner = null;
  Object.values(players).forEach(spawn);
  roundEnd = Date.now() + ROUND_TIME * 1000;
  io.emit('roundStart', { gates: publicGates() });
}

function endRound() {
  phase = 'results';
  bombs = [];
  resultsUntil = Date.now() + 10000; // show leaderboard for 10 seconds
  results = rankRunners().map((p, i) => ({
    id: p.id, name: p.name, color: p.color,
    place: i + 1, finished: p.finished, gate: p.gateIndex,
  }));
  winner = results.length ? results[0].name : null;
}

// ---------- Per-player physics step ----------
function stepPlayer(p, now, t, dt, others) {
  const inp = p.input;
  const hw = COURSE.halfWidth;

  const pressed = !!inp.skill && !p.skillHeld;
  p.skillHeld = !!inp.skill;
  if (pressed && !p.finished) useSkill(p, now, others);

  const stunned = now < p.stunUntil;
  const dashing = now < p.dashUntil;
  const speed = p.wet ? SWIM_SPEED : SPEED;

  let mx = (inp.left ? 1 : 0) - (inp.right ? 1 : 0);
  let mz = (inp.forward ? 1 : 0) - (inp.back ? 1 : 0);
  const len = Math.hypot(mx, mz);
  if (len) { mx /= len; mz /= len; }

  if (!stunned) {
    if (p.anim === 'tumble' || p.anim === 'dive') p.anim = 'idle';
    if (dashing) {
      // keep dash speed
    } else if (p.launched) {
      p.vx += (mx * speed - p.vx) * Math.min(1, 2 * dt);
    } else {
      const k = Math.min(1, (p.grounded ? 12 : 4) * dt);
      p.vx += (mx * speed - p.vx) * k;
      p.vz += (mz * speed - p.vz) * k;
    }
    if (len && !dashing) p.facing = Math.atan2(mx, mz);
    if (inp.jump && p.grounded) {
      p.vy = p.swimming ? SWIM_JUMP : JUMP_V; p.grounded = false;
      sfx(p, p.swimming ? 'stroke' : 'jump');
    } else if (inp.dive && p.grounded && len && !p.wet) {
      p.vx = Math.sin(p.facing) * DIVE_V; p.vz = Math.cos(p.facing) * DIVE_V;
      p.vy = 4; p.grounded = false; p.stunUntil = now + 650; p.anim = 'dive';
      sfx(p, 'dive');
    }
  } else if (p.grounded) {
    const f = Math.max(0, 1 - 4 * dt);
    p.vx *= f; p.vz *= f;
  }

  if (p.wet) p.x += POOL.current * Math.sin(t * 0.7) * dt;
  p.x += p.vx * dt; p.z += p.vz * dt;
  p.vy -= GRAVITY * dt; p.y += p.vy * dt;

  if (p.z >= POOL.z0 && p.z <= POOL.z1 && p.y < 0.5)
    p.x = Math.max(-(hw - R), Math.min(hw - R, p.x));

  const surf = surfaceAt(p.x, p.z);
  const inWater = !!surf && surf.type === 'water';
  const groundY = inWater ? POOL.y : 0;
  if (surf && p.y <= groundY && p.y > groundY - 0.8 && p.vy <= 0) {
    p.y = groundY; p.vy = 0; p.grounded = true; p.launched = false;
  } else {
    p.grounded = false;
  }
  p.swimming = p.grounded && inWater;
  if (p.swimming && !p.wet) { p.wet = true; sfx(p, 'plop'); }
  if (!inWater) p.wet = false;

  if (p.grounded) {
    if (surf.type === 'tile' && tiles[surf.i].s === 0) {
      tiles[surf.i].s = 1;
      tiles[surf.i].until = now + TILE_SHAKE;
      sfx(p, 'crack');
    }
    if (surf.type === 'disc') {
      const d = surf.d, a = d.speed * dt, c = Math.cos(a), s = Math.sin(a);
      const rx = p.x - d.x, rz = p.z - d.z;
      p.x = d.x + rx * c + rz * s;
      p.z = d.z - rx * s + rz * c;
      p.facing += a;
    }
    for (const pad of COURSE.pads) {
      if (Math.abs(p.z - pad.z) <= pad.depth / 2 && Math.abs(p.x) <= hw) {
        p.vy = BOUNCE_V;
        p.vz = Math.max(p.vz, BOUNCE_FWD);
        p.grounded = false; p.launched = true;
        sfx(p, 'boing');
      }
    }
    for (const cp of COURSE.checkpoints)
      if (p.z >= cp && cp > p.checkpointZ) p.checkpointZ = cp;
  }

  if (p.y < -20) {
    sfx(p, 'splash');
    p.x = (Math.random() - 0.5) * 8; p.y = 3; p.z = p.checkpointZ;
    p.vx = p.vy = p.vz = 0; p.stunUntil = now + 500; p.anim = 'idle';
    p.launched = false; p.dashUntil = 0; p.wet = false; p.swimming = false;
  }

  // Obstacles
  if (now >= p.hitUntil) {
    for (const s of COURSE.sweepers) {
      const a = t * s.speed, cx = Math.cos(a), cz = Math.sin(a);
      const rx = p.x, rz = p.z - s.z;
      const proj = Math.max(-hw, Math.min(hw, rx * cx + rz * cz));
      const ox = rx - cx * proj, oz = rz - cz * proj;
      if (Math.hypot(ox, oz) < R + 0.35 && p.y < 1.1) {
        const sign = Math.sign(s.speed * proj) || 1;
        knock(p, now, -cz * sign * 14, 7, cx * sign * 14, 900);
      }
    }
    for (const pu of COURSE.pushers) {
      const px = Math.sin(t * pu.speed) * pu.range;
      const dx = p.x - px, dz = p.z - pu.z;
      const ox = PUSHER.hx + R - Math.abs(dx), oz = PUSHER.hz + R - Math.abs(dz);
      if (ox > 0 && oz > 0 && p.y < PUSHER.h) {
        if (ox < oz) {
          const s = Math.sign(dx) || 1;
          p.x = px + s * (PUSHER.hx + R);
          knock(p, now, s * 15, 5, p.vz, 700);
        } else {
          const s = Math.sign(dz) || 1;
          p.z = pu.z + s * (PUSHER.hz + R);
          knock(p, now, p.vx, 3, s * 8, 500);
        }
      }
    }
    const H = COURSE.hammer;
    for (const h of COURSE.hammers) {
      const ang = t * h.speed + h.phase;
      const th = H.amp * Math.sin(ang);
      const hx = H.len * Math.sin(th), hy = H.pivotY - H.len * Math.cos(th);
      const dx = p.x - hx, dy = p.y + 0.9 - hy, dz = p.z - h.z;
      if (Math.hypot(dx, dy, dz) < H.r + R) {
        const omega = H.amp * h.speed * Math.cos(ang);
        const dir = Math.abs(omega) > 0.2 ? Math.sign(omega) : (Math.sign(dx) || 1);
        knock(p, now, dir * 18, 9, dz * 2, 1000, 'thwack');
      }
    }
    if (p.wet && p.y < -0.3) {
      for (let k = 0; k < POOL.waveCount; k++) {
        if (Math.abs(p.z - waveZ(k, t)) < 0.8) {
          knock(p, now, p.vx * 0.5, 7, -4, 600, 'wave');
          break;
        }
      }
    }
  }

  // 🛡️ Guardians don't answer questions; keep them near their post (can't pass the gate)
  if (p.guardian) {
    p.z = Math.max(p.postZ - GUARDIAN_LEASH, Math.min(p.postZ + 2, p.z));
    return;
  }

  // Answer gates (solo: each player only tracks their own progress)
  const g = gates[p.gateIndex];
  if (g && p.z + R >= g.z) {
    const door = Math.max(0, Math.min(COURSE.doorCount - 1, Math.floor((hw - p.x) / DOOR_W)));
    if (door === g.answer) {
      p.gateIndex++;
      p.checkpointZ = Math.max(p.checkpointZ, g.z + 3);
      sfx(p, 'correct', true);
    } else {
      p.z = g.z - R - 0.05;
      knock(p, now, p.vx * 0.3, 5, -12, 1000, 'hit', true);
      io.to(p.id).emit('wrong');
    }
  } else if (!g && !p.finished && p.z >= COURSE.finishZ) {
    p.finished = true;
    finishOrder.push(p.id); // 🏁 1st to arrive = 1st in the list
    sfx(p, 'finish', true);
  }
}

function separate(list) {
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
      if (d > 0 && d < 2 * R && Math.abs(a.y - b.y) < 1.5) {
        const push = (2 * R - d) / 2, nx = dx / d, nz = dz / d;
        a.x -= nx * push; a.z -= nz * push;
        b.x += nx * push; b.z += nz * push;
      }
    }
  }
}

// 👀 When every runner has passed a guardian's gate, that guardian becomes a watcher
function updateGuardianWatch(list) {
  const runners = list.filter(p => !p.guardian);
  if (!runners.length) return;
  for (const g of list) {
    if (!g.guardian || g.watching) continue;
    const allPassed = runners.every(r => r.finished || r.gateIndex > g.guardGate);
    if (allPassed) {
      g.watching = true;
      g.input = {};
      g.vx = g.vy = g.vz = 0;
      console.log(`👀 ${g.name} is now watching (gate ${g.guardGate + 1} cleared)`);
      io.to(g.id).emit('nowWatching');
      sfx(g, 'finish', true);
    }
  }
}

// ---------- Networking ----------
io.on('connection', socket => {
  socket.emit('welcome', { id: socket.id, course: COURSE });

  socket.on('join', name => {
    if (players[socket.id]) return;
    if (Object.keys(players).length >= MAX_PLAYERS) return socket.emit('full', MAX_PLAYERS);

    const cleanName = String(name || 'Player').slice(0, 12);
    const key = cleanName.trim().toLowerCase();
    // Prevent two people from both claiming the same guardian name
    const nameTaken = Object.values(players).some(q => q.name.trim().toLowerCase() === key);
    const isGuardian = GUARDIAN_NAMES.includes(key) && !nameTaken;

    const p = {
      id: socket.id,
      name: cleanName,
      input: {},
      guardian: isGuardian,
      isHost: isGuardian && key === HOST_NAME,
      guardianSlot: isGuardian ? GUARDIAN_NAMES.indexOf(key) : -1,
      team: isGuardian ? 'guardian' : 'solo',
      color: isGuardian ? GUARDIAN_COLOR : pickColor(), // 🎨 automatic bean color
      skill: isGuardian ? 'superpunch' : 'punch',
    };
    spawn(p, Object.keys(players).length);
    players[socket.id] = p;
    console.log(`JOIN: ${p.name} → guardian=${p.guardian}, host=${p.isHost}, color=#${p.color.toString(16)}`);

    // Tell the client its role (used to show/hide the Start button)
    socket.emit('role', { guardian: p.guardian, host: p.isHost });

    if (phase === 'playing') {
      p.spectating = true;
      socket.emit('roundStart', { gates: publicGates() });
    }
  });

  socket.on('chooseSkill', s => {
    const p = players[socket.id];
    if (!p || p.guardian || s === 'superpunch') return; // guardians keep superpunch; others can't pick it
    if (SKILLS[s] && (phase !== 'playing' || p.spectating)) p.skill = s;
  });

  socket.on('input', i => {
    const p = players[socket.id];
    if (!p || typeof i !== 'object' || !i) return;
    p.input = {
      forward: !!i.forward, back: !!i.back, left: !!i.left,
      right: !!i.right, jump: !!i.jump, dive: !!i.dive, skill: !!i.skill,
    };
  });

  socket.on('start', () => {
    const p = players[socket.id];
    if (!p || !p.isHost) return socket.emit('notHost');
    if (phase !== 'lobby') return;
    if (Object.keys(players).length < MIN_PLAYERS) return socket.emit('needPlayers', MIN_PLAYERS);
    startRound();
  });

  socket.on('endRound', () => {
    const p = players[socket.id];
    if (phase === 'playing' && p && p.isHost) endRound();
  });

  socket.on('disconnect', () => delete players[socket.id]);
});

// ---------- Game loop ----------
setInterval(() => {
  const now = Date.now(), dt = TICK / 1000, t = (now - T0) / 1000;
  updateTiles(now);

  if (phase === 'playing') {
    updateGuardianWatch(Object.values(players).filter(p => !p.spectating));
    // Watchers are removed from physics, collisions, punches and bombs
    const active = Object.values(players).filter(p => !p.spectating && !p.watching);
    active.forEach(p => stepPlayer(p, now, t, dt, active));
    separate(active);
    updateBombs(now, dt, active);
    // Guardians never finish, so only check runners
    const runners = active.filter(p => !p.guardian);
    if (now >= roundEnd || (runners.length && runners.every(p => p.finished))) endRound();
  } else if (phase === 'results' && now >= resultsUntil) {
    phase = 'lobby';
  }

  // 🏅 Live place during the race, final place afterwards
  const placeOf = {};
  if (phase === 'playing') rankRunners().forEach((p, i) => (placeOf[p.id] = i + 1));
  else results.forEach(r => (placeOf[r.id] = r.place));

  io.emit('state', {
    t, phase, winner, results,
    tiles: tiles.map(tl => tl.s).join(''),
    bombs: bombs.map(b => ({
      id: b.id, x: +b.x.toFixed(2), y: +b.y.toFixed(2), z: +b.z.toFixed(2),
      l: Math.max(0, b.explodeAt - now),
    })),
    timeLeft: phase === 'playing' ? Math.max(0, Math.ceil((roundEnd - now) / 1000)) : 0,
    players: Object.values(players).map(p => ({
      id: p.id, name: p.name, team: p.team, skill: p.skill,
      x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2),
      f: +p.facing.toFixed(2),
      anim: now < p.dashUntil ? 'dive'
        : p.wet && p.anim === 'idle' ? 'swim'
        : p.anim === 'idle' && p.grounded && Math.hypot(p.vx, p.vz) > 1 ? 'run' : p.anim,
      cd: Math.max(0, Math.ceil((p.skillReadyAt - now) / 100) / 10),
      sh: now < p.shieldUntil,
      pu: now < p.punchUntil,
      gateIndex: p.gateIndex, finished: p.finished, spectating: p.spectating,
      guardian: !!p.guardian,
      watching: !!p.watching,
      color: p.color,
      rank: placeOf[p.id] || 0,
    })),
  });
}, TICK);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Quiz Dash 3D running on http://localhost:${PORT}`));
