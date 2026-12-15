// Arcade kart physics on a track ribbon. Steering fights centrifugal force;
// a held drift raises lateral authority and fills the nitro meter.

import { AI_RACERS, clamp, mod, sampleAt, wrapDelta } from "./tracks.js";

export const LAPS = 3;
export const NITRO_MAX = 3;

export const PHYS = {
  centK: 0.36,
  gripPower: 17,
  gripHigh: 7.4,
  driftPower: 22,
  highAt: 0.68,
  dampGrip: 2.8,
  dampDrift: 2.7,
  accel: 18,
  brake: 38,
  nitroAdd: 16,
  miniAdd: 8,
  nitroTime: 1.12,
  miniTime: 0.4,
  offMaxFactor: 0.4,
};

export function createRace(track, color, seed = 1) {
  const racers = [];
  const slots = [
    { row: 0, col: -1, who: "ai", ai: 0 },
    { row: 0, col: 1, who: "ai", ai: 1 },
    { row: 1, col: -1, who: "player" },
    { row: 1, col: 1, who: "ai", ai: 2 },
    { row: 2, col: -1, who: "ai", ai: 3 },
    { row: 2, col: 1, who: "ai", ai: 4 },
  ];
  slots.forEach((slot, index) => {
    const back = 15 + slot.row * 6.6;
    const s0 = mod(track.length - back, track.length);
    const lat = slot.col * (track.roadWidth > 14 ? 2.35 : 2.05);
    if (slot.who === "player") {
      racers.push(makeRacer({
        id: "player",
        name: "你",
        color,
        isPlayer: true,
        skill: 1,
        s0,
        lat,
        index,
      }));
    } else {
      const ai = AI_RACERS[slot.ai];
      racers.push(makeRacer({
        id: "ai" + slot.ai,
        name: ai.name,
        color: ai.rgb,
        isPlayer: false,
        skill: 0.88 + slot.ai * 0.02,
        s0,
        lat,
        index,
      }));
    }
  });
  return {
    track,
    racers,
    player: racers.find((r) => r.isPlayer),
    time: 0,
    particles: [],
    rng: makeRng(seed),
    wallHits: 0,
  };
}

function makeRacer(o) {
  return {
    id: o.id,
    name: o.name,
    color: o.color,
    isPlayer: o.isPlayer,
    skill: o.skill,
    index: o.index,
    s0: o.s0,
    s: o.s0,
    lat: o.lat,
    latVel: 0,
    speed: 0,
    visualDrift: 0,
    nitro: 0,
    boost: 0,
    boostKind: 0,
    driftTime: 0,
    drifting: false,
    wasDrifting: false,
    totalDist: 0,
    crossings: 0,
    lapsCompleted: 0,
    lastLineTime: null,
    lastLapTime: null,
    bestLap: Infinity,
    finished: false,
    finishTime: null,
    nitroCd: 0.4 + o.index * 0.15,
    wheel: 0,
    draft: 0,
    justLapped: false,
    miniFlash: 0,
    nitroFlash: 0,
    wallFlash: 0,
  };
}

export function stepRace(race, playerInput, dt, opts = {}) {
  const slices = Math.min(5, Math.max(1, Math.ceil(dt / (1 / 60))));
  const h = dt / slices;
  for (const racer of race.racers) racer.justLapped = false;
  const merged = { wall: false, mini: false, nitro: false, lap: false, finish: false };
  for (let i = 0; i < slices; i++) {
    const input = playerInput
      ? { ...playerInput, nitroEdge: i === 0 ? !!playerInput.nitroEdge : false }
      : playerInput;
    const ev = stepRaceSlice(race, input, h, opts);
    if (!ev) continue;
    merged.wall = merged.wall || ev.wall;
    merged.mini = merged.mini || ev.mini;
    merged.nitro = merged.nitro || ev.nitro;
    merged.lap = merged.lap || ev.lap;
    merged.finish = merged.finish || ev.finish;
  }
  return [merged];
}

function stepRaceSlice(race, playerInput, dt, opts) {
  let playerEv = null;
  race.time += dt;
  for (const racer of race.racers) {
    racer.draft = Math.max(0, racer.draft - dt);
    let input;
    if (racer.finished) {
      input = { steer: 0, drift: false, brake: false, nitroEdge: false };
    } else if (racer.isPlayer && !opts.aiPlayer) {
      input = playerInput;
    } else {
      input = aiInput(racer, race, dt);
    }
    const ev = stepRacer(racer, input, race.track, dt, race.time);
    if (ev.wall) race.wallHits++;
    if (racer.isPlayer) playerEv = ev;
    spawnParticles(race, racer, dt);
  }
  resolveContacts(race, dt);
  stepParticles(race, dt);
  return playerEv;
}

export function stepRacer(racer, input, track, dt, raceTime) {
  const ev = { wall: false, mini: false, nitro: false, lap: false, finish: false };
  if (racer.finished) {
    racer.speed = 0;
    racer.latVel = 0;
    racer.drifting = false;
    return ev;
  }

  const sm = sampleAt(track, racer.s);
  const speed = racer.speed;
  const steer = clamp(input.steer || 0, -1, 1);
  const wantDrift = !!(input.drift && speed > 13 && Math.abs(steer) > 0.12);

  const high = speed > track.maxSpeed * PHYS.highAt;
  const steerPower = wantDrift ? PHYS.driftPower : high ? PHYS.gripHigh : PHYS.gripPower;
  const damp = wantDrift ? PHYS.dampDrift : PHYS.dampGrip;

  let latAccel = -speed * speed * sm.curv * PHYS.centK;
  latAccel += steer * steerPower;
  latAccel += -racer.latVel * damp;
  racer.latVel += latAccel * dt;
  racer.latVel = clamp(racer.latVel, -9.5, 9.5);
  racer.lat += racer.latVel * dt;

  const roadHalf = track.roadWidth * 0.5;
  const wall = roadHalf + track.shoulder - 0.15;
  if (Math.abs(racer.lat) > wall) {
    const impact = Math.abs(racer.latVel) + Math.max(0, Math.abs(racer.lat) - wall) * 8;
    const side = Math.sign(racer.lat) || 1;
    racer.lat = side * wall;
    racer.latVel = -side * Math.max(4, Math.abs(racer.latVel) * 0.25);
    racer.speed *= Math.max(0.84, 1 - Math.min(0.14, impact * 0.01));
    racer.visualDrift *= 0.55;
    racer.wallFlash = 0.15;
    if (impact > 3.5) ev.wall = true;
  }

  const off = Math.abs(racer.lat) - (roadHalf - 0.15);
  const offTrack = off > 0;

  const targetVis = wantDrift
    ? clamp(steer * 0.9 + racer.latVel * 0.035, -1.05, 1.05)
    : racer.latVel * 0.025;
  const visK = wantDrift ? 7 : 9;
  racer.visualDrift += (targetVis - racer.visualDrift) * Math.min(1, dt * visK);

  if (racer.wasDrifting && !wantDrift) {
    if (racer.driftTime > 0.3 && Math.abs(racer.visualDrift) > 0.4 && racer.speed > 16) {
      if (racer.boostKind !== 2) {
        racer.boostKind = 1;
        racer.boost = Math.max(racer.boost, PHYS.miniTime);
      }
      racer.miniFlash = 0.45;
      ev.mini = true;
    }
    racer.driftTime = 0;
  }
  racer.wasDrifting = wantDrift;
  racer.drifting = wantDrift;
  if (wantDrift) {
    racer.driftTime += dt;
    const quality = Math.min(1, Math.abs(racer.visualDrift) / 0.48);
    racer.nitro = Math.min(NITRO_MAX, racer.nitro + quality * 0.9 * dt);
    racer.speed = Math.max(0, racer.speed - quality * 3.4 * dt);
  }

  if (input.nitroEdge && racer.nitro >= 1) {
    racer.nitro -= 1;
    racer.boostKind = 2;
    racer.boost = PHYS.nitroTime;
    racer.nitroFlash = 0.45;
    ev.nitro = true;
  }

  if (racer.boost > 0) {
    racer.boost -= dt;
    if (racer.boost <= 0) {
      racer.boost = 0;
      racer.boostKind = 0;
    }
  }

  let cap = track.maxSpeed * (racer.isPlayer ? 1 : racer.skill);
  let accel = PHYS.accel;
  if (racer.boostKind === 2) {
    cap += PHYS.nitroAdd;
    accel = 36;
  } else if (racer.boostKind === 1) {
    cap += PHYS.miniAdd;
    accel = 30;
  }
  const shoulderCap = 17;
  if (offTrack) cap = Math.min(cap, shoulderCap);

  if (input.brake) {
    racer.speed = Math.max(0, racer.speed - PHYS.brake * dt);
  } else if (racer.speed < cap) {
    const t = 1 - racer.speed / (cap + 6);
    racer.speed += accel * Math.max(0.35, t) * dt;
  } else {
    racer.speed -= Math.min(18, (racer.speed - cap) * 4 + 6) * dt;
  }

  if (offTrack && racer.speed > shoulderCap) {
    racer.speed = Math.max(shoulderCap, racer.speed - off * 28 * dt);
  }
  const cornerDrag = Math.abs(sm.curv) * racer.speed * 0.55;
  racer.speed = Math.max(0, racer.speed - cornerDrag * dt);
  if (racer.draft > 0 && !input.brake) racer.speed += 5 * dt;

  racer.wheel += racer.speed * dt * 2.2;
  racer.miniFlash = Math.max(0, racer.miniFlash - dt);
  racer.nitroFlash = Math.max(0, racer.nitroFlash - dt);
  racer.wallFlash = Math.max(0, racer.wallFlash - dt);

  const ds = racer.speed * dt;
  racer.totalDist += ds;
  racer.s = mod(racer.s0 + racer.totalDist, track.length);

  const first = mod(track.length - racer.s0, track.length);
  let crossings = 0;
  if (racer.totalDist >= first - 1e-6) {
    crossings = 1 + Math.floor((racer.totalDist - first) / track.length + 1e-8);
  }
  if (crossings > racer.crossings) {
    for (let k = racer.crossings + 1; k <= crossings; k++) {
      if (k >= 2 && racer.lastLineTime != null) {
        const lapTime = raceTime - racer.lastLineTime;
        racer.lastLapTime = lapTime;
        if (lapTime < racer.bestLap) racer.bestLap = lapTime;
        racer.lapsCompleted = k - 1;
        racer.justLapped = true;
        ev.lap = true;
        if (racer.lapsCompleted >= LAPS && !racer.finished) {
          racer.finished = true;
          racer.finishTime = raceTime;
          racer.speed = 0;
          ev.finish = true;
        }
      }
      racer.lastLineTime = raceTime;
    }
    racer.crossings = crossings;
  }

  return ev;
}

export function aiInput(racer, race, dt) {
  const track = race.track;
  const lookDist = 8 + racer.speed * 0.28;
  const here = sampleAt(track, racer.s);
  const ahead = sampleAt(track, racer.s + lookDist);
  const mid = sampleAt(track, racer.s + lookDist * 0.45);
  const curv = ahead.curv * 0.65 + mid.curv * 0.25 + here.curv * 0.1;
  const half = track.roadWidth * 0.5;
  const targetLat = clamp(curv * 70, -half * 0.48, half * 0.48);
  const powerGuess = Math.abs(curv) > 0.018 && racer.speed > 22 ? PHYS.driftPower * 0.92 : PHYS.gripPower;
  const hold = (racer.speed * racer.speed * curv * PHYS.centK) / powerGuess;
  const line = (targetLat - racer.lat) * 0.55 - racer.latVel * 0.18;
  let steer = clamp(hold + line, -1, 1);

  const urgency = Math.abs((racer.speed * racer.speed * ahead.curv * PHYS.centK) / PHYS.gripHigh);
  const brake = urgency > 2.35 && racer.speed > track.maxSpeed * 0.78;
  const drift = urgency > 1.05 && racer.speed > 18 && Math.abs(steer) > 0.16;
  if (brake) steer = clamp(steer, -1, 1);

  racer.nitroCd -= dt;
  let nitroEdge = false;
  const straight = Math.abs(ahead.curv) < 0.01 && Math.abs(here.curv) < 0.012;
  if (straight && racer.nitro >= 1 && racer.boost <= 0 && racer.speed > track.maxSpeed * 0.72 && racer.nitroCd <= 0) {
    if (race.rng() < 0.55) nitroEdge = true;
    racer.nitroCd = 1.6 + race.rng() * 0.8;
  }

  return { steer, drift, brake, nitroEdge };
}

function resolveContacts(race, dt) {
  const list = race.racers;
  const L = race.track.length;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (a.finished && b.finished) continue;
      const along = wrapDelta(b.s - a.s, L);
      const side = b.lat - a.lat;
      if (Math.abs(along) < 2.35 && Math.abs(side) < 1.42) {
        const push = (1.42 - Math.abs(side)) * 0.55;
        const sign = side === 0 ? (i % 2 ? 1 : -1) : Math.sign(side);
        if (!b.finished) b.lat += sign * push;
        if (!a.finished) a.lat -= sign * push;
        a.latVel += -sign * 2;
        b.latVel += sign * 2;
        a.speed *= 0.992;
        b.speed *= 0.992;
      }
      if (Math.abs(along) > 1 && Math.abs(along) < 8.5 && Math.abs(side) < 1.2) {
        const behind = along > 0 ? a : b;
        if (!behind.finished) behind.draft = 0.2;
      }
    }
  }
  // dt kept for callers that want time-based pushes later
  void dt;
}

function spawnParticles(race, racer, dt) {
  if (racer.finished) return;
  const list = race.particles;
  if (list.length > 90) return;
  racer._pacc = (racer._pacc || 0) + dt;
  const drifting = racer.drifting && Math.abs(racer.visualDrift) > 0.25;
  const boosting = racer.boostKind === 2;
  const interval = drifting ? 0.035 : boosting ? 0.05 : 1;
  if (!drifting && !boosting) return;
  if (racer._pacc < interval) return;
  racer._pacc = 0;
  const pose = kartPose(racer, race.track);
  const n = drifting ? 2 : 1;
  for (let i = 0; i < n; i++) {
    const side = i === 0 ? -0.46 : 0.46;
    list.push({
      x: pose.x - pose.fx * 0.85 + pose.rx * side,
      y: 0.25,
      z: pose.z - pose.fz * 0.85 + pose.rz * side,
      vy: drifting ? 1.1 : 0.4,
      vx: -pose.fx * (boosting ? 6 : 0.2) + (race.rng() - 0.5) * 0.6,
      vz: -pose.fz * (boosting ? 6 : 0.2) + (race.rng() - 0.5) * 0.6,
      life: drifting ? 0.5 : 0.28,
      max: drifting ? 0.5 : 0.28,
      size: drifting ? 0.38 : 0.22,
      kind: boosting && !drifting ? "spark" : "smoke",
      heat: racer.boostKind,
    });
  }
}

function stepParticles(race, dt) {
  const list = race.particles;
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i];
    p.life -= dt;
    if (p.life <= 0) {
      list[i] = list[list.length - 1];
      list.pop();
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    p.size += dt * 0.7;
  }
}

export function kartPose(racer, track) {
  const sm = sampleAt(track, racer.s);
  const x = sm.x + sm.nx * racer.lat;
  const z = sm.z + sm.nz * racer.lat;
  const a = racer.visualDrift || 0;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  let fx = sm.tx * cos - sm.tz * sin;
  let fz = sm.tx * sin + sm.tz * cos;
  const fl = Math.hypot(fx, fz) || 1;
  fx /= fl;
  fz /= fl;
  return {
    x, z,
    fx, fz,
    rx: -fz,
    rz: fx,
    heading: sm.heading + a,
    sample: sm,
  };
}

export function standings(racers) {
  return racers.slice().sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.totalDist - a.totalDist;
  });
}

export function playerRank(racers) {
  const rows = standings(racers);
  return rows.findIndex((r) => r.isPlayer) + 1;
}

export function formatTime(t) {
  if (t == null || !Number.isFinite(t)) return "--:--.--";
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const whole = Math.floor(s);
  const cs = Math.floor((s - whole) * 100);
  return `${m}:${String(whole).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export function makeRng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
