// Web Audio sound effects, ported from pitfall.asm SoundTab (line 2586+).
//
// The TIA played sounds via AUDC (timbre) + AUDF (frequency divider) + AUDV
// (volume). For our port, each SoundTab byte is one frame (1/60 sec) of a
// pure-tone (square wave) at frequency 30000 / (AUDF+1) Hz. The high bit
// ($80) of a byte signals the end of the tune (the low bits are still the
// final pitch).
//
// Sound IDs and their offsets in the asm:
//   SOUND_JUMP     = $20 (line 147)
//   SOUND_TREASURE = $25 (line 148)
//   SOUND_DEAD     = $31 (line 149)
//   SOUND_FALLING  = $53 (line 150)

// Each sound is the byte sequence from SoundTab, with the high bit stripped
// from the terminating byte (we just stop after the last byte).
const SOUNDS: Record<string, number[]> = {
  // Tarzan/jungle swing tune — pitfall.asm:1438-1439, played when atLiana
  // is set. First 32 bytes of SoundTab.
  swing: [
    0x13, 0x13, 0x13, 0x13, 0x13, 0x13, 0x13, 0x09,
    0x0b, 0x0b, 0x0b, 0x0b, 0x0b, 0x0b, 0x0b, 0x0b,
    0x0b, 0x0b, 0x0b, 0x0b, 0x09, 0x0b, 0x09, 0x0b,
    0x0b, 0x0b, 0x0b, 0x0b, 0x0b, 0x0b, 0x0b, 0x0b,
  ],
  jump:     [0x06, 0x04, 0x03, 0x02, 0x04],
  treasure: [0x13, 0x13, 0x0e, 0x0b, 0x09, 0x09, 0x09, 0x0b, 0x09, 0x09, 0x09, 0x09],
  falling:  [0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f],
  dead: [
    0x1d, 0x1d, 0x1d, 0x1d, 0x1d, 0x1d, 0x1d, 0x1d, 0x1d,
    0x1a, 0x1a, 0x19, 0x19, 0x19, 0x19, 0x19, 0x19,
    0x1d, 0x1d, 0x1d, 0x1d, 0x1d,
    0x14, 0x15, 0x14, 0x15, 0x14, 0x15, 0x14, 0x15, 0x14, 0x15,
  ],
};

let audioCtx: AudioContext | null = null;
let audioReady = false;

function ensureAudio(): AudioContext | null {
  if (audioCtx) return audioCtx;
  try {
    // @ts-expect-error webkitAudioContext fallback for older Safari
    const Ctor: typeof AudioContext = window.AudioContext ?? window.webkitAudioContext;
    audioCtx = new Ctor();
  } catch {
    audioCtx = null;
  }
  return audioCtx;
}

/** Call this from a user-gesture event handler (keydown, click). Required
 *  by all major browsers — AudioContext is suspended until then. */
export function initAudioOnGesture(): void {
  const ctx = ensureAudio();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().then(() => {
      audioReady = true;
      console.log("AudioContext resumed, state:", ctx.state);
    }).catch((e) => console.warn("AudioContext resume failed:", e));
  } else {
    audioReady = true;
  }
}

/** Convert a TIA AUDF value (0..31) to an approximate frequency in Hz.
 *  TIA pure-tone mode: f = 30000 / (AUDF + 1). */
function audfToHz(audf: number): number {
  return 30000 / ((audf & 0x1f) + 1);
}

// Each SoundTab byte holds for 4 game frames in the asm (pitfall.asm:1362:
// `and #$03; bne .skipNext` — soundIdx only advances every 4th frame).
// At 60 Hz that's ~66.67 ms per note.
const FRAME_MS = 4 * (1000 / 60);   // ~66.67 ms per byte

/** Play one of the named sounds. No-op if WebAudio isn't available or the
 *  user hasn't yet interacted with the page (browsers require a user gesture
 *  before audio can play). */
export function playSound(name: keyof typeof SOUNDS): void {
  const ctx = ensureAudio();
  if (!ctx) {
    console.warn("playSound:", name, "- no AudioContext available");
    return;
  }
  const data = SOUNDS[name];
  if (!data) {
    console.warn("playSound:", name, "- no data for sound");
    return;
  }

  // Resume context if it's suspended (browsers do this until first user input)
  if (ctx.state === "suspended") {
    console.warn("playSound:", name, "- context still suspended, attempting resume");
    ctx.resume().catch(() => undefined);
  }

  const start = ctx.currentTime;
  const totalSec = (data.length * FRAME_MS) / 1000;
  console.log(`playSound: ${name} @${start.toFixed(2)}s for ${totalSec.toFixed(3)}s, state=${ctx.state}`);

  const osc = ctx.createOscillator();
  osc.type = "square";

  const gain = ctx.createGain();
  gain.gain.value = 0.15;
  osc.connect(gain).connect(ctx.destination);

  // Schedule pitch change for each byte at the right time
  for (let i = 0; i < data.length; i++) {
    osc.frequency.setValueAtTime(audfToHz(data[i]), start + (i * FRAME_MS) / 1000);
  }

  osc.start(start);
  osc.stop(start + totalSec);
}

/** Play a simple test beep for diagnostics. */
export function testBeep(): void {
  const ctx = ensureAudio();
  if (!ctx) {
    console.warn("testBeep: no AudioContext");
    return;
  }
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => undefined);
  }
  console.log("testBeep state:", ctx.state, "currentTime:", ctx.currentTime);
  const osc = ctx.createOscillator();
  osc.type = "square";
  osc.frequency.value = 440; // A4
  const gain = ctx.createGain();
  gain.gain.value = 0.2;
  osc.connect(gain).connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.3);
}
