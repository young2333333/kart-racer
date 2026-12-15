// Chase-camera renderer. The world is a flat ribbon; the canvas does the perspective.

import { kartPose } from "./sim.js";
import { hash, mod, sampleAt } from "./tracks.js";

const NEAR = 0.32;
const DRAW = 165;

const THEMES = {
  night: {
    skyTop: [6, 8, 22],
    skyMid: [22, 18, 58],
    skyHorizon: [78, 36, 92],
    fog: [28, 16, 48],
    road: [24, 26, 42],
    roadAlt: [28, 30, 48],
    edgeL: [36, 240, 226],
    edgeR: [255, 64, 196],
    center: [236, 240, 255],
    shoulder: [16, 18, 30],
    wall: [22, 26, 48],
    wallTop: [64, 255, 236],
    outerL: [8, 10, 18],
    outerR: [8, 10, 18],
    sand: null,
    water: null,
  },
  bay: {
    skyTop: [78, 148, 210],
    skyMid: [246, 156, 96],
    skyHorizon: [255, 206, 156],
    fog: [255, 186, 150],
    road: [54, 56, 64],
    roadAlt: [62, 64, 72],
    edgeL: [248, 248, 248],
    edgeR: [255, 196, 64],
    center: [255, 255, 255],
    shoulder: [206, 176, 122],
    wall: [120, 96, 72],
    wallTop: [255, 176, 96],
    outerL: [214, 186, 132],
    outerR: [20, 110, 168],
    sand: [214, 186, 132],
    water: [16, 120, 176],
  },
};

export function createView(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  let w = 1;
  let h = 1;
  let dpr = 1;
  const sprites = makeSprites();
  const kartBucket = new Map();
  const stars = Array.from({ length: 48 }, (_, i) => ({
    x: hash(i * 3.1) ,
    y: hash(i * 8.7) * 0.42,
    s: 1 + hash(i * 2.2) * 1.6,
    a: 0.3 + hash(i * 5.5) * 0.7,
  }));
  let nitroGrad = null;

  function resize() {
    const cssW = Math.max(1, window.innerWidth);
    const cssH = Math.max(1, window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    if (cssW * dpr > 1400) dpr = 1400 / cssW;
    if (cssH * dpr > 900) dpr = Math.min(dpr, 900 / cssH);
    dpr = Math.max(1, dpr);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + "px";
    canvas.style.height = cssH + "px";
    w = cssW;
    h = cssH;
    nitroGrad = ctx.createRadialGradient(cssW * 0.5, cssH * 0.6, cssH * 0.2, cssW * 0.5, cssH * 0.55, cssH * 0.85);
    nitroGrad.addColorStop(0, "rgba(80, 240, 255, 0)");
    nitroGrad.addColorStop(1, "rgba(40, 210, 255, 0.38)");
    return { w, h, dpr };
  }

  function draw(scene) {
    resetPool();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    const theme = THEMES[scene.track.theme] || THEMES.night;
    const follow = scene.follow;
    const cam = makeCamera(follow, scene.track, scene.time || 0, w, h);
    drawSky(theme, cam, scene.time || 0, scene.track.theme);
    drawCircuit(cam, scene, theme);
    const speedRatio = follow ? follow.speed / (scene.track.maxSpeed || 40) : 0;
    const nitro = follow && follow.boostKind === 2;
    if (nitro && nitroGrad) {
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = nitroGrad;
      ctx.fillRect(0, 0, w, h);
    }
    drawSpeedLines(nitro ? 1 : Math.max(0, speedRatio - 0.72) * 2.2, scene.time || 0);
    ctx.globalAlpha = 1;
  }

  function drawMap(mapCtx, size, scene) {
    const track = scene.track;
    const b = track.bounds;
    mapCtx.clearRect(0, 0, size, size);
    mapCtx.fillStyle = "rgba(6, 8, 16, 0.45)";
    mapCtx.fillRect(0, 0, size, size);
    const spanX = b.maxX - b.minX || 1;
    const spanZ = b.maxZ - b.minZ || 1;
    const sc = Math.min((size - 16) / spanX, (size - 16) / spanZ);
    const ox = (size - spanX * sc) / 2;
    const oy = (size - spanZ * sc) / 2;
    const X = (x) => ox + (x - b.minX) * sc;
    const Y = (z) => oy + (z - b.minZ) * sc;
    mapCtx.beginPath();
    track.samples.forEach((s, i) => {
      if (i === 0) mapCtx.moveTo(X(s.x), Y(s.z));
      else mapCtx.lineTo(X(s.x), Y(s.z));
    });
    mapCtx.closePath();
    mapCtx.strokeStyle = "rgba(255,255,255,0.88)";
    mapCtx.lineWidth = Math.max(2, size * 0.02);
    mapCtx.stroke();
    const s0 = track.samples[0];
    mapCtx.fillStyle = "#ffe14a";
    mapCtx.fillRect(X(s0.x) - 2, Y(s0.z) - 2, 4, 4);
    if (scene.ghost) {
      const g = sampleAt(track, scene.ghost.s);
      mapCtx.fillStyle = "rgba(220,240,255,0.9)";
      mapCtx.fillRect(X(g.x) - 1.5, Y(g.z) - 1.5, 3, 3);
    }
    for (const r of scene.racers) {
      const sm = sampleAt(track, r.s);
      mapCtx.beginPath();
      mapCtx.fillStyle = css(r.color);
      mapCtx.arc(X(sm.x), Y(sm.z), r.isPlayer ? size * 0.035 : size * 0.022, 0, Math.PI * 2);
      mapCtx.fill();
      if (r.isPlayer) {
        mapCtx.strokeStyle = "#fff";
        mapCtx.lineWidth = 1.5;
        mapCtx.stroke();
      }
    }
  }

  function drawSky(theme, cam, time, id) {
    const g = ctx.createLinearGradient(0, 0, 0, h * 0.72);
    g.addColorStop(0, css(theme.skyTop));
    g.addColorStop(0.55, css(theme.skyMid));
    g.addColorStop(1, css(theme.skyHorizon));
    ctx.globalAlpha = 1;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const yaw = Math.atan2(cam.fz, cam.fx);
    if (id === "night") {
      for (const star of stars) {
        const x = mod(star.x * w + yaw * w * 0.45, w);
        ctx.globalAlpha = star.a;
        ctx.fillStyle = "#fff";
        ctx.fillRect(x, star.y * h, star.s, star.s);
      }
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = "#f4f1e4";
      ctx.beginPath();
      ctx.arc(mod(w * 0.78 - yaw * 40, w), h * 0.12, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    } else {
      const sunX = mod(w * 0.62 - yaw * w * 0.25, w);
      const sunY = h * 0.2;
      const sun = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 70);
      sun.addColorStop(0, "rgba(255,244,210,0.95)");
      sun.addColorStop(1, "rgba(255,180,90,0)");
      ctx.fillStyle = sun;
      ctx.fillRect(sunX - 80, sunY - 80, 160, 160);
      ctx.fillStyle = "rgba(255,255,255,0.28)";
      for (let i = 0; i < 5; i++) {
        const cx = mod(hash(i + 2) * w * 2 - yaw * w * 0.15 + time * 4, w + 80) - 40;
        const cy = h * (0.08 + hash(i + 9) * 0.18);
        ctx.beginPath();
        ctx.ellipse(cx, cy, 36 + hash(i) * 30, 10, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawCircuit(cam, scene, theme) {
    const track = scene.track;
    const samples = track.samples;
    const n = samples.length;
    const order = track._order || (track._order = []);
    const slots = track._slots || (track._slots = samples.map((_, i) => ({ i, cz: 0 })));
    let count = 0;
    for (let i = 0; i < n; i++) {
      const a = samples[i];
      const b = samples[(i + 1) % n];
      const mx = (a.x + b.x) * 0.5 - cam.pos.x;
      const my = -cam.pos.y;
      const mz = (a.z + b.z) * 0.5 - cam.pos.z;
      const cz = mx * cam.fx + my * cam.fy + mz * cam.fz;
      if (cz < 0.6 || cz > DRAW) continue;
      const cx = mx * cam.rx + my * cam.ry + mz * cam.rz;
      if (Math.abs(cx) > cz * 2.2 + 30) continue;
      slots[count].i = i;
      slots[count].cz = cz;
      count++;
    }
    order.length = count;
    for (let i = 0; i < count; i++) order[i] = slots[i];
    order.sort((a, b) => b.cz - a.cz);

    kartBucket.clear();
    const everyone = [];
    if (scene.ghost) everyone.push(scene.ghost);
    for (const racer of scene.racers) everyone.push(racer);
    for (const racer of everyone) {
      const idx = Math.floor(mod(racer.s, track.length) / track.step) % n;
      const list = kartBucket.get(idx);
      if (list) list.push(racer);
      else kartBucket.set(idx, [racer]);
    }

    for (const seg of order) {
      drawSegment(cam, track, seg.i, theme, scene.time || 0, seg.cz);
      const props = track.buckets[seg.i];
      if (props) {
        for (const prop of props) drawProp(cam, track, prop, theme, seg.cz);
      }
      const karts = kartBucket.get(seg.i);
      if (karts) {
        for (const racer of karts) drawKart(cam, racer, track, scene.time || 0);
      }
    }
    drawParticles(cam, scene.particles || [], theme);
  }

  function drawSegment(cam, track, i, theme, time, cz) {
    const a = track.samples[i];
    const b = track.samples[(i + 1) % track.samples.length];
    const half = track.roadWidth * 0.5;
    const sh = half + track.shoulder;
    const far = sh + (theme.water ? 90 : 70);
    const fade = cz > 70 ? Math.max(0.25, 1 - (cz - 70) / 140) : 1;
    const roadCol = i % 2 === 0 ? theme.road : theme.roadAlt;

    draw4(cam, at(a, -far, 0), at(a, -sh, 0), at(b, -sh, 0), at(b, -far, 0), css(theme.outerL), fade);
    let rightCol = theme.outerR;
    if (theme.water) {
      const wave = 0.5 + 0.5 * Math.sin(a.s * 0.12 + time * 1.4);
      rightCol = mix(theme.water, [40, 170, 210], wave * 0.35);
    }
    draw4(cam, at(a, sh, 0), at(a, far, 0), at(b, far, 0), at(b, sh, 0), css(rightCol), fade);
    draw4(cam, at(a, -sh, 0), at(a, -half, 0), at(b, -half, 0), at(b, -sh, 0), css(theme.shoulder), fade);
    draw4(cam, at(a, half, 0), at(a, sh, 0), at(b, sh, 0), at(b, half, 0), css(theme.shoulder), fade);
    draw4(cam, at(a, -half, 0), at(a, half, 0), at(b, half, 0), at(b, -half, 0), css(roadCol), fade);

    const edge = 0.28;
    draw4(cam, at(a, -half, 0.02), at(a, -half + edge, 0.02), at(b, -half + edge, 0.02), at(b, -half, 0.02), css(theme.edgeL), fade);
    draw4(cam, at(a, half - edge, 0.02), at(a, half, 0.02), at(b, half, 0.02), at(b, half - edge, 0.02), css(theme.edgeR), fade);

    if (Math.floor(a.s / 7) % 2 === 0) {
      draw4(cam, at(a, -0.12, 0.03), at(a, 0.12, 0.03), at(b, 0.12, 0.03), at(b, -0.12, 0.03), css(theme.center), fade * 0.9);
    }

    if (Math.abs(a.curv) > 0.016) {
      const side = Math.sign(a.curv);
      const kerb = i % 2 === 0 ? [210, 48, 42] : [236, 236, 236];
      const inner = side * half;
      const outer = side * (half + 0.62);
      const y = 0.03;
      draw4(cam, at(a, inner, y), at(a, outer, y), at(b, outer, y), at(b, inner, y), css(kerb), fade);
    }

    if (i === 0 || a.s < track.step) drawChecker(cam, a, b, half);

    const wallH = 1.05;
    draw4(cam, at(a, -sh, 0), at(a, -sh, wallH), at(b, -sh, wallH), at(b, -sh, 0), css(theme.wall), fade);
    draw4(cam, at(a, sh, 0), at(a, sh, wallH), at(b, sh, wallH), at(b, sh, 0), css(theme.wall), fade);
    draw4(cam, at(a, -sh - 0.08, wallH), at(a, -sh + 0.08, wallH), at(b, -sh + 0.08, wallH), at(b, -sh - 0.08, wallH), css(theme.wallTop), fade);
    draw4(cam, at(a, sh - 0.08, wallH), at(a, sh + 0.08, wallH), at(b, sh + 0.08, wallH), at(b, sh - 0.08, wallH), css(theme.wallTop), Math.min(1, fade + 0.1));
  }

  function drawChecker(cam, a, b, half) {
    const cols = 8;
    for (let c = 0; c < cols; c++) {
      const u0 = -half + (c / cols) * half * 2;
      const u1 = -half + ((c + 1) / cols) * half * 2;
      const dark = c % 2 === 0;
      draw4(
        cam,
        at(a, u0, 0.04),
        at(a, u1, 0.04),
        at(b, u1, 0.04),
        at(b, u0, 0.04),
        dark ? "rgb(20,20,24)" : "rgb(245,245,245)",
        1
      );
    }
  }

  function drawProp(cam, track, prop, theme, cz) {
    if (cz > 150) return;
    const sm = sampleAt(track, prop.s);
    if (prop.kind === "arch") {
      drawArch(cam, track, sm, theme);
      return;
    }
    const side = prop.side || 1;
    const along = sm;
    if (prop.kind === "building") {
      const bw = 5 + prop.seed2 * 6;
      const bd = 5 + prop.seed * 4;
      const bh = 7 + prop.seed * 16;
      const dist = track.roadWidth * 0.5 + track.shoulder + 2.2 + bw * 0.45;
      const x = along.x + along.nx * side * dist;
      const z = along.z + along.nz * side * dist;
      const body = mix([18, 20, 36], [48, 32, 72], prop.seed);
      const accent = prop.seed > 0.5 ? [255, 64, 180] : [40, 240, 220];
      drawBox(cam, x, z, along.tx, along.tz, bw, bd, bh, body, accent);
      return;
    }
    if (prop.kind === "lamp") {
      const dist = track.roadWidth * 0.5 + track.shoulder + 0.4;
      const x = along.x + along.nx * side * dist;
      const z = along.z + along.nz * side * dist;
      drawLamp(cam, x, z, theme);
      return;
    }
    if (prop.kind === "palm" || prop.kind === "umbrella") {
      const dist = track.roadWidth * 0.5 + track.shoulder + 1.6;
      const x = along.x + along.nx * side * dist;
      const z = along.z + along.nz * side * dist;
      const img = prop.kind === "palm" ? sprites.palm : sprites.umbrella;
      billboard(cam, x, 0, z, img, prop.kind === "palm" ? 6.2 : 3.2);
      return;
    }
    if (prop.kind === "rock") {
      const dist = track.roadWidth * 0.5 + track.shoulder + 3 + prop.seed * 6;
      const x = along.x + along.nx * side * dist;
      const z = along.z + along.nz * side * dist;
      drawBox(cam, x, z, along.tx, along.tz, 1.6 + prop.seed * 2, 1.4, 0.8 + prop.seed, [120, 110, 100], null);
      return;
    }
    if (prop.kind === "lighthouse") {
      const dist = track.roadWidth * 0.5 + 14;
      const x = along.x + along.nx * side * dist;
      const z = along.z + along.nz * side * dist;
      drawBox(cam, x, z, along.tx, along.tz, 2.4, 2.4, 13, [230, 230, 226], [220, 48, 48]);
      billboard(cam, x, 12.2, z, sprites.glow, 2.4);
    }
  }

  function drawArch(cam, track, sm, theme) {
    const half = track.roadWidth * 0.5 + 0.3;
    const hgt = 4.4;
    const thick = 0.45;
    for (const side of [-1, 1]) {
      const x = sm.x + sm.nx * side * half;
      const z = sm.z + sm.nz * side * half;
      drawBox(cam, x, z, sm.tx, sm.tz, thick, thick, hgt, theme.wall, theme.wallTop);
    }
    const y0 = hgt - 0.55;
    draw4(
      cam,
      wp(sm.x + sm.nx * -half, y0, sm.z + sm.nz * -half),
      wp(sm.x + sm.nx * half, y0, sm.z + sm.nz * half),
      wp(sm.x + sm.nx * half + sm.tx * thick, y0, sm.z + sm.nz * half + sm.tz * thick),
      wp(sm.x + sm.nx * -half + sm.tx * thick, y0, sm.z + sm.nz * -half + sm.tz * thick),
      css(theme.wall),
      1
    );
    draw4(
      cam,
      wp(sm.x + sm.nx * -half, hgt, sm.z + sm.nz * -half),
      wp(sm.x + sm.nx * half, hgt, sm.z + sm.nz * half),
      wp(sm.x + sm.nx * half + sm.tx * thick, hgt, sm.z + sm.nz * half + sm.tz * thick),
      wp(sm.x + sm.nx * -half + sm.tx * thick, hgt, sm.z + sm.nz * -half + sm.tz * thick),
      css(theme.wallTop),
      1
    );
  }

  function drawLamp(cam, x, z, theme) {
    draw4(cam, wp(x - 0.06, 0, z), wp(x + 0.06, 0, z), wp(x + 0.06, 3.1, z), wp(x - 0.06, 3.1, z), css(theme.wall), 1);
    const p = project(cam, wp(x, 3.25, z));
    if (!p || p.cz < NEAR) return;
    const s = toScreen(cam, p);
    const rad = (cam.focal * 0.28) / p.cz;
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = css(theme.wallTop);
    ctx.beginPath();
    ctx.arc(s.x, s.y, Math.max(1.5, rad), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawBox(cam, x, z, tx, tz, bw, bd, bh, color, accent) {
    const rx = -tz;
    const rz = tx;
    const hw = bw * 0.5;
    const hd = bd * 0.5;
    const corner = (lx, y, lz) => wp(x + rx * lx + tx * lz, y, z + rz * lx + tz * lz);
    const v = [
      corner(-hw, 0, -hd), corner(hw, 0, -hd), corner(hw, 0, hd), corner(-hw, 0, hd),
      corner(-hw, bh, -hd), corner(hw, bh, -hd), corner(hw, bh, hd), corner(-hw, bh, hd),
    ];
    draw4(cam, v[0], v[1], v[5], v[4], css(mix(color, [0, 0, 0], 0.35)), 1);
    draw4(cam, v[1], v[2], v[6], v[5], css(mix(color, [255, 255, 255], 0.08)), 1);
    draw4(cam, v[2], v[3], v[7], v[6], css(color), 1);
    draw4(cam, v[3], v[0], v[4], v[7], css(mix(color, [0, 0, 0], 0.2)), 1);
    draw4(cam, v[4], v[5], v[6], v[7], css(mix(color, [255, 255, 255], 0.18)), 1);
    if (accent && bh > 3) {
      const y = bh * 0.72;
      draw4(
        cam,
        corner(-hw * 0.92, y, hd + 0.02),
        corner(hw * 0.92, y, hd + 0.02),
        corner(hw * 0.92, y + Math.min(0.8, bh * 0.08), hd + 0.02),
        corner(-hw * 0.92, y + Math.min(0.8, bh * 0.08), hd + 0.02),
        css(accent),
        0.95
      );
    }
  }

  function drawKart(cam, racer, track, time) {
    const pose = kartPose(racer, track);
    const roll = clampRoll(-racer.visualDrift * 0.22 - (racer.latVel || 0) * 0.015);
    const ghost = !!racer.isGhost;
    const alpha = ghost ? 0.4 : 1;
    const body = racer.color || [255, 90, 48];

    const shadow = [
      local(pose, -0.55, 0.02, -0.8, 0),
      local(pose, 0.55, 0.02, -0.8, 0),
      local(pose, 0.5, 0.02, 1.0, 0),
      local(pose, -0.5, 0.02, 1.0, 0),
    ];
    draw4(cam, shadow[0], shadow[1], shadow[2], shadow[3], "rgba(0,0,0,0.35)", ghost ? 0.15 : 0.4);

    if (racer.boostKind) {
      const len = racer.boostKind === 2 ? 1.7 + Math.sin(time * 42) * 0.25 : 0.7;
      const flame = racer.boostKind === 2 ? [80, 220, 255] : [255, 170, 60];
      const a = local(pose, -0.18, 0.32, -0.9, roll);
      const b = local(pose, 0.18, 0.32, -0.9, roll);
      const c = local(pose, 0, 0.34, -0.9 - len, roll);
      draw3(cam, a, b, c, css(flame), alpha * 0.9);
    }

    const wheels = [
      [-0.58, 0.62],
      [0.58, 0.62],
      [-0.58, -0.62],
      [0.58, -0.62],
    ];
    for (const [lx, lz] of wheels) {
      const box = wheelBox(pose, lx, lz, roll);
      draw4(cam, box[0], box[1], box[2], box[3], "#1a1c22", alpha);
      draw4(cam, box[4], box[5], box[6], box[7], "#2a2e38", alpha);
    }

    const faces = kartFaces(pose, roll);
    const shades = [0.42, 0.95, 0.72, 0.84, 0.58, 1.05];
    for (let f = 0; f < faces.length; f++) {
      const face = faces[f];
      draw4(cam, face[0], face[1], face[2], face[3], css(scaleCol(body, shades[f])), alpha);
    }
    const stripe = [
      local(pose, -0.1, 0.75, -0.72, roll),
      local(pose, 0.1, 0.75, -0.72, roll),
      local(pose, 0.07, 0.53, 0.48, roll),
      local(pose, -0.07, 0.53, 0.48, roll),
    ];
    draw4(cam, stripe[0], stripe[1], stripe[2], stripe[3], "rgba(255,255,255,0.92)", alpha);
    const glass = [
      local(pose, -0.26, 0.86, -0.02, roll),
      local(pose, 0.26, 0.86, -0.02, roll),
      local(pose, 0.2, 0.62, 0.46, roll),
      local(pose, -0.2, 0.62, 0.46, roll),
    ];
    draw4(cam, glass[0], glass[1], glass[2], glass[3], "rgba(150, 230, 255, 0.9)", alpha * 0.85);
    const wingL = local(pose, -0.72, 0.78, -0.78, roll);
    const wingR = local(pose, 0.72, 0.78, -0.78, roll);
    const wingR2 = local(pose, 0.72, 0.92, -0.58, roll);
    const wingL2 = local(pose, -0.72, 0.92, -0.58, roll);
    draw4(cam, wingL, wingR, wingR2, wingL2, css(scaleCol(body, 0.75)), alpha);

    const head = project(cam, local(pose, 0, 0.98, 0.08, roll));
    if (head && head.cz > NEAR) {
      const s = toScreen(cam, head);
      const rad = (cam.focal * 0.16) / head.cz;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "#f2f4f8";
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(1.2, rad), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function drawParticles(cam, particles, theme) {
    for (const p of particles) {
      const c = project(cam, wp(p.x, p.y, p.z));
      if (!c || c.cz < NEAR || c.cz > DRAW) continue;
      const s = toScreen(cam, c);
      const rad = Math.max(1, (p.size * cam.focal) / c.cz);
      const life = Math.max(0, p.life / p.max);
      ctx.globalAlpha = life * (p.kind === "spark" ? 0.8 : 0.45);
      ctx.fillStyle = p.kind === "spark"
        ? (p.heat === 2 ? "rgb(120,230,255)" : "rgb(255,190,80)")
        : (theme.water ? "rgb(236,236,236)" : "rgb(210,220,230)");
      ctx.beginPath();
      ctx.arc(s.x, s.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawSpeedLines(intensity, time) {
    if (intensity < 0.08) return;
    ctx.save();
    ctx.globalAlpha = Math.min(0.35, 0.12 * intensity);
    ctx.strokeStyle = "#f4fbff";
    ctx.lineWidth = 2;
    const cx = w * 0.5;
    const cy = h * 0.62;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + time * 0.4;
      const r0 = h * (0.42 + (i % 4) * 0.03);
      const r1 = r0 + 18 + intensity * 36;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * 0.55);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1 * 0.55);
      ctx.stroke();
    }
    ctx.restore();
  }

  function billboard(cam, x, y, z, img, worldH) {
    const base = project(cam, wp(x, y, z));
    const top = project(cam, wp(x, y + worldH, z));
    if (!base || !top || base.cz < NEAR) return;
    const bs = toScreen(cam, base);
    const ts = toScreen(cam, top);
    const ph = bs.y - ts.y;
    if (ph < 2 || ph > h * 1.4) return;
    const pw = ph * (img.width / img.height);
    ctx.globalAlpha = base.cz > 120 ? 0.5 : 1;
    ctx.drawImage(img, bs.x - pw * 0.5, ts.y, pw, ph);
    ctx.globalAlpha = 1;
  }

  function project(cam, p) {
    const dx = p.x - cam.pos.x;
    const dy = p.y - cam.pos.y;
    const dz = p.z - cam.pos.z;
    p.cx = dx * cam.rx + dy * cam.ry + dz * cam.rz;
    p.cy = dx * cam.ux + dy * cam.uy + dz * cam.uz;
    p.cz = dx * cam.fx + dy * cam.fy + dz * cam.fz;
    return p;
  }

  function toScreen(cam, p) {
    const s = cam.focal / p.cz;
    return { x: w * 0.5 + p.cx * s, y: h * 0.5 - p.cy * s };
  }

  const tmp4 = new Array(4);
  const clipOut = [];

  function draw4(cam, a, b, c, d, color, alpha) {
    tmp4[0] = a;
    tmp4[1] = b;
    tmp4[2] = c;
    tmp4[3] = d;
    fillPoly(cam, tmp4, color, alpha);
  }

  function draw3(cam, a, b, c, color, alpha) {
    tmp4[0] = a;
    tmp4[1] = b;
    tmp4[2] = c;
    fillPoly(cam, tmp4, color, alpha, 3);
  }

  function fillPoly(cam, pts, color, alpha, count = 4) {
    for (let i = 0; i < count; i++) project(cam, pts[i]);
    clipOut.length = 0;
    for (let i = 0; i < count; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % count];
      const aIn = a.cz >= NEAR;
      const bIn = b.cz >= NEAR;
      if (aIn) clipOut.push(a);
      if (aIn !== bIn && b.cz !== a.cz) {
        const t = (NEAR - a.cz) / (b.cz - a.cz);
        const p = wp(
          a.x + (b.x - a.x) * t,
          a.y + (b.y - a.y) * t,
          a.z + (b.z - a.z) * t
        );
        p.cx = a.cx + (b.cx - a.cx) * t;
        p.cy = a.cy + (b.cy - a.cy) * t;
        p.cz = NEAR;
        clipOut.push(p);
      }
    }
    if (clipOut.length < 3) return;
    ctx.beginPath();
    for (let i = 0; i < clipOut.length; i++) {
      const s = toScreen(cam, clipOut[i]);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    }
    ctx.closePath();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.fillStyle = color;
    ctx.fill();
  }

  resize();
  return { resize, draw, drawMap, get size() { return { w, h, dpr }; } };
}

function makeCamera(follow, track, time, w, h) {
  const back = 4.15;
  const height = 2.15;
  const lat = follow ? clampLat(follow.lat * 0.35, track) : 0;
  const s = follow ? follow.s : 0;
  const behind = sampleAt(track, s - back);
  const shake = follow && follow.wallFlash > 0 ? Math.sin(time * 70) * 0.07 : 0;
  const pos = {
    x: behind.x + behind.nx * lat + shake,
    y: height + (follow && follow.boostKind === 2 ? 0.12 : 0),
    z: behind.z + behind.nz * lat,
  };
  const lookDist = 8 + (follow ? follow.speed * 0.06 : 4);
  const ahead = sampleAt(track, s + lookDist);
  const lookLat = follow ? follow.lat * 0.12 : 0;
  const look = {
    x: ahead.x + ahead.nx * lookLat,
    y: 0.55,
    z: ahead.z + ahead.nz * lookLat,
  };
  let fx = look.x - pos.x;
  let fy = look.y - pos.y;
  let fz = look.z - pos.z;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;
  let rx = -fz;
  let ry = 0;
  let rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl;
  rz /= rl;
  let ux = ry * fz - rz * fy;
  let uy = rz * fx - rx * fz;
  let uz = rx * fy - ry * fx;
  const roll = follow ? clampRoll(-follow.visualDrift * 0.16) : 0;
  if (roll) {
    const c = Math.cos(roll);
    const sn = Math.sin(roll);
    const nrx = rx * c + ux * sn;
    const nry = ry * c + uy * sn;
    const nrz = rz * c + uz * sn;
    const nux = -rx * sn + ux * c;
    const nuy = -ry * sn + uy * c;
    const nuz = -rz * sn + uz * c;
    rx = nrx; ry = nry; rz = nrz;
    ux = nux; uy = nuy; uz = nuz;
  }
  const widen = follow && follow.boostKind === 2 ? 0.8 : 0.92;
  const focal = Math.min(w, h) * widen;
  return { pos, fx, fy, fz, rx, ry, rz, ux, uy, uz, focal };
}

function clampLat(lat, track) {
  const limit = track.roadWidth * 0.5 - 0.8;
  return lat < -limit ? -limit : lat > limit ? limit : lat;
}

function clampRoll(v) {
  return v < -0.2 ? -0.2 : v > 0.2 ? 0.2 : v;
}

const pool = [];
let pi = 0;
function resetPool() { pi = 0; }
function wp(x, y, z) {
  let p = pool[pi++];
  if (!p) {
    p = { x: 0, y: 0, z: 0, cx: 0, cy: 0, cz: 0 };
    pool[pi - 1] = p;
  }
  p.x = x;
  p.y = y;
  p.z = z;
  return p;
}

function at(sample, lat, y) {
  return wp(sample.x + sample.nx * lat, y, sample.z + sample.nz * lat);
}

function local(pose, lx, ly, lz, roll) {
  const c = Math.cos(roll);
  const s = Math.sin(roll);
  const x1 = lx * c - ly * s;
  const y1 = lx * s + ly * c;
  return wp(pose.x + pose.rx * x1 + pose.fx * lz, y1, pose.z + pose.rz * x1 + pose.fz * lz);
}

function kartFaces(pose, roll) {
  const v = (lx, ly, lz) => local(pose, lx, ly, lz, roll);
  const p = [
    v(-0.52, 0.28, -1.05),
    v(0.52, 0.28, -1.05),
    v(0.4, 0.28, 1.15),
    v(-0.4, 0.28, 1.15),
    v(-0.5, 0.72, -0.88),
    v(0.5, 0.72, -0.88),
    v(0.28, 0.5, 0.55),
    v(-0.28, 0.5, 0.55),
  ];
  return [
    [p[0], p[1], p[2], p[3]],
    [p[3], p[2], p[6], p[7]],
    [p[0], p[3], p[7], p[4]],
    [p[1], p[5], p[6], p[2]],
    [p[0], p[4], p[5], p[1]],
    [p[4], p[7], p[6], p[5]],
  ];
}

function wheelBox(pose, lx, lz, roll) {
  const y = 0.2;
  const w = 0.16;
  const h = 0.18;
  const d = 0.22;
  return [
    local(pose, lx - w, y - h, lz - d, roll),
    local(pose, lx + w, y - h, lz - d, roll),
    local(pose, lx + w, y + h, lz - d, roll),
    local(pose, lx - w, y + h, lz - d, roll),
    local(pose, lx - w, y - h, lz + d, roll),
    local(pose, lx + w, y - h, lz + d, roll),
    local(pose, lx + w, y + h, lz + d, roll),
    local(pose, lx - w, y + h, lz + d, roll),
  ];
}

function makeSprites() {
  return { palm: paintPalm(), umbrella: paintUmbrella(), glow: paintGlow() };
}

function paintPalm() {
  const c = document.createElement("canvas");
  c.width = 80;
  c.height = 120;
  const g = c.getContext("2d");
  g.fillStyle = "#6d4a2c";
  g.fillRect(36, 48, 8, 70);
  g.strokeStyle = "#1f8a42";
  g.lineWidth = 4;
  g.lineCap = "round";
  for (let i = 0; i < 7; i++) {
    const a = -2.4 + i * 0.45;
    g.beginPath();
    g.moveTo(40, 50);
    g.quadraticCurveTo(40 + Math.cos(a) * 16, 36, 40 + Math.cos(a) * 34, 52 + Math.sin(a) * 18);
    g.stroke();
  }
  return c;
}

function paintUmbrella() {
  const c = document.createElement("canvas");
  c.width = 80;
  c.height = 80;
  const g = c.getContext("2d");
  g.fillStyle = "#e24b4b";
  g.beginPath();
  g.arc(40, 46, 28, Math.PI, 0);
  g.fill();
  g.fillStyle = "#f2d2a2";
  g.fillRect(38, 46, 4, 26);
  return c;
}

function paintGlow() {
  const c = document.createElement("canvas");
  c.width = 32;
  c.height = 32;
  const g = c.getContext("2d");
  const rad = g.createRadialGradient(16, 16, 2, 16, 16, 16);
  rad.addColorStop(0, "rgba(255,244,200,1)");
  rad.addColorStop(1, "rgba(255,220,120,0)");
  g.fillStyle = rad;
  g.fillRect(0, 0, 32, 32);
  return c;
}

function css(c) {
  if (typeof c === "string") return c;
  return `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
}

function scaleCol(c, k) {
  return [
    clamp255(c[0] * k),
    clamp255(c[1] * k),
    clamp255(c[2] * k),
  ];
}

function mix(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

