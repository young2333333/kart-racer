// Best laps, race times, ghost samples, and options. All local to this browser.

const KEY = "chilun-v1";

export function defaultSave() {
  return {
    color: 0,
    mute: false,
    tilt: false,
    seenHint: false,
    records: {
      night: { lap: null, race: null, ghost: null },
      bay: { lap: null, race: null, ghost: null },
    },
  };
}

export function loadSave() {
  const base = defaultSave();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const data = JSON.parse(raw);
    return {
      color: clampIndex(data.color),
      mute: !!data.mute,
      tilt: !!data.tilt,
      seenHint: !!data.seenHint,
      records: {
        night: cleanRecord(data.records?.night),
        bay: cleanRecord(data.records?.bay),
      },
    };
  } catch {
    return base;
  }
}

export function writeSave(save) {
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    /* private mode or quota: keep playing */
  }
}

function cleanRecord(rec) {
  const lap = numberOrNull(rec?.lap);
  const race = numberOrNull(rec?.race);
  let ghost = null;
  if (Array.isArray(rec?.ghost) && rec.ghost.length > 4 && rec.ghost.length < 800) {
    ghost = [];
    for (const s of rec.ghost) {
      if (!s || !Number.isFinite(s.t) || !Number.isFinite(s.s)) continue;
      ghost.push({
        t: s.t,
        s: s.s,
        lat: Number.isFinite(s.lat) ? s.lat : 0,
        d: Number.isFinite(s.d) ? s.d : 0,
      });
    }
    if (ghost.length < 4) ghost = null;
  }
  return { lap, race, ghost };
}

function numberOrNull(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0 && v < 600 ? v : null;
}

function clampIndex(n) {
  const i = n | 0;
  return i >= 0 && i < 6 ? i : 0;
}
