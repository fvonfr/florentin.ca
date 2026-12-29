// Local, explicit publication of the reader edition; never pushes or reads author notes.
// Usage: node tools/publish-shadow.mjs /path/to/private/manuscript [YYYY-MM-DD] [--check] [--source-commit SHA]
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SHA = /^[a-f0-9]{40}$/i;
const chapterPattern = /^chapters\/(?:prologue|chapter-\d{2,})\.md$/;
const companions = [
 "worldbuilding/aiwe-3d/index.html", "worldbuilding/aiwe-schematic.html",
 "worldbuilding/aiwe-spec.md", "worldbuilding/aiwe-range.md",
 "worldbuilding/transport-network.svg", "worldbuilding/aiwe-3d/aiwe-model.js"
];
const siteInputs = ["fiction/shadow-of-victory.html","fiction/shadow-of-victory/chapter-20.html","fiction.html","sitemap.xml","css/fiction.css"];
const manifestPath = "fiction/shadow-of-victory/release.json";
const bookNames = ["One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten"];
const bookRomans = ["I","II","III","IV","V","VI","VII","VIII","IX","X"];
const hash = content => createHash("sha256").update(content,"utf8").digest("hex");
function generateShadow(source,site,date,sourceCommit) {
 const esc=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
 const inline=s=>esc(s).replace(/\*\*([^*]+)\*\*/g,"<strong>$1</strong>").replace(/\*([^*]+)\*/g,"<em>$1</em>").replace(/`([^`]+)`/g,"<code>$1</code>");
 const slug=p=>p.split("/").pop().replace(".md","");
 const root="fiction/shadow-of-victory/";
 const chapterPaths=Object.keys(source).filter(p=>chapterPattern.test(p)).sort((a,b)=>a.includes("prologue")?-1:b.includes("prologue")?1:Number(a.match(/(\d+)\.md$/)[1])-Number(b.match(/(\d+)\.md$/)[1]));
 if(!chapterPaths.length||!chapterPaths[0].includes("prologue"))throw Error("Missing prologue");
 let currentBook=0;
 function parse(p,index){
  const s=source[p].replace(/\r\n/g,"\n");
  const match=s.match(/^# (?:Chapter [^\n]+|Prologue:[^\n]+)$/m);
  const end=s.match(/^---[ \t]*\n[ \t]*\n## (?:Development notes|Notes for Florentin)\b.*$/mi);
  if(!match||!end||end.index<=match.index)throw Error("Unknown manuscript format, refusing to publish "+p);
  const marker=s.slice(0,match.index).match(/^# Book (\w+)$/m);
  if(marker){
   const n=bookNames.indexOf(marker[1]);
   if(n<0||(n!==currentBook+1&&!(index===0&&n===0)))throw Error("Unexpected book marker in "+p);
   currentBook=n;
  }
  // Fail closed if the established Book Two boundary is accidentally removed.
  if(index===21&&currentBook===0)throw Error("Missing Book Two heading in "+p);
  if(!s.slice(match.index+match[0].length,end.index).trim().startsWith(">"))throw Error("Missing draft metadata in "+p);
  const raw=s.slice(match.index+match[0].length,end.index).trim().replace(/^> [^\n]*(?:\n> [^\n]*)*\n+/,"").trim().replace(/\n---\s*$/,"").trim();
  if(!raw||/^# /m.test(raw)||/^(?:##|[-*] |```)/m.test(raw))throw Error("Unexpected manuscript markup "+p);
  let parts=raw.split(/\n\s*\n/), html=parts.map(par=>{
    if(par.trim()==="---")return '<hr class="break" aria-label="Scene break">';
    if(par.startsWith(">"))return "<blockquote>"+par.split(/\n>\s*\n/).map(x=>"<p>"+inline(x.split("\n").map(l=>l.replace(/^>\s?/,"")).join(" ").trim())+"</p>").join("")+"</blockquote>";
    return "<p>"+inline(par.replace(/\n/g," "))+"</p>";
  });
  const words=(raw.match(/[\p{L}\p{N}]+(?:[’'\-][\p{L}\p{N}]+)*/gu)||[]).length;
  if(index!==0&&Number(p.match(/(\d+)\.md$/)[1])!==index)throw Error("Missing numbered chapter before "+p);
  return {p,slug:slug(p),title:match[0].slice(2),raw,html:parts.length?html.join("\n      "):"",words,minutes:Math.max(1,Math.round(words/220)),book:bookRomans[currentBook]};
 }
 const chapters=chapterPaths.map(parse);const output={};
 const count=chapters.length-1,total=chapters.reduce((n,c)=>n+c.words,0);
 const groups=bookRomans.map(book=>({book,chapters:chapters.filter(c=>c.book===book)})).filter(g=>g.chapters.length)
  .map(g=>({...g,words:g.chapters.reduce((n,c)=>n+c.words,0)}));
 const currentBookName=groups.at(-1).book;
 const releaseStatus=groups.length>1?`Book I${groups.length>2?"–"+groups.at(-2).book:""} complete · Book ${currentBookName} in progress`:"Book I in progress";
 const wordsFmt=n=>(Math.round(n/1000)*1000).toLocaleString("en-US");
 const template=site[root+"chapter-20.html"];
 if(!template.includes('<article class="reading">'))throw Error("Reader template changed");
 function readerNav(c,i) {
 const prev=chapters[i-1],next=chapters[i+1];
 return `<div class="reader-nav">${prev?`<a href="${prev.slug}.html" class="btn btn-outline-primary">← Previous</a>`:""}<a href="../shadow-of-victory.html" class="btn btn-outline-secondary">Contents</a>${next?`<a href="${next.slug}.html" class="btn btn-primary">${c.book!==next.book?"Continue to Book "+next.book:"Next chapter"} →</a>`:`<span class="status">More chapters to come</span>`}</div>`;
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
    <p>Technical and visual companions to the novel. These are fictional working designs and engineering studies of Aiwë. They include details from Books I and II but no unpublished plot notes.</p>
    <div class="shadow-companion-grid">
      <article><h3><a href="shadow-of-victory/aiwe-3d/index.html">Aiwë in 3D</a></h3><p>Rotate, zoom and inspect the original 33 m airship or its 36 m variant.</p></article>
      <article><h3><a href="shadow-of-victory/aiwe-schematic.html">Engineering drawings</a></h3><p>Side elevation, cross-section, deck plan, lift, power and fuel budgets.</p></article>
      <article><h3><a href="shadow-of-victory/aiwe-specification.html">Engineering specification</a></h3><p>Detailed working calculations, operating assumptions and design notes.</p></article>
      <article><h3><a href="shadow-of-victory/aiwe-range.html">Range and fuel economy</a></h3><p>Best-range speed, power, fuel consumption and sensitivity to wind for the Book II voyage.</p></article>
      <article><h3><a href="shadow-of-victory/transport-map.html">Transport network</a></h3><p>A schematic of the railways, roads and major crossings of this alternate Middle-earth.</p></article>
    </div>
  </section>`;
 const landing=site["fiction/shadow-of-victory.html"].replace(/<p class="status">[^<]*<\/p>/,`<p class="status">${releaseStatus} · Prologue and ${count} chapters · Approximately ${wordsFmt(total)} words · Updated ${date}.</p>`)
 .replace(/<p class="status shadow-release">[\s\S]*?<\/p>\s*/g,"")
 .replace(/(<p class="status">[^<]*<\/p>)/,(_,status)=>status+`\n    <p class="status shadow-release"><a href="shadow-of-victory/release.json">Reader edition</a> · Manuscript revision <code>${sourceCommit.slice(0,12)}</code></p>`)
 .replace(/<section aria-labelledby="companions-title" class="shadow-companions">[\s\S]*?<\/section>\s*/,"")
 .replace(/<h2>Contents<\/h2>[\s\S]*?<\/main>/,()=>`${companion}\n    <h2>Contents</h2>\n    ${groups.map(g=>`<h3>Book ${g.book} <span class="status">· ${wordsFmt(g.words)} words${g.book===currentBookName?" · in progress":""}</span></h3>\n    ${contents(g.chapters)}`).join("\n    ")}\n  </main>`);
 output["fiction/shadow-of-victory.html"]=landing;
 output["fiction.html"]=site["fiction.html"].replace(/Alternate-history fantasy · Books? [IVX]+(?: and [IVX]+|–[IVX]+)?/,groups.length===1?"Alternate-history fantasy · Book I":`Alternate-history fantasy · Books I${groups.length===2?" and II":"–"+currentBookName}`).replace(/Unofficial fan fiction · Prologue and \d+ chapters/,"Unofficial fan fiction · Prologue and "+count+" chapters").replace(/>Read Book I</,">Read the story<");
 const styles=`\n/* Shadow of Victory companion pages */\n.fiction .shadow-companions {margin: 2rem 0 2.5rem;}\n.fiction .shadow-companion-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:12px;}\n.fiction .shadow-companion-grid article {border:1px solid #dedfe2;border-radius:8px;padding:18px;background:#f8fafb;}\n.fiction .shadow-companion-grid h3 {font-size:1.15rem;margin:0 0 .4rem;}\n.fiction .shadow-companion-grid p {margin:0;}\n.fiction .tech {max-width:900px;margin:1.5rem auto;}\n.fiction .tech h2 {margin-top:2rem;font-size:1.5rem;}\n.fiction .tech .table-wrap {overflow-x:auto;margin:1rem 0;}\n.fiction .tech table {border-collapse:collapse;width:100%;font-size:.95rem;}\n.fiction .tech th,.fiction .tech td {padding:.65rem;border:1px solid #dbe1e5;vertical-align:top;}\n.fiction .tech th {background:#edf2f4;}\n.fiction .tech td:first-child {min-width:115px;}\n.fiction .map-preview {width:100%;height:auto;border:1px solid #dbe1e5;border-radius:8px;}\n`;
 output["css/fiction.css"]=site["css/fiction.css"].split("\n/* Shadow of Victory companion pages */")[0]+styles;
 // Companion shell uses existing site styling and navigation, not the reader typography.
 function companionPage(title,content){
  return template.replace(/<title>[\s\S]*?<\/title>/,`<title>${esc(title)} | The Shadow of Victory - Florentin von Frankenberg</title>`)
   .replace(/<meta name="description" content="[^"]*">/,`<meta name="description" content="${esc(title)} — fictional worldbuilding companion.">`)
   .replace(/<body class="site reader">/,'<body class="site detail">')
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
 output[root+"aiwe-specification.html"]=companionPage("Aiwë — engineering specification",`<p class="lede">A fictional engineering study, dated 20 December 2026, of the original and lengthened airship. These working estimates predate Aearon's later hull changes; figures are provisional, not a real-world construction or flight guide.</p><p><a href="aiwe-schematic.html">View the engineering drawings</a> · <a href="aiwe-3d/index.html">Explore the 3D model</a></p><article class="tech">${renderSpec(clean).replace("[aiwe-range.md](aiwe-range.md)",'<a href="aiwe-range.html">the Book II range study</a>')}</article>`);
 // Explicitly reviewed reader-facing range sections. Fail closed if the note's structure changes.
 const range=source["worldbuilding/aiwe-range.md"].replace(/\r\n/g,"\n");
 const rangeHeadings=["Answer","How sure are these numbers","Why there is a best speed","Working","The load leaving Khazad-dûm (Chapter 26)","With wind","Assumptions and limits"];
 const rangeSections=[...range.matchAll(/^## (.+)$/gm)];
 if(rangeSections.map(m=>m[1]).join("|")!==rangeHeadings.join("|"))throw Error("Review the changed range note headings before publishing");
 const rangeText=range.slice(rangeSections[0].index).trim()
  .replace(" The story can fix a range anywhere in this band without breaking physics.","")
  .replace("The decision of 22 December has the crew take in river water as ballast to replace burned oil.","The crew take in river water as ballast to replace burned oil.");
 if(/(?:\[F\]|\[C\]|TODO|SECRET|Development notes|Draft proposal)/i.test(rangeText))throw Error("Review private markers in the range note");
 if(count>=28)output[root+"aiwe-range.html"]=companionPage("Aiwë — range and fuel economy",`<p class="lede">A provisional fictional engineering study of Aiwë after the hull and envelope improvements, with the Book II crew and load. Contains details through Chapter 28; the estimates and their uncertainty are part of the worldbuilding, not a real-world flight guide.</p><p><a href="aiwe-specification.html">Engineering specification</a> · <a href="aiwe-schematic.html">Engineering drawings</a></p><article class="tech">${renderSpec(rangeText)}</article>`);
 else throw Error("Range companion refers to Chapter 28; publish only after that chapter is available");
 let schematic=source["worldbuilding/aiwe-schematic.html"].replace(/<meta name="claude:search"[^>]*>/,"").replace("<h1>Aiwë flies without magic</h1>",'<p><a href="../shadow-of-victory.html">← The Shadow of Victory</a> · <a href="aiwe-specification.html">Full specification</a> · <a href="aiwe-3d/index.html">3D viewer</a></p><h1>Aiwë — engineering drawings</h1><p>Fictional working engineering proposal for the 33 m and 36 m variants, before later hull changes. Provisional estimates, not a real-world construction or flight guide.</p>').replace(/<a href="#text">[^<]*<\/a>/,"");
 schematic=schematic.replace(/<section id="text">[\s\S]*?(?=<h3>Real yardsticks<\/h3>)/,'<section><h2>Historical comparisons</h2>\n').replace(/Source figures and arithmetic: worldbuilding\/aiwe-spec\.md in the story repository\./,'Source figures and arithmetic: <a href="aiwe-specification.html">engineering specification</a>.');
 output[root+"aiwe-schematic.html"]=schematic;
 let viewer=source["worldbuilding/aiwe-3d/index.html"].replace(/<meta name="claude:search"[^>]*>/,"").replace("<h1>Aiwë in 3D</h1>",'<h1>Aiwë in 3D</h1>').replace('<div class="body">\n<p>','<div class="body">\n<p><a href="../../shadow-of-victory.html">← Back to the story</a> · <a href="../aiwe-schematic.html">Drawings</a></p><p>Fictional working model of the original and lengthened designs; later hull changes are not shown.</p>\n<p>').replace('Loading the 3D model…','Loading the 3D model… <noscript>Enable JavaScript to view the model. <a href="../aiwe-schematic.html">View the drawings instead.</a></noscript>');
 output[root+"aiwe-3d/index.html"]=viewer;
 output[root+"aiwe-3d/aiwe-model.js"]=source["worldbuilding/aiwe-3d/aiwe-model.js"];
 output[root+"transport-network.svg"]=source["worldbuilding/transport-network.svg"];
 output[root+"transport-map.html"]=companionPage("Transport network of the Reunited Kingdom",`<p class="lede">A fictional schematic of the transport geography in this alternate Third Age. The railways, restored roads and stations are worldbuilding inventions; this is not a scale map of Tolkien's original Middle-earth.</p><p><a href="transport-network.svg">Open the full-size map</a></p><a href="transport-network.svg"><img class="map-preview" src="transport-network.svg" alt="Schematic map of the rail and road transport network of the Reunited Kingdom and its neighbours."></a>`);
 let sm=site["sitemap.xml"].replace(/^[ \t]*<url>\s*<loc>https:\/\/florentin\.ca\/fiction\/shadow-of-victory(?:\.html|\/[^<]*)<\/loc>[\s\S]*?<\/url>[ \t]*\r?\n?/gm,"").replace(/(<loc>https:\/\/florentin\.ca\/fiction\.html<\/loc>\s*<lastmod>)[^<]+/,`$1${date}`);
 const publicHTML=Object.keys(output).filter(p=>p.startsWith("fiction/shadow-of-victory")&&p.endsWith(".html"));
 sm=sm.replace("</urlset>",publicHTML.map(p=>`  <url>\n    <loc>https://florentin.ca/${p}</loc>\n    <lastmod>${date}</lastmod>\n    <priority>0.64</priority>\n  </url>`).join("\n")+"\n</urlset>");
 output["sitemap.xml"]=sm;
 // Each generated page inherits the site chrome from the reader template; set its own canonical URL.
 for(const [p,html] of Object.entries(output)){
  if(p.endsWith(".html")) output[p]=html.replace(/<link rel="canonical" href="[^"]*">/,`<link rel="canonical" href="https://florentin.ca/${p}">`);
 }
 const manifest={
  schemaVersion:1, title:"The Shadow of Victory", sourceCommit, releasedOn:date,
  chapterCount:count, includesPrologue:true, totalWords:total,
  books:groups.map(g=>({book:g.book,words:g.words,sections:g.chapters.length})),
  chapters:chapters.map(c=>({file:root+c.slug+".html",title:c.title,book:c.book,words:c.words,readingMinutes:c.minutes})),
  // Hash generated public outputs only, never the private Markdown or its notes.
  files:Object.fromEntries(Object.keys(output).sort().map(p=>[p,hash(output[p])]))
 };
 output[manifestPath]=JSON.stringify(manifest,null,2)+"\n";
 return {output,chapters,total,groups,manifest};
}
// The default reads committed source directly from Git, not the working tree. A connector
// can instead materialize the same allowlist at an immutable SHA and pass --source-commit.
const argv=process.argv.slice(2);
const privateRoot=argv.shift();
if(!privateRoot)throw Error("Supply a local checkout or a pinned source snapshot.");
let date, check=false, requestedCommit;
while(argv.length){
 const arg=argv.shift();
 if(arg==="--check")check=true;
 else if(arg==="--source-commit"){requestedCommit=argv.shift();if(!SHA.test(requestedCommit||""))throw Error("Supply the full 40-character source commit SHA");}
 else if(!date&&/^\d{4}-\d{2}-\d{2}$/.test(arg))date=arg;
 else throw Error("Unknown argument "+arg);
}
const siteRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const readSite=p=>fs.readFileSync(path.join(siteRoot,p),"utf8");
let oldRelease;
try{oldRelease=JSON.parse(readSite(manifestPath));}catch(e){if(e.code!=="ENOENT")throw e;}
date=date||(check&&oldRelease?.releasedOn)||new Date().toISOString().slice(0,10);
if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date+"T00:00:00Z").toISOString().slice(0,10)!==date)throw Error("Invalid release date");
const git=(...args)=>execFileSync("git",["-C",privateRoot,...args],{encoding:"utf8",maxBuffer:8*1024*1024});
const isCheckout=fs.existsSync(path.join(privateRoot,".git"));
let sourceCommit, chapterPaths, readSource;
if(isCheckout){
 sourceCommit=git("rev-parse",(requestedCommit||"HEAD")+"^{commit}").trim();
 chapterPaths=git("ls-tree","-r","--name-only",sourceCommit,"chapters").trim().split("\n").filter(p=>chapterPattern.test(p));
 readSource=p=>git("show",sourceCommit+":"+p);
}else{
 if(!requestedCommit)throw Error("A non-Git snapshot requires --source-commit with its verified SHA");
 sourceCommit=requestedCommit;
 chapterPaths=fs.readdirSync(path.join(privateRoot,"chapters")).map(f=>"chapters/"+f).filter(p=>chapterPattern.test(p));
 readSource=p=>fs.readFileSync(path.join(privateRoot,p),"utf8");
}
if(!SHA.test(sourceCommit))throw Error("Invalid source commit");
const source=Object.fromEntries([...chapterPaths,...companions].map(p=>[p,readSource(p)]));
const site=Object.fromEntries(siteInputs.map(p=>[p,readSite(p)]));
const release=generateShadow(source,site,date,sourceCommit);
const readerRoot="fiction/shadow-of-victory/";
const stale=fs.readdirSync(path.join(siteRoot,readerRoot)).filter(f=>/^(?:prologue|chapter-\d{2,})\.html$/.test(f)&&!(readerRoot+f in release.output));
if(stale.length)throw Error("Unexpected existing chapter pages. Review their removal explicitly: "+stale.join(", "));
const changed=Object.entries(release.output).filter(([p,s])=>{
 try{return readSite(p)!==s;}catch(e){if(e.code==="ENOENT")return true;throw e;}
});
console.log(`Source ${sourceCommit} · ${release.manifest.chapterCount} chapters + prologue · ${release.total.toLocaleString("en-US")} words`);
if(oldRelease?.sourceCommit)console.log("Previously published source: "+oldRelease.sourceCommit);
console.log(changed.length?changed.length+" generated file(s) differ:\n"+changed.map(([p])=>"  "+p).join("\n"):"Reader edition is up to date.");
if(check){process.exitCode=changed.length?1:0;}
else{
 for(const [p,s] of changed){const dest=path.join(siteRoot,p);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,s);}
 console.log("Rendered locally. Inspect and validate the diff before committing; the private source is untouched.");
}
