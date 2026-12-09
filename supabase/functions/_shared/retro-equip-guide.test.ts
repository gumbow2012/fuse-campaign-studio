import { describe, expect, it } from "vitest";
import { getRetroEquipStyleGuide } from "./retro-equip-guide";

/** Minimal admin double: hands back one scripted result per createSignedUrl call. */
const admin = (results: Array<{ data?: { signedUrl: string }; error?: unknown }>) => {
  let i = 0;
  const calls = { n: 0 };
  const client = {
    storage: {
      from: () => ({
        createSignedUrl: async () => {
          calls.n++;
          return results[Math.min(i++, results.length - 1)] as never;
        },
      }),
    },
  };
  return { client: client as never, calls };
};

const blip = { error: { message: "fetch failed" } };
const ok = { data: { signedUrl: "https://signed/anchor.png" } };

describe("retro equip style guide", () => {
  /**
   * Job a07eafbf: one transient storage failure part-way through a run killed four
   * stills and all ten clips, after sixteen frames had used the same object. The
   * anchor was there the whole time.
   */
  it("rides out a transient failure instead of killing the run", async () => {
    const { client, calls } = admin([blip, blip, ok]);
    expect(await getRetroEquipStyleGuide(client)).toBe("https://signed/anchor.png");
    expect(calls.n).toBe(3);
  });

  it("does not retry a real not-found, and blames the upload only then", async () => {
    const { client, calls } = admin([{ error: { message: "Object not found", statusCode: "404" } }]);
    await expect(getRetroEquipStyleGuide(client)).rejects.toThrow("Ask a FUSE admin to upload it");
    expect(calls.n, "a 404 will not heal, so it must not be retried").toBe(1);
  });

  it("reports what actually happened when retries run out", async () => {
    const { client, calls } = admin([blip]);
    // The old message asserted a cause it had not established — that is what sent the
    // operator looking for a missing file that was already in the bucket.
    await expect(getRetroEquipStyleGuide(client)).rejects.toThrow(/after 3 tries: fetch failed/);
    await expect(getRetroEquipStyleGuide(admin([blip]).client)).rejects.not.toThrow(/admin to upload/);
    expect(calls.n).toBe(3);
  });
});
