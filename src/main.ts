import "./style.css";
import {
  HarryFrames,
  RunColors,
  Log0,
  Log1,
  LogColor,
  Fire0,
  Fire1,
  FireColor,
  Cobra0,
  Cobra1,
  CobraColor,
  Croco0,
  Croco1,
  CrocoColor,
  Scorpion0,
  Scorpion1,
  ScorpionColor,
  MoneyBag,
  MoneyBagColor,
  Bar0,
  Bar1,
  GoldBarColor,
  SilverBarColor,
  Ring,
  RingColor,
  Nothing,
  Wall,
  WallColor,
  Digits,
  DoublePoint,
  OneHole,
  ThreeHoles,
  Pit,
  drawSprite,
  tiaToRGB,
  ColorTab,
  PFLeavesTab,
  BranchTab,
  ObjectId,
  SCREENWIDTH,
  JUNGLE_GROUND,
  UNDER_GROUND,
  HARRY_H,
  JUMP_LEN,
} from "./pitfall-sprites";
import { runSelfTest, decodeScene } from "./lfsr";
import {
  initialState,
  tickFrame,
  lianaTipX,
  lianaTipY,
  type GameState,
} from "./game";
import { attachKeyboard, getInput } from "./input";
import { visibleBogs, bogColor, hasShrinkingBog, bogShrink } from "./collision";
import { playSound, initAudioOnGesture, testBeep } from "./sound";

runSelfTest();

const SCREEN_H = 192;
const SCALE = 4;

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <h1>claude-pitfall</h1>
  <p>Arrow keys to move Harry. Walk off the edge to enter the next scene.</p>
  <button id="testSound" type="button">Test Sound</button>
  <div id="info"></div>
  <canvas id="screen" tabindex="0"></canvas>
`;

const canvas = document.querySelector<HTMLCanvasElement>("#screen")!;
canvas.width = SCREENWIDTH;
canvas.height = SCREEN_H;
canvas.style.width = `${SCREENWIDTH * SCALE}px`;
canvas.style.height = `${SCREEN_H * SCALE}px`;
canvas.style.imageRendering = "pixelated";
canvas.style.background = "#000";
canvas.focus();

const ctx = canvas.getContext("2d")!;
const info = document.querySelector<HTMLDivElement>("#info")!;

attachKeyboard();

// Initialize/resume audio context on the first user interaction
// (browsers block audio until a gesture). Register on both pointerdown
// (canvas click) and the first keypress so it triggers no matter how the
// player engages with the game.
function gestureInit(): void {
  initAudioOnGesture();
  window.removeEventListener("pointerdown", gestureInit);
  window.removeEventListener("keydown", gestureInit);
}
window.addEventListener("pointerdown", gestureInit);
window.addEventListener("keydown", gestureInit);

// Test-sound button
document.querySelector<HTMLButtonElement>("#testSound")!.onclick = () => {
  initAudioOnGesture();
  setTimeout(testBeep, 50);  // give context a moment to resume
};

// Returns the animated sprite for a given objectType at the current frame.
// Per pitfall.asm:2078-2079, animation gates on `random2 AND AnimateTab[x]`,
// which produces a flicker for fire/cobra and a slower swap for the bars.
// We use frameCnt bit 1 for fast flicker (fire), bit 3 for slow swap (cobra,
// bars) — roughly matching the visual rhythm of the original.
function objectFor(
  t: number,
  frameCnt: number,
): { rows: Uint8Array; colors: Uint8Array; name: string } | null {
  const fast = (frameCnt >> 1) & 1;   // toggles every 2 frames (~30 Hz)
  const slow = (frameCnt >> 3) & 1;   // toggles every 8 frames (~7.5 Hz)
  switch (t) {
    case ObjectId.ROLLING_LOG_1:
    case ObjectId.ROLLING_LOG_2:
    case ObjectId.ROLLING_LOGS_2W:
    case ObjectId.ROLLING_LOGS_3:
      // Rolling logs cycle between Log0 (knot on one side) and Log1 (other)
      return { rows: slow ? Log1 : Log0, colors: LogColor, name: "log" };
    case ObjectId.STATIONARY_LOG:
    case ObjectId.STATIONARY_LOGS_3:
      return { rows: Log0, colors: LogColor, name: "log" };
    case ObjectId.FIRE:
      return { rows: fast ? Fire1 : Fire0, colors: FireColor, name: "fire" };
    case ObjectId.COBRA:
      return { rows: slow ? Cobra1 : Cobra0, colors: CobraColor, name: "cobra" };
    case ObjectId.MONEY_BAG:
      return { rows: MoneyBag, colors: MoneyBagColor, name: "moneybag" };
    case ObjectId.SILVER_BAR:
      return { rows: slow ? Bar1 : Bar0, colors: SilverBarColor, name: "silver" };
    case ObjectId.GOLD_BAR:
      return { rows: slow ? Bar1 : Bar0, colors: GoldBarColor, name: "gold" };
    case ObjectId.RING:
      return { rows: Ring, colors: RingColor, name: "ring" };
    case ObjectId.NOTHING:
    default:
      return null;
  }
}

// Screen layout in scanline coords (matches asm kernel stripes exactly):
//   y 0-15:    score area
//   y 16-46:   stripe 1 — canopy / branches (31 lines)
//   y 47-95:   stripes 2-4 — vine + Harry's body in jungle (49 lines)
//   y 96-102:  stripe 5 — Harry feet + top of ground objects (7 lines)
//   y 103-110: stripe 6 — ground line + holes/bogs (8 lines)
//   y 111-153: stripes 7-9 — underground tunnel (43 lines)
//   y 154-169: copyright (16 lines)
const CANOPY_TOP = 16;
const CANOPY_BOTTOM = 47;   // exclusive; 31 lines

// Render a sequence of digit sprites (one per character) at (x, y).
// Each glyph is 8 px wide and 8 px tall; pass "0"-"9" or ":" or " ".
function drawDigits(s: string, x: number, y: number): void {
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    let rows: Uint8Array | null = null;
    if (ch >= "0" && ch <= "9") rows = Digits[ch.charCodeAt(0) - 48];
    else if (ch === ":") rows = DoublePoint;
    if (rows) {
      drawSprite(
        ctx,
        { rows, name: "digit" },
        x + i * 8,
        y,
        ColorTab[0],  // score color, $0c (light gray)
      );
    }
  }
}

// Render the bog/water/tar/quicksand cells for this scene at this frame.
// The PF2 ground pattern (8 bytes) is rendered in two stripes (asm:2488-2533,
// kernel renders in stripes 5+6):
//   Stripe 5 (top half, y=96..102):    pattern bytes 6..0 (REVERSED)
//   Stripe 6 (bottom half, y=103..110): pattern bytes 0..7 (FORWARD)
// This mirrors the pattern around the stripe boundary, producing a vertical
// lens for Pit and a symmetric rectangle for OneHole/ThreeHoles.
// PF2 is LSB-first on the left half (bit 0 = x=48..51, bit 7 = x=76..79) and
// reflected on the right half (bit 7 = x=80..83, bit 0 = x=108..111). A bit
// OFF in the pattern → bog pixel at that PF cell.
// Croco scenes draw a continuous strip instead — crocs render on top of it.
function drawBog(
  ctx: CanvasRenderingContext2D,
  scene: { sceneType: number; hasCrocodiles: boolean },
  frameCnt: number,
): void {
  ctx.fillStyle = tiaToRGB(bogColor(scene.sceneType));
  if (scene.hasCrocodiles) {
    ctx.fillRect(48, 99, 64, 8);
    return;
  }
  let pattern: Uint8Array;
  if (scene.sceneType === 0) pattern = OneHole;
  else if (scene.sceneType === 1) pattern = ThreeHoles;
  else pattern = Pit;

  const shrink = hasShrinkingBog(scene.sceneType) ? bogShrink(frameCnt) : 0;
  const clipLo = 48 + shrink;
  const clipHi = 112 - shrink;

  const drawBogRow = (y: number, byte: number): void => {
    for (let b = 0; b < 8; b++) {
      if (((byte >> b) & 1) !== 0) continue;
      const xL = 48 + b * 4;
      if (xL + 4 > clipLo && xL < clipHi) {
        const x0 = Math.max(xL, clipLo);
        const x1 = Math.min(xL + 4, clipHi);
        if (x1 > x0) ctx.fillRect(x0, y, x1 - x0, 1);
      }
      const xR = 108 - b * 4;
      if (xR + 4 > clipLo && xR < clipHi) {
        const x0 = Math.max(xR, clipLo);
        const x1 = Math.min(xR + 4, clipHi);
        if (x1 > x0) ctx.fillRect(x0, y, x1 - x0, 1);
      }
    }
  };

  for (let i = 6; i >= 0; i--) drawBogRow(96 + (6 - i), pattern[i]);
  for (let i = 0; i < 8; i++) drawBogRow(103 + i, pattern[i]);
}

function render(s: GameState): void {
  const { scene } = s;

  ctx.fillStyle = tiaToRGB(ColorTab[3]);
  ctx.fillRect(0, 0, SCREENWIDTH, SCREEN_H);

  // HUD — score on top row (y=0..7), lives + timer on second row (y=8..15)
  const scoreStr = s.score.toString().padStart(6, "0");
  drawDigits(scoreStr, (SCREENWIDTH - 6 * 8) / 2, 0);   // centered, 48 px wide

  const mins = Math.floor(s.timerSeconds / 60).toString().padStart(2, "0");
  const secs = (s.timerSeconds % 60).toString().padStart(2, "0");
  const timerStr = `${mins}:${secs}`;
  // Lives shown as small bars on the left, timer centered
  ctx.fillStyle = tiaToRGB(ColorTab[0]);
  for (let i = 0; i < s.lives; i++) {
    ctx.fillRect(8 + i * 4, 11, 2, 4);   // 3 little 2x4 marks
  }
  drawDigits(timerStr, (SCREENWIDTH - 5 * 8) / 2, 8);    // centered, 40 px wide

  // Layout — asm-faithful y positions for the ground band and holes.
  // Ground band spans y=96..110 (15 px = kernel stripes 5+6). Holes are
  // 6 px in the middle (y=100..105 per the asm PF2Lst pattern). Harry's
  // visible body (y=89..109) and logs (y=96..109) both OVERLAP the hole
  // y range at y=100..105 — they're all on the same "horizontal line."
  const GROUND_TOP = 96;
  const GROUND_BOTTOM = 110;

  // Tree trunks — 4 trunks across the screen extending from below the
  // canopy down to the top of the ground band. Drawn FIRST so Harry & other
  // sprites overlay them. Color = BROWN-2 (matches branches in ColorTab[5]).
  const TRUNK_TOP = CANOPY_BOTTOM;          // y=47
  const TRUNK_BOTTOM = GROUND_TOP;          // y=96 (top of ground band)
  const TRUNK_WIDTH = 4;
  const TRUNK_SPACING = SCREENWIDTH / 4;    // 40 px between trees
  const TRUNK_X_OFFSET = [12, 16, 20, 8][scene.treePat] ?? 16;
  ctx.fillStyle = tiaToRGB(ColorTab[5]);    // BROWN-2
  for (let i = 0; i < 4; i++) {
    const trunkX = TRUNK_X_OFFSET + i * TRUNK_SPACING;
    ctx.fillRect(trunkX, TRUNK_TOP, TRUNK_WIDTH, TRUNK_BOTTOM - TRUNK_TOP);
  }

  // Canopy / leaves — kernel 1 of the asm (.loopBranches, 31 lines).
  // Per pitfall.asm:540-560: in the lower 8 scanlines (Y<9), the kernel
  // draws BranchTab[Y] via GRP0/GRP1 (BROWN-2, NUSIZ=TWO_WIDE_COPIES → 2
  // copies per player, 4 branches total at the trunk x-positions). PF leaves
  // update only on even Y (2-line resolution). For Y≥9 PF stays at the
  // leftover all-on state, so the upper 23 lines read as solid DARK_GREEN.
  // CTRLPF=%101 → PF priority over GRP, so leaves cover branches.
  ctx.fillStyle = tiaToRGB(ColorTab[2]);     // DARK_GREEN
  const LEAF_ZONE_TOP = CANOPY_BOTTOM - 8;   // last 8 lines: branches + leaves
  ctx.fillRect(0, CANOPY_TOP, SCREENWIDTH, LEAF_ZONE_TOP - CANOPY_TOP);

  // Branches first (drawn under the leaves). 4 branches centered on the
  // 4 trunk x-positions; each is 8 px wide.
  ctx.fillStyle = tiaToRGB(ColorTab[5]);     // BROWN-2
  for (let i = 0; i < 8; i++) {
    // Y register in asm counts down 8→1 over these 8 lines; top of zone = Y=8.
    const branchByte = BranchTab[8 - i];
    const y = LEAF_ZONE_TOP + i;
    for (let t = 0; t < 4; t++) {
      const branchX = TRUNK_X_OFFSET + t * TRUNK_SPACING - 2; // 8-wide, centered on 4-wide trunk
      for (let bit = 0; bit < 8; bit++) {
        if ((branchByte >> (7 - bit)) & 1) {
          ctx.fillRect(branchX + bit, y, 1, 1);
        }
      }
    }
  }

  // Leaves on top (PF priority covers branches where leaf bit is set).
  ctx.fillStyle = tiaToRGB(ColorTab[2]);     // DARK_GREEN
  const leaves = PFLeavesTab[scene.treePat];
  for (let y = LEAF_ZONE_TOP; y < CANOPY_BOTTOM; y++) {
    const byte = leaves[Math.floor((y - LEAF_ZONE_TOP) / 2)];
    for (let bit = 0; bit < 8; bit++) {
      if ((byte >> (7 - bit)) & 1) {
        for (let cell = 0; cell < SCREENWIDTH / 32; cell++) {
          ctx.fillRect(cell * 32 + bit * 4, y, 4, 1);
        }
      }
    }
  }

  // Hole render offset — the asm's PF rendering shifts holes +4 px relative
  // to the collision bounds. Same constant used for the surface bog gap and
  // the vertical shafts below.
  const HOLE_VISUAL_OFFSET = 4;

  // Underground area — asm-faithful proportions (verified against measured
  // original screenshots at scale 4):
  //   olive upper earth (ContKernel transition + K7) = 15 lines (y=111..125)
  //   black tunnel cavity (K8 + K9) = 31 lines (y=126..156)
  // Harry sits in the lower 22 lines of the cavity: head 9 below the ceiling,
  // feet on the floor (same as the asm).
  const UPPER_EARTH_TOP = GROUND_BOTTOM + 1;       // 111
  const TUNNEL_TOP = UNDER_GROUND - 9;              // 126 — cavity ceiling
  const TUNNEL_BOTTOM = UNDER_GROUND + HARRY_H - 1; // 156 — Harry's feet at floor
  ctx.fillStyle = tiaToRGB(ColorTab[6]);
  ctx.fillRect(0, UPPER_EARTH_TOP, SCREENWIDTH, TUNNEL_TOP - UPPER_EARTH_TOP);
  ctx.fillStyle = tiaToRGB(ColorTab[4]); // BLACK
  ctx.fillRect(0, TUNNEL_TOP, SCREENWIDTH, TUNNEL_BOTTOM - TUNNEL_TOP + 1);
  ctx.fillStyle = tiaToRGB(ColorTab[6]);
  ctx.fillRect(0, TUNNEL_BOTTOM + 1, SCREENWIDTH, SCREEN_H - TUNNEL_BOTTOM - 1);

  // Vertical tunnel shafts — punched through the upper earth at hole
  // positions, connecting the surface holes to the underground cavity.
  // Per pitfall.asm:387-397: PF2QuickSand = PF2Lst[0] OR ~ladderFlag,
  // so non-ladder scenes get all-solid PF2 (no shafts). Only HOLE1 and HOLE3
  // (the scenes with ladders) get vertical shafts.
  if (scene.hasLadder) {
    const shafts = visibleBogs(scene, s.frameCnt);
    ctx.fillStyle = tiaToRGB(ColorTab[4]); // BLACK
    for (const [xMin, xMax] of shafts) {
      ctx.fillRect(
        xMin + HOLE_VISUAL_OFFSET,
        UPPER_EARTH_TOP,
        xMax - xMin + 1,
        TUNNEL_TOP - UPPER_EARTH_TOP,
      );
    }
  }

  // Jungle ground band — 15 px tall (y=96..110, asm kernels 5+6 combined).
  // Entire band is yellow (ColorTab[7]); the bog renderer below cuts the bog
  // color through where the PF2 pattern has bits off.
  ctx.fillStyle = tiaToRGB(ColorTab[7]);
  ctx.fillRect(0, GROUND_TOP, SCREENWIDTH, GROUND_BOTTOM - GROUND_TOP + 1);

  // Holes / pits / bogs — see drawBog() for the PF2-pattern details. We
  // render the bog ABOVE Harry too when he's sinking (yPosHarry past
  // JUNGLE_GROUND in a no-ladder scene), so the water/tar visibly covers
  // him as he goes under — same effect as the asm's CTRLPF playfield
  // priority during a no-ladder fall.
  drawBog(ctx, scene, s.frameCnt);

  // Underground: wall (8 px wide GRP1 sprite, pitfall.asm:1189) +
  // ladder rungs (4 px wide BALL via ENABL, pitfall.asm:1198).
  if (scene.hasLadder) {
    // Wall fills the tunnel cavity vertically. Sprite is 16 rows; clip the
    // last (partial) copy so bricks don't bleed into the lower-earth band.
    let wy = TUNNEL_TOP;
    while (wy <= TUNNEL_BOTTOM) {
      const remaining = TUNNEL_BOTTOM + 1 - wy;
      const rowsToShow = Math.min(Wall.length, remaining);
      drawSprite(
        ctx,
        {
          rows: Wall.slice(0, rowsToShow),
          colors: WallColor.slice(0, rowsToShow),
          name: "wall",
        },
        scene.wallX,
        wy,
        undefined,
        false,
        1,
      );
      wy += Wall.length;
    }

    // Ladder rungs — span the full underground area from upper earth bottom
    // down to the tunnel floor.
    const LADDER_X = 78;     // ladder spans x=78..81 → centers on Harry's body
    const LADDER_WIDTH = 4;
    const LADDER_TOP = UPPER_EARTH_TOP;
    const LADDER_BOTTOM = TUNNEL_BOTTOM;
    ctx.fillStyle = tiaToRGB(ColorTab[5]); // BROWN-2, matches ladder rail color
    for (let y = LADDER_TOP; y < LADDER_BOTTOM; y += 4) {
      ctx.fillRect(LADDER_X, y, LADDER_WIDTH, 2);
    }
  } else {
    // No-ladder scenes: a scorpion patrols the tunnel, chasing Harry's x.
    // Animation cycles via xPosScorpion parity (pitfall.asm:330).
    // Scorpion sprite is 16 tall; sits with its body at the tunnel floor.
    const scorpionRows = (s.xPosScorpion & 1) ? Scorpion1 : Scorpion0;
    drawSprite(
      ctx,
      { rows: scorpionRows, colors: ScorpionColor, name: "scorpion" },
      s.xPosScorpion,
      TUNNEL_BOTTOM - 15,
    );
  }

  // Ground-object y — the asm draws objects in stripes 5+6 (y=96..110),
  // i.e., starting at the top of the ground band. Sprite's visible top row
  // lands at y=96, so we draw the sprite at y=95 (top-padding row at y=95).
  // Ground-object y — the asm draws objects in stripes 5+6 (y=96..110).
  // Sprite's visible top row lands at y=GROUND_TOP (=96), so we draw the
  // sprite at GROUND_TOP-1 (top-padding row at y=95). Visible body at
  // y=96..109; bottom at GROUND_BOTTOM-1.
  const OBJECT_Y = GROUND_TOP - 1;  // 95

  // Render the ground object at its current xPosObject (rolling logs move).
  // Suppressed if it's a treasure that Harry has already collected.
  const isTreasureType = scene.objectType >= 8 && scene.objectType <= 11;
  const treasureGone = isTreasureType && s.collectedTreasures.has(scene.random);
  if (!treasureGone) {
    const obj = objectFor(scene.objectType, s.frameCnt);
    if (obj && obj.rows !== Nothing) {
      drawSprite(ctx, obj, s.xPosObject - 4, OBJECT_Y);
    }
  }

  // Crocodiles — sceneType 4 spawns 3 crocs across the swamp via the
  // ground-object slot (pitfall.asm:2090-2105 sets objPatPtr to Croco0/Croco1
  // and nusize1 to THREE_COPIES). Same y placement as other ground objects.
  if (scene.hasCrocodiles) {
    const jawsOpen = (s.frameCnt & 0x80) !== 0;
    const crocoRows = jawsOpen ? Croco1 : Croco0;
    for (const xc of [60, 76, 92]) {
      drawSprite(
        ctx,
        { rows: crocoRows, colors: CrocoColor, name: "croco" },
        xc,
        OBJECT_Y,
      );
    }
  }

  // Liana — only present on hazard scenes (LianaTab gate, pitfall.asm:2061).
  // A 1-px-wide line from the canopy anchor down to the swinging tip.
  if (scene.hasLiana) {
    const tipX = lianaTipX(s.lianaPosLo, s.lianaPosHi);
    const tipY = lianaTipY(s.lianaPosLo, s.lianaPosHi);
    ctx.strokeStyle = tiaToRGB(ColorTab[5]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(75 + 0.5, 16); // matches LIANA_ANCHOR_X in game.ts
    ctx.lineTo(tipX + 0.5, tipY + 0.5);
    ctx.stroke();
  }

  drawSprite(
    ctx,
    { rows: HarryFrames[s.patIdHarry] ?? HarryFrames[5], colors: RunColors, name: "harry" },
    s.xPosHarry,
    s.yPosHarry,
    undefined,
    s.reflectHarry,
  );

  // Sinking effect — when Harry is falling into a bog/water/quicksand
  // (no-ladder scene with yPos past the surface), redraw the bog ON TOP of
  // him so the surface visually covers his submerged body. This matches the
  // asm's CTRLPF playfield-priority behavior in those scenes.
  if (s.yPosHarry > JUNGLE_GROUND && !scene.hasLadder) {
    drawBog(ctx, scene, s.frameCnt);
  }

  // Treasure tally — 4 mini icons at the top-right of the HUD, one per
  // treasure type. Each shows the COUNT of that type Harry has collected
  // across all the scenes he's been through.
  const treasureCountByType = new Map<number, number>();
  for (const random of s.collectedTreasures) {
    const t = decodeScene(random).objectType;
    treasureCountByType.set(t, (treasureCountByType.get(t) ?? 0) + 1);
  }
  // Display in row order: money bag (8), silver (9), gold (10), ring (11).
  // Each tile is 8x8 (sprite) + 1 px gap. Rendered along the right side of
  // the HUD top row (y=0..7), with a small numeral after each.
  const tallyOrder: Array<{ type: number; sprite: Uint8Array; colors: Uint8Array; name: string }> = [
    { type: 8,  sprite: MoneyBag, colors: MoneyBagColor,  name: "bag"    },
    { type: 9,  sprite: Bar0,     colors: SilverBarColor, name: "silver" },
    { type: 10, sprite: Bar0,     colors: GoldBarColor,   name: "gold"   },
    { type: 11, sprite: Ring,     colors: RingColor,      name: "ring"   },
  ];
  // Two compact icons per row, two rows in the HUD area. Position on the
  // right half so they don't fight the centered score/timer.
  const TALLY_X = 120;
  for (let i = 0; i < tallyOrder.length; i++) {
    const slot = tallyOrder[i];
    const count = treasureCountByType.get(slot.type) ?? 0;
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = TALLY_X + col * 20;
    const y = row * 8;
    // 8x8 corner of the 16-row sprite — just take the top half for the icon
    const iconRows = slot.sprite.slice(0, 8);
    drawSprite(
      ctx,
      { rows: iconRows, colors: slot.colors, name: slot.name },
      x, y,
      count > 0 ? undefined : 0x06,  // dim grey when not yet collected
    );
    if (count > 0) {
      drawDigits(count.toString(), x + 10, y);
    }
  }

  // Game-over overlay — semitransparent dark veil + centered "00 00 00"
  // digit-sprite message indicating the run is finished.
  if (s.gameOver) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.fillRect(0, 0, SCREENWIDTH, SCREEN_H);
    // Draw a row of zero-digit sprites as a "GAME OVER" placeholder. (The
    // original ROM has no GAME OVER message — when the timer hits zero, it
    // just freezes; we add something visible since we don't render letters.)
    const msgY = SCREEN_H / 2 - 4;
    drawDigits("000000", (SCREENWIDTH - 6 * 8) / 2, msgY);
  }

  const hex = scene.random.toString(16).padStart(2, "0").toUpperCase();
  const bogInfo = hasShrinkingBog(scene.sceneType)
    ? ` · bog shrink=${bogShrink(s.frameCnt)}`
    : "";
  const scoreFmt = s.score.toString().padStart(6, "0");
  const gameOverText = s.gameOver ? " — GAME OVER (press fire to restart)" : "";
  info.innerHTML = `
    <div>SCORE: ${scoreFmt}  · treasures: ${s.collectedTreasures.size} · lives: ${s.lives}${gameOverText}</div>
    <div>random=$${hex} · scene=${scene.sceneType} · obj=${scene.objectType} · tree=${scene.treePat} · ladder=${scene.hasLadder ? "Y" : "N"} · wall=${scene.wallSide}${bogInfo}</div>
    <div>Harry: x=${s.xPosHarry} y=${s.yPosHarry} pat=${s.patIdHarry} reflect=${s.reflectHarry ? "Y" : "N"} · frame=${s.frameCnt}</div>
  `;
}

let state = initialState();

// NTSC ran at 60.00 Hz. Lock the game tick to that rate independent of the
// display's refresh, so high-refresh monitors don't make Harry run faster.
// requestAnimationFrame fires at the display rate; we tick the game only when
// at least one 16.67 ms slot has elapsed, catching up by running multiple
// ticks per frame if the page was backgrounded etc.
const TICK_HZ = 60;
const TICK_MS = 1000 / TICK_HZ;
const MAX_CATCHUP_TICKS = 5; // never run away if the tab was paused

let lastTime = performance.now();
let accumulator = 0;

function loop(now: number): void {
  const elapsed = now - lastTime;
  lastTime = now;
  accumulator += elapsed;

  let ticks = 0;
  while (accumulator >= TICK_MS && ticks < MAX_CATCHUP_TICKS) {
    const prev = state;
    state = tickFrame(state, getInput());

    // Sound triggers — detect state transitions and play SoundTab sequences.
    // Note: in a single tick, jump-start (jumpIndex=1) immediately runs the
    // jump-continuation (jumpIndex=2), so we never see jumpIndex===1 in
    // post-tick state. Detect "jump just started" by jumpIndex transition
    // from 0 to a small positive value.
    const startedJumping = prev.jumpIndex === 0 && state.jumpIndex > 0;
    const fellInHole = startedJumping && state.jumpIndex === JUMP_LEN;
    const regularJump = startedJumping && state.jumpIndex < JUMP_LEN;
    if (regularJump) playSound("jump");
    if (fellInHole)  playSound("falling");
    if (state.collectedTreasures.size > prev.collectedTreasures.size) {
      playSound("treasure");
    }
    if (state.lives < prev.lives) {
      playSound("dead");
    }
    if (!prev.atLiana && state.atLiana) {
      playSound("swing");      // Tarzan yell when grabbing the vine
    }

    accumulator -= TICK_MS;
    ticks += 1;
  }
  if (ticks >= MAX_CATCHUP_TICKS) accumulator = 0;

  render(state);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
