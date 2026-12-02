// functions/api/proxy.js - FINAL FIX
export async function onRequest(context) {
  const TARGET = "https://twolekede.com";
  const PROXY_BASE = "https://fosnalic.pages.dev"; // your Pages domain
  const OLD = "Twolekede";
  const NEW = "Fosnalic_Techs_Ug";

  const url = new URL(context.request.url);
  const path = url.searchParams.get("path") || "/";

  const res = await fetch(TARGET + path, {
    headers: { "User-Agent": "Mozilla/5.0" }
  });

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("text/html")) {
    return new Response(res.body, {
      headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=3600" }
    });
  }

  let html = await res.text();

  // 1. Replace text ONCE on server
  html = html.split(OLD).join(NEW);
  html = html.replace(/Twolekede/gi, NEW);

  // 2. Fix ASSETS to load from twolekede (so it looks exactly original)
  // src="/image.jpg" -> src="https://twolekede.com/image.jpg"
  // href="/style.css" -> href="https://twolekede.com/style.css" BUT NOT for navigation links
  // We handle assets separately:
  html = html.replace(/(src|href)=["']\/(?!api\/proxy)([^"']*)["']/gi, (m, attr, p) => {
    // CSS, JS, images, fonts -> point to twolekede
    if (/\.(css|js|png|jpg|jpeg|webp|svg|ico|woff|woff2|ttf|mp4|mp3)(\?|$)/i.test(p) || attr === "src") {
      return `${attr}="https://twolekede.com/${p}"`;
    }
    // Navigation links -> point to PROXY with full Pages URL (so base bug can't happen)
    return `${attr}="${PROXY_BASE}/api/proxy?path=/${p}"`;
  });

  // 3. Fix full twolekede links: https://twolekede.com/shop -> https://fosnalic.pages.dev/api/proxy?path=/shop
  html = html.replace(/https?:\/\/(www\.)?twolekede\.com(\/[^"'\s]*)/gi, (m, www, p) => {
    if (/\.(css|js|png|jpg|jpeg|webp|svg|ico|woff|woff2|ttf)(\?|$)/i.test(p)) {
      return `https://twolekede.com${p}`; // asset, keep on twolekede
    }
    return `${PROXY_BASE}/api/proxy?path=${p || "/"}`; // page, keep on proxy
  });

  // 4. Fix JS navigation: window.location = "/shop", location.href="/shop", router.push("/shop")
  html = html.replace(/(location\.href|window\.location|location\.assign|location\.replace|router\.push|navigate\()\s*["']\/(?!api\/proxy)([^"']*)["']/gi, `$1"${PROXY_BASE}/api/proxy?path=/$2"`);

  // 5. Fix cards that use onclick / data-href / data-link
  html = html.replace(/(data-href|data-link|data-url)=["']\/(?!api\/proxy)([^"']*)["']/gi, `$1="${PROXY_BASE}/api/proxy?path=/$2"`);

  // 6. NO extra script injected - this was causing ticker/login twice. Server replacement is enough.

  return new Response(html, {
    headers: { "Content-Type": "text/html;charset=UTF-8", "Cache-Control": "no-cache" }
  });
}