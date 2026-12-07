import { RETRO_EQUIP_SIZE, type retroEquipShot } from "./retro-equip-graph.ts";

// Five-by-seven bitmap glyphs. Each value is a row of five bits.
const glyphs: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15], I: [31, 4, 4, 4, 4, 4, 31],
  J: [7, 2, 2, 2, 18, 18, 12], K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31], N: [17, 25, 25, 21, 19, 19, 17],
  O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4],
  X: [17, 17, 10, 4, 10, 17, 17], "-": [0, 0, 0, 31, 0, 0, 0],
};
const cream = [237, 218, 179];
const blue = [105, 187, 249];
const lime = [181, 198, 77];

type Frame = { width: number; height: number; data: Uint8Array };
type Shot = NonNullable<ReturnType<typeof retroEquipShot>>;

export function drawRetroEquipHud(frame: Frame, shot: Shot) {
  const { width, height, data } = frame;
  if (width !== RETRO_EQUIP_SIZE.width || height !== RETRO_EQUIP_SIZE.height) {
    throw new Error(`Retro Outfit Equip requires a ${RETRO_EQUIP_SIZE.width}×${RETRO_EQUIP_SIZE.height} render`);
  }
  function fill(x: number, y: number, w: number, h: number, rgb: number[]) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) {
        const offset = (row * width + col) * 4;
        data.set(rgb, offset);
        data[offset + 3] = 255;
      }
    }
  }
  function draw(label: string, x: number, y: number, scale: number, color: number[]) {
    for (const [index, character] of Array.from(label).entries()) {
      glyphs[character]?.forEach((bits, row) => {
        for (let column = 0; column < 5; column++) {
          if (!(bits & (16 >> column))) continue;
          const px = x + (6 * index + column) * scale;
          const py = y + row * scale;
          fill(px + 2, py + 2, scale, scale, [13, 20, 28]);
          fill(px, py, scale, scale, character === "X" ? blue : color);
        }
      });
    }
  }
  const isPickup = shot.key !== "equipped" && shot.key !== "closeup";
  if (shot.key !== "closeup") {
    const label = shot.label.toUpperCase();
    draw(label, 30, 36, 4, cream);
    fill(30, 76, label.length * 24 - 4, 3, lime);
  }
  if (isPickup) {
    const action = "PRESS X TO EQUIP";
    draw(action, Math.floor((width - (action.length * 6 - 1) * 4) / 2), height - 74, 4, cream);
  } else {
    draw("OUTFIT EQUIPPED", 30, height - 74, 4, lime);
  }
}

export class RetroEquipFrameError extends Error {}

export async function finishRetroEquipPng(bytes: Uint8Array, shot: Shot) {
  const { PNG } = await import("npm:pngjs@7.0.0");
  const { Buffer } = await import("node:buffer");
  // Check dimensions from the PNG header before allocating a decode buffer.
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 24 || header.getUint32(16) !== RETRO_EQUIP_SIZE.width
    || header.getUint32(20) !== RETRO_EQUIP_SIZE.height) {
    throw new RetroEquipFrameError("Retro Outfit Equip returned an unexpected image size");
  }
  let frame: ReturnType<typeof PNG.sync.read>;
  try {
    frame = PNG.sync.read(Buffer.from(bytes));
  } catch {
    throw new RetroEquipFrameError("Retro Outfit Equip returned an invalid PNG");
  }
  drawRetroEquipHud(frame, shot);
  return new Uint8Array(PNG.sync.write(frame, { colorType: 2 }));
}
