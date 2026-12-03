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

  // Forward extra query parameters (such as ?q= from GET search forms) to targetUrl
  if (method === "GET") {
    for (const [key, val] of url.searchParams.entries()) {
      if (key !== "path" && !targetUrlObj.searchParams.has(key)) {
        targetUrlObj.searchParams.set(key, val);
      }
    }
  }

  const targetUrl = targetUrlObj.toString();

  const fetchInit = {
    method: method === "POST" ? "POST" : "GET",
    headers: {
      "User-Agent": context.request.headers.get("User-Agent") || "Mozilla/5.0",
      "Accept": context.request.headers.get("Accept") || "text/html,*/*;q=0.8",
      "Referer": targetUrl,
    },
    redirect: "follow",
  };

  if (method === "POST") {
    const incomingContentType = context.request.headers.get("content-type");
    if (incomingContentType) {
      fetchInit.headers["Content-Type"] = incomingContentType;
    }
    fetchInit.body = await context.request.arrayBuffer();
  }

  const res = await fetch(targetUrl, fetchInit);

  const isAsset = (p) =>
    /\.(css|js|mjs|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf|eot|mp4|webm|mp3|wav|ogg|json|xml|apk|zip|pdf|rar|7z|exe|msi|tar|gz|bin|iso|doc|docx|xls|xlsx|ppt|pptx)(\?|$)/i.test(p);

  const contentType = res.headers.get("content-type") || "";
  const disposition = res.headers.get("content-disposition") || "";

  const isActualFileResponse =
    disposition.toLowerCase().includes("attachment") ||
    (!contentType.toLowerCase().includes("text/html") &&
      !contentType.toLowerCase().includes("application/xhtml"));

  if (isActualFileResponse && method === "POST") {
    const headers = new Headers(res.headers);
    if (!headers.get("content-disposition")) {
      const idMatch = rawPath.match(/[?&]id=([^&]+)/i);
      headers.set("Content-Disposition", `attachment; filename="download_${idMatch ? idMatch[1] : "file"}"`);
    }
    headers.set("Cache-Control", "no-cache");
    return new Response(res.body, {
      status: res.status,
      headers,
    });
  }

  if (!contentType.toLowerCase().includes("text/html")) {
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

  // 4. Rewrite <form> actions and add hidden "path" input for GET forms so query params survive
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

  // 6. Rewrite remaining full twolekede.com URLs through /api/proxy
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
