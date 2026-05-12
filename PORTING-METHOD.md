# Porting a retro ROM to JavaScript: a method

This document describes the process used to port Pitfall! (Atari 2600, 1982)
to a Vite/TypeScript/Canvas project. It's written so the same recipe applies
to other 6502/Z80/8086 ROMs of similar vintage — Donkey Kong, Adventure,
Tetris, Galaga, etc.

The goal is **a faithful reimplementation**, not emulation. We want a
JavaScript game that plays identically to the original — same rooms, same
hazards, same timing — but renders with modern Canvas/WebGL instead of
race-the-beam scanline kernels.

---

## When this method applies

✅ Single-screen or scrolling 2D action games from ~1978–1988.
✅ You have access to a commented disassembly (or you're willing to make one).
✅ Game logic is mostly tables + state machines + tight movement code.
✅ You want to learn how the game actually works, not just run it.

❌ 3D games. Use an emulator.
❌ Games whose magic is hardware-specific (e.g. C64 SID-driven audio art).
❌ "I just want to play it." Use an emulator (Stella, MAME, FCEUX).

---

## Phase 0: Get the disassembly

You need source you can read. Three tiers:

1. **Pre-commented disassembly** (best) — Thomas Jentzsch's Pitfall! disasm,
   Don Hodges' Pac-Man, the *Racing the Beam* annotated examples. These have
   labels and comments. Search GitHub and AtariAge first.
2. **Raw disassembly** — Run `distella` (2600), `da65` (6502), `z80dasm` (Z80),
   `nesticle` (NES) against the ROM. You get labels like `L0234`. Workable but
   slow. Spend a weekend labeling before you write code.
3. **No disassembly, just a binary** — Hardest. Use Ghidra or radare2. Only
   worth it if the game is unique and undocumented.

Skip ahead if you have tier 1. The rest of this doc assumes that.

---

## Phase 1: Triage — what to port vs. throw away

Read the disassembly's header comments and identify the **rendering kernel**
versus the **game logic**. On vintage hardware these are entangled, but for
your port they must be separated.

### Throw away

- **Anything that talks to display hardware.** On 2600: `WSYNC`, `HMOVE`,
  `RESPx`, `HMP0/1`, `NUSIZ`, `VDELP`, `CTRLPF`, `COLUBK`, `GRP0/1`, `PFx`,
  `ENABL/ENAMx`. On NES: PPU register writes. On arcade: blitter ops.
- **Cycle-counted timing loops** (`sleep 12; nop; nop`).
- **Memory-saving tricks**: variables shared across unrelated states,
  zero-page packing, table-overlap tricks. Don't preserve these.
- **Self-modifying code**. Just rewrite it cleanly.

### Keep

- **Data tables**: sprite bitmaps, color tables, level layouts, hazard
  positions, animation sequences, music data, sound effects.
- **LFSRs and PRNGs**: these define the game's world. Port them
  bit-for-bit.
- **State machines**: player movement, enemy AI, animation cycles.
- **Math**: collision boxes, jump curves, physics constants.
- **Constants**: screen dimensions, sprite sizes, speeds.

### The 80/20 rule

For Pitfall!, ~70% of the ROM by bytes was kernel code we threw away.
The actual game logic — LFSR, Harry's state machine, collision rules,
animation — fits in ~200 lines of TypeScript.

---

## Phase 2: Extract data

Pull all the data tables into a single module. **Don't transform yet — just
move them.**

### Sprite bitmaps

Vintage sprites are usually 8 pixels wide, N rows tall, with each row being
one byte (bit 7 = leftmost pixel). Encode as:

```ts
export const Harry0 = new Uint8Array([
  0b00000000, 0b00000000, 0b00110011, /* ...22 rows */
]);
```

**Watch the row ordering.** 2600 sprites are stored *bottom-up* because the
kernel decrements Y as it walks down the screen. NES sprites are top-down.
Document the convention in a comment, and reverse to top-down (`rows[0] = top
scanline`) at extract time so normal `for` loops work.

```ts
// Helper that takes asm-order (bottom-up) and returns top-down.
const T = (...rows: number[]) => new Uint8Array(rows.slice().reverse());
```

### Color tables

Many sprites have a per-scanline color table. Extract these in the same order
as the sprite. **Critical: check lengths.** It's common for the asm to have
a color table 1-2 bytes shorter than the sprite, with the kernel reading off
the end into adjacent memory. The "garbage" usually happens to be a sensible
color by coincidence of memory layout. Pad your color table to match the
sprite length.

```ts
// asm RunColTab is 21 bytes; the kernel reads byte 22 from SoundTab ($13).
// Pad to 22 so a JS array lookup doesn't return `undefined`.
export const RunColors = C(
  /* 21 entries */
  TIA.BROWN, // padding — matches "garbage" read in original ROM
);
```

This bit us hard with Pitfall! — produced a white-foot bug that took a
screenshot to diagnose.

### Playfield / background data

Many systems have a separate background graphics format with different
resolution from sprites. The 2600 playfield is 4× wider per bit than sprite
data. NES has 16×16 tile cells.

Encode these too, and provide a separate render path. Don't reuse your
sprite renderer — it'll look wrong.

```ts
drawSprite(ctx, sprite, x, y, color, reflect, /* pixelWidth */ 4);
```

### Constants and enums

Pull every named constant into your data module: screen width, sprite
heights, movement speeds, animation rates, position thresholds. Use the same
names as the asm so you can grep across both.

```ts
export const SCREENWIDTH = 160;
export const HARRY_H = 22;
export const JUMP_LEN = 32;
export const XMIN_HARRY = 8;
export const XMAX_HARRY = 148;
```

### Lookup tables

Game logic often pivots through small tables: `CrocoTab` (which scenes have
crocodiles), `JumpTab` (per-frame jump y-offset), `HoleBoundsTab` (collision
boxes per scene type). Port them verbatim — these are the game.

### Verification: render the sprites

Stop and verify. Write a 50-line main.ts that draws Harry, the wall, a log,
and a money bag on a canvas. **Check the output against a screenshot or
YouTube clip of the original game.** If the wall is striped or Harry's foot
is white, fix it *now* — every bug compounds from here.

---

## Phase 3: Port pure logic

Logic with no rendering side effects ports cleanly. The pattern:

1. Find the subroutine in the asm.
2. Translate to a JS function with the same name.
3. Write unit tests / a self-test that runs at startup.

### LFSRs and procedural generators

If the game has a PRNG, this is the first thing to port. It usually defines
the entire world (room order, enemy placement). Get this *exactly* right and
your game will be deterministically identical to the original.

```ts
// pitfall.asm:2192-2208 — "random' = (random>>1) | ((b0^b4^b5^b6)<<7)"
export function leftRandom(r: number): number {
  const fb = ((r >> 4) ^ (r >> 5) ^ (r >> 6) ^ r) & 1;
  return ((r >>> 1) | (fb << 7)) & 0xff;
}
```

**Always test:**

- Cycle length (e.g. 255 for an 8-bit LFSR with one fixed point at 0).
- Inverse property if the game has bidirectional scrolling.
- Specific seed → specific output, matching a known starting state.

```ts
function runSelfTest() {
  console.assert(fullCycle().length === 255);
  console.assert(verifyInverses());
  const s = decodeScene(0xc4);
  console.assert(s.sceneType === 0 && s.objectType === 4);
}
```

### State decoders

When game state is packed into a single byte (sprite frame, scene type,
direction flag), write a `decode(byte) → StructuredState` function that
unpacks it into named fields. Hide the bit twiddling.

```ts
export function decodeScene(random: number) {
  return {
    objectType: random & 0b111,
    sceneType:  (random >> 3) & 0b111,
    treePat:    (random >> 6) & 0b11,
    hasLadder:  ((random >> 3) & 0b111) <= 1,
    // ...
  };
}
```

### Movement and animation

Look for the frame-update routine (often named "MoveHarry", "UpdateMario",
etc.) and find:

- **Movement gate**: how often does the sprite move? Pitfall! moves Harry
  every 2 frames; gate on `frameCnt & 1 === 0`.
- **Animation gate**: how often does the sprite frame change? Every 4 frames
  for Harry; gate on `frameCnt & 3 === 0`.
- **Frame cycle**: which patterns? In what order? Pitfall! cycles `4→3→2→1→0`
  then resets to 4. The asm uses `dec` so it counts backward.

```ts
const phase = frameCnt & 0b11;
const movementFrame  = (phase & 1) === 0;
const animationFrame = phase === 0;
```

---

## Phase 4: Game loop

Once data extraction and logic porting are solid, wire them together.

### Structure

Use three layers:

```
input.ts    — keyboard/gamepad → Input snapshot
game.ts     — pure tickFrame(state, input) → state
main.ts     — requestAnimationFrame + Canvas rendering
```

`game.ts` must have **no DOM/Canvas references**. This makes it testable and
deterministic — you can feed in a recorded input sequence and verify exact
state at frame N.

### tickFrame signature

```ts
export interface GameState { /* ... */ }
export interface Input     { left, right, up, down, fire }

export function tickFrame(state: GameState, input: Input): GameState {
  // Return next state. Never mutate `state`.
}
```

### rAF loop

```ts
let state = initialState();
function loop() {
  state = tickFrame(state, getInput());
  render(state);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
```

`requestAnimationFrame` runs at ~60Hz, which happens to match NTSC. PAL games
ran at 50Hz; if you're porting a PAL ROM you may want a fixed-step
accumulator.

### Verification: walk through the world

Start with just movement. Hold right; verify the scene changes when Harry
crosses the right edge, and the LFSR advances. Hold left; verify it
backtracks through the same scenes. **This is the most important checkpoint
in the entire port** — if scenes don't match the original, every downstream
feature will be subtly wrong.

---

## Phase 5: Iterate features

Add features one at a time, with a verification step after each:

| Feature | Verification |
|---|---|
| Jumping | Press fire on flat ground, Harry arcs and lands at the same x |
| Hole collision | Walk into a hole on the surface, Harry falls |
| Ladder | Press down at hole / up at ground, climb works both directions |
| Liana swing | Up to grab, fire to release, Harry follows the vine arc |
| Hazard animation | Fire flickers, cobra sways, crocodile jaws open/close |
| Score | Display digit sprites at top |
| Timer | Counts down in real time |
| Sound | At least the jump SFX |

Per feature: re-read the relevant asm subroutine, port the state additions,
add to `tickFrame`, render in `main.ts`. Don't try to do two at once.

---

## Common traps

These bit us in the Pitfall! port. Watch for them.

### Sprite row direction

2600/NES/SMS sprites are commonly stored bottom-up so the kernel can
decrement an index register. JS rendering wants top-down. Pick a convention
in your extraction step and apply it consistently to sprites AND their color
tables. Misalignment is silent — colors look "almost right".

### Off-end table reads

The asm's color/animation tables are often 1-2 bytes shorter than the sprite
that uses them. The kernel reads past the end into whatever happens to be in
the next ROM byte. Sometimes harmless, sometimes ugly. Always pad to match,
and document the padding choice.

### Playfield vs. sprite resolution

Playfield/background graphics often have a different pixel scale than
sprites. 2600 PF = 4 px/bit, sprites = 1 px/bit. NES tiles are 8×8 cells;
sprites are 8×8 or 8×16. Don't reuse the sprite renderer for tiles.

### Shared variables

Memory-tight ROMs reuse variables for unrelated purposes. Pitfall! uses
`xPosScorpion` to store the wall position when the scene has a ladder. Don't
preserve these overloads in your JS — give each concept its own field.
Memory is free now.

### Magic constants in the asm

`#$60`, `#15`, `#21`, `#$ff`. Many of these are documented in the comments,
but some are derived: `SCREENWIDTH/2-4`, `HARRY_H-1`. Translate to named
constants in your TS module.

### Animation counters that count down

6502 `dec` is one byte shorter than `inc`, so vintage programmers
preferentially count down. Your TS port can count either direction, but
match the asm so you can grep across both. Watch for underflow handling
(asm uses `bpl` after `dec` to wrap; JS needs `if (n < 0) n = max`).

### Coordinate systems

The original screen is the source of truth. Keep `state.xPosHarry` in
**original device pixels** (0..160 for 2600), and scale only at render time.
Mixing scaled coordinates with raw constants leads to off-by-N pain.

---

## Verification strategy

After each phase, run these checks. If they pass, move on.

1. **Phase 2 (data):** Render every sprite to the canvas in a grid. Compare
   colors to a screenshot of the original game.
2. **Phase 3 (logic):** For each pure function, write at least one input →
   output assertion that's stable across porting decisions. LFSR: cycle
   length. State decoder: known seed → known fields. Jump table: y-offset
   sums to zero across a full jump.
3. **Phase 4 (loop):** Walk through the first 10 rooms with right-arrow.
   Compare each one's hazard layout to a YouTube playthrough of the
   original. They should match exactly.
4. **Per feature:** Define a verification *before* you write the code.
   "Press fire on flat ground, Harry arcs and lands at the same x" is a
   testable claim.

---

## Tooling notes

- **Vite + TypeScript** — fast HMR, no build config. Vanilla template; no
  React/Vue. Canvas 2D is fine for 8-bit-style games. Skip Phaser unless you
  need its built-in physics.
- **No emojis in code.** They look modern but won't help future-you grep.
- **One file per concern.** Don't merge sprites and game logic.
- **Source-of-truth comments.** Cite the original asm line in every ported
  function: `// pitfall.asm:1900-1964`. Lets you re-check decisions when the
  port diverges.

---

## Reproducing this for a new ROM

1. Find a commented disassembly. Skim the header comments to understand the
   rendering pipeline.
2. Scaffold a Vite vanilla-ts project.
3. Extract sprite/color/pattern data → `src/<game>-sprites.ts`.
4. Render a static test scene; verify pixels match a screenshot.
5. Port the PRNG / scene generator (if applicable) → `src/<game>-world.ts`.
   Write a self-test.
6. Port `GameState` + `tickFrame(state, input)` → `src/game.ts`.
7. Add keyboard input → `src/input.ts`.
8. Wire rAF loop in `main.ts`. Verify scene transitions.
9. Add features one at a time with explicit verification.

At every step, **prefer faithfulness to the original over your sense of how
it should work.** The asm is the spec.
