// Hole / pit / crocodile collision + quicksand animation.
// Ports of pitfall.asm:347-401 (quicksand sizing) and :1376-1426 (hole collision).

import { HoleBoundsTab, QuickSandTab, QuickSandSize, SceneId, TIA } from "./pitfall-sprites";
import type { Scene } from "./lfsr";

const CROCO_SCENE = 4;
const FIRST_QUICKSAND_SCENE = 5; // scenes 5/6/7 are the shrinking-bog variants

/**
 * True if the scene's bog should shrink/grow over time (the "Pitfall! bog").
 * Only scenes 5/6/7 animate. Static tar pit (2), swamp (3), and croco swamp (4)
 * keep the full pit hitbox.
 *
 * pitfall.asm:355 — `bpl .noQuickSand` skips when GroundTypeTab byte is positive.
 * In the ROM, GroundTypeTab[5..7] = $80 (sign bit set); all others are positive.
 */
export function hasShrinkingBog(sceneType: number): boolean {
  return sceneType >= FIRST_QUICKSAND_SCENE;
}

/**
 * How many pixels the bog has shrunk inward on each side this frame.
 * 0 = full size (most dangerous), larger = narrower danger zone.
 * Returns ~64 when the bog is "closed" (passable).
 *
 * pitfall.asm:362-383. The original LUT reads off the end of QuickSandSize
 * (only 5 entries) into adjacent ROM data on certain phases of the cycle;
 * that "garbage" read happens to be a huge value that effectively closes the
 * bog. We model it explicitly as 64 — large enough that hitbox math goes
 * empty for the standard TAR_PIT bounds [44, 107].
 */
export function bogShrink(frameCnt: number): number {
  const quarter = (frameCnt >> 6) & 0x03;
  const phase = (frameCnt >> 2) & 0x0f;
  const mask = QuickSandTab[quarter + 2] ?? 0;
  const xor = QuickSandTab[quarter];
  const index = (phase & mask) ^ xor;
  return index < QuickSandSize.length ? QuickSandSize[index] : 64;
}

/**
 * The bog's visible color this frame. Per the asm, blue swamps (sceneTypes
 * 3, 4, 7) stay blue; everything else uses the tar-pit black.
 * pitfall.asm:348-352
 */
export function bogColor(sceneType: number): number {
  const blueSwamp = sceneType === 3 || sceneType === 4 || sceneType === 7;
  return blueSwamp ? TIA.BLUE : TIA.BLACK;
}

/**
 * For croco scenes, the jaws open and close based on bit 7 of frameCnt
 * (toggles roughly every 128 frames ≈ 2 seconds). When open, bounds use the
 * "open jaws" table; when closed, "closed jaws" — and the safe gap shifts so
 * Harry must time his run.
 *
 * Returns the sceneType to use for bounds lookup (NOT necessarily the scene's
 * actual sceneType).
 */
function boundsSceneFor(scene: Scene, frameCnt: number): number {
  // Crocodile scene: alternate between bounds [4] (open) and bounds [3] (closed)
  if (scene.sceneType === CROCO_SCENE) {
    const jawsOpen = (frameCnt & 0x80) === 0;
    return jawsOpen ? 4 : 3;
  }
  // Pit / swamp / treasure / quicksand variants fall back to the pit table.
  // pitfall.asm:1392-1394 — "limit scene type" to HOLE3_SCENE+1 (= 2)
  if (scene.sceneType >= SceneId.TAR_PIT) {
    return SceneId.TAR_PIT;
  }
  return scene.sceneType;
}

/**
 * Returns true if Harry's xPosHarry is inside a hole/pit/jaws on the jungle
 * ground for this scene + frame. Only valid when yPosHarry === JUNGLE_GROUND
 * and Harry is not on a ladder.
 *
 * For quicksand scenes (5/6/7) each bound is contracted inward by
 * `bogShrink(frameCnt)` pixels, making the danger zone breathe.
 *
 * Matches the asm exactly (pitfall.asm:1402-1419) — collision uses xPosHarry
 * directly against HoleBoundsTab. The visual hole is rendered at +4 pixels
 * relative to these collision bounds (the PF rendering offset), so by the
 * time Harry's sprite (8 px) covers ~5 px of the visible hole, the collision
 * fires — symmetric from both directions.
 */
export function inHole(scene: Scene, xPosHarry: number, frameCnt: number): boolean {
  const boundsScene = boundsSceneFor(scene, frameCnt);
  const bounds = HoleBoundsTab[boundsScene];
  if (!bounds) return false;

  const shrink = hasShrinkingBog(scene.sceneType) ? bogShrink(frameCnt) : 0;

  for (const [xMin, xMax] of bounds) {
    const lo = xMin + shrink;
    const hi = xMax - shrink;
    if (lo >= hi) continue; // bog fully closed — safe
    if (xPosHarry > lo && xPosHarry <= hi) return true;
  }
  return false;
}

/**
 * Returns the visible bog rectangles for this scene + frame, after applying
 * the shrink animation. Use this for rendering — the same math the collision
 * uses, so they agree exactly.
 */
export function visibleBogs(scene: Scene, frameCnt: number): Array<[number, number]> {
  const boundsScene = boundsSceneFor(scene, frameCnt);
  const bounds = HoleBoundsTab[boundsScene];
  if (!bounds) return [];

  const shrink = hasShrinkingBog(scene.sceneType) ? bogShrink(frameCnt) : 0;
  const out: Array<[number, number]> = [];
  for (const [xMin, xMax] of bounds) {
    const lo = xMin + shrink;
    const hi = xMax - shrink;
    if (lo < hi) out.push([lo, hi]);
  }
  return out;
}
