// aei-meridian v2. Original controller: time-weighted routes, halted gunnery, clear firing lanes.
const CFG = { squad: ["mbt", "mbt", "mbt"], halt: 1, lead: 1, hold: 0.6, spread: 1.5, lane: 1, face: 1 };
const FP = 65536;
let rules, map, side, routes, lastPos = {};
const clamp = v => Math.max(-FP, Math.min(FP, Math.round(v)));
const angle = (x, y) => Math.round(Math.atan2(y, x) * 4096 / (2 * Math.PI)) & 4095;
const delta = (a, b) => ((a - b + 2048) & 4095) - 2048;
const cell = (x, y) => Math.floor(y / FP) * map.width + Math.floor(x / FP);
const open = i => (rules.terrainSpeed[map.terrain[i]] || 0) > 0;

function neighbors(i) {
  const w = map.width, r = [], x = i % w;
  if (x > 0) r.push(i - 1);
  if (x < w - 1) r.push(i + 1);
  if (i >= w) r.push(i - w);
  if (i < w * (map.height - 1)) r.push(i + w);
  return r;
}

// travel-time field (bucketed Dijkstra): roads are cheap, forest is dear, walls add a little
function field(objective) {
  const n = map.width * map.height, d = new Int32Array(n).fill(-1), done = new Uint8Array(n), b = [];
  const goal = cell(objective.x, objective.y);
  d[goal] = 0; b[0] = [goal];
  for (let c = 0; c < b.length; c++) {
    const q = b[c];
    if (!q) continue;
    for (let k = 0; k < q.length; k++) {
      const i = q[k];
      if (done[i]) continue;
      done[i] = 1;
      for (const j of neighbors(i)) {
        if (done[j] || !open(j)) continue;
        let cost = Math.round(10 * FP / rules.terrainSpeed[map.terrain[j]]);
        for (const m of neighbors(j)) if (!open(m)) { cost += 2; break; }
        const nd = c + cost;
        if (d[j] < 0 || nd < d[j]) { d[j] = nd; (b[nd] ||= []).push(j); }
      }
    }
  }
  return d;
}

// is the straight lane free of buildings, ruins and higher ground, and of our own ground hulls?
function lane(u, tx, ty, friends) {
  const dx = tx - u.x, dy = ty - u.y, len = Math.hypot(dx, dy), n = Math.ceil(len / (FP / 2));
  const h0 = map.heights[cell(u.x, u.y)] + rules.units[u.kind].eyeHeight, h1 = map.heights[cell(tx, ty)] + 3;
  let last = -1, trees = 0;
  for (let k = 2; k < n - 1; k++) {
    const f = k / n, i = cell(u.x + dx * f, u.y + dy * f), t = map.terrain[i];
    if (i === last) continue;
    last = i;
    if (t === 8 || t === 6) return false;
    if (t === 1 && ++trees >= rules.forestStopsShellsAfter) return false;
    if (map.heights[i] > h0 + (h1 - h0) * f + 1) return false;
  }
  for (const a of friends) {
    if (a.id === u.id || !a.alive) continue;
    const p = ((a.x - u.x) * dx + (a.y - u.y) * dy) / (len * len || 1);
    if (p <= 0 || p >= 1) continue;
    if (Math.hypot(a.x - u.x - dx * p, a.y - u.y - dy * p) < rules.units[a.kind].radius + FP * 0.15) return false;
  }
  return true;
}

function drive(u, spec, objective, f, order) {
  const close = Math.hypot(objective.x - u.x, objective.y - u.y);
  if (close < Math.max(FP / 3, objective.radius / 2)) return false;
  // follow the field a few tiles ahead while the straight line stays open
  let i = cell(u.x, u.y), target = i;
  for (let step = 0; step < 4; step++) {
    let next = i;
    for (const j of neighbors(i)) if (f[j] >= 0 && (f[next] < 0 || f[j] < f[next])) next = j;
    if (next === i) break;
    i = next;
    if (step === 0) { target = i; continue; }
    const x = (i % map.width + 0.5) * FP, y = (Math.floor(i / map.width) + 0.5) * FP;
    const L = Math.hypot(x - u.x, y - u.y), px = -(y - u.y) / L * 0.45 * FP, py = (x - u.x) / L * 0.45 * FP;
    let ok = true;
    for (let k = 1; k <= 8 && ok; k++) {
      const ax = u.x + (x - u.x) * k / 8, ay = u.y + (y - u.y) * k / 8;
      ok = open(cell(ax + px, ay + py)) && open(cell(ax - px, ay - py));
    }
    if (!ok) break;
    target = i;
  }
  const same = target === cell(u.x, u.y);
  const tx = same ? objective.x : (target % map.width + 0.5) * FP;
  const ty = same ? objective.y : (Math.floor(target / map.width) + 0.5) * FP;
  const turn = delta(angle(tx - u.x, ty - u.y), u.heading);
  order.steer = clamp(turn * FP / spec.turnRate);
  order.throttle = Math.abs(turn) < 300 ? FP : Math.abs(turn) < 600 ? FP / 4 : 0;
  if (u.blocked) { order.throttle = -FP / 2; order.steer = turn < 0 ? -FP : FP; }
  return true;
}

globalThis.controller = {
  draft(h) {
    if (!h.draft) return undefined;
    const cost = CFG.squad.reduce((t, k) => t + (h.draft.costs[k] ?? Infinity), 0);
    if (cost <= h.draft.budget) return CFG.squad;
  },
  hello(h) {
    ({ rules, map, side } = h);
    routes = h.objectives.map(field);
  },
  tick(o) {
    const assigned = o.objectives.map(() => 0), orders = [], claimed = {};
    for (const u of o.units) {
      if (!u.alive) continue;
      const spec = rules.units[u.kind], gun = spec.gun, order = { id: u.id }, at = cell(u.x, u.y);
      let goal = -1, best = -Infinity;
      for (let j = 0; j < o.objectives.length; j++) {
        const d = routes[j][at], p = o.objectives[j];
        if (d < 0) continue;
        const v = (p.weight || 1) / (8 + d / 10) / (1 + assigned[j] * CFG.spread) * (p.owner === side ? CFG.hold : 1);
        if (v > best) { best = v; goal = j; }
      }
      let target = null, score = -Infinity;
      const range = gun.maxRange || spec.secondary?.maxRange || 0;
      for (const c of o.contacts) {
        const d = Math.hypot(c.x - u.x, c.y - u.y);
        if (d > range || d < (gun.minRange || 0)) continue;
        if (c.kind === "drone" && gun.antiAir === false) continue;
        if (CFG.lane && !gun.lockTicks && !lane(u, c.x, c.y, o.units)) continue;
        const kind = rules.units[c.kind], hp = Math.max(1, c.hpFrac / FP * kind.hp);
        const hit = Math.max(1, (gun.damage || 6) - kind.armor[0]);
        const turn = Math.abs(delta(angle(c.x - u.x, c.y - u.y), u.turret));
        const v = (c.kind === "apc" ? 2 : 1) * (1 + (claimed[c.id] || 0) * 0.3) * (0.5 + Math.min(1, hit / hp)) /
          (1 + d / FP / 10 + turn / 400);
        if (v > score) { score = v; target = c; }
      }
      const moving = goal >= 0 && o.canMove && drive(u, spec, o.objectives[goal], routes[goal], order);
      if (target) {
        claimed[target.id] = (claimed[target.id] || 0) + 1;
        let x = target.x, y = target.y;
        if (CFG.lead && gun.shellSpeed) {
          const t = Math.hypot(x - u.x, y - u.y) / gun.shellSpeed, a = target.heading * 2 * Math.PI / 4096;
          x += Math.cos(a) * target.speed * t; y += Math.sin(a) * target.speed * t;
        }
        x = Math.round(x); y = Math.round(y);
        const off = Math.abs(delta(angle(x - u.x, y - u.y), u.turret));
        if (gun.lockTicks) {
          order.target = target.id;
          if (u.reload === 0 && u.lockTarget === target.id && u.lockTicks >= gun.lockTicks) order.fire = true;
          order.aimAt = [x, y];
        } else if (gun.mode === "direct") {
          order.aimAt = [x, y];
          if (CFG.halt && u.kind === "mbt" && u.reload <= 12 && off < 400 && u.ammo !== 0) {
            order.throttle = 0; order.steer = 0;
            if (u.reload === 0 && off <= gun.aimTolerance && Math.abs(u.speed) < 600) order.fire = true;
          } else if (u.reload === 0 && off <= gun.aimTolerance && u.ammo !== 0) order.fire = true;
        } else if (spec.secondary && u.reload2 === 0) order.fire = true;
        if (CFG.face && !moving && order.steer === undefined) {
          order.steer = clamp(delta(angle(x - u.x, y - u.y), u.heading) * FP / spec.turnRate);
        }
      }
      if (goal >= 0) assigned[goal] += u.kind === "apc" ? 2 : 1;
      orders.push(order);
    }
    return { units: orders };
  },
};
