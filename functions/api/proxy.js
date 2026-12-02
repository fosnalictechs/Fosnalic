// functions/api/proxy.js
export async function onRequest(context) {
  const TARGET = "https://twolekede.com";
  const OLD = "Fosnalic Techs";
  const NEW = "Fosnalic_Techs_Ug";

  const url = new URL(context.request.url);
  const targetUrl = TARGET + url.pathname.replace("/api/proxy", "") + url.search;

  // If it's the homepage, fetch "/"
  const fetchUrl = url.pathname === "/api/proxy" || url.pathname === "/api/proxy/" 
    ? TARGET + "/" 
    : targetUrl;

  const res = await fetch(fetchUrl, {
    headers: { "User-Agent": "Mozilla/5.0" }
  });

  let html = await res.text();

  // Only replace for HTML
  if (res.headers.get("content-type")?.includes("text/html")) {
    html = html.split(OLD).join(NEW);
    html = html.replace(/Fosnalic\s+Techs/gi, NEW);
    // Fix links so they still work
    html = html.replace(/<head[^>]*>/i, m => m + `<base href="https://twolekede.com/">`);
  }

  return new Response(html, {
    headers: {
      "Content-Type": res.headers.get("content-type") || "text/html",
      "Access-Control-Allow-Origin": "*"
    }
  });
}