/**
 * junior-site — PUBLIC serving route for a rebuilt client website.
 *
 * GET /functions/v1/junior-site/<slug>   (or ?slug=<slug>)
 * Vercel rewrites /s/<slug> here, so the live URL is https://fuse-us.com/s/<slug>.
 * Returns the stored HTML only when the site is published AND not locked;
 * otherwise a small placeholder. No auth (verify_jwt = false in config.toml).
 */

import { createAdminClient } from "../_shared/supabase-admin.ts";

function page(title: string, body: string, status = 200) {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font-family:-apple-system,Arial,sans-serif;background:#0f3d6e;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;text-align:center;padding:24px}h1{font-size:22px}p{opacity:.8}</style></head><body><div><h1>${title}</h1><p>${body}</p></div></body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" } });
}

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    const fromPath = url.pathname.split("/").filter(Boolean).pop();
    const slug = url.searchParams.get("slug") || (fromPath && fromPath !== "junior-site" ? fromPath : "");
    if (!slug) return page("Not found", "No site here.", 404);

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("junior_brands")
      .select("site_html,site_published,site_locked,name")
      .eq("site_slug", slug)
      .maybeSingle();

    if (error || !data) return page("Not found", "This site doesn't exist.", 404);
    if (data.site_locked) return page(data.name ?? "Coming soon", "This site is locked.", 403);
    if (!data.site_published || !data.site_html) return page(data.name ?? "Coming soon", "This site isn't live yet.", 404);

    return new Response(data.site_html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=120" },
    });
  } catch {
    return page("Error", "Something went wrong.", 500);
  }
});
