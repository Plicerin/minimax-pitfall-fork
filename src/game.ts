// Pitfall! game state + per-frame tick. Pure functions — no rendering, no DOM.
// Ports of pitfall.asm:1537-1577 (jump), :1751-1782 (jump start),
// :1900-1964 (running, scene transitions).

import { decodeScene, leftRandom, rightRandom, RAND_SEED, type Scene } from "./lfsr";
import {
  XMIN_HARRY,
  XMAX_HARRY,
  JUNGLE_GROUND,
  UNDER_GROUND,
  JUMP_LEN,
  LADDER_TOP,
  LADDER_BOTTOM,
  HarryId,
  JumpTab,
  SCREEN_Y_OFFSET,
} from "./pitfall-sprites";
import { inHole } from "./collision";

// Ladder entry / climbing constants — pitfall.asm:1802-1898, 1988-2002.
const LADDER_X_LO = 68;             // ladder hitbox xMin (inclusive)
const LADDER_X_HI = 82;             // ladder hitbox xMax (inclusive — asm sbc#68, cmp#15)
const LADDER_HARRY_X = 76;          // xPosHarry when grabbing the ladder (SCREENWIDTH/2 - 4)
// "Near tunnel" — asm uses (UNDER_GROUND - 2). With our visually-tightened
// UNDER_GROUND this scales accordingly.
const NEAR_UNDERGROUND_Y_SCREEN = UNDER_GROUND - 2;
// Ladder y range — climbPos LADDER_TOP..LADDER_BOTTOM maps linearly from
// LADDER_TOP_Y_SCREEN down to UNDER_GROUND. Asm used `4*climbPos+2` with a
// fixed 44-asm-unit span; we parametrize so the ladder lands cleanly at the
// (smaller) UNDER_GROUND.
const LADDER_TOP_Y_SCREEN = 100;
const CLIMB_TICK_MASK = 0x07;       // step every 8th frame

/** Y-coordinate where Harry dies if he falls past it in a no-ladder pit.
 *  pitfall.asm:1569 — asm uses 54, translated to screen y by SCREEN_Y_OFFSET. */
const PIT_DEATH_Y = 54 + SCREEN_Y_OFFSET;   // 100

// Liana swing parameters — direct port of pitfall.asm:1706-1854.
// The vine is drawn as a long diagonal line whose ANGLE changes with the
// swing. Visible length stays ~constant (varies only ~6%). Harry's position
// is computed from the asm formulas independently of the vine geometry —
// he grips near the TOP of the vine, not at its bottom tip.
const LIANA_ANCHOR_X = 75;                 // pitfall.asm:1848 (xPosHarry center = 75)
const LIANA_ANCHOR_Y = 16;                 // top of stripe 1 (canopy start) — vine TOP in screen y
const LIANA_VINE_KERNEL_LINES = 80;        // stripes 1+2+3+4 = 31+4+21+24 lines of vine drawing
const LIANA_HARRY_BASE = 41 + SCREEN_Y_OFFSET; // 87 — asm yPosHarry-on-vine formula in screen y

// Hand-grip offset within Harry's swinging sprite (Harry6).
export const LIANA_HAND_COL = 0;
export const LIANA_HAND_ROW = 0;

/**
 * Advance the 16-bit asm oscillator one frame. Direct port of
 * pitfall.asm:1707-1738 (.swingLiana).
 *
 *   hmblAdd  = abs( (2*lianaPos) high byte )    ; angle of liana, 0..128
 *   hmblDir  = $f0 (right) if lianaPosHi negative, else $10 (left)
 *   delta    = (143 - hmblAdd) mod 256          ; signed velocity contribution
 *   lianaPosLo += delta
 *   if low overflowed: lianaPosHi += 4          ; (asm does adc #3 with carry set)
 *
 * The result is a non-linear oscillator whose period depends on its dynamics:
 * velocity (delta) drops as the position grows, slowing the swing near the
 * extremes. We don't pre-compute the period — we just simulate every frame.
 */
function asmSwingStep(lianaPosLo: number, lianaPosHi: number) {
  // 1. Compute hmblAdd = absolute value of (2*lianaPos) high byte
  const carryFromLo = (lianaPosLo >> 7) & 1;
  let a = ((lianaPosHi << 1) | carryFromLo) & 0xff;
  if (a & 0x80) a = a ^ 0xff; // EOR $ff if negative (~x ≈ |x|, off-by-one)
  const hmblAdd = a;

  // 2. Direction from lianaPosHi sign (pre-shift)
  const hmblDir = (lianaPosHi & 0x80) ? 0xf0 : 0x10; // $f0 = right, $10 = left

  // 3. Velocity contribution: delta = 143 - hmblAdd (mod 256)
  const delta = (143 - hmblAdd) & 0xff;

  // 4. Update lianaPosLo and propagate carry to Hi (+4 per overflow)
  const sum = lianaPosLo + delta;
  const newLo = sum & 0xff;
  const carry = sum > 0xff;
  const newHi = carry ? (lianaPosHi + 4) & 0xff : lianaPosHi;

  return { lianaPosLo: newLo, lianaPosHi: newHi, hmblAdd, hmblDir };
}

/**
 * Compute everything the renderer + game logic needs from the oscillator
 * state. lianaBottom is derived from hmblAdd per pitfall.asm:1739-1749.
 */
export function lianaStateFrom(lianaPosLo: number, lianaPosHi: number) {
  // Recover the same hmblAdd / hmblDir the asm step computed
  const carryFromLo = (lianaPosLo >> 7) & 1;
  let a = ((lianaPosHi << 1) | carryFromLo) & 0xff;
  if (a & 0x80) a = a ^ 0xff;
  const hmblAdd = a;
  const hmblDir = (lianaPosHi & 0x80) ? 0xf0 : 0x10;

  // swingDir as +1/-1 for our renderer (hmblDir $f0=right→+1, $10=left→-1)
  const swingDir: 1 | -1 = hmblDir === 0xf0 ? 1 : -1;

  // lianaBottom: (hmblAdd>>3 < 5) ? 10 : (hmblAdd>>3)+5 — pitfall.asm:1739-1749
  const A2 = hmblAdd >> 3;
  const lianaBottom = A2 < 5 ? 10 : A2 + 5;

  const vineLines = LIANA_VINE_KERNEL_LINES - lianaBottom;
  const horizontalDrift = (vineLines * hmblAdd) >> 8;
  const tipX = LIANA_ANCHOR_X + swingDir * horizontalDrift;
  const tipY = LIANA_ANCHOR_Y + vineLines;

  const harryX = LIANA_ANCHOR_X + swingDir * (hmblAdd >> 2);
  const harryY = LIANA_HARRY_BASE - lianaBottom;

  return { hmblAdd, hmblDir, swingDir, lianaBottom, tipX, tipY, harryX, harryY };
}

// Legacy single-value accessors for the renderer
export const lianaTipX = (lo: number, hi: number) => lianaStateFrom(lo, hi).tipX;
export const lianaTipY = (lo: number, hi: number) => lianaStateFrom(lo, hi).tipY;
export const lianaDirection = (lo: number, hi: number) => lianaStateFrom(lo, hi).swingDir;

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface Input {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  fire: boolean;
}

export const NO_INPUT: Input = {
  left: false, right: false, up: false, down: false, fire: false,
};

export interface GameState {
  random: number;
  scene: Scene;
  xPosHarry: number;
  yPosHarry: number;
  patIdHarry: number;
  reflectHarry: boolean;
  frameCnt: number;
  /** 0 = not jumping; 1..JUMP_LEN = active jump frame. */
  jumpIndex: number;
  /** Direction locked in at jump start; used in place of live input. */
  oldDirection: -1 | 0 | 1;
  /** Last frame's fire state — for rising-edge detection. */
  prevFire: boolean;
  /** Low byte of the asm 16-bit vine oscillator. pitfall.asm:1707-1738 */
  lianaPosLo: number;
  /** High byte of the asm 16-bit vine oscillator. */
  lianaPosHi: number;
  /** True when Harry is hanging on the vine. */
  atLiana: boolean;
  /** Position on the ladder: 0 = not climbing, LADDER_TOP..LADDER_BOTTOM (11..22) = on ladder. */
  climbPos: number;
  /** Running score (sum of treasure values collected so far). */
  score: number;
  /** Set of scene LFSR values where the treasure was already collected. */
  collectedTreasures: Set<number>;
  /** Seconds remaining on the countdown timer. Initial 20:00 = 1200. */
  timerSeconds: number;
  /** Sub-second frame counter (0..59), drives the timer decrement. */
  timerFrame: number;
  /** Lives remaining. Initial 3. */
  lives: number;
  /** Scorpion x-position. Used as the wall x in ladder scenes (17 or 136),
   *  or the moving scorpion's x in no-ladder underground (initial 76). */
  xPosScorpion: number;
  /** Ground object x-position. Moves leftward for rolling logs. */
  xPosObject: number;
  /** True when lives or timer have expired. Game tick freezes; fire to reset. */
  gameOver: boolean;
}

export function initialState(seed: number = RAND_SEED): GameState {
  const random = seed & 0xff;
  return {
    random,
    scene: decodeScene(random),
    xPosHarry: 16,
    yPosHarry: JUNGLE_GROUND,
    patIdHarry: HarryId.STANDING,
    reflectHarry: false,
    frameCnt: 0,
    jumpIndex: 0,
    oldDirection: 0,
    prevFire: false,
    lianaPosLo: 0,
    lianaPosHi: 0,
    atLiana: false,
    climbPos: 0,
    score: 0,
    collectedTreasures: new Set<number>(),
    timerSeconds: 20 * 60,    // 20:00 — matches asm STARTTIME = $20 (BCD 20 minutes)
    timerFrame: 0,
    lives: 3,
    xPosScorpion: decodeScene(seed).wallX,
    xPosObject: decodeScene(seed).objectX,
    gameOver: false,
  };
}

/** Object types that hurt Harry on touch (logs / fire / cobra). */
function isHazard(t: number): boolean {
  return t >= 0 && t <= 7; // ROLLING_LOG_1..STATIONARY_LOGS_3 + FIRE + COBRA
}

/** Whether the object type is a moving rolling log. */
function isRollingLog(t: number): boolean {
  return t >= 0 && t <= 3; // ROLLING_LOG_1..ROLLING_LOGS_3 (asm ID < ID_STATIONARY)
}

/**
 * Treasure score values. From the asm, money bag = 2000, silver = 3000,
 * gold = 5000, diamond ring = 5000. Approximate; tweakable.
 */
const TREASURE_VALUES: Record<number, number> = {
  8: 2000,    // MONEY_BAG
  9: 3000,    // SILVER_BAR
  10: 5000,   // GOLD_BAR
  11: 5000,   // RING
};

function isTreasure(objectType: number): boolean {
  return objectType >= 8 && objectType <= 11;
}

/** The point where the vine's line crosses a given y, or null if y is
 *  outside the vine's span. */
function vineXAt(y: number, tipX: number, tipY: number): number | null {
  if (y < LIANA_ANCHOR_Y || y > tipY) return null;
  const t = (y - LIANA_ANCHOR_Y) / (tipY - LIANA_ANCHOR_Y);
  return LIANA_ANCHOR_X + (tipX - LIANA_ANCHOR_X) * t;
}

/** Returns the grip fraction (0..1) along the vine where Harry's sprite first
 *  intersects it this frame, scanning from his head down. Null = no contact. */
function findGrip(
  xPosHarry: number,
  yPosHarry: number,
  tipX: number,
  tipY: number,
): number | null {
  const spriteHeight = 22;
  for (let dy = 0; dy < spriteHeight; dy++) {
    const y = yPosHarry + dy;
    const vx = vineXAt(y, tipX, tipY);
    if (vx === null) continue;
    if (vx >= xPosHarry && vx < xPosHarry + 8) {
      return (y - LIANA_ANCHOR_Y) / (tipY - LIANA_ANCHOR_Y);
    }
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// tickFrame
// ─────────────────────────────────────────────────────────────────────────────

export function tickFrame(state: GameState, input: Input): GameState {
  // When the game is over, freeze all physics. Pressing fire restarts.
  if (state.gameOver) {
    if (input.fire && !state.prevFire) {
      return initialState();
    }
    return { ...state, prevFire: input.fire };
  }

  const frameCnt = (state.frameCnt + 1) & 0xff;
  const phase = frameCnt & 0b11;
  const movementFrame = (phase & 1) === 0;
  const animationFrame = phase === 0;

  let xPosHarry = state.xPosHarry;
  let yPosHarry = state.yPosHarry;
  let patIdHarry = state.patIdHarry;
  let reflectHarry = state.reflectHarry;
  let random = state.random;
  let scene = state.scene;
  let jumpIndex = state.jumpIndex;
  let oldDirection = state.oldDirection;
  let atLiana = state.atLiana;
  let climbPos = state.climbPos;
  let lives = state.lives;
  let timerSeconds = state.timerSeconds;
  let timerFrame = state.timerFrame;
  let xPosScorpion = state.xPosScorpion;
  let xPosObject = state.xPosObject;

  // Timer countdown — once per 60 frames (1 second @ 60Hz).
  // pitfall.asm:1582-1586 uses a similar frame-counter approach.
  timerFrame += 1;
  if (timerFrame >= 60) {
    timerFrame = 0;
    if (timerSeconds > 0) timerSeconds -= 1;
  }

  // Advance the asm 16-bit oscillator one frame, regardless of game state
  const stepped = asmSwingStep(state.lianaPosLo, state.lianaPosHi);
  const lianaPosLo = stepped.lianaPosLo;
  const lianaPosHi = stepped.lianaPosHi;
  const { tipX, tipY, swingDir, harryX, harryY } = lianaStateFrom(lianaPosLo, lianaPosHi);

  // ── Jump start (rising edge on fire, only when not already jumping) ──────
  // pitfall.asm:1751-1782 — disallowed while on the liana or climbing the
  // ladder (asm uses `ora climbPos` at line 1757).
  const fireEdge = input.fire && !state.prevFire;
  const isJumping = jumpIndex > 0;
  const isClimbing = climbPos !== 0;

  if (fireEdge && !isJumping && !atLiana && !isClimbing) {
    jumpIndex = 1;
    yPosHarry -= 1; // dec yPosHarry — immediate hop
    oldDirection = input.left ? -1 : input.right ? 1 : 0;
  }

  // ── Grab the liana mid-jump ─────────────────────────────────────────────
  // pitfall.asm:1430-1438 — only when currently jumping AND Harry's sprite
  // intersects the vine line (anywhere along its length). On grab, the asm
  // doesn't preserve a "grip point" — Harry's position snaps to the formula
  // xPosHarry = 75 ± (hmblAdd>>2), yPosHarry = 41 - lianaBottom from then on.
  if (scene.hasLiana && jumpIndex > 0 && !atLiana) {
    if (findGrip(xPosHarry, yPosHarry, tipX, tipY) !== null) {
      atLiana = true;
      jumpIndex = 0;
    }
  }

  // If the scene changed and the new one has no liana, drop Harry from it.
  if (atLiana && !scene.hasLiana) {
    atLiana = false;
    jumpIndex = Math.floor(JUMP_LEN / 2);
  }

  // ── Release the liana with down ────────────────────────────────────────
  // pitfall.asm:1784-1799 — pressing down detaches Harry, starts him on the
  // descending half of a jump, carrying the vine's current direction.
  if (atLiana && input.down) {
    atLiana = false;
    jumpIndex = Math.floor(JUMP_LEN / 2);
    oldDirection = swingDir;
  }

  // Position-locking while on liana happens later (after all the other
  // movement code) so it overrides any direction-key drift.

  // ── Hole/pit detection on the jungle ground (when not jumping/climbing) ─
  // pitfall.asm:1376-1426. asm gates this on climbPos == 0 too.
  if (jumpIndex === 0 && !isClimbing && yPosHarry === JUNGLE_GROUND) {
    if (inHole(scene, xPosHarry, frameCnt)) {
      // Start falling: clamp jumpIndex to the descending half of JumpTab,
      // drop horizontal direction, take the first downward step now.
      yPosHarry += 1;
      jumpIndex = JUMP_LEN;
      oldDirection = 0;
    }
  }

  // ── Treasure pickup ─────────────────────────────────────────────────────
  // Harry on jungle ground, sprite center over the treasure's x position.
  // Each scene's treasure can only be collected once (tracked by LFSR seed).
  let score = state.score;
  let collectedTreasures = state.collectedTreasures;
  if (
    yPosHarry === JUNGLE_GROUND &&
    isTreasure(scene.objectType) &&
    !collectedTreasures.has(scene.random)
  ) {
    const harryCenter = xPosHarry + 4;
    if (Math.abs(harryCenter - scene.objectX) < 5) {
      collectedTreasures = new Set(collectedTreasures);
      collectedTreasures.add(scene.random);
      score += TREASURE_VALUES[scene.objectType] ?? 0;
    }
  }

  // ── Jump continuation (every frame, ungated) ────────────────────────────
  // pitfall.asm:1537-1573
  if (jumpIndex > 0) {
    yPosHarry -= JumpTab[jumpIndex - 1];
    jumpIndex += 1;
    if (jumpIndex > JUMP_LEN) jumpIndex = JUMP_LEN; // clamp at apex of fall

    // Landed back on jungle ground — stop the jump
    if (yPosHarry === JUNGLE_GROUND) {
      jumpIndex = 0;
      oldDirection = 0;
    }
    // Reached the underground tunnel floor — stop falling
    else if (yPosHarry >= UNDER_GROUND) {
      yPosHarry = UNDER_GROUND;
      jumpIndex = 0;
      oldDirection = 0;
    }
    // Falling into a no-ladder pit past the death line — lose a life, respawn
    // (asm jumps to KilledHarry; we shortcut to a reset for now)
    else if (yPosHarry >= PIT_DEATH_Y && !scene.hasLadder) {
      yPosHarry = JUNGLE_GROUND;
      xPosHarry = XMIN_HARRY + 8;
      jumpIndex = 0;
      oldDirection = 0;
      lives = Math.max(0, lives - 1);
    }
  }

  // ── Start climbing the ladder ──────────────────────────────────────────
  // pitfall.asm:1802-1833. Two entry paths:
  //   - yPosHarry near tunnel bottom + UP pressed  → climbPos = LADDER_BOTTOM-1
  //   - yPosHarry == JUNGLE_GROUND + DOWN pressed → climbPos = LADDER_TOP+1
  // Both require: not already climbing, scene has ladder, xPosHarry at the
  // ladder's x range, and snap xPosHarry to the ladder center on grab.
  if (!isClimbing && scene.hasLadder && jumpIndex === 0 && !atLiana) {
    const atLadderX = xPosHarry >= LADDER_X_LO && xPosHarry < LADDER_X_LO + 15;
    if (atLadderX) {
      if (yPosHarry >= NEAR_UNDERGROUND_Y_SCREEN && input.up) {
        climbPos = LADDER_BOTTOM - 1;        // 21 — start near tunnel
        xPosHarry = LADDER_HARRY_X;
      } else if (yPosHarry === JUNGLE_GROUND && input.down) {
        climbPos = LADDER_TOP + 1;           // 12 — start just below jungle ground
        xPosHarry = LADDER_HARRY_X;
      }
    }
  }
  const wasClimbing = isClimbing;
  const onLadder = climbPos !== 0;

  // ── Climbing animation (every 8th frame) ───────────────────────────────
  // pitfall.asm:1858-1898. UP→dec, DOWN→inc; clamp at top; exit at bottom.
  if (onLadder) {
    jumpIndex = 0;
    if ((frameCnt & CLIMB_TICK_MASK) === 0) {
      if (input.up) climbPos -= 1;
      if (input.down) climbPos += 1;
    }
    if (climbPos < LADDER_TOP) {
      climbPos = LADDER_TOP;
      // asm also clears oldJoystick here (pitfall.asm:1877-1878)
      oldDirection = 0;
    }
    if (climbPos >= LADDER_BOTTOM) {
      // Reached the bottom — exit ladder onto the underground floor
      climbPos = 0;
      patIdHarry = HarryId.STANDING;
      yPosHarry = UNDER_GROUND;
    } else {
      // Still climbing — y interpolates from LADDER_TOP_Y_SCREEN at
      // climbPos=LADDER_TOP down to UNDER_GROUND at climbPos=LADDER_BOTTOM.
      const climbSteps = LADDER_BOTTOM - LADDER_TOP;
      const climbSpan = UNDER_GROUND - LADDER_TOP_Y_SCREEN;
      yPosHarry = LADDER_TOP_Y_SCREEN
        + Math.round((climbPos - LADDER_TOP) * climbSpan / climbSteps);
      patIdHarry = HarryId.CLIMBING;
    }
  }

  // ── Exit ladder at the top via left/right ──────────────────────────────
  // pitfall.asm:1988-2002 — pressing L/R while at LADDER_TOP detaches Harry,
  // sets yPosHarry = 31 (just above jungle ground), triggers a tiny bounce.
  if (climbPos === LADDER_TOP && (input.left || input.right)) {
    climbPos = 0;
    jumpIndex = 1;                            // small visual bounce
    yPosHarry = 31 + SCREEN_Y_OFFSET;         // 77 — one above JUNGLE_GROUND
    oldDirection = input.left ? -1 : 1;
  }

  // ── Horizontal movement ────────────────────────────────────────────────
  // During a jump, direction is locked to `oldDirection`. On the ground,
  // direction comes from current input. pitfall.asm:1911-1915
  // Suppressed while on the ladder — climbing locks x.
  const onLadderNow = climbPos !== 0;
  const dirX = onLadderNow
    ? 0
    : isJumping
      ? oldDirection
      : input.left
        ? -1
        : input.right
          ? 1
          : 0;

  if (movementFrame && dirX !== 0) {
    xPosHarry += dirX;
    reflectHarry = dirX < 0;

    if (animationFrame && !isJumping) {
      // Cycle running frames 4 → 3 → 2 → 1 → 0 → 4 …
      patIdHarry -= 1;
      if (patIdHarry < 0) patIdHarry = HarryId.RUNNING4;
    }
  } else if (!isJumping && !onLadderNow && dirX === 0 && patIdHarry <= HarryId.RUNNING4) {
    patIdHarry = HarryId.STANDING;
  }

  // While airborne, hold the mid-stride pose so it reads as "jumping"
  if (isJumping) patIdHarry = HarryId.RUNNING4;
  // Climbing animation: alternate Harry7/Harry8 based on climbPos parity.
  // Animation advances only when climbPos changes — when Harry pauses
  // climbing, his pose stays put.
  if (onLadderNow) {
    patIdHarry = (climbPos & 1) ? 8 : HarryId.CLIMBING;
  }
  void wasClimbing;

  // ── Liana position lock ────────────────────────────────────────────────
  // Applied AFTER movement so left/right input can't slide Harry off.
  // Harry's position comes directly from the asm formulas — he hangs near
  // the top of the long vine, well above the bog.
  // reflectHarry is NOT updated here — the asm's running-animation code at
  // pitfall.asm:1901-1902 skips reflection updates when atLiana, so Harry
  // keeps whatever facing he had at the moment he grabbed the vine.
  if (atLiana) {
    const handCol = reflectHarry ? 7 - LIANA_HAND_COL : LIANA_HAND_COL;
    xPosHarry = harryX - handCol;
    yPosHarry = harryY - LIANA_HAND_ROW;
    patIdHarry = HarryId.SWINGING;
  }

  // ── Scene transitions on edge crossings ────────────────────────────────
  // pitfall.asm:1940-1958. Suppress while swinging — the asm doesn't scroll
  // scenes when atLiana either, since Harry's x is forced by the vine.
  // Underground = past the midpoint of the (parametrized) ladder.
  const isUnderground = state.yPosHarry >= (LADDER_TOP_Y_SCREEN + UNDER_GROUND) / 2;
  const sceneSteps = isUnderground ? 3 : 1;

  if (!atLiana) {
    if (xPosHarry < XMIN_HARRY) {
      for (let i = 0; i < sceneSteps; i++) random = leftRandom(random);
      scene = decodeScene(random);
      xPosHarry = XMAX_HARRY;
      xPosScorpion = scene.wallX;
      xPosObject = scene.objectX;
    } else if (xPosHarry > XMAX_HARRY) {
      for (let i = 0; i < sceneSteps; i++) random = rightRandom(random);
      scene = decodeScene(random);
      xPosHarry = XMIN_HARRY;
      xPosScorpion = scene.wallX;
      xPosObject = scene.objectX;
    }
  }

  // Scorpion movement — pitfall.asm:1966-1985. Only in no-ladder underground
  // scenes. Every 8 frames, scorpion advances 1 px toward Harry's x.
  if (!scene.hasLadder && (frameCnt & 0x07) === 0) {
    if (xPosHarry > xPosScorpion) xPosScorpion += 1;
    else if (xPosHarry < xPosScorpion) xPosScorpion -= 1;
    if (xPosScorpion < 0) xPosScorpion = 0;
    if (xPosScorpion > 152) xPosScorpion = 152;
  }

  // Rolling-log movement — pitfall.asm:2124-2135. Every 2nd frame, rolling
  // logs (objectType 0..3) drift left 1 px; wrap to right edge at x=0.
  if (isRollingLog(scene.objectType) && (frameCnt & 0x01) === 0) {
    xPosObject -= 1;
    if (xPosObject <= 0) xPosObject = 160;
  }

  // Hazard collision — Harry on jungle ground, sprite overlaps a log/fire/
  // cobra. pitfall.asm:1660-1678: logs BUMP Harry back (no death); fire and
  // cobra cost a life. We use objectType to distinguish:
  //   0..5  = logs (rolling + stationary)  → bump back
  //   6     = fire                          → lose a life
  //   7     = cobra                         → lose a life
  if (
    yPosHarry === JUNGLE_GROUND &&
    jumpIndex === 0 &&
    !atLiana &&
    !isClimbing &&
    isHazard(scene.objectType)
  ) {
    const hazardCenter = xPosObject;
    const harryCenter = xPosHarry + 4;
    if (Math.abs(harryCenter - hazardCenter) < 6) {
      if (scene.objectType <= 5) {
        // Log: bump Harry back 2 px in the direction away from the log.
        // Also decrement the score (asm decScore; we just don't add score).
        xPosHarry += harryCenter < hazardCenter ? -2 : 2;
      } else {
        // Fire or cobra: lose a life and respawn at the scene's left edge.
        lives = Math.max(0, lives - 1);
        xPosHarry = XMIN_HARRY + 8;
      }
    }
  }

  // Scorpion collision — Harry on underground floor, sprite overlaps the
  // scorpion. Only matters in no-ladder scenes (the only ones with a scorpion).
  if (
    !scene.hasLadder &&
    yPosHarry === UNDER_GROUND &&
    !isClimbing
  ) {
    const harryCenter = xPosHarry + 4;
    const scorpionCenter = xPosScorpion + 4;
    if (Math.abs(harryCenter - scorpionCenter) < 7) {
      lives = Math.max(0, lives - 1);
      xPosHarry = XMIN_HARRY + 8;
      yPosHarry = JUNGLE_GROUND;  // back to surface on death
    }
  }

  // ── Game-over check ─────────────────────────────────────────────────────
  // When lives or timer hit zero, freeze game logic. Player can press fire
  // to reset to a fresh game.
  const gameOver = lives <= 0 || timerSeconds <= 0;

  return {
    ...state,
    random,
    scene,
    xPosHarry,
    yPosHarry,
    patIdHarry,
    reflectHarry,
    frameCnt,
    jumpIndex,
    oldDirection,
    prevFire: input.fire,
    lianaPosLo,
    lianaPosHi,
    atLiana,
    climbPos,
    score,
    collectedTreasures,
    timerSeconds,
    timerFrame,
    lives,
    xPosScorpion,
    xPosObject,
    gameOver,
  };
}
