// Touch buttons, keyboard, and optional tilt. Nitro is edge-triggered.

import { clamp } from "./tracks.js";

export function createInput(root) {
  const held = { left: false, right: false, drift: false, brake: false };
  const keys = new Set();
  let nitroEdge = false;
  let keyNitro = false;
  let tiltOn = false;
  let tiltBase = null;
  let tiltSteer = 0;

  function press(name, down) {
    if (name === "nitro") {
      if (down) nitroEdge = true;
      return;
    }
    if (name in held) held[name] = down;
  }

  root.querySelectorAll("[data-btn]").forEach((btn) => {
    const name = btn.dataset.btn;
    const setHeld = (down) => {
      btn.classList.toggle("held", down && name !== "nitro");
      if (name === "nitro") btn.classList.toggle("held", down);
    };
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      btn.setPointerCapture(e.pointerId);
      press(name, true);
      setHeld(true);
    });
    const release = (e) => {
      press(name, false);
      setHeld(false);
      if (e && e.pointerId != null && btn.hasPointerCapture?.(e.pointerId)) {
        try { btn.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      }
    };
    btn.addEventListener("pointerup", release);
    btn.addEventListener("pointercancel", release);
    btn.addEventListener("lostpointercapture", () => {
      press(name, false);
      setHeld(false);
    });
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
  });

  window.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    keys.add(e.key);
    if (isDriveKey(e.key)) e.preventDefault();
    if (e.key === "n" || e.key === "N" || e.key === "Control") keyNitro = true;
  });
  window.addEventListener("keyup", (e) => {
    keys.delete(e.key);
    if (isDriveKey(e.key)) e.preventDefault();
  });
  window.addEventListener("blur", () => {
    keys.clear();
    held.left = held.right = held.drift = held.brake = false;
    root.querySelectorAll("[data-btn]").forEach((b) => b.classList.remove("held"));
  });

  window.addEventListener("deviceorientation", (e) => {
    if (!tiltOn || e.beta == null) return;
    const angle = screen.orientation?.angle ?? Number(window.orientation || 0);
    let raw;
    if (angle === 90) raw = e.beta;
    else if (angle === 270 || angle === -90) raw = -(e.beta ?? 0);
    else raw = e.gamma;
    if (raw == null || Number.isNaN(raw)) return;
    if (tiltBase == null) tiltBase = raw;
    tiltSteer = clamp((raw - tiltBase) / 20, -1, 1);
  });

  function read() {
    let steer = 0;
    if (held.left || keys.has("ArrowLeft") || keys.has("a") || keys.has("A")) steer -= 1;
    if (held.right || keys.has("ArrowRight") || keys.has("d") || keys.has("D")) steer += 1;
    if (tiltOn) {
      steer = steer === 0 ? tiltSteer : clamp(steer + tiltSteer * 0.2, -1, 1);
    }
    const drift = held.drift || keys.has("Shift") || keys.has(" ");
    const brake = held.brake || keys.has("ArrowDown") || keys.has("s") || keys.has("S");
    const edge = nitroEdge || keyNitro;
    nitroEdge = false;
    keyNitro = false;
    return { steer: clamp(steer, -1, 1), drift, brake, nitroEdge: edge };
  }

  async function enableTilt(on) {
    if (!on) {
      tiltOn = false;
      tiltBase = null;
      tiltSteer = 0;
      return false;
    }
    try {
      const E = window.DeviceOrientationEvent;
      if (E && typeof E.requestPermission === "function") {
        const result = await E.requestPermission();
        if (result !== "granted") return false;
      }
    } catch {
      return false;
    }
    tiltBase = null;
    tiltOn = true;
    return true;
  }

  return {
    read,
    enableTilt,
    tiltEnabled: () => tiltOn,
    clearEdges() { nitroEdge = false; keyNitro = false; },
  };
}

function isDriveKey(key) {
  return key === " " || key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown";
}
