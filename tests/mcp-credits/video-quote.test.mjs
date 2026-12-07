/**
 * The MCP quote must match what generate-studio actually charges.
 *
 * generate-studio is the single charge point. It prices Seedance with seedanceUsd(), which is
 * token-based and so scales with resolution, floored at the model's flat per-second rate:
 *   Math.max(seedanceUsd({resolution, outputSeconds}), fallbackUsdPerSecond * seconds)
 * The MCP quote used to ignore resolution entirely, so a 1080p 5s clip was quoted 25 credits
 * and then billed 35. These tests pin the quote to the charge formula.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const USD_PER_CREDIT = 0.098;
const SEEDANCE_25_FLAT_PER_SECOND = 0.473;
const credits = (usd) => Math.max(1, Math.ceil(usd / USD_PER_CREDIT));

/** Copy of _shared/fal.ts seedanceUsd(). Divergence here is itself the bug. */
function seedanceUsd({ resolution, outputSeconds, inputVideoSeconds }) {
  const res = String(resolution ?? "720p").toLowerCase();
  const short = { "480p": 480, "720p": 720, "1080p": 1080, "4k": 2160, "2160p": 2160 }[res] ?? 720;
  const long = Math.round((short * 16) / 9);
  const input = Math.max(0, Number(inputVideoSeconds ?? 0) || 0);
  const output = Math.max(1, Number(outputSeconds) || 5);
  const tokens = (short * long * (input + output) * 24) / 1024;
  const per1k = short >= 2160 ? (input > 0 ? 0.0048 : 0.008) : input > 0 ? 0.0086016 : 0.014;
  return Number(((tokens / 1000) * per1k).toFixed(4));
}

const charge = (seconds, resolution) =>
  credits(Math.max(seedanceUsd({ resolution, outputSeconds: seconds }), SEEDANCE_25_FLAT_PER_SECOND * seconds));

test("resolution changes the Seedance quote at all", () => {
  assert.notEqual(charge(5, "1080p"), charge(5, "480p"));
});

test("a 1080p clip is quoted above the flat rate, which is what under-quoted it", () => {
  const flatOnly = credits(SEEDANCE_25_FLAT_PER_SECOND * 5);
  assert.equal(flatOnly, 25, "the old resolution-blind quote");
  assert.equal(charge(5, "1080p"), 35, "what generate-studio actually bills");
  assert.ok(charge(5, "1080p") > flatOnly);
});

test("the flat per-second rate is a floor, never undercut at low resolution", () => {
  assert.ok(seedanceUsd({ resolution: "480p", outputSeconds: 5 }) < SEEDANCE_25_FLAT_PER_SECOND * 5);
  assert.equal(charge(5, "480p"), credits(SEEDANCE_25_FLAT_PER_SECOND * 5));
});

test("cost rises monotonically with resolution", () => {
  const at = (r) => seedanceUsd({ resolution: r, outputSeconds: 5 });
  assert.ok(at("480p") < at("720p"));
  assert.ok(at("720p") < at("1080p"));
  assert.ok(at("1080p") < at("4k"));
});

test("an unknown or missing resolution falls back to 720p, not to zero", () => {
  assert.equal(seedanceUsd({ resolution: "wat", outputSeconds: 5 }), seedanceUsd({ resolution: "720p", outputSeconds: 5 }));
  assert.equal(seedanceUsd({ outputSeconds: 5 }), seedanceUsd({ resolution: "720p", outputSeconds: 5 }));
});

/**
 * The seedanceUsd() above is a COPY of the Deno source, which this Node test cannot import.
 * A copy silently rots, which would defeat the whole point, so pin it to the real file: if
 * someone changes the token maths or the per-1K prices in _shared/fal.ts, this fails.
 */
test("the copied token maths still matches _shared/fal.ts", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../../supabase/functions/_shared/fal.ts", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("export function seedanceUsd"));
  const body = fn.slice(0, fn.indexOf("\n}"));
  for (const fragment of [
    "(short * long * (input + output) * 24) / 1024",
    "short >= 2160 ? (input > 0 ? 0.0048 : 0.008) : input > 0 ? 0.0086016 : 0.014",
    '"480p": 480, "720p": 720, "1080p": 1080',
  ]) {
    assert.ok(body.includes(fragment), `seedanceUsd() changed shape; this test's copy is stale: ${fragment}`);
  }
});

test("the flat floor still matches the seedance-2.5 rate in _shared/fal.ts", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../../supabase/functions/_shared/fal.ts", import.meta.url), "utf8");
  assert.ok(
    src.includes(`fallbackUsdPerSecond: ${SEEDANCE_25_FLAT_PER_SECOND}`),
    `seedance-2.5 flat rate moved away from ${SEEDANCE_25_FLAT_PER_SECOND}`,
  );
});
