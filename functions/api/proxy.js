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

  // Forward Range & conditional headers so interrupted downloads resume from exact byte offset
  const upstreamHeaders = {
    "User-Agent": context.request.headers.get("User-Agent") || "Mozilla/5.0",
    "Accept": context.request.headers.get("Accept") || "*/*",
    "Referer": targetUrl,
  };

  for (const h of ["range", "if-range", "if-none-match", "if-modified-since"]) {
    const val = context.request.headers.get(h);
    if (val) upstreamHeaders[h] = val;
  }

  const fetchInit = {
    method: method === "POST" ? "POST" : "GET",
    headers: upstreamHeaders,
    // Manual redirect handling so POST -> 302 file URL becomes a resumable GET download
    redirect: "manual",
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
    // If a Range request fails mid-download, return 503 so browser pauses/retries instead of saving partial file
    if (context.request.headers.has("range")) {
      return new Response("Network interrupted", { status: 503 });
    }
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

  // Handle upstream 301/302/303/307/308 redirects explicitly
  if (res.status >= 300 && res.status < 400) {
    const locationHeader = res.headers.get("location");
    if (locationHeader) {
      const redirectedUrl = new URL(locationHeader, targetUrl);
      const targetOrigin = new URL(TARGET).origin;

      // If redirected to a file URL on another CDN/storage host or same origin,
      // route through /api/proxy with GET (303) so the browser can pause & resume with Range headers
      const proxiedTarget =
        redirectedUrl.origin === targetOrigin
          ? `${PROXY_BASE}/api/proxy?path=${encodeURIComponent(redirectedUrl.pathname + redirectedUrl.search)}`
          : `${PROXY_BASE}/api/proxy?url=${encodeURIComponent(redirectedUrl.toString())}`;

      return Response.redirect(proxiedTarget, 303);
    }
  }

  // Support external CDN file URLs passed via ?url= from a 303 redirect above
  const directExternalUrl = url.searchParams.get("url");
  if (directExternalUrl) {
    const extRes = await fetch(directExternalUrl, {
      headers: upstreamHeaders,
      redirect: "follow",
    });
    const extHeaders = new Headers(extRes.headers);
    if (!extHeaders.get("accept-ranges")) extHeaders.set("Accept-Ranges", "bytes");
    if (!extHeaders.get("content-disposition")) {
      const cleanName = new URL(directExternalUrl).pathname.split("/").pop() || "video.mp4";
      extHeaders.set("Content-Disposition", `attachment; filename="${cleanName}"`);
    }
    return new Response(extRes.body, {
      status: extRes.status,
      headers: extHeaders,
    });
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const disposition = (res.headers.get("content-disposition") || "").toLowerCase();

  // NEVER treat an HTML response as a binary file download (prevents saving 13.37KB HTML error pages as .mp4)
  const isHtml = contentType.includes("text/html") || contentType.includes("application/xhtml");

  if (!isHtml) {
    const headers = new Headers(res.headers);
    if (!headers.get("accept-ranges")) {
      headers.set("Accept-Ranges", "bytes");
    }
    // Preserve Content-Length so browser detects incomplete downloads instead of marking partial files finished
    const contentLength = res.headers.get("content-length");
    if (contentLength) {
      headers.set("Content-Length", contentLength);
    }
    if (
      !disposition.includes("attachment") &&
      (contentType.startsWith("video/") ||
        contentType.startsWith("audio/") ||
        contentType.includes("application/octet-stream"))
    ) {
      const pathFilename = targetUrlObj.pathname.split("/").pop() || "download.mp4";
      headers.set("Content-Disposition", `attachment; filename="${pathFilename}"`);
    }
    return new Response(res.body, {
      status: res.status,
      headers,
    });
  }

  let html = await res.text();

  const isAsset = (p) =>
    /\.(css|js|mjs|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf|eot|mp4|webm|mp3|wav|ogg|json|xml|apk|zip|pdf|rar|7z|exe|msi|tar|gz|bin|iso|doc|docx|xls|xlsx|ppt|pptx)(\?|$)/i.test(p);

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
