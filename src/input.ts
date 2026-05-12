// Keyboard → Input. Mirrors the original Atari joystick directions.

import type { Input } from "./game";

const KEYMAP: Record<string, keyof Input> = {
  ArrowLeft:  "left",
  ArrowRight: "right",
  ArrowUp:    "up",
  ArrowDown:  "down",
  KeyA:       "left",
  KeyD:       "right",
  KeyW:       "up",
  KeyS:       "down",
  Space:      "fire",
};

const state: Input = {
  left: false, right: false, up: false, down: false, fire: false,
};

export function attachKeyboard(target: Window | HTMLElement = window): () => void {
  const onDown = (e: Event) => {
    const ke = e as KeyboardEvent;
    const key = KEYMAP[ke.code];
    if (key) {
      state[key] = true;
      ke.preventDefault();
    }
  };
  const onUp = (e: Event) => {
    const ke = e as KeyboardEvent;
    const key = KEYMAP[ke.code];
    if (key) {
      state[key] = false;
      ke.preventDefault();
    }
  };
  target.addEventListener("keydown", onDown);
  target.addEventListener("keyup", onUp);
  return () => {
    target.removeEventListener("keydown", onDown);
    target.removeEventListener("keyup", onUp);
  };
}

/** Read the current input snapshot. Returns a fresh object each call. */
export function getInput(): Input {
  return { ...state };
}
