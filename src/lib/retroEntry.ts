export const RETRO_STUDIO_PATH = "/app/lab/retro";
export const RETRO_PROMPT_MAX_LENGTH = 600;

// A single UTF-16 code unit can expand to nine characters when URL-encoded.
const RETRO_RETURN_MAX_LENGTH = RETRO_STUDIO_PATH.length + "?prompt=".length + RETRO_PROMPT_MAX_LENGTH * 9;

export function readRetroEntryPrompt(returnTo: string | undefined): string | null {
  if (!returnTo?.startsWith(`${RETRO_STUDIO_PATH}?`) || returnTo.length > RETRO_RETURN_MAX_LENGTH) {
    return null;
  }
  const params = new URLSearchParams(returnTo.slice(RETRO_STUDIO_PATH.length + 1));
  const entries = [...params.entries()];
  if (entries.length !== 1 || entries[0][0] !== "prompt") return null;
  const prompt = entries[0][1].trim();
  return prompt && prompt.length <= RETRO_PROMPT_MAX_LENGTH ? prompt : null;
}

export function buildRetroEntryHref(prompt: string, signedIn: boolean): string {
  const query = new URLSearchParams({ prompt: prompt.trim().slice(0, RETRO_PROMPT_MAX_LENGTH) });
  const studioPath = `${RETRO_STUDIO_PATH}?${query}`;
  if (signedIn) return studioPath;
  return `/auth?${new URLSearchParams({ mode: "signup", returnTo: studioPath })}`;
}
