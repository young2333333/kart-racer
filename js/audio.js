// Small synthesized engine, drift, and UI tones. Nothing is loaded from the network.

export function createAudio() {
  let ctx = null;
  let master = null;
  let engine = null;
  let drift = null;
  let muted = false;
  let alive = false;

  function ensure() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(ctx.destination);

    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = "sawtooth";
    o2.type = "triangle";
    o1.frequency.value = 70;
    o2.frequency.value = 105;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 420;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    o1.connect(filter);
    o2.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    o1.start();
    o2.start();
    engine = { o1, o2, filter, gain };

    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1400;
    bp.Q.value = 0.7;
    const dg = ctx.createGain();
    dg.gain.value = 0;
    src.connect(bp);
    bp.connect(dg);
    dg.connect(master);
    src.start();
    drift = { gain: dg, filter: bp };
    return true;
  }

  function resume() {
    if (!ensure()) return;
    if (ctx.state === "suspended") ctx.resume();
    alive = true;
  }

  function setMuted(next) {
    muted = next;
    if (master && ctx) master.gain.setTargetAtTime(next ? 0 : 0.8, ctx.currentTime, 0.03);
  }

  function update(speed, drifting, nitro, mini) {
    if (!ctx || !alive) return;
    const now = ctx.currentTime;
    const rate = 0.65 + Math.max(0, speed) / 55;
    engine.o1.frequency.setTargetAtTime(52 * rate, now, 0.08);
    engine.o2.frequency.setTargetAtTime(78 * rate * 1.01, now, 0.08);
    const open = 320 + speed * 16 + (nitro ? 520 : 0) + (mini ? 180 : 0);
    engine.filter.frequency.setTargetAtTime(Math.min(2400, open), now, 0.06);
    const vol = muted ? 0 : Math.min(0.05, 0.012 + speed * 0.0007 + (nitro ? 0.012 : 0));
    engine.gain.gain.setTargetAtTime(vol, now, 0.05);
    const dg = muted ? 0 : drifting ? 0.045 : 0;
    drift.gain.gain.setTargetAtTime(dg, now, 0.04);
    drift.filter.frequency.setTargetAtTime(drifting ? 900 + speed * 12 : 400, now, 0.05);
  }

  function tone(freq, dur, type, gain) {
    if (!ctx || !alive || muted) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || "sine";
    o.frequency.value = freq;
    const t = ctx.currentTime;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  return {
    resume,
    setMuted,
    update,
    beep() { tone(680, 0.11, "square", 0.05); },
    go() { tone(880, 0.16, "square", 0.06); },
    mini() { tone(520, 0.09, "triangle", 0.05); },
    nitro() {
      tone(180, 0.22, "sawtooth", 0.04);
      tone(90, 0.3, "sine", 0.05);
    },
    lap() {
      tone(740, 0.08, "sine", 0.05);
      setTimeout(() => tone(980, 0.12, "sine", 0.05), 90);
    },
    finish() {
      tone(523, 0.12, "triangle", 0.06);
      setTimeout(() => tone(659, 0.12, "triangle", 0.06), 120);
      setTimeout(() => tone(784, 0.22, "triangle", 0.06), 240);
    },
    wall() { tone(90, 0.08, "square", 0.04); },
    ui() { tone(440, 0.05, "sine", 0.03); },
  };
}
