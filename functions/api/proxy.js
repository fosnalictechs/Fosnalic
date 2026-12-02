export async function onRequest(context) {
  const TARGET = "https://twolekede.com";
  const PROXY_BASE = "https://fosnalic.pages.dev";
  const OLD = "Twolekede";
  const NEW = "Fosnalic_Techs_Ug";

  const url = new URL(context.request.url);
  let rawPath = url.searchParams.get("path") || "/";
  if (!rawPath.startsWith("/")) {
    rawPath = "/" + rawPath;
  }

  const targetUrl = new URL(rawPath, TARGET).toString();

  const res = await fetch(targetUrl, {
    headers: {
      "User-Agent": context.request.headers.get("User-Agent") || "Mozilla/5.0",
      "Accept": context.request.headers.get("Accept") || "text/html,*/*;q=0.8",
    },
    redirect: "follow",
  });

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("text/html")) {
    const headers = new Headers(res.headers);
    headers.set("Cache-Control", "public, max-age=3600");
    return new Response(res.body, {
      status: res.status,
      headers,
    });
  }

  let html = await res.text();

  // Helper to turn a target path/URL into a proxied page URL
  const toProxyUrl = (href) => {
    try {
      const resolved = new URL(href, targetUrl);
      const proxiedPath = resolved.pathname + resolved.search;
      return `${PROXY_BASE}/api/proxy?path=${encodeURIComponent(proxiedPath)}${resolved.hash || ""}`;
    } catch {
      return href;
    }
  };

  // Helper to resolve static assets directly to TARGET
  const toAssetUrl = (assetHref) => {
    try {
      return new URL(assetHref, targetUrl).toString();
    } catch {
      return assetHref;
    }
  };

  const isAsset = (p) =>
    /\.(css|js|mjs|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf|eot|mp4|webm|mp3|wav|ogg|json|xml)(\?|$)/i.test(p);

  // 1. Replace brand text cleanly (avoiding double-replace pass)
  html = html.replaceAll(OLD, NEW).replaceAll(OLD.toLowerCase(), NEW);

  // 2. Inject <base> pointing to the target page so relative assets resolve properly
  if (!/<base\s/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1><base href="${targetUrl}">`);
  }

  // 3. Rewrite src and href attributes
  html = html.replace(/\b(src|href)=["']([^"']+)["']/gi, (match, attr, val) => {
    if (!val || val.startsWith("#") || val.startsWith("data:") || val.startsWith("mailto:") || val.startsWith("javascript:")) {
      return match;
    }
    if (val.includes("/api/proxy")) {
      return match;
    }

    const resolved = new URL(val, targetUrl);
    const sameOrigin = resolved.origin === new URL(TARGET).origin;

    if (attr.toLowerCase() === "src" || isAsset(resolved.pathname)) {
      return `${attr}="${toAssetUrl(val)}"`;
    }

    if (sameOrigin) {
      return `${attr}="${toProxyUrl(val)}"`;
    }

    return match;
  });

  // 4. Rewrite full twolekede.com URLs remaining in text/attributes
  html = html.replace(/https?:\/\/(?:www\.)?twolekede\.com([^\s"'<>`]*)/gi, (match, rest) => {
    const cleanRest = rest || "/";
    if (isAsset(cleanRest)) {
      return `${TARGET}${cleanRest}`;
    }
    return `${PROXY_BASE}/api/proxy?path=${encodeURIComponent(cleanRest)}`;
  });

  // 5. Rewrite CSS url(...) references
  html = html.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (match, u) => {
    if (u.startsWith("data:") || u.startsWith("http")) return match;
    return `url("${toAssetUrl(u)}")`;
  });

  // 6. Rewrite common data-* navigation attributes
  html = html.replace(/\b(data-href|data-link|data-url|data-route)=["']([^"']+)["']/gi, (match, attr, val) => {
    if (val.startsWith("http") && !val.includes("twolekede.com")) return match;
    return `${attr}="${toProxyUrl(val)}"`;
  });

  return new Response(html, {
    status: res.status,
    headers: {
      "Content-Type": "text/html;charset=UTF-8",
      "Cache-Control": "no-cache",
    },
  });
}
