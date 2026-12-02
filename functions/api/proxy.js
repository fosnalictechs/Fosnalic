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
      "Referer": targetUrl,
    },
    redirect: "follow",
  });

  const isAsset = (p) =>
    /\.(css|js|mjs|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf|eot|mp4|webm|mp3|wav|ogg|json|xml|apk|zip|pdf|rar|7z|exe|msi|tar|gz|bin|iso|doc|docx|xls|xlsx|ppt|pptx)(\?|$)/i.test(p);

  const isDownloadPath = (pathAndQuery) =>
    /\/(download|dl|get|file|get-file|export|attachment)(\.php|\/|\?|$)/i.test(pathAndQuery) ||
    /[?&](download|dl|file|attachment)=/i.test(pathAndQuery);

  const isDownloadLink = (hrefStr, resolvedUrl) => {
    const fullPath = resolvedUrl.pathname + resolvedUrl.search;
    return isAsset(fullPath) || isDownloadPath(fullPath) || /\bdownload\b/i.test(hrefStr);
  };

  // If this request is for a download endpoint, stream it through the proxy as an attachment
  // so the user stays on fosnalic.pages.dev while the file downloads.
  const requestedFullPath = new URL(targetUrl).pathname + new URL(targetUrl).search;
  if (isDownloadPath(requestedFullPath)) {
    const headers = new Headers(res.headers);
    const filenameMatch =
      headers.get("content-disposition")?.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
    const fallbackName = `download_${requestedFullPath.match(/id=([^&]+)/i)?.[1] || "file"}`;
    const filename = filenameMatch ? filenameMatch[1] : fallbackName;

    if (!headers.get("content-disposition")) {
      headers.set("Content-Disposition", `attachment; filename="${filename}"`);
    }
    if (!headers.get("content-type") || headers.get("content-type").includes("text/html")) {
      headers.set("Content-Type", "application/octet-stream");
    }
    headers.set("Cache-Control", "no-cache");

    return new Response(res.body, {
      status: res.status,
      headers,
    });
  }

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

  // 2. Ensure viewport is set so layout fits small screens properly
  if (!/<meta\s+name=["']viewport["']/i.test(html)) {
    html = html.replace(
      /<head([^>]*)>/i,
      `<head$1><meta name="viewport" content="width=device-width, initial-scale=1.0">`
    );
  }

  // 3. Inject <base> pointing to the target page so relative assets resolve properly
  if (!/<base\s/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1><base href="${targetUrl}">`);
  }

  // 4. Rewrite src and href attributes (keep downloads routed through /api/proxy in-frame)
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

    if (attr.toLowerCase() === "href" && sameOrigin && isDownloadLink(val, resolved)) {
      return `href="${toProxyUrl(val)}" target="_self"`;
    }

    if (attr.toLowerCase() === "src" || isAsset(resolved.pathname)) {
      return `${attr}="${toAssetUrl(val)}"`;
    }

    if (sameOrigin) {
      return `${attr}="${toProxyUrl(val)}"`;
    }

    return match;
  });

  // 5. Rewrite remaining full twolekede.com URLs through /api/proxy
  html = html.replace(/https?:\/\/(?:www\.)?twolekede\.com([^\s"'<>`]*)/gi, (match, rest) => {
    const cleanRest = rest || "/";
    if (isAsset(cleanRest)) {
      return `${TARGET}${cleanRest}`;
    }
    return `${PROXY_BASE}/api/proxy?path=${encodeURIComponent(cleanRest)}`;
  });

  // 6. Rewrite CSS url(...) references
  html = html.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (match, u) => {
    if (u.startsWith("data:") || u.startsWith("http")) return match;
    return `url("${toAssetUrl(u)}")`;
  });

  // 7. Rewrite common data-* navigation attributes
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
