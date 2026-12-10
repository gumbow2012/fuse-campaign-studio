import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";

/**
 * Public renderer for a rebuilt Junior Media site at /s/:slug.
 * Supabase forces text/plain on HTML served from its functions domain, so we
 * fetch the stored HTML (same-origin via the /s-raw rewrite) and render it in
 * an iframe srcDoc — which treats the string as HTML regardless of content-type.
 */
export default function JuniorSite() {
  const { slug } = useParams();
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/s-raw/${slug}`)
      .then((r) => r.text())
      .then((t) => alive && setHtml(t))
      .catch(() => alive && setHtml("<!DOCTYPE html><title>Not found</title><body style='font-family:sans-serif;padding:40px'>Site unavailable.</body>"));
    return () => { alive = false; };
  }, [slug]);

  if (html === null) return null;
  return <iframe title="site" srcDoc={html} className="fixed inset-0 h-full w-full border-0" />;
}
