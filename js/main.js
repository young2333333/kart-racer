import { createAudio } from "./audio.js";
import { createInput } from "./input.js";
import { createView } from "./render.js";
import { loadSave, writeSave } from "./save.js";
import {
  LAPS,
  createRace,
  formatTime,
  playerRank,
  standings,
  stepRace,
} from "./sim.js";
import { AI_RACERS, COLORS, buildAllTracks, mod } from "./tracks.js";

const $ = (id) => document.getElementById(id);
const canvas = $("view");
const view = createView(canvas);
const audio = createAudio();
const input = createInput(document.body);
const tracks = buildAllTracks();
const save = loadSave();

const ui = {
  title: $("title"),
  hud: $("hud"),
  pause: $("pause"),
  finish: $("finish"),
  tracks: $("track-list"),
  colors: $("colors"),
  start: $("start"),
  mute: $("mute"),
  tilt: $("tilt"),
  rank: $("rank"),
  lap: $("lap"),
  time: $("time"),
  best: $("best"),
  speed: $("speed"),
  nitro: $("nitro"),
  countdown: $("countdown"),
  callout: $("callout"),
  hint: $("hint"),
  map: $("map"),
  finishPlace: $("finish-place"),
  finishTime: $("finish-time"),
  finishLap: $("finish-lap"),
  finishList: $("finish-list"),
  pauseBtn: $("pause-btn"),
  muteBtn: $("mute-btn"),
};

let trackId = "night";
let mode = "title";
let race = null;
let countT = 0;
let finishWait = 0;
let lapRec = [];
let recAcc = 0;
let callTimer = 0;
let hintLeft = 0;
let last = performance.now();
let attractT = 0;
let worldT = 0;
let paused = false;

const EMPTY = { steer: 0, drift: false, brake: false, nitroEdge: false };
const LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";

function track() {
  return tracks.find((t) => t.id === trackId) || tracks[0];
}

function persist() {
  writeSave(save);
}

function cssColor(rgb) {
  return `rgb(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0})`;
}

function renderMenu() {
  ui.tracks.replaceChildren();
  for (const t of tracks) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "track" + (t.id === trackId ? " on" : "");
    const rec = save.records[t.id];
    const name = document.createElement("strong");
    name.textContent = t.name;
    const blurb = document.createElement("span");
    blurb.textContent = t.blurb;
    const best = document.createElement("em");
    best.textContent = "最佳单圈 " + formatTime(rec?.lap);
    btn.append(name, blurb, best);
    btn.addEventListener("click", () => {
      trackId = t.id;
      audio.ui();
      renderMenu();
    });
    ui.tracks.append(btn);
  }
  ui.colors.replaceChildren();
  COLORS.forEach((c, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "swatch" + (i === save.color ? " on" : "");
    btn.style.background = cssColor(c.rgb);
    btn.setAttribute("aria-label", c.name);
    btn.addEventListener("click", () => {
      save.color = i;
      persist();
      audio.ui();
      renderMenu();
    });
    ui.colors.append(btn);
  });
  ui.mute.textContent = save.mute ? "声音关" : "声音开";
  ui.tilt.textContent = save.tilt ? "重力感应开" : "重力感应关";
  ui.tilt.classList.toggle("on", save.tilt);
  ui.mute.classList.toggle("on", !save.mute);
}

function parade(time) {
  const current = track();
  const colors = [COLORS[save.color].rgb, ...AI_RACERS.map((a) => a.rgb)];
  const racers = [];
  for (let i = 0; i < 4; i++) {
    racers.push({
      s: mod(time * 24 + i * 16, current.length),
      lat: (i - 1.5) * 1.35,
      visualDrift: Math.sin(time * 0.9 + i) * 0.18,
      latVel: 0,
      speed: 30,
      boostKind: i === 0 && Math.sin(time * 0.8) > 0.55 ? 2 : 0,
      wallFlash: 0,
      color: colors[i % colors.length],
      isPlayer: i === 0,
      wheel: time * 18 + i,
      finished: false,
    });
  }
  return racers;
}

function ghostNow() {
  if (!race) return null;
  const samples = save.records[race.track.id]?.ghost;
  if (!samples || samples.length < 2) return null;
  const player = race.player;
  if (player.crossings < 1 || player.lastLineTime == null || player.finished) return null;
  const t = race.time - player.lastLineTime;
  const last = samples[samples.length - 1];
  if (t < 0 || t > last.t) return null;
  let i = 1;
  while (i < samples.length - 1 && samples[i].t < t) i++;
  const a = samples[i - 1];
  const b = samples[i];
  const u = (t - a.t) / (b.t - a.t || 1);
  let bs = b.s;
  if (bs < a.s - race.track.length * 0.5) bs += race.track.length;
  return {
    s: mod(a.s + (bs - a.s) * u, race.track.length),
    lat: a.lat + (b.lat - a.lat) * u,
    visualDrift: a.d + (b.d - a.d) * u,
    latVel: 0,
    speed: 0,
    boostKind: 0,
    wallFlash: 0,
    color: [214, 232, 255],
    isGhost: true,
    isPlayer: false,
    wheel: t * 16,
    finished: false,
  };
}

function scene() {
  const current = race ? race.track : track();
  if (mode === "title") {
    const racers = parade(attractT);
    return {
      track: current,
      racers,
      follow: racers[0],
      particles: [],
      ghost: null,
      time: worldT,
    };
  }
  return {
    track: current,
    racers: race.racers,
    follow: race.player,
    particles: race.particles,
    ghost: ghostNow(),
    time: worldT,
  };
}

function draw() {
  view.draw(scene());
  if (!ui.hud.classList.contains("hidden") && race) {
    const ctx = ui.map.getContext("2d");
    view.drawMap(ctx, ui.map.width, scene());
  }
}

function show(modeName) {
  mode = modeName;
  const racing = modeName === "countdown" || modeName === "race" || modeName === "finishwait";
  ui.title.classList.toggle("hidden", modeName !== "title");
  ui.hud.classList.toggle("hidden", !racing);
  ui.pause.classList.toggle("hidden", modeName !== "pause");
  ui.finish.classList.toggle("hidden", modeName !== "finish");
  document.body.classList.toggle("racing", racing || modeName === "pause" || modeName === "finish");
}

function beginRace() {
  const current = track();
  race = createRace(current, COLORS[save.color].rgb, (Date.now() & 0xffff) || 1);
  lapRec = [];
  recAcc = 0;
  countT = 0;
  finishWait = 0;
  paused = false;
  callTimer = 0;
  ui.callout.classList.remove("show");
  show("countdown");
  ui.countdown.textContent = "3";
  ui.countdown.classList.add("show");
  if (!save.seenHint) {
    ui.hint.textContent = "按住漂移过弯，松手小喷。氮气键在直道上用。";
    ui.hint.classList.remove("hidden");
    hintLeft = 6.5;
  } else {
    ui.hint.classList.add("hidden");
    hintLeft = 0;
  }
  syncHud();
}

function tickCountdown(dt, sound) {
  const prev = labelForCount(countT);
  countT += dt;
  const next = labelForCount(countT);
  if (sound && next !== prev && next) {
    if (next === "出发") audio.go();
    else audio.beep();
  }
  ui.countdown.textContent = next;
  ui.countdown.classList.toggle("show", !!next);
  if (countT >= 0.85 * 3 + 0.55) {
    race.time = 0;
    show("race");
    ui.countdown.classList.remove("show");
  }
}

function labelForCount(t) {
  if (t < 0.85) return "3";
  if (t < 1.7) return "2";
  if (t < 2.55) return "1";
  if (t < 3.1) return "出发";
  return "";
}

function tickRace(dt, control, sound, aiPlayer = false) {
  const events = stepRace(race, control, dt, { aiPlayer });
  const ev = events[0] || EMPTY;
  if (race.player.justLapped) commitLap(sound);
  recordGhost(dt);
  if (ev.mini && sound) {
    callout("小喷");
    audio.mini();
  }
  if (ev.nitro && sound) {
    callout("氮气");
    audio.nitro();
  }
  if (ev.lap && !ev.finish && sound) {
    callout("第 " + Math.min(LAPS, race.player.lapsCompleted + 1) + " 圈");
    audio.lap();
  }
  if (ev.wall && sound) audio.wall();
  if (ev.finish) {
    commitRace();
    finishWait = 0.7;
    show("finishwait");
    if (sound) audio.finish();
    callout("冲线");
  }
}

function settleRivals() {
  for (let i = 0; i < 12 * 60; i++) {
    if (race.racers.every((r) => r.finished)) break;
    stepRace(race, EMPTY, 1 / 60);
  }
}

function recordGhost(dt) {
  const player = race.player;
  if (player.crossings < 1 || player.finished || player.lastLineTime == null) return;
  recAcc += dt;
  if (recAcc < 0.1) return;
  recAcc = 0;
  lapRec.push({
    t: Math.max(0, race.time - player.lastLineTime),
    s: player.s,
    lat: player.lat,
    d: player.visualDrift,
  });
  if (lapRec.length > 500) lapRec.shift();
}

function commitLap(sound) {
  const player = race.player;
  const lap = player.lastLapTime;
  if (lap == null || lap < 8) {
    lapRec = [];
    recAcc = 0;
    return;
  }
  const rec = save.records[race.track.id];
  const previous = rec.lap;
  if (previous == null || lap < previous - 0.0001) {
    rec.lap = lap;
    rec.ghost = lapRec.slice();
    persist();
    if (previous != null && sound) callout("最佳单圈");
  }
  lapRec = [];
  recAcc = 0;
}

function commitRace() {
  const player = race.player;
  const rec = save.records[race.track.id];
  if (player.finishTime != null && (rec.race == null || player.finishTime < rec.race)) {
    rec.race = player.finishTime;
    persist();
  }
}

function showFinish() {
  settleRivals();
  const rows = standings(race.racers);
  const place = rows.findIndex((r) => r.isPlayer) + 1;
  ui.finishPlace.textContent = "第 " + place + " 名";
  ui.finishTime.textContent = "总时间 " + formatTime(race.player.finishTime);
  const bestLap = save.records[race.track.id].lap;
  ui.finishLap.textContent = "最佳单圈 " + formatTime(bestLap);
  ui.finishList.replaceChildren();
  rows.forEach((r, i) => {
    const li = document.createElement("li");
    if (r.isPlayer) li.className = "me";
    const mark = document.createElement("i");
    mark.style.background = cssColor(r.color);
    const name = document.createElement("span");
    name.textContent = (i + 1) + "  " + r.name;
    const time = document.createElement("b");
    time.textContent = r.finished ? formatTime(r.finishTime) : "未完赛";
    li.append(mark, name, time);
    ui.finishList.append(li);
  });
  show("finish");
  renderMenu();
}

function callout(text) {
  ui.callout.textContent = text;
  ui.callout.classList.add("show");
  callTimer = 0.9;
}

function syncHud() {
  if (!race) return;
  const player = race.player;
  const rank = playerRank(race.racers);
  ui.rank.textContent = "第 " + rank + " 名";
  const showLap = Math.min(LAPS, player.lapsCompleted + (player.finished ? 0 : 1));
  ui.lap.textContent = "圈 " + showLap + " / " + LAPS;
  ui.time.textContent = formatTime(race.time);
  const stored = save.records[race.track.id].lap;
  const session = Number.isFinite(player.bestLap) ? player.bestLap : null;
  const best = stored == null ? session : session == null ? stored : Math.min(stored, session);
  ui.best.textContent = "最佳 " + formatTime(best);
  ui.speed.textContent = String(Math.round(player.speed * 3.6));
  const bars = ui.nitro.querySelectorAll("b");
  bars.forEach((bar, i) => {
    const fill = Math.max(0, Math.min(1, player.nitro - i));
    bar.style.width = (fill * 100).toFixed(0) + "%";
  });
  ui.nitro.classList.toggle("ready", player.nitro >= 1);
  ui.nitro.classList.toggle("charging", player.drifting);
  const nitroBtn = document.querySelector('[data-btn="nitro"]');
  if (nitroBtn) nitroBtn.classList.toggle("ready", player.nitro >= 1);
}

function toggleMute() {
  save.mute = !save.mute;
  audio.setMuted(save.mute);
  persist();
  renderMenu();
  ui.muteBtn.textContent = save.mute ? "声关" : "声开";
}

function togglePause() {
  if (mode === "countdown" || mode === "race") {
    paused = true;
    show("pause");
    return;
  }
  if (mode === "pause") {
    paused = false;
    show(race && countT >= 3.1 ? "race" : "countdown");
    last = performance.now();
  }
}

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  worldT += dt;
  if (mode === "title") attractT += dt;
  if (!paused && mode !== "title" && mode !== "pause" && mode !== "finish") {
    if (mode === "countdown") input.read();
    const control = mode === "race" ? input.read() : EMPTY;
    if (mode === "countdown") tickCountdown(dt, true);
    else if (mode === "race" || mode === "finishwait") tickRace(dt, mode === "race" ? control : EMPTY, true);
    if (mode === "finishwait") {
      finishWait -= dt;
      if (finishWait <= 0) showFinish();
    }
    if (hintLeft > 0) {
      hintLeft -= dt;
      if (hintLeft <= 0) {
        ui.hint.classList.add("hidden");
        save.seenHint = true;
        persist();
      }
    }
    if (callTimer > 0) {
      callTimer -= dt;
      if (callTimer <= 0) ui.callout.classList.remove("show");
    }
  }
  const follow = mode === "title" ? parade(attractT)[0] : race?.player;
  audio.update(
    follow ? follow.speed : 0,
    !!(follow && follow.drifting),
    !!(follow && follow.boostKind === 2),
    !!(follow && follow.boostKind === 1)
  );
  draw();
  if (race && (mode === "race" || mode === "countdown" || mode === "finishwait")) syncHud();
  requestAnimationFrame(frame);
}

function fitMap() {
  const css = window.innerHeight < 430 ? 84 : 112;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  ui.map.width = Math.round(css * dpr);
  ui.map.height = Math.round(css * dpr);
  ui.map.style.width = css + "px";
  ui.map.style.height = css + "px";
}

ui.start.addEventListener("click", async () => {
  audio.resume();
  audio.setMuted(save.mute);
  if (save.tilt) {
    const ok = await input.enableTilt(true);
    save.tilt = ok;
    persist();
    renderMenu();
  }
  audio.ui();
  beginRace();
});

ui.mute.addEventListener("click", () => {
  audio.resume();
  toggleMute();
});
ui.muteBtn.addEventListener("click", () => {
  audio.resume();
  toggleMute();
});
ui.tilt.addEventListener("click", async () => {
  audio.resume();
  const next = !save.tilt;
  if (next) {
    const ok = await input.enableTilt(true);
    save.tilt = ok;
  } else {
    await input.enableTilt(false);
    save.tilt = false;
  }
  persist();
  audio.ui();
  renderMenu();
});
ui.pauseBtn.addEventListener("click", () => togglePause());
$("resume").addEventListener("click", () => togglePause());
$("restart").addEventListener("click", () => beginRace());
$("pause-menu").addEventListener("click", () => {
  paused = false;
  race = null;
  show("title");
  renderMenu();
});
$("again").addEventListener("click", () => {
  audio.resume();
  beginRace();
});
$("back").addEventListener("click", () => {
  race = null;
  show("title");
  renderMenu();
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") togglePause();
  if (e.key === "m" || e.key === "M") {
    audio.resume();
    toggleMute();
  }
});

window.addEventListener("resize", () => {
  view.resize();
  fitMap();
});
document.addEventListener("touchmove", (e) => {
  if (e.target.closest(".panel")) return;
  e.preventDefault();
}, { passive: false });
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("dblclick", (e) => e.preventDefault());

document.body.addEventListener("pointerdown", () => audio.resume(), { once: false });

audio.setMuted(save.mute);
ui.muteBtn.textContent = save.mute ? "声关" : "声开";
renderMenu();
fitMap();
view.resize();
show("title");

if (LOCAL) {
  window.__errors = [];
  window.addEventListener("error", (e) => window.__errors.push(String(e.message)));
  window.addEventListener("unhandledrejection", (e) => window.__errors.push(String(e.reason)));
  window.__CHILUN = {
    start(id) {
      if (id) trackId = id;
      beginRace();
    },
    simulate(seconds, control) {
      let left = seconds;
      let nitroArmed = !!control?.nitroEdge;
      let guard = 0;
      while (left > 0 && mode !== "finish" && guard < 240 * 60) {
        const dt = 1 / 60;
        left -= dt;
        guard++;
        if (mode === "countdown") tickCountdown(dt, false);
        else if (mode === "race" || mode === "finishwait") {
          tickRace(dt, {
            steer: control?.steer || 0,
            drift: !!control?.drift,
            brake: !!control?.brake,
            nitroEdge: nitroArmed,
          }, false, !!control?.ai);
          nitroArmed = false;
        } else break;
        if (mode === "finishwait") {
          finishWait -= dt;
          if (finishWait <= 0) showFinish();
        }
      }
      worldT += seconds;
      draw();
      if (race) syncHud();
    },
    state() {
      return {
        mode,
        track: trackId,
        time: race?.time ?? 0,
        nitro: race?.player.nitro ?? 0,
        speed: race?.player.speed ?? 0,
        lat: race?.player.lat ?? 0,
        lap: race?.player.lapsCompleted ?? 0,
        finished: !!race?.player.finished,
        rank: race ? playerRank(race.racers) : 0,
        finishOpen: !ui.finish.classList.contains("hidden"),
        countdown: ui.countdown.textContent,
        aiFinished: race ? race.racers.filter((r) => !r.isPlayer && r.finished).length : 0,
        boostKind: race?.player.boostKind ?? 0,
        best: save.records[trackId]?.lap ?? null,
        placeText: ui.finishPlace.textContent,
      };
    },
  };
}

requestAnimationFrame(frame);
