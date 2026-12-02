// functions/api/proxy.js - works for ANY path, no hardcoded pages
export async function onRequest(context) {
  const TARGET = "https://twolekede.com";
  const OLD = "Twolekede";
  const NEW = "Fosnalic Techs Ug";

  const url = new URL(context.request.url);
  const path = url.searchParams.get("path") || "/"; // <-- whatever page is requested

  const res = await fetch(TARGET + path, {
    headers: { "User-Agent": "Mozilla/5.0" }
  });

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("text/html")) {
    return new Response(res.body, { headers: { "Content-Type": contentType } });
  }

  let html = await res.text();
  html = html.split(OLD).join(NEW);
  html = html.replace(/Fosnalic\s+Techs/gi, NEW);

  return new Response(html, {
    headers: { "Content-Type": "text/html;charset=UTF-8" }
  });
}