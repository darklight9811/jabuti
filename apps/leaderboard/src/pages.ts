import type { RunStats } from "@jabuti/server/src/features/telemetry/index.ts";

/** The two pages: `home` shows what the community has learned together, `dataPage` has every table. It is cooperation, not a contest: no ranks, medals or winners. All strings from runs are validated on the way in (see index.ts). */
export type Run = RunStats & { day: string };

// ponytail: the loss compares well only within one dataset (the filter), and even then row choice differs; a fixed eval set would settle it.
const tokens = (r: RunStats) => r.steps * r.localSteps * r.batch * r.ctx * (r.strategy === "sync" ? r.workers : 1);
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b),
    m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const short = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const time = (s: number) => (s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`);
const TOKENIZERS = ["bytes", "bpe", "other"];
const SETTINGS = [
  ["Learning rate", "lr"],
  ["Layers", "layers"],
  ["Width", "dim"],
  ["Heads", "heads"],
  ["Window", "ctx"],
  ["Batch", "batch"],
  ["Backend", "backend"],
  ["Strategy", "strategy"],
  ["Codec", "codec"],
] as const;
const helpers = (r: RunStats) => r.helpers ?? 0; // runs stored before this was reported have none
const tuned = (r: RunStats) => r.resumed || r.lora > 0;
const popular = (all: Run[]) => [...TOKENIZERS].sort((a, b) => all.filter((r) => r.tokenizer === b).length - all.filter((r) => r.tokenizer === a).length)[0]!;
/** Per value of one setting, best median first. `runs` must be sorted by loss. */
const bySetting = (runs: Run[], key: (typeof SETTINGS)[number][1]) =>
  [...Map.groupBy(runs, (r) => r[key])].map(([value, g]) => ({ value, n: g.length, mid: median(g.map((r) => r.finalLoss)), best: g[0]!.finalLoss })).sort((a, b) => a.mid - b.mid);

const LOGO = `<svg viewBox="0 0 64 64" width="28" height="28" aria-hidden="true"><path d="M32 8 52 20v24L32 58 12 44V20z" fill="#3de8ff"/><path d="m32 22 10 6v11l-10 6-10-6V28z" fill="#ffc857"/></svg>`;
const BASE = `:root{color-scheme:dark;--bg:#02060f;--fg:#e6f4ff;--mute:#8fabc4;--card:#081c2ccc;--line:#3de8ff30;--a:#3de8ff;--b:#a78bfa;--c:#34f5c5;--gold:#ffc857}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 system-ui,sans-serif}a{color:inherit}
.wrap{max-width:68rem;margin:auto;padding:0 1.5rem}
header.wrap{display:flex;justify-content:space-between;align-items:center;gap:1rem;padding-top:1.1rem;padding-bottom:1.1rem}
.brand{display:flex;gap:.6rem;align-items:center;font-weight:700;text-decoration:none}
.btn{display:inline-block;padding:.55rem 1.2rem;border:1px solid var(--line);border-radius:99px;text-decoration:none;background:var(--card)}
.btn.hot{background:linear-gradient(100deg,var(--c),var(--a),var(--b));color:var(--bg);border:0;font-weight:700}
.grad{background:linear-gradient(100deg,var(--c),var(--a) 45%,var(--b));-webkit-background-clip:text;background-clip:text;color:transparent}
footer.wrap{color:var(--mute);padding-top:3rem;padding-bottom:2rem;font-size:.85rem}`;

const HOME_CSS = `body{overflow-x:hidden}
.hero{position:relative;min-height:88vh;display:grid;align-items:center;overflow:hidden}
.floor{position:absolute;left:-50%;right:-50%;bottom:-20%;height:70%;transform:perspective(340px) rotateX(64deg);transform-origin:50% 100%;
background:linear-gradient(var(--line) 1px,transparent 1px) 0 0/100% 48px,linear-gradient(90deg,var(--line) 1px,transparent 1px) 0 0/48px 100%;
-webkit-mask-image:linear-gradient(transparent,#000 70%);mask-image:linear-gradient(transparent,#000 70%);animation:floor 2.4s linear infinite}
@keyframes floor{to{background-position:0 48px,0 0}}
canvas{position:absolute;right:-4%;top:0;width:62%;height:100%}
.hero .wrap{position:relative;width:100%;pointer-events:none}.hero .wrap>*{max-width:34rem}.hero a{pointer-events:auto}
h1{font-size:clamp(2.6rem,7vw,5rem);line-height:1.02;letter-spacing:-.03em;margin:0 0 1rem}
h2{font-size:clamp(1.6rem,3.5vw,2.4rem);letter-spacing:-.02em;margin:0 0 .3rem}
.lead{color:var(--mute);font-size:1.15rem;margin:0 0 1.6rem}.actions{display:flex;gap:.8rem;flex-wrap:wrap}
section{padding-top:4.5rem;position:relative}.sub{color:var(--mute);margin:0 0 2rem}
.cards{display:grid;gap:1.2rem;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr))}
.card{position:relative;padding:1.4rem;border:1px solid var(--line);border-radius:1.2rem;background:linear-gradient(150deg,#0d2b44cc,#081c2c99);
box-shadow:0 30px 60px -35px var(--a);transform-style:preserve-3d;transform:perspective(800px) rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg));transition:transform .15s}
.card::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:radial-gradient(22rem circle at var(--mx,50%) var(--my,0%),#3de8ff26,transparent 60%)}
.stats{grid-template-columns:repeat(auto-fit,minmax(11rem,1fr))}.stats b{font-size:2.2rem}
.card>*{display:block;transform:translateZ(20px)}.card b{font-size:2.6rem;line-height:1.2}.card span{color:var(--mute)}.card small{color:var(--c)}
.podium{display:flex;justify-content:center;align-items:flex-end;gap:clamp(.8rem,4vw,2.5rem);perspective:900px;padding:1rem 0 2rem}
.place{width:min(30%,13rem);text-align:center;transform-style:preserve-3d;transform:rotateX(-8deg) rotateY(var(--turn,0deg))}
.place .who{padding-bottom:1.6rem}.place .who b{display:block;font-size:1.5rem}.place .who span{color:var(--mute);font-size:.85rem}
.box{position:relative;height:7rem;transform-style:preserve-3d;font-size:2.6rem;display:grid;place-items:center;
background:linear-gradient(180deg,color-mix(in srgb,var(--tone) 45%,#081c2c),#081c2c);border-top:2px solid var(--tone)}
.box::before{content:"";position:absolute;left:0;right:0;bottom:100%;height:2.4rem;background:color-mix(in srgb,var(--tone) 70%,#081c2c);transform-origin:bottom;transform:rotateX(90deg)}
.box::after{content:"";position:absolute;top:0;bottom:0;left:100%;width:2.4rem;background:color-mix(in srgb,var(--tone) 22%,#02060f);transform-origin:left;transform:rotateY(90deg)}
.bars{display:flex;gap:.6rem;flex-wrap:wrap;justify-content:center}
.empty{text-align:center;border:1px dashed var(--line);border-radius:1.2rem;padding:2.5rem 1.5rem}
.js .reveal{opacity:0;transform:perspective(900px) translateY(40px) rotateX(12deg);transition:opacity .7s,transform .7s}.js .reveal.in{opacity:1;transform:none}
@media (max-width:760px){canvas{width:100%;right:0;opacity:.35}.box{font-size:1.8rem}}
@media (prefers-reduced-motion:reduce){.floor{animation:none}.js .reveal{opacity:1;transform:none;transition:none}}`;

/** The page's only script: a turning tortoise shell (hexagons on a dome), cards that lean to the pointer, and numbers that count up. */
export const SCRIPT = `(()=>{
const still=matchMedia("(prefers-reduced-motion: reduce)").matches,canvas=document.querySelector("canvas"),g=canvas.getContext("2d");
const R=6,cells=[];
for(let q=-R;q<=R;q++)for(let r=-R;r<=R;r++){const x=1.5*q,z=Math.sqrt(3)*(r+q/2);if(Math.hypot(x,z)<=8.4)cells.push([x,z])}
const dome=(x,z)=>[x,5.4*Math.sqrt(Math.max(0,1-(x*x+z*z)/90))-2,z];
let mx=0,my=0,w=0,h=0;
const size=()=>{const d=devicePixelRatio||1;w=canvas.clientWidth;h=canvas.clientHeight;canvas.width=w*d;canvas.height=h*d;g.setTransform(d,0,0,d,0,0)};
addEventListener("resize",()=>{size();if(still)draw(0)});
addEventListener("pointermove",e=>{mx=e.clientX/innerWidth-.5;my=e.clientY/innerHeight-.5});
function draw(t){
  const a=t/6000+mx*1.2,b=.62+my*.5,s=Math.min(w,h)/21;
  const at=([x,y,z])=>{const X=x*Math.cos(a)-z*Math.sin(a),Z=x*Math.sin(a)+z*Math.cos(a),Y=y*Math.cos(b)+Z*Math.sin(b),D=Z*Math.cos(b)-y*Math.sin(b),p=30/(30+D);return[w/2+X*s*p,h/2-Y*s*p,D]};
  g.clearRect(0,0,w,h);
  const hexes=cells.map(([x,z],i)=>({i,d:at(dome(x,z))[2],p:[0,1,2,3,4,5].map(k=>at(dome(x+.9*Math.cos(k*Math.PI/3),z+.9*Math.sin(k*Math.PI/3))))})).sort((m,n)=>n.d-m.d);
  for(const c of hexes){
    const near=Math.max(0,Math.min(1,(8-c.d)/16)),warm=c.i%11===0,pulse=.5+.5*Math.sin(t/700+c.i);
    g.beginPath();c.p.forEach(([x,y],k)=>k?g.lineTo(x,y):g.moveTo(x,y));g.closePath();
    g.fillStyle=warm?"rgba(255,200,87,"+(.15+.35*pulse*near)+")":"rgba(20,120,150,"+(.08+.3*near)+")";g.fill();
    g.strokeStyle="rgba(61,232,255,"+(.2+.7*near)+")";g.lineWidth=1+near;g.stroke();
  }
  for(let i=0;i<14;i++){const o=t/(1800+i*90)+i*2.4,[x,y,d]=at([10.5*Math.cos(o),Math.sin(o*1.7+i)*2.4,10.5*Math.sin(o)]);
    g.fillStyle=["#34f5c5","#3de8ff","#a78bfa"][i%3];g.shadowColor=g.fillStyle;g.shadowBlur=14;g.beginPath();g.arc(x,y,d<0?3.4:2,0,7);g.fill();g.shadowBlur=0}
}
size();
if(still)draw(0);else requestAnimationFrame(function loop(t){if(scrollY<innerHeight)draw(t);requestAnimationFrame(loop)});
if(!still)for(const c of document.querySelectorAll(".card")){
  c.addEventListener("pointermove",e=>{const r=c.getBoundingClientRect(),x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;
    for(const[k,v]of[["--rx",(.5-y)*14+"deg"],["--ry",(x-.5)*14+"deg"],["--mx",x*100+"%"],["--my",y*100+"%"]])c.style.setProperty(k,v)});
  c.addEventListener("pointerleave",()=>{c.style.removeProperty("--rx");c.style.removeProperty("--ry")});
}
if("IntersectionObserver"in window){
  document.documentElement.className="js";
  const seen=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){e.target.classList.add("in");seen.unobserve(e.target)}},{threshold:.1});
  document.querySelectorAll(".reveal").forEach(e=>seen.observe(e));
}
if(!still)for(const el of document.querySelectorAll("[data-count]")){
  const end=+el.dataset.count,f=new Intl.NumberFormat("en",{notation:"compact",maximumFractionDigits:1});let t0;
  requestAnimationFrame(function up(t){t0??=t;const k=Math.min(1,(t-t0)/1400);el.textContent=f.format(Math.round(end*(1-(1-k)**3)));if(k<1)requestAnimationFrame(up)});
}
})();`;

const doc = (title: string, css: string, body: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${BASE}${css}</style>${body}</html>`;
const header = (to: string, label: string) => `<header class="wrap"><a class="brand" href="/">${LOGO} jabuti community</a><a class="btn" href="${to}">${label}</a></header>`;

/** The landing page. Losses only compare within one tokenizer and starting point, so the advice comes from the most used tokenizer, from scratch. */
export const home = (all: Run[]) => {
  const tokenizer = popular(all.filter((r) => !tuned(r))),
    ranked = all.filter((r) => r.tokenizer === tokenizer && !tuned(r)).sort((a, b) => a.finalLoss - b.finalLoss);
  const count = (label: string, n: number, note: string) => `<div class="card"><b class="grad" data-count="${n}">${short(n)}</b><span>${label}</span><small>${note}</small></div>`;
  const seconds = all.reduce((n, r) => n + r.seconds, 0),
    datasets = new Map<string, number>();
  for (const r of all) for (const d of r.datasets) datasets.set(d, (datasets.get(d) ?? 0) + 1);
  const stats = `<div class="cards stats reveal">${count("trainings shared", all.length, "every one anonymous")}${count(
    "extra workers lent",
    all.reduce((n, r) => n + helpers(r), 0),
    "helping on someone else's run",
  )}${count(
    "tokens trained",
    all.reduce((n, r) => n + tokens(r), 0),
    "approximate",
  )}<div class="card"><b class="grad">${time(seconds)}</b><span>total training time</span><small>${all.length ? `${time(Math.round(seconds / all.length))} per run on average` : "waiting for the first run"}</small></div><div class="card"><b class="grad">${ranked[0]?.finalLoss.toFixed(3) ?? "–"}</b><span>lowest loss reached</span><small>${ranked.length ? `${tokenizer} tokenizer, from scratch` : "waiting for the first run"}</small></div></div>`;
  const recipes = ranked
    .slice(0, 3)
    .map(
      (r, i) =>
        `<div class="place" style="--tone:${["#34f5c5", "#3de8ff", "#a78bfa"][i]};--turn:${["14deg", "0deg", "-14deg"][i]}"><div class="who"><b>${r.finalLoss.toFixed(3)}</b><span>${r.layers}×${r.dim}, ${r.heads} heads<br>lr ${r.lr} · ${r.backend}</span></div><div class="box">🌱</div></div>`,
    )
    .join("");
  // a setting everyone left at one value has nothing to say
  const best = SETTINGS.map(([label, key]) => {
    const rows = bySetting(ranked, key),
      top = rows[0]!;
    return rows.length > 1 && `<div class="card"><span>${label}</span><b class="grad">${top.value}</b><small>median loss ${top.mid.toFixed(3)} over ${top.n} run${top.n > 1 ? "s" : ""}</small></div>`;
  })
    .filter(Boolean)
    .slice(0, 8)
    .join("");
  return doc(
    "jabuti community",
    HOME_CSS,
    `${header("/data", "All the data")}
<div class="hero"><div class="floor"></div><canvas aria-hidden="true"></canvas><div class="wrap"><h1>Train together,<br><span class="grad">learn together.</span></h1>
<p class="lead">Real training runs of jabuti, an LLM grown from scratch, shared anonymously so the next person can start from settings that already work.</p>
<div class="actions"><a class="btn hot" href="#best">See what helps</a><a class="btn" href="/data">Browse every run</a></div></div></div>
<main class="wrap"><section>${stats}</section>
<section class="reveal"><h2>Recipes to borrow</h2><p class="sub">Runs from scratch that reached a low loss${ranked.length ? ` with the ${tokenizer} tokenizer` : ""}. Copy their settings as a starting point.</p>${recipes ? `<div class="podium">${recipes}</div>` : `<div class="empty">🌱 No recipes yet. The first shared run helps everyone after it.</div>`}</section>
<section id="best" class="reveal"><h2>Best settings so far</h2><p class="sub">The value with the lowest median loss. Runs train on different data, so treat it as a hint.</p>${best ? `<div class="cards">${best}</div>` : `<div class="empty">Nothing to compare yet: it takes runs with different settings.</div>`}</section>
${
  datasets.size
    ? `<section class="reveal"><h2>Most trained on</h2><p class="sub">Public Hugging Face datasets.</p><div class="bars">${[...datasets]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([d, n]) => `<a class="btn" href="/data?tokenizer=${tokenizer}&dataset=${encodeURIComponent(d)}">🤗 ${d} · ${n}</a>`)
        .join("")}</div></section>`
    : ""
}
<section class="reveal"><h2>Lend a hand</h2><p class="sub">Tick “Share my training runs” when you create your jabuti account, or turn it on in Settings, then finish a run. You can also lend your machine to a friend\'s run with their join key.</p><a class="btn hot" href="https://github.com/darklight9811/jabuti">Get jabuti</a></section></main>
<footer class="wrap">Only model shape, settings, losses, duration and public dataset names are collected.</footer>
<script>${SCRIPT}</script>`,
  );
};

const DATA_CSS = `h1{font-size:2rem;margin:.5rem 0}nav{display:flex;gap:.5rem;flex-wrap:wrap;margin:.6rem 0}
nav a{padding:.2rem .8rem;border:1px solid var(--line);border-radius:99px;text-decoration:none}a[aria-current]{background:var(--a);color:var(--bg);font-weight:600}
.grid{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(20rem,1fr))}.grid section{min-width:0}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:.8rem;background:var(--card)}table{border-collapse:collapse;width:100%;white-space:nowrap}th,td{padding:.4rem .7rem;text-align:right;border-bottom:1px solid var(--line)}th{color:var(--mute);font-weight:500}`;
const table = (head: string[], rows: (string | number)[][]) =>
  `<div class="scroll"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const hfLink = (id: string) => `<a href="https://huggingface.co/datasets/${id}" rel="noreferrer">🤗 ${id}</a>`;
const dataOf = (r: RunStats) => [...r.datasets.map(hfLink), ...(r.otherData ? ["own data"] : [])].join(" + ") || "–";

/** Every number. A loss only compares within one tokenizer, one starting point and similar data, so those three are filters. */
export const dataPage = (all: Run[], q: URLSearchParams) => {
  const count = (t: string) => all.filter((r) => r.tokenizer === t).length;
  const tokenizer = TOKENIZERS.find((t) => t === q.get("tokenizer")) ?? popular(all);
  const fine = q.get("start") === "tuned";
  const scope = all.filter((r) => r.tokenizer === tokenizer && tuned(r) === fine);
  const used = new Map<string, number>();
  for (const r of scope) for (const d of r.datasets) used.set(d, (used.get(d) ?? 0) + 1);
  const picked = [...used.keys()].find((d) => d === q.get("dataset")); // only a known id is ever echoed into the page
  const runs = scope.filter((r) => !picked || r.datasets.includes(picked)).sort((a, b) => a.finalLoss - b.finalLoss);
  const link = (label: string, t: string, s: boolean, on: boolean, d = picked) =>
    `<a href="?tokenizer=${t}${s ? "&start=tuned" : ""}${d ? `&dataset=${encodeURIComponent(d)}` : ""}"${on ? ' aria-current="page"' : ""}>${label}</a>`;
  const top = runs
    .slice(0, 25)
    .map((r) => [
      r.finalLoss.toFixed(3),
      `${r.layers}×${r.dim}, ${r.heads} heads`,
      r.ctx,
      r.batch,
      r.lr,
      short(r.steps),
      short(tokens(r)),
      r.backend,
      r.workers,
      helpers(r),
      time(r.seconds),
      dataOf(r),
      r.day,
    ]);
  const settings = SETTINGS.map(
    ([label, key]) =>
      `<section><h3>${label}</h3>${table(
        [label, "Runs", "Median loss", "Best"],
        bySetting(runs, key)
          .slice(0, 8)
          .map((r) => [r.value, r.n, r.mid.toFixed(3), r.best.toFixed(3)]),
      )}</section>`,
  );
  return doc(
    "jabuti community · data",
    DATA_CSS,
    `${header("/", "Overview")}<main class="wrap">
<h1 class="grad">All the data</h1><p>Finished training runs, shared anonymously to help each other. Sorted by loss: lower is better.</p>
<nav aria-label="Tokenizer">${TOKENIZERS.map((t) => link(`${t} (${count(t)})`, t, fine, t === tokenizer)).join("")}</nav>
<nav aria-label="Starting point">${link("From scratch", tokenizer, false, !fine)}${link("Fine-tuned", tokenizer, true, fine)}</nav>
${
  used.size
    ? `<nav aria-label="Dataset">${link("All data", tokenizer, fine, !picked, "")}${[...used]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([d, n]) => link(`🤗 ${d} (${n})`, tokenizer, fine, d === picked, d))
        .join("")}</nav>`
    : ""
}
${
  runs.length
    ? `<h2>Shared runs</h2>${table(["Loss", "Model", "Window", "Batch", "LR", "Steps", "Tokens", "Backend", "Workers", "Helpers", "Time", "Data", "Date"], top)}
<h2>Which settings work best</h2><p>Median final loss per value. ${picked ? "" : "Runs train on different data: pick a dataset above for a fairer comparison. "}Read small differences as noise.</p><div class="grid">${settings.join("")}</div>`
    : "<p>No runs here yet.</p>"
}
</main><footer class="wrap">Only model shape, settings, losses, duration and public dataset names are collected.</footer>`,
  );
};
