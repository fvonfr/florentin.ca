// Local, explicit publication of the reader edition; never pushes or reads author notes.
// Usage from a checkout of the site: node tools/publish-shadow.mjs /path/to/private/manuscript [YYYY-MM-DD]
import fs from 'node:fs';
import path from 'node:path';
function generateShadow(source,site,date) {
 const esc=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
 const inline=s=>esc(s).replace(/\*\*([^*]+)\*\*/g,"<strong>$1</strong>").replace(/\*([^*]+)\*/g,"<em>$1</em>").replace(/`([^`]+)`/g,"<code>$1</code>");
 const slug=p=>p.split("/").pop().replace(".md","");
 const root="fiction/shadow-of-victory/";
 const chapterPaths=Object.keys(source).filter(p=>/^chapters\/(?:prologue|chapter-\d{2,})\.md$/.test(p)).sort((a,b)=>a.includes("prologue")?-1:b.includes("prologue")?1:Number(a.match(/(\d+)\.md$/)[1])-Number(b.match(/(\d+)\.md$/)[1]));
 if(!chapterPaths.length||!chapterPaths[0].includes("prologue"))throw Error("Missing prologue");
 function parse(p,index){
  const s=source[p].replace(/\r\n/g,"\n");
  const match=s.match(/^# (?:Chapter [^\n]+|Prologue:[^\n]+)$/m);
  const end=s.match(/^## (?:Development notes|Notes for Florentin)\b.*$/mi);
  if(!match||!end)throw Error("Unknown manuscript format, refusing to publish "+p);
  const raw=s.slice(match.index+match[0].length,end.index).trim().replace(/^> [^\n]*(?:\n> [^\n]*)*\n+/,"").trim().replace(/\n---\s*$/,"").trim();
  if(!raw||/^# /m.test(raw)||/^(?:##|[-*] |```)/m.test(raw))throw Error("Unexpected manuscript markup "+p);
  let parts=raw.split(/\n\s*\n/), html=parts.map(par=>{
    if(par.trim()==="---")return '<hr class="break" aria-label="Scene break">';
    if(par.startsWith(">"))return "<blockquote>"+par.split(/\n>\s*\n/).map(x=>"<p>"+inline(x.split("\n").map(l=>l.replace(/^>\s?/,"")).join(" ").trim())+"</p>").join("")+"</blockquote>";
    return "<p>"+inline(par.replace(/\n/g," "))+"</p>";
  });
  const words=(raw.match(/[\p{L}\p{N}]+(?:[’'\-][\p{L}\p{N}]+)*/gu)||[]).length;
  if(index!==0&&Number(p.match(/(\d+)\.md$/)[1])!==index)throw Error("Missing numbered chapter before "+p);
  return {p,slug:slug(p),title:match[0].slice(2),raw,html:parts.length?html.join("\n      "):"",words,minutes:Math.max(1,Math.round(words/220)),book:index<=20?"I":"II"};
 }
 const chapters=chapterPaths.map(parse);const output={};
 const count=chapters.length-1,book1=chapters.filter(c=>c.book==="I"),book2=chapters.filter(c=>c.book==="II"),total=chapters.reduce((n,c)=>n+c.words,0);
 const fmt=n=>Math.round(n/1000).toLocaleString("en-US")+" thousand";
 const wordsFmt=n=>(Math.round(n/1000)*1000).toLocaleString("en-US");
 const template=site[root+"chapter-20.html"];
 if(!template.includes('<article class="reading">'))throw Error("Reader template changed");
 function readerNav(c,i) {
 const prev=chapters[i-1],next=chapters[i+1];
 return `<div class="reader-nav">${prev?`<a href="${prev.slug}.html" class="btn btn-outline-primary">← Previous</a>`:""}<a href="../shadow-of-victory.html" class="btn btn-outline-secondary">Contents</a>${next?`<a href="${next.slug}.html" class="btn btn-primary">${c.book!==next.book?"Continue to Book II":"Next chapter"} →</a>`:`<span class="status">More chapters to come</span>`}</div>`;
 }
 for(const [i,c] of chapters.entries()){
  let page=template.replace(/<title>[\s\S]*?<\/title>/,`<title>${esc(c.title)} | The Shadow of Victory - Florentin von Frankenberg</title>`)
   .replace(/<meta name="description" content="[^"]*">/,`<meta name="description" content="Book ${c.book} of The Shadow of Victory. ${esc(c.title)}.">`)
   .replace(/<p class="kicker"><a href="\.\.\/shadow-of-victory.html">[^<]*<\/a><\/p>/,`<p class="kicker"><a href="../shadow-of-victory.html">The Shadow of Victory · Book ${c.book}</a></p>`)
   .replace(/(<main class="container fiction">[\s\S]*?<h1>)[\s\S]*?(<\/h1>)/,(_,a,b)=>a+esc(c.title)+b)
   .replace(/<p class="status">[\s\S]*?<\/p>/,`<p class="status">About ${c.minutes} minutes to read · Unofficial fan fiction draft</p>`)
   .replace(/<article class="reading">[\s\S]*?<\/article>/,()=>`<article class="reading">${c.html}</article>`)
   .replace(/<div class="reader-nav">[\s\S]*?<\/div>/,()=>readerNav(c,i));
  if(!page.includes(c.html))throw Error("Failed to insert manuscript "+c.p);
  output[root+c.slug+".html"]=page;
 }
 const contents=arr=>`<ol class="contents">${arr.map(c=>`<li><a href="shadow-of-victory/${c.slug}.html">${esc(c.title)} <span>About ${c.minutes} min</span></a></li>`).join("\n")}</ol>`;
 const companion=`<section aria-labelledby="companions-title" class="shadow-companions">
    <h2 id="companions-title">Explore the world</h2>
    <p>Technical and visual companions to the novel. These are fictional working designs of Aiwë before later modifications; they contain some Book I details, but no unreleased plot notes.</p>
    <div class="shadow-companion-grid">
      <article><h3><a href="shadow-of-victory/aiwe-3d/index.html">Aiwë in 3D</a></h3><p>Rotate, zoom and inspect the original 33 m airship or its 36 m variant.</p></article>
      <article><h3><a href="shadow-of-victory/aiwe-schematic.html">Engineering drawings</a></h3><p>Side elevation, cross-section, deck plan, lift, power and fuel budgets.</p></article>
      <article><h3><a href="shadow-of-victory/aiwe-specification.html">Engineering specification</a></h3><p>Detailed working calculations, operating assumptions and design notes.</p></article>
      <article><h3><a href="shadow-of-victory/transport-map.html">Transport network</a></h3><p>A schematic of the railways, roads and major crossings of this alternate Middle-earth.</p></article>
    </div>
  </section>`;
 const landing=site["fiction/shadow-of-victory.html"].replace(/<p class="status">[^<]*<\/p>/,`<p class="status">Book I complete · Book II in progress · Prologue and ${count} chapters · Approximately ${wordsFmt(total)} words · Updated ${date}.</p>`)
 .replace(/<section aria-labelledby="companions-title" class="shadow-companions">[\s\S]*?<\/section>\s*/,"")
 .replace(/<h2>Contents<\/h2>[\s\S]*?<\/main>/,()=>`${companion}\n    <h2>Contents</h2>\n    <h3>Book I <span class="status">· ${wordsFmt(book1.reduce((a,c)=>a+c.words,0))} words</span></h3>\n    ${contents(book1)}\n    ${book2.length?`<h3>Book II <span class="status">· ${wordsFmt(book2.reduce((a,c)=>a+c.words,0))} words · in progress</span></h3>\n    ${contents(book2)}`:""}\n  </main>`);
 output["fiction/shadow-of-victory.html"]=landing;
 output["fiction.html"]=site["fiction.html"].replace(/Alternate-history fantasy · Book I(?: and II)?/,"Alternate-history fantasy · Books I and II").replace(/Alternate-history fantasy · Books I and II/,"Alternate-history fantasy · Books I and II").replace(/Unofficial fan fiction · Prologue and \d+ chapters/,"Unofficial fan fiction · Prologue and "+count+" chapters").replace(/>Read Book I</,">Read the story<");
 const styles=`\n/* Shadow of Victory companion pages */\n.fiction .shadow-companions {margin: 2rem 0 2.5rem;}\n.fiction .shadow-companion-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:12px;}\n.fiction .shadow-companion-grid article {border:1px solid #dedfe2;border-radius:8px;padding:18px;background:#f8fafb;}\n.fiction .shadow-companion-grid h3 {font-size:1.15rem;margin:0 0 .4rem;}\n.fiction .shadow-companion-grid p {margin:0;}\n.fiction .tech {max-width:900px;margin:1.5rem auto;}\n.fiction .tech h2 {margin-top:2rem;font-size:1.5rem;}\n.fiction .tech .table-wrap {overflow-x:auto;margin:1rem 0;}\n.fiction .tech table {border-collapse:collapse;width:100%;font-size:.95rem;}\n.fiction .tech th,.fiction .tech td {padding:.65rem;border:1px solid #dbe1e5;vertical-align:top;}\n.fiction .tech th {background:#edf2f4;}\n.fiction .tech td:first-child {min-width:115px;}\n.fiction .map-preview {width:100%;height:auto;border:1px solid #dbe1e5;border-radius:8px;}\n`;
 output["css/fiction.css"]=site["css/fiction.css"].split("\n/* Shadow of Victory companion pages */")[0]+styles;
 // Companion shell uses existing site styling and navigation, not the reader typography.
 function companionPage(title,content){
  return template.replace(/<title>[\s\S]*?<\/title>/,`<title>${esc(title)} | The Shadow of Victory - Florentin von Frankenberg</title>`)
   .replace(/<meta name="description" content="[^"]*">/,`<meta name="description" content="${esc(title)} — fictional worldbuilding companion.">`)
   .replace(/<main class="container fiction">[\s\S]*?<\/main>/,()=>`<main class="container fiction"><p class="kicker"><a href="../shadow-of-victory.html">← The Shadow of Victory</a></p><h1>${esc(title)}</h1>${content}<p class="status mt-4">Unofficial, noncommercial fan fiction based on J.R.R. Tolkien’s <em>The Lord of the Rings</em>. Not affiliated with or endorsed by the Tolkien Estate or any rights holder.</p></main>`);
 }
 const spec=source["worldbuilding/aiwe-spec.md"];if(!spec.includes("## Reconciling with the manuscript"))throw Error("Review new specification format manually");
 const clean=spec.replace(/^# [^\n]+\n+/,"").replace(/^\*[^\n]+\*\n+/,"").replace(/^## Reconciling with the manuscript[\s\S]*?(?=^## Real-world yardsticks)/m,"").trim();
 function renderSpec(s){
  const lines=s.split("\n"), out=[];for(let i=0;i<lines.length;){let line=lines[i].trim();if(!line){i++;continue;}
   if(line.startsWith("|")){const group=[];while(i<lines.length&&lines[i].trim().startsWith("|"))group.push(lines[i++].trim());const rows=group.map(l=>l.slice(1,-1).split("|").map(x=>x.trim()));const header=rows.shift();if(!rows[0]?.every(x=>/^:?-+:?$/.test(x)))throw Error("Unexpected table");rows.shift();out.push(`<div class="table-wrap"><table><thead><tr>${header.map(x=>`<th scope="col">${inline(x)}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(x=>`<td>${inline(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);continue;}
   if(/^##+ /.test(line)){const [h,txt]=line.match(/^(##+) (.*)$/).slice(1);out.push(`<h${h.length}>${inline(txt)}</h${h.length}>`);i++;continue;}
   if(/^(- |\d+\. )/.test(line)){const ordered=/^\d+\. /.test(line),rx=ordered?/^\d+\. /:/^- /,tag=ordered?"ol":"ul",items=[];while(i<lines.length&&rx.test(lines[i].trim()))items.push(`<li>${inline(lines[i++].trim().replace(rx,""))}</li>`);out.push(`<${tag}>${items.join("")}</${tag}>`);continue;}
   const para=[];while(i<lines.length&&lines[i].trim()&&!/^(?:\||##+ |- |\d+\. )/.test(lines[i].trim()))para.push(lines[i++].trim());out.push(`<p>${inline(para.join(" "))}</p>`);
  }return out.join("\n");
 }
 output[root+"aiwe-specification.html"]=companionPage("Aiwë — engineering specification",`<p class="lede">A fictional engineering study, dated 20 December 2026, of the original and lengthened airship. These working estimates predate Aearon's later hull changes; figures are provisional, not a real-world construction or flight guide.</p><p><a href="aiwe-schematic.html">View the engineering drawings</a> · <a href="aiwe-3d/index.html">Explore the 3D model</a></p><article class="tech">${renderSpec(clean)}</article>`);
 let schematic=source["worldbuilding/aiwe-schematic.html"].replace(/<meta name="claude:search"[^>]*>/,"").replace("<h1>Aiwë flies without magic</h1>",'<p><a href="../shadow-of-victory.html">← The Shadow of Victory</a> · <a href="aiwe-specification.html">Full specification</a> · <a href="aiwe-3d/index.html">3D viewer</a></p><h1>Aiwë — engineering drawings</h1><p>Fictional working engineering proposal for the 33 m and 36 m variants, before later hull changes. Provisional estimates, not a real-world construction or flight guide.</p>').replace(/<a href="#text">[^<]*<\/a>/,"");
 schematic=schematic.replace(/<section id="text">[\s\S]*?(?=<h3>Real yardsticks<\/h3>)/,'<section><h2>Historical comparisons</h2>\n').replace(/Source figures and arithmetic: worldbuilding\/aiwe-spec\.md in the story repository\./,'Source figures and arithmetic: <a href="aiwe-specification.html">engineering specification</a>.');
 output[root+"aiwe-schematic.html"]=schematic;
 let viewer=source["worldbuilding/aiwe-3d/index.html"].replace(/<meta name="claude:search"[^>]*>/,"").replace("<h1>Aiwë in 3D</h1>",'<h1>Aiwë in 3D</h1>').replace('<div class="body">\n<p>','<div class="body">\n<p><a href="../../shadow-of-victory.html">← Back to the story</a> · <a href="../aiwe-schematic.html">Drawings</a></p><p>Fictional working model of the original and lengthened designs; later hull changes are not shown.</p>\n<p>').replace('Loading the 3D model…','Loading the 3D model… <noscript>Enable JavaScript to view the model. <a href="../aiwe-schematic.html">View the drawings instead.</a></noscript>');
 output[root+"aiwe-3d/index.html"]=viewer;
 output[root+"aiwe-3d/aiwe-model.js"]=source["worldbuilding/aiwe-3d/aiwe-model.js"];
 output[root+"transport-network.svg"]=source["worldbuilding/transport-network.svg"];
 output[root+"transport-map.html"]=companionPage("Transport network of the Reunited Kingdom",`<p class="lede">A fictional schematic of the transport geography in this alternate Third Age. The railways, restored roads and stations are worldbuilding inventions; this is not a scale map of Tolkien's original Middle-earth.</p><p><a href="transport-network.svg">Open the full-size map</a></p><a href="transport-network.svg"><img class="map-preview" src="transport-network.svg" alt="Schematic map of the rail and road transport network of the Reunited Kingdom and its neighbours."></a>`);
 let sm=site["sitemap.xml"].replace(/<url>\s*<loc>https:\/\/florentin\.ca\/fiction\/shadow-of-victory(?:\.html|\/[^<]*)<\/loc>[\s\S]*?<\/url>\s*/g,"").replace(/(<loc>https:\/\/florentin\.ca\/fiction\.html<\/loc>\s*<lastmod>)[^<]+/,`$1${date}`);
 const publicHTML=Object.keys(output).filter(p=>p.startsWith("fiction/shadow-of-victory")&&p.endsWith(".html"));
 sm=sm.replace("</urlset>",publicHTML.map(p=>`  <url>\n    <loc>https://florentin.ca/${p}</loc>\n    <lastmod>${date}</lastmod>\n    <priority>0.64</priority>\n  </url>`).join("\n")+"\n</urlset>");
 output["sitemap.xml"]=sm;
 return {output,chapters,total,book1:book1.reduce((n,c)=>n+c.words,0),book2:book2.reduce((n,c)=>n+c.words,0)};
}
const privateRoot=process.argv[2]; if(!privateRoot)throw Error('Supply a local checkout of the private story repository.');
const date=process.argv[3]||new Date().toISOString().slice(0,10); if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Use YYYY-MM-DD for release date.');
const source={}; for(const f of fs.readdirSync(path.join(privateRoot,'chapters')).filter(x=>/^(?:prologue|chapter-\d{2,})\.md$/.test(x))){source['chapters/'+f]=fs.readFileSync(path.join(privateRoot,'chapters',f),'utf8');}
for(const p of ["worldbuilding/aiwe-3d/index.html","worldbuilding/aiwe-schematic.html","worldbuilding/aiwe-spec.md","worldbuilding/transport-network.svg","worldbuilding/aiwe-3d/aiwe-model.js"])source[p]=fs.readFileSync(path.join(privateRoot,p),'utf8');
const site={};for(const p of ["fiction/shadow-of-victory.html","fiction/shadow-of-victory/chapter-20.html","fiction.html","sitemap.xml","css/fiction.css"])site[p]=fs.readFileSync(p,'utf8');
const release=generateShadow(source,site,date);for(const [p,s] of Object.entries(release.output)){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,s);}
console.log('Rendered '+release.chapters.length+' manuscript pages and companions. Inspect git diff before committing; the private source remains untouched.');
