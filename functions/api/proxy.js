// functions/api/proxy.js
export async function onRequest(context) {
  const TARGET = "https://twolekede.com";
  const OLD = "Twolekede";
  const NEW = "Fosnalic_Techs_Ug";

  const url = new URL(context.request.url);
  const path = url.searchParams.get("path") || "/";

  const res = await fetch(TARGET + path, {
    headers: { "User-Agent": "Mozilla/5.0" }
  });

  const contentType = res.headers.get("content-type") || "";

  // CSS, JS, images - pass through untouched, so site looks exactly original
  if (!contentType.includes("text/html")) {
    return new Response(res.body, {
      headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=3600" }
    });
  }

  let html = await res.text();
  html = html.split(OLD).join(NEW);
  html = html.replace(/Twolekede/gi, NEW);

  // IMPORTANT: Make all CSS/JS/images load from twolekede.com, so it looks 100% original
  if (!html.toLowerCase().includes("<base")) {
    html = html.replace(/<head[^>]*>/i, m => m + `<base href="https://twolekede.com/">`);
  }

  // Rewrite links so clicking stays inside proxy, not jump out
  // href="/shop" -> href="/api/proxy?path=/shop"
  // href="https://twolekede.com/shop" -> href="/api/proxy?path=/shop"
  html = html.replace(/href="https:\/\/twolekede\.com(\/[^"]*)"/gi, 'href="/api/proxy?path=$1"');
  html = html.replace(/href="\/([^"]*)"/gi, 'href="/api/proxy?path=/$1"');
  html = html.replace(/href='\/([^']*)'/gi, "href='/api/proxy?path=/$1'");

  // Safe text fixer - only for text that loads later via JS, runs once per node
  const fix = `<script>
    function safeReplace(){
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
      let node;
      while(node = walker.nextNode()){
        if(node.parentNode.tagName === "SCRIPT" || node.parentNode.tagName === "STYLE") continue;
        if(node.nodeValue.includes("Twolekede")){
          node.nodeValue = node.nodeValue.split("Twolekede").join("Fosnalic_Techs_Ug");
        }
      }
      if(document.title.includes("Twolekede")) document.title = document.title.split("Twolekede").join("Fosnalic_Techs_Ug");
    }
    safeReplace();
    // Only watch for new nodes, don't re-run on whole page
    new MutationObserver((muts)=>{
      for(const m of muts){ for(const n of m.addedNodes){ if(n.nodeType===3 && n.nodeValue.includes("Twolekede")) n.nodeValue = n.nodeValue.split("Twolekede").join("Fosnalic_Techs_Ug"); } }
    }).observe(document.body, {childList:true, subtree:true});
  <\/script>`;

  if (html.includes("</body>")) html = html.replace("</body>", fix + "</body>");
  else html += fix;

  return new Response(html, {
    headers: { "Content-Type": "text/html;charset=UTF-8", "Cache-Control": "no-cache" }
  });
}