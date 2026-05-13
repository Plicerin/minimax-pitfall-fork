// Pitfall! scene generator — port of LeftRandom / RightRandom / ContRandom
// from pitfall.asm:2192-2248.
//
// The world is one 8-bit LFSR. Each scene is fully defined by the current
// random byte; walking off the edge of a scene advances the LFSR (1 step
// on the jungle surface, 3 steps underground because Harry covers ground
// faster down there).
//
// LeftRandom and RightRandom are exact inverses, which is why Harry can
// re-enter scenes he just left. The 255 non-zero bytes form a single cycle.

import { NOLADDER, WITHLADDER, SceneId, SCREENWIDTH, LianaTab } from "./pitfall-sprites";

// ─────────────────────────────────────────────────────────────────────────────
// Single-step LFSR
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Step the LFSR backward (Harry walked off the LEFT edge).
 * pitfall.asm:2192-2208
 *
 *   random' = (random >> 1) | ((b0 ^ b4 ^ b5 ^ b6) << 7)
 */
export function leftRandom(r: number): number {
  const fb = ((r >> 4) ^ (r >> 5) ^ (r >> 6) ^ r) & 1;
  return ((r >>> 1) | (fb << 7)) & 0xff;
}

/**
 * Step the LFSR forward (Harry walked off the RIGHT edge).
 * pitfall.asm:3010-3026
 *
 *   random' = (random << 1) | (b3 ^ b4 ^ b5 ^ b7)
 */
export function rightRandom(r: number): number {
  const fb = ((r >> 3) ^ (r >> 4) ^ (r >> 5) ^ (r >> 7)) & 1;
  return ((r << 1) | fb) & 0xff;
}

/** Step the LFSR by n iterations (1 on surface, 3 underground). */
export function step(r: number, n: number, direction: "left" | "right"): number {
  const fn = direction === "left" ? leftRandom : rightRandom;
  for (let i = 0; i < n; i++) r = fn(r);
  return r;
}

// ─────────────────────────────────────────────────────────────────────────────
// Scene decoder — port of ContRandom (pitfall.asm:2209-2248)
// ─────────────────────────────────────────────────────────────────────────────

export interface Scene {
  /** Raw 8-bit LFSR value for this scene. */
  random: number;
  /** Type of hazard on the ground (0..7). See SceneId. */
  sceneType: number;
  /** Type of object(s) on the ground (0..7). See ObjectId. */
  objectType: number;
  /** Tree-canopy pattern (0..3). */
  treePat: number;
  /** Whether a ladder leads to the underground tunnel. */
  hasLadder: boolean;
  /** Underground wall x-position (only meaningful when hasLadder). */
  wallX: number;
  /** Where the wall side faces — derived from wallX. */
  wallSide: "left" | "right" | "none";
  /** Default x-position for the ground object. */
  objectX: number;
  /** Whether the scene contains crocodiles (sceneType === 4). */
  hasCrocodiles: boolean;
  /** Whether a swinging liana is drawn (controlled by LianaTab). */
  hasLiana: boolean;
}

const CROCO_SCENE = 4;

/** Decode a raw LFSR byte into a fully-described scene. */
export function decodeScene(random: number): Scene {
  const r = random & 0xff;

  const rawObject = r & 0b111;           // bits 0..2
  const sceneType = (r >> 3) & 0b111;    // bits 3..5
  const treePat = (r >> 6) & 0b11;       // bits 6..7

  // pitfall.asm:2063-2074 (ProcessObjects): in TREASURE scenes the raw
  // 3-bit objectType is remapped to one of the four treasure ids (8..11):
  //   `objectType = (raw & 3) | 8`
  // Without this remap, treasures never spawn anywhere on the map.
  const objectType =
    sceneType === SceneId.TREASURE ? (rawObject & 0b11) | 0b1000 : rawObject;

  const hasLadder = sceneType <= SceneId.HOLE3;
  const bit7Set = (r & 0x80) !== 0;

  let wallX: number;
  let wallSide: "left" | "right" | "none";

  if (!hasLadder) {
    wallX = SCREENWIDTH / 2 - 4; // 76 — scorpion center, no wall in this scene
    wallSide = "none";
  } else if (bit7Set) {
    wallX = 136;
    wallSide = "right";
  } else {
    wallX = 17;
    wallSide = "left";
  }

  const hasCrocodiles = sceneType === CROCO_SCENE;
  const objectX = hasCrocodiles ? 60 : 124;
  const hasLiana = (LianaTab[sceneType] ?? 0) !== 0;

  return {
    random: r,
    sceneType,
    objectType,
    treePat,
    hasLadder,
    wallX,
    wallSide,
    objectX,
    hasCrocodiles,
    hasLiana,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers for testing & exploration
// ─────────────────────────────────────────────────────────────────────────────

/** The first scene of every game. pitfall.asm:68 */
export const RAND_SEED = 0xc4;

/**
 * Walk the entire LFSR cycle starting from `seed`, returning all 255
 * non-zero bytes in the order they're visited going RIGHT.
 *
 * Useful as a sanity check: the array length should be 255 and the last
 * element rightRandom-stepped should equal `seed` again.
 */
export function fullCycle(seed: number = RAND_SEED): number[] {
  const visited: number[] = [];
  let r = seed;
  do {
    visited.push(r);
    r = rightRandom(r);
    if (visited.length > 256) throw new Error("LFSR did not cycle within 256 steps");
  } while (r !== seed);
  return visited;
}

/** Verify left and right are exact inverses across the entire cycle. */
export function verifyInverses(seed: number = RAND_SEED): boolean {
  let r = seed;
  for (let i = 0; i < 256; i++) {
    if (leftRandom(rightRandom(r)) !== r) return false;
    if (rightRandom(leftRandom(r)) !== r) return false;
    r = rightRandom(r);
  }
  return true;
}

/** Run all sanity checks and log to console. Returns true if everything passes. */
export function runSelfTest(): boolean {
  const cycle = fullCycle();
  const cycleOk = cycle.length === 255;
  const inversesOk = verifyInverses();

  const firstScene = decodeScene(RAND_SEED);
  const firstSceneOk =
    firstScene.sceneType === 0 &&
    firstScene.objectType === 4 &&
    firstScene.treePat === 3 &&
    firstScene.hasLadder === true &&
    firstScene.wallSide === "right";

  console.group("LFSR self-test");
  console.log(`Cycle length 255: ${cycleOk ? "✓" : "✗"} (got ${cycle.length})`);
  console.log(`Left/right inverses: ${inversesOk ? "✓" : "✗"}`);
  console.log(`Seed $c4 → scene 0 / obj 4 / tree 3 / right wall: ${firstSceneOk ? "✓" : "✗"}`);
  console.log("First 8 scenes going right:", cycle.slice(0, 8).map((r) => ({
    r: r.toString(16).padStart(2, "0"),
    ...decodeScene(r),
  })));
  console.groupEnd();

  return cycleOk && inversesOk && firstSceneOk;
}
