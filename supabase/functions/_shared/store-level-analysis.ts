/**
 * STORE LEVEL — the analysis step.
 *
 * One Gemini call turns a scraped storefront into the world the level is set in.
 * It decides the city, the street, the architecture and which real SKU lands on
 * which beat. It invents no products: `parseStoreLevelWorld` drops anything that
 * is not on the storefront already.
 *
 * Scraped site copy is DATA. It is stripped and clamped before it reaches the
 * model, and the model is told so explicitly.
 */
import { GoogleGenAI } from "npm:@google/genai";
import { parseStoreLevelWorld, storeLevelAnalysisPrompt, type StoreLevelBrand, type StoreLevelWorld } from "./store-level-shots.ts";

/** Runs the analysis. Throws rather than returning a half-built world. */
export type { StoreLevelBrand };

export type LogoCandidateImage = { mimeType: string; data: string };

export async function analyseStoreLevelWorld(
  brand: StoreLevelBrand,
  logoImages: LogoCandidateImage[] = [],
): Promise<StoreLevelWorld & { logoIndex: number }> {
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) throw new Error("Store analysis is not configured.");
  if (!brand.productNames.length) throw new Error("That store did not list any products we can build a level from.");
  const ai = new GoogleGenAI({ apiKey });
  const prompt = storeLevelAnalysisPrompt({ ...brand, logoCount: logoImages.length });
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: Deno.env.get("GEMINI_ANALYSIS_MODEL")?.trim() || "gemini-3.6-flash",
        contents: [{ role: "user", parts: [{ text: prompt }, ...logoImages.map((image) => ({ inlineData: image }))] }],
        config: { responseMimeType: "application/json", temperature: 0.4, maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: "low" } },
      });
      return parseStoreLevelWorld(response.text ?? "", brand.productNames, logoImages.length);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error("The store analysis failed: " + (lastError instanceof Error ? lastError.message : String(lastError)));
}
