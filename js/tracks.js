// Closed-circuit tracks for 炽轮. Rounded polygons, resampled to a uniform ribbon.

export const COLORS = [
  { name: "赤焰", rgb: [255, 90, 48] },
  { name: "青电", rgb: [32, 206, 255] },
  { name: "琥珀", rgb: [255, 196, 48] },
  { name: "莓粉", rgb: [255, 78, 146] },
  { name: "薄荷", rgb: [48, 224, 156] },
  { name: "雪青", rgb: [188, 156, 255] },
];

export const AI_RACERS = [
  { name: "青岚", rgb: [86, 168, 255] },
  { name: "漫舟", rgb: [255, 148, 64] },
  { name: "砂砾", rgb: [168, 164, 150] },
  { name: "夜萤", rgb: [176, 230, 84] },
  { name: "北岛", rgb: [236, 228, 255] },
];

const TRACK_DEFS = [
  {
    id: "night",
    name: "灯河夜港",
    blurb: "窄路急弯，霓虹很近。入弯先漂移。",
    theme: "night",
    roadWidth: 12,
    shoulder: 2.15,
    radius: 20,
    maxSpeed: 42,
    vertices: [
      [0, 0],
      [168, -8],
      [228, 48],
      [214, 118],
      [150, 156],
      [78, 112],
      [36, 156],
      [-18, 108],
      [-28, 42],
    ],
  },
  {
    id: "bay",
    name: "暖湾长风",
    blurb: "海岸大弯，直道很长。氮气留到出弯。",
    theme: "bay",
    roadWidth: 15.5,
    shoulder: 2.4,
    radius: 42,
    maxSpeed: 48,
    vertices: [
      [0, 0],
      [260, 16],
      [392, 96],
      [378, 214],
      [250, 292],
      [86, 268],
      [-36, 176],
      [-24, 62],
    ],
  },
];

export function buildAllTracks() {
  return TRACK_DEFS.map((def) => buildTrack(def));
}

export function buildTrack(def) {
  const dense = roundedLoop(def.vertices, def.radius, 0.45);
  const desired = 4;
  const samples = resampleLoop(dense, desired);
  frameSamples(samples);
  smoothCurvature(samples);
  if (shoelace(samples) < 0) {
    samples.reverse();
    frameSamples(samples);
    smoothCurvature(samples);
  }
  rotateToStraight(samples);
  const step = samples[0].step;
  const length = step * samples.length;
  for (let i = 0; i < samples.length; i++) samples[i].s = i * step;

  const track = {
    id: def.id,
    name: def.name,
    blurb: def.blurb,
    theme: def.theme,
    roadWidth: def.roadWidth,
    shoulder: def.shoulder,
    radius: def.radius,
    maxSpeed: def.maxSpeed,
    length,
    step,
    samples,
    props: [],
    buckets: [],
  };
  track.props = makeProps(track);
  track.buckets = bucketProps(track);
  track.bounds = boundsOf(samples);
  return track;
}

function roundedLoop(vertices, radius, spacing) {
  const n = vertices.length;
  const p = vertices.map((v) => ({ x: v[0], z: v[1] }));
  const dirs = [];
  for (let i = 0; i < n; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    dirs.push({ len, ux: dx / len, uz: dz / len });
  }

  const corners = [];
  for (let i = 0; i < n; i++) {
    const prev = dirs[(i - 1 + n) % n];
    const next = dirs[i];
    const cross = prev.ux * next.uz - prev.uz * next.ux;
    const dot = clamp(prev.ux * next.ux + prev.uz * next.uz, -1, 1);
    const turn = Math.atan2(cross, dot);
    const absTurn = Math.abs(turn);
    let setback = 0;
    let rUse = 0;
    if (absTurn > 0.04 && absTurn < Math.PI - 0.04) {
      const maxSet = Math.min(prev.len, next.len) * 0.46;
      setback = Math.min(radius * Math.tan(absTurn / 2), maxSet);
      rUse = setback / Math.tan(absTurn / 2);
    }
    corners.push({ turn, setback, rUse });
  }

  const dense = [];
  const push = (x, z) => {
    const last = dense[dense.length - 1];
    if (last && (last.x - x) ** 2 + (last.z - z) ** 2 < 1e-4) return;
    dense.push({ x, z });
  };

  for (let i = 0; i < n; i++) {
    const c = corners[i];
    const v = p[i];
    const prev = dirs[(i - 1 + n) % n];
    const next = dirs[i];
    const inX = v.x - prev.ux * c.setback;
    const inZ = v.z - prev.uz * c.setback;
    const outX = v.x + next.ux * c.setback;
    const outZ = v.z + next.uz * c.setback;

    if (c.rUse < 0.4) {
      push(v.x, v.z);
    } else {
      const left = c.turn < 0;
      const nx = left ? prev.uz : -prev.uz;
      const nz = left ? -prev.ux : prev.ux;
      const cx = inX + nx * c.rUse;
      const cz = inZ + nz * c.rUse;
      const a0 = Math.atan2(inZ - cz, inX - cx);
      const a1 = Math.atan2(outZ - cz, outX - cx);
      let sweep = a1 - a0;
      if (sweep > Math.PI) sweep -= Math.PI * 2;
      if (sweep < -Math.PI) sweep += Math.PI * 2;
      if (Math.sign(sweep) !== Math.sign(c.turn)) {
        sweep += sweep > 0 ? -Math.PI * 2 : Math.PI * 2;
      }
      const arcLen = Math.abs(sweep) * c.rUse;
      const steps = Math.max(2, Math.ceil(arcLen / spacing));
      for (let k = 0; k <= steps; k++) {
        const a = a0 + sweep * (k / steps);
        push(cx + Math.cos(a) * c.rUse, cz + Math.sin(a) * c.rUse);
      }
    }

    const nextCorner = corners[(i + 1) % n];
    const v2 = p[(i + 1) % n];
    const x0 = c.rUse < 0.4 ? v.x : outX;
    const z0 = c.rUse < 0.4 ? v.z : outZ;
    const x1 = v2.x - next.ux * nextCorner.setback;
    const z1 = v2.z - next.uz * nextCorner.setback;
    const sd = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(sd / spacing));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      push(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
    }
  }
  return dense;
}

function resampleLoop(dense, desiredStep) {
  const cum = [0];
  for (let i = 0; i < dense.length - 1; i++) {
    cum.push(cum[i] + Math.hypot(dense[i + 1].x - dense[i].x, dense[i + 1].z - dense[i].z));
  }
  const gap = Math.hypot(dense[0].x - dense[dense.length - 1].x, dense[0].z - dense[dense.length - 1].z);
  const total = cum[cum.length - 1] + (gap > 0.05 ? gap : 0);
  const n = Math.max(24, Math.round(total / desiredStep));
  const step = total / n;
  const samples = [];
  for (let i = 0; i < n; i++) {
    const d = i * step;
    const p = pointAlong(dense, cum, d, total, gap);
    samples.push({ x: p.x, z: p.z, step });
  }
  return samples;
}

function pointAlong(dense, cum, d, total, gap) {
  const last = cum[cum.length - 1];
  if (d >= last && gap > 0.05) {
    const t = (d - last) / gap;
    const a = dense[dense.length - 1];
    const b = dense[0];
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
  }
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const span = cum[lo + 1] - cum[lo] || 1;
  const t = (d - cum[lo]) / span;
  const a = dense[lo];
  const b = dense[Math.min(dense.length - 1, lo + 1)];
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}

function frameSamples(samples) {
  const n = samples.length;
  for (let i = 0; i < n; i++) {
    const a = samples[(i - 1 + n) % n];
    const b = samples[(i + 1) % n];
    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    const s = samples[i];
    s.tx = tx;
    s.tz = tz;
    s.heading = Math.atan2(tz, tx);
    // Driver's right when facing the tangent (Y-up, right-handed).
    s.nx = -tz;
    s.nz = tx;
  }
  const step = samples[0].step;
  for (let i = 0; i < n; i++) {
    const h0 = samples[i].heading;
    const h1 = samples[(i + 1) % n].heading;
    samples[i].curv = wrapPi(h1 - h0) / step;
  }
}

function smoothCurvature(samples) {
  const n = samples.length;
  const raw = samples.map((s) => s.curv);
  for (let i = 0; i < n; i++) {
    const a = raw[(i - 1 + n) % n];
    const b = raw[i];
    const c = raw[(i + 1) % n];
    samples[i].curv = (a + b + c) / 3;
  }
}

function rotateToStraight(samples) {
  const n = samples.length;
  const step = samples[0].step;
  const win = Math.max(4, Math.round(36 / step));
  let best = 0;
  let bestScore = Infinity;
  for (let i = 0; i < n; i++) {
    let score = 0;
    for (let k = 0; k < win; k++) score += Math.abs(samples[(i + k) % n].curv);
    if (score < bestScore) {
      bestScore = score;
      best = i + Math.floor(win / 2);
    }
  }
  if (best % n !== 0) {
    const spun = samples.slice(best % n).concat(samples.slice(0, best % n));
    samples.length = 0;
    for (const s of spun) samples.push(s);
  }
}

function makeProps(track) {
  const props = [];
  const L = track.length;
  const night = track.theme === "night";
  props.push({ s: 0, side: 0, kind: "arch", seed: 1 });
  for (let s = 18; s < L - 18; s += night ? 9 : 12) {
    const h = hash(s * 12.1 + (night ? 3 : 9));
    const h2 = hash(s * 4.7 + 19);
    if (night) {
      if (h > 0.18) {
        props.push({
          s,
          side: h2 > 0.5 ? 1 : -1,
          kind: "building",
          seed: h,
          seed2: h2,
        });
      } else {
        props.push({ s, side: 1, kind: "lamp", seed: h });
      }
      if (h2 > 0.82) props.push({ s: s + 4, side: -1, kind: "lamp", seed: h2 });
    } else {
      props.push({ s, side: -1, kind: h > 0.55 ? "palm" : "umbrella", seed: h });
      if (h2 > 0.6) props.push({ s: s + 3, side: 1, kind: "rock", seed: h2 });
      if (Math.floor(s / 12) % 5 === 0) props.push({ s, side: -1, kind: "lamp", seed: h });
    }
  }
  if (!night) props.push({ s: L * 0.45, side: 1, kind: "lighthouse", seed: 0.2 });
  return props;
}

function bucketProps(track) {
  const buckets = Array.from({ length: track.samples.length }, () => []);
  for (const prop of track.props) {
    const idx = Math.floor(prop.s / track.step) % track.samples.length;
    buckets[idx].push(prop);
  }
  return buckets;
}

function boundsOf(samples) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of samples) {
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.z < minZ) minZ = s.z;
    if (s.z > maxZ) maxZ = s.z;
  }
  return { minX, maxX, minZ, maxZ };
}

export function sampleAt(track, s) {
  const L = track.length;
  s = mod(s, L);
  const n = track.samples.length;
  const f = s / track.step;
  let i = Math.floor(f) % n;
  let t = f - Math.floor(f);
  if (i < 0) i += n;
  const j = (i + 1) % n;
  const a = track.samples[i];
  const b = track.samples[j];
  let tx = a.tx + (b.tx - a.tx) * t;
  let tz = a.tz + (b.tz - a.tz) * t;
  let nx = a.nx + (b.nx - a.nx) * t;
  let nz = a.nz + (b.nz - a.nz) * t;
  const tl = Math.hypot(tx, tz) || 1;
  const nl = Math.hypot(nx, nz) || 1;
  tx /= tl;
  tz /= tl;
  nx /= nl;
  nz /= nl;
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    tx, tz, nx, nz,
    heading: lerpAngle(a.heading, b.heading, t),
    curv: a.curv + (b.curv - a.curv) * t,
    s,
    index: i,
  };
}

export function analyzeTrack(track) {
  const n = track.samples.length;
  let minGap = Infinity;
  let minR = Infinity;
  let maxCurv = 0;
  for (let i = 0; i < n; i++) {
    const c = Math.abs(track.samples[i].curv);
    if (c > 1e-4) minR = Math.min(minR, 1 / c);
    maxCurv = Math.max(maxCurv, c);
    for (let j = i + 8; j < n - 8; j++) {
      if (Math.min(j - i, n - (j - i)) < 8) continue;
      const a = track.samples[i];
      const b = track.samples[j];
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d < minGap) minGap = d;
    }
  }
  const closed = Math.hypot(
    track.samples[0].x - track.samples[n - 1].x,
    track.samples[0].z - track.samples[n - 1].z
  );
  return {
    length: track.length,
    samples: n,
    minGap,
    minRadius: minR,
    maxCurv,
    closedGap: closed,
    winding: shoelace(track.samples),
  };
}

function shoelace(samples) {
  let a = 0;
  const n = samples.length;
  for (let i = 0; i < n; i++) {
    const p = samples[i];
    const q = samples[(i + 1) % n];
    a += p.x * q.z - q.x * p.z;
  }
  return a / 2;
}

export function hash(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export function mod(a, n) {
  return ((a % n) + n) % n;
}

export function wrapPi(a) {
  return mod(a + Math.PI, Math.PI * 2) - Math.PI;
}

export function lerpAngle(a, b, t) {
  return a + wrapPi(b - a) * t;
}

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export function wrapDelta(d, L) {
  d = mod(d, L);
  if (d > L * 0.5) d -= L;
  return d;
}
