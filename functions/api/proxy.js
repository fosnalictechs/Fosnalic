// functions/api/proxy.js - FIXED, no overlay
export async function onRequest(context) {
  const TARGET = "https://twolekede.com";
  const OLD = "Twolekede"; // <-- THIS is what you want to change
  const NEW = "Fosnalic_Techs_Ug"; // <-- to THIS

  const url = new URL(context.request.url);
  const path = url.searchParams.get("path") || "/";

  const res = await fetch(TARGET + path, {
    headers: { "User-Agent": "Mozilla/5.0" }
  });

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("text/html")) {
    return new Response(res.body, { headers: { "Content-Type": contentType } });
  }

  let html = await res.text();
  // Only replace in proxy, ONCE - not again in viewer
  html = html.split(OLD).join(NEW);
  html = html.replace(/Twolekede/gi, NEW);

  return new Response(html, {
    headers: { "Content-Type": "text/html;charset=UTF-8" }
  });
}