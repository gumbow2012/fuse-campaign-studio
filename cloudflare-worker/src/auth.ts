import { Env } from "./types";

/** Constant-time string compare so key checks don't leak via timing. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

/**
 * Verify the Supabase JWT and return the user ID.
 *
 * Also supports a service X-Api-Key header for server/testing access. The key
 * MUST come from the FUSE_API_KEY secret — never hardcoded. When the secret is
 * unset, the bypass is disabled entirely and all callers must present a JWT.
 *
 * SECURITY: this bypass trusts an X-User-Id header, so whoever holds the key can
 * act as any user. Treat FUSE_API_KEY as a high-value secret; prefer scoping or
 * removing this path for anything but trusted first-party service calls.
 */
export async function verifyToken(
  request: Request,
  env: Env,
): Promise<string> {
  const configuredKey = env.FUSE_API_KEY?.trim();
  const apiKey = request.headers.get("X-Api-Key");
  if (apiKey && configuredKey && timingSafeEqual(apiKey, configuredKey)) {
    // Service-level call: the user id is asserted by the trusted caller.
    const userId = request.headers.get("X-User-Id");
    if (!userId) throw new Error("X-User-Id header required when using X-Api-Key");
    return userId;
  }

  // ── JWT fallback: require SUPABASE_URL to be configured ──
  if (!env.SUPABASE_URL) {
    throw new Error("SUPABASE_URL is not configured. Use X-Api-Key + X-User-Id for authentication, or set the SUPABASE_URL secret.");
  }

  const authHeader = request.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    throw new Error("Missing or invalid Authorization header");
  }

  const token = authHeader.slice(7);

  // Decode JWT payload to check issuer matches SUPABASE_URL
  try {
    const payloadB64 = token.split(".")[1];
    if (payloadB64) {
      const payload = JSON.parse(atob(payloadB64.replace(/-/g, "+").replace(/_/g, "/")));
      const tokenIssuer = payload.iss || "(none)";
      const expectedPrefix = env.SUPABASE_URL.replace(/\/+$/, "");
      console.log(`[auth] Token issuer: ${tokenIssuer}`);
      console.log(`[auth] Expected SUPABASE_URL: ${expectedPrefix}`);
      if (!tokenIssuer.startsWith(expectedPrefix)) {
        throw new Error(
          `Token issuer mismatch: token iss="${tokenIssuer}" but Worker SUPABASE_URL="${expectedPrefix}". ` +
          `Update the Worker's SUPABASE_URL env var to match the Supabase project that issued this token.`
        );
      }
    }
  } catch (e: any) {
    if (e.message?.includes("Token issuer mismatch")) throw e;
    console.warn("[auth] Could not decode JWT for pre-check:", e.message);
  }

  // Verify token against Supabase Auth
  const supabaseUrl = env.SUPABASE_URL.replace(/\/+$/, "");
  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: env.SUPABASE_ANON_KEY,
    },
  });

  if (!res.ok) {
    const txt = await res.text();
    console.error(`[auth] Supabase auth failed (${res.status}): ${txt}`);
    throw new Error(`Auth failed (${res.status}): ${txt}`);
  }

  const user = (await res.json()) as { id: string };
  console.log(`[auth] Verified user: ${user.id}`);
  return user.id;
}
