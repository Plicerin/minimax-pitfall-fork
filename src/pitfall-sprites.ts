// Pitfall! sprite & pattern data extracted from Thomas Jentzsch's
// commented disassembly (pitfall.asm, 09.10.2001). Original game
// (c) 1982 Activision, designed by David Crane.
//
// Conventions:
// - Each sprite row is one byte; bit 7 = leftmost pixel, bit 0 = rightmost.
//   Sprites are 8 px wide. To render a row, shift/mask each bit.
// - Rows are stored TOP-DOWN here (rows[0] is the top scanline).
//   In the original ROM they are bottom-up because the TIA kernel
//   decrements Y as it walks down the screen; we have reversed them
//   so that idiomatic for-loops draw correctly.
// - Color tables follow the same top-down ordering, paired index-for-index
//   with the sprite they color.
// - Color values are raw Atari 2600 TIA codes (NTSC unless noted).
//   Use TIA_PALETTE_NTSC to convert to RGB.

// ─────────────────────────────────────────────────────────────────────────────
// TIA color codes (NTSC) used by the game — from pitfall.asm:71-94
// ─────────────────────────────────────────────────────────────────────────────

export const TIA = {
  BROWN: 0x12,
  YELLOW: 0x1e,
  ORANGE: 0x3e,
  RED: 0x48,
  GREEN: 0xd6,
  BLUE: 0xa4,
  YELLOW_GREEN: 0xc8,
  PINK: 0x4a,
  BLACK: 0x00,
  GREY: 0x06,
  WHITE: 0x0e,
  DARK_GREEN: 0xd6 - 0x04,   // GREEN - 4 = 0xd2
  DARK_RED: 0x48 - 0x06,     // RED   - 6 = 0x42
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// TIA NTSC palette (luminance hi-nibble × hue lo-nibble → RGB).
// 128-entry table; value = (hue << 4) | luma. Standard "Stella" palette.
// ─────────────────────────────────────────────────────────────────────────────

// Compact NTSC palette (Stella standard). 256 entries, but only even codes
// matter (lo bit unused on real TIA). Keep as #RRGGBB strings for clarity.
export const TIA_PALETTE_NTSC: readonly string[] = [
  // 0x0x — greyscale
  "#000000","#000000","#404040","#404040","#6c6c6c","#6c6c6c","#909090","#909090",
  "#b0b0b0","#b0b0b0","#c8c8c8","#c8c8c8","#dcdcdc","#dcdcdc","#ececec","#ececec",
  // 0x1x — gold
  "#444400","#444400","#646410","#646410","#848424","#848424","#a0a034","#a0a034",
  "#b8b840","#b8b840","#d0d050","#d0d050","#e8e85c","#e8e85c","#fcfc68","#fcfc68",
  // 0x2x — orange
  "#702800","#702800","#844414","#844414","#985c28","#985c28","#ac783c","#ac783c",
  "#bc8c4c","#bc8c4c","#cca05c","#cca05c","#dcb468","#dcb468","#ecc878","#ecc878",
  // 0x3x — bright orange
  "#841800","#841800","#983418","#983418","#ac5030","#ac5030","#c06848","#c06848",
  "#d0805c","#d0805c","#e09470","#e09470","#eca880","#eca880","#fcbc94","#fcbc94",
  // 0x4x — pink/red
  "#880000","#880000","#9c2020","#9c2020","#b03c3c","#b03c3c","#c05858","#c05858",
  "#d07070","#d07070","#e08888","#e08888","#eca0a0","#eca0a0","#fcb4b4","#fcb4b4",
  // 0x5x — purple
  "#78005c","#78005c","#8c2074","#8c2074","#a03c88","#a03c88","#b0589c","#b0589c",
  "#c070b0","#c070b0","#d084c0","#d084c0","#dc9cd0","#dc9cd0","#ecb0e0","#ecb0e0",
  // 0x6x — purple/blue
  "#480078","#480078","#602090","#602090","#783ca4","#783ca4","#8c58b8","#8c58b8",
  "#a070cc","#a070cc","#b484dc","#b484dc","#c49cec","#c49cec","#d4b0fc","#d4b0fc",
  // 0x7x — blue1
  "#140084","#140084","#302898","#302898","#4c44ac","#4c44ac","#6460c0","#6460c0",
  "#7c78d0","#7c78d0","#9090e0","#9090e0","#a4a4ec","#a4a4ec","#b8b8fc","#b8b8fc",
  // 0x8x — blue2
  "#000088","#000088","#1c209c","#1c209c","#3840b0","#3840b0","#505cc0","#505cc0",
  "#6874d0","#6874d0","#7c8ce0","#7c8ce0","#90a4ec","#90a4ec","#a4b8fc","#a4b8fc",
  // 0x9x — light blue
  "#00187c","#00187c","#1c3890","#1c3890","#3854a8","#3854a8","#5070bc","#5070bc",
  "#6888cc","#6888cc","#7c9cdc","#7c9cdc","#90b4ec","#90b4ec","#a4c8fc","#a4c8fc",
  // 0xax — turquoise
  "#002c5c","#002c5c","#1c4c78","#1c4c78","#386890","#386890","#5084ac","#5084ac",
  "#689cc0","#689cc0","#7cb4d4","#7cb4d4","#90cce8","#90cce8","#a4e0fc","#a4e0fc",
  // 0xbx — green-blue
  "#003c2c","#003c2c","#1c5c48","#1c5c48","#387c64","#387c64","#509c80","#509c80",
  "#68b494","#68b494","#7cd0ac","#7cd0ac","#90e4c0","#90e4c0","#a4fcd4","#a4fcd4",
  // 0xcx — green
  "#003c00","#003c00","#205c20","#205c20","#407c40","#407c40","#5c9c5c","#5c9c5c",
  "#74b474","#74b474","#8cd08c","#8cd08c","#a4e4a4","#a4e4a4","#b8fcb8","#b8fcb8",
  // 0xdx — yellow-green
  "#143800","#143800","#345c1c","#345c1c","#507c38","#507c38","#6c9850","#6c9850",
  "#84b468","#84b468","#9ccc7c","#9ccc7c","#b4e490","#b4e490","#c8fca4","#c8fca4",
  // 0xex — orange-green
  "#2c3000","#2c3000","#4c501c","#4c501c","#687034","#687034","#848c4c","#848c4c",
  "#9ca864","#9ca864","#b4c078","#b4c078","#ccd488","#ccd488","#e0ec9c","#e0ec9c",
  // 0xfx — light orange
  "#442800","#442800","#644818","#644818","#846830","#846830","#a08444","#a08444",
  "#b89c58","#b89c58","#d0b46c","#d0b46c","#e8cc7c","#e8cc7c","#fce08c","#fce08c",
];

export function tiaToRGB(code: number): string {
  return TIA_PALETTE_NTSC[code & 0xff] ?? "#ff00ff";
}

// ─────────────────────────────────────────────────────────────────────────────
// Sprite type — 8-pixel-wide bitmap with optional per-row colors.
// rows[0] = top scanline; rows[rows.length-1] = bottom scanline.
// ─────────────────────────────────────────────────────────────────────────────

export interface Sprite {
  /** Rows top-down. Each byte: bit 7 = leftmost pixel. 8 px wide. */
  rows: Uint8Array;
  /** Optional per-row TIA color, parallel to rows. */
  colors?: Uint8Array;
  /** Sprite name from disassembly. */
  name: string;
}

const T = (...rows: number[]): Uint8Array =>
  new Uint8Array(rows.slice().reverse()); // asm = bottom-up; we store top-down

const C = (...colors: number[]): Uint8Array =>
  new Uint8Array(colors.slice().reverse());

// ─────────────────────────────────────────────────────────────────────────────
// Harry — 9 animation frames, 22 rows each (HARRY_H = 22)
// pitfall.asm:2253-2459
// ─────────────────────────────────────────────────────────────────────────────

export const Harry0 = T(
  0b00000000, 0b00000000, 0b00000000, 0b00000000, 0b00000000,
  0b00110011, 0b01110010, 0b11011010, 0b00011110, 0b00011100,
  0b00011000, 0b01011000, 0b01011000, 0b01111100, 0b00111110,
  0b00011010, 0b00011000, 0b00010000, 0b00011000, 0b00011000,
  0b00011000, 0b00000000,
);

export const Harry1 = T(
  0b00000000, 0b10000000, 0b10000000, 0b11000011, 0b01100010,
  0b01100010, 0b00110110, 0b00111110, 0b00011100, 0b00011000,
  0b00011000, 0b00111100, 0b00111110, 0b00111010, 0b00111000,
  0b00011000, 0b00011000, 0b00010000, 0b00011000, 0b00011000,
  0b00011000, 0b00000000,
);

export const Harry2 = T(
  0b00010000, 0b00100000, 0b00100010, 0b00100100, 0b00110100,
  0b00110010, 0b00010110, 0b00011110, 0b00011100, 0b00011000,
  0b00011000, 0b00011100, 0b00011100, 0b00011000, 0b00011000,
  0b00011000, 0b00011000, 0b00010000, 0b00011000, 0b00011000,
  0b00011000, 0b00000000,
);

export const Harry3 = T(
  0b00001100, 0b00001000, 0b00101000, 0b00101000, 0b00111110,
  0b00001010, 0b00001110, 0b00011100, 0b00011000, 0b00011000,
  0b00011100, 0b00011100, 0b00011000, 0b00011000, 0b00011000,
  0b00011000, 0b00011000, 0b00010000, 0b00011000, 0b00011000,
  0b00011000, 0b00000000,
);

export const Harry4 = T(
  0b00000000, 0b00000010, 0b01000011, 0b01000100, 0b01110100,
  0b00010100, 0b00011100, 0b00011100, 0b00011000, 0b00011000,
  0b00011000, 0b00111100, 0b00111110, 0b00111010, 0b00111000,
  0b00011000, 0b00011000, 0b00010000, 0b00011000, 0b00011000,
  0b00011000, 0b00000000,
);

export const Harry5 = T(
  0b00011000, 0b00010000, 0b00011100, 0b00011000, 0b00011000,
  0b00011000, 0b00011000, 0b00011000, 0b00011000, 0b00011000,
  0b00011000, 0b00011000, 0b00011100, 0b00011110, 0b00011010,
  0b00011000, 0b00011000, 0b00010000, 0b00011000, 0b00011000,
  0b00011000, 0b00000000,
);

// Harry climbing (frames 6 and 7 sometimes labeled differently)
export const Harry6 = T(
  0b00000000, 0b00000000, 0b00000000, 0b00000000, 0b00000000,
  0b00000000, 0b01100011, 0b11110010, 0b11110110, 0b11011100,
  0b11000000, 0b11000000, 0b11000000, 0b11000000, 0b11000000,
  0b11110000, 0b11010000, 0b10010000, 0b11010000, 0b11010000,
  0b11000000, 0b00000000,
);

export const Harry7 = T(
  0b00110000, 0b00010000, 0b00010000, 0b00010000, 0b00010110,
  0b00010100, 0b00010100, 0b00010110, 0b00010010, 0b00010110,
  0b00011110, 0b00011100, 0b00011000, 0b00111000, 0b00111000,
  0b00111100, 0b00011110, 0b00011010, 0b00000010, 0b00011000,
  0b00011000, 0b00011000,
);

export const Harry8 = T(
  0b00001100, 0b00001000, 0b00001000, 0b00001000, 0b01101000,
  0b00101000, 0b00101000, 0b01101000, 0b01001000, 0b01101000,
  0b01111000, 0b00111000, 0b00011000, 0b00011100, 0b00011100,
  0b00111100, 0b01111000, 0b01011000, 0b01000000, 0b00011000,
  0b00011000,
);

export const HarryFrames = [
  Harry0, Harry1, Harry2, Harry3, Harry4, Harry5, Harry6, Harry7, Harry8,
];

// Per-row colors when running (RunColTab) and climbing (ClimbColTab)
// pitfall.asm:2539-2584. Stored bottom-up in asm; we reverse to top-down.
//
// RunColTab in the original ROM is only 21 bytes; the kernel reads one byte
// past the end (lands in SoundTab, value $13 ≈ dark gold) for the topmost
// scanline of running Harry. We pad to 22 entries with BROWN here so the
// hair colors correctly when the asm "off-by-one" would otherwise be visible.
export const RunColors = C(
  TIA.DARK_GREEN, TIA.DARK_GREEN, TIA.DARK_GREEN, TIA.DARK_GREEN,
  TIA.DARK_GREEN, TIA.DARK_GREEN, TIA.DARK_GREEN, TIA.DARK_GREEN,
  TIA.DARK_GREEN, TIA.DARK_GREEN,
  TIA.YELLOW_GREEN, TIA.YELLOW_GREEN, TIA.YELLOW_GREEN, TIA.YELLOW_GREEN,
  TIA.YELLOW_GREEN, TIA.YELLOW_GREEN, TIA.YELLOW_GREEN,
  TIA.PINK, TIA.PINK, TIA.PINK,
  TIA.BROWN,
  TIA.BROWN, // padding — asm offset 21 (was read as garbage in the ROM)
);

export const ClimbColors = C(
  TIA.DARK_GREEN, TIA.DARK_GREEN, TIA.DARK_GREEN, TIA.DARK_GREEN,
  TIA.DARK_GREEN, TIA.DARK_GREEN, TIA.DARK_GREEN, TIA.DARK_GREEN,
  TIA.DARK_GREEN, TIA.DARK_GREEN, TIA.DARK_GREEN, TIA.DARK_GREEN,
  TIA.YELLOW_GREEN, TIA.YELLOW_GREEN, TIA.YELLOW_GREEN, TIA.YELLOW_GREEN,
  TIA.YELLOW_GREEN, TIA.YELLOW_GREEN,
  TIA.PINK, TIA.PINK, TIA.PINK,
  TIA.BROWN,
);

// ─────────────────────────────────────────────────────────────────────────────
// Ground objects — all 16 rows tall (OBJECT_H = 16)
// pitfall.asm:2656-2928
// ─────────────────────────────────────────────────────────────────────────────

export const Log0 = T(
  0b00000000, 0b00011000, 0b00100100, 0b01011010, 0b01011010,
  0b01011010, 0b01100110, 0b01111110, 0b01011110, 0b01110110,
  0b01111110, 0b01011110, 0b01110110, 0b00111100, 0b00011000,
  0b00000000,
);

export const Log1 = T(
  0b00000000, 0b00011000, 0b00100100, 0b01011010, 0b01011010,
  0b01011010, 0b01100110, 0b01111110, 0b01111010, 0b01101110,
  0b01111110, 0b01111010, 0b01101110, 0b00111100, 0b00011000,
  0b00000000,
);

export const Fire0 = T(
  0b00000000, 0b11000011, 0b11100111, 0b01111110, 0b00111100,
  0b00011000, 0b00111100, 0b01111100, 0b01111100, 0b01111000,
  0b00111000, 0b00111000, 0b00110000, 0b00110000, 0b00010000,
  0b00010000,
);

export const Fire1 = T(
  0b00000000, 0b11000011, 0b11100111, 0b01111110, 0b00111100,
  0b00011000, 0b00111100, 0b00111110, 0b00111110, 0b00011110,
  0b00011100, 0b00011100, 0b00001100, 0b00001100, 0b00001000,
  0b00001000,
);

export const Cobra0 = T(
  0b00000000, 0b11111110, 0b11111001, 0b11111001, 0b11111001,
  0b11111001, 0b01100000, 0b00010000, 0b00001000, 0b00001100,
  0b00001100, 0b00001000, 0b00111000, 0b00110000, 0b01000000,
  0b00000000,
);

export const Cobra1 = T(
  0b00000000, 0b11111110, 0b11111001, 0b11111001, 0b11111010,
  0b11111010, 0b01100000, 0b00010000, 0b00001000, 0b00001100,
  0b00001100, 0b00001000, 0b00111000, 0b00110000, 0b10000000,
  0b00000000,
);

export const Croco0 = T(
  0b00000000, 0b00000000, 0b00000000, 0b00000000, 0b00000000,
  0b11111111, 0b10101011, 0b00000011, 0b00000011, 0b00001011,
  0b00101110, 0b10111010, 0b11100000, 0b10000000, 0b00000000,
  0b00000000,
);

export const Croco1 = T(
  0b00000000, 0b00000000, 0b00000000, 0b00000000, 0b00000000,
  0b11111111, 0b10101011, 0b01010101, 0b11111111, 0b00000110,
  0b00000100, 0b00000000, 0b00000000, 0b00000000, 0b00000000,
  0b00000000,
);

export const MoneyBag = T(
  0b00000000, 0b00111110, 0b01110111, 0b01110111, 0b01100011,
  0b01111011, 0b01100011, 0b01101111, 0b01100011, 0b00110110,
  0b00110110, 0b00011100, 0b00001000, 0b00011100, 0b00110110,
  0b00000000,
);

export const Scorpion0 = T(
  0b10000101, 0b00110010, 0b00111101, 0b01111000, 0b11111000,
  0b11000110, 0b10000010, 0b10010000, 0b10001000, 0b11011000,
  0b01110000, 0b00000000, 0b00000000, 0b00000000, 0b00000000,
  0b00000000,
);

export const Scorpion1 = T(
  0b01001001, 0b00110011, 0b00111100, 0b01111000, 0b11111010,
  0b11000100, 0b10010010, 0b10001000, 0b11011000, 0b01110000,
  0b00000000, 0b00000000, 0b00000000, 0b00000000, 0b00000000,
  0b00000000,
);

export const Wall = T(
  0b11111110, 0b10111010, 0b10111010, 0b10111010, 0b11111110,
  0b11101110, 0b11101110, 0b11101110, 0b11111110, 0b10111010,
  0b10111010, 0b10111010, 0b11111110, 0b11101110, 0b11101110,
  0b11101110,
);

export const Bar0 = T(
  0b00000000, 0b11111000, 0b11111100, 0b11111110, 0b11111110,
  0b01111110, 0b00111110, 0b00000000, 0b00010000, 0b00000000,
  0b01010100, 0b00000000, 0b10010010, 0b00000000, 0b00010000,
  0b00000000,
);

export const Bar1 = T(
  0b00000000, 0b11111000, 0b11111100, 0b11111110, 0b11111110,
  0b01111110, 0b00111110, 0b00000000, 0b00000000, 0b00101000,
  0b00000000, 0b01010100, 0b00000000, 0b00010000, 0b00000000,
  0b00000000,
);

export const Ring = T(
  0b00000000, 0b00000000, 0b00111000, 0b01101100, 0b01000100,
  0b01000100, 0b01000100, 0b01101100, 0b00111000, 0b00010000,
  0b00111000, 0b01111100, 0b00111000, 0b00000000, 0b00000000,
  0b00000000,
);

export const Nothing = T(
  0,0,0,0,0, 0,0,0,0,0, 0,0,0,0,0, 0,
);

// Ground-object color tables (16 entries each — pitfall.asm:2961-2978)
export const LogColor = C(
  TIA.BROWN, TIA.BROWN, TIA.BROWN, TIA.BROWN, TIA.BROWN, TIA.BROWN, TIA.BROWN, TIA.BROWN,
  TIA.BROWN, TIA.BROWN, TIA.BROWN, TIA.BROWN, TIA.BROWN, TIA.BROWN, TIA.BROWN, TIA.BROWN,
);

export const FireColor = C(
  TIA.BROWN - 2, TIA.BROWN - 2, TIA.BROWN - 2, TIA.BROWN - 2, TIA.BROWN - 2,
  TIA.ORANGE, TIA.ORANGE, TIA.ORANGE,
  0x2e, 0x2e, 0x2e, 0x2e, 0x2e, 0x2e, 0x2e, 0x2e,
);

export const CobraColor = C(
  TIA.BLACK, TIA.BLACK, TIA.GREY - 2, TIA.BLACK, TIA.GREY - 2, TIA.BLACK, TIA.BLACK, TIA.BLACK,
  TIA.BLACK, TIA.BLACK, TIA.BLACK, TIA.BLACK, TIA.BLACK, TIA.BLACK, TIA.DARK_RED, TIA.DARK_RED,
);

export const CrocoColor = C(
  ...new Array(16).fill(TIA.DARK_GREEN - 2),
);

export const MoneyBagColor = C(
  TIA.GREY - 2, TIA.GREY - 2, TIA.GREY - 2, TIA.GREY - 2, TIA.GREY - 2, TIA.GREY - 2, TIA.GREY - 2, TIA.GREY - 2,
  TIA.GREY - 2, TIA.GREY - 2, TIA.GREY - 2, TIA.GREY - 2, TIA.BROWN, TIA.GREY - 2, TIA.GREY - 2, TIA.GREY - 2,
);

export const ScorpionColor = C(
  ...new Array(16).fill(TIA.WHITE),
);

// WallColor is 14 entries in the asm but Wall is 16 rows — the kernel reads
// the last 2 bytes from the next table (RingColor = DARK_RED, DARK_RED).
// We pad to 16 to keep alignment after reversal.
export const WallColor = C(
  TIA.GREY, TIA.DARK_RED, TIA.DARK_RED, TIA.DARK_RED, TIA.GREY, TIA.DARK_RED, TIA.DARK_RED, TIA.DARK_RED,
  TIA.GREY, TIA.DARK_RED, TIA.DARK_RED, TIA.DARK_RED, TIA.GREY, TIA.DARK_RED,
  TIA.DARK_RED, TIA.DARK_RED, // padding — asm offsets 14, 15 (read past table in ROM)
);

export const RingColor = C(TIA.DARK_RED, TIA.DARK_RED);

export const GoldBarColor = C(
  TIA.YELLOW, TIA.YELLOW, TIA.YELLOW, TIA.YELLOW, TIA.YELLOW, TIA.YELLOW, TIA.YELLOW, TIA.YELLOW,
  TIA.WHITE, TIA.WHITE, TIA.WHITE, TIA.WHITE, TIA.WHITE, TIA.WHITE, TIA.WHITE, TIA.WHITE,
  TIA.WHITE,
);

export const SilverBarColor = C(
  TIA.GREY, TIA.GREY, TIA.GREY, TIA.GREY, TIA.GREY, TIA.GREY, TIA.GREY, TIA.WHITE,
  TIA.WHITE, TIA.WHITE, TIA.WHITE, TIA.WHITE, TIA.WHITE, TIA.WHITE, TIA.WHITE, TIA.WHITE,
);

// ─────────────────────────────────────────────────────────────────────────────
// Score & copyright glyphs (8x8 each) — pitfall.asm:3072-3273
// ─────────────────────────────────────────────────────────────────────────────

export const Digits: readonly Uint8Array[] = [
  T(0b00111100, 0b01100110, 0b01100110, 0b01100110, 0b01100110, 0b01100110, 0b01100110, 0b00111100), // 0
  T(0b00111100, 0b00011000, 0b00011000, 0b00011000, 0b00011000, 0b00011000, 0b00111000, 0b00011000), // 1
  T(0b01111110, 0b01100000, 0b01100000, 0b00111100, 0b00000110, 0b00000110, 0b01000110, 0b00111100), // 2
  T(0b00111100, 0b01000110, 0b00000110, 0b00001100, 0b00001100, 0b00000110, 0b01000110, 0b00111100), // 3
  T(0b00001100, 0b00001100, 0b00001100, 0b01111110, 0b01001100, 0b00101100, 0b00011100, 0b00001100), // 4
  T(0b01111100, 0b01000110, 0b00000110, 0b00000110, 0b01111100, 0b01100000, 0b01100000, 0b01111110), // 5
  T(0b00111100, 0b01100110, 0b01100110, 0b01100110, 0b01111100, 0b01100000, 0b01100010, 0b00111100), // 6
  T(0b00011000, 0b00011000, 0b00011000, 0b00011000, 0b00001100, 0b00000110, 0b01000010, 0b01111110), // 7
  T(0b00111100, 0b01100110, 0b01100110, 0b00111100, 0b00111100, 0b01100110, 0b01100110, 0b00111100), // 8
  T(0b00111100, 0b01000110, 0b00000110, 0b00111110, 0b01100110, 0b01100110, 0b01100110, 0b00111100), // 9
];

export const DoublePoint = T(
  0b00000000, 0b00011000, 0b00011000, 0b00000000, 0b00000000, 0b00011000, 0b00011000, 0b00000000,
);

export const Space = T(0,0,0,0,0,0,0,0);

// ─────────────────────────────────────────────────────────────────────────────
// Playfield patterns — these go to PF0/PF1/PF2 not GRP0/GRP1.
// PF rendering is half-resolution (4 px per bit) and may be reflected.
// pitfall.asm:992-1011, 2460-2533, 2596-2608
// ─────────────────────────────────────────────────────────────────────────────

// Tree-leaf patterns (4 bytes per pattern × 4 patterns) — selected by treePat 0..3
export const PFLeavesTab: readonly Uint8Array[] = [
  new Uint8Array([0b11111111, 0b11001111, 0b10000011, 0b00000001]),
  new Uint8Array([0b01111111, 0b00111101, 0b00011000, 0b00000000]),
  new Uint8Array([0b11111111, 0b11111110, 0b10111100, 0b00011000]),
  new Uint8Array([0b11111110, 0b11111100, 0b01111000, 0b00110000]),
];

// Branch column pattern (drawn under the leaves) — pitfall.asm:2460-2469
export const BranchTab = new Uint8Array([
  0b00011000, 0b01111110, 0b11011011,
  0b10011001, 0b10011001, 0b10011001,
  0b10011001, 0b10011001, 0b10011001,
]);

// Log strips drawn into PF1/PF2 (above the ground objects)
export const PF1LogTab = new Uint8Array([0b10000000, 0b00100000, 0b00001000, 0b00000100]);
export const PF2LogTab = new Uint8Array([0b00000001, 0b00000100, 0b00010000, 0b00100000]);

// Branch x-positioning values (HMOVE | coarse) — pitfall.asm:2482-2485
export const BranchPosLTab = new Uint8Array([0x43, 0xc3, 0x34, 0xf4]);
export const BranchPosRTab = new Uint8Array([0xf2, 0x72, 0x00, 0x40]);

// Ground-pattern bytes (8 bytes each) — pitfall.asm:2488-2533
export const OneHole = new Uint8Array([
  0b01111111, 0b01111111, 0b01111111,
  0b11111111, 0b11111111, 0b11111111, 0b11111111, 0b11111111,
]);
export const ThreeHoles = new Uint8Array([
  0b01111000, 0b01111000, 0b01111000,
  0b11111111, 0b11111111, 0b11111111, 0b11111111, 0b11111111,
]);
export const Pit = new Uint8Array([
  0b00000000, 0b00000001, 0b00000011, 0b00001111,
  0b01111111, 0b11111111, 0b11111111, 0b11111111,
]);

export const QuickSandTab = new Uint8Array([
  0b00000000, 0b00001111, 0b00001111, 0b00000000, 0b00001111,
]);
export const QuickSandSize = new Uint8Array([0, 4, 8, 16, 28]);

// Ladder rungs / liana enable bits, written to ENABL (ball reg).
// In asm these double as flag bytes; for porting purposes treat them as
// "draw a 4-px ball this scanline?" booleans (any non-zero = visible).
// pitfall.asm:2603-2608
export const LadderTab = new Uint8Array([
  0b10000000, 0b10000000, 0b10000010, 0b00000010,
  0b00000000, 0b10000000, 0b10000010, 0b00000010,
  0b00000000, 0b00000000, 0b00000010, 0b00000010,
]);
export const LianaTab = new Uint8Array([0, 0, 0b10, 0b10, 0b10, 0, 0b10, 0]);

// ─────────────────────────────────────────────────────────────────────────────
// Lookup tables used by game logic — pitfall.asm:2647-2652, 3300-3344
// ─────────────────────────────────────────────────────────────────────────────

// Hole/pit hit-boxes — 4 (xMin,xMax) pairs per scene type.
// Index by sceneType * 8.
// pitfall.asm:2647-2652
export const HoleBoundsTab: ReadonlyArray<ReadonlyArray<[number, number]>> = [
  [[72, 79]],                                              // 0: single hole
  [[44, 55], [72, 79], [96, 107]],                         // 1: triple hole
  [[44, 107]],                                             // 2: tar pit
  [[44, 55], [64, 71], [80, 87], [96, 107]],               // 3: closed croco jaws
  [[44, 61], [64, 77], [80, 93], [96, 107]],               // 4: open croco jaws
];

// Object-type lookups (indexed by objectType 0..12)
// pitfall.asm:3045-3058
export const ObjectKind = [
  "log", "log", "log", "log", "log", "log",   // 0..5: log variations
  "fire", "cobra", "moneyBag",
  "silverBar", "goldBar", "ring",
  "nothing",
] as const;

// pitfall.asm:3300-3312 — number of horizontal copies for each object
export const ObjectCopies = [
  1, 2, 2, 3, 1, 3,    // 1, 2, 2-wide, 3-medium, 1-stationary, 3-stationary
  1, 1, 1, 1, 1, 1,
];

// pitfall.asm:3315-3328 — true when the object animates
export const ObjectAnimates = [
  false, false, false, false, false, false,
  true,  true,  false, true,  true,  false,
  false,
];

// pitfall.asm:3330-3338 — which ground pattern to use, by sceneType
export const GroundType = [
  "oneHole", "threeHoles", "tarPit", "swamp",
  "swampCroco", "blackQuicksandTreasure", "blackQuicksand", "blueQuicksand",
] as const;

// pitfall.asm:3341-3344 — sceneType 4 has crocodiles
export const CrocoTab = [0, 0, 0, 0, 1, 0, 0, 0];

// Background / playfield colors per scanline strip — pitfall.asm:3275-3284
export const ColorTab = new Uint8Array([
  0x0c,                  // score / copyright color
  0x0c,                  // unused
  TIA.DARK_GREEN,        // leaves color
  TIA.GREEN,             // jungle color
  TIA.BLACK,             // hole / background / tar pit
  TIA.BROWN - 2,         // branches & log color
  TIA.BROWN + 2,         // underground color
  TIA.YELLOW - 6,        // ground color
  TIA.BLUE,              // swamp color
]);

// ─────────────────────────────────────────────────────────────────────────────
// Game constants — pitfall.asm:97-145
// ─────────────────────────────────────────────────────────────────────────────

export const SCREENWIDTH = 160;
export const HARRY_H = 22;
export const OBJECT_H = 16;
export const DIGIT_H = 8;
export const COPYRIGHT_H = 16;

// y coordinates use the same scanline space as the original ROM's screen,
// not the asm's internal yPosHarry coord. SCREEN_Y_OFFSET is calibrated so
// Harry's feet (= JUNGLE_GROUND + HARRY_H - 1) land at the bottom of the
// hole/bog y range (y=105) — Harry stands at the ground surface, with the
// hole opening beneath him.
export const SCREEN_Y_OFFSET = 52;          // screen_y = asm_yPosHarry + 52
export const JUNGLE_GROUND = 32 + SCREEN_Y_OFFSET; // 84 — Harry's TOP, feet at y=105
// UNDER_GROUND tuned for asm-faithful kernel proportions (verified against
// measured screenshots of the original at scale 4):
//   yellow ground (K5+K6) = 15 lines = 63 px
//   olive upper earth (transition+K7) = 15 lines = 58 px
//   black tunnel cavity (K8+K9) = 31 lines = 125 px
// Harry sits with his head 9 lines below cavity ceiling, feet at floor.
// The asm uses 86+SCREEN_Y_OFFSET=138; we use 135 so K7's 14-line band is
// preserved without trailing slack at the bottom. The ladder formula in
// game.ts is parametrized to this value.
export const UNDER_GROUND = 135;            // Harry's TOP in tunnel
export const LADDER_TOP = 11;
export const LADDER_BOTTOM = 22;
export const JUMP_LEN = 32;

export const XMIN_HARRY = 8;
export const XMAX_HARRY = 148;

// Harry pattern IDs — pitfall.asm:118-123
export const HarryId = {
  RUNNING0: 0, RUNNING1: 1, RUNNING2: 2, RUNNING3: 3, RUNNING4: 4,
  KNEEING:  0,
  STANDING: 5,
  SWINGING: 6,
  CLIMBING: 7,
} as const;

// Object-type IDs — pitfall.asm:125-130
export const ObjectId = {
  ROLLING_LOG_1: 0,
  ROLLING_LOG_2: 1,
  ROLLING_LOGS_2W: 2,
  ROLLING_LOGS_3: 3,
  STATIONARY_LOG: 4,
  STATIONARY_LOGS_3: 5,
  FIRE: 6,
  COBRA: 7,
  MONEY_BAG: 8,
  SILVER_BAR: 9,
  GOLD_BAR: 10,
  RING: 11,
  NOTHING: 12,
} as const;

// Scene-type IDs — pitfall.asm:132-136
export const SceneId = {
  HOLE1: 0,
  HOLE3: 1,
  TAR_PIT: 2,
  SWAMP: 3,
  CROCO: 4,
  TREASURE: 5,
  // 6, 7 use quicksand patterns
} as const;

// LFSR sentinel values — pitfall.asm:138-140
export const NOLADDER = 0x00;
export const WITHLADDER = 0xff;

// Pitch shift used to drive the swinging vine in the asm
// (hmblAdd / hmblDir feed HMBL one nibble per scanline; for a port,
// approximate as a triangle wave with amplitude ~16 px).
export const VINE_AMPLITUDE = 16;

// Per-frame y-delta during a jump (32 frames total). Sum = 0; Harry rises 10
// then falls 10. Sign convention: positive = move up (subtract from y).
// pitfall.asm:3040-3043
export const JumpTab = new Int8Array([
   1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 0, 1, 0, 0, 0, 1,
  -1, 0, 0, 0,-1, 0, 0,-1, 0,-1,-1,-1,-1,-1,-1,-1,
]);

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Render an 8-px-wide sprite into a Canvas. Each "1" bit becomes a colored
 * pixel; "0" bits are transparent.
 *
 * @param ctx        Canvas 2D context (logical pixels — set scale before).
 * @param sprite     Sprite to draw (rows top-down).
 * @param x          Top-left x in logical pixels.
 * @param y          Top-left y in logical pixels.
 * @param colorOverride  TIA color for all rows. Falls back to sprite.colors
 *                       per-row, then to white.
 * @param reflect    Mirror horizontally (REFP0/REFP1 in the original).
 */
export function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprite: Sprite | { rows: Uint8Array; colors?: Uint8Array },
  x: number,
  y: number,
  colorOverride?: number,
  reflect = false,
  pixelWidth = 1,
): void {
  const { rows } = sprite;
  const colors = (sprite as Sprite).colors;
  for (let row = 0; row < rows.length; row++) {
    const bits = rows[row];
    if (bits === 0) continue;
    const tia = colorOverride ?? colors?.[row] ?? TIA.WHITE;
    ctx.fillStyle = tiaToRGB(tia);
    for (let bit = 0; bit < 8; bit++) {
      const pixel = (bits >> (7 - bit)) & 1;
      if (pixel) {
        const bx = reflect ? (7 - bit) : bit;
        ctx.fillRect(x + bx * pixelWidth, y + row, pixelWidth, 1);
      }
    }
  }
}

/**
 * Decode a packed (rows, optional colors) tuple into a Sprite.
 */
export function makeSprite(name: string, rows: Uint8Array, colors?: Uint8Array): Sprite {
  return { name, rows, colors };
}
