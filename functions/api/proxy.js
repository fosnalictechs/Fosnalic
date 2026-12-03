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

  const targetUrlObj = new URL(rawPath, TARGET);
  const method = context.request.method.toUpperCase();

  if (method === "GET") {
    for (const [key, val] of url.searchParams.entries()) {
      if (key !== "path" && !targetUrlObj.searchParams.has(key)) {
        targetUrlObj.searchParams.set(key, val);
      }
    }
  }

  const targetUrl = targetUrlObj.toString();

  // Forward Range & conditional headers so interrupted downloads can resume seamlessly
  const upstreamHeaders = {
    "User-Agent": context.request.headers.get("User-Agent") || "Mozilla/5.0",
    "Accept": context.request.headers.get("Accept") || "text/html,*/*;q=0.8",
    "Referer": targetUrl,
  };

  for (const h of ["range", "if-range", "if-none-match", "if-modified-since"]) {
    const val = context.request.headers.get(h);
    if (val) upstreamHeaders[h] = val;
  }

  const fetchInit = {
    method: method === "POST" ? "POST" : "GET",
    headers: upstreamHeaders,
    redirect: "follow",
  };

  let bodyBuffer = null;
  if (method === "POST") {
    const incomingContentType = context.request.headers.get("content-type");
    if (incomingContentType) {
      fetchInit.headers["Content-Type"] = incomingContentType;
    }
    bodyBuffer = await context.request.arrayBuffer();
    fetchInit.body = bodyBuffer;
  }

  // Retry helper for transient network drops between edge and origin
  async function fetchWithRetry(retries = 2, delayMs = 400) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const init = bodyBuffer ? { ...fetchInit, body: bodyBuffer.slice(0) } : fetchInit;
        const response = await fetch(targetUrl, init);
        if ([502, 503, 504].includes(response.status) && attempt < retries) {
          await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
          continue;
        }
        return response;
      } catch (err) {
        lastErr = err;
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
        }
      }
    }
    throw lastErr;
  }

  let res;
  try {
    res = await fetchWithRetry(2, 400);
  } catch {
    // Graceful fallback page instead of crashing with a 1101 Worker error
    const fallbackHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Reconnecting…</title>
<style>
  body { margin:0; font-family:system-ui,sans-serif; background:#181818; color:#fff; display:flex; align-items:center; justify-content:center; height:100vh; text-align:center; padding:20px; }
  .box { max-width:360px; background:#232323; padding:24px; border-radius:12px; }
  button { margin-top:14px; padding:10px 20px; border:0; border-radius:20px; background:#ff6b6b; color:#fff; font-weight:700; cursor:pointer; }
</style>
</head>
<body>
  <div class="box">
    <h3>Connection Interrupted</h3>
    <p style="color:#ccc;font-size:14px">Waiting for network stability. Your page will reload automatically once reconnected.</p>
    <button onclick="location.reload()">Retry Now</button>
  </div>
  <script>
    window.addEventListener("online", () => location.reload());
    setTimeout(() => { if (navigator.onLine) location.reload(); }, 5000);
  </script>
</body>
</html>`;
    return new Response(fallbackHtml, {
      status: 503,
      headers: { "Content-Type": "text/html;charset=UTF-8", "Cache-Control": "no-store" },
    });
  }

  const isAsset = (p) =>
    /\.(css|js|mjs|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf|eot|mp4|webm|mp3|wav|ogg|json|xml|apk|zip|pdf|rar|7z|exe|msi|tar|gz|bin|iso|doc|docx|xls|xlsx|ppt|pptx)(\?|$)/i.test(p);

  const contentType = res.headers.get("content-type") || "";
  const disposition = res.headers.get("content-disposition") || "";

  const isActualFileResponse =
    res.status === 206 ||
    disposition.toLowerCase().includes("attachment") ||
    (!contentType.toLowerCase().includes("text/html") &&
      !contentType.toLowerCase().includes("application/xhtml"));

  // Stream file downloads with full Range/resumption headers preserved
  if (isActualFileResponse && (method === "POST" || context.request.headers.has("range") || disposition.toLowerCase().includes("attachment"))) {
    const headers = new Headers(res.headers);
    if (!headers.get("content-disposition")) {
      const idMatch = rawPath.match(/[?&]id=([^&]+)/i);
      headers.set("Content-Disposition", `attachment; filename="download_${idMatch ? idMatch[1] : "file"}"`);
    }
    if (!headers.get("accept-ranges")) {
      headers.set("Accept-Ranges", "bytes");
    }
    headers.set("Cache-Control", "no-store");
    return new Response(res.body, {
      status: res.status,
      headers,
    });
  }

  if (!contentType.toLowerCase().includes("text/html")) {
    const headers = new Headers(res.headers);
    if (!headers.get("accept-ranges")) {
      headers.set("Accept-Ranges", "bytes");
    }
    headers.set("Cache-Control", "public, max-age=3600");
    return new Response(res.body, {
      status: res.status,
      headers,
    });
  }

  let html = await res.text();

  const toProxyUrl = (href) => {
    try {
      const resolved = new URL(href, targetUrl);
      const proxiedPath = resolved.pathname + resolved.search;
      return `${PROXY_BASE}/api/proxy?path=${encodeURIComponent(proxiedPath)}${resolved.hash || ""}`;
    } catch {
      return href;
    }
  };

  const toAssetUrl = (assetHref) => {
    try {
      return new URL(assetHref, targetUrl).toString();
    } catch {
      return assetHref;
    }
  };

  // 1. Replace brand text cleanly
  html = html.replaceAll(OLD, NEW).replaceAll(OLD.toLowerCase(), NEW);

  // 2. Ensure viewport is set
  if (!/<meta\s+name=["']viewport["']/i.test(html)) {
    html = html.replace(
      /<head([^>]*)>/i,
      `<head$1><meta name="viewport" content="width=device-width, initial-scale=1.0">`
    );
  }

  // 3. Inject <base> pointing to target page
  if (!/<base\s/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1><base href="${targetUrl}">`);
  }

  // 4. Rewrite <form> actions and add hidden "path" input for GET forms
  html = html.replace(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi, (match, attrs, inner) => {
    const methodMatch = attrs.match(/\bmethod=["']([^"']*)["']/i);
    const formMethod = (methodMatch?.[1] || "GET").toUpperCase();

    let resolvedActionPath = rawPath;
    let updatedAttrs = attrs;

    if (/\baction\s*=/i.test(attrs)) {
      updatedAttrs = attrs.replace(/\baction=["']([^"']*)["']/i, (aMatch, actionVal) => {
        const resolved = new URL(actionVal || rawPath, targetUrl);
        if (resolved.origin === new URL(TARGET).origin) {
          resolvedActionPath = resolved.pathname + resolved.search;
          return `action="${PROXY_BASE}/api/proxy?path=${encodeURIComponent(resolvedActionPath)}"`;
        }
        return aMatch;
      });
    } else {
      updatedAttrs = `${attrs} action="${PROXY_BASE}/api/proxy?path=${encodeURIComponent(rawPath)}"`;
    }

    let updatedInner = inner;
    if (formMethod === "GET" && !/name=["']path["']/i.test(inner)) {
      const escapedPath = resolvedActionPath.replace(/"/g, "&quot;");
      updatedInner = `<input type="hidden" name="path" value="${escapedPath}">${inner}`;
    }

    return `<form${updatedAttrs}>${updatedInner}</form>`;
  });

  // 5. Rewrite src and href attributes
  html = html.replace(/\b(src|href)=["']([^"']+)["']/gi, (match, attr, val) => {
    if (
      !val ||
      val.startsWith("#") ||
      val.startsWith("data:") ||
      val.startsWith("mailto:") ||
      val.startsWith("javascript:")
    ) {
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

  // 6. Rewrite remaining full twolekede.com URLs
  html = html.replace(/https?:\/\/(?:www\.)?twolekede\.com([^\s"'<>`]*)/gi, (match, rest) => {
    const cleanRest = rest || "/";
    if (isAsset(cleanRest)) {
      return `${TARGET}${cleanRest}`;
    }
    return `${PROXY_BASE}/api/proxy?path=${encodeURIComponent(cleanRest)}`;
  });

  // 7. Rewrite CSS url(...) references
  html = html.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (match, u) => {
    if (u.startsWith("data:") || u.startsWith("http")) return match;
    return `url("${toAssetUrl(u)}")`;
  });

  // 8. Rewrite common data-* navigation attributes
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
