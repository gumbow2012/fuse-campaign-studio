/**
 * STORE LEVEL — how a clip is told to move.
 *
 * Every clip used to get the same sentence, and that sentence asked for the wrong
 * thing: "Animate smoothly from the first frame to the last ... one continuous
 * camera move". Kling did exactly as told — a slow cinematic dolly with the player
 * sliding across the ground, no foot plants, no walk cycle. The stills look like a
 * PS2 game; the clips looked like AI video OF a PS2 game, which is a different and
 * much worse thing. One sentence also cannot fit ten shots: a locked end card and a
 * walk toward a door do not move alike.
 *
 * So the direction is written per shot, from that shot's own two frames, by Gemini.
 * It can see what the earlier pipeline cannot: whether the player is mid-stride,
 * what the camera is framing, what is close enough to read as moving.
 *
 * The PS2 rules are NOT Gemini's to decide. A model told to "make it look PS2"
 * writes mush. This asks it only to fill slots — pick one camera behaviour from a
 * closed list, name what the player does, name what else moves — and WE compose the
 * sentence around them. The law below cannot be softened or dropped by a model
 * having an off day, and the camera can never be something we did not sanction.
 */
import { GoogleGenAI } from "npm:@google/genai";
import { resolveExecutionUrls } from "./asset-access.ts";
import { imagePart } from "./store-level-qa.ts";
import {
  MOTION_FALLBACK, composeMotionPrompt, motionSlotPrompt, parseMotionSlots,
  type StoreLevelCamera,
} from "./store-level-shots.ts";

/**
 * Ask Gemini for this shot's slots. Never throws: a clip is worth far more than a
 * perfect direction, so a model that is down, slow or talking nonsense costs us the
 * tailoring and nothing else — the PS2 law still ships on the fallback.
 */
export async function storeLevelMotionSlots(
  beat: string,
  frameParts: Awaited<ReturnType<typeof imagePart>>[],
): Promise<{ camera: StoreLevelCamera; subject: string; ambient: string; source: "gemini" | "fallback" }> {
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey || !frameParts.length) {
    console.error(JSON.stringify({
      at: "storeLevelMotionSlots", beat,
      message: !apiKey ? "GEMINI_API_KEY missing" : "no frames to look at",
    }));
    return { ...MOTION_FALLBACK, source: "fallback" };
  }
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: Deno.env.get("GEMINI_ANALYSIS_MODEL")?.trim() || "gemini-3.6-flash",
      contents: [{ role: "user", parts: [{ text: motionSlotPrompt(beat) }, ...frameParts] }],
      config: {
        responseMimeType: "application/json", temperature: 0,
        maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: "low" },
      },
    });
    return { ...parseMotionSlots(response.text ?? ""), source: "gemini" };
  } catch (error) {
    console.error(JSON.stringify({
      at: "storeLevelMotionSlots", beat,
      message: error instanceof Error ? error.message : String(error),
    }));
    return { ...MOTION_FALLBACK, source: "fallback" };
  }
}

/**
 * Executor glue: sign the two frames, show them to Gemini, compose the direction.
 *
 * Returns the finished prompt plus the slots that produced it, so the audit page can
 * show WHY a clip moved the way it did rather than just that it did.
 */
export async function storeLevelClipPrompt(
  admin: Parameters<typeof resolveExecutionUrls>[0],
  beat: string,
  frameUrls: Array<string | null | undefined>,
): Promise<{ prompt: string; camera: StoreLevelCamera; subject: string; ambient: string; source: "gemini" | "fallback" }> {
  let parts: Awaited<ReturnType<typeof imagePart>>[] = [];
  // resolveExecutionUrls takes PLAIN STRINGS. Passing {url} objects here (and
  // silencing the compiler with a cast) made every frame resolve to nothing, so
  // every clip in run 68a3022b fell back to the locked camera and the run still
  // reported clean. Never cast this call's arguments.
  const refs = frameUrls.filter((url): url is string => typeof url === "string" && url.length > 0);
  try {
    const signed = await resolveExecutionUrls(admin, refs);
    const usable = signed.filter((url): url is string => typeof url === "string" && url.length > 0);
    if (!usable.length) throw new Error(`no frame url resolved (had ${refs.length})`);
    parts = await Promise.all(usable.map((url) => imagePart(url)));
  } catch (error) {
    // Silence here is what hid the bug: a fallback must say why it fell back.
    console.error(JSON.stringify({
      at: "storeLevelClipPrompt", beat,
      message: error instanceof Error ? error.message : String(error),
    }));
    parts = [];
  }
  const slots = await storeLevelMotionSlots(beat, parts);
  return { ...slots, prompt: composeMotionPrompt(slots) };
}
