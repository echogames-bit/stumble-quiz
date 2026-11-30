import * as THREE from 'three';
import { play, unlockAudio, toggleMute } from './sound.js';

const socket = io();
const $ = id => document.getElementById(id);

let myId = null, course = null, state = null, gates = [];
let serverT = 0, serverTAt = 0;
let amHost = false; // 🛡️ set by the 'role' message
const avatars = new Map();
const gateMeshes = [], sweepers = [], pushers = [];
const hammers = [], discs = [], tileMeshes = [], pads = [], waves = [];
const bombMeshes = new Map(), explosions = [];
const DOOR_COLORS = [0xe74c3c, 0x3498db, 0x9b59b6];

// ---------- Renderer & scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87d8ff);
scene.fog = new THREE.Fog(0x87d8ff, 70, 180);

const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 500);
camera.position.set(0, 14, -16);
const camTarget = new THREE.Vector3();

scene.add(new THREE.HemisphereLight(0xffffff, 0x88aacc, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 120 });
scene.add(sun, sun.target);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- Helpers ----------
const mat = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 });

function box(w, h, d, color, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  return m;
}

function textTexture(text, bg, fg, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (bg) {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#222'; g.lineWidth = 12; g.strokeRect(0, 0, w, h);
  }
  let size = Math.floor(h * 0.55);
  do { g.font = `bold ${size}px sans-serif`; size -= 2; }
  while (g.measureText(text).width > w - 30 && size > 10);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (!bg) { g.lineWidth = 6; g.strokeStyle = '#000'; g.strokeText(text, w / 2, h / 2); }
  g.fillStyle = fg; g.fillText(text, w / 2, h / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLabel(text, w, h, bg = '#ffffff') {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: textTexture(text, bg, '#222', 1024, Math.round(1024 * h / w)) })
  );
  m.rotation.y = Math.PI;
  scene.add(m);
  return m;
}

function setLabel(m, text, bg) {
  const { width, height } = m.material.map.image;
  m.material.map.dispose();
  m.material.map = textTexture(text, bg, '#222', width, height);
  m.material.needsUpdate = true;
}

// ---------- Course ----------
function buildCourse() {
  const hw = course.halfWidth, W = hw * 2, doorW = W / course.doorCount;

  const water = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), mat(0x2a8cff));
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, -18, course.finishZ / 2);
  scene.add(water);

  let stripe = 0;
  for (const [a, b] of course.floors) {
    for (let z = a; z < b; z += 10) {
      const len = Math.min(10, b - z);
      box(W, 1, len, stripe++ % 2 ? 0xffd23f : 0xffe680, 0, -0.5, z + len / 2);
    }
  }

  for (let x = -hw; x < hw; x++)
    for (let r = 0; r < 2; r++)
      box(1, 0.05, 1, (x + r) % 2 ? 0x111111 : 0xffffff, x + 0.5, 0.03, course.finishZ + r + 0.5);
  box(1, 7, 1, 0xff4fa3, -hw - 0.5, 3.5, course.finishZ);
  box(1, 7, 1, 0xff4fa3, hw + 0.5, 3.5, course.finishZ);
  box(W + 2, 1.6, 0.6, 0xff4fa3, 0, 7.5, course.finishZ);
  makeLabel('🏁 FINISH 🏁', W, 1.6, '#ff4fa3').position.set(0, 7.5, course.finishZ - 0.35);

  course.gateZs.forEach(gz => {
    const doors = [], labels = [];
    for (let d = 0; d < course.doorCount; d++) {
      const cx = hw - doorW * (d + 0.5);
      const door = box(doorW - 0.8, 4, 0.4, DOOR_COLORS[d], cx, 2, gz);
      door.material.transparent = true;
      door.material.opacity = 0.75;
      doors.push(door);
      const label = makeLabel('?', doorW - 1.2, 1.4);
      label.position.set(cx, 2.4, gz - 0.25);
      labels.push(label);
    }
    for (let d = 0; d <= course.doorCount; d++) box(0.8, 5.5, 0.8, 0x444444, hw - d * doorW, 2.75, gz);
    box(W + 0.8, 0.8, 0.8, 0x444444, 0, 5.9, gz);
    const qSign = makeLabel(' ', W, 2.2, '#ffb400');
    qSign.position.set(0, 7.6, gz - 0.1);
    gateMeshes.push({ doors, labels, qSign });
  });

  course.sweepers.forEach(s => {
    const g = new THREE.Group();
    g.position.set(0, 0, s.z);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.8, 1.6, 16), mat(0x333333));
    pole.position.y = 0.8;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(W, 0.5, 0.5), mat(0xff3366));
    arm.position.y = 0.6;
    arm.castShadow = true;
    g.add(pole, arm);
    scene.add(g);
    sweepers.push({ g, s });
  });

  course.pushers.forEach(pu => pushers.push({ m: box(3.2, 2, 2.4, 0x7d3cff, 0, 1, pu.z), pu }));

  const H = course.hammer;
  course.hammers.forEach(h => {
    box(1, H.pivotY + 1, 1, 0x444444, -hw - 1, (H.pivotY + 1) / 2, h.z);
    box(1, H.pivotY + 1, 1, 0x444444, hw + 1, (H.pivotY + 1) / 2, h.z);
    box(W + 3, 0.8, 0.8, 0x444444, 0, H.pivotY + 0.6, h.z);
    const pivot = new THREE.Group();
    pivot.position.set(0, H.pivotY, h.z);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.3, H.len, 0.3), mat(0x999999));
    arm.position.y = -H.len / 2;
    const head = new THREE.Mesh(new THREE.CylinderGeometry(H.r, H.r, 3, 24), mat(0xff7a00));
    head.rotation.z = Math.PI / 2;
    head.position.y = -H.len;
    head.castShadow = true;
    const cap1 = new THREE.Mesh(new THREE.CylinderGeometry(H.r + 0.1, H.r + 0.1, 0.3, 24), mat(0x222222));
    cap1.rotation.z = Math.PI / 2;
    cap1.position.set(1.5, -H.len, 0);
    const cap2 = cap1.clone();
    cap2.position.x = -1.5;
    pivot.add(arm, head, cap1, cap2);
    scene.add(pivot);
    hammers.push({ pivot, h });
  });

  const T = course.tiles;
  for (let r = 0; r < T.rows; r++) {
    for (let c = 0; c < T.cols; c++) {
      const x = -hw + T.size * (c + 0.5), z = T.z0 + T.size * (r + 0.5);
      const color = (r + c) % 2 ? 0x4fd1ff : 0x9be7ff;
      const m = box(T.size - 0.25, 0.6, T.size - 0.25, color, x, -0.3, z);
      tileMeshes.push({ m, x, color });
    }
  }

  course.discs.forEach(d => {
    const g = new THREE.Group();
    g.position.set(d.x, 0, d.z);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(d.r, d.r, 0.8, 40), mat(0x5ce65c));
    top.position.y = -0.4;
    top.receiveShadow = true;
    const stripeA = new THREE.Mesh(new THREE.BoxGeometry(d.r * 2 - 0.4, 0.05, 1), mat(0xffffff));
    stripeA.position.y = 0.02;
    const stripeB = stripeA.clone();
    stripeB.rotation.y = Math.PI / 2;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.1, 18, 12), mat(0x666666));
    stem.position.y = -9.8;
    g.add(top, stripeA, stripeB, stem);
    scene.add(g);
    discs.push({ g, d });
  });

  course.pads.forEach(pad => {
    const m = box(W, 0.3, pad.depth, 0x39ff14, 0, -0.1, pad.z);
    for (let x = -hw + 2.5; x < hw; x += 5) box(1.2, 0.32, 1.2, 0x1a8f00, x, -0.1, pad.z);
    makeLabel('▲ BOING ▲', 8, 1.6, '#39ff14').position.set(0, 4.5, pad.z);
    pads.push({ m, pad, squash: 0 });
  });

  if (course.pool) {
    const P = course.pool, len = P.z1 - P.z0, mid = (P.z0 + P.z1) / 2;
    box(W, 0.6, len, 0x1c6fd1, 0, -3.3, mid);
    box(1, 3.6, len, 0xffffff, -hw - 0.5, -1.3, mid);
    box(1, 3.6, len, 0xffffff, hw + 0.5, -1.3, mid);
    const poolWater = new THREE.Mesh(
      new THREE.BoxGeometry(W, 2.8, len),
      new THREE.MeshStandardMaterial({ color: 0x3fb4ff, transparent: true, opacity: 0.55 })
    );
    poolWater.position.set(0, -1.6, mid);
    scene.add(poolWater);
    for (let k = 0; k < P.waveCount; k++) {
      const w = box(W, 0.8, 1.6, 0xe8f8ff, 0, 0, P.z1);
      w.material.transparent = true;
      w.material.opacity = 0.85;
      waves.push({ m: w, k });
    }
    makeLabel('🏊 SWIM! Jump over the waves', 12, 1.6, '#3fb4ff').position.set(0, 4.5, P.z0 - 1);
  }
}

// ---------- Characters ----------
function makeBean(color, name, guardian) {
  const group = new THREE.Group(), inner = new THREE.Group();
  inner.position.y = 0.9;
  group.add(inner);

  // 🎨 Color comes from the server (gold for guardians)
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.6, 0.6, 6, 16), mat(color ?? 0x4d79ff));
  body.castShadow = true;
  inner.add(body);

  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 12), mat(0xffffff));
    eye.position.set(s * 0.22, 0.35, 0.5);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), mat(0x111111));
    pupil.position.z = 0.12;
    eye.add(pupil);
    inner.add(eye);
  }

  const tag = new THREE.Sprite(new THREE.SpriteMaterial({
    map: textTexture(guardian ? `🛡️ ${name}` : name, null, '#fff', 256, 64),
    depthTest: false,
  }));
  tag.scale.set(2.4, 0.6, 1);
  tag.position.y = 2.4;
  group.add(tag);

  const fist = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 12), mat(0xffffff));
  fist.position.set(0.45, 0, 0.4);
  fist.visible = false;
  inner.add(fist);

  const shield = new THREE.Mesh(
    new THREE.SphereGeometry(1.3, 24, 16),
    new THREE.MeshStandardMaterial({ color: 0x66ccff, transparent: true, opacity: 0.35,
                                     emissive: 0x2288ff, emissiveIntensity: 0.4 })
  );
  shield.position.y = 0.9;
  shield.visible = false;
  group.add(shield);

  scene.add(group);
  return { group, inner, fist, shield, target: new THREE.Vector3(), f: 0, anim: 'idle', punch: false, sh: false };
}

function syncAvatars() {
  const seen = new Set();
  for (const p of state.players) {
    seen.add(p.id);
    let a = avatars.get(p.id);
    if (!a) { a = makeBean(p.color, p.name, p.guardian); avatars.set(p.id, a); a.group.position.set(p.x, p.y, p.z); }
    a.target.set(p.x, p.y, p.z);
    if (a.group.position.distanceTo(a.target) > 8) a.group.position.copy(a.target);
    a.f = p.f;
    a.anim = p.anim;
    a.punch = p.pu;
    a.sh = p.sh;
    a.group.visible = state.phase !== 'lobby' && !p.spectating && !p.watching;
  }
  for (const [id, a] of avatars) if (!seen.has(id)) { scene.remove(a.group); avatars.delete(id); }
}

// ---------- 💣 Bombs ----------
function makeBomb() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.4, 16, 16), mat(0x222222));
  body.castShadow = true;
  const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.3, 8), mat(0x8b5a2b));
  fuse.position.y = 0.45;
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffdd33 }));
  spark.position.y = 0.62;
  g.add(body, fuse, spark);
  g.userData = { target: new THREE.Vector3(), body, spark, left: 9999 };
  scene.add(g);
  return g;
}

function syncBombs() {
  const seen = new Set();
  for (const b of state.bombs || []) {
    seen.add(b.id);
    let m = bombMeshes.get(b.id);
    if (!m) { m = makeBomb(); m.position.set(b.x, b.y, b.z); bombMeshes.set(b.id, m); }
    m.userData.target.set(b.x, b.y, b.z);
    m.userData.left = b.l;
  }
  for (const [id, m] of bombMeshes) if (!seen.has(id)) { scene.remove(m); bombMeshes.delete(id); }
}

socket.on('explode', e => {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(1, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xff8800, transparent: true, opacity: 0.9 })
  );
  m.position.set(e.x, e.y, e.z);
  scene.add(m);
  explosions.push({ m, age: 0 });
});

// ---------- Skills ----------
const SKILL_INFO = {
  punch: { icon: '👊', name: 'Punch' },
  dash: { icon: '💨', name: 'Dash' },
  bomb: { icon: '💣', name: 'Bomb' },
  shield: { icon: '🛡️', name: 'Shield' },
  superpunch: { icon: '💥', name: 'Super Punch' },
};
let mySkill = localStorage.getItem('qd-skill');
if (!SKILL_INFO[mySkill] || mySkill === 'superpunch') mySkill = 'punch';
let lastCd = 0;

function highlightSkill() {
  document.querySelectorAll('#skillPick button').forEach(b =>
    b.classList.toggle('selected', b.dataset.skill === mySkill));
}
document.querySelectorAll('#skillPick button').forEach(b => {
  b.onclick = () => {
    mySkill = b.dataset.skill;
    localStorage.setItem('qd-skill', mySkill);
    socket.emit('chooseSkill', mySkill);
    highlightSkill();
  };
});
highlightSkill();

// ---------- Lobby ----------
$('join').onclick = () => {
  socket.emit('join', $('name').value.trim() || 'Player');
  socket.emit('chooseSkill', mySkill);
  $('join').style.display = 'none';
  $('name').style.display = 'none';
  $('start').style.display = 'none'; // shown only to syahirah via 'role'
};
$('start').onclick = () => socket.emit('start');
if ($('endRound')) $('endRound').onclick = () => { socket.emit('endRound'); $('endRound').blur(); };

socket.on('role', r => {
  amHost = !!r.host;
  $('start').style.display = r.host ? 'inline-block' : 'none';
  const pick = $('skillPick');
  if (pick) pick.style.display = r.guardian ? 'none' : '';
});
socket.on('notHost', () => alert('Only Syahirah can start the round!'));
socket.on('needPlayers', n => alert(`Need at least ${n} players to start.`));

// ---------- Input ----------
const keys = { forward: false, back: false, left: false, right: false, jump: false, dive: false, skill: false };
const keyMap = {
  KeyW: 'forward', ArrowUp: 'forward', KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  Space: 'jump', ShiftLeft: 'dive', ShiftRight: 'dive', KeyE: 'skill',
};
function setKey(e, val) {
  const k = keyMap[e.code];
  if (!k || document.activeElement.tagName === 'INPUT') return;
  e.preventDefault();
  if (keys[k] !== val) { keys[k] = val; socket.emit('input', keys); }
}
addEventListener('keydown', e => setKey(e, true));
addEventListener('keyup', e => setKey(e, false));

function releaseAll() {
  let changed = false;
  for (const k in keys) if (keys[k]) { keys[k] = false; changed = true; }
  if (changed) socket.emit('input', keys);
}
addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

if ($('skillHud')) {
  $('skillHud').addEventListener('pointerdown', e => {
    e.preventDefault();
    keys.skill = true; socket.emit('input', keys);
    setTimeout(() => { keys.skill = false; socket.emit('input', keys); }, 120);
  });
}

addEventListener('pointerdown', unlockAudio);
addEventListener('keydown', e => {
  unlockAudio();
  if (e.code === 'KeyM' && document.activeElement.tagName !== 'INPUT') {
    const m = toggleMute();
    $('help').textContent = m
      ? '🔇 Sound off (press M to turn on)'
      : 'WASD / Arrows = move · Space = jump · Shift = dive · E = skill · Q = switch view · M = mute';
  }
});

// ---------- 👀 Spectate ----------
let spectateId = null;

function watchList() {
  if (!state) return [];
  const runners = state.players.filter(p => !p.guardian && !p.spectating && !p.watching);
  const stillRunning = runners.filter(p => !p.finished);
  return stillRunning.length ? stillRunning : runners;
}

function pickSpectate(step = 0) {
  const list = watchList();
  if (!list.length) { spectateId = null; return; }
  const i = list.findIndex(p => p.id === spectateId);
  if (i === -1) {
    // Target missing: follow the runner who is furthest ahead
    spectateId = list.slice().sort((a, b) => b.z - a.z)[0].id;
  } else if (step) {
    spectateId = list[(i + step + list.length) % list.length].id;
  }
}

function amWatching() {
  const me = state && state.players.find(p => p.id === myId);
  return !!(state && state.phase === 'playing' && me && (me.watching || me.spectating));
}

addEventListener('keydown', e => {
  if (e.code === 'KeyQ' && document.activeElement.tagName !== 'INPUT' && amWatching()) pickSpectate(1);
});

socket.on('nowWatching', () => {
  spectateId = null;
  pickSpectate(0);
});

// ---------- Network ----------
socket.on('welcome', d => { myId = d.id; if (!course) { course = d.course; buildCourse(); } });

socket.on('roundStart', d => {
  gates = d.gates;
  spectateId = null;
  gates.forEach((g, gi) => {
    const gm = gateMeshes[gi];
    if (!gm) return;
    setLabel(gm.qSign, g.q, '#ffb400');
    g.options.forEach((opt, d2) => setLabel(gm.labels[d2], `${'ABC'[d2]}: ${opt}`, '#ffffff'));
  });
  play('start');
});

let lastPhase = null;
socket.on('state', s => {
  state = s;
  serverT = s.t;
  serverTAt = performance.now();
  syncAvatars();
  syncBombs();
  updateUI();
  if (amWatching()) pickSpectate(0); // switch automatically if the target finishes or leaves
  if (s.phase === 'results' && lastPhase === 'playing') {
    const mine = (s.results || []).find(r => r.id === myId);
    if (!mine) play('finish');                 // guardians / spectators
    else if (mine.place === 1) play('win');    // 🥇 No. 1
    else if (mine.finished) play('finish');
    else play('lose');
  }
  lastPhase = s.phase;
});

socket.on('full', max => {
  alert(`Sorry, the game is full (${max} players max). Please try again later.`);
  $('join').style.display = 'inline-block';
  $('name').style.display = 'inline-block';
  $('start').style.display = 'none';
});

socket.on('wrong', () => {
  $('flash').style.opacity = 0.5;
  setTimeout(() => ($('flash').style.opacity = 0), 150);
  play('wrong');
});

socket.on('sfx', e => {
  if (e.id === myId) return play(e.type);
  const me = avatars.get(amWatching() && spectateId ? spectateId : myId);
  if (!me || !me.group.visible) return;
  const d = Math.hypot(e.x - me.group.position.x, e.z - me.group.position.z);
  if (d < 30) play(e.type, 0.6 * (1 - d / 30));
});

// ---------- UI ----------
const escapeHtml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cssColor = c => '#' + (c ?? 0xffffff).toString(16).padStart(6, '0');

// 🏆 Leaderboard box (created by code, no HTML changes needed)
const board = document.createElement('div');
Object.assign(board.style, {
  position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
  background: 'rgba(0,0,0,0.8)', color: '#fff', padding: '20px 30px', borderRadius: '16px',
  font: 'bold 18px sans-serif', minWidth: '320px', zIndex: 50, display: 'none',
});
document.body.appendChild(board);

function renderLeaderboard() {
  const list = state.results || [];
  const medal = i => ['🥇', '🥈', '🥉'][i] || `#${i + 1}`;
  board.innerHTML = `<div style="font-size:26px;text-align:center;margin-bottom:12px">🏆 Final Results</div>` +
    (list.length ? list.map((r, i) => `
      <div style="display:flex;align-items:center;gap:10px;margin:6px 0;${r.id === myId ? 'background:rgba(255,255,255,0.15);border-radius:8px;' : ''}padding:4px 8px">
        <span style="width:40px">${medal(i)}</span>
        <span style="width:16px;height:16px;border-radius:50%;background:${cssColor(r.color)};border:2px solid #fff"></span>
        <span style="flex:1">${escapeHtml(r.name)}</span>
        <small>${r.finished ? '🏁 Finished' : `Gate ${r.gate}/${gates.length}`}</small>
      </div>`).join('')
    : '<div style="text-align:center">No runners this round</div>');
}

function updateUI() {
  const me = state.players.find(p => p.id === myId);

  const runnerCount = state.players.filter(p => !p.guardian).length;
  $('red').textContent = me && !me.guardian && me.rank ? `🏅 Your place: #${me.rank}` : '🏃 Solo Race';
  $('blue').textContent = `👥 Runners: ${runnerCount}`;

  $('lobby').style.display = state.phase === 'lobby' || !me ? 'flex' : 'none';
  if ($('endRound')) $('endRound').style.display = state.phase === 'playing' && me && amHost ? 'block' : 'none';

  $('players').innerHTML = state.players
    .slice().sort((a, b) => (a.rank || 99) - (b.rank || 99))
    .map(p => `<div style="color:${cssColor(p.color)}">${p.rank ? `#${p.rank} ` : ''}${(SKILL_INFO[p.skill] || {}).icon || ''} ${escapeHtml(p.name)}</div>`)
    .join('');

  const hud = $('skillHud');
  if (hud) {
    if (state.phase === 'playing' && me && !me.spectating && !me.watching && !me.finished) {
      const info = SKILL_INFO[me.skill] || SKILL_INFO.punch;
      hud.style.display = 'flex';
      hud.innerHTML = me.cd > 0
        ? `${info.icon}<small>${me.cd.toFixed(1)}s</small>`
        : `${info.icon}<small>Press E</small>`;
      hud.classList.toggle('cooling', me.cd > 0);
      if (lastCd > 0 && me.cd === 0) play('ready');
      lastCd = me.cd;
    } else {
      hud.style.display = 'none';
    }
  }

  const q = $('question');
  if (state.phase === 'playing') {
    $('status').textContent = `⏱ ${state.timeLeft}s`;
    if (!me || me.spectating) q.textContent = '👀 Spectating: you will join next round (Q = switch player)';
    else if (me.watching) {
      const target = state.players.find(p => p.id === spectateId);
      q.textContent = `👀 Everyone passed your gate! Watching ${target ? target.name : '...'} (press Q to switch)`;
    }
    else if (me.guardian) q.textContent = '🛡️ You are a GUARDIAN! Press E to SUPER PUNCH runners!';
    else if (me.finished) q.textContent = `🏁 You finished #${me.rank}! Watch the others!`;
    else if (gates[me.gateIndex]) q.textContent = `Gate ${me.gateIndex + 1}: ${gates[me.gateIndex].q}`;
    else q.textContent = 'Run to the finish line! 🏁';
  } else if (state.phase === 'results') {
    $('status').textContent = 'Round over';
    q.textContent = state.winner ? `🏆 ${state.winner} is No. 1!` : 'Round over!';
  } else {
    $('status').textContent = 'Lobby';
    q.textContent = 'Waiting for players...';
  }

  // 🏆 Show the leaderboard only on the results screen
  if (state.phase === 'results') { renderLeaderboard(); board.style.display = 'block'; }
  else board.style.display = 'none';
}

// ---------- Render loop ----------
const clock = new THREE.Clock();
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05), time = clock.elapsedTime;
  const k = 1 - Math.exp(-15 * dt);
  const t = serverT + (performance.now() - serverTAt) / 1000;

  sweepers.forEach(({ g, s }) => (g.rotation.y = -t * s.speed));
  pushers.forEach(({ m, pu }) => (m.position.x = Math.sin(t * pu.speed) * pu.range));
  if (course) hammers.forEach(({ pivot, h }) =>
    (pivot.rotation.z = course.hammer.amp * Math.sin(t * h.speed + h.phase)));
  discs.forEach(({ g, d }) => (g.rotation.y = t * d.speed));

  if (course && course.pool) {
    const P = course.pool, len = P.z1 - P.z0;
    waves.forEach(({ m, k: wk }) => {
      m.position.z = P.z1 - (((t * P.waveSpeed + wk * P.waveGap) % len) + len) % len;
      m.position.y = Math.sin(time * 6 + wk) * 0.08;
    });
  }

  if (state && state.tiles) {
    tileMeshes.forEach((tm, i) => {
      const s = state.tiles[i];
      tm.m.visible = s !== '2';
      if (s === '1') {
        tm.m.material.color.setHex(0xff5533);
        tm.m.position.x = tm.x + (Math.random() - 0.5) * 0.2;
      } else {
        tm.m.material.color.setHex(tm.color);
        tm.m.position.x = tm.x;
      }
    });
  }

  pads.forEach(pd => {
    for (const a of avatars.values()) {
      const p = a.group.position;
      if (a.group.visible && Math.abs(p.z - pd.pad.z) < pd.pad.depth / 2 + 0.5 && p.y < 0.6) pd.squash = 1;
    }
    pd.squash *= Math.exp(-8 * dt);
    pd.m.scale.y = 1 - 0.6 * pd.squash;
  });

  // 💣 Bombs: fly smoothly, spin, and flash red faster before exploding
  for (const m of bombMeshes.values()) {
    m.position.lerp(m.userData.target, k);
    m.rotation.x += dt * 6;
    const blink = m.userData.left < 500 ? Math.sin(time * 40) > 0 : Math.sin(time * 12) > 0.6;
    m.userData.body.material.color.setHex(blink ? 0xff2222 : 0x222222);
    m.userData.spark.scale.setScalar(0.7 + Math.random() * 0.6);
  }

  // 💥 Explosions: grow and fade out
  for (let i = explosions.length - 1; i >= 0; i--) {
    const ex = explosions[i];
    ex.age += dt;
    ex.m.scale.setScalar(1 + (ex.age / 0.4) * 3);
    ex.m.material.opacity = Math.max(0, 0.9 * (1 - ex.age / 0.4));
    if (ex.age >= 0.4) {
      scene.remove(ex.m);
      ex.m.geometry.dispose();
      ex.m.material.dispose();
      explosions.splice(i, 1);
    }
  }

  for (const a of avatars.values()) {
    a.group.position.lerp(a.target, k);
    a.group.rotation.y += wrap(a.f - a.group.rotation.y) * k;
    const inner = a.inner;

    a.shield.visible = a.sh;
    if (a.sh) a.shield.rotation.y += dt * 2;

    const fistZ = a.punch ? 1.3 : 0.4;
    a.fist.position.z += (fistZ - a.fist.position.z) * Math.min(1, 25 * dt);
    a.fist.visible = a.punch || a.fist.position.z > 0.5;

    if (a.anim === 'tumble') inner.rotation.x += dt * 14;
    else {
      const tilt = a.anim === 'dive' ? 1.4 : a.anim === 'swim' ? 1.3 : 0;
      inner.rotation.x = wrap(inner.rotation.x);
      inner.rotation.x += (tilt - inner.rotation.x) * k;
    }

    if (a.anim === 'run') {
      inner.position.y = 0.9 + Math.abs(Math.sin(time * 14)) * 0.2;
      inner.rotation.z = Math.sin(time * 14) * 0.12;
    } else if (a.anim === 'swim') {
      inner.position.y = 0.5 + Math.sin(time * 5) * 0.08;
      inner.rotation.z = Math.sin(time * 8) * 0.3;
    } else {
      inner.position.y += ((a.anim === 'dive' ? 0.6 : 0.9) - inner.position.y) * k;
      inner.rotation.z *= 1 - k;
    }
  }

  // 📷 Camera follows me, or the runner I'm spectating
  const followId = amWatching() && spectateId ? spectateId : myId;
  const me = avatars.get(followId);
  let lookX = 0, lookY = 0, lookZ = 12;
  if (me && me.group.visible) {
    const p = me.group.position, py = Math.max(p.y, -5);
    camTarget.set(p.x, py + 7, p.z - 11);
    lookX = p.x; lookY = py + 1.5; lookZ = p.z + 8;
  } else {
    camTarget.set(0, 14, -16);
  }
  camera.position.lerp(camTarget, 1 - Math.exp(-6 * dt));
  camera.lookAt(lookX, lookY, lookZ);
  sun.position.set(lookX + 15, 40, lookZ - 18);
  sun.target.position.set(lookX, 0, lookZ - 8);

  renderer.render(scene, camera);
}
animate();
