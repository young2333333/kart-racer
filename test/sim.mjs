import { analyzeTrack, buildAllTracks } from "../js/tracks.js";
import { LAPS, createRace, stepRace, stepRacer } from "../js/sim.js";

const tracks = buildAllTracks();
let failed = 0;

function check(name, cond, extra = "") {
  if (!cond) {
    failed++;
    console.error("FAIL", name, extra);
  } else {
    console.log("ok  ", name, extra);
  }
}

for (const track of tracks) {
  const info = analyzeTrack(track);
  console.log("\n==", track.name, info);
  check(track.id + " length", info.length > 400 && info.length < 2200, info.length.toFixed(1));
  check(track.id + " closed", info.closedGap < track.step * 1.35, info.closedGap.toFixed(2));
  check(track.id + " winding", info.winding > 0);
  check(track.id + " gap", info.minGap > track.roadWidth + 6, info.minGap.toFixed(1));
  check(track.id + " radius", info.minRadius > 12, info.minRadius.toFixed(1));

  const race = createRace(track, [255, 90, 48], 7);
  let guard = 0;
  while (race.time < 220 && guard < 220 * 60) {
    const pending = race.racers.some((r) => !r.finished);
    if (!pending) break;
    stepRace(race, null, 1 / 60, { aiPlayer: true });
    guard++;
  }
  const laps = race.racers.map((r) => `${r.name}:${r.lapsCompleted}${r.finished ? "@" + (r.finishTime?.toFixed(1) ?? "") : ""}`).join(" ");
  console.log("   race", race.time.toFixed(1) + "s", laps, "walls", race.wallHits);
  check(track.id + " player finish", race.player.finished && race.player.lapsCompleted >= LAPS);
  const aiDone = race.racers.filter((r) => !r.isPlayer && r.finished).length;
  check(track.id + " ai laps", aiDone >= 4, "done " + aiDone);
  check(track.id + " no nan", race.racers.every((r) => Number.isFinite(r.s) && Number.isFinite(r.lat) && Number.isFinite(r.speed)));

  const probe = createRace(track, [0, 200, 255], 1).player;
  probe.speed = 32;
  probe.nitro = 0;
  probe.s = 8;
  probe.s0 = 8;
  probe.totalDist = 0;
  probe.lat = 0;
  let mini = false;
  for (let i = 0; i < 90; i++) {
    const ev = stepRacer(
      probe,
      { steer: -0.85, drift: true, brake: false, nitroEdge: false },
      track,
      1 / 60,
      i / 60
    );
    if (ev.mini) mini = true;
  }
  check(
    track.id + " nitro charge",
    probe.nitro > 0.45 && Math.abs(probe.lat) < track.roadWidth * 0.5 + track.shoulder,
    `nitro ${probe.nitro.toFixed(2)} lat ${probe.lat.toFixed(2)} spd ${probe.speed.toFixed(1)} mini ${mini}`
  );

  const boost = createRace(track, [0, 200, 255], 4).player;
  boost.speed = track.maxSpeed;
  boost.s = 6;
  boost.s0 = 6;
  boost.totalDist = 0;
  boost.lat = 0;
  boost.nitro = 1;
  stepRacer(boost, { steer: 0, drift: false, brake: false, nitroEdge: true }, track, 1 / 60, 0);
  for (let i = 0; i < 50; i++) {
    stepRacer(boost, { steer: 0, drift: false, brake: false, nitroEdge: false }, track, 1 / 60, i / 60);
  }
  check(
    track.id + " nitro boost",
    boost.speed > track.maxSpeed + 4,
    `spd ${boost.speed.toFixed(1)} cap ${track.maxSpeed}`
  );

  const wall = createRace(track, [0, 0, 0], 2).player;
  wall.speed = 36;
  wall.s = 4;
  wall.s0 = 4;
  wall.totalDist = 0;
  wall.lat = 0;
  let maxAbs = 0;
  let hit = false;
  for (let i = 0; i < 50 * 60 && wall.totalDist < track.length; i++) {
    const ev = stepRacer(wall, { steer: 0, drift: false, brake: false, nitroEdge: false }, track, 1 / 60, i / 60);
    maxAbs = Math.max(maxAbs, Math.abs(wall.lat));
    if (ev.wall) hit = true;
  }
  check(
    track.id + " no-steer punished",
    hit || maxAbs > track.roadWidth * 0.48,
    `maxLat ${maxAbs.toFixed(2)} hit ${hit}`
  );

  const off = createRace(track, [0, 0, 0], 3).player;
  off.speed = 40;
  off.lat = track.roadWidth * 0.5 + 1.4;
  off.s = 30;
  off.s0 = 30;
  off.totalDist = 0;
  for (let i = 0; i < 50; i++) stepRacer(off, { steer: 0, drift: false, brake: false, nitroEdge: false }, track, 1 / 60, i / 60);
  check(track.id + " offtrack slow", off.speed < 28, off.speed.toFixed(1));
}

if (failed) {
  console.error("\n" + failed + " failed");
  process.exit(1);
}
console.log("\nall checks passed");
