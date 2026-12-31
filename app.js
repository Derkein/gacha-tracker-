// Gacha Revenue Tracker — client logic. Data comes from data/*.json (built by scripts/).
const GAME_ACCENT = {          // per-game hue (used for bars/dots without a sampled color)
  zzz:"#e0a400", hsr:"#8a7bd8", wuwa:"#2fb6c0", genshin:"#d8a24a", endfield:"#e07b3a", nte:"#d94f8a",
  uma:"#3fb98f", stellasora:"#5aa9e6", czn:"#d2463c", lads:"#b87ee6", azurp:"#548bcc", silverpalace:"#b4bfd4",
};
const state = { revMode:"daily", games:[], tag:null, data:null, reported:null, cn:null, qimai:null, mode:"time", table:false, reverse:false, bracket:0, graphDim:"year", graphUnit:"banner", graphLayout:"together", graphYearsSel:[], matchHigh:true, monthYear:"all", periodSort:"timeline", dataSource:"gamei", search:"", agreeMode:"month", compare:{picks:[], sources:{}, chart:"jp"} };

// Major game-version (X.0) launch dates, JST — used to bucket banners into 1.X / 2.X
// groups. Only version-based games have these; sourced from each game's official
// version history (see release-date notes in the repo). A banner belongs to the
// latest major version whose launch date is on or before the banner's start.
const VERSIONS = {
  genshin: [["1.X","2020-09-28"],["2.X","2021-07-21"],["3.X","2022-08-24"],["4.X","2023-08-16"],["5.X","2024-08-28"],["6.X","2025-09-10"],["7.X","2026-08-12"]],
  hsr:     [["1.X","2023-04-26"],["2.X","2024-02-06"],["3.X","2025-01-14"],["4.X","2026-02-13"]],
  zzz:     [["1.X","2024-07-04"],["2.X","2025-06-06"],["3.X","2026-06-17"]],
  wuwa:    [["1.X","2024-05-22"],["2.X","2025-01-02"],["3.X","2025-12-25"]],
  endfield:[["1.X","2026-01-22"]],   // launched at 1.0; still 1.x
  nte:     [["1.X","2026-04-29"]],
  silverpalace:[["1.X","2026-12-14"]],   // launched at 1.0
};
const hasVersions = tag => !!VERSIONS[tag];
function versionOf(b){
  const v=VERSIONS[state.tag]; if(!v) return null;
  let cur=v[0][0];
  for(const [label,date] of v){ if(b.start>=date) cur=label; else break; }
  return cur;
}
// Games whose art is a tall character sheet rather than a wide banner (CZN's official
// introduction sheets, in two templates: 1200x1350 and 1700x2550). A wide crop of one lands
// on the chest, so the image is sized from the sheet's OWN proportions to show the same
// share of it every time — `frac` of its height starting `from` the top: the face plus the
// column of three expression portraits on the right (~25-66% of the height on both).
const ART_POS = { czn:{from:0.11, frac:0.56} };
// Sizing is written straight into the markup once a sheet's dimensions are known, so the
// hover tooltip — rebuilt on every mouse move — renders at the right crop immediately
// instead of flashing the default crop until the image's load event lands.
const SHEET_DIM = {};
const sheetStyle = (tag, url) => { const a=ART_POS[tag], d=SHEET_DIM[url]; if(!a||!d) return "";
  return `aspect-ratio:${d[0]} / ${Math.round(d[1]*a.frac)};height:auto;max-height:none;`
       + `object-position:50% ${Math.round(a.from/(1-a.frac)*100)}%`; };
const artPos = url => ART_POS[state.tag]
  ? ` data-sheet="${state.tag}"${SHEET_DIM[url]?` style="${sheetStyle(state.tag,url)}"`:""}` : "";
function artFit(img){
  const a=ART_POS[img.dataset.sheet]; if(!a || !img.naturalWidth) return;
  const url=esc(img.getAttribute("src"));
  if(!SHEET_DIM[url]) SHEET_DIM[url]=[img.naturalWidth, img.naturalHeight];
  img.setAttribute("style", sheetStyle(img.dataset.sheet, url));
}
// ---- daily vs monthly (official-source games) -----------------------------------
// game-i only credits a banner on days the game is in Japan's iOS top 200, but its MONTHLY
// total keeps counting the days below it. Stella Sora / CZN spend much of their life below
// the chart, so the two diverge a lot. Each banner carries both: `rev` (game-i's rule) and
// `rev_month` (every day of the month shared out). The toggle picks one; everything —
// bars, ranks, the by-Month split, the other tabs' shares — is rebuilt from it.
// Every rebuilt game has the choice. By Month and the Monthly graph set the two figures side by
// side (the month's total against what its banners earned), so they carry no toggle and always
// read game-i's daily rule.
// the Daily / Monthly-share choice: official-source games only, and only once a few banners have
// run (GRNOTE_MIN, see grNote) -- before that the box is hidden, so the game stays on the daily rule
const revSplit = data => !!data && data.banners_from==="official" && !data.awaiting_gamei
  && (data.banners||[]).filter(b=>!b._synthetic && !b.pending).length >= 4;
const revBothShown = () => state.mode==="month" || (state.mode==="graph" && state.graphUnit==="month");
const revModeOf = data => revSplit(data) && !revBothShown() ? state.revMode : "daily";
// rebuild from the new figures without moving the page: what's on screen stays until the new
// data replaces it, and the scroll position is put back
async function rebuildInPlace(){
  const y=window.scrollY, c=$("#chart");
  c.style.minHeight=c.offsetHeight+"px";
  await selectGame(state.tag, true);
  window.scrollTo({top:y, behavior:"instant"});
  c.style.minHeight="";
}
function applyRevMode(data){
  state._revApplied=revModeOf(data);
  if(!data || data.banners_from!=="official") return;
  const B=data.banners.filter(b=>!b._synthetic), mode=revModeOf(data);
  for(const b of B){ if(b._revDaily===undefined) b._revDaily=b.rev;
    b.rev = mode==="month" && b.rev_month!=null ? b.rev_month : b._revDaily; }
  [...B].sort((x,y)=>y.rev-x.rev).forEach((b,i)=>{ b.cum=i+1; b.cumtot=B.length; });
  for(const y of new Set(B.map(b=>b.year))){
    const yr=B.filter(b=>b.year===y).sort((x,z)=>z.rev-x.rev); yr.forEach((b,i)=>{ b.yrank=i+1; b.ytot=yr.length; }); }
}
// shown on every game-i view of a game whose banners aren't on game-i (banners_from "official")
const RECON_WARN = `<p class="bm-note bm-warn recon-warn">⚠ <b>Reconstruction.</b> game-i doesn't list this game's banners (or stopped listing them), so these banner figures are <b>rebuilt by this site</b> from game-i's daily ranks and monthly totals — an estimate of what game-i would show, not game-i's own numbers. <button class="infolink reconlink" type="button">How it's rebuilt ›</button></p>`;
// HoYoverse's own web Top-Up Center: Genshin gives bonus Primogems there on every banner since
// Luna VI (HoYoLAB, HoYoverse's "Top-Up Assistant" account). Store-based estimates (game-i, Sensor
// Tower) can't see those purchases and nobody publishes their size, so the views say so; no figure
// is adjusted. ZZZ's offers are smaller and Star Rail has none: see #giWebStore in index.html.
const WEB_STORE = { genshin: { since:"2026-04-08", src:"https://www.hoyolab.com/article/44540478" } };
const webStoreHits = b => { const w=WEB_STORE[state.tag]; return !!w && b.end>=w.since; };
function webStoreText(b){
  const w=WEB_STORE[state.tag];
  return `⚠ <b>${b?"Some spending on this banner isn't counted.":`${esc(gameName())} banners since April 2026 are probably undercounted.`}</b> `
    + `Since <b>${per(w.since)}</b> HoYoverse has been offering bonus Primogems to players who pay on its <b>own website</b> instead of the App Store or Google Play (<a href="${w.src}" target="_blank" rel="noopener">HoYoverse's notice</a>). `
    + `Store-based estimates can't see those purchases, and no one publishes how much they come to, so be careful comparing with older banners. <button class="infolink webstorelink" type="button">More on this ›</button>`;
}
const webStoreNote = b => webStoreHits(b) ? `<p class="bm-note bm-warn">${webStoreText(b)}</p>` : "";
function webStoreBox(show){
  const el=$("#webstorenote"); if(!el) return;
  const on = show && state.data && state.data.banners.some(webStoreHits) && ["gamei","both","st"].includes(state.dataSource);
  el.hidden=!on; if(on) el.innerHTML=webStoreText();
}
// why game-i's two numbers differ — the short version of "How these numbers work"
const grWhy = `<span class="grwhy"><b>Why the two differ:</b> game-i's <b>monthly total</b> and its <b>banner figures</b> come from two parts of its system. Since 2021 the monthly total is built from a <b>"virtual top 1000"</b> (Apple's games and genre charts fill in places below #200), so it keeps counting a game that has left the overall chart. The banner analysis (2019) still uses the game's <b>overall top-200 rank</b>, so a banner stops growing the day its game drops below #200. The more time a game spends below #200, the bigger the gap. <button class="infolink grwhylink" type="button">More in How these numbers work ›</button></span>`;
const GRNOTE_MIN = 4;      // keep in step with revSplit
function grNote(show){
  const el=$("#grnote"); if(!el) return;
  // a game game-i hasn't logged yet has nothing to compare (the chart's "New game" note says it),
  // and one with only a banner or two (a game just added) has too little for the comparison to mean
  // anything: the box waits until GRNOTE_MIN banners have run
  const nB = state.data ? state.data.banners.filter(b=>!b._synthetic && !b.pending).length : 0;
  const on = show && state.data && state.data.banners_from==="official" && !state.data.awaiting_gamei && nB>=GRNOTE_MIN;
  el.hidden=!on; if(!on) return;
  const B=state.data.banners.filter(b=>!b._synthetic), mo=state.data.monthly||{};
  const daily=B.reduce((a,b)=>a+(b._revDaily??b.rev),0), month=Object.values(mo).reduce((a,v)=>a+v,0);
  const zero=B.filter(b=>!(b._revDaily??b.rev)).length;
  el.querySelectorAll("[data-revmode]").forEach(x=>x.classList.toggle("on",x.dataset.revmode===state.revMode));
  const both=revBothShown();
  el.querySelector(".grhead").hidden=both;
  // how much of this game's banner time was off the chart — it differs a lot between games
  const rs=B.flatMap(b=>b.rank_series||[]), offPct=rs.length?Math.round(rs.filter(r=>r==null).length/rs.length*100):0;
  const dailyTxt=`${esc(gameName())} spent <b>${offPct}% of its banner days below Japan's iOS top&nbsp;200</b>, and game-i only credits a banner on days the game is <b>on</b> the chart — so these banners add up to <b>${G(daily)}</b> of the <b>${G(month)}</b> game-i counts for the game month by month${zero?`, and ${zero} of them show ¥0 because the game never charted during their run`:""}. game-i's monthly totals keep counting the days below the chart (from its estimated rank there), which is why the two differ.`;
  const graphMonthly = state.mode==="graph";
  $("#grtext").innerHTML = RECON_WARN + (both
    ? dailyTxt+(graphMonthly
        ? ` That difference is the <b>grey piece</b> on top of a column: revenue game-i counts for the month that no banner was credited with.`
        : ` Each month below shows both: <b>game-i monthly</b> and what its <b>banners</b> earned under game-i's rule.`)+grWhy
    : state.revMode==="daily"
    ? `${dailyTxt} See <b>By Month</b> for the full monthly figures, or switch to <b>Monthly share</b>.${grWhy}`
    : `<b>Monthly share:</b> every day of each month — including the days below the top&nbsp;200, valued from game-i's estimated rank — goes to the banners running that day (split equally, first day +80%, last day −80%), so the banners add up to game-i's full <b>${G(month)}</b>. That accounts for all of the money, but each banner's figure is then <b>our split of game-i's monthly total</b>, not a number game-i itself would show: on game-i, a banner earns nothing on days below the chart.${grWhy}`);
}
// measure every sheet of a sheet-art game up front, so even a banner's FIRST hover is framed
function preloadSheets(tag, data){
  if(!ART_POS[tag] || !data || !data.banners) return;
  for(const b of data.banners){ const url=b.banner_img; if(!url || SHEET_DIM[esc(url)]) continue;
    const im=new Image(); im.referrerPolicy="no-referrer";
    im.onload=()=>{ SHEET_DIM[esc(url)]=[im.naturalWidth, im.naturalHeight]; }; im.src=url; }
}
// load events don't bubble, so catch them in the capture phase (the CSP rules out onload=)
document.addEventListener("load", e => { if(e.target.dataset && e.target.dataset.sheet) artFit(e.target); }, true);
// Manual per-character colour overrides (by agent name), when the sampled colours
// don't match the character's identity. Keep this small and deliberate.
// Curated per-character signature colors (keyed by agent name, per game). game-i's
// sampled art color often grabs a background/UI tone and collides (e.g. 4 ZZZ agents
// sampled the same near-white), so hand-set each character's own recognizable colour.
// Agents not listed fall back to the sampled art colour, then de-collision.
const ACCENT_OVERRIDE = {
  zzz: {
    "Sigrid":"#3d8ee0", "Norma":"#eec643", "Remielle":"#e87ba0",
    "Ellen":"#5cc4ea", "Zhu Yuan":"#1f9fd0", "Qingyi":"#6f7ce0", "Jane":"#b45ad0",
    "Caesar":"#f4c13e", "Burnice":"#e8562c", "Lighter":"#db4b3f",
    "Miyabi":"#4f8fe0", "Harumasa":"#ecc84a", "Yanagi":"#2bb2c4",
    "Astra Yao":"#f2a0cf", "Evelyn":"#d24d4a", "Soldier 0 - Anby":"#5a86e0",
    "Trigger":"#7266c4", "Vivian":"#9a6fe0", "Hugo":"#cf4436", "Yixuan":"#e0b83a",
    "Ju Fufu":"#f2913a", "Yuzuha":"#ef7ea8", "Alice":"#cf5566", "Orphie & Magus":"#db602a",
    "Lucia":"#3f9ed6", "Yidhari":"#9b4dd0", "Ye Shunguang":"#f0b02e", "Zhao":"#c98f3a",
    "Sunna":"#4fd6b8", "Aria":"#f08fb5", "Nangong Yu":"#6fa8d8",
    "Cissia":"#da3674", "Promeia":"#9c69ff", "Starlight - Billy":"#d8493c",
    "Velina":"#c8ccd6", "Dialyn":"#d3d7de", "Banyue":"#dcd8d1",
  },
  wuwa: {
    // the auto-sampler grabbed these banners' dark-blue backgrounds instead of the
    // character; set each from her splash art (Lucy = fire orange, not blue, etc.)
    "Lucy":"#e8763a", "Aemeath":"#e88fb8", "Denia":"#d86f8a",
    "Mornye":"#c4cdda", "Lynae":"#45b2cf",
  },
};
// true when a hex is near-white / washed-out grey (no usable hue) — some character
// portraits sample to ~#e8e7ea, which then paints every bar the same pale colour.
function isWashed(hex){
  if(!hex) return true;
  const n=parseInt(hex.slice(1),16), r=(n>>16&255)/255, g=(n>>8&255)/255, b=(n&255)/255;
  const mx=Math.max(r,g,b), mn=Math.min(r,g,b), l=(mx+mn)/2, d=mx-mn;
  const s = d===0 ? 0 : d/(1-Math.abs(2*l-1));
  return l>0.82 && s<0.22;
}
// Color priority: a curated per-character override (the "adjust" for ones the data gets
// wrong) → the Enka/icon character accent (unless it sampled near-white) → the splash-art
// `bar` colour → the per-game hue. This is the original automatic behaviour; only the
// hand-listed corrections above sit in front of it.
function barColor(b){
  if(!b) return GAME_ACCENT[state.tag];
  const m=ACCENT_OVERRIDE[state.tag]||{};
  const ov=(b.agents||[]).map(a=>m[a]).find(Boolean); if(ov) return ov;
  if(b.accent && !isWashed(b.accent)) return b.accent;
  if(b.bar && !isWashed(b.bar)) return b.bar;
  return b.accent || b.bar || GAME_ACCENT[state.tag];
}
const $ = s => document.querySelector(s);

// ---- theme toggle (Auto → Light → Dark). Auto follows the OS; an explicit
// choice is stored and also applied pre-paint by the inline <head> script. ----
const THEMES=["auto","light","dark"], TICON={auto:"◐",light:"☀",dark:"☾"};
function applyTheme(t){
  if(t==="auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme",t);
  const btn=$("#themeBtn");
  if(btn){ btn.textContent=TICON[t];
    btn.title=`Theme: ${t[0].toUpperCase()+t.slice(1)}${t==="auto"?" (follows your system)":""} — click to change`;
    btn.setAttribute("aria-label",btn.title); }
}
let _theme = (()=>{ try{ return localStorage.getItem("theme")||"auto"; }catch(e){ return "auto"; } })();
applyTheme(_theme);
$("#themeBtn").onclick=()=>{
  _theme=THEMES[(THEMES.indexOf(_theme)+1)%THEMES.length];
  try{ localStorage.setItem("theme",_theme); }catch(e){}
  applyTheme(_theme);
};
const fmtDate = new Intl.DateTimeFormat("en",{year:"numeric",month:"short",day:"numeric"});
const per = s => fmtDate.format(new Date(s+"T00:00:00"));
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

// game-i reports revenue in 億 (1e8) of "G". Per game-i's official X, G means "〜ぐらい"
// (about) and 1億G ≈ ¥1億 (~100M yen), i.e. G ≈ 1 yen. So translate 億→M/B magnitude and
// show it as an approximate yen figure.
function fmtG(oku){
  if (oku <= 0) return "0";
  const m = oku * 100;                       // millions of yen
  if (m >= 1000) return (m/1000).toFixed(2) + "B";
  if (m >= 100)  return Math.round(m) + "M";
  return (Math.round(m*10)/10) + "M";
}
// ---- currency: native (¥ / CN¥) or everything in US$ at the rate of WHEN it was earned ----
// data/fx.json = today's ECB rate; data/fx_history.json = every ECB business day since 2020 +
// each month's average (both from scripts/fetch_fx.py, refreshed by the daily workflow). The
// choice is the viewer's and is shared with the journal (localStorage "ccy"). The "game-i +
// Qimai $" source is a dollar view too, so it turns the dollars on whatever the button says.
//
// How: when a game loads in dollars, fxAdjust rescales its yen so that dividing by TODAY's rate
// (G, jpUSD) gives the dollars at the rate of the day it was earned — a banner by its days
// (each day weighted by its share of the run, from the rank curve), a game-i month by that
// month's average, and the Global ranking's yuan by its month's average (fxAdjustCN). Every sum,
// sort and chart then works in historical dollars with no other change. IAS 21's rule: the
// transaction-date rate, with a period average as the practical shortcut.
let _ccy = (()=>{ try{ return localStorage.getItem("ccy")==="native" ? "native" : "usd"; }catch(e){ return "usd"; } })();
const fxRate = cur => (state.fx && state.fx.per_usd && state.fx.per_usd[cur]) || null;
const usdOn = () => (_ccy==="usd" || state.dataSource==="both") && !!fxRate("JPY") && !!fxRate("CNY");
// the ECB rate of a day (the last business day on or before it), and of a month (its average);
// col 0 = JPY, 1 = CNY. null before the history starts; today's rate after it ends.
let _fxDays=null;
function fxDay(iso, col){
  const h=state.fxh; if(!h || !h.days) return null;
  if(!_fxDays) _fxDays=Object.keys(h.days).sort();
  if(iso<_fxDays[0]) return null;
  let lo=0, hi=_fxDays.length-1;
  while(lo<hi){ const m=(lo+hi+1)>>1; if(_fxDays[m]<=iso) lo=m; else hi=m-1; }
  return h.days[_fxDays[lo]][col];
}
function fxMonth(ym, col){
  const h=state.fxh, m=h && h.months && h.months[ym];
  return m ? m[col] : (h && h.months && ym > Object.keys(h.months).sort().pop() ? fxRate(col?"CNY":"JPY") : null);
}
// how far a banner's yen moves: its days' (today's rate ÷ that day's rate), each weighted by the
// day's share of the run on the rank curve (game-i's own); no rank curve = days weighted evenly
function fxBannerK(b){
  const now=fxRate("JPY"); if(!now || !b || !b.start) return 1;
  const s=b.rank_series||[], d0=new Date(b.start+"T00:00:00");
  const n = s.length || Math.max(1, Math.round((Date.parse(b.end||b.start)-Date.parse(b.start))/864e5)+1);
  let w=0, a=0;
  for(let i=0;i<n;i++){
    const dt=new Date(d0); dt.setDate(dt.getDate()+i);
    const iso=`${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}-${String(dt.getDate()).padStart(2,"0")}`;
    const r=fxDay(iso,0)||now, wi = s.length ? (s[i]==null ? rankValue(200)/2 : rankValue(s[i])) : 1;
    w+=wi; a+=wi*now/r;
  }
  return w>0 ? a/w : 1;
}
function fxAdjust(data){
  data._fxOn = usdOn() && !!(state.fxh && state.fxh.days);
  if(data._fxOn){
    const now=fxRate("JPY");
    for(const b of data.banners||[]){ const k=fxBannerK(b); b._rev0=b.rev; b._fxK=k;   // _rev0: the yen as game-i gives it
      for(const f of ["rev","rev_month"]) if(typeof b[f]==="number") b[f]*=k; }
    for(const m of [data.monthly, data.cloud_app&&data.cloud_app.monthly]) if(m) for(const ym in m){ const r=fxMonth(ym,0); if(r) m[ym]*=now/r; }
  }
  // then inflation, on the figures as they now stand: dollars by US CPI, yen by Japan's
  data._cpiOn = inflOn();
  if(data._cpiOn){ const cur=data._fxOn ? "us" : "jp";
    for(const b of data.banners||[]){ const k=cpiBannerK(b, cur); if(b._rev0===undefined) b._rev0=b.rev; b._cpiK=k;
      for(const f of ["rev","rev_month"]) if(typeof b[f]==="number") b[f]*=k; }
    for(const m of [data.monthly, data.cloud_app&&data.cloud_app.monthly]) if(m) for(const ym in m) m[ym]*=cpiK(ym, cur);
  }
  data._cloudOn = cloudOn();
  return data;
}
// the Global ranking's yuan, month by month; the originals are kept so the toggle can undo it
function fxAdjustCN(){
  const games=state.cn && state.cn.games; if(!games) return;
  const on=usdOn() && !!(state.fxh && state.fxh.months), now=fxRate("CNY");
  for(const t in games) for(const ym in (games[t].monthly||{})){ const m=games[t].monthly[ym];
    if(m._min0===undefined){ m._min0=m.rev_min_cny; m._max0=m.rev_max_cny; }
    const r=on && fxMonth(ym,1), k=(r ? now/r : 1) * (on && inflOn() ? cpiK(ym,"us") : 1);
    m.rev_min_cny = m._min0==null ? m._min0 : m._min0*k;
    m.rev_max_cny = m._max0==null ? m._max0 : m._max0*k; }
}
// ---- "Today's prices": every figure adjusted for inflation to the latest month of the CPI ----
// data/cpi.json (scripts/fetch_cpi.py, daily workflow): US CPI-U (BLS) and Japan's CPI
// (Statistics Bureau), monthly. Off by default; the viewer's choice (localStorage "infl").
// A figure is multiplied by (index in the latest month / index in the month it was earned):
// dollars (game-i in US$, Qimai, Sensor Tower, the Global ranking in US$) by the US index, game-i's
// yen by Japan's. A banner goes day by day, weighted like its exchange rate (fxBannerK); a monthly
// figure by its month. The Global ranking in CN¥ stays as it is: there is no China index here.
let _infl = (()=>{ try{ return localStorage.getItem("infl")==="on"; }catch(e){ return false; } })();
const inflOn = () => _infl && !!(state.cpi && state.cpi.us && state.cpi.jp);
const _cpiKeys = {};
function cpiK(ym, cur){
  const c=state.cpi, s=c && c[cur]; if(!s || !ym) return 1;
  const last=c[cur+"_last"]; if(ym>=last) return 1;
  const ks=_cpiKeys[cur] || (_cpiKeys[cur]=Object.keys(s).sort());
  const v = s[ym] ?? (ym<ks[0] ? s[ks[0]] : null);
  return v ? s[last]/v : 1;
}
const ymOf = dt => `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}`;
function cpiBannerK(b, cur){
  if(!b || !b.start) return 1;
  const s=b.rank_series||[], d0=new Date(b.start+"T00:00:00");
  const n = s.length || Math.max(1, Math.round((Date.parse(b.end||b.start)-Date.parse(b.start))/864e5)+1);
  let w=0, a=0;
  for(let i=0;i<n;i++){ const dt=new Date(d0); dt.setDate(dt.getDate()+i);
    const wi = s.length ? (s[i]==null ? rankValue(200)/2 : rankValue(s[i])) : 1;
    w+=wi; a+=wi*cpiK(ymOf(dt), cur); }
  return w>0 ? a/w : 1;
}
// the month every adjusted figure is in, e.g. "Oct 2026"
function cpiMonth(cur){ const l=state.cpi && state.cpi[(cur || (usdOn() ? "us" : "jp"))+"_last"];
  return l ? new Date(l+"-01T00:00:00").toLocaleString("en-US",{month:"short", year:"numeric"}) : ""; }
// Qimai (US$) day by day, its months by month; the originals are kept so the toggle can undo it
function cpiAdjustQimai(){
  if(!state.qimai || !state.qimai.games) return;
  const games=state.qimai._main || (state.qimai._main=state.qimai.games), on=inflOn();
  for(const t in games) for(const g of [games[t], games[t].cloud]){ if(!g) continue;
    for(const ym in (g.monthly||{})){ const m=g.monthly[ym];
      if(m._o===undefined) m._o={qtot:m.qtot, attr:m.attr, base:m.base};
      const k=on ? cpiK(ym,"us") : 1; for(const f of ["qtot","attr","base"]) if(typeof m._o[f]==="number") m[f]=m._o[f]*k; }
    for(const i in (g.banners||{})){ const e=g.banners[i];
      if(e._o===undefined) e._o={total:e.total, daily:(e.daily||[]).slice(), monthly:Object.assign({}, e.monthly||{})};
      const d0=new Date((e.start||"2020-01-01")+"T00:00:00");
      e.daily=e._o.daily.map((v,j)=>{ if(!on || typeof v!=="number") return v; const dt=new Date(d0); dt.setDate(dt.getDate()+j); return v*cpiK(ymOf(dt),"us"); });
      const s0=e._o.daily.reduce((a,v)=>a+(v||0),0), s1=e.daily.reduce((a,v)=>a+(v||0),0);
      e.total = typeof e._o.total!=="number" ? e._o.total : s0>0 ? e._o.total*s1/s0 : e._o.total*(on ? cpiK((e.start||"").slice(0,7),"us") : 1);
      e.monthly={}; for(const ym in e._o.monthly) e.monthly[ym]=e._o.monthly[ym]*(on ? cpiK(ym,"us") : 1); } }
  applyCloud();
}
// ---- "Cloud app": add the game's separate cloud app to every Qimai figure ----
// Some games sell through a second app on China's App Store, the cloud version (云·原神 …), which
// Qimai counts on its own. build_qimai.py splits its revenue among the banners exactly like the
// main app's and keeps it apart (qimai.json games[tag].cloud). On by default (since 2026-12-29);
// off, the figures are the main app's. On, state.qimai.games holds main + cloud and every view, rank, chart and Compare
// follows with no other change. The viewer's choice (localStorage "cloud"); build_journal.py
// and the X post images set it off. The Sensor Tower /
// Global per-banner SHARES stay on the main app (qimaiShare), so those layers never move.
let _cloud = (()=>{ try{ return localStorage.getItem("cloud")!=="off"; }catch(e){ return true; } })();
const qimaiMain = tag => { const q=state.qimai; return (q && ((q._main||q.games)||{})[tag||state.tag]) || null; };
const cloudGame = tag => { const g=qimaiMain(tag); return (g && g.cloud) || null; };
const anyCloud = () => { const q=state.qimai, gs=q && (q._main||q.games); return !!gs && Object.values(gs).some(g=>g.cloud); };
const cloudOn = () => _cloud && anyCloud();
const cloudIn = tag => cloudOn() && !!cloudGame(tag);      // this game's Qimai figures include it now
function applyCloud(){
  const main=state.qimai && state.qimai._main; if(!main) return;
  state.qimai._cloudNow=cloudOn();                  // what the games below hold (a quick second click checks it)
  if(!cloudOn()){ state.qimai.games=main; return; }
  const out={};
  for(const t in main) out[t]=main[t].cloud ? addCloud(main[t], main[t].cloud) : main[t];
  state.qimai.games=out;
}
function addCloud(g, c){
  const add=(a,b)=>{ const o=Object.assign({}, a||{}); for(const k in (b||{})) o[k]=(o[k]||0)+b[k]; return o; };
  const monthly={};
  for(const ym of new Set([...Object.keys(g.monthly||{}), ...Object.keys(c.monthly||{})])){
    const a=(g.monthly||{})[ym]||{}, b=(c.monthly||{})[ym]||{}, qtot=(a.qtot||0)+(b.qtot||0), attr=(a.attr||0)+(b.attr||0);
    monthly[ym]={qtot, attr, base: (qtot>0 && (qtot-attr)/qtot>=0.08) ? qtot : attr}; }      // build_qimai's own rule
  const banners={};
  for(const i of new Set([...Object.keys(g.banners||{}), ...Object.keys(c.banners||{})])){
    const a=(g.banners||{})[i], b=(c.banners||{})[i]; if(!a || !b){ banners[i]=a||b; continue; }
    const e=banners[i]={...a, total:(a.total||0)+(b.total||0), monthly:add(a.monthly, b.monthly),
      daily:Array.from({length:Math.max(a.daily.length, b.daily.length)}, (_,j)=>(a.daily[j]||0)+(b.daily[j]||0))};
    delete e._o;
    if(a.midrun) e.midrun=a.midrun.map(r=>{ const s=(b.midrun||[]).find(x=>x.inc===r.inc && x.new===r.new);
      return s ? {...r, base: r.base==null ? null : r.base+(s.base||0), moved:r.moved+(s.moved||0)} : r; });
  }
  return {...g, monthly, banners};
}
// a banner's cloud revenue on its own, whatever the toggle says -> {c, total, state}
function bannerCloud(b){
  const c=cloudGame(); if(!c || !b || b._synthetic) return null;
  const e=c.banners&&c.banners[b._i], main=(qimaiMain().banners||{})[b._i];
  return {c, total:(e&&e.total)||0, main:(main&&main.total)||0, before:b.end<c.released};
}
const cloudMonth = ym => { const c=cloudGame(), m=c&&c.monthly&&c.monthly[ym]; return m ? m.qtot : 0; };
// the sub-line of a Qimai scorecard: what the cloud app added, or would add
const cloudSub = v => !(v>0) || cloudIn() ? "" : ` · cloud app +${fmtUSD(v)}`;    // on: the figure itself shows both parts
// ---- "main app + cloud app = total", the one way every figure that counts the cloud app is shown ----
// c = the cloud part of tot, in fmt's unit. No cloud in it (or too little to print) = the plain figure.
const hasCv = (c, fmt) => c>0 && fmt(c)!==fmt(0);
const cvc = (c, fmt) => `<span class="cvc" title="Cloud app">${fmt(c)}</span>`;
// on one line:   $4.22M + ☁$741K = $4.96M      (a phone row puts the sum under the total)
const cvEq = (tot, c, fmt) => hasCv(c, fmt) ? `<span class="cvw"><span class="cveq">${fmt(tot-c)} + ${cvc(c, fmt)}<span class="cvq"> = </span></span><span class="cvt">${fmt(tot)}</span></span>` : fmt(tot);
// the sum alone, on its own line under a total
const cvSub = (tot, c, fmt) => hasCv(c, fmt) ? `<span class="cvsub">${fmt(tot-c)} + ${cvc(c, fmt)}</span>` : "";
// inside a sentence or a list:   $4.96M ($4.22M + ☁$741K)
const cvPar = (tot, c, fmt) => hasCv(c, fmt) ? `${fmt(tot)} <span class="cvp">(${fmt(tot-c)} + ${cvc(c, fmt)})</span>` : fmt(tot);
const qmCloud = b => cloudIn() ? (bannerCloud(b)||{}).total||0 : 0;           // cloud part of a banner's Qimai figure
const giPar = b => cvPar(b.rev, jpCloudPart(b), G), qmPar = b => cvPar(bannerQimai(b).total, qmCloud(b), fmtUSD);
// the cloud part of a month's figure on a source (0 with the toggle off), and of a banner's month
const giMonthC = ym => jpIn() && state.data._ck[ym] ? jpCloud(ym) : 0;
const bmCloud = (b, ym) => b && b._ck && b._ck[ym] ? 1-1/b._ck[ym] : 0;       // cloud fraction of a banner's month
const oursCloud = ym => ((state.monthly&&state.monthly[ym]&&state.monthly[ym].banners)||[]).reduce((a,x)=>a+x.rev*bmCloud(state.data.banners[x.i], ym), 0);
function monthCloudAmt(ym){ const s=state.dataSource, q=cloudIn() ? cloudMonth(ym) : 0;
  return s==="gamei" ? giMonthC(ym) : s==="qimai" ? q : s==="both" ? jpUSD(giMonthC(ym))+q : 0; }
const qmBannerMonthC = (i, ym) => cloudIn() ? (((cloudGame().banners||{})[i]||{}).monthly||{})[ym]||0 : 0;
// Sensor Tower's monthly dollars, by month
function cpiAdjustST(){
  const rep=state.reported && state.reported.months; if(!rep) return; const on=inflOn();
  for(const ym in rep){ const m=rep[ym]; if(m._o===undefined){ m._o={}; for(const k in m) if(k[0]!=="_" && typeof m[k]==="number") m._o[k]=m[k]; }
    const f=on ? cpiK(ym,"us") : 1; for(const k in m._o) m[k]=m._o[k]*f; }
}
// the dollars or the inflation switched on or off: reload the game so its figures are rescaled
async function fxRefresh(){
  if(!state.data || (state.data._fxOn===usdOn() && state.data._cpiOn===inflOn() && state.data._cloudOn===cloudOn()
      && (!state.qimai || state.qimai._cloudNow===cloudOn()))) return false;
  state._ctx={}; state._cmpIndex=null; state._cmpMetrics={};
  fxAdjustCN(); cpiAdjustQimai(); cpiAdjustST();
  const cur=_bmCur, tab=document.querySelector("#bmSrc [data-bmsrc].on"), open=!bannerModal.hidden;
  const y=open ? bannerModal.querySelector(".modal-card").scrollTop : 0;
  await selectGame(state.tag, true);
  // the windows under this one: banners waiting behind the open one, and the month / year window
  const fresh=b=>state.data.banners.find(x=>x.start===b.start && x.name===b.name);
  _bmStack=_bmStack.map(fresh).filter(Boolean);
  if(!periodModal.hidden && _pdCur){ const mc=periodModal.querySelector(".modal-card"), py=mc.scrollTop; openPeriod(..._pdCur); mc.scrollTop=py; }
  if(cur && open){
    const nb=state.data.banners.find(x=>x.start===cur.start && x.name===cur.name);
    if(nb){ openBanner(nb, true);
      if(tab){ const t=document.querySelector(`#bmSrc [data-bmsrc="${tab.dataset.bmsrc}"]`); if(t && !t.classList.contains("on")) t.click(); }
      bannerModal.querySelector(".modal-card").scrollTop=y; } }
  if($("#compareModal") && !$("#compareModal").hidden && typeof renderCompareResult==="function"){
    await buildCompareIndex(); renderCompareResult(); }
  return true;
}
const G = oku => usdOn() ? fmtUSD(oku*1e8/fxRate("JPY")) : "¥" + fmtG(oku);
// a $ range sharing one prefix (and one suffix when both ends share it): "$24.3–28.7M"
function fmtUSDRange(lo, hi){
  if(hi==null || Math.abs(hi-lo)<1e-9) return fmtUSD(lo);
  const a=fmtUSD(lo), b=fmtUSD(hi), ua=a.replace(/[\d.$]/g,""), ub=b.replace(/[\d.$]/g,"");
  return ua===ub ? a.slice(0, a.length-ua.length)+"–"+b.slice(1) : a+"–"+b.slice(1);
}
// ---- "game-i + Qimai $": Japan + China iPhone as ONE figure, in US$. game-i's yen goes to
// dollars like everywhere else (the rate of when it was earned, fxAdjust), Qimai is already in
// dollars. The only view that adds two sources together: it is two stores (Japan mobile + China
// iPhone), not worldwide revenue — Sensor Tower is the worldwide layer.
const jpUSD = oku => (oku>0 && fxRate("JPY")) ? oku*1e8/fxRate("JPY") : 0;
function bannerBoth(b){ const q=bannerQimai(b), jp=jpUSD(b&&b.rev), cn=q.hasData?(q.total||0):0;
  return {jp, cn, total:jp+cn, hasCN:q.hasData}; }
const usdSrc = s => s==="st" || s==="qimai" || s==="both";
const srcFmtOf = s => usdSrc(s) ? fmtUSD : s==="cn" ? fmtCNY : G;
// the rate every converted figure uses, said the same way everywhere
// (the rate of the day it was earned; today's for reference)
function fxLine(cny){ const f=state.fx; if(!f || !f.per_usd) return "";
  return `the ECB rate of when it was earned (today $1 = ¥${f.per_usd.JPY}${cny?` = CN¥${f.per_usd.CNY}`:""}, ${per(f.date)})`; }
const fxSrc = f => /European Central Bank/.test(f.source||"") ? "ECB reference rate" : (f.source||"").replace(/ \(.*\)$/,"");

// ---- external global monthly revenue, in USD (a comparison layer vs game-i) ----
// Source: the actual Sensor Tower / gacharevenue monthly REPORT figures, read from the
// report images (data/reported_revenue.json) — combined region (all regions incl. China
// iOS + a separate JP server where one exists), Oct 2021 -> present. Images only, no
// reconstruction. A month with no report yet simply shows no ST.
// A DIFFERENT measurement from game-i (global USD, not JP-iOS 億G) — shown side by side,
// NEVER summed with game-i.
function fmtUSD(v){
  if(v==null||v<=0) return "$0";
  if(v>=1e9) return "$"+(v/1e9).toFixed(2)+"B";
  if(v>=1e8) return "$"+Math.round(v/1e6)+"M";
  if(v>=1e7) return "$"+(v/1e6).toFixed(1)+"M";
  if(v>=1e6) return "$"+(v/1e6).toFixed(2)+"M";   // small millions keep 2 decimals so
  if(v>=1e3) return "$"+Math.round(v/1e3)+"K";    // e.g. 1.24M and 1.28M don't both read "1.2M"
  return "$"+Math.round(v);
}
// {ym -> {rev, method}} for one game, straight from the published report figures
// (data/reported_revenue.json) — images only, no reconstruction. Months with no
// report yet (the newest, until its report is posted) simply have no ST value.
function extGameMonths(tag){
  tag = tag || state.tag; const out={};
  const rep=state.reported&&state.reported.months;
  if(rep) for(const ym in rep){ const v=rep[ym][tag];
    if(typeof v==="number") out[ym]={rev:v, method: rep[ym]._approx||rep[ym]._rough?"reported_approx":"reported",
      usonly: !!rep[ym]._usonly, rough: !!rep[ym]._rough}; }
  return out;
}
// A month the report itself flags (data/reported_revenue.json month_notes): its warning, shown
// only for that month, wherever the month's Sensor Tower figure appears
function stMonthNote(ym){ const n=state.reported&&state.reported.month_notes; return (n&&n[ym])||null; }
function stNoteHTML(ym){ const n=stMonthNote(ym);
  return n ? `<div class="mo-warn st-note">⚠ <b>${esc(n.title)}</b> ${esc(n.text)}</div>` : ""; }
// {rev, method} for one game+month (defaults to the current game), or null.
function extMonth(ym, tag){ return extGameMonths(tag)[ym]||null; }
// Sum external monthly revenue over months matching pred(ym) -> {rev,months,hasApprox} or null.
function extSum(pred, tag){
  const mm=extGameMonths(tag); let rev=0, months=0, hasApprox=false;
  for(const ym in mm){ if(!pred(ym)) continue;
    rev+=mm[ym].rev; months++;
    if(mm[ym].method==="reported_approx") hasApprox=true; }
  return months?{rev,months,hasApprox}:null;
}
// A banner's ESTIMATED Sensor Tower revenue (global USD). Sensor Tower only publishes a
// monthly total per game, so per banner we take its share of that month's game-i revenue
// and apply it to the month's real ST figure, then SUM across every month the banner ran
// (a banner spanning two months adds both). Returns {total, months:[{ym,share,stMonth,
// contrib}], covered, missing, hasData, partial} — `partial` = ran in a month with no ST
// figure yet, so the total is incomplete. Cached on the banner (data is static per session).
function bannerST(b){
  if(!b || b._synthetic) return {total:0, months:[], covered:0, missing:0, hasData:false, partial:false};
  if(b._st) return b._st;
  const bm=state.monthly||{}, gi=state.data.monthly||{};
  const months=[]; let total=0, covered=0, missing=0;
  for(const ym of Object.keys(bm).sort()){
    const entry=bm[ym].banners.find(x=>x.i===b._i); if(!entry) continue;    // banner ran this month
    const o=bm[ym].ours||0, g=gi[ym];
    const base=(g!=null && o>0 && (g-o)/g>=0.08) ? g : o;                    // same denominator as the composition bar
    // Two-source share: game-i (JP) is one daily read of how the month split between
    // banners; Qimai (China iPhone) is a second, independent one. Average them where both
    // exist, so the monthly total is apportioned on two daily sources instead of just
    // game-i; fall back to game-i alone where Qimai has no data.
    const giShare=giMonthShare(b, ym, entry.rev, base);
    const qmS=qimaiShare(b, ym);
    const share = blendShare(giShare, qmS);
    const qmR=(qmS!=null) ? (((qimaiMain().banners[b._i]||{}).monthly||{})[ym]||0) : null;
    const st=extMonth(ym);
    const rec={ym, share, giShare, qmShare:qmS, qmRev:qmR, jp:entry.rev, jpC:bmCloud(b, ym)};
    if(st){ const c=share*st.rev; total+=c; covered++; months.push({...rec, stMonth:st.rev, contrib:c, method:st.method}); }
    else   { missing++; months.push({...rec, stMonth:null, contrib:null}); }
  }
  return (b._st={total, months, covered, missing, hasData:covered>0, partial:missing>0&&covered>0});
}
// Which major version a whole month belongs to (by the version live on the 1st) —
// same rule as versionOf, so months and banners bucket consistently. Data is monthly
// and versions are date-based, so a version's launch month is approximate.
function versionOfYm(ym){
  const v=VERSIONS[state.tag]; if(!v) return null;
  const d=ym+"-01"; let cur=v[0][0];
  for(const [label,date] of v){ if(d>=date) cur=label; else break; }
  return cur;
}
// A small "ST $X" chip (ST = Sensor Tower). "*" marks approximate values — a
// region-summed older report.
function stChip(rev, method, extra){
  if(rev==null) return "";
  const isSum = method && typeof method==="object";
  const approx = method==="reported_approx" || (isSum && method.hasApprox);
  const base = isSum
    ? "gacharevenue / Sensor Tower published monthly report figures summed — combined region, USD"
    : "gacharevenue / Sensor Tower published monthly report figure — combined region (all regions incl. China iOS + separate JP server), USD";
  const tip = base
    + (approx?". Approximate — a region-summed older report, or a month the report calls rough":"")
    + (extra?". "+extra:"");
  return `<span class="st-chip${approx?" est":""}" title="${esc(tip)}">ST ${fmtUSD(rev)}${approx?"*":""}</span>`;
}

// ---- Global monthly revenue layer, in CNY (a third comparison layer) ----------------
// Source: 天天背锅崩坏娘's monthly 二次元手游全球总流水 ranking on Bilibili, the longest
// continuous CN-side gacha record there is (Nov 2021 -> present, no gaps). The author
// publishes it only as burned-in captions in a video, so scripts/scrape_bilibili_cn.py
// reads the figures off the frames with OCR; data/cn_monthly.json is the result.
//
// It measures something different again from BOTH other layers: GLOBAL revenue across
// ALL platforms (mobile + PC + PlayStation + overseas Xbox), in yuan. Never summed with
// either of them. Two quirks the UI has to carry:
//   * miHoYo titles are a RANGE, because the author excludes miHoYo's undisclosed
//     支付中心 (direct top-up) channel — so those figures are understated.
//   * The metric changes basis at Nov 2023, from 总收入 (normally net of the store cut)
//     to 总流水 (gross billings). Rows carry their own label and the UI marks the break.
// Written CN¥, never a bare ¥, so it can't be mistaken for game-i's Japanese yen.
// The source publishes whole 万 (10,000 yuan), so a figure divided by 1e6 always lands
// on exactly two decimals -- keep them. Rounding to whole millions made genuinely
// different months read identically: ZZZ was 34478万 in May and 34502万 in June, and
// both displayed as "CN¥345M". Billions keep three decimals for the same reason.
function fmtCNY(v){
  if(usdOn()) return fmtUSD(v/fxRate("CNY"));
  if(v==null||v<=0) return "CN¥ 0";
  if(v>=1e9) return "CN¥ "+(v/1e9).toFixed(3)+"B";
  if(v>=1e6) return "CN¥ "+(v/1e6).toFixed(2)+"M";
  if(v>=1e3) return "CN¥ "+(v/1e3).toFixed(1)+"K";
  return "CN¥ "+Math.round(v);
}
// A range renders as one figure when both ends match; otherwise the two ends share the
// currency prefix, and the magnitude suffix too when both fall in the same band. A range
// crossing M into B keeps both suffixes but still prints "CN¥" once -- repeating it gave
// "CN¥869.32M–CN¥1.019B", wide enough to push the KPI tile out of its card.
function fmtCNYRange(lo, hi){
  if(usdOn()) return fmtUSDRange(lo/fxRate("CNY"), hi==null?null:hi/fxRate("CNY"));
  if(hi==null||hi===lo) return fmtCNY(lo);
  const a=fmtCNY(lo), b=fmtCNY(hi);
  const ua=a.replace(/[\d.\s]+/g,""), ub=b.replace(/[\d.\s]+/g,"");
  if(ua===ub) return a.replace(/([\d.]+)/,"$1 – "+b.match(/[\d.]+/)[0]);
  return a+" – "+b.replace("CN¥ ","");
}
// Compact CN range for the tight by-Month cells: whole millions, no spaces (e.g.
// "CN¥161–191M"), so it fits a phone-width column. Full precision stays in the KPI tile
// and the banner modal. Hundreds-of-millions ranges lose nothing meaningful to rounding.
function fmtCNYRangeC(lo, hi){
  if(usdOn()) return fmtUSDRange(lo/fxRate("CNY"), hi==null?null:hi/fxRate("CNY"));
  const band=v=> v>=1e9?["B",1e9,2] : v>=1e6?["M",1e6,0] : v>=1e3?["K",1e3,0] : ["",1,0];
  const [ua,da,pa]=band(lo);
  if(hi==null||hi===lo) return "CN¥"+(lo/da).toFixed(pa)+ua;
  const [ub,db,pb]=band(hi);
  return ua===ub ? "CN¥"+(lo/da).toFixed(pa)+"–"+(hi/db).toFixed(pb)+ub
                 : "CN¥"+(lo/da).toFixed(pa)+ua+"–"+(hi/db).toFixed(pb)+ub;
}
// One scalar per row for bar length, sorting and sums. A range's midpoint is the
// least-wrong single number; the range itself is always shown in the text beside it.
const cnMid = r => r ? (r.lo + (r.hi==null?r.lo:r.hi))/2 : 0;
// {ym -> {lo, hi, metric, inferred, mihoyo, conf}} for one game.
function cnGameMonths(tag){
  tag = tag || state.tag; const out={};
  const g = state.cn && state.cn.games && state.cn.games[tag];
  if(g) for(const ym in g.monthly){ const r=g.monthly[ym];
    out[ym]={lo:r.rev_min_cny, hi:r.rev_max_cny, metric:r.metric_cn,
             inferred:!!r.metric_inferred, mihoyo:!!r.excludes_mihoyo_payment_center,
             conf:r.confidence}; }
  return out;
}
function cnMonth(ym, tag){ return cnGameMonths(tag)[ym]||null; }
// Sum Global monthly revenue over months matching pred(ym) -> {lo,hi,months,mixed} or null.
function cnSum(pred, tag){
  const mm=cnGameMonths(tag); let lo=0, hi=0, months=0; const labels=new Set();
  for(const ym in mm){ if(!pred(ym)) continue;
    lo+=mm[ym].lo; hi+=(mm[ym].hi==null?mm[ym].lo:mm[ym].hi); months++;
    if(mm[ym].metric) labels.add(mm[ym].metric); }
  return months?{lo,hi,months,mixed:labels.size>1}:null;
}
// The data month at which the caption's metric switches 总收入 -> 总流水. Read from the
// data rather than hard-coded, so it stays right if the scrape is re-run.
function cnMetricBreak(tag){
  const mm=cnGameMonths(tag), ks=Object.keys(mm).sort();
  for(let i=1;i<ks.length;i++) if(mm[ks[i]].metric!==mm[ks[i-1]].metric) return ks[i];
  return null;
}
// Does a set of months straddle the 收入/流水 change? Summing across it compares net
// against gross, so anywhere we do sum we say so.
function cnMixedMetric(pred, tag){
  const mm=cnGameMonths(tag), seen=new Set();
  for(const ym in mm) if(pred(ym) && mm[ym].metric) seen.add(mm[ym].metric);
  return seen.size>1;
}
// A banner's ESTIMATED CN revenue. Same construction as bannerST: the source publishes
// only a monthly total, so a banner takes its share of that month's game-i revenue and
// applies it to the CN month, summed across the months it ran. Inherits every caveat of
// the ST version PLUS a weaker one — game-i is Japan mobile, this total is worldwide and
// includes PC and console, so the share is a rougher proxy still.
function bannerCN(b){
  if(!b || b._synthetic) return {lo:0, hi:0, months:[], covered:0, missing:0, hasData:false, partial:false, mixed:false};
  if(b._cn) return b._cn;
  const bm=state.monthly||{}, gi=state.data.monthly||{};
  const months=[]; let lo=0, hi=0, covered=0, missing=0; const labels=new Set();
  for(const ym of Object.keys(bm).sort()){
    const entry=bm[ym].banners.find(x=>x.i===b._i); if(!entry) continue;
    const o=bm[ym].ours||0, g=gi[ym];
    const base=(g!=null && o>0 && (g-o)/g>=0.08) ? g : o;                   // same denominator as ST
    // same two-source blend as bannerST: average game-i's and Qimai's month share
    const giShare=giMonthShare(b, ym, entry.rev, base);
    const qmS=qimaiShare(b, ym);
    const share = blendShare(giShare, qmS);
    const qmR=(qmS!=null) ? (((qimaiMain().banners[b._i]||{}).monthly||{})[ym]||0) : null;
    const cn=cnMonth(ym);
    const rec={ym, share, giShare, qmShare:qmS, qmRev:qmR, jp:entry.rev, jpC:bmCloud(b, ym)};
    if(cn){ lo+=share*cn.lo; hi+=share*(cn.hi==null?cn.lo:cn.hi); covered++;
            if(cn.metric) labels.add(cn.metric);
            months.push({...rec, cnLo:cn.lo, cnHi:cn.hi, metric:cn.metric,
                         contribLo:share*cn.lo, contribHi:share*(cn.hi==null?cn.lo:cn.hi), mihoyo:cn.mihoyo}); }
    else  { missing++; months.push({...rec, cnLo:null, cnHi:null}); }
  }
  return (b._cn={lo, hi, months, covered, missing, hasData:covered>0,
                 partial:missing>0&&covered>0, mixed:labels.size>1});
}
// A small "CN ¥X" chip, mirroring stChip. Marks miHoYo rows, whose 支付中心 revenue the
// source excludes outright, and rows whose metric label had to be read from the episode.
function cnChip(row, extra){
  if(!row) return "";
  const est = row.mihoyo || row.hi>row.lo;
  const tip = "天天背锅崩坏娘's monthly ranking — GLOBAL revenue, all platforms "
    + "(mobile + PC + PlayStation), in yuan. Rank-derived estimate, not reported sales"
    + (row.metric?`. Metric on screen: ${row.metric}`:"")
    + (row.mihoyo?". miHoYo's 支付中心 direct top-up channel is excluded, so this is understated — hence the range":"")
    + (row.inferred?". Metric label unreadable on this month's caption; taken from the rest of that episode":"")
    + (extra?". "+extra:"");
  return `<span class="cn-chip${est?" est":""}" title="${esc(tip)}">CN ${fmtCNYRange(row.lo,row.hi)}</span>`;
}

// ---- Qimai China-iPhone revenue layer (USD, App Store gross, daily) ------------------
// A DAILY source like game-i, so per banner it's a direct figure — the sum of Qimai's
// daily China-iPhone revenue over the banner's run (each concurrent day split among the
// running banners the same way game-i's daily model splits it). Precomputed in
// data/qimai.json (scripts build it), keyed by the banner's array index (= _i). USD.
function hasQimai(tag){ tag=tag||state.tag;
  return !!(state.qimai && state.qimai.games && state.qimai.games[tag]); }
function bannerQimai(b){
  if(!b || b._synthetic) return {total:0, months:[], hasData:false};
  if(b._qm!==undefined) return b._qm;
  const g = state.qimai && state.qimai.games && state.qimai.games[state.tag];
  const e = g && g.banners && g.banners[b._i];
  if(!e) return (b._qm={total:0, months:[], daily:[], hasData:false});
  const months=Object.keys(e.monthly||{}).sort().map(ym=>({ym, rev:e.monthly[ym]}));
  const daily=e.daily||[];
  const peak=daily.length?Math.max(...daily):0, peakDay=daily.indexOf(peak)+1;
  return (b._qm={total:e.total||0, months, daily, start:e.start||b.start, peak, peakDay, hasData:(e.total||0)>0});
}
// This game's banners ranked by Qimai China-iPhone revenue (desc) -> {rank, of, yrank, yof}.
function qimaiRankInfo(b){
  const g=state.qimai&&state.qimai.games&&state.qimai.games[state.tag]; if(!g) return null;
  const withRev=state.data.banners.filter(x=>!x._synthetic && !x.pending && bannerQimai(x).total>0);
  const sorted=[...withRev].sort((x,y)=>bannerQimai(y).total-bannerQimai(x).total);
  const rank=sorted.findIndex(x=>x._i===b._i)+1; if(!rank) return null;
  const yr=withRev.filter(x=>x.year===b.year).sort((x,y)=>bannerQimai(y).total-bannerQimai(x).total);
  const yrank=yr.findIndex(x=>x._i===b._i)+1;
  return {rank, of:sorted.length, yrank, yof:yr.length};
}
// Build-up chart from Qimai's REAL daily China revenue (not a reconstruction) — bars are
// each day's dollars, the line is the running total. Mirrors buildupSVG but in USD.
// A game-i-shaped daily breakdown from Qimai's REAL daily China revenue: {days:[{i,rank,
// add,cum}]} — rank is the China iOS rank that day (from cnRunSeries), add is the day's
// attributed China dollars, cum the running total. Feeds the SAME buildupSVG/dailyTable
// game-i uses, so the section renders identically, just in USD with the China rank.
function qimaiBD(b){
  const qm=bannerQimai(b); if(!qm.daily.length) return null;
  const run=cnRunSeries(b)||[];   // China rank, now aligned to the same China window as the revenue
  const shown=cnShown(run), pk=cnPeakIdx(run);   // the peak day shows its peak (cnShown)
  const g=state.qimai&&state.qimai.games&&state.qimai.games[state.tag];
  const qFirst=(g&&g.first)||null, qLast=(g&&g.last)||null;   // the China dates Qimai has posted
  const s0=new Date((qm.start||b.start)+"T00:00:00");   // China run start (offset from game-i's)
  let cum=0, cumC=0; const cd=(cloudIn() && ((cloudGame().banners||{})[b._i]||{}).daily)||[];
  const days=qm.daily.map((add,i)=>{
    const dt=new Date(s0); dt.setDate(dt.getDate()+i);
    const iso=`${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}-${String(dt.getDate()).padStart(2,"0")}`;
    // game-i tracks the GLOBAL calendar, which can run a day past Qimai's latest posted day
    // (or start before Qimai's history) — those days have no estimate yet, not a real ¥0.
    const noData = (qLast!=null && iso>qLast) || (qFirst!=null && iso<qFirst);
    const c=cd[i]||0; if(!noData){ cum+=add; cumC+=c; }                        // a pending day doesn't advance the running total
    const by=run[i]&&run[i].byOther;
    return {i, iso, rank:shown[i]!=null?shown[i]:null, isPeak:i===pk, add, cum, c, cumC, noData, other:by||null,
            otherShort:by?shortTaker(midRunTaker(b)):null, gameRank:by?run[i].game:null}; });
  return {days};
}
// Front-loading of the REAL daily curve: what share of the run's total landed by day 3,
// day 7, and which day it passed half. Mirrors burnout() but on measured daily, not rank.
function qimaiBurnout(b){
  const qm=bannerQimai(b); const d=qm.daily; if(!d.length) return null;
  const tot=d.reduce((a,c)=>a+c,0); if(tot<=0) return null;
  const at=n=>d.slice(0,n).reduce((a,c)=>a+c,0)/tot;
  let run=0, half=null; for(let i=0;i<d.length;i++){ run+=d[i]; if(half==null && run>=tot/2) half=i+1; }
  return {days:d.length, d3:at(3), d7:at(7), half};
}
// Median first-3-day / first-week / half-by-day across finished Qimai banners.
function qimaiGameBurn(){
  if(state._qGameBurn!==undefined) return state._qGameBurn;
  const d3=[],d7=[],half=[];
  for(const b of state.data.banners){
    if(b._synthetic||b.pending||b.ongoing) continue;
    const bo=qimaiBurnout(b); if(bo && bo.days>=BURN_MIN_DAYS){ d3.push(bo.d3); d7.push(bo.d7); half.push(bo.half); }
  }
  if(d7.length<5) return (state._qGameBurn=null);
  return (state._qGameBurn={med:_med(d7), med3:_med(d3), medHalf:_med(half), n:d7.length});
}
// The build-up analysis, mirroring burnBlock() but on Qimai's measured China daily: the
// front-loading tiles, an ongoing projection (so far vs the game's usual curve), and a
// finished-run comparison against the game's other Qimai banners.
function qimaiBurnBlock(b){
  const bo=qimaiBurnout(b); if(!bo || (!b.ongoing && bo.days<8)) return "";
  const pc=x=>Math.round(x*100)+"%", nm=esc(gameName());
  const tiles=`<div class="bm-stats bm-share3 bm-burn">
    <div class="bm-stat"><span class="l">First 3 days</span><span class="v">${pc(bo.d3)}</span></div>
    <div class="bm-stat"><span class="l">First week</span><span class="v">${pc(bo.d7)}</span></div>
    <div class="bm-stat"><span class="l">Half earned by</span><span class="v">Day ${bo.half}</span></div>
  </div>`;
  if(b.ongoing){
    const scheduled=Math.round((Date.parse(b.end)-Date.parse(b.start))/864e5)+1;
    const pj=qimaiProjection(b), posted=qimaiPosted(b), D=posted.length, soFar=posted.reduce((a,c)=>a+c,0),
      lastC=((qimaiBD(b)||{days:[]}).days.filter(d=>!d.noData)[D-1]||{}).c||0;
    if(!pj)
      return `<div class="bm-cap">This run is <b>still going</b> — day <b>${D}</b> of ${scheduled}. There isn't enough finished Qimai history for ${nm} to say where its China total lands yet.</div>`;
    return `<div class="bm-stats bm-share3 bm-burn">
      <div class="bm-stat"><span class="l">Day</span><span class="v">${D} of ${scheduled}</span></div>
      <div class="bm-stat"><span class="l">Latest day</span><span class="v">${fmtUSD(posted[D-1])}</span>${cvSub(posted[D-1], lastC, fmtUSD)}</div>
      <div class="bm-stat sum"><span class="l">Tracking towards</span><span class="v">${fmtUSD(pj.mid)}</span>${placeSub(qmPlace(b, pj))}</div>
    </div>
    ${projMoveHTML(pj, fmtUSD, projDayWhy(posted, posted, "qm", fmtUSD))}
    <div class="bm-cap">At <b>${cvPar(posted[D-1], lastC, fmtUSD)}</b> on day <b>${D}</b> with <b>${cvPar(soFar, qmCloud(b), fmtUSD)}</b> banked, and <b>${scheduled-D}</b> days still to run:
      the ${pj.n} finished ${nm} banners that ${pj.near?`were taking a similar amount on day ${D}`:`ran at least this long`}
      carried on in a way that puts this one ${projRangeTxt(pj, fmtUSD)}</div>
    ${projSureHTML("qm", D)}`;
  }
  const g=qimaiGameBurn(); if(!g) return tiles;
  if(bo.days<BURN_MIN_DAYS) return tiles+`<div class="bm-cap">At <b>${bo.days} days</b> this run is too short to line up against ${nm}'s longer banners.</div>`;
  const d=(bo.d7-g.med)*100;
  const verdict = Math.abs(d)<5 ? `right about typical for ${nm}`
    : d>0 ? `<b>more front-loaded</b> than a typical ${nm} banner`
          : `<b>a longer tail</b> than a typical ${nm} banner`;
  const gap=(mine,norm)=>{const k=Math.round((mine-norm)*100);
    return Math.abs(k)<4?"about the same":`<b>${Math.abs(k)} points ${k>0?"more":"less"}</b>`;};
  return tiles+`<div class="bm-cap">In China dollars this run is ${verdict}. Across ${g.n} finished ${nm}
    banners the usual one takes <b>${Math.round(g.med3*100)}%</b> in its first 3 days (this one ${gap(bo.d3,g.med3)}),
    <b>${Math.round(g.med*100)}%</b> in its first week (${gap(bo.d7,g.med)}), and is half done by
    day <b>${g.medHalf}</b> against this one's day <b>${bo.half}</b>.</div>`;
}
// "How this run compares" on Qimai China-iPhone dollars: where the run's total sits among
// the game's banners (all-time + this year), and the nearest peers with their figures.
// "How this run compares" for the Qimai tab. Same structure as the Global tab (it's the same
// China chart), so it carries the full set game-i's tab has — placement scopes, percentile,
// median, top-20/50 hold, rank slip, the anchor, and the two face strips — but the money is
// Qimai's REAL per-banner China-iPhone revenue, not the CN¥ estimate. Rank readings come
// from cnRunStats (the real store chart); the money from bannerQimai.
// Qimai China-$ a peer had banked by day D (sum of its first D daily figures), for the
// "similar total by day" comparison on ongoing runs — mirrors cumAtDay on real daily.
function qmCumAtDay(p, D){ const g=state.qimai&&state.qimai.games&&state.qimai.games[state.tag];
  const e=g&&g.banners&&g.banners[p.b._i]; if(!e||!e.daily) return null;
  return e.daily.slice(0,D).reduce((a,c)=>a+c,0); }
function qimaiAnalysisBlock(b){
  const qm=bannerQimai(b); if(!qm.hasData) return "";
  const st=cnRunStats(b);
  const qmRev=p=>bannerQimai(p.b).total;
  const qmPeak=p=>bannerQimai(p.b).peak;   // biggest single China-iPhone day
  // No China rank for this run: fall back to a revenue-only placement + peers.
  if(!st || st.none){
    const r=qimaiRankInfo(b);
    let place=`<div class="bm-verdict call"><span class="head">Where this run sits by China revenue</span>`;
    if(r){ const band=r.rank<=r.of/2?`top <b>${Math.max(1,Math.round(100*r.rank/r.of))}%</b>`:`bottom <b>${Math.max(1,Math.round(100*(r.of-r.rank+1)/r.of))}%</b>`;
      place+=` This banner's <b>${qmPar(b)}</b> ranks <b>${ordinal(r.rank)}</b> of the game's <b>${r.of}</b> banners with Qimai data — its ${band}.`;
      if(r.yof>=2) place+=` Among ${b.year}'s <b>${r.yof}</b> it is <b>${ordinal(r.yrank)}</b>.`; }
    place+=` No China chart covers this run, so this is a revenue-only read.</div>`;
    return `<h3>How this run compares</h3>${place}`;
  }
  const peers=cnPeers().filter(p=>p.b._i!==b._i);
  if(peers.length<3) return "";
  const ver=hasVersions(state.tag)?versionOf(b):null;
  const kind=b.rerun?"rerun":"debut";
  const cohort=peers.filter(p=>!!p.b.rerun===!!b.rerun && !p.b.ongoing);
  const pk=st.peak, n=v=>v===0?"none":`<b>${v}</b>`;

  const scopes=[];
  if(ver){ const g=cohort.filter(p=>versionOf(p.b)===ver).map(p=>p.st.peak); if(g.length>=2) scopes.push([`${ver}`,_place([...g,pk],pk)]); }
  const yrS=cohort.filter(p=>p.b.year===b.year).map(p=>p.st.peak); if(yrS.length>=2) scopes.push([`${b.year}`,_place([...yrS,pk],pk)]);

  const sameYear=cohort.filter(p=>p.b.year===b.year);
  const base=sameYear.length>=3?sameYear:cohort;
  const baseLab=sameYear.length>=3?`in ${b.year}`:"across this game's history";

  const chkD=Math.min(7,st.days);
  const rkCN=x=>{const r=(x.st.run||[])[chkD-1]; const v=r?r.rank:null; return v==null?OFF_CHART:v;};
  let slipLine="",mineRank=null;
  if(chkD>=3&&st.days>=3){ mineRank=rkCN({b,st}); const mineSlip=slipOf(pk,st.peakDay,mineRank,chkD);
    const peerSlips=cohort.filter(q=>q.st.days>=chkD).map(q=>slipOf(q.st.peak,q.st.peakDay,rkCN(q),chkD)).filter(v=>v!=null);
    if(mineSlip!=null&&peerSlips.length>=5){ const medSlip=_med(peerSlips);
      const word=mineSlip>medSlip*1.3?"<b>falling faster</b> than most":mineSlip<medSlip*0.7?"<b>holding better</b> than most":"about the usual pace";
      slipLine=`<b>${mineRank>=OFF_CHART?`${OFF_CHART}+`:`#${mineRank}`}</b> by day ${chkD}, losing about <b>${mineSlip.toFixed(1)}</b> places a day since its peak — ${word} (usual: ${medSlip.toFixed(1)}).`; } }

  // two face strips: by China revenue (the money spine) and by peak rank
  let revStrip="", rankStrip="";
  // By PEAK China-iPhone day (biggest single day), not total — the "similar total by day"
  // list below already covers the total, so this strip reads the height of the spike instead.
  // the strips show every banner of the year, running ones included (a concurrent banner belongs
  // next to this one); the placement lines above still compare against finished runs only
  const yrRev=peers.filter(p=>p.b.year===b.year && qmPeak(p)>0);
  if(yrRev.length>=2 && qm.peak>0){ const hi=yrRev.filter(p=>qmPeak(p)>qm.peak).length, lo=yrRev.length-hi;
    revStrip=cohortStrip([...yrRev,{b,st}].sort((x,y)=>qmPeak(y)-qmPeak(x)),b,x=>fmtUSD(qmPeak(x)),
      `This game's <b>${yrRev.length+1}</b> banners in ${b.year} by their biggest single China-iPhone day — ${n(hi)} had a bigger day than this one, ${n(lo)} the same or smaller.`,"By China iOS revenue at peak"); }
  const yrAll=peers.filter(p=>p.b.year===b.year);
  if(yrAll.length>=2){ const hi=yrAll.filter(p=>p.st.peak<pk).length, lo=yrAll.length-hi;
    rankStrip=cohortStrip([...yrAll,{b,st}].sort((x,y)=>x.st.peak-y.st.peak),b,x=>`#${x.st.peak}`,
      `The same banners by peak rank, best first — ${n(hi)} peaked higher than this one, ${n(lo)} the same or lower.`,"By peak rank"); }

  const places=[];
  scopes.forEach(([lab,r],k)=>places.push(`<b>${ordinal(r.place)}</b> of ${r.of}${k?"":` ${kind}s`} in ${lab}`));
  if(cohort.length>=5){ const r=_place([...cohort.map(p=>p.st.peak),pk],pk); places.push(`<b>${ordinal(r.place)}</b> of ${r.of} all-time`); }
  // the qualitative read on peak vs staying power, against this game's usual run
  let holdRead="";
  if(cohort.length>=5){ const m50=_med(base.map(p=>p.st.top50)), hiPeak=pk<=_med(base.map(p=>p.st.peak)), held=st.top50>=m50;
    if(!b.ongoing) holdRead=hiPeak&&held?"it both peaked better and held longer"
      :hiPeak?"it peaked better than most but faded earlier — a short, sharp run"
      :held?"it never peaked as high, but held on longer than most":"it neither climbed as high nor lasted as long"; }
  const fadeLi=slipLine?`<b>Fade:</b> ${slipLine}`:"";
  const place=`<div class="bm-verdict call"><span class="head">Where this run sits on China's chart</span>
    ${compareFactsHTML({st, kind, baseLab, base, ranksOf:p=>(p.st.run||[]).map(x=>x.rank), mine:(st.run||[]).map(x=>x.rank),
      ongoing:b.ongoing, places, fade:fadeLi, holdRead})}
    ${revStrip}${rankStrip}
    <span class="after">#1 here is the whole Chinese App Store, not just games, so these ranks sit against Douyin and WeChat as well. The rank is the real store chart; the dollars are Qimai's China-iPhone estimate for this same run — one market, one platform, the tightest read of the tabs. Norms are per-game: a #20 peak is near the bottom for this game's ${kind}s in some years and near the top in others, so the comparison is always against this game alone.</span></div>`;

  // peer lists — figures are Qimai China $ (main), with game-i/ST alongside
  const peerRow=(p,sub)=>{ const stv=bannerST(p.b);
    const figs=[`<span class="main">${qmPar(p.b)}</span>`];
    if(stv.hasData) figs.push(`<span>ST ≈${fmtUSD(stv.total)}</span>`);
    if(p.b.rev>0) figs.push(`<span>game-i ${giPar(p.b)}</span>`);
    return `<div class="bm-peer" data-i="${p.b._i}" title="Open ${esc(peerName(p.b))}" style="--av-ring:${barColor(p.b)}">
      <span class="av">${avatarHTML(p.b)}</span>
      <span class="who"><span class="nm">${esc(peerName(p.b))}</span><span class="sub">${sub}</span></span>
      <span class="figs">${figs.join("")}</span></div>`; };
  // Peers by CHINA TOTAL, not peak rank — for Qimai the money is the spine. On an ongoing
  // run, compare at the same elapsed day (what each had banked by day D); on a finished one,
  // by the final total.
  // days Qimai has POSTED — a running banner's list can end on a day not posted yet (a $0 that
  // isn't real), which would put this a day ahead of the build-up above it
  const D=b.ongoing ? qimaiPosted(b).length : qm.daily.length;
  const onCum = b.ongoing && D>=2;
  const sameDay = peers.filter(p=>!p.b.ongoing && qmCumAtDay(p,D)!=null && qmCumAtDay(p,D)>0);
  const near = onCum && sameDay.length>=3
    ? pickPeers(sameDay, b, qm.total, p=>qmCumAtDay(p,D))
    : pickPeers(peers.filter(p=>qmRev(p)>0), b, qm.total, p=>qmRev(p));
  const rows=near.map(p=>peerRow(p, onCum && sameDay.length>=3
    ? `${fmtUSD(qmCumAtDay(p,D))} by day ${D} · finished ${fmtUSD(qmRev(p))} · peak #${p.st.peak} · ${per(p.b.start)}${p.b.rerun?" · rerun":""}`
    : `${fmtUSD(qmRev(p))} · peak #${p.st.peak} on day ${p.st.peakDay} · ${per(p.b.start)}${p.b.rerun?" · rerun":""}`)).join("");
  const nearHdr = onCum && sameDay.length>=3 ? `Banners at a similar total by day ${D}` : `Banners at a similar total`;
  const rkLabCN=v=>v>=OFF_CHART?`${OFF_CHART}+`:`#${v}`;
  let dayList="";
  if(mineRank!=null){ const dNear=pickPeers(peers.filter(q=>q.st.days>=chkD && qmRev(q)>0), b, mineRank, rkCN);
    if(dNear.length>=3) dayList=`<h3>Banners at a similar rank by day ${chkD}</h3>
      <div class="bm-peerlist">${dNear.map(q=>peerRow(q,`${rkLabCN(rkCN(q))} by day ${chkD} · peak #${q.st.peak} on day ${q.st.peakDay} · opened #${q.st.open} · ${per(q.b.start)}${q.b.rerun?" · rerun":""}`)).join("")}</div>`; }

  // verdict — this run's China total against the peers it resembles
  const nearRevs=near.map(p=>qmRev(p)).filter(v=>v>0).sort((a,c)=>a-c);
  const spread=nearRevs.length?`${fmtUSD(nearRevs[0])} to ${fmtUSD(nearRevs[nearRevs.length-1])}`:"—";
  const md=nearRevs.length?_med(nearRevs):0;
  let head, body;
  if(!b.ongoing){ const diff=md?qm.total/md:1;
    const word=diff>=1.25?"well above":diff>=1.05?"above":diff<=0.75?"well below":diff<=0.95?"below":"in line with";
    head="How it turned out";
    body=`This run is finished at <span class="fig">${qmPar(b)}</span> in China-iPhone gross. The ${near.length} banners nearest it in China total earned ${spread}, so it landed <b>${word}</b> the runs it resembles.`;
  } else {
    // the same projection the Qimai build-up shows
    const pj=qimaiProjection(b);
    head="What it is tracking towards";
    body=`Still running, day <b>${D}</b> of Qimai data in at <span class="fig">${qmPar(b)}</span> so far in China-iPhone gross.`
      + (pj?` Following this game's finished banners that ${pj.near?`were taking a similar amount on day ${pj.D}`:`ran at least this long`}, over its own ${pj.L}-day run, puts it on track for about <span class="fig">${fmtUSD(pj.mid)}</span> (${fmtUSD(pj.lo)} to ${fmtUSD(pj.hi)}), ${placeTxt(qmPlace(b, pj))} in China-iPhone revenue.${projSureShort("qm", pj.D)}`:``)
      + (onCum && sameDay.length>=3 ? ` For context, the runs with the closest total by day ${D} (listed above) finished at ${spread}${pj?" — they are matched on what was banked, the projection on how strong the run still is":""}.` : ` For context, the banners closest to it in China total finished at ${spread}.`);
  }
  const verdict=`<div class="bm-verdict"><span class="head">${head}</span>${body}
    <span class="after">Rank and revenue here both come from China — the real store chart beside Qimai's China-iPhone dollars, over ${near.length} comparable runs — so this stays in <b>one market and one platform</b>. ${ASSOC_NOTE}</span></div>`;

  return `<h3>How this run compares</h3>${place}
    <h3>${nearHdr}</h3>
    <div class="bm-peerlist">${rows}</div>${dayList}${b.ongoing?"":verdict}`;
}
// Qimai's own monthly game total, and the share denominator used for the 2-source blend.
function qimaiMonth(ym, tag){ const g=state.qimai&&state.qimai.games&&state.qimai.games[tag||state.tag];
  return (g&&g.monthly&&g.monthly[ym])||null; }
// Sum Qimai China month totals (qtot) over months matching pred(ym) -> USD.
function qimaiSum(pred, tag){ const g=state.qimai&&state.qimai.games&&state.qimai.games[tag||state.tag];
  const mm=(g&&g.monthly)||{}; let s=0; for(const ym in mm) if(pred(ym)) s+=mm[ym].qtot||0; return s; }
const cloudSum = pred => { const c=cloudGame(); let s=0; for(const ym in ((c&&c.monthly)||{})) if(pred(ym)) s+=c.monthly[ym].qtot||0; return s; };
// ---- game-i's Japan cloud app (data.cloud_app) ----
// Same two layers as the main app: a banner carries game-i's OWN figure for it (rev_cloud, from the
// cloud app's ガチャ分析 page), a month carries game-i's monthly total, and neither is made from the
// other. A banner game-i has no cloud figure for stays on the main app. The cloud app almost never
// charts, so inside a banner its days follow the main app's (jpDayK). d._ck = month factors
// (cloud included ÷ main), b._ck = the banner's own. Sensor Tower / Global splits stay on the main
// app's shares (giMonthShare), so the toggle never moves them.
const jpDayK = (b, i) => { const ck=b._ck; if(!ck) return 1;
  return ck[new Date(Date.parse(b.start)+i*864e5).toISOString().slice(0,7)] || 1; };
function applyJpCloud(){                     // on state.data, once per load (selectGame / loadCtx)
  const d=state.data, c=d.cloud_app; if(!cloudOn() || !c || d._ck) return;
  const ck=d._ck={}; for(const ym in c.monthly){ const m=(d.monthly||{})[ym]; if(m>0) ck[ym]=1+c.monthly[ym]/m; }
  for(const b of d.banners){ if(b._synthetic) continue;
    const main=b._rev0??b.rev;                        // game-i's yen, before the dollar / inflation toggles
    if(!(b.rev_cloud>0) || !(main>0)) continue;
    const k=1+b.rev_cloud/main, own=b._ck={};
    for(let t=Date.parse(b.start), e=Date.parse(b.end)+864e5; t<=e; t+=864e5) own[new Date(t).toISOString().slice(0,7)]=k;
    b._ckRev=b._ckMonth=k;
    for(const per of [b.rev_ym, b.rev_month_ym]) if(per) for(const ym in per) per[ym]*=k;
    b.rev*=b._ckRev; if(typeof b.rev_month==="number") b.rev_month*=b._ckMonth; }
  for(const ym in ck) d.monthly[ym]*=ck[ym];
}
const jpIn = () => !!(state.data && state.data._ck);       // this game's game-i figures include it now
// the cloud part of a banner's game-i figure as it stands (0 with the toggle off)
function jpCloudPart(b){ if(!b || !b._ck) return 0;
  const k = b._revDaily!==undefined && revModeOf(state.data)==="month" && b.rev_month!=null ? b._ckMonth : b._ckRev;
  return b.rev*(1-1/k); }
// the cloud part of a banner's figure on a source, in that source's unit
function cloudAmt(b, src){ src=src||state.dataSource; if(!b || !cloudOn()) return 0;
  return src==="gamei" ? jpCloudPart(b) : src==="qimai" ? qmCloud(b) : src==="both" ? qmCloud(b)+jpUSD(jpCloudPart(b)) : 0; }
// the same inside one month or year ("2026-12" / "2026") of game-i's figures
function giCloudIn(b, key){ if(!b || !b._ck) return 0; let a=0,z=0;
  for(const ym in state.monthly) if(ym.startsWith(key)) for(const x of state.monthly[ym].banners) if(x.i===b._i){ a+=x.rev; z+=x.rev*(1-1/(b._ck[ym]||1)); }
  return a>0 ? z/a : 0; }
// A bar's parts, left to right: on its own · its cloud · shared with another banner (striped) · that
// part's cloud (striped + clouds). p = the four amounts, tot = the whole bar.
function barSegs(p, tot, fmt, shCls="shared", shTitle=""){
  if(!(tot>0)) return "";
  const pc=v=>Math.max(0, v/tot*100), solo=pc(p.solo), soloC=pc(p.soloC), sh=pc(p.shared), shC=pc(p.sharedC), MIN=0.4;
  const at=(l,w)=>`left:${l.toFixed(2)}%;right:auto;width:${w.toFixed(2)}%`;
  return (soloC>MIN ? `<span class="cloudseg" style="${at(solo,soloC)}" title="Cloud app${sh>MIN?", days on its own":""}: ${esc(fmt(p.soloC))}"></span>` : "")
    + (sh>MIN ? `<span class="${shCls}" style="${at(solo+soloC,sh)}" title="${esc(shTitle||`Shared with a concurrent banner: ${fmt(p.shared)}`)}"></span>` : "")
    + (shC>MIN ? `<span class="cloudseg shr" style="${at(solo+soloC+sh,shC)}" title="Cloud app, days shared with a concurrent banner: ${esc(fmt(p.sharedC))}"></span>` : "");
}
// a banner's four amounts on the source on screen
function barParts(b){
  const tot=srcVal(b), c=cloudAmt(b), sh=shareFor(b); if(!(tot>0)) return {solo:0,soloC:0,shared:0,sharedC:0};
  if(!sh || !sh.on || b._synthetic) return {solo:tot-c, soloC:c, shared:0, sharedC:0};
  const s=tot*Math.min(1,sh.revFrac), sc=Math.min(c, s, sh.sharedC||0);
  return {solo:Math.max(0,tot-s-(c-sc)), soloC:c-sc, shared:s-sc, sharedC:sc};
}
// game-i's own monthly figure for the Japan cloud app
const jpCloud = ym => { const c=state.data && state.data.cloud_app; return (c && c.monthly && c.monthly[ym]) || 0; };
const jpCloudSub = ym => !(jpCloud(ym)>0) || jpIn() ? "" : ` · cloud app +${G(jpCloud(ym))}`;
// Same sum with its month count -> {rev, months} or null, for period-over-period changes.
function qimaiSpan(pred, tag){ const g=state.qimai&&state.qimai.games&&state.qimai.games[tag||state.tag];
  const mm=(g&&g.monthly)||{}; let rev=0, months=0;
  for(const ym in mm) if(pred(ym) && mm[ym].qtot>0){ rev+=mm[ym].qtot; months++; }
  return months?{rev,months}:null; }
// Change vs the previous period, only when that period has comparable coverage (at least
// 60% as many months) so a full year never reads against a 1-month stub. null = no badge.
function spanChg(cur, prev, val){ val=val||(x=>x.rev);
  if(!cur||!prev||!(val(prev)>0)||prev.months<cur.months*0.6) return null;
  return (val(cur)-val(prev))/val(prev)*100; }
// The period still in progress (this year, the current version) would read against a whole
// previous period: 10 months of 2026 vs all of 2025 is "down 41%" before the year is over.
// So it compares like for like instead — its complete months (the running month is left out)
// against the same number of months at the start of the previous period (Jan–Oct 2025) —
// for every source, month by month, counting only month pairs where that source has both.
// Returns {label, gi, qm, st, cn} changes in %, or null when there's nothing to pair.
function likeForLike(curMonths, prevMonths, prevName, yearMode){
  const nowYm=(state.data.updated||"").slice(0,7);
  const done=curMonths.filter(ym=>ym<nowYm), n=done.length;
  if(!n || prevMonths.length<n) return null;
  const prev=prevMonths.slice(0,n), gi=state.data.monthly||{};
  const pct=get=>{ let a=0,b=0,k=0;
    done.forEach((ym,i)=>{ const x=get(ym), y=get(prev[i]); if(x!=null&&y!=null&&y>0){ a+=x; b+=y; k++; } });
    return (k>=Math.ceil(n/2) && b>0) ? (a-b)/b*100 : null; };
  const mo=ym=>MONTHS[+ym.slice(5,7)-1];
  const label = yearMode ? (n===1?`${mo(prev[0])} ${prevName}`:`${mo(prev[0])}–${mo(prev[n-1])} ${prevName}`)
                         : `first ${n} mo of ${prevName}`;
  return {label,
    gi: pct(ym=>gi[ym]!=null?gi[ym]:null),
    qm: pct(ym=>{ const r=qimaiMonth(ym); return r&&r.qtot>0?r.qtot:null; }),
    st: pct(ym=>{ const r=extMonth(ym); return r?r.rev:null; }),
    cn: pct(ym=>{ const r=cnMonth(ym); return r?cnMid(r):null; })};
}
// Every month from the game's first banner to now, for grouping months into versions.
function allYms(){ const bs=state.data.banners; if(!bs.length) return [];
  const first=bs.reduce((a,b)=>b.start<a?b.start:a, bs[0].start).slice(0,7), last=(state.data.updated||"").slice(0,7);
  const out=[]; let [y,m]=first.split("-").map(Number);
  for(let ym=first; ym<=last; ){ out.push(ym); m++; if(m>12){m=1;y++;} ym=`${y}-${String(m).padStart(2,"0")}`; }
  return out; }
// The share this banner had of its game's Qimai China month (0..1), or null if no data.
// Always the main app's: the cloud toggle must not move the Sensor Tower / Global splits.
function qimaiShare(b, ym){ const g=qimaiMain();
  const e=g&&g.banners&&g.banners[b._i], m=g&&g.monthly&&g.monthly[ym];
  if(!e||!m||!m.base) return null;
  const r=(e.monthly&&e.monthly[ym])||0; return r>0 ? r/m.base : 0; }
// The per-banner month share, blending the two daily sources. Wherever Qimai has data for
// the month we AVERAGE the two — and a real zero from either side still counts: a banner
// below game-i's top 200 (¥0 in Japan) that Qimai saw earning in China takes HALF its Qimai
// share, not the full one, so its missing Japan value weighs on the split (and vice-versa).
// `qm` is null only when there's no Qimai data at all for the month — then game-i stands alone.
// game-i's Japan share of month `ym` for banner b (rev = its game-i figure there, base = the
// month's denominator). A rebuilt (official-source) game's banners carry their every-day
// split (rev_month_ym), which adds up to game-i's monthly total, so that is the share used
// to apportion Sensor Tower / CN / the month bar under either toggle: game-i's top-200 cut
// is its banner bookkeeping, not evidence the banner earned nothing that month.
function giMonthShare(b, ym, rev, base){
  let tot=state.data && state.data.monthly && state.data.monthly[ym];
  if(jpIn()){                          // cloud app counted: split on the main app's figures all the same
    const M=state.monthly && state.monthly[ym]; if(tot!=null) tot/=state.data._ck[ym]||1;
    const o=((M&&M.ours)||0)-oursCloud(ym);
    rev*=1-bmCloud(b, ym); base=(tot!=null && o>0 && (tot-o)/tot>=0.08) ? tot : o;
    if(b && b.rev_month_ym && tot>0) return (b.rev_month_ym[ym]||0)*(1-bmCloud(b, ym))/tot;
  }
  if(b && b.rev_month_ym && tot>0) return (b.rev_month_ym[ym]||0)/tot;
  return base>0 ? rev/base : 0;
}
function blendShare(gi, qm){
  if(qm==null) return gi;              // no Qimai data this month → game-i alone
  return (gi+qm)/2;                    // average — a 0 from either side is a real datapoint
}
// Whether Qimai data exists for the month (so the share is a two-source blend) or not (game-i
// alone). With the averaging rule above there's no longer a Qimai-only case.
function shareMode(m){ return m.qmShare==null ? "gi" : "both"; }
// A small "Qimai $X" chip — China iPhone gross, USD, Qimai model estimate.
function qmChip(rev, extra){
  if(rev==null||rev<=0) return "";
  const tip="Qimai (七麦) estimate — China iPhone App Store gross revenue, USD, summed from its daily figures"+(extra?". "+extra:"");
  return `<span class="qm-chip" title="${esc(tip)}">Qimai ${fmtUSD(rev)}</span>`;
}

// self-hiding scrollbars: flag <html> while anything is scrolling (capture catches the
// non-bubbling scroll events from inner scrollers) and clear it after a short idle, so
// the styled thumb (style.css) only fades in during a scroll.
let _scrollIdle;
addEventListener("scroll", ()=>{
  const h=document.documentElement; h.classList.add("scrolling");
  clearTimeout(_scrollIdle); _scrollIdle=setTimeout(()=>h.classList.remove("scrolling"), 850);
}, {capture:true, passive:true});

// ---- color helpers (clamp lightness for readable bars in each theme) ----
function hexToHsl(h){h=h.replace("#","");if(h.length===3)h=h.split("").map(c=>c+c).join("");
  const r=parseInt(h.slice(0,2),16)/255,g=parseInt(h.slice(2,4),16)/255,b=parseInt(h.slice(4,6),16)/255;
  const mx=Math.max(r,g,b),mn=Math.min(r,g,b);let hue=0,s=0,l=(mx+mn)/2;
  if(mx!==mn){const d=mx-mn;s=l>.5?d/(2-mx-mn):d/(mx+mn);
    hue=mx===r?(g-b)/d+(g<b?6:0):mx===g?(b-r)/d+2:(r-g)/d+4;hue/=6;}return[hue,s,l];}
function hslToHex(h,s,l){function f(n){const k=(n+h*12)%12,a=s*Math.min(l,1-l);
  const c=l-a*Math.max(-1,Math.min(k-3,9-k,1));return Math.round(c*255).toString(16).padStart(2,"0");}
  return "#"+f(0)+f(8)+f(4);}
function barShades(hex){const[h,s,l]=hexToHsl(hex||"#888");
  return[hslToHex(h,Math.max(s,.18),Math.min(Math.max(l,.34),.55)),
         hslToHex(h,Math.max(s,.22),Math.min(Math.max(l,.50),.70))];}

// ---- init ----
// no-cache revalidates with the server (ETag) so a stale or half-written cached
// copy after a Pages redeploy can't wedge the app; throws on HTTP errors so
// failures surface as a retry screen instead of an eternal "Loading…".
async function getJSON(url){
  const r = await fetch(url, {cache:"no-cache"});
  if(!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
function showError(err, retry){
  console.error(err);
  $("#chart").innerHTML =
    `<div class="loading err">Couldn't load data (${esc(err.message||String(err))}).<br>` +
    `This is usually a brief network hiccup or the site mid-redeploy.<br>` +
    `<button class="ghost" id="retryBtn">Retry</button></div>`;
  $("#retryBtn").onclick = retry;
}
// The header's Monthly Journal card: the latest issue's cover art fading into the blurb, linking
// straight to that issue. Best-effort — without the journal index the card keeps its plain text.
async function journalCard(){
  try{
    const ix=await getJSON("data/journal/index.json"), x=ix.issues&&ix.issues[0], c=x&&x.cover; if(!x) return;
    const [y,m]=x.ym.split("-"), mon=new Date(+y,+m-1,1).toLocaleString("en",{month:"long"});
    $("#jrCard").href=`journal.html#${x.ym}`;
    $("#jrGo").textContent=`Read the ${mon} ${y} issue →`;
    const src=c&&(c.art||c.img), face=c&&(c.art?c.art_face:c.face), im=$("#jrImg");
    if(!src) return;
    if(face) im.style.objectPosition=`${face[0]}% ${face[1]}%`;
    if(c.art) im.classList.add("splash");
    im.onload=()=>{ im.hidden=false; im.classList.add("in"); };
    im.src=src;
  }catch(e){}
}
async function init(){
  let idx;
  try { idx = await getJSON("data/index.json"); }
  catch(e){ showError(e, init); return; }
  // external comparison layer. Best-effort: a miss just hides the ST figures.
  // reported = the monthly Sensor Tower report figures, read from the report images.
  try { state.reported = await getJSON("data/reported_revenue.json"); } catch(e){ state.reported=null; }
  // Global monthly layer. Best-effort like the others: a miss just hides the Global figures.
  try { state.cn = await getJSON("data/cn_monthly.json"); } catch(e){ state.cn=null; }
  // today's exchange rates for the US$ toggle. Best-effort: without them the toggle hides.
  try { state.fx = await getJSON("data/fx.json"); } catch(e){ state.fx=null; }
  try { state.fxh = await getJSON("data/fx_history.json"); } catch(e){ state.fxh=null; }
  // consumer price indexes for the "Today's prices" toggle. Best-effort: without them it hides.
  try { state.cpi = await getJSON("data/cpi.json"); } catch(e){ state.cpi=null; }
  fxAdjustCN();
  cpiAdjustST();
  // Qimai daily China-iPhone revenue (USD, App Store gross, Qimai model estimate), per
  // banner + per month. A daily source like game-i, but for China iOS. Best-effort.
  try { state.qimai = await getJSON("data/qimai.json"); } catch(e){ state.qimai=null; }
  cpiAdjustQimai();
  applyCcy(); applyInfl();
  // Per-banner face focus points (game -> name -> {x,y,w,h}) for the Compare collage crops.
  try { state.focus = await getJSON("data/banner_focus.json"); } catch(e){ state.focus=null; }
  // China's own store chart, day by day (the real ranking, not an estimate).
  try { state.cnrank = await getJSON("data/ranks/cn_ios_series.json"); } catch(e){ state.cnrank=null; }
  journalCard();                              // best-effort: the header's Monthly Journal card
  state.pending = {};   // "pending banners" overlay is disabled (no lagging games tracked)
  state.games = (idx && idx.games) || [];
  if(!state.games.length){                    // empty index (e.g. a failed data refresh) — don't crash
    showError(new Error("no games in the data index (a refresh may have failed)"), init);
    return;
  }
  gpInit();
  // re-fit month-card banner names when the layout reflows (banner widths change)
  let _fitT; addEventListener("resize", ()=>{ clearTimeout(_fitT);
    _fitT=setTimeout(()=>{ if(document.querySelector("#chart .mcb")) fitBannerNames($("#chart")); }, 150); });
  const start = (location.hash||"").replace("#","");
  selectGame(state.games.some(g=>g.game===start)?start:state.games[0].game);
  // a shared ?c= link opens the compare dialog on the saved picks
  const cp=cmpParseURL();
  if(cp && cp.picks.length){
    state.compare.picks=cp.picks;
    state.compare.sources={}; CMP_SOURCES.forEach(([k])=>state.compare.sources[k]=!cp.off.includes(k));
    $("#compareModal").hidden=false; renderCompare();
  }
}

// ---- game picker: a button naming the current game (opens a searchable list of every game,
// recently viewed first) plus a rail of every game's App Store icon for one-click switching.
// Nothing is hidden behind a "+N more" toggle however many games are tracked. ----
const GP_RECENT="recentGames";
let _gpKb=-1;
function gpGame(tag){ return state.games.find(g=>g.game===tag); }
function gpRecent(){
  try{ return (JSON.parse(localStorage.getItem(GP_RECENT)||"[]")||[]).filter(t=>gpGame(t)); }catch(e){ return []; }
}
function gpRemember(tag){
  try{ localStorage.setItem(GP_RECENT, JSON.stringify([tag,...gpRecent().filter(t=>t!==tag)].slice(0,5))); }catch(e){}
}
function gpIcon(g, cls){
  return g.icon ? `<img class="${cls}" src="${esc(g.icon)}" alt="" loading="lazy">`
                : `<span class="${cls} gp-mono">${esc((g.name||"?")[0])}</span>`;
}
// what a query can match: English name, Japanese name, tag (hsr, czn…) and word initials (ww, nte)
function gpMatch(g, q){
  if(!q) return true;
  const ini=(g.name||"").split(/[\s:：-]+/).filter(Boolean).map(w=>w[0]).join("");
  return [g.name, g.jp||"", g.game, ini].some(s=>s.toLowerCase().includes(q));
}
function gpOpt(g){
  const on=g.game===state.tag;
  return `<button type="button" class="gp-opt${on?" on":""}" role="option" aria-selected="${on}" data-tag="${g.game}"
    style="--gp-acc:${GAME_ACCENT[g.game]||"#e0a400"}">${gpIcon(g,"gp-oic")}
    <span class="gp-otx"><b>${esc(g.name)}</b>${g.jp&&g.jp!==g.name?`<span>${esc(g.jp)}</span>`:""}</span>
    <span class="gp-ost"><b>${G(g.total_oku)}</b><span>${g.count} banner${g.count!==1?"s":""}</span></span></button>`;
}
function gpRender(){
  const q=$("#gpSearch").value.trim().toLowerCase();
  const all=[...state.games].sort((a,b)=>b.total_oku-a.total_oku).filter(g=>gpMatch(g,q));
  let html="";
  if(!q){
    const rec=gpRecent().filter(t=>t!==state.tag).slice(0,3).map(gpGame);
    if(rec.length) html+=`<div class="gp-hd">Recently viewed</div>${rec.map(gpOpt).join("")}<div class="gp-hd">All ${state.games.length} games · by game-i revenue</div>`;
  }
  html+= all.length ? all.map(gpOpt).join("") : `<div class="gp-none">No game matches “${esc(q)}”.</div>`;
  $("#gpList").innerHTML=html;
  _gpKb=-1;
}
function gpOpen(open){
  const p=$("#gpPanel");
  if(open===undefined) open=p.hidden;
  p.hidden=!open; $("#gpBtn").setAttribute("aria-expanded", String(open));
  if(open){ $("#gpSearch").value=""; gpRender(); $("#gpSearch").focus(); }
}
function gpPick(tag){ gpOpen(false); if(tag && tag!==state.tag) selectGame(tag); }
function gpKeys(e){
  const opts=[...$("#gpList").querySelectorAll(".gp-opt")];
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){
    e.preventDefault(); if(!opts.length) return;
    _gpKb = e.key==="ArrowDown" ? (_gpKb+1)%opts.length : (_gpKb<=0?opts.length:_gpKb)-1;
    opts.forEach((o,i)=>o.classList.toggle("kb", i===_gpKb)); opts[_gpKb].scrollIntoView({block:"nearest"});
  } else if(e.key==="Enter"){
    e.preventDefault(); const o=opts[Math.max(0,_gpKb)]; if(o) gpPick(o.dataset.tag);
  } else if(e.key==="Escape"){
    e.preventDefault(); gpOpen(false); $("#gpBtn").focus();
  }
}
function gpInit(){
  $("#gpRail").innerHTML=state.games.map(g=>`<button type="button" class="gp-rb" data-tag="${g.game}" title="${esc(g.name)}"
    aria-label="${esc(g.name)}" style="--gp-acc:${GAME_ACCENT[g.game]||"#e0a400"}">${gpIcon(g,"gp-ric")}</button>`).join("");
  $("#gpRail").onclick=e=>{ const b=e.target.closest(".gp-rb"); if(b) gpPick(b.dataset.tag); };
  $("#gpRail").addEventListener("scroll", gpFade, {passive:true});
  new ResizeObserver(gpFade).observe($("#gpRail"));
  $("#gpList").onclick=e=>{ const b=e.target.closest(".gp-opt"); if(b) gpPick(b.dataset.tag); };
  $("#gpBtn").onclick=()=>gpOpen();
  $("#gpSearch").addEventListener("input", gpRender);
  $("#gpSearch").addEventListener("keydown", gpKeys);
  document.addEventListener("pointerdown", e=>{ if(!$("#gpPanel").hidden && !$("#gp").contains(e.target)) gpOpen(false); });
}
// when the rail scrolls, fade whichever edge still has icons past it, so it reads as scrollable
function gpFade(){
  const r=$("#gpRail"), more=r.scrollWidth-r.clientWidth;
  r.classList.toggle("fade-l", more>2 && r.scrollLeft>2);
  r.classList.toggle("fade-r", more>2 && r.scrollLeft<more-2);
}
// the button and rail follow whichever game is showing
function gpShow(tag){
  const g=gpGame(tag); if(!g) return;
  $("#gpIc").innerHTML=gpIcon(g,"gp-bimg");
  $("#gpName").textContent=g.name;
  // runs before the game's data loads, so it reads the index: no revenue at all = a game just added
  $("#gpSub").textContent = g.total_oku>0
    ? `${g.count} banner${g.count!==1?"s":""} · ${G(g.total_oku)}` : `New game · ${g.count} banner${g.count!==1?"s":""}`;
  $("#gpRail").querySelectorAll(".gp-rb").forEach(b=>{ const on=b.dataset.tag===tag;
    b.classList.toggle("on",on); b.setAttribute("aria-current", on?"true":"false"); });
  // on a narrow screen the rail scrolls sideways: bring the current game into it (rail only,
  // never the page)
  const rail=$("#gpRail"), on=rail.querySelector(".gp-rb.on");
  if(on && rail.scrollWidth>rail.clientWidth){
    const l=on.offsetLeft, r=l+on.offsetWidth;          // .gp-rail is position:relative
    if(l<rail.scrollLeft) rail.scrollLeft=l-8;
    else if(r>rail.scrollLeft+rail.clientWidth) rail.scrollLeft=r-rail.clientWidth+8;
  }
  gpFade();
  gpRemember(tag);
}
let _loadSeq = 0;
async function selectGame(tag, quiet){
  state.tag=tag; location.hash=tag;
  gpShow(tag);
  document.documentElement.style.setProperty("--accent", GAME_ACCENT[tag]||"#e0a400");
  if(!quiet) $("#chart").innerHTML=`<div class="loading">Loading ${tag.toUpperCase()}…</div>`;
  const seq = ++_loadSeq;
  let data;
  try { data = await getJSON(`data/${tag}.json`); }
  catch(e){ if(seq===_loadSeq) showError(e, ()=>selectGame(tag)); return; }
  if(seq!==_loadSeq) return;   // a newer tab click won this race
  state.data = fxAdjust(data);
  applyJpCloud();
  applyRevMode(data);
  preloadSheets(tag, data);
  // rank by revenue *within our dataset* — game-i's cum is against the game's full
  // history (often far larger than what we scrape), so it isn't 1..N here.
  state.data.banners = state.data.banners.filter(b=>!b._synthetic && !b.pending);   // defensive on re-entry
  computeMonthly();                                        // per-month attribution from real banners
  state.data.banners = state.data.banners.concat(computeUnlisted());  // + synthetic 'unlisted revenue'
  // recent banners game-i hasn't logged yet (FGO/Arknights JP sources) — placeholders with
  // no revenue or rank curve, shown until game-i catches up.
  const pend = (state.pending && state.pending[tag]) || [];
  if(pend.length) state.data.banners = state.data.banners.concat(
    pend.map(p=>({...p, rev:0, year:+String(p.start).slice(0,4), pending:true})));
  [...state.data.banners].sort((a,b)=>b.rev-a.rev).forEach((b,i)=>b._rank=i+1);
  state.data.banners.forEach((x,i)=>x._i=i);
  computeSharing();
  state._gameBurn = undefined;
  state._qGameBurn = undefined;
  state._cnPeers = undefined;              // peer sets are per game
  state._jpPeers = undefined;             // typical first-week share is per game
  populateGraphYears();
  if(!quiet) resetSearch();              // characters differ per game — clear any active search
  renderStats(); setMode(state.mode);   // setMode wires all mode-dependent control visibility, then renders
}

// tiny inverted sparkline of the daily iOS top-grossing rank (prev + current
// month). Rank 1 sits at the top; gaps are days below the trackable ~top 200.
function sparkline(now){
  if(!now.ranks) return "";
  const vals=[...now.ranks.prev, ...now.ranks.cur];
  while(vals.length && vals[vals.length-1]==null) vals.pop();   // future days
  return sparkSVG(vals);
}
function sparkSVG(vals){
  const known=vals.filter(v=>v!=null);
  if(known.length<2) return "";
  const W=120,H=26,max=Math.max(...known),n=vals.length;
  let d="",pen=false;
  vals.forEach((v,i)=>{
    if(v==null){pen=false;return;}
    const x=(i/(n-1))*W, y=2+((v-1)/Math.max(max-1,1))*(H-4);
    d+=`${pen?"L":"M"}${x.toFixed(1)} ${y.toFixed(1)}`; pen=true;
  });
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${d}"/></svg>`;
}

// The China counterpart of the JP tile. state.cnrank holds the chart itself, so this is
// the game's own place on it: today's rank, the best in the window, and how many of the
// last two months it was in the top 200 at all.
function cnNowTile(){
  const R=state.cnrank;
  if(!R || !R.days || !R.tracked || !R.tracked[state.tag]) return "";
  const days=Object.keys(R.days).sort();
  if(!days.length) return "";
  const mine=(R.games && R.games[state.tag]) || {};
  const mineBest=(R.best && R.best[state.tag]) || {};
  const cov=R.covered && R.covered[state.tag];
  const mineDays=cov ? days.filter(d=>d>=cov[0] && d<=cov[1]) : days;
  if(!mineDays.length) return "";
  const last=mineDays[mineDays.length-1], depth=R.days[last][0];
  const win=mineDays.slice(-60), vals=win.map(d=>mine[d]!=null?mine[d]:null);
  const known=vals.filter(v=>v!=null);
  const rank=mine[last]!=null?"#"+mine[last]:depth+"+";
  const bests=win.map(d=>mineBest[d]!=null?mineBest[d]:mine[d]).filter(v=>v!=null);
  const best=bests.length?Math.min(...bests):null;
  const d=new Date(last+"T00:00:00");
  const today=new Date(); today.setHours(0,0,0,0);
  const when=(today-d)/864e5>=1
    ? `as of ${d.toLocaleDateString("en",{month:"short",day:"numeric"})}`
    : `charted ${known.length}/${win.length}d`;
  const note=best!=null ? `Best #${best} · ${when}` : `below #${depth} for ${win.length}d`;
  const tip=`Place on China's App Store top-grossing chart at the end of each day, ALL apps (games compete `
    + `with Douyin, WeChat and the video apps), ${depth} deep, last ${win.length} days, from Qimai. `
    + `"Best" is the highest it reached at any point of a day. "${depth}+" means it sat below the chart that day.`;
  return `<div class="tile" title="${esc(tip)}"><span class="l">CN rank today</span>`
       + `<span class="v">iOS ${rank}</span>`
       + `<span class="n">${esc(note)}</span>`
       + sparkSVG(vals)+`</div>`;
}

function nowTile(now){
  if(!now || (now.ios==null && now.android==null)) return "";
  const r=v=>v==null?"200+":"#"+v;
  const add=now.next_add?` · game-i expects ≈${G(now.next_add/1e8)} more tomorrow`:"";
  const tip=`Daily iOS top-grossing rank, last two months (top = #1; gaps = below the trackable ~top 200, which game-i counts as ¥0)${add}`;
  return `<div class="tile" title="${esc(tip)}"><span class="l">JP rank today</span>`+
         `<span class="v">iOS ${r(now.ios)}</span>`+
         `<span class="n">Android ${r(now.android)} · monthly sales ${now.month?"#"+now.month:"—"}</span>`+
         sparkline(now)+`</div>`;
}

function monthTopBanner(ym){ const bl=(state.monthly&&state.monthly[ym]&&state.monthly[ym].banners)||[]; return bl.length?state.data.banners[bl[0].i]:null; }
function renderStats(){
  if(!srcHasData()){                              // nothing to sum yet: say so (the rank tile still shows)
    const fresh=state.dataSource==="gamei" && state.data && state.data.awaiting_gamei;
    const cells=`<div class="tile"><span class="l">${fresh?"New game":"Revenue"}</span><span class="v">${fresh?"Waiting for game-i":"No data for now"}</span><span class="n">${esc((state.data&&state.data.name)||"")}</span></div>`
      + (state.data && state.data.now ? nowTile(state.data.now) : "");
    const n=(cells.match(/<div class="tile[ "]/g)||[]).length;
    $("#tiles").innerHTML=`<div class="tiles-in" style="--n:${n};--half:${n}">${cells}</div>`; return; }
  const st = state.dataSource==="st", cn = state.dataSource==="cn", qm = state.dataSource==="qimai", bo = state.dataSource==="both";
  const fmt = srcFmtOf(state.dataSource);
  const all = state.data.banners, real = all.filter(x=>!x._synthetic && !x.pending);
  const val = (st||cn||qm||bo) ? srcVal : (x=>x.rev);
  const sum = (st||cn||qm||bo) ? real.reduce((a,x)=>a+val(x),0) : all.reduce((a,x)=>a+x.rev,0);
  const top = real.reduce((a,x)=> val(x)>val(a)?x:a);
  const topName = (top.agents&&top.agents.length) ? top.agents.join(" & ") : top.name;
  // highest single month, on the active data source
  let hmYm=null, hmVal=-1;
  if(cn){ const mm=cnGameMonths(state.tag); for(const ym in mm){ const v=cnMid(mm[ym]); if(v>hmVal){hmVal=v; hmYm=ym;} } }
  else if(st){ const mm=extGameMonths(state.tag); for(const ym in mm){ if(mm[ym].rev>hmVal){hmVal=mm[ym].rev; hmYm=ym;} } }
  else if(bo){ for(const ym of graphMonths()){ const v=monthVal(ym); if(v>hmVal){hmVal=v; hmYm=ym;} } }
  else if(qm){ const g=state.qimai&&state.qimai.games&&state.qimai.games[state.tag]; const mm=(g&&g.monthly)||{};
    for(const ym in mm){ if(mm[ym].qtot>hmVal){hmVal=mm[ym].qtot; hmYm=ym;} } }
  else  { // mirror the by-Month total: game-i's published monthly where it exists, else the reconstructed banner sum
          const gi=state.data.monthly||{}, bm=state.monthly||{};
          for(const ym of new Set([...Object.keys(gi),...Object.keys(bm)])){
            const v = gi[ym]!=null ? gi[ym] : ((bm[ym]&&bm[ym].ours)||0);
            if(v>hmVal){hmVal=v; hmYm=ym;} } }
  const hmBanners = hmYm ? (((state.monthly&&state.monthly[hmYm]&&state.monthly[hmYm].banners)||[]).map(x=>state.data.banners[x.i])) : [];
  const hmName = hmYm ? `${MONTHS[+hmYm.slice(5,7)-1]} ${hmYm.slice(0,4)}` : "—";
  // the tile's characters as an overlapping avatar group under its sub-line (a month can
  // hold several banners)
  const icRow = bans => {
    const list=(bans||[]).filter(x=>x&&x.icons&&x.icons[0]), cap=6;
    if(!list.length) return "";
    const imgs=list.slice(0,cap).map(x=>`<img class="tile-ic2" src="${esc(x.icons[0])}" alt="" referrerpolicy="no-referrer" data-fb="remove" title="${esc(x.agents&&x.agents.length?x.agents.join(" & "):x.name)}">`).join("");
    return `<div class="tile-ics">${imgs}${list.length>cap?`<span class="tile-icmore">+${list.length-cap}</span>`:""}</div>`;
  };
  const tile=(l,v,n,icons="",attr="",sub="")=>`<div class="tile${attr?" tile-click":""}"${attr?" "+attr:""}><span class="l">${l}</span><span class="v">${v}</span>${sub}<span class="n">${esc(n)}</span>${icons}</div>`;
  const sumC=(state.dataSource==="gamei"?all:real).reduce((a,x)=>a+cloudAmt(x),0);        // the cloud app's part of the total
  const cells=
      tile("Total revenue", fmt(sum), `across ${real.length} banner${real.length!==1?"s":""}`, "", "", cvSub(sum, sumC, fmt))
    + tile("Highest banner", fmt(val(top)), topName, icRow([top]), `data-i="${top._i}" title="Open ${esc(topName)}"`, cvSub(val(top), cloudAmt(top), fmt))
    + tile("Highest month", hmVal>=0?fmt(hmVal):"—", hmName, icRow(hmBanners), hmYm?`data-period="month" data-key="${hmYm}" title="Open ${esc(hmName)}"`:"", hmYm?cvSub(hmVal, monthCloudAmt(hmYm), fmt):"")
    + tile("Average / banner", fmt(sum/real.length),
           st?"mean estimate · combined" : cn?"mean estimate · global, all platforms" : qm?(cloudIn()?"mean · China iPhone + cloud":"mean estimate · China iPhone") : bo?`mean · Japan + China iPhone${cloudIn()?" + cloud app":""}, in US$` : "mean estimate", "", "", cvSub(sum/real.length, sumC/real.length, fmt))
    + nowTile(state.data.now)
    + cnNowTile();
  // one panel, cells split by hairlines: all in one row on a wide screen, two even rows on a
  // tablet (--half columns), two columns on a phone. An odd last cell spans the gap it leaves.
  const n=(cells.match(/<div class="tile[ "]/g)||[]).length, half=n<=4?n:3;
  $("#tiles").innerHTML=`<div class="tiles-in${n%half?" odd-t":""}${n%2?" odd-p":""}" style="--n:${n};--half:${half}">${cells}</div>`;
    const srcs = "game-i.daa.jp + Sensor Tower reports" + (state.cn?" + Global monthly ranking":"");
  // "updated" = the latest day Qimai has been read for (China calendar): game-i's own stamp is
  // taken after midnight JST, so it reads a day ahead of the data it actually covers
  const upd = (state.qimai && state.qimai.meta && state.qimai.meta.last) || new Date(state.data.updated).toISOString().slice(0,10);
  $("#updated").innerHTML=`<span class="upd-src">sources: ${esc(srcs)} · </span>updated ${esc(upd)}`;
}

function esc(s){return (s||"").replace(/[&<>"'`]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;","`":"&#96;"}[c]));}
function scaleMax(m){const nice=[5,10,15,20,25,30,40,50,75,100,150,200];return nice.find(n=>n>=m)||Math.ceil(m/50)*50;}
function ticks(max,step){
  if(!step) step = max<=1?0.2 : max<=2.5?0.5 : max<=6?1 : max<=12?2 : max<=25?5 : max<=50?10 : max<=100?25 : 50;
  const t=[]; for(let v=0;v<=max+1e-9;v+=step) t.push(+v.toFixed(2)); return t;
}
function niceCeil(oku){ return Math.max(1, Math.ceil(oku)); }   // round up to next 100M (1億)
// USD axis (Sensor Tower mode): fit the axis tightly to the peak (the "match highest"
// behaviour) by rounding up to a fine 1-2-5-ish step, so the tallest bar nearly fills.
function usdTop(peak){
  if(peak<=0) return 1e6;
  const mag=Math.pow(10, Math.floor(Math.log10(peak)));
  const steps=[1,1.1,1.2,1.25,1.3,1.4,1.5,1.6,1.75,1.8,2,2.2,2.5,2.8,3,3.5,4,4.5,5,5.5,6,6.5,7,7.5,8,8.5,9,9.5,10];
  return (steps.find(m=>m*mag>=peak-1) || 10)*mag;
}
function usdTicks(max){
  const targ=max/4, mag=Math.pow(10, Math.floor(Math.log10(targ)));
  const step=([1,2,2.5,5,10].map(m=>m*mag).find(s=>s>=targ)) || 10*mag;
  const t=[]; for(let v=0; v<=max+1; v+=step) t.push(v); return t;
}
// axis top for a peak: a chosen bracket rounds up to it (2.04B @¥200M -> 2.2B); else
// "match highest" fits tightly (next 100M), otherwise a roomy round number.
function roundTop(peak, tight){
  if(state.bracket) return Math.ceil(peak/state.bracket - 1e-9)*state.bracket;
  return tight ? niceCeil(peak) : scaleMax(peak);
}
// ---- character search: match a banner against the active query across its JP name,
// English agent names and related field; empty query matches everything ----
// `leads`: who a Love and Deepspace banner features (it is named by its wish, not by them)
function bannerText(b){ return [b.name, b.related, ...(b.agents||[]), ...(b.leads||[])].filter(Boolean).join(" "); }
// normalize for matching: lowercase, drop separators (& / ,), collapse whitespace
function normSearch(s){ return (s||"").toLowerCase().replace(/[&/,・]/g," ").replace(/\s+/g," ").trim(); }
// token-AND match so "Miyabi & Harumasa" (label) matches text that stores agents space-joined
function searchMatch(b){ const q=normSearch(state.search); if(!q) return true;
  const t=normSearch(bannerText(b)); return q.split(" ").every(w=>t.includes(w)); }
function searching(){ return !!(state.search||"").trim(); }
function poolBanners(){
  const b=state.data.banners, sel=state.graphYearsSel||[];
  if(!sel.length) return b;                       // none picked = every year / version
  return b.filter(x=>sel.includes(state.graphDim==="version" ? versionOf(x) : String(x.year)));
}

// Phone-width layout (style.css's max-width:640px block). The banner-window charts are drawn in a
// narrower, taller box there: a 680-wide drawing squeezed into a phone made the labels ~5px.
const isPhone = () => matchMedia("(max-width:640px)").matches;
// ---- avatars ----
// No inline onerror handlers: image fallbacks are handled by one delegated
// listener (below), so a strict CSP with no 'unsafe-inline' script can apply and
// scraped names never land in an executable context. src/name are escaped too.
function avatarHTML(b){
  if(b._synthetic) return `<span class="mono syn">≈</span>`;
  if(b.icons&&b.icons.length){
    let h=`<img src="${esc(b.icons[0])}" alt="" referrerpolicy="no-referrer" data-fb="mono" data-nm="${esc(b.name)}">`;
    if(b.icons[1]) h+=`<img class="extra" src="${esc(b.icons[1])}" alt="" referrerpolicy="no-referrer" data-fb="remove">`;
    if(b.icons[2]) h+=`<img class="extra e2" src="${esc(b.icons[2])}" alt="" referrerpolicy="no-referrer" data-fb="remove">`;
    return h;
  }
  if(b.banner_img) return `<img class="artav" src="${esc(b.banner_img)}" alt="" referrerpolicy="no-referrer" data-fb="mono" data-nm="${esc(b.name)}">`;
  return monoStr(b.name);
}
function monoStr(name){return `<span class="mono">${esc((name||"?").trim()[0]||"?")}</span>`;}
window.mono=function(name){const d=document.createElement("span");d.className="mono";d.textContent=(name||"?").trim()[0]||"?";return d;};
// image load failures fall back here instead of via inline handlers (error does
// not bubble, so listen in the capture phase).
document.addEventListener("error", e=>{
  const el=e.target;
  if(!el || el.tagName!=="IMG") return;
  if(el.dataset.fb==="remove") el.remove();
  else if(el.dataset.fb==="mono") el.replaceWith(mono(el.dataset.nm||""));
  // game-i's banner art is often a hotlinked Discord CDN URL that expires; when it
  // 404s, swap in the (stable) Enka portrait once instead of showing nothing.
  else if(el.dataset.fb==="art"){
    const alt=el.dataset.alt;
    if(alt && el.getAttribute("src")!==alt){ el.dataset.fb="remove"; el.src=alt; }
    else el.remove();
  }
}, true);

// ---- concurrent-banner "shared revenue" detection ----
// game-i splits each day's revenue equally among every banner running that day, and
// weights a run's first day +80% / last day -80% — its own stated rules, from
// game-i.daa.jp/?ガチャ売上分析について ("同時に複数のガチャが開催されていた場合は売上を等分します").
// Confirmed against the published figures: yearly banner sums come to 88-98% of its
// own monthly totals (never over), and same-date banners carry equal figures.
// For each banner we find which days overlapped another banner and what share of its
// reconstructed revenue that represents, so the chart can flag the split. HoYo games merge simultaneous characters into one
// "A&B" entry, so this mostly lights up on event games (FGO, Arknights, …) where
// separate banners genuinely run at once. Computed once per game load.
const SHARE_MIN_DAYS = 3;                         // ignore trivial 1-day changeovers
// Synthetic "unlisted revenue" entries: when game-i's monthly total for a month
// is much larger than the banners it has listed (a rate-up/event game-i hasn't
// logged yet, or off-banner sales), add one entry for the difference so the
// game's timeline/graph/totals reflect that it kept earning. Only big positive
// gaps — small residuals are just reconstruction noise, and low-rank games
// (monthly < banners) get none. Derived client-side from the monthly table.
function computeUnlisted(){
  const gi=state.data.monthly||{}, bm=state.monthly||{}, out=[];
  // only within our banner-coverage window — months before the first tracked
  // banner are "not covered yet", not "game-i's list is behind".
  const real=state.data.banners.filter(b=>!b._synthetic);
  if(!real.length) return out;
  const firstYm=real.reduce((m,b)=>b.start.slice(0,7)<m?b.start.slice(0,7):m,"9999-99");
  const spans=real.map(b=>[Date.parse(b.start),Date.parse(b.end)]);
  const cutoff=Date.parse(state.data.updated)+9*3600e3;   // ~now (JST) — don't count future days
  for(const ym in gi){
    if(ym<=firstYm) continue;              // skip pre-coverage months and the partial first month
    if(!gi[ym]) continue;
    // judged on the main app, so the same rows show whether the cloud app is counted or not;
    // what the banners leave of the month's cloud revenue comes on top
    const oc=oursCloud(ym), g=gi[ym]-giMonthC(ym), gap=g-(((bm[ym]&&bm[ym].ours)||0)-oc);
    if(gap<1 || gap<g*0.4) continue;                    // >= 1億 (¥100M) AND >= 40% of the month
    const gapM=+gap.toFixed(2), kc=1+Math.max(0, giMonthC(ym)-oc)/gapM;
    const [y,mo]=ym.split("-").map(Number), last=new Date(y,mo,0).getDate();
    // Require days with NO listed banner running. Otherwise a large gap is just
    // a valuation artifact (month-start boost, or an ongoing banner whose current
    // month is under-reconstructed) rather than genuinely unlisted revenue —
    // e.g. an in-progress month whose only banner is clearly running.
    let counted=0, uncovered=0;
    for(let dd=1; dd<=last; dd++){
      const t=Date.UTC(y,mo-1,dd); if(t>cutoff) break;
      counted++;
      if(!spans.some(([s,e])=>s<=t && t<=e)) uncovered++;
    }
    if(!counted || uncovered/counted<0.4) continue;
    // Name the stretches with no banner, whole (a gap can run on into the next month: Jul 18 –
    // Aug 4), and for a single one the banners either side of it.
    const DAY=864e5, covered=t=>spans.some(([s,e])=>s<=t && t<=e), gaps=[];
    for(let dd=1; dd<=last; dd++){
      const t=Date.UTC(y,mo-1,dd); if(t>cutoff) break;
      if(covered(t) || gaps.some(([a,z])=>a<=t && t<=z)) continue;
      let a=t, z=t;
      while(a-DAY>=t-60*DAY && !covered(a-DAY)) a-=DAY;
      while(z+DAY<=cutoff && z+DAY<=t+60*DAY && !covered(z+DAY)) z+=DAY;
      gaps.push([a,z]);
    }
    const md=t=>{ const d=new Date(t); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; };
    const iso=t=>new Date(t).toISOString().slice(0,10);
    const span=([a,z])=>{ const open=z+DAY>cutoff, A=new Date(a), Z=new Date(z);
      return open ? `${md(a)} – now` : a===z ? md(a)
        : A.getUTCMonth()===Z.getUTCMonth() ? `${md(a)}–${Z.getUTCDate()}` : `${md(a)} – ${md(z)}`; };
    let why=`part of game-i's ${MONTHS[mo-1]} total not attributed to a banner`;
    if(gaps.length===1){
      const [a,z]=gaps[0];
      const prev=real.filter(b=>Date.parse(b.end)<a).sort((p,q)=>Date.parse(q.end)-Date.parse(p.end))[0];
      const next=real.filter(b=>Date.parse(b.start)>z).sort((p,q)=>Date.parse(p.start)-Date.parse(q.start))[0];
      if(prev && next) why=`between ${prev.name} (ended ${md(Date.parse(prev.end))}) and ${next.name} (from ${md(Date.parse(next.start))}) · ${why}`;
    }
    out.push({ name: gaps.length ? `No banner ${gaps.map(span).join(", ")}` : "No rate-up banner listed",
      agents:[why],
      // dated to the stretch itself (kept inside the month it belongs to), so the timeline places
      // it in the gap — after the banner that ended before it, not at the 1st of the month
      rev:gapM*kc, ...(kc!==1?{_ck:{[ym]:kc}, _ckRev:kc, _ckMonth:kc}:{}),
      start: gaps.length ? iso(Math.max(gaps[0][0], Date.UTC(y,mo-1,1))) : `${ym}-01`,
      end: gaps.length ? iso(Math.min(gaps[gaps.length-1][1], Date.UTC(y,mo-1,last))) : `${ym}-${String(last).padStart(2,"0")}`,
      year:y, _synthetic:true, cum:null, cumtot:null, yrank:null, ytot:null });
  }
  return out;
}

// Is a banner actually up on day `t`? A paused-and-resumed run only counts its
// sub-periods (so the gap is another banner's solo time, not shared).
function runsOn(b, t){
  const R = b._runs; return R.length===1 ? (R[0][0]<=t && t<=R[0][1]) : R.some(([a,z])=>a<=t && t<=z);
}
// Run boundaries (any sub-period), for handoff detection.
const startsOn=(b,t)=>b._runs.some(([a])=>a===t), endsOn=(b,t)=>b._runs.some(([,z])=>z===t);
// A "handoff" day: one banner ends exactly as the other starts (game-i shares that
// changeover date). They're not live at the same time, so it isn't real sharing.
const handoff=(b,o,t)=> (endsOn(b,t)&&startsOn(o,t)) || (startsOn(b,t)&&endsOn(o,t));
function computeSharing(){
  const all=state.data.banners.filter(b=>!b._synthetic), DAY=864e5;
  all.forEach(b=>{ b._runs = b.periods ? b.periods.map(p=>[Date.parse(p[0]),Date.parse(p[1])])
                                       : [[Date.parse(b.start),Date.parse(b.end)]]; });
  for(const b of all){
    const s=Date.parse(b.start), e=Date.parse(b.end), series=b.rank_series;
    // an ongoing banner's scheduled end is in the future — only count days it has
    // actually run (its rank_series length), so "shared X/Yd" reflects days elapsed.
    const eff = series&&series.length ? Math.min(e, s+(series.length-1)*DAY) : e;
    let sharedDays=0, runDays=0, maxN=1, rawTot=0, rawShared=0, cTot=0, cShared=0; const withMap=new Map();
    for(let i=0,t=s; t<=eff; t+=DAY,i++){
      if(!runsOn(b,t)) continue;                        // skip the paused gap of a split run
      runDays++;
      const raw = series ? rankValue(series[i])*giDayShare(b,t) : 1;    // that day's reconstructed value, its share of it
      const cl = raw*(jpDayK(b,i)-1);                   // the cloud app's part of the day (0 = off)
      rawTot += raw; cTot += cl;
      const others=all.filter(o=>o!==b && runsOn(o,t));
      if(others.length){ sharedDays++; rawShared+=raw; cShared+=cl; maxN=Math.max(maxN,others.length+1);
        others.forEach(o=>withMap.set(o,(withMap.get(o)||0)+1)); }
    }
    // main app and cloud app each split by their own days, so the main app's part is the same
    // whether the cloud app is counted or not
    const mainFrac = rawTot ? rawShared/rawTot : 0, cp = jpCloudPart(b);
    const sharedC = cp*(cTot>0 ? cShared/cTot : mainFrac), sharedRev = (b.rev-cp)*mainFrac + sharedC, soloRev = b.rev - sharedRev;
    const revFrac = b.rev>0 ? sharedRev/b.rev : mainFrac;
    // A running banner that has only just been joined (Pearl + the Blade rerun, both to 11/10)
    // is a real co-run from its first shared day, not a one-day changeover: count its SCHEDULED
    // overlap too, so the hatch doesn't wait for the third elapsed day.
    let schedShared=0;
    if(b.ongoing && sharedDays>0 && sharedDays<SHARE_MIN_DAYS)
      for(let t=s; t<=e; t+=DAY) if(runsOn(b,t) && all.some(o=>o!==b && runsOn(o,t))) schedShared++;
    b._share = { days:sharedDays, totalDays:runDays, maxN, revFrac, mainFrac, sharedRev, soloRev, sharedC, soloC:cp-sharedC,
      on: sharedDays>=SHARE_MIN_DAYS || schedShared>=SHARE_MIN_DAYS,
      with:[...withMap.entries()].sort((a,c)=>c[1]-a[1])
              .map(([o,d])=>({o, name:(o.agents&&o.agents.length?o.agents.join(" & "):o.name), days:d})) };
  }
  computeSharingCN(all);
}
// The same overlap in CHINA, by what Qimai recorded each day: Japan's rank curve says nothing
// about how much of a banner's China money came on shared days (Rossi's rerun: all of its Japan
// revenue, but not all of its China revenue, fell in Kay's run), and where the China edition ran
// its own banner order (cnSchedule) even the shared days differ. Each banner's China run
// is the window build_qimai gave it (qimai.json start + daily length); days are weighted by
// the real Qimai figure. Used for the Qimai view's hatching and shared/solo split.
function computeSharingCN(all){
  const g=state.qimai&&state.qimai.games&&state.qimai.games[state.tag];
  if(!g || !g.banners){ all.forEach(b=>{ delete b._shareCN; }); return; }
  const DAY=864e5, win=b=>{ const e=g.banners[b._i]; if(!e||!e.daily||!e.daily.length) return null;
    const c=cloudIn() ? (cloudGame().banners||{})[b._i] : null;
    const s=Date.parse(e.start); return {s, e:s+(e.daily.length-1)*DAY, d:e.daily, c:(c&&c.daily)||[]}; };
  const W=new Map(all.map(b=>[b,win(b)]));
  for(const b of all){
    const w=W.get(b); if(!w){ b._shareCN=null; continue; }
    let sharedDays=0, runDays=0, maxN=1, tot=0, shared=0, cTot=0, cShared=0; const withMap=new Map();
    for(let t=w.s,i=0; t<=w.e; t+=DAY,i++){
      runDays++; const v=w.d[i]||0, cl=w.c[i]||0; tot+=v; cTot+=cl;
      // a changeover day (one run ends the day the other starts) isn't real sharing
      const others=all.filter(o=>{ const x=W.get(o); return o!==b && x && x.s<=t && t<=x.e && x.s!==w.e && x.e!==w.s
        && (g.cn_schedule || !o.periods || runsOn(o,t)); });      // not while the other one was paused
      if(others.length){ sharedDays++; shared+=v; cShared+=cl; maxN=Math.max(maxN,others.length+1); others.forEach(o=>withMap.set(o,(withMap.get(o)||0)+1)); }
    }
    // amounts in US$, of this banner's China total
    const revFrac=tot?shared/tot:0, full=bannerQimai(b).total, qc=qmCloud(b), sharedC=cTot>0?qc*cShared/cTot:0;
    b._shareCN={days:sharedDays, totalDays:runDays, maxN, revFrac, sharedRev:full*revFrac, soloRev:full*(1-revFrac), sharedC, soloC:qc-sharedC,
      // a co-run too young for three days still counts once the global one does (computeSharing)
      on:sharedDays>=SHARE_MIN_DAYS || (!g.cn_schedule && sharedDays>0 && !!(b._share&&b._share.on)),
      with:[...withMap.entries()].sort((a,c)=>c[1]-a[1]).map(([o,d])=>({o, name:(o.agents&&o.agents.length?o.agents.join(" & "):o.name), days:d}))};
  }
}
// the overlap figure that matches what's on screen: China's in the Qimai view, game-i's in the
// others, and the two weighted by their revenue in game-i + Qimai
function shareFor(b){
  const src=state.dataSource; if(src==="gamei") return b._share;
  // Sensor Tower and Global follow the main app's days: the cloud app never moves them
  if(src!=="qimai" && src!=="both") return b._share && {...b._share, revFrac:b._share.mainFrac};
  if(b._shareCN===undefined && state.qimai) computeSharingCN(state.data.banners.filter(x=>!x._synthetic));
  const c=b._shareCN;                          // undefined = this game isn't on Qimai
  if(src==="qimai") return c||null;
  // both, in US$: each market's own overlap, weighted by its revenue
  const j=b._share, x=bannerBoth(b), q=bannerQimai(b), qv=q.hasData?q.total:0, jv=Math.max(0,x.total-qv), tot=jv+qv;
  const jo=!!(j&&j.on), co=!!(c&&c.on&&qv), sharedRev=(jo?jpUSD(j.sharedRev):0)+(co?c.sharedRev:0), sharedC=(jo?jpUSD(j.sharedC):0)+(co?c.sharedC:0);
  return {...(j||c||{}), on:jo||co, revFrac:tot>0?sharedRev/tot:0, sharedRev, soloRev:tot-sharedRev, sharedC, soloC:cloudAmt(b,"both")-sharedC};
}

// ---- bar rows (timeline / ranking) with FLIP reordering ----
// value shown/ranked for a banner under the current data source (game-i yen vs Sensor Tower USD)
function srcVal(b){
  if(state.dataSource==="st") return bannerST(b).total;
  if(state.dataSource==="cn"){ const c=bannerCN(b); return cnMid({lo:c.lo,hi:c.hi}); }
  if(state.dataSource==="qimai") return bannerQimai(b).total;
  if(state.dataSource==="both") return bannerBoth(b).total;
  return b.rev;
}
// Uma's gacha is generically named — every pickup shares the same "…プリティーダービーガチャ…"
// title — so when we know the actual character(s), show those as the banner's label instead
// of the useless gacha name. Games with a real per-banner name (HoYo etc.) are untouched.
const GENERIC_GACHA = /プリティーダービーガチャ|サポートカードガチャ/;
function bLabel(b){ return (GENERIC_GACHA.test(b.name||"") && b.agents && b.agents.length) ? b.agents.join(" & ") : (b.name||""); }
// A banner game-i has listed but not figured yet (its first day or two): scripts/scrape.py
// simulate_unlisted() estimates it with game-i's own rules until game-i publishes its number.
const SIM_TIP = "game-i lists this banner but hasn't published its figure yet, so this is simulated with game-i's own method (the game's monthly total split over the days by chart rank, a handover day shared with the outgoing banner). game-i's figure replaces it on the next refresh after it's out.";
// a rerun game-i has no row for, because it counts it inside the banner it ran alongside: the
// days both were up are split between the two by game-i's rule (scrape.py figure_extra)
const extraHost = b => (state.data.banners||[]).find(o=>o!==b && o.name.split("&")[0]===b.extra.within && o.start<=b.start && b.start<=o.end);
const shortName = b => b.agents&&b.agents.length ? b.agents[0] : b.name;
function extraNote(b){
  if(!b) return "";
  if(b.extra){ const w=extraHost(b);
    return `Japan: game-i doesn't list this rerun and counts it inside ${w?shortName(w):b.extra.within}'s banner. The days both were up are split between them here by game-i's own rule (evenly, first day +80%, last day −80%).`; }
  const x=b.rev_gamei!=null && (state.data.banners||[]).find(o=>o.extra && extraHost(o)===b);
  if(!x) return "";
  // moved = that rerun's part of game-i's figure, at the rerun's own exchange rate / price level
  const raw=o=>o._rev0!==undefined?o._rev0:o.rev, moved=raw(x)>0 ? x.rev*Math.min(1,(b.rev_gamei-raw(b))/raw(x)) : 0;
  return `game-i's own total for this banner is ${G(b.rev+moved)}, because it also counts the ${shortName(x)} rerun that ran alongside from ${MONTHS[+x.start.slice(5,7)-1]} ${+x.start.slice(8,10)}. The days both were up are split between them here by game-i's own rule, so ${G(moved)} moved to that rerun's row.`;
}
const simBadge = b => b && b.simulated ? `<span class="partialbadge" title="${esc(SIM_TIP)}">simulated</span>` : "";
// Game-level warning while a banner is simulated: shown in every view and source, since a simulated
// banner's game-i figure also feeds its shares in the other layers.
function simNote(){
  const el=$("#simnote"); if(!el) return;
  const sim=((state.data&&state.data.banners)||[]).filter(b=>b.simulated && !b._synthetic);
  el.hidden=!sim.length; if(!sim.length) return;
  const nm=b=>`<b>${esc(b.en||(b.agents&&b.agents.length?b.agents.join(" & "):b.name))}</b> (from ${esc(MONTHS[+b.start.slice(5,7)-1])} ${+b.start.slice(8)})`;
  el.innerHTML=`⚠ <b>Simulated:</b> ${sim.map(nm).join(", ")}. The daily data is in, but game-i hasn't published ${sim.length>1?"these banners'":"this banner's"} figure yet, so for now it is simulated with game-i's own method (the game's monthly total split over the days by chart rank, a handover day shared with the outgoing banner). game-i's figure replaces it automatically on the next refresh after it's out.`;
}
function rowHTML(b,rank,max){
  const stMode=state.dataSource==="st";
  const c=barColor(b), [bl,bd]=barShades(c);
  const en=b.agents&&b.agents.length?b.agents.join(" & "):"";
  const rr=b.rerun?`<span class="rr" title="${esc(b.extra?"Rerun banner — "+extraNote(b):"Rerun banner")}">↻ rerun</span>`:"";
  const sh=shareFor(b), fmtS=srcFmtOf(state.dataSource);
  const segs=barSegs(barParts(b), srcVal(b), fmtS, "shared", sh&&sh.on ? `~${Math.round(sh.revFrac*100)}% of this run's revenue was split equally with a concurrent banner` : "");
  let val, valStr;
  if(b.pending){ val=0;
    valStr = `<span class="val pendingval" title="This banner isn't in game-i's data yet, so there's no daily revenue estimate — it'll fill in automatically once game-i lists it.">not on game-i yet</span>`;
  } else if(state.dataSource==="cn"){ const cn=bannerCN(b); val=cnMid({lo:cn.lo,hi:cn.hi});
    valStr = b._synthetic ? `<span class="val muted">—</span>`
      : !cn.hasData ? `<span class="val nodata" title="This banner ran before the Global ranking series starts (Nov 2021), or in months it doesn't cover">no CN data</span>`
      : `<span class="val">≈${fmtCNYRange(cn.lo,cn.hi)}`
        + (cn.partial?`<span class="partialbadge" title="The Global series covers only ${cn.covered} of the ${cn.covered+cn.missing} months this banner ran — total is incomplete">partial</span>`:"")
        + (cn.mixed?`<span class="partialbadge mixbadge" title="This banner spans the Nov 2023 change from 总收入 (net of the store cut) to 总流水 (gross billings) — the two halves are not the same measure">mixed basis</span>`:"")
        + `</span>`;
  } else if(stMode){ const st=bannerST(b); val=st.total||0;
    valStr = b._synthetic ? `<span class="val muted">—</span>`
      : !st.hasData ? `<span class="val nodata" title="No Sensor Tower report covers this banner's run (before Oct 2021, or too low to chart)">no ST data</span>`
      : `<span class="val">≈${fmtUSD(val)}${st.partial?`<span class="partialbadge" title="Sensor Tower has data for only ${st.covered} of the ${st.covered+st.missing} months this banner ran — total is incomplete">partial</span>`:""}</span>`;
  } else if(state.dataSource==="qimai"){ const qm=bannerQimai(b); val=qm.total||0;
    valStr = b._synthetic ? `<span class="val muted">—</span>`
      : !qm.hasData ? `<span class="val nodata" title="No Qimai China-iPhone revenue for this banner (its game isn't in the Qimai set yet, or it ran before Qimai's data)">no Qimai data</span>`
      : `<span class="val">${cvEq(val, cloudAmt(b), fmtUSD)}</span>`;
  } else if(state.dataSource==="both"){ const x=bannerBoth(b); val=x.total;
    const how=`Japan ${fmtUSD(x.jp)} from game-i's ¥${fmtG(b._rev0??b.rev)}${jpCloudPart(b)>0?" plus its cloud app":""} + China iPhone ${x.hasCN?fmtUSD(x.cn)+" from Qimai":"(no Qimai figure)"}. Yen at ${fxLine()}.`;
    valStr = `<span class="val" title="${esc(how)}">${cvEq(val, cloudAmt(b), fmtUSD)}`
      + (!x.hasCN && !b._synthetic ? `<span class="partialbadge" title="No Qimai China-iPhone figure for this banner, so this is Japan alone">JP only</span>` : "") + simBadge(b) + `</span>`;
  } else { val=b.rev; valStr=`<span class="val">${cvEq(val, cloudAmt(b), G)}${simBadge(b)}</span>`; }
  const w=Math.max(val>0?1.2:0,(val/max)*100), m=rank<=3?` m${rank}`:"";
  return `<div class="row${b._synthetic?" synrow":""}${b.pending?" pendrow":""}" data-i="${b._i}" style="--bar-l:${bl};--bar-d:${bd};--av-ring:${c}">
    ${b._rk!=null
      ? `<div class="rk rk-of${m}" title="#${b._rk} of the ${b._rkOf} banners shown, reruns included${b._rkNew!=null?` · #${b._rkNew} of the ${b._rkNewOf} new banners`:" · a rerun"}">${b._rk}<span class="rk-tot">/${b._rkOf}</span>${b._rkNew!=null&&b._rkNewOf!==b._rkOf?`<span class="rk-new">${b._rkNew}/${b._rkNewOf}</span>`:""}</div>`
      : `<div class="rk${m}">${b._synthetic||b.pending?"·":rank}</div>`}
    <div class="av">${avatarHTML(b)}</div>
    <div class="meta">
      <div class="nm"><b>${esc(bLabel(b))}</b>${en&&en!==bLabel(b)?`<span class="en">${esc(en)}</span>`:""}${rr}</div>
      <div class="barline"><div class="track"><div class="barfill" style="width:${w}%">${segs}</div></div>
        ${valStr}</div>
    </div></div>`;
}
function axesHTML(max){
  const src=state.dataSource;
  // CN reuses the USD tick maths -- both are plain linear money axes, unlike game-i's 億
  const tk = (src==="cn"||usdSrc(src)) ? usdTicks(max) : ticks(max,state.bracket);
  const fmt = srcFmtOf(src);
  return tk.map(t=>`<div class="axis" style="left:calc(var(--ax-l) + (100% - var(--ax-l) - var(--ax-r)) * ${t/max})"><span>${fmt(t)}</span></div>`).join("");}

// Every bar's track shrinks to fit its value label, so "¥0" next to "¥146M" left the tracks
// ending at different points. Give every value column in the chart the width of the widest.
function alignVals(){
  const ch=$("#chart"); ["--ax-l","--ax-r"].forEach(k=>ch.style.removeProperty(k));
  const vs=[...document.querySelectorAll("#chart .barline > .val")]; if(!vs.length) return;
  vs.forEach(v=>v.style.minWidth="");
  const w=Math.ceil(Math.max(...vs.map(v=>v.getBoundingClientRect().width)));
  vs.forEach(v=>v.style.minWidth=w+"px");
  // the gridlines span exactly the bars, whatever the labels leave them
  const ax=document.querySelector("#chart .axis"), tr=document.querySelector("#chart .row .track"), p=ax&&ax.offsetParent; if(!p||!tr) return;
  const P=p.getBoundingClientRect(), T=tr.getBoundingClientRect(); if(!(T.width>0)) return;
  ch.style.setProperty("--ax-l", (T.left-P.left).toFixed(1)+"px"); ch.style.setProperty("--ax-r", (P.right-T.right).toFixed(1)+"px");
}
function renderBars(){
  const stMode=state.dataSource==="st";
  const V = state.dataSource==="gamei" ? (b=>b.rev) : srcVal;
  const all=state.data.banners; all.forEach((x,i)=>x._i=i);
  const pool=poolBanners().filter(searchMatch);               // Year filter + character search
  if(!pool.length){ $("#stnote").hidden=true; $("#cnnote").hidden=true; $("#chart").innerHTML=noResultsHTML(); return; }
  [...pool].sort((a,c)=>V(c)-V(a)).forEach((x,i)=>x._rank=i+1);   // rank within the shown set
  // the same order shown as "rank / of": real banners only (not the synthetic unlisted-revenue
  // rows or banners game-i hasn't logged), and again among new banners alone — reruns always
  // trail, so that second number is the like-for-like one
  const real=[...pool].filter(x=>!x._synthetic && !x.pending).sort((a,c)=>V(c)-V(a));
  const fresh=real.filter(x=>!x.rerun);
  pool.forEach(x=>{ x._rk=x._rkOf=x._rkNew=x._rkNewOf=null; });
  real.forEach((x,i)=>{ x._rk=i+1; x._rkOf=real.length; });
  fresh.forEach((x,i)=>{ x._rkNew=i+1; x._rkNewOf=fresh.length; });
  // one axis (timeline gridlines are full-height, so they can't vary per year): match-highest
  // fits the axis tightly to the shown set's peak; otherwise leaves roomy headroom.
  const peak=Math.max(0,...pool.map(V));
  const max = (state.dataSource==="cn"||usdSrc(state.dataSource)) ? (usdTop(peak)||1) : roundTop(peak, state.matchHigh);
  // FLIP: capture current row positions before we replace the DOM
  const old={};
  document.querySelectorAll("#chart .row").forEach(r=>{ old[r.dataset.i]=r.getBoundingClientRect().top; });
  let list=[...pool], html="";
  if(state.mode==="rank"){ list.sort((x,y)=> state.reverse ? V(x)-V(y) : V(y)-V(x)); html+=axesHTML(max);
    list.forEach(x=>html+=rowHTML(x,x._rank,max)); }
  else { list.sort((x,y)=>y.start.localeCompare(x.start)); if(state.reverse) list.reverse(); let cy=null;  // newest first by default
    list.forEach(x=>{ const gk=groupKey(x); if(gk!==cy){cy=gk; html+=`<div class="yhead">${esc(gk)}</div>`+axesHTML(max);}
      html+=rowHTML(x,x._rank,max); }); }
  $("#chart").innerHTML=html; alignVals();
  // FLIP: invert to old position, then play to new one (icons slide up/down)
  document.querySelectorAll("#chart .row").forEach(r=>{
    const o=old[r.dataset.i]; if(o==null) return;
    const dy=o-r.getBoundingClientRect().top;
    if(!dy) return;
    r.style.transform=`translateY(${dy}px)`; r.style.transition="none";
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      r.style.transition="transform .5s cubic-bezier(.2,.7,.2,1)"; r.style.transform="";
    }));
  });
}

// ---- Ranking view: scored rankings — Total revenue · Charts · Everything ---------------------
// "Single revenue" is the plain leaderboard above (one money source at a time). The other three
// rank by a 0–100 score instead:
//   Charts         JP and/or CN top-grossing chart runs, scored Level × Hold (see chartRun)
//   Total revenue  every money source at once, added up in US$ (yen/yuan at the rate of when it was earned)
//   Everything     Total revenue + both charts as revenue-equivalent sources
function rankByScored(){ return state.mode==="rank" && !state.table && ["total","charts","all"].includes(state.rankBy); }
// Every banner is measured over the same window — its first 3 weeks, the usual banner length — so
// a banner that game-i lists for a whole 6-week version doesn't win just by having more days.
const CHART_WINDOW = 21;
// rank -> relative revenue that day, per chart (off the chart = 0). JP: game-i's own curve
// (RANK_VAL ≈ 6.6·r^−0.80), the same one that shapes every banner's daily JP revenue. CN: a power
// law fitted to our own data — Qimai's daily China-iPhone revenue against that day's China chart
// rank, 5,000+ game-days over 6 games, gives r^−0.93 to r^−0.98 depending on how the days are lined up (R² 0.84–0.93); the one published iPhone
// top-grossing estimate (Garg & Telang, MIS Quarterly 2013) is r^−0.86.
const CN_RANK_EXP = 0.95;
const chartVal = (kind, r) => r==null ? 0 : kind==="jp" ? rankValue(r) : Math.pow(Math.min(Math.max(r,1),200), -CN_RANK_EXP);
// a recorded day below #200 is worth half of #200 — not nothing: the game is still earning, just
// below what the chart shows. (Scoring it 0 flattened every weak run to the same 0.0.)
const chartOff = kind => chartVal(kind,200)/2;
const chartDayVal = (kind, r) => r==null ? chartOff(kind) : chartVal(kind, r);
// the rank that would earn `v` every day (inverse of chartVal); Infinity = below #200 on average
function chartEqRank(kind, v){
  if(!(v>0)) return null;
  if(v < chartVal(kind,200)) return Infinity;
  if(v >= chartVal(kind,1)) return 1;
  if(kind!=="jp") return Math.pow(v, -1/CN_RANK_EXP);
  let lo=1, hi=200;
  for(let i=0;i<40;i++){ const m=Math.sqrt(lo*hi); if(rankValue(m)>v) lo=m; else hi=m; }
  return Math.sqrt(lo*hi);
}
const fmtEqRank = r => r==null ? "—" : r===Infinity ? "below #200" : "#"+(r<9.95 ? r.toFixed(1).replace(/\.0$/,"") : Math.round(r));
// "≈ #N every day" — the rank that would have earned the run's average every day
const eqPhrase = (eq, bold) => eq===Infinity ? "below #200 on average" : `≈ ${bold?"<b>":""}${fmtEqRank(eq)}${bold?"</b>":""} every day`;
const fmtRk = r => r==null ? "—" : r>200 ? ">#200" : "#"+Math.round(r);
// rank decay from the doubling time d: the % the rank number grows a day (2^(1/d) − 1); lower is better
const fmtDbl = d => d==null ? "—" : d===Infinity ? "held" : "+"+Math.round((Math.pow(2,1/d)-1)*100)+"%/day";
const CHART_SORTS = ["score","peak","top1","top3","med","top10","held","decay"];
// Day offsets (from b.start) a banner was actually up. A paused-and-resumed run (b.periods —
// e.g. HSR's Himeko • Nova, paused 11 days while the Fate collab had the store, then reopened)
// skips its gap: game-i leaves those days blank, and reading them as "fell off the chart" sank
// the run. null = one continuous run.
function runDayIdx(b){
  if(!b.periods || b.periods.length<2) return null;
  if(b._runIdx) return b._runIdx;
  const s=Date.parse(b.start), out=[];
  for(const [a,z] of b.periods){
    const i0=Math.round((Date.parse(a)-s)/864e5), i1=Math.round((Date.parse(z)-s)/864e5);
    for(let i=i0;i<=i1;i++) out.push(i);
  }
  return (b._runIdx=out);
}
// a per-calendar-day series (indexed from b.start) cut down to the days the banner was running
const onRunDays = (b, arr) => { const ix=runDayIdx(b); return !arr||!ix ? arr : ix.filter(i=>i<arr.length).map(i=>arr[i]); };
// how many days the banner was scheduled to run (its gap excluded)
function runLength(b){
  const ix=runDayIdx(b); if(ix) return ix.length;
  return Math.round((Date.parse(b.end)-Date.parse(b.start))/864e5)+1;
}
// A listing much shorter than this game's usual banner — game-i sometimes ends a run early
// when another starts alongside it (HSR's Phainon: listed 10 days, the Fate collab took over
// the listing although her banner stayed up), so its money and day counts are partial.
// this game's usual banner length (median over its finished banners), in days
function typicalRunLength(){
  const C=state._typLen||(state._typLen={});
  if(!(state.tag in C)){
    const L=state.data.banners.filter(x=>!x._synthetic&&!x.pending&&!x.ongoing).map(runLength).sort((a,c)=>a-c);
    C[state.tag]=L.length?L[L.length>>1]:0;
  }
  return C[state.tag];
}
function shortListing(b){
  if(b.ongoing) return false;
  const typ=typicalRunLength();
  return typ>0 && runLength(b) < 0.6*typ;
}
// {ranks, known} for one banner's first CHART_WINDOW running days: ranks null = below the
// chart; known false = no data that day
function chartSeries(b, kind){
  if(kind==="jp"){
    const r=(onRunDays(b, jpOwn(b))||[]).slice(0,CHART_WINDOW);
    return r.length && r.some(v=>v!=null) ? {ranks:r, known:r.map(()=>true), from:1} : null;
  }
  const run=onRunDays(b, cnRunSeries(b)); if(!run) return null;
  const w=run.slice(0,CHART_WINDOW), ranks=w.map(x=>x.rank);
  return ranks.some(v=>v!=null) ? {ranks, known:w.map(x=>x.depth!=null), best:w.map(x=>x.best), from:0} : null;
}
// the recorded days a chart score counts. Japan: day 2 on — game-i's reading for launch day is
// taken at midnight JST, before the banner is up. China: every day — Qimai's end-of-day reading
// has the launch on its real date. A run with a single day counts that day either way.
const chartDays = s => s.ranks.map((r,i)=>[i,r]).filter(([i])=>s.known[i] && (i>=(s.from||0) || s.ranks.length===1));
// revenue-equivalent of a run PER DAY: each recorded day's rank turned into relative revenue,
// averaged — a rate, so a short listing or a still-running banner isn't marked down for the
// days it doesn't have (the money sources already carry the "how long" part)
function chartRevEq(b, kind){
  const s=chartSeries(b, kind), r=s&&chartRun(b, s, kind);   // same projection as the chart score
  return r ? r.vbar : null;
}
// The game's typical rank-doubling time on a chart (median over its finished banners) — what a
// banner's own decay is judged against, so "holds well" means well for THIS game.
function chartTypicalDbl(kind){
  const C=state._dblTyp||(state._dblTyp={}), key=state.tag+":"+kind;
  if(key in C) return C[key];
  const vals=[];
  for(const b of state.data.banners){
    if(b._synthetic||b.pending||b.ongoing) continue;
    const s=chartSeries(b, kind); if(!s||s.ranks.length<5) continue;
    const st=cmpRankStats(s.ranks, s.ranks.length, s.known, s.best, s.from||0);
    if(!st.none && st.charted>=3 && st.dbl!=null) vals.push(st.dbl);
  }
  vals.sort((a,b)=>a-b);
  let t=vals.length ? vals[vals.length>>1] : null;
  if(t===Infinity) t=60;                                  // most of the game's banners never decayed
  return (C[key]=t);
}
// One banner's chart run: Compare's rank stats (cmpRankStats) plus the 0–100 chart score.
//   Level  how much the run earned per day — the average revenue-equivalent of its ranks, placed
//          on a log scale between "#200 every day" (0) and "#1 every day" (1)
//   Hold   how slowly the rank decayed after the peak vs this game's typical banner:
//          doubling time ÷ (doubling time + the game's median); 0.5 = typical, 1 = never decayed
//   Score  100 × Level × (0.75 + 0.25 × Hold)
// Hold multiplies rather than adds, so a banner sitting flat at #120 can't earn points just for
// being flat — decay costs a strong run at most a quarter of its score.
function chartRun(b, s, kind){
  const st=cmpRankStats(s.ranks, s.ranks.length, s.known, s.best, s.from||0);
  if(st.none) return null;
  // A short listing (game-i ended it early — HSR's Phainon, 10 of a usual 21 days) is measured
  // over the game's usual run length, not its own: otherwise its average holds only its
  // strongest days and it outranks banners that ran the full three weeks.
  const short=shortListing(b);
  const D=Math.max(1, Math.min(CHART_WINDOW, (short ? typicalRunLength() : runLength(b))||CHART_WINDOW));
  const hasDecay = s.ranks.length>=5 && st.charted>=3 && st.dbl!=null;   // same gate Compare uses
  const typ=chartTypicalDbl(kind);
  // A banner still running — or a short listing — has only had its best days, the launch peak, so
  // its average would top the list. Project the rest of its window instead: from its latest rank,
  // decaying at its own pace once it has 5+ days (else this game's typical pace), the rank number
  // doubling every `pace` days. Peak, days at #1 etc. stay as recorded; only Level uses the
  // projection — so a banner that was collapsing loses a lot, one holding steady very little.
  let ss=s, projected=0;
  if((b.ongoing||short) && s.ranks.length<D && typ!=null){
    const lastK=[...s.ranks.keys()].reverse().find(i=>s.known[i]);
    const from = lastK==null ? null : (s.ranks[lastK]==null ? RANK_OFF : s.ranks[lastK]);
    const pace = hasDecay && st.dbl!==Infinity ? st.dbl : hasDecay ? 60 : typ;
    if(from!=null){
      const ranks=s.ranks.slice(), known=s.known.slice();
      for(let t=1; ranks.length<D; t++){ const r=from*Math.pow(2, t/pace); ranks.push(r>200?null:r); known.push(true); }
      projected=D-s.ranks.length; ss={ranks, known};
    }
  }
  const days=chartDays(ss);
  const vbar=days.reduce((a,[,r])=>a+chartDayVal(kind,r),0)/Math.max(1,days.length);
  const v1=chartVal(kind,1), v0=chartOff(kind);
  // 0 = off the chart every day, 1 = #1 every day, on a log scale
  const level = Math.max(0, Math.min(1, Math.log(vbar/v0)/Math.log(v1/v0)));
  const hold = !hasDecay || typ==null ? 0.5 : st.dbl===Infinity ? 1 : st.dbl/(st.dbl+typ);
  return Object.assign(st, { score:100*level*(0.75+0.25*hold), level, hold, vbar, eq:chartEqRank(kind,vbar),
    D, hasDecay, typ, days:s.ranks.length, projected, short });
}
// sort comparator + bar fill (0..1) + value label for each single-chart sort; ties fall back to the score
function chartSortSpec(key){
  const byScore=(x,y)=>y.run.score-x.run.score;
  const dblKey=r=> r.hasDecay ? (r.dbl===Infinity?1e9:r.dbl) : -1;
  switch(key){
    case "peak":  return {cmp:(x,y)=>x.run.peak-y.run.peak||y.run.top1-x.run.top1||x.run.best3-y.run.best3||byScore(x,y),
                          fill:r=>chartRankScore(r.peak), val:r=>fmtRk(r.peak)};
    case "top1":  return {cmp:(x,y)=>y.run.top1-x.run.top1||byScore(x,y), fill:r=>r.top1/CHART_WINDOW, val:r=>r.top1+"d"};
    case "top3":  return {cmp:(x,y)=>y.run.top3-x.run.top3||byScore(x,y), fill:r=>r.top3/CHART_WINDOW, val:r=>r.top3+"d"};
    case "med":   return {cmp:(x,y)=>x.run.med-y.run.med||byScore(x,y), fill:r=>chartRankScore(r.med), val:r=>fmtRk(r.med)};
    case "top10": return {cmp:(x,y)=>y.run.top10-x.run.top10||byScore(x,y), fill:r=>r.top10/CHART_WINDOW, val:r=>r.top10+"d"};
    case "held":  return {cmp:(x,y)=>y.run.heldDays-x.run.heldDays||byScore(x,y), fill:r=>r.heldDays/CHART_WINDOW, val:r=>r.heldDays+"d"};
    case "decay": return {cmp:(x,y)=>dblKey(y.run)-dblKey(x.run)||byScore(x,y), fill:r=>r.hasDecay?r.hold:0,
                          val:r=>r.hasDecay?fmtDbl(r.dbl):"—"};
    default:      return {cmp:byScore, fill:r=>r.score/100, val:r=>r.score.toFixed(1)};
  }
}
// rank position -> 0..1 on a log scale (#1 = 1, #10 ≈ .57, #200 = 0) — bar length for rank sorts
const chartRankScore = r => r==null ? 0 : Math.max(0, 1 - Math.log(r)/Math.log(200));
// one chart's stat line (every Compare rank metric); the sorted metric in bold
function chartStatLine(run, sortKey){
  const hl=(key,txt)=> key===sortKey ? `<b>${txt}</b>` : txt;
  const held = run.droppedOut ? `fell off day ${run.dropDay}` : run.days>=run.D ? `held top 200 all ${run.D}d`
    : run.short ? `held top 200 all ${run.days} listed days` : `in top 200 so far`;
  return [
    `${eqPhrase(run.eq,true)}${run.projected?` <span class="cr-n" title="${run.short?`game-i lists only ${run.days} days: the other ${run.projected} of a usual ${run.D}-day run`:`Still running: the last ${run.projected} day${run.projected>1?"s":""} of its ${run.D}-day window`} are projected from its ${run.short?"last listed":"latest"} rank at ${run.hasDecay?"its own":"this game's typical"} decay pace">(projected)</span>`:""}`,
    hl("peak", `Pk ${fmtRk(run.peak)}`),
    hl("top1", `${run.top1}d at #1`),
    hl("top3", `${run.top3}d in top 3`),
    hl("med", `Med ${fmtRk(run.med)}`),
    hl("top10", `${run.top10}d in top 10`),
    hl("held", held),
    run.hasDecay ? hl("decay", run.dbl===Infinity ? "rank held after peak" : `decay ${fmtDbl(run.dbl)}`) : null,
  ].filter(Boolean).join(" · ");
}
// The money/chart sources a Total revenue / Everything score can draw on
const SCORE_SRCS = [
  {k:"gamei",  lab:"game-i",       full:"game-i — Japan mobile (¥)"},
  {k:"qimai",  lab:"Qimai",        full:"Qimai — China iPhone ($)"},
  {k:"st",     lab:"Sensor Tower", full:"Sensor Tower — worldwide mobile ($)"},
  {k:"cn",     lab:"Global",       full:"Global — all-platform incl. PC/console (CN¥)"},
  {k:"jp",     lab:"JP chart",     full:"JP chart — Japan iOS top-grossing, revenue-equivalent", chart:true},
  {k:"cnrank", lab:"CN chart",     full:"CN chart — China iPhone top-grossing, revenue-equivalent", chart:true},
];
function scoreSrcAvailable(k){
  const t=state.tag;
  if(k==="gamei") return true;
  if(k==="qimai") return hasQimai(t);
  if(k==="st") return Object.keys(extGameMonths(t)).length>0;
  if(k==="cn") return !!(state.cn&&state.cn.games&&state.cn.games[t]);
  if(k==="jp") return state.data.banners.some(b=>b.rank_series&&b.rank_series.some(v=>v!=null));
  if(k==="cnrank") return !!(state.cnrank&&state.cnrank.games&&state.cnrank.games[t]);
  return false;
}
function rankSrcs(){ const s=state.rankSrcs||(state.rankSrcs={}); SCORE_SRCS.forEach(({k})=>{ if(s[k]===undefined) s[k]=true; }); return s; }
// recent enough that a monthly source just hasn't published the month yet
const notOutYet = b => b.ongoing || (Date.now()-new Date(b.end+"T00:00:00"))/864e5 < 45;
// one banner's value on one source -> {v, warn} (v null = no data; warn = short flag for the row)
function scoreSrcValue(b, k){
  if(k==="gamei") return b.pending||!(b.rev>0) ? {v:null, warn:"not on game-i yet"} : {v:b.rev};
  if(k==="qimai"){ const q=bannerQimai(b); return q.hasData ? {v:q.total} : {v:null, warn:"no Qimai data"}; }
  if(k==="st"){ const s=bannerST(b);
    if(!s.hasData) return {v:null, warn: s.missing&&notOutYet(b) ? "Sensor Tower not out yet" : "no Sensor Tower data"};
    return {v:s.total, warn: s.partial ? (notOutYet(b)?"Sensor Tower partial — month not out yet":"Sensor Tower partial") : null}; }
  if(k==="cn"){ const c=bannerCN(b);
    if(!c.hasData) return {v:null, warn: c.missing&&notOutYet(b) ? "CN not out yet" : "no CN data"};
    return {v:cnMid({lo:c.lo,hi:c.hi}), warn: c.partial ? (notOutYet(b)?"CN partial — month not out yet":"CN partial") : null}; }
  const kind = k==="jp" ? "jp" : "cn", v=chartRevEq(b, kind);
  return v>0 ? {v} : {v:null, warn:`no ${k==="jp"?"JP":"CN"} chart data`};
}
// shared leaderboard row for the scored rankings
function scoredRowHTML(b, pos, fillPct, valStr, statHTML, chartMode, segs=""){
  const c=barColor(b), [bl,bd]=barShades(c), m=pos<=3?` m${pos}`:"";
  const en=b.agents&&b.agents.length?b.agents.join(" & "):"";
  const rr=b.rerun?`<span class="rr" title="${esc(b.extra?"Rerun banner — "+extraNote(b):"Rerun banner")}">↻ rerun</span>`:"";
  const ran=Math.min((onRunDays(b, b.rank_series||[])||[]).length, runLength(b));
  const live=b.ongoing?`<span class="rr" title="Still running — day ${ran} of ${runLength(b)}. Its score is provisional until the run is over: early days sit near the peak.">● live · day ${ran}</span>`:"";
  const short=shortListing(b)?`<span class="rr" title="game-i lists this banner for only ${runLength(b)} days — shorter than this game's usual run (another banner took over the listing while it may still have been up). In the chart scores the rest of a usual run is projected from its last listed rank at its own decay pace, so it isn't scored on its strongest days alone; its revenue totals only cover the listed days.">${runLength(b)}-day listing</span>`:"";
  const paused=runDayIdx(b)?`<span class="rr" title="Ran in ${b.periods.length} parts — the days it was paused are left out, not counted as off the chart">paused &amp; resumed</span>`:"";
  const sh=b._share;
  const shared=chartMode&&sh&&sh.on?`<span class="rr" title="Ran alongside ${esc(sh.with.slice(0,2).map(w=>w.name).join(" and "))} for ${sh.days} of its days. A chart rank is the whole game's, so on those days it reflects both banners.">shared ${sh.days}d</span>`:"";
  return `<div class="row" data-i="${b._i}" style="--bar-l:${bl};--bar-d:${bd};--av-ring:${c}">
      <div class="rk${m}">${pos}</div>
      <div class="av">${avatarHTML(b)}</div>
      <div class="meta">
        <div class="nm"><b>${esc(bLabel(b))}</b>${en&&en!==bLabel(b)?`<span class="en">${esc(en)}</span>`:""}${rr}${live}${short}${paused}${shared}</div>
        <div class="barline"><div class="track"><div class="barfill" style="width:${Math.max(1.2, Math.min(100, fillPct))}%">${segs}</div></div>
          <span class="val">${valStr}</span></div>
        <div class="cr-stat">${statHTML}</div>
      </div></div>`;
}
const scoreAxes = () => [25,50,75,100].map(t=>`<div class="axis" style="left:calc(var(--ax-l) + (100% - var(--ax-l) - var(--ax-r)) * ${t/100})"><span>${t}</span></div>`).join("");
const missingNote = (n, what) => n ? ` <b>${n}</b> banner${n>1?"s":""} in this range ha${n>1?"ve":"s"} no ${what}, so ${n>1?"they aren't":"it isn't"} ranked.` : "";
const CHART_NOTE = `Each recorded day of the first ${CHART_WINDOW} (Japan from day 2 — game-i reads launch day before the banner is up; China from launch day) is turned into relative revenue with that chart's `
  + `rank→revenue curve — Japan: game-i's own curve (≈ r<sup>−0.80</sup>); China: r<sup>−${CN_RANK_EXP}</sup>, fitted from Qimai's daily China revenue against the China chart `
  + `(R² ≈ 0.9). A day off the chart counts as half of #200 — the game is still earning, just below the chart. <b>Level</b> = that average, on a log scale from "off the chart every day" (0) to "#1 every day" (1); shown as `
  + `"≈ #N every day". <b>Hold</b> = how slowly the rank falls after the peak. Its <b>rank decay</b> is the % the rank number grows a day (peak #3, then #8, #20, #40 is +143%/day, a fast fall; #3, #4, #5, #6 is +25%/day; lower is better; a robust Theil–Sen fit of `
  + `log-rank); Hold puts that against this game's typical banner — 0.5 is typical, 1 never decayed. <b>Score = 100 × Level × (0.75 + 0.25 × Hold)</b>: earning sets the score, `
  + `decay can cost at most a quarter of it, and a banner flat but low on the chart gets nothing for being flat. Revenue weighting means one day at #1 `
  + `counts like about 6½ days at #10 in Japan (9 in China), as it does in money — instead of every place counting the same.`;
function renderScoredRanking(){
  const all=state.data.banners; all.forEach((x,i)=>x._i=i);
  const pool=poolBanners().filter(searchMatch).filter(b=>!b._synthetic && !b.pending);
  if(!pool.length){ $("#chart").innerHTML=noResultsHTML(); return; }
  if(state.rankBy==="charts") return renderChartRanking(pool);
  renderSourceRanking(pool, state.rankBy==="all");
}
function renderChartRanking(pool){
  const hasCn=scoreSrcAvailable("cnrank");
  const which = hasCn ? (state.chartWhich||"both") : "jp";
  const kinds = which==="both" ? ["jp","cn"] : [which];
  const rows=[], missing=[];
  for(const b of pool){
    const runs={};
    for(const k of kinds){ const s=chartSeries(b,k), r=s&&chartRun(b,s,k); if(r) runs[k]=r; }
    const got=Object.keys(runs);
    if(!got.length){ missing.push(b); continue; }
    rows.push({b, runs, run: which==="both" ? null : runs[which],
      score: got.reduce((a,k)=>a+runs[k].score,0)/got.length});
  }
  const market = which==="both" ? "Japan or China" : which==="jp" ? "Japan" : "China";
  if(!rows.length){
    $("#chart").innerHTML=`<div class="noresults">No ${market} chart data for <b>${esc(state.data.name)}</b> in this range.</div>`;
    return;
  }
  const sortKey = which!=="both" && CHART_SORTS.includes(state.chartSort) ? state.chartSort : "score";
  const spec = which==="both" ? {cmp:(x,y)=>y.score-x.score, fill:r=>r.score/100} : chartSortSpec(sortKey);
  rows.sort((x,y)=> spec.cmp(x,y) || y.b.start.localeCompare(x.b.start));
  rows.forEach((r,i)=>r.pos=i+1);                            // position = best-first, even when reversed
  if(state.reverse) rows.reverse();
  let html = sortKey==="score" ? scoreAxes() : "";
  for(const r of rows){
    let stat, fill, val;
    if(which==="both"){
      stat = ["jp","cn"].map(k=> r.runs[k]
          ? `<span class="cr-part"><b>${k.toUpperCase()} ${r.runs[k].score.toFixed(1)}</b> · ${eqPhrase(r.runs[k].eq)}${r.runs[k].projected?" (projected)":""} · Pk ${fmtRk(r.runs[k].peak)} · ${r.runs[k].top1}d at #1 · ${r.runs[k].top3}d in top 3</span>`
          : `<span class="partialbadge" title="No ${k==="jp"?"Japan":"China"} chart data for this banner — its score is the ${k==="jp"?"China":"Japan"} chart alone">no ${k.toUpperCase()} chart data</span>`).join("");
      fill=r.score; val=r.score.toFixed(1);
    } else {
      stat=chartStatLine(r.run, sortKey); fill=spec.fill(r.run)*100; val=spec.val(r.run);
      if(sortKey!=="score") stat+=` · score ${r.run.score.toFixed(1)}`;
    }
    html+=scoredRowHTML(r.b, r.pos, fill, val, stat, true);
  }
  const src = which==="both" ? "Japan + China top-grossing charts" : which==="jp" ? "Japan iOS top-grossing (game-i)" : "China iPhone top-grossing";
  html+=`<div class="stnote cr-note"><b>${src} — chart score.</b> ${CHART_NOTE}`
    + (which==="both" ? ` <b>JP + CN</b> averages the two chart scores; a banner with only one chart's data is scored on that one and flagged.`
                      : ` <b>Sort</b> by any single rank metric instead (ties broken by the score; peak ties by days at #1, then the best 3 days).`)
    + ` Banners marked ● live are still running: the rest of their ${CHART_WINDOW}-day window is <i>projected</i> from their latest rank at their own decay pace (this game's typical pace until they have 5 days), so a banner on day 3 isn't scored on its launch peak alone. `
    + `Days a banner was paused (<i>paused &amp; resumed</i>) are left out rather than counted as off the chart; a <i>short listing</i> (game-i ended it well before this game's usual run length) has the rest of a usual run projected the same way, from its last listed rank, so it isn't scored on its strongest days alone; `
    + `<i>shared</i> marks days it ran alongside another banner — a chart rank is the whole game's, so those days reflect both.`
    + missingNote(missing.length, `${market} chart data${which!=="jp"?" (the China chart archive doesn't reach back that far, or those days weren't recorded)":""}`)
    + `</div>`;
  $("#chart").innerHTML=html; alignVals();
}
// Total revenue: every enabled source converted to US$ at the day's rate and ADDED UP (user rule,
// Nov 2026). They overlap (Sensor Tower's worldwide figure already holds Japan and China iPhone;
// CN is worldwide all-platform), which the note says; the source toggles let you pick a set that
// doesn't. Everything: every enabled source scored as a % of the game's best banner on it
// (100 = the game's top banner there), averaged over the sources that have data for the banner.
// The sources can't simply be added — different currencies, and they overlap (Sensor Tower's
// worldwide figure already contains Japan and China iPhone) — so each is put on the same 0–100
// footing first.
function renderSourceRanking(pool, everything){
  const en=rankSrcs();
  const srcs=SCORE_SRCS.filter(s=>(everything||!s.chart) && scoreSrcAvailable(s.k));
  const on=srcs.filter(s=>en[s.k]);
  const bar=`<div class="cmp-srcbar cr-srcbar"><span class="cmp-srclabel">Sources</span>${srcs.map(s=>
    `<button type="button" class="cmp-srctog${en[s.k]?" on":""}" data-rank-src="${s.k}" title="${esc(s.full)}">${esc(s.lab)}</button>`).join("")}</div>`;
  if(!on.length){ $("#chart").innerHTML=bar+`<div class="noresults">Every source is switched off — turn one on above.</div>`; return; }
  if(!everything) return renderUSDRanking(pool, on, bar);
  // best value per source across ALL of this game's banners (not just the filtered range), so a
  // banner's score doesn't change when you filter to a year
  const best={};
  for(const s of on){ let m=0;
    for(const b of state.data.banners){ if(b._synthetic||b.pending) continue; const {v}=scoreSrcValue(b,s.k); if(v>m) m=v; }
    best[s.k]=m; }
  const rows=[], missing=[];
  for(const b of pool){
    const parts=[], warns=[];
    for(const s of on){ const {v,warn}=scoreSrcValue(b,s.k);
      if(warn) warns.push(warn);
      parts.push({s, sc: v!=null && best[s.k]>0 ? 100*v/best[s.k] : null}); }
    const have=parts.filter(p=>p.sc!=null);
    if(!have.length){ missing.push(b); continue; }
    rows.push({b, parts, warns, n:have.length, score:have.reduce((a,p)=>a+p.sc,0)/have.length});
  }
  if(!rows.length){ $("#chart").innerHTML=bar+`<div class="noresults">None of the selected sources has data for <b>${esc(state.data.name)}</b> in this range.</div>`; return; }
  rows.sort((x,y)=> y.score-x.score || y.n-x.n || y.b.start.localeCompare(x.b.start));
  rows.forEach((r,i)=>r.pos=i+1);
  if(state.reverse) rows.reverse();
  let html=bar;
  for(const r of rows){
    const stat = r.parts.map(p=> p.sc==null ? `${esc(p.s.lab)} —` : `${esc(p.s.lab)} <b>${p.sc.toFixed(0)}</b>`).join(" · ")
      + (r.n<on.length ? ` · <span class="cr-n">${r.n} of ${on.length} sources</span>` : "")
      + r.warns.map(w=>`<span class="partialbadge" title="${esc(w)} — this banner's score is the average of the sources that do have data">${esc(w)}</span>`).join("");
    html+=scoredRowHTML(r.b, r.pos, r.score, r.score.toFixed(1), stat, everything);
  }
  html+=`<div class="stnote cr-note"><b>${everything?"Everything":"Total revenue"} — score.</b> The revenue sources can't just be added together: `
    + `they're in different currencies (¥, $, CN¥) and they overlap — Sensor Tower's worldwide figure already contains Japan and China iPhone. `
    + `So each source is scored as a <b>% of this game's best banner on that source</b> (100 = the game's top banner there), and a banner's score is `
    + `the <b>average over the sources that have data for it</b>, each weighted equally. Switch sources off above to leave them out. `
    + `A banner missing a source — most often Sensor Tower or CN, whose monthly figure isn't published until the month is over — is averaged `
    + `over the rest and flagged, so read its score as provisional. Ongoing banners (● live) are still adding revenue.`
    + (everything ? ` <b>JP chart</b> and <b>CN chart</b> join as revenue-equivalent sources: each recorded day of the first ${CHART_WINDOW} (Japan from day 2, China from launch day) turned into relative revenue with that chart's rank→revenue curve `
      + `(Japan: game-i's; China: r<sup>−${CN_RANK_EXP}</sup>, fitted from Qimai) and averaged per day — with running banners and short listings projected over a usual run, exactly as in Charts. game-i's Japan revenue is itself built from the Japan chart, `
      + `so leaving both on gives Japan's chart extra weight — switch one off for an even split.` : "")
    + missingNote(missing.length, "data on any selected source")
    + `</div>`;
  $("#chart").innerHTML=html; alignVals();
}

// a banner's value on one money source, in US$ (null = no data / no rate)
function srcUSD(k, v){
  if(v==null) return null;
  if(k==="gamei") return fxRate("JPY") ? v*1e8/fxRate("JPY") : null;
  if(k==="cn")    return fxRate("CNY") ? v/fxRate("CNY") : null;
  return v;                                                   // Qimai and Sensor Tower are already US$
}
function renderUSDRanking(pool, on, bar){
  if(!fxRate("JPY") || !fxRate("CNY")){ $("#chart").innerHTML=bar+`<div class="noresults">The exchange rate (data/fx.json) didn't load, so the sources can't be put in dollars.</div>`; return; }
  const rows=[], missing=[];
  for(const b of pool){
    const parts=[], warns=[];
    for(const s of on){ const {v,warn}=scoreSrcValue(b,s.k); if(warn) warns.push(warn); parts.push({s, usd: srcUSD(s.k, v), c: v==null ? 0 : srcUSD(s.k, cloudAmt(b, s.k))||0}); }
    const have=parts.filter(p=>p.usd!=null);
    if(!have.length){ missing.push(b); continue; }
    rows.push({b, parts, warns, n:have.length, total:have.reduce((a,p)=>a+p.usd,0), cloud:have.reduce((a,p)=>a+p.c,0)});
  }
  if(!rows.length){ $("#chart").innerHTML=bar+`<div class="noresults">None of the selected sources has data for <b>${esc(state.data.name)}</b> in this range.</div>`; return; }
  rows.sort((x,y)=> y.total-x.total || y.n-x.n || y.b.start.localeCompare(x.b.start));
  rows.forEach((r,i)=>r.pos=i+1);
  const max=Math.max(...rows.map(r=>r.total));
  if(state.reverse) rows.reverse();
  let html=bar;
  for(const r of rows){
    const stat = r.parts.map(p=> p.usd==null ? `${esc(p.s.lab)} —` : `${esc(p.s.lab)} <b>${cvPar(p.usd, p.c, fmtUSD)}</b>`).join(" + ")
      + (r.n<on.length ? ` · <span class="cr-n">${r.n} of ${on.length} sources</span>` : "")
      + r.warns.map(w=>`<span class="partialbadge" title="${esc(w)} — this banner's total adds up only the sources that do have data, so it reads low next to banners that have them all">${esc(w)}</span>`).join("");
    html+=scoredRowHTML(r.b, r.pos, 100*r.total/max, cvEq(r.total, r.cloud, fmtUSD), stat, false,
      barSegs({solo:r.total-r.cloud, soloC:r.cloud, shared:0, sharedC:0}, r.total, fmtUSD));
  }
  const ids=on.map(s=>s.k), only=(...k)=>ids.length===k.length && k.every(x=>ids.includes(x));
  const overlap = ids.includes("cn") && ids.length>1 ? `<b>Global</b> is already worldwide on every platform, so it contains every other source here`
    : ids.includes("st") && (ids.includes("gamei")||ids.includes("qimai")) ? `<b>Sensor Tower</b> is worldwide mobile, so it already contains ${ids.includes("gamei")&&ids.includes("qimai")?"Japan and China iPhone":ids.includes("gamei")?"Japan":"China iPhone"}` : "";
  html+=`<div class="stnote cr-note"><b>Total revenue — every selected source added up, in US$.</b> `
    + `game-i's yen and CN's yuan are converted at ${esc(fxLine(true))}; Qimai and Sensor Tower are already in dollars. A 2021 banner is in 2021 dollars: each day at that day's rate, each CN month at its average. `
    + (overlap ? `<b>The sources overlap:</b> ${overlap}. The same spending is counted more than once, so the totals are bigger than any real figure. The order still reads as "most money on the most sources"; for a total with nothing counted twice, keep <b>game-i + Qimai</b> (Japan + China iPhone), or one of Sensor Tower or CN on its own. `
               : only("gamei","qimai") ? `game-i + Qimai don't overlap: this is <b>Japan + China iPhone</b>, two stores, not worldwide. ` : "")
    + `A banner missing a source (most often Sensor Tower or CN, whose month isn't out yet, or a banner from before Qimai's data) adds up only the ones it has and is flagged, so it reads low. Ongoing banners (● live) are still adding revenue.`
    + missingNote(missing.length, "data on any selected source")
    + `</div>`;
  $("#chart").innerHTML=html; alignVals();
}

$("#rankByWrap").querySelectorAll("[data-rankby]").forEach(btn=>btn.onclick=()=>{
  state.rankBy=btn.dataset.rankby;
  updateControlVis(); updateDirLabel();
  if(!state.table) render();
});
$("#crSort").onchange=e=>{ state.chartSort=e.target.value; if(rankByScored()) render(); };
$("#chartWhichWrap").querySelectorAll("[data-chartwhich]").forEach(btn=>btn.onclick=()=>{
  state.chartWhich=btn.dataset.chartwhich;
  updateControlVis();
  if(rankByScored()) render();
});
// Total revenue / Everything source toggles live inside the ranking itself
$("#chart").addEventListener("click",e=>{
  const t=e.target.closest("[data-rank-src]"); if(!t) return;
  const s=rankSrcs(), k=t.dataset.rankSrc;
  s[k]=!s[k];
  render();
});

// ---- grouping: the timeline/graph group (and its x-axis window) follow the
// Year/Version filter toggle, so switching to Version regroups by 1.X / 2.X … ----
function groupKey(b){
  if(state.graphDim==="version"){ const v=versionOf(b); if(v) return v; }
  return String(b.year);
}
// [x0ms, x1ms] the x-axis should span for a group: a calendar year, or a major
// version's window (its launch date to the next version's, or the run's end).
function groupRange(key, items){
  if(state.graphDim==="version" && VERSIONS[state.tag]){
    const v=VERSIONS[state.tag], i=v.findIndex(e=>e[0]===key);
    const x0=Date.parse(v[i][1]);
    const x1 = i>=0 && i+1<v.length ? Date.parse(v[i+1][1])
             : Math.max(...items.map(b=>Date.parse(b.end)))+7*864e5;   // open latest version
    return [x0, x1];
  }
  const y=+key; return [Date.parse(y+"-01-01"), Date.parse((y+1)+"-01-01")];
}
function xAxisTicks(x0, x1){
  if(state.graphDim!=="version") return [0,2,4,6,8,10].map(m=>({frac:m/12, t:MONTHS[m]}));
  const t=[], d=new Date(x0); if(d.getDate()!==1) d.setMonth(d.getMonth()+1,1);
  let g=0;
  while(d.getTime()<=x1 && g++<40){ t.push({frac:(d.getTime()-x0)/(x1-x0), t:MONTHS[d.getMonth()]}); d.setMonth(d.getMonth()+1); }
  const step=Math.max(1,Math.ceil(t.length/7));
  return t.filter((_,i)=>i%step===0);
}
// Rerun mark for graph avatars. The ↻ CHARACTER sits high and to the right inside its
// own line box and its optical centre shifts with the system font, so it can't be
// centred reliably in a small badge -- the mark is drawn instead. Unit circle at (0,0):
// a 290° arc with the gap at the top-right, plus a tangential arrowhead at the arc's
// end. Centred by construction, then scaled into the badge. Same meaning as the ↻ chips.
const RR_ARC  = "M 0.985 -0.174 A 1 1 0 1 1 0.174 -0.985";
const RR_HEAD = "M 0.568 -0.915 L 0.122 -0.689 L 0.226 -1.280 Z";

// ---- graph view (one line chart per year OR per version) ----
function graphVal(b){ return srcVal(b); }
// The graph is drawn at its real on-screen width (not a fixed 760 scaled up), so a wide screen
// gives banners more room instead of just bigger icons and text. Phones keep a 560px minimum
// per-year chart (swiped sideways); a timeline always fits.
function graphBox(){ return Math.round(($("#chart")&&$("#chart").clientWidth)||760); }
// a timeline of several years takes the screen's width beyond the page column; one year keeps
// the normal page width
function setGraphWide(on){ if(on) document.body.dataset.gwide="1"; else delete document.body.dataset.gwide; }
// A timeline keeps at least `gap` px per point so its icons stay readable and apart; when that
// is wider than the screen the chart scrolls sideways inside the graph area (the page doesn't).
function graphW(tl, n, gap){ const w=graphBox();
  return Math.max(tl ? 320 : (innerWidth<=760 ? 560 : 320), w, n ? Math.ceil(n*gap+150) : 0); }
// a chart wider than the screen: scrollable on its own, opened at the newest end, with the
// value scale repeated on its right edge so it's never scrolled out of sight
function gScroll(svg, W){ return W>graphBox()+1 ? `<div class="gscroll">${svg}</div>` : svg; }
function rightTicks(vals, yOf, W, MR, fmt){
  return vals.map(t=>`<text class="axislbl" x="${W-MR+8}" y="${(yOf(t)+3).toFixed(1)}" text-anchor="start">${fmt(t)}</text>`).join(""); }
function scrollGraphsToEnd(){ document.querySelectorAll("#chart .gscroll").forEach(e=>{ e.scrollLeft=e.scrollWidth; }); }
// One chart over one or more SEGMENTS laid side by side — a year / version each ({key, x0, x1,
// items}). Per year = one segment per chart; Timeline = every chosen year in a row, each given
// width in proportion to its span, so the chart always fits and the years are marked off.
function segLayout(segs, ML, pW){
  const tot=segs.reduce((a,s)=>a+(s.x1-s.x0),0); let acc=0;
  return segs.map(s=>{ const w=(s.x1-s.x0)/tot*pW, o={...s, px:ML+acc, pw:w}; acc+=w; return o; });
}
// segment dividers + labels: one segment keeps its month ticks; several get their year / version
// names under them and a hairline between
function segAxis(L, H, MT){
  if(L.length===1){ const s=L[0];
    return {seps:"", labels:xAxisTicks(s.x0,s.x1).map(tk=>`<text class="axislbl" x="${(s.px+tk.frac*s.pw).toFixed(1)}" y="${H-8}" text-anchor="middle">${tk.t||""}</text>`).join("")}; }
  return {seps:L.map((s,i)=>i?`<line class="ysep" x1="${s.px.toFixed(1)}" y1="${MT-8}" x2="${s.px.toFixed(1)}" y2="${H-4}"/>`:"").join(""),
    labels:L.map(s=>`<text class="axislbl yl" x="${(s.px+s.pw/2).toFixed(1)}" y="${H-8}" text-anchor="middle">${esc(s.key)}</text>`).join("")};
}
// an avatar point: the banner/character icon in a ring of its colour (dot when it has no art)
function avatarPoint(cx, cy, R, b, attrs, gid){
  const url=(b.icons&&b.icons[0])||b.banner_img, acc=barColor(b);
  if(!url) return `<circle class="dot${b._synthetic?" syndot":""}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${Math.max(4,R*0.42).toFixed(1)}" fill="${acc}" ${attrs}/>`;
  const id=`clip_${gid}`;
  return `<circle class="ghalo" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(R+2.5).toFixed(1)}"/>`+
    `<clipPath id="${id}"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${R}"/></clipPath>`+
    `<image href="${esc(url)}" x="${(cx-R).toFixed(1)}" y="${(cy-R).toFixed(1)}" width="${2*R}" height="${2*R}" `+
    `preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})" ${attrs}/>`+
    `<circle class="gring" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${R}" fill="none" stroke="${acc}" ${attrs}/>`;
}
// Icons never overlap: walking left to right, an icon that would land on an earlier one slides
// right just far enough to clear it (order is kept; the line follows the icons).
function dodgeIcons(pts, R){
  const gap=2*R+10;
  for(let i=1;i<pts.length;i++){ const p=pts[i];
    for(let k=i-1;k>=0 && p.x-pts[k].x<gap;k--){ const q=pts[k], dy=Math.abs(p.y-q.y);
      if(dy<gap){ const need=q.x+Math.sqrt(gap*gap-dy*dy); if(p.x<need) p.x=need; } } }
}
function groupSVG(segs, gmax, step){
  const usd = usdSrc(state.dataSource), cnMode = state.dataSource==="cn";
  const fmt = usd ? fmtUSD : cnMode ? fmtCNY : G;
  const tl=segs.length>1, nB=segs.reduce((a,x)=>a+x.items.length,0);
  // a phone gets a shorter chart: 760px tall filled the whole screen, so the axis, the icons and
  // the swipe never fit in one view
  const H=innerWidth<=640?470:760, ML=62, MT=64, MB=30, pH=H-MT-MB, base=MT+pH, yOf=v=>MT+(1-v/gmax)*pH;
  // lay out, clear overlaps, and if that pushed icons past the right edge widen the chart (it then
  // scrolls inside the graph area) and lay out again
  let W=graphW(tl, nB, 56), L, pts, R, MR, pW;
  for(let pass=0; pass<4; pass++){
    MR = W>graphBox()+1 ? 62 : 22; pW=W-ML-MR; L=segLayout(segs, ML, pW);
    pts=L.flatMap(s=>s.items.map(b=>({x:s.px+((Date.parse(b.start)-s.x0)/(s.x1-s.x0))*s.pw, y:yOf(graphVal(b)), v:graphVal(b), b})))
      .sort((a,c)=>a.b.start.localeCompare(c.b.start) || c.v-a.v);
    // icons take ~38% of each banner's room (max 22px) so there's clear space between them
    R = Math.max(9, Math.min(22, pW/Math.max(1,pts.length)*0.38));
    dodgeIcons(pts, R);
    const over = pts[pts.length-1].x + R - (ML+pW);
    if(over<=1) break;
    W = Math.ceil(W + over + 12);
  }
  const wide=W>graphBox()+1;
  const tv=(usd||cnMode)?usdTicks(gmax):ticks(gmax,step);
  const grid=tv.map(t=>{const y=yOf(t);
    return `<line class="grid" x1="${ML}" y1="${y.toFixed(1)}" x2="${W-MR}" y2="${y.toFixed(1)}"/>`+
           `<text class="axislbl" x="${ML-6}" y="${(y+3).toFixed(1)}" text-anchor="end">${fmt(t)}</text>`;}).join("")
    + (wide ? rightTicks(tv, yOf, W, MR, fmt) : "");
  const line=pts.map((p,i)=>(i?"L":"M")+p.x.toFixed(1)+" "+p.y.toFixed(1)).join(" ");
  const area=`M${pts[0].x.toFixed(1)} ${base} `+pts.map(p=>"L"+p.x.toFixed(1)+" "+p.y.toFixed(1)).join(" ")+` L${pts[pts.length-1].x.toFixed(1)} ${base} Z`;
  // major version launches, marked along the top (not when the chart is already split by version)
  let vers="";
  const V=VERSIONS[state.tag];
  if(V && state.graphDim!=="version") V.slice(1).forEach(([lab,d])=>{ const t=Date.parse(d), s=L.find(s=>t>=s.x0 && t<s.x1);
    if(!s) return; const x=s.px+((t-s.x0)/(s.x1-s.x0))*s.pw;
    vers+=`<line class="gver" x1="${x.toFixed(1)}" y1="${MT-36}" x2="${x.toFixed(1)}" y2="${base}"/>`
      + `<text class="gver-l" x="${(x+4).toFixed(1)}" y="${MT-40}">${esc(lab.replace(".X",".0"))}</text>`; });
  // values on the three biggest banners only — never on every point
  const top3=new Set([...pts].sort((a,c)=>c.v-a.v).slice(0,3));
  const gid=Math.random().toString(36).slice(2,8);
  const marks=pts.map(p=>{
    // rerun badge, top-right of the avatar: the same ↻ the row/card/peer chips use, on the 45°
    // diagonal so it clears the ring without covering the face; it carries data-i too
    const bx=(p.x+R*0.72).toFixed(1), by=(p.y-R*0.72).toFixed(1), br=R*0.38;
    const rr=p.b.rerun
      ? `<g class="g-rr" data-i="${p.b._i}"><title>Rerun banner</title>`
        + `<circle cx="${bx}" cy="${by}" r="${br.toFixed(2)}"/>`
        + `<g transform="translate(${bx} ${by}) scale(${(br*0.60).toFixed(3)})">`
        + `<path class="rr-arc" d="${RR_ARC}"/><path class="rr-head" d="${RR_HEAD}"/></g></g>` : "";
    // a hairline down to the axis shows while the banner is hovered
    return `<g class="gpt"><line class="gguide" x1="${p.x.toFixed(1)}" y1="${(p.y+R).toFixed(1)}" x2="${p.x.toFixed(1)}" y2="${base}"/>`
      + avatarPoint(p.x, p.y, R, p.b, `data-i="${p.b._i}"`, `${gid}_${p.b._i}`)+rr
      + (top3.has(p) ? `<text class="gval" x="${p.x.toFixed(1)}" y="${(p.y-R-7).toFixed(1)}" text-anchor="middle">${fmt(p.v)}</text>` : "") + `</g>`;
  }).join("");
  const ax=segAxis(L,H,MT);
  return gScroll(`<svg class="gsvg gpx${L.length>1?" gtl":""}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">
    ${grid}${ax.seps}${vers}<path class="area" d="${area}"/><path class="line" d="${line}"/>${marks}${ax.labels}</svg>`, W);
}
// Per year = a chart per year (or version); Timeline = the chosen ones side by side in ONE chart
function graphTimeline(){ return state.graphLayout==="together"; }
function renderGraph(){
  state.data.banners.forEach((x,i)=>x._i=i);
  const money = state.dataSource!=="gamei";
  const srcLbl = state.dataSource==="st" ? "Sensor Tower" : state.dataSource==="cn" ? "Global" : state.dataSource==="qimai" ? "Qimai" : state.dataSource==="both" ? "game-i + Qimai" : "";
  let pool = poolBanners();                     // graph ignores the character search entirely
  if(money) pool = pool.filter(b=>graphVal(b)>0);  // money layers: only banners that source actually covers
  if(!pool.length){
    $("#chart").innerHTML = money
      ? `<div class="noresults">No ${srcLbl} data to chart for <b>${esc(state.data.name)}</b> in this range.</div>`
      : `<div class="loading">No banners to chart.</div>`;
    return;
  }
  // the axis tops out at the biggest banner shown (its icon and value sit in the margin above);
  // a chosen bracket still rounds up to it
  const capTop = v => state.bracket && !money ? roundTop(v, true) : v;
  const sharedMax = capTop(Math.max(...pool.map(graphVal)));
  const groups={}; pool.forEach(x=>{ const k=groupKey(x); (groups[k]=groups[k]||[]).push(x); });
  let keys=Object.keys(groups).sort();
  const seg=k=>{ const [x0,x1]=groupRange(k, groups[k]); return {key:k, x0, x1, items:groups[k]}; };
  const fmt = srcFmtOf(state.dataSource);
  const tot = items => `<span class="yhead-sub">${cvEq(items.reduce((a,b)=>a+(graphVal(b)||0),0), items.reduce((a,b)=>a+cloudAmt(b),0), fmt)}</span>`;
  setGraphWide(graphTimeline() && keys.length>1);
  if(graphTimeline()){
    const label = keys.length>1 ? `${keys[0]} – ${keys[keys.length-1]}` : keys[0];
    $("#chart").innerHTML=`<div class="gyear"><div class="yhead">${esc(label)} ${tot(pool)}</div>${groupSVG(keys.map(seg), sharedMax, state.bracket||0)}</div>`;
    scrollGraphsToEnd(); return;
  }
  if(!state.reverse) keys.reverse();           // newest group first by default
  $("#chart").innerHTML=keys.map(k=>{
    const peak=Math.max(...groups[k].map(graphVal));
    const gmax=state.matchHigh ? capTop(peak) : sharedMax;
    return `<div class="gyear"><div class="yhead">${esc(k)} ${tot(groups[k])}</div>${groupSVG([seg(k)],gmax,state.bracket||0)}</div>`;
  }).join("");
}
// ---- graph by MONTH: the same per-year line chart, one point per month — the month's total
// on the chosen source, the figures By Month shows: game-i's 月次売上予測 (our rebuild where
// it has none), Qimai's China-iPhone total, Sensor Tower, CN. Hover lists that month's banners.
function monthVal(ym){
  const s=state.dataSource;
  if(s==="st") return (extMonth(ym)||{}).rev||0;
  if(s==="cn") return cnMid(cnMonth(ym));
  if(s==="qimai"){ const m=qimaiMonth(ym); return m?m.qtot:0; }
  const g=(state.data.monthly||{})[ym], jp=g!=null ? g : (((state.monthly||{})[ym]||{}).ours||0);
  if(s==="both"){ const m=qimaiMonth(ym); return jpUSD(jp)+(m?m.qtot:0); }
  return jp;
}
function graphMonths(){
  const qg=state.qimai&&state.qimai.games&&state.qimai.games[state.tag];
  return [...new Set([...Object.keys(state.data.monthly||{}), ...Object.keys(state.monthly||{}),
    ...Object.keys(extGameMonths(state.tag)), ...Object.keys(cnGameMonths(state.tag)),
    ...Object.keys((qg&&qg.monthly)||{})])].sort();
}
// each banner's part of month ym on the chosen source: game-i and Qimai carry their own per-
// banner month figures; Sensor Tower / CN have none, so — as on By Month — the month total is
// split by each banner's blended game-i + Qimai share.
function monthBanners(ym){
  const bm=(state.monthly||{})[ym], tot=monthVal(ym), s=state.dataSource;
  const bl=((bm&&bm.banners)||[]).filter(x=>!state.data.banners[x.i]._synthetic);
  const qg=state.qimai&&state.qimai.games&&state.qimai.games[state.tag];
  let out;
  if(s==="gamei") out=bl.map(x=>({b:state.data.banners[x.i], v:x.rev, c:x.rev*bmCloud(state.data.banners[x.i], ym)}));
  else if(s==="qimai") out=bl.map(x=>({b:state.data.banners[x.i],
    v:((qg&&qg.banners&&qg.banners[x.i]&&qg.banners[x.i].monthly)||{})[ym]||0, c:qmBannerMonthC(x.i, ym)}));
  else if(s==="both") out=bl.map(x=>({b:state.data.banners[x.i],
    v:jpUSD(x.rev)+(((qg&&qg.banners&&qg.banners[x.i]&&qg.banners[x.i].monthly)||{})[ym]||0), c:jpUSD(x.rev*bmCloud(state.data.banners[x.i], ym))+qmBannerMonthC(x.i, ym)}));
  else {
    const g=(state.data.monthly||{})[ym], base=(g!=null&&g>0)?g:((bm&&bm.ours)||0);
    const sh=bl.map(x=>{ const b=state.data.banners[x.i];
      return {b, s:blendShare(giMonthShare(b, ym, x.rev, base), qimaiShare(b, ym))}; });
    const sum=sh.reduce((a,x)=>a+x.s,0), k=sum>1?1/sum:1;
    out=sh.map(x=>({b:x.b, v:tot*x.s*k}));
  }
  return out.sort((a,c)=>c.v-a.v);
}
const monthFmt = () => srcFmtOf(state.dataSource);
// a column with a 4px rounded top, square on the baseline
function colPath(x, w, y, base){
  const r=Math.min(4, w/2, Math.max(0, base-y));
  return `M${x.toFixed(1)} ${base} V${(y+r).toFixed(1)} Q${x.toFixed(1)} ${y.toFixed(1)} ${(x+r).toFixed(1)} ${y.toFixed(1)}`
    + ` H${(x+w-r).toFixed(1)} Q${(x+w).toFixed(1)} ${y.toFixed(1)} ${(x+w).toFixed(1)} ${(y+r).toFixed(1)} V${base} Z`;
}
// the month's banners as stack pieces, biggest at the bottom, in each banner's own colour; what
// no banner accounts for (game-i's month above its listed banners) is a neutral piece on top
function monthStack(ym){
  const tot=monthVal(ym), list=monthBanners(ym).filter(x=>x.v>0);
  const sum=list.reduce((a,x)=>a+x.v,0), k=sum>tot&&sum>0 ? tot/sum : 1;
  const parts=list.map(x=>({b:x.b, v:x.v*k}));
  const rest=tot-parts.reduce((a,x)=>a+x.v,0);
  if(rest>tot*0.02) parts.push({b:null, v:rest});
  return parts;
}
// x layout shared by both monthly styles: Per year = 12 Jan–Dec slots; Timeline = one slot per
// chosen month, side by side, shrunk to fit, years labelled under their months
function monthAxis(months, tl, ML, pW, H, MT){
  const n=tl?months.length:12, slot=pW/n, idx=ym=>tl?months.indexOf(ym):+ym.slice(5,7)-1;
  let xt="", seps="";
  if(!tl) xt=MONTHS.map((m,i)=>`<text class="axislbl" x="${(ML+(i+.5)*slot).toFixed(1)}" y="${H-8}" text-anchor="middle">${m}</text>`).join("");
  else {
    months.forEach((ym,i)=>{ const x=ML+(i+.5)*slot;
      if(slot>=13) xt+=`<text class="axislbl mi" x="${x.toFixed(1)}" y="${H-24}" text-anchor="middle">${MONTHS[+ym.slice(5,7)-1][0]}</text>`;
      if(i && ym.slice(0,4)!==months[i-1].slice(0,4)) seps+=`<line class="ysep" x1="${(ML+i*slot).toFixed(1)}" y1="${MT-8}" x2="${(ML+i*slot).toFixed(1)}" y2="${H-4}"/>`; });
    [...new Set(months.map(ym=>ym.slice(0,4)))].forEach(y=>{ const ii=months.map((ym,i)=>ym.startsWith(y)?i:-1).filter(i=>i>=0);
      xt+=`<text class="axislbl yl" x="${(ML+((ii[0]+ii[ii.length-1])/2+.5)*slot).toFixed(1)}" y="${H-7}" text-anchor="middle">${y}</text>`; });
  }
  return {slot, idx, xt, seps};
}
function monthGrid(gmax, yOf, ML, W, MR){
  const usd = usdSrc(state.dataSource), cnMode = state.dataSource==="cn", fmt=monthFmt();
  const tv=(usd||cnMode)?usdTicks(gmax):ticks(gmax,state.bracket||0);
  return tv.map(t=>{const y=yOf(t);
    return `<line class="grid" x1="${ML}" y1="${y.toFixed(1)}" x2="${W-MR}" y2="${y.toFixed(1)}"/>`+
           `<text class="axislbl" x="${ML-8}" y="${(y+3).toFixed(1)}" text-anchor="end">${fmt(t)}</text>`;}).join("")
    + (W>graphBox()+1 ? rightTicks(tv, yOf, W, MR, fmt) : "");
}
// The month's biggest banner, whichever source is shown: its share of the month on game-i (Japan)
// and Qimai (China iPhone), averaged where both have it — the blend By Month splits months by
function monthLead(ym){
  const bm=(state.monthly||{})[ym], bl=((bm&&bm.banners)||[]).filter(x=>!state.data.banners[x.i]._synthetic);
  const g=(state.data.monthly||{})[ym], base=(g!=null&&g>0)?g:((bm&&bm.ours)||0);
  let best=null, bs=-1;
  bl.forEach(x=>{ const b=state.data.banners[x.i], s=blendShare(giMonthShare(b, ym, x.rev, base), qimaiShare(b, ym));
    if(s>bs){ bs=s; best=b; } });
  return best;
}
// a column outline with rounded top corners, square on the baseline
function colPathR(x, w, y, base, r0){
  const r=Math.min(r0, w/2, Math.max(0, base-y));
  return `M${x.toFixed(1)} ${base} V${(y+r).toFixed(1)} Q${x.toFixed(1)} ${y.toFixed(1)} ${(x+r).toFixed(1)} ${y.toFixed(1)}`
    + ` H${(x+w-r).toFixed(1)} Q${(x+w).toFixed(1)} ${y.toFixed(1)} ${(x+w).toFixed(1)} ${(y+r).toFixed(1)} V${base} Z`;
}
// COLUMNS: each month one rounded column, split into the banners that ran (their
// own colours, thin surface gaps between), what no banner accounts for left as a light piece on
// top; the month's value sits on the column, the month's biggest banner's icon above it
function monthSVG(months, gmax, tl){
  const fmt=monthFmt(), W=graphW(tl, months.length, 52), H=tl?520:500, ML=62, MR=W>graphBox()+1?62:18, MT=82, MB=tl?40:28, pW=W-ML-MR, pH=H-MT-MB, base=MT+pH;
  const yOf=v=>MT+(1-v/gmax)*pH, cur=new Date().toISOString().slice(0,7), gid=Math.random().toString(36).slice(2,8);
  const {slot, idx, xt, seps}=monthAxis(months, tl, ML, pW, H, MT);
  const bw=Math.max(4, Math.min(96, slot*0.82)), R=Math.max(6, Math.min(20, bw*0.42)), rad=Math.min(7, bw*0.22);
  const vals=months.map(monthVal), pkV=Math.max(...vals);
  const cols=months.map((ym,n)=>{
    const i=idx(ym), x=ML+i*slot+(slot-bw)/2, cx=x+bw/2, parts=monthStack(ym), v=monthVal(ym), topY=yOf(v);
    const a=`data-mtip="${ym}" data-period="month" data-key="${ym}"`, cid=`mc_${gid}_${n}`;
    let y=base, segs="", gaps="";
    parts.forEach((p,j)=>{ const h=p.v/gmax*pH, top=y-h;
      segs+=`<rect class="mseg${p.b?"":" mrest"}" style="fill:${p.b?barColor(p.b):"var(--muted)"}" x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}"/>`;
      if(j && h>0.5) gaps+=`<line class="mgap" x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x+bw).toFixed(1)}" y2="${y.toFixed(1)}"/>`;
      y=top; });
    // the value on the column (when it fits the column's width), the icon above it
    const txt=fmt(v), fits=txt.length*6.4 <= slot-4;
    const lblY=topY-7, icY=(fits?lblY-14:topY-4)-R-3;
    const lead=monthLead(ym), ic = lead && R>=6 ? avatarPoint(cx, icY, R, lead, "", `${gid}_i${n}`) : "";
    return `<g class="mcol${ym===cur?" partial":""}" ${a}><rect class="mslot" x="${(ML+i*slot).toFixed(1)}" y="${MT-78}" width="${slot.toFixed(1)}" height="${pH+78}"/>`
      + `<clipPath id="${cid}"><path d="${colPathR(x, bw, topY, base, rad)}"/></clipPath><g clip-path="url(#${cid})">${segs}${gaps}</g>`
      + (fits ? `<text class="mval${v===pkV?" pk":""}" x="${cx.toFixed(1)}" y="${lblY.toFixed(1)}" text-anchor="middle">${txt}</text>` : "")
      + ic + `</g>`;
  }).join("");
  return gScroll(`<svg class="gsvg gpx msvg${tl?" mtl":""}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">
    ${monthGrid(gmax,yOf,ML,W,MR)}${seps}${cols}<line class="mbase" x1="${ML}" y1="${base}" x2="${W-MR}" y2="${base}"/>${xt}</svg>`, W);
}
// the years the graph shows: every one (none picked) or the picked ones
function monthYearsShown(all){ const p=(state.graphYearsSel||[]).filter(y=>all.includes(y)); return p.length?p:all; }
function renderMonthGraph(){
  const money = state.dataSource!=="gamei", fmt=monthFmt(), draw = monthSVG;
  const srcLbl = state.dataSource==="st" ? "Sensor Tower" : state.dataSource==="cn" ? "Global" : state.dataSource==="qimai" ? "Qimai" : state.dataSource==="both" ? "game-i + Qimai" : "game-i";
  const all=graphMonths().filter(ym=>monthVal(ym)>0), allYears=[...new Set(all.map(ym=>ym.slice(0,4)))].sort();
  const years=monthYearsShown(allYears), months=all.filter(ym=>years.includes(ym.slice(0,4)));
  if(!months.length){
    $("#chart").innerHTML=`<div class="noresults">No ${srcLbl} monthly data to chart for <b>${esc(state.data.name)}</b> in this range.</div>`;
    return;
  }
  const byY={}; months.forEach(ym=>(byY[ym.slice(0,4)]=byY[ym.slice(0,4)]||[]).push(ym));
  const capTop = v => state.bracket && !money ? roundTop(v, true) : v;   // axis tops out at the biggest month
  const top=Math.max(...months.map(monthVal)), sharedMax = capTop(top);
  const sum=ms=>ms.reduce((a,ym)=>a+monthVal(ym),0), sumEq=ms=>cvEq(sum(ms), ms.reduce((a,ym)=>a+monthCloudAmt(ym),0), fmt);
  setGraphWide(graphTimeline() && Object.keys(byY).length>1);
  if(graphTimeline()){
    const ys=Object.keys(byY).sort();
    $("#chart").innerHTML=`<div class="gyear"><div class="yhead">${ys.length>1?`${ys[0]} – ${ys[ys.length-1]}`:ys[0]} <span class="yhead-sub">${sumEq(months)}</span></div>`
      + `<div class="mnote">The icon above each month is its <b>biggest banner</b> — by its share of the month on <b>game-i</b> (Japan) and <b>Qimai</b> (China iPhone), averaged where both have it. Each column is split into the banners that ran; the <b>grey piece</b> on top is the part of the month no banner accounts for.</div>` + draw(months, sharedMax, true) + `</div>`;
    scrollGraphsToEnd(); return;
  }
  let keys=Object.keys(byY).sort(); if(!state.reverse) keys.reverse();
  $("#chart").innerHTML=`<div class="mnote">The icon above each month is its <b>biggest banner</b> — by its share of the month on <b>game-i</b> (Japan) and <b>Qimai</b> (China iPhone), averaged where both have it. Each column is split into the banners that ran; the <b>grey piece</b> on top is the part of the month no banner accounts for.</div>`+keys.map(y=>{
    const peak=Math.max(...byY[y].map(monthVal)), gmax=state.matchHigh ? capTop(peak) : sharedMax;
    return `<div class="gyear"><div class="yhead">${esc(y)} <span class="yhead-sub">${sumEq(byY[y])}</span></div>${draw(byY[y], gmax, false)}</div>`;
  }).join("");
}
// a banner's tooltip row: its icon, its name with the English one under it, its part of the month
function monthBannerRow(x, est, fmt){
  const b=x.b, en=b.agents&&b.agents.length?b.agents.join(" & "):"", ic=(b.icons&&b.icons[0])||"";
  return `<li><span class="mt-av" style="--av-ring:${barColor(b)}">${ic?`<img src="${esc(ic)}" alt="" referrerpolicy="no-referrer">`:""}</span>`
    + `<span class="mt-txt"><span class="mt-nm">${esc(bLabel(b))}${b.rerun?` <span class="rr">↻</span>`:""}${x.lead?` <span class="mt-lead" title="The month's biggest banner on game-i + Qimai — the icon on its column">★</span>`:""}</span>${en&&en!==bLabel(b)?`<span class="mt-en">${esc(en)}</span>`:""}</span>`
    + `<b>${x.v>0?(est?"≈":"")+fmt(x.v)+cvSub(x.v, x.c||0, fmt):"—"}</b></li>`;
}
function showMonthTip(ym, e){
  const fmt=monthFmt(), est = state.dataSource==="st"||state.dataSource==="cn";
  const srcLbl = state.dataSource==="st" ? "Sensor Tower · combined" : state.dataSource==="cn" ? "Global ranking · all platforms"
    : state.dataSource==="qimai" ? "Qimai · China iPhone" : state.dataSource==="both" ? "game-i + Qimai · Japan + China iPhone" : ((state.data.monthly||{})[ym]!=null ? "game-i monthly · 月次売上予測" : "game-i · from daily ranks");
  const list=monthBanners(ym), shown=list.slice(0,8), partial=ym===new Date().toISOString().slice(0,7), lead=monthLead(ym);
  tip.innerHTML=`<div class="body"><h4>${MONTHS[+ym.slice(5,7)-1]} ${ym.slice(0,4)}${partial?` <span class="mt-so">so far</span>`:""}</h4>
    <div class="mtip-tot"><b>${cvEq(monthVal(ym), monthCloudAmt(ym), fmt)}</b><span>${esc(srcLbl)}</span></div>
    ${list.length?`<ul class="mtip-list">${shown.map(x=>monthBannerRow({...x, lead:x.b===lead}, est, fmt)).join("")}</ul>${list.length>8?`<div class="mtip-more">+${list.length-8} more</div>`:""}`
      :`<div class="mtip-more">No listed banner ran this month</div>`}
    ${state.dataSource==="st"&&stMonthNote(ym)?`<div class="mtip-more">⚠ ${esc(stMonthNote(ym).title)}</div>`:""}
    ${est&&list.length?`<div class="mtip-more">Banner figures split the month by each one's game-i + Qimai share — an estimate</div>`:""}
    ${state.dataSource==="both"||(usdOn()&&(state.dataSource==="gamei"||state.dataSource==="cn"))?`<div class="mtip-more">${state.dataSource==="cn"?"Yuan":"Yen"} in US$ at ${esc(fxLine(state.dataSource==="cn"))}</div>`:""}
    <div class="tiphint">▸ Click for the month's breakdown</div></div>`;
  tip.hidden=false; place(tip,e);
}
$("#gUnitWrap").querySelectorAll("[data-gunit]").forEach(btn=>btn.onclick=()=>{
  if(state.graphUnit===btn.dataset.gunit) return;
  state.graphUnit=btn.dataset.gunit;
  $("#gUnitWrap").querySelectorAll("[data-gunit]").forEach(x=>x.classList.toggle("on",x===btn));
  populateGraphYears();
  if(state.data && revModeOf(state.data)!==state._revApplied){ rebuildInPlace(); return; }
  if(!state.table) render();
});
$("#gLayoutWrap").querySelectorAll("[data-glayout]").forEach(btn=>btn.onclick=()=>{
  state.graphLayout=btn.dataset.glayout;
  $("#gLayoutWrap").querySelectorAll("[data-glayout]").forEach(x=>x.classList.toggle("on",x===btn));
  populateGraphYears();
  if(!state.table) render();
});
function populateGraphYears(){
  if(state.graphDim==="version" && !hasVersions(state.tag)) state.graphDim="year";   // game has no versions
  const monthly = state.mode==="graph" && state.graphUnit==="month";
  // the Year/Version filter toggle only appears for version-based games (months go by year only)
  const gd=$("#gdim");
  gd.hidden=!hasVersions(state.tag) || monthly;
  gd.querySelectorAll("button").forEach(b=>b.classList.toggle("on",b.dataset.dim===state.graphDim));
  // the "by Version" view button is likewise game-specific
  $("#bVersion").hidden=!hasVersions(state.tag);
  if(state.mode==="version" && !hasVersions(state.tag)) setMode("time");
  const vals = monthly ? [...new Set(graphMonths().map(ym=>ym.slice(0,4)))].sort()
    : state.graphDim==="version"
    ? [...new Set(state.data.banners.map(versionOf).filter(Boolean))].sort()
    : [...new Set(state.data.banners.map(b=>b.year))].sort().map(String);
  // pick ANY years / versions (none picked = all) — one filter for the graph, timeline and ranking
  const sel=(state.graphYearsSel=(state.graphYearsSel||[]).filter(y=>vals.includes(y)));
  $("#gyears").innerHTML=`<button data-y="all"${!sel.length?' class="on"':''}>All</button>`+
    vals.map(v=>`<button data-y="${esc(v)}"${sel.includes(v)?' class="on"':''}>${esc(v)}</button>`).join("");
  $("#gyears").querySelectorAll("button").forEach(btn=>btn.onclick=()=>{
    const y=btn.dataset.y, cur=state.graphYearsSel;
    state.graphYearsSel = y==="all" ? [] : cur.includes(y) ? cur.filter(x=>x!==y) : [...cur, y].sort();
    if(state.graphYearsSel.length===vals.length) state.graphYearsSel=[];   // every one picked = All
    populateGraphYears();
    if(!state.table) render();
  });
}
$("#gdim").querySelectorAll("button").forEach(btn=>btn.onclick=()=>{
  state.graphDim=btn.dataset.dim; state.graphYearsSel=[];
  populateGraphYears();
  if(!state.table) render();
});
let _gw=0;
addEventListener("resize",()=>{ clearTimeout(_gw); _gw=setTimeout(()=>{ if(state.data && state.mode==="graph" && !state.table) render(); },150); });


function noResultsHTML(){
  return `<div class="noresults">No banners match <b>“${esc((state.search||"").trim())}”</b> for ${esc(state.data.name)}.<br><button class="linkbtn" id="clearSearch2">Clear search</button></div>`;
}
// visibility of the secondary controls row (graph filter / sort / direction / table).
// The row itself always shows (it carries the Chart/Table toggle); its inner controls
// switch by view. In table view only the "Chart view" button remains.
function updateControlVis(){
  const m=state.mode, period=isPeriodMode(m);
  $("#graphControls").hidden = false;
  $("#gfilter").hidden   = state.table || period || state.mode==="agree";
  $("#gUnitWrap").hidden = state.table || state.mode!=="graph";            // Graph: by banner or by month
  $("#gLayoutWrap").hidden = state.table || state.mode!=="graph";          // Graph: per year or one timeline
  $("#gdim").hidden = !hasVersions(state.tag) || (state.mode==="graph" && state.graphUnit==="month");   // months group by year only   // Year/Version graph filter: timeline/graph/ranking only (not Sources)
  $("#bSortWrap").hidden  = state.table || !(period || state.mode==="agree");        // period-card sort dropdown: by-Year/Month/Version only
  $("#agModeWrap").hidden = state.table || state.mode!=="agree";   // Sources month/banner toggle: Sources view only
  // Ranking view: Single revenue (one money source) or a scored ranking (Total revenue /
  // Charts / Everything); Charts picks JP + CN, JP or CN, and a single chart can be sorted by metric
  const rkw=$("#rankByWrap"); rkw.hidden = state.table || m!=="rank";
  if(!["rev","total","charts","all"].includes(state.rankBy)) state.rankBy="rev";
  rkw.querySelectorAll("[data-rankby]").forEach(b=>b.classList.toggle("on",b.dataset.rankby===state.rankBy));
  const cw=$("#chartWhichWrap"), hasCnRk=scoreSrcAvailable("cnrank");
  cw.hidden = !(rankByScored() && state.rankBy==="charts");
  cw.querySelectorAll('[data-chartwhich="both"],[data-chartwhich="cn"]').forEach(b=>b.hidden=!hasCnRk);
  const which = hasCnRk ? (state.chartWhich||"both") : "jp";
  cw.querySelectorAll("[data-chartwhich]").forEach(b=>b.classList.toggle("on",b.dataset.chartwhich===which));
  $("#crSortWrap").hidden = !(rankByScored() && state.rankBy==="charts" && which!=="both");
  $("#bYearsWrap").hidden = state.table || state.mode!=="month";   // month year-filter: by-Month only
  $("#hintRow").hidden    = state.table || isPeriodMode(state.mode) || state.mode==="agree";   // hover hint: Timeline/Graph/Ranking only, under the right-side buttons
  $("#bDir").hidden       = state.table;                   // direction is meaningless in the table view
  $("#dataSrc").hidden    = state.table || m==="agree" || rankByScored();   // Sources shows all at once; a scored ranking picks its own sources
  // every game shows every source; one with nothing for this game says so in the chart
  // (srcHasData / noDataHTML) instead of the tab disappearing
  const cnBtn=$("#dataSrc").querySelector('[data-src="cn"]');
  if(cnBtn) cnBtn.hidden=!state.cn;
  const boBtn=$("#dataSrc").querySelector('[data-src="both"]');
  if(boBtn){ const has=!!state.qimai && !!fxRate("JPY"); boBtn.hidden=!has;
    if(!has && state.dataSource==="both"){ state.dataSource="gamei";
      $("#dataSrc").querySelectorAll("[data-src]").forEach(b=>b.classList.toggle("on",b.dataset.src==="gamei")); } }
  const qmBtn=$("#dataSrc").querySelector('[data-src="qimai"]');
  if(qmBtn) qmBtn.hidden=!state.qimai;
  applyCloudBtn();
  $("#search").hidden     = m==="graph";                   // Graph has no per-character search — it charts every banner
}
// Does the active source have anything for this game yet? A game just added (Azur Promilia on
// its launch day) has no game-i page or figures, no Qimai days, no Sensor Tower report and no
// Global row: its views say so instead of drawing $0.
function srcHasData(src){
  src=src||state.dataSource; const tag=state.tag, B=(state.data&&state.data.banners)||[];
  if(src==="gamei") return B.some(b=>!b._synthetic && b.rev>0);
  if(src==="qimai") return hasQimai(tag) && B.some(b=>!b._synthetic && bannerQimai(b).total>0);
  if(src==="both")  return srcHasData("gamei") || srcHasData("qimai");
  if(src==="st")    return Object.keys(extGameMonths(tag)).length>0;
  if(src==="cn")    return !!(state.cn && state.cn.games && state.cn.games[tag] && Object.keys(state.cn.games[tag].monthly||{}).length);
  return true;
}
function noDataHTML(src){
  src=src||state.dataSource;
  const NM={gamei:"game-i", qimai:"Qimai", both:"game-i or Qimai", st:"Sensor Tower", cn:"Global ranking"};
  const nm=esc((state.data&&state.data.name)||""), fresh=!!(state.data&&state.data.awaiting_gamei);
  const head = src==="gamei" && fresh ? "New game: waiting for game-i" : "No data for now";
  const body = src==="gamei" && fresh
    ? `${nm} is new, and game-i hasn't made a banner page for it yet. Its banners are taken from the official notices; their figures appear here once game-i logs the game.`
    : `There are no ${NM[src]||""} figures for ${nm} yet.${fresh?" It's a new game, so they'll appear once the source starts covering it.":""}`;
  return `<div class="src-empty"><b>${head}</b><span>${body}</span></div>`;
}
function render(){
  document.body.dataset.view = state.table ? "table" : state.mode;
  if(state.mode!=="graph" || state.table) setGraphWide(false);   // lets CSS tailor per view (e.g. mobile graph)
  $("#chartwrap").hidden=state.table; $("#tablewrap").hidden=!state.table;
  updateControlVis();
  // The source disclaimers belong to the ACTIVE SOURCE, not to one view. Setting them
  // only inside renderBars left a note stranded on screen after switching source in a
  // period view, since those never call it. The caveats apply everywhere, so show the
  // note whenever its source is selected and there's a chart under it.
  const showNote = !state.table && !rankByScored();      // a scored ranking explains its own sources
  $("#stnote").hidden = !(showNote && state.dataSource==="st");
  grNote(showNote && state.dataSource==="gamei");
  webStoreBox(showNote);
  $("#cnnote").hidden = !(showNote && state.dataSource==="cn");
  if($("#qmnote")) $("#qmnote").hidden = !(showNote && state.dataSource==="qimai");
  fxNote(showNote); cloudNote(showNote); foldNotes();
  simNote();
  if(!srcHasData()){ $("#chartwrap").hidden=false; $("#tablewrap").hidden=true; $("#chart").innerHTML=noDataHTML(); return; }
  if(state.table){ buildTable(); return; }
  if(state.mode==="graph"){ state.graphUnit==="month" ? renderMonthGraph() : renderGraph(); return; }
  if(state.mode==="year"){ renderYearly(); return; }
  if(state.mode==="month"){ renderMonthly(); return; }
  if(state.mode==="version"){ renderVersions(); return; }
  if(state.mode==="agree"){ renderAgreement(); return; }
  if(rankByScored()){ renderScoredRanking(); return; }
  renderBars();
}

// ---- source agreement: how the three layers rank the same months ----------------
// The three datasets CANNOT be compared by value -- game-i is Japan mobile in yen, ST is
// worldwide mobile in dollars, CN is worldwide all-platform in yuan. What IS comparable
// is each month's standing WITHIN its own source: if a month is a source's 3rd-best out
// of 40, that means the same thing whatever the units. So every month is scored as a
// percentile of its own source's history, and the sources are compared on that.
//
// CN gets scored inside its own metric regime. Its captions switch from 总收入 to 总流水
// at Nov 2023 and gross runs materially above net, so pooling the two would make every
// later month look stronger than it was purely from the relabelling.
function pctRank(value, pool){
  if(!pool.length) return null;
  const below = pool.filter(v=>v<value).length, equal = pool.filter(v=>v===value).length;
  return Math.round(((below + equal/2) / pool.length) * 100);
}
// The game's monthly JP top-grossing rank, reconstructed from the banners' rank_series (each
// is the game's daily JP place while that banner ran). The month's value is its PEAK (best,
// lowest-number) charted rank — how high the game reached that month. Lower is better — a rank
// source, not revenue — so the agreement negates it before percentiling.
function jpRankMonths(){
  const bm={};
  for(const b of (state.data.banners||[])){
    if(b._synthetic) continue; const s=b.rank_series; if(!s||!s.length) continue;
    const s0=new Date(b.start+"T00:00:00");
    s.forEach((r,i)=>{ if(r==null) return; const d=new Date(s0); d.setDate(d.getDate()+i);
      const ym=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
      bm[ym]=bm[ym]==null?r:Math.min(bm[ym],r); });
  }
  return bm;
}
// The game's monthly China iOS top-grossing rank — its PEAK (best) place that month — from
// the CN rank series. Lower is better.
function cnRankMonths(tag){
  const g=state.cnrank&&state.cnrank.games&&state.cnrank.games[tag]; if(!g) return {};
  const bst=(state.cnrank.best&&state.cnrank.best[tag])||{};
  const bm={}; for(const dt in g){ const r=bst[dt]!=null?Math.min(bst[dt],g[dt]):g[dt]; if(r==null) continue; const ym=dt.slice(0,7);
    bm[ym]=bm[ym]==null?r:Math.min(bm[ym],r); }
  return bm;
}
// {ym -> {gi, st, cn}} percentiles (0-100), plus the raw values for the tooltip.
//
// Every source is ranked inside the SAME era, not inside its own full history. Ranking
// each source over whatever span it happens to cover produced a systematic illusion:
// game-i and ST reach back to a game's launch peak while the CN 流水 pool starts Nov
// 2023, so recent months looked strong in CN and weak in the other two on every single
// row. Splitting all three at the CN metric boundary makes each era a like-for-like
// window -- and it is the comparison you actually want anyway, since "was this a good
// month" is a question about neighbouring months, not about 2020.
function sourceAgreement(tag){
  tag = tag || state.tag;
  const gi = state.data.monthly || {}, bm = state.monthly || {};
  const giM = {};
  for(const ym of new Set([...Object.keys(gi), ...Object.keys(bm)])){
    const v = gi[ym]!=null ? gi[ym] : ((bm[ym] && bm[ym].ours) || 0);
    if(v>0) giM[ym]=v;
  }
  const stM = {}; const st = extGameMonths(tag);
  for(const ym in st) if(st[ym].rev>0) stM[ym]=st[ym].rev;
  const qmM = {}; const qg = state.qimai && state.qimai.games && state.qimai.games[tag];
  if(qg) for(const ym in qg.monthly){ const v=qg.monthly[ym].qtot; if(v>0) qmM[ym]=v; }
  const cnRaw = cnGameMonths(tag), cnM = {}, cnMetric = {};
  for(const ym in cnRaw){ const r=cnRaw[ym], mid=cnMid(r);
    if(mid>0){ cnM[ym]=mid; cnMetric[ym]=r.metric||"?"; } }
  // Two extra RANK bases: game-i's JP store rank and the China iOS store rank. Both are
  // store positions (lower = better), not revenue, so a month is scored on its rank the same
  // way — percentile within its own history — after negating so a better (lower) rank reads
  // as a higher percentile. They add a cross-check independent of any revenue estimate.
  const jrM = jpRankMonths(), crM = cnRankMonths(tag);

  // Era = the CN metric label for that month, carried across all three sources. With no
  // CN coverage there is a single era and this collapses to a plain whole-history rank.
  const cnMonths = Object.keys(cnM).sort();
  const boundaries = [];
  for(let i=1;i<cnMonths.length;i++)
    if(cnMetric[cnMonths[i]]!==cnMetric[cnMonths[i-1]]) boundaries.push(cnMonths[i]);
  const eraOf = ym => {
    if(!cnMonths.length) return "all";
    let e = cnMetric[cnMonths[0]];
    for(const b of boundaries) if(ym>=b) e = cnMetric[b];
    return e;
  };

  const months = [...new Set([...Object.keys(giM), ...Object.keys(stM), ...Object.keys(cnM),
    ...Object.keys(qmM), ...Object.keys(jrM), ...Object.keys(crM)])].sort();
  const pools = {};   // era -> {gi:[], qm:[], st:[], cn:[], jr:[], cr:[]}  (jr/cr hold -rank)
  for(const ym of months){
    const e = eraOf(ym), P = pools[e] || (pools[e]={gi:[],qm:[],st:[],cn:[],jr:[],cr:[]});
    if(giM[ym]!=null) P.gi.push(giM[ym]);
    if(qmM[ym]!=null) P.qm.push(qmM[ym]);
    if(stM[ym]!=null) P.st.push(stM[ym]);
    if(cnM[ym]!=null) P.cn.push(cnM[ym]);
    if(jrM[ym]!=null) P.jr.push(-jrM[ym]);
    if(crM[ym]!=null) P.cr.push(-crM[ym]);
  }

  const rows = months.map(ym=>{
    const e = eraOf(ym), P = pools[e];
    const g = giM[ym]!=null ? pctRank(giM[ym], P.gi) : null;
    const q = qmM[ym]!=null ? pctRank(qmM[ym], P.qm) : null;
    const t = stM[ym]!=null ? pctRank(stM[ym], P.st) : null;
    const c = cnM[ym]!=null ? pctRank(cnM[ym], P.cn) : null;
    const jr = jrM[ym]!=null ? pctRank(-jrM[ym], P.jr) : null;
    const cr = crM[ym]!=null ? pctRank(-crM[ym], P.cr) : null;
    const have = [g,q,t,c,jr,cr].filter(v=>v!=null);
    const spread = have.length>1 ? Math.max(...have)-Math.min(...have) : null;
    return {ym, key:ym, gi:g, qm:q, st:t, cn:c, jr, cr, spread, era:e,
            giRaw:giM[ym], qmRaw:qmM[ym], stRaw:stM[ym], cnRaw:cnRaw[ym], cnMetric:cnMetric[ym],
            jrRaw:jrM[ym], crRaw:crM[ym], n:have.length};
  });
  const eraInfo = Object.entries(pools).map(([e,P])=>({era:e,
    months:Math.max(P.gi.length,P.qm.length,P.st.length,P.cn.length,P.jr.length,P.cr.length)}));
  return {rows, eras:eraInfo};
}
// Spearman: correlate two sources on their percentile ranks over the months both cover.
function spearman(rows, a, b){
  const pairs = rows.filter(r=>r[a]!=null && r[b]!=null);
  if(pairs.length<4) return null;
  const rank = key => { const sorted=[...pairs].sort((x,y)=>x[key]-y[key]);
    const m=new Map(); sorted.forEach((r,i)=>m.set(r.key,i+1)); return m; };
  const ra=rank(a), rb=rank(b), n=pairs.length;
  let d2=0; for(const r of pairs){ const d=ra.get(r.key)-rb.get(r.key); d2+=d*d; }
  return {rho: 1 - (6*d2)/(n*(n*n-1)), n};
}
// Plain-language verdict for one month.
//
// Averaging the sources and reporting one spread was too blunt. Oct 2024 (game-i 73,
// ST 57, CN 44) came back as "middling · all 3 close" -- but 73 against 44 is a 29-point
// gap, and the mean buried the fact that one source called it high while another called
// it average. What the reader actually wants is WHICH sources cluster and what each
// cluster says, so that is what this computes: sort the sources, look for a real break
// between them, and describe the groups either side of it.
const AGREE_BAND = 15;   // within this, the sources genuinely track each other
const CLOSE_BAND = 24;   // beyond this they are not "close" by any useful definition
const SPLIT_GAP  = 18;   // a break at least this wide can define two groups
const SPLIT_RATIO= 1.5;  // ...and it must dominate the next-largest break

// Five bands, not three: with only strong/middling/weak, 33 and 65 both read "middling"
// and naming the extremes told the reader nothing.
function levelWord(p){
  return p>=80 ? "very high" : p>=65 ? "high" : p>=36 ? "average" : p>=21 ? "low" : "very low";
}
const SHORT={gi:"GI", qm:"QM", st:"ST", cn:"GL", jr:"JR", cr:"CR"};
const FULL={gi:"game-i", qm:"Qimai", st:"Sensor Tower", cn:"Global", jr:"JP rank", cr:"CN rank"};
const AG_SRC=["gi","qm","st","cn","jr","cr"];

function agreementVerdict(r, unit){
  unit = unit || "month";
  const have=AG_SRC.filter(k=>r[k]!=null);
  const allWord = have.length>=3 ? "all "+have.length : "both";
  if(have.length<2) return {cls:"solo", label:"only "+SHORT[have[0]],
    why:`Only ${FULL[have[0]]} covers this ${unit}, so there is nothing to cross-check against.`};

  const sorted=[...have].sort((a,b)=>r[a]-r[b]);
  const detail=have.map(k=>`${FULL[k]} ${r[k]}`).join(" · ");
  const spread=r[sorted[sorted.length-1]]-r[sorted[0]];

  // everyone within the tight band: one group, report its level
  if(spread<=AGREE_BAND){
    const mean=have.reduce((a,k)=>a+r[k],0)/have.length;
    const lvl=levelWord(mean);
    return {cls:`agree ${mean>=65?"hi":mean<=35?"lo":"mid"}`,
      label:`${lvl} · ${allWord} agree`,
      why:`${detail}. All within ${spread} points — the sources tell the same story, and at ${Math.round(mean)} that story is "${lvl}".`};
  }

  // look for a single dominant break that splits the sources into two groups
  const gaps=[]; for(let i=1;i<sorted.length;i++) gaps.push({at:i, g:r[sorted[i]]-r[sorted[i-1]]});
  gaps.sort((x,y)=>y.g-x.g);
  const top=gaps[0], next=gaps[1];
  const canSplit = top.g>=SPLIT_GAP && (!next || top.g >= next.g*SPLIT_RATIO);

  if(canSplit){
    const lowKeys=sorted.slice(0,top.at), hiKeys=sorted.slice(top.at);
    const mean=ks=>ks.reduce((a,k)=>a+r[k],0)/ks.length;
    const big = lowKeys.length>=hiKeys.length ? lowKeys : hiKeys;
    const small = big===lowKeys ? hiKeys : lowKeys;
    const bigLvl=levelWord(mean(big)), smallLvl=levelWord(mean(small));
    const smallHigher = mean(small)>mean(big);
    return {cls:"split "+(smallHigher?"hi":"lo"),
      label:`${big.map(k=>SHORT[k]).join("+")} ${bigLvl} · ${small.map(k=>SHORT[k]).join("+")} ${smallLvl}`,
      why:`${detail}. ${big.map(k=>FULL[k]).join(" and ")} agree at "${bigLvl}", while ${small.map(k=>FULL[k]).join(" and ")} sits ${Math.round(top.g)} points ${smallHigher?"above":"below"} them at "${smallLvl}" — a ${smallHigher?"higher":"lower"} reading only that source gives.`};
  }

  // no clean grouping: spread out with no single outlier, or merely loose
  if(spread<=CLOSE_BAND){
    const mean=have.reduce((a,k)=>a+r[k],0)/have.length;
    const lvl=levelWord(mean);
    return {cls:`agree ${mean>=65?"hi":mean<=35?"lo":"mid"} loose`,
      label:`${lvl} · ${allWord} close`,
      why:`${detail}. They span ${spread} points — past the ${AGREE_BAND}-point agreement band but still under ${CLOSE_BAND}, so they broadly track without matching.`};
  }
  const lo=sorted[0], hi=sorted[sorted.length-1];
  return {cls:"nocon",
    label:`${SHORT[hi]} ${levelWord(r[hi])} · ${SHORT[lo]} ${levelWord(r[lo])}`,
    why:`${detail}. They span ${spread} points with no clean grouping — ${FULL[hi]} reads "${levelWord(r[hi])}" and ${FULL[lo]} reads "${levelWord(r[lo])}", so this ${unit}'s success depends entirely on which source you ask.`};
}

// ---- per-BANNER agreement -------------------------------------------------------
// The month view asks "was this a strong MONTH for the game, and do the sources agree?".
// This asks the same of each BANNER: score every banner against the game's OTHER banners
// on each source (its percentile in the banner pool), so a banner at 90 on game-i is one
// of the game's best JP earners. Do the revenue AND rank sources agree it was a hit? No era
// split — a banner is one event, compared to the whole catalogue.
function bannerAgreement(tag){
  tag = tag || state.tag;
  const bans=(state.data.banners||[]).filter(b=>!b._synthetic && !b.pending);
  bans.forEach(b=>{ if(b._i==null) b._i=state.data.banners.indexOf(b); });
  const raw=bans.map(b=>{
    const gi = b.rev>0 ? b.rev : null;
    const q=bannerQimai(b); const qm = q.hasData && q.total>0 ? q.total : null;
    const s=bannerST(b);    const st = s.hasData ? s.total : null;
    const c=bannerCN(b);    const cnHi=c.hi==null?c.lo:c.hi;
    const cn = c.hasData ? (c.lo+cnHi)/2 : null;
    const js=jpOwn(b).filter(x=>x!=null); const jr = js.length ? Math.min(...js) : null;
    const cr0=cnRunSeries(b); const crs=cr0?cr0.map(x=>x.rank).filter(x=>x!=null):[];
    const cr = crs.length?Math.min(...crs):null;
    return {b, gi, qm, st, cn, cnRaw:(c.hasData?{lo:c.lo,hi:cnHi,metric:(c.mixed?"":"")}:null), jr, cr};
  });
  const pool=k=>raw.map(r=>r[k]).filter(v=>v!=null);
  const pGi=pool("gi"), pQm=pool("qm"), pSt=pool("st"), pCn=pool("cn");
  const pJr=pool("jr").map(v=>-v), pCr=pool("cr").map(v=>-v);
  const rows=raw.map(r=>{
    const gi=r.gi!=null?pctRank(r.gi,pGi):null, qm=r.qm!=null?pctRank(r.qm,pQm):null;
    const st=r.st!=null?pctRank(r.st,pSt):null, cn=r.cn!=null?pctRank(r.cn,pCn):null;
    const jr=r.jr!=null?pctRank(-r.jr,pJr):null, cr=r.cr!=null?pctRank(-r.cr,pCr):null;
    const have=[gi,qm,st,cn,jr,cr].filter(v=>v!=null);
    const spread=have.length>1?Math.max(...have)-Math.min(...have):null;
    return {b:r.b, key:String(r.b._i), gi,qm,st,cn,jr,cr, spread,
      giRaw:r.gi, qmRaw:r.qm, stRaw:r.st, cnRaw:r.cnRaw, jrRaw:r.jr, crRaw:r.cr, n:have.length};
  });
  return {rows, eras:[]};
}

function renderAgreement(){
  const banner = state.agreeMode==="banner";
  const unit = banner ? "banner" : "month";
  document.body.dataset.agmode = banner ? "banner" : "month";
  const A = banner ? bannerAgreement(state.tag) : sourceAgreement(state.tag);
  let rows=A.rows.filter(r=>r.n>=1);
  if(!rows.length){ $("#chart").innerHTML=`<div class="loading">No ${banner?"banner":"monthly"} data to compare for this game.</div>`; return; }
  if(state.periodSort==="ranking") rows=[...rows].sort((a,b)=>(b.spread==null?-1:b.spread)-(a.spread==null?-1:a.spread));
  else rows=[...rows].reverse();                     // newest first by default
  if(state.reverse) rows.reverse();

  const pairDefs=[];   // every source pair, in order
  for(let i=0;i<AG_SRC.length;i++) for(let j=i+1;j<AG_SRC.length;j++){ const a=AG_SRC[i],b=AG_SRC[j];
    pairDefs.push({a,b,lab:`${FULL[a]} ↔ ${FULL[b]}`,key:a+"-"+b}); }
  const pairs=pairDefs.map(p=>({lab:p.lab, key:p.key, r:spearman(A.rows,p.a,p.b)})).filter(x=>x.r);
  const rhoWord=v=>v>=.8?"very close":v>=.6?"broadly similar":v>=.35?"loosely related":v>=0?"barely related":"opposed";
  const corr=pairs.length?`<div class="ag-corr">${pairs.map(p=>{
      const v=p.r.rho, pc=Math.max(0,Math.min(100,(v+1)/2*100));
      return `<div class="ag-corrcard ag-pair-${p.key}" title="Spearman rank correlation over the ${p.r.n} ${unit}s both cover. +1 = they order the ${unit}s identically, 0 = unrelated, -1 = reversed.">
        <span class="ag-corrk">${p.lab}</span>
        <span class="ag-corrv">${v>=0?"+":""}${v.toFixed(2)}</span>
        <div class="ag-corrbar"><span style="width:${pc}%"></span></div>
        <span class="ag-corrn">${rhoWord(v)} · ${p.r.n} shared ${unit}s</span></div>`;}).join("")}</div>`:"";

  const NAME={gi:"game-i", qm:"Qimai", st:"Sensor Tower", cn:"Global", jr:"JP rank", cr:"CN rank"};
  const bar=(k,v,val,tip)=>v==null
    ? `<div class="ag-src ag-${k} ag-na" title="No ${NAME[k]} figure for this ${unit}"><span class="ag-lab">${k.toUpperCase()}</span><div class="ag-track"></div><span class="ag-pct">—</span><span class="ag-val">no data</span></div>`
    : `<div class="ag-src ag-${k}" title="${esc(tip||"")}"><span class="ag-lab">${k.toUpperCase()}</span><div class="ag-track"><span style="width:${v}%"></span></div><span class="ag-pct">${v}</span><span class="ag-val">${val}</span></div>`;

  // small avatar row of the banners that ran in a month (month mode only)
  const moBanners=ym=>{
    const bl=(state.monthly&&state.monthly[ym]&&state.monthly[ym].banners)||[];
    const list=bl.map(x=>state.data.banners[x.i]).filter(b=>b&&!b._synthetic);
    const pend=(pendingByMonth()[ym]||[]);
    for(const p of pend) if(!list.includes(p)) list.push(p);
    if(!list.length) return "";
    const cap=7;
    const av=list.slice(0,cap).map(b=>`<span class="ag-bic" data-i="${b._i}" title="${esc(bLabel(b))}">${b.icons&&b.icons[0]?`<img src="${esc(b.icons[0])}" alt="" referrerpolicy="no-referrer" data-fb="remove">`:monoStr(b.name)}</span>`).join("");
    return `<div class="ag-mobans">${av}${list.length>cap?`<span class="ag-bicmore">+${list.length-cap}</span>`:""}</div>`;
  };

  const bars=r=>{
    const pct = banner ? n=>n==null?"":` — ${n}th percentile of this game's banners`
                       : n=>n==null?"":` — ${n}th percentile of its era`;
    const rk = banner ? "(peak while it ran; lower is better)" : "(peak that month; lower is better)";
    return `<div class="ag-bars">
        ${bar("gi",r.gi, r.giRaw!=null?G(r.giRaw)+cvSub(r.giRaw, banner?jpCloudPart(r.b):giMonthC(r.ym), G):"—", `game-i · Japan mobile${pct(r.gi)}`)}
        ${bar("qm",r.qm, r.qmRaw!=null?fmtUSD(r.qmRaw)+cvSub(r.qmRaw, banner?qmCloud(r.b):cloudIn()?cloudMonth(r.ym):0, fmtUSD):"—", `Qimai · China iPhone${pct(r.qm)}`)}
        ${bar("st",r.st, r.stRaw!=null?fmtUSD(r.stRaw):"—", `Sensor Tower · worldwide mobile${pct(r.st)}`)}
        ${bar("cn",r.cn, r.cnRaw?fmtCNYRange(r.cnRaw.lo,r.cnRaw.hi):"—", `Global ranking · worldwide, all platforms${pct(r.cn)}`)}
        ${bar("jr",r.jr, r.jrRaw!=null?"#"+Math.round(r.jrRaw):"—", `JP store rank · game-i ${rk}${pct(r.jr)}`)}
        ${bar("cr",r.cr, r.crRaw!=null?"#"+Math.round(r.crRaw):"—", `China iOS store rank ${rk}${pct(r.cr)}`)}
      </div>`;
  };

  let list;
  if(banner){
    list=rows.map(r=>{
      const b=r.b, v=agreementVerdict(r,"banner"), en=b.agents&&b.agents.length?b.agents.join(" & "):"";
      const dts=`${fmtDayMs(Date.parse(b.start))} ${b.start.slice(0,4)}`;
      return `<div class="ag-row ag-brow" data-i="${b._i}" style="--av-ring:${barColor(b)}" title="Open ${esc(bLabel(b))}">
        <div class="ag-mo ag-bmo"><span class="ag-bav mcb-av">${avatarHTML(b)}</span><span class="ag-bnm"><b>${esc(bLabel(b))}</b><span class="ag-bsub">${en&&en!==bLabel(b)?esc(en)+" · ":""}${dts}${b.rerun?" · ↻ rerun":""}</span></span></div>
        ${bars(r)}
        <div class="ag-verdict"><span class="ag-chip ${v.cls}" title="${esc(v.why)}">${esc(v.label)}</span></div>
      </div>`;}).join("");
  } else {
    list=rows.map(r=>{
      const v=agreementVerdict(r,"month");
      const lab=`${MONTHS[+r.ym.slice(5,7)-1]} ${r.ym.slice(0,4)}`;
      return `<div class="ag-row" data-period="month" data-key="${r.ym}" title="Open ${esc(lab)}">
        <div class="ag-mo">${lab}${r.cnMetric&&r.cnMetric!=="?"?`<span class="ag-era">${esc(r.cnMetric)}</span>`:""}${moBanners(r.ym)}</div>
        ${bars(r)}
        <div class="ag-verdict"><span class="ag-chip ${v.cls}" title="${esc(v.why)}">${esc(v.label)}</span></div>
      </div>`;}).join("");
  }

  const eraTxt=A.eras.map(e=>`${e.era==="all"?"whole history":e.era} (${e.months} months)`).join(", ");
  const intro = banner
   ? `<div class="yr-note"><b>Do the sources agree this was a strong banner?</b> Every banner is scored against <b>this game's other banners</b> on each source: the bars show its percentile in that source's banner pool, so 90 means "one of this game's best banners" for that source whatever the units. The per-banner Qimai/Sensor&nbsp;Tower/Global figures are the same estimates the banner cards use (each is game-i's + Qimai's month share, blended, applied to that source's monthly total and summed over the banner's run); the two <b>rank</b> bars are the banner's <b>peak</b> (best) store place while it ran — an independent, estimate-free cross-check.
    <br><br>A banner where the bars line up is one every source calls the same. A banner where one bar stands apart is the interesting case — a <b>region-specific</b> hit (a Japan-loved character lifts game-i alone) or a <b>platform-specific</b> one (a PC/console push lifts only CN).
    <br><br><b>How each banner is labelled.</b> The chip names <b>which sources cluster</b> and what each says. Levels run <b>very low</b> (0–20), <b>low</b> (21–35), <b>average</b> (36–64), <b>high</b> (65–79), <b>very high</b> (80+). Hover a chip for the exact percentiles and the arithmetic. Percentiles are over the whole banner catalogue — no era split, since a banner is one event.</div>`
   : `<div class="yr-note"><b>These bases measure different things</b> — four are revenue: game-i (<b>Japan mobile</b>, yen), Qimai (<b>China iPhone</b>, dollars), Sensor Tower (<b>worldwide mobile</b>, dollars) and the Global ranking (<b>worldwide all-platform</b>, yuan); two are store <b>rank</b>: game-i's <b>JP top-grossing</b> place and the <b>China iOS</b> place (lower is better). Their raw figures are not comparable and are never added. What <i>is</i> comparable is where each month sits <b>inside its own source's history</b>: the bars show each month's percentile against that source's other months, so 90 means "one of this source's best months" whatever the units — and a strong month should read high on the revenue <i>and</i> the rank bases, so the two ranks are an independent cross-check on the money estimates.
    <br><br>A month where the bars line up is one all the covering sources agree about. A month where one bar stands apart is more interesting — often a <b>region-specific</b> event (a Japan-heavy banner lifts game-i alone) or a <b>platform-specific</b> one (a PC or console push lifts only the Global figure). Each row also lists the <b>banners that ran</b> that month — tap one to open it.
    <br><br><b>How each month is labelled.</b> The chip names <b>which sources cluster</b> and what each cluster says, rather than averaging them into one word. Levels run <b>very low</b> (0–20), <b>low</b> (21–35), <b>average</b> (36–64), <b>high</b> (65–79), <b>very high</b> (80+).
    <ul style="margin:6px 0 0 18px">
      <li><b>“high · all N agree”</b> — every source within 15 points of the others, telling one story.</li>
      <li><b>“average · all N close”</b> — within 24 points: broadly tracking, not matching.</li>
      <li><b>“GI+ST average · CN high”</b> — a real break splits them, so each group is reported with its own level. This is the interesting case: a <b>region-specific</b> month lifts game-i alone, a <b>platform-specific</b> one lifts only CN.</li>
      <li><b>“GI high · CN average”</b> — spread out with no clean grouping, so the two extremes are named. The month's success depends on which source you ask.</li>
    </ul>
    Hover any chip for that month's exact percentiles and the arithmetic behind the label; the two rank bars show the month's <b>peak</b> (best) store rank.
    <br><br><b>Every source is ranked inside the same era</b>${eraTxt?` — ${esc(eraTxt)}`:""}. The CN captions switch from 总收入 to 总流水 at Nov 2023 and the two aren't the same measure, so that boundary splits every source, not just CN. Ranking each source over its own full span instead made every recent month read as strong in CN and weak in the others, purely because game-i and Sensor Tower reach back to the launch peak while the CN 流水 pool starts in 2023.</div>`;
  $("#chart").innerHTML=intro
    + corr
    + `<div class="ag-head"><div class="ag-mo">${banner?"Banner":"Month"}</div><div class="ag-bars">${banner?"Percentile among this game's banners":"Percentile within each source"}</div><div class="ag-verdict">Agreement</div></div>`
    + `<div class="ag-list">${list}</div>`;
}

// ---- by-month view: game-i's published monthly revenue (月次売上予測) reconciled
// against the banners active that month. Our per-month figure attributes each
// banner's reconstructed daily revenue to the calendar month it fell in, so the
// two should line up closely — a big gap flags a month game-i's banner list is
// behind on (or days with no banner running). ----
function computeMonthly(){
  const byMonth={};
  // NB: this runs before selectGame assigns b._i, but real banners keep their array
  // position as their eventual _i (synthetics are appended after), so capture bi here.
  state.data.banners.forEach((b,bi)=>{
    if(b._synthetic) return;                 // reconciliation uses real banners only
    // A game whose banners this site rebuilds (banners_from "official") ships each banner's
    // month-by-month split under both rules — game-i's (top-200 days only) and Monthly share
    // (every day) — and lists every month the run touched, so a banner that never charted
    // still shows (at ¥0 under game-i's rule) instead of the month reading as banner-less.
    if(b.rev_ym && b.rev_month_ym){
      // follow the rule b.rev itself is on: applyRevMode swaps it (selectGame), Compare's
      // loadCtx doesn't (so _revDaily is unset there and the split stays on game-i's rule)
      const per = (b._revDaily!==undefined && revModeOf(state.data)==="month") ? b.rev_month_ym : b.rev_ym;
      for(const ym in per){ const M=byMonth[ym]||(byMonth[ym]={ours:0,banners:[]});
        M.ours+=per[ym];
        M.banners.push({name:(b.agents&&b.agents.length?b.agents.join(" & "):b.name), rev:per[ym], total:b.rev, i:bi}); }
      return;
    }
    const s=b.rank_series; if(!s||!s.length) return;
    const raw=revShape(b), tot=raw.reduce((a,c)=>a+c,0);
    // Attribute to EVERY month the run touches — not just months it earned in. A
    // banner whose rank sat below game-i's trackable top 200 all month earns ¥0
    // there, but it was still running, so it must show in that month's list (as ¥0)
    // rather than vanish and make a co-running banner look like the month's only one.
    const s0=new Date(b.start+"T00:00:00"), per={};
    raw.forEach((rw,i)=>{ const dt=new Date(s0); dt.setDate(dt.getDate()+i);
      const ym=`${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}`;
      if(!(ym in per)) per[ym]=0;                       // mark the month as run-touched
      if(rw>0 && tot>0) per[ym]+=b.rev*rw/tot; });       // add its share on tracked days
    for(const ym in per){ const M=byMonth[ym]||(byMonth[ym]={ours:0,banners:[]});
      M.ours+=per[ym];
      M.banners.push({name:(b.agents&&b.agents.length?b.agents.join(" & "):b.name), rev:per[ym], total:b.rev, i:bi}); }
  });
  for(const ym in byMonth) byMonth[ym].banners.sort((a,c)=>c.rev-a.rev);
  state.monthly=byMonth;
}
// One banner's contribution inside a month: revenue + extrapolated global, plus a
// detail line (dates · days · below-#200 · shared) and a hatched share indicator.
function bannerContribHTML(x, base, st, ym, cnR){
  const b=state.data.banners[x.i]; if(!b) return "";
  const c=barColor(b), en=b.agents&&b.agents.length?b.agents.join(" & "):"";
  const zero = x.rev < 0.001;
  const share = base>0 ? x.rev/base : 0;                   // share of the month (game-i monthly or reconstruction, whichever is larger)
  const part = x.total && x.rev < x.total-1e-9;
  // Gather each source's figure for this banner-month, then lay them out as an aligned
  // grid of small source cells — measured game-i / Qimai first, extrapolated Sensor Tower
  // / CN after — so the four currencies read as scannable columns instead of a wrapping
  // blob. Only the sources the card actually has get a column, so they stay aligned.
  const cells=[];
  cells.push(zero
    ? {cls:"gi below", k:"game-i", v:"¥0", x:"below Japan iOS #200",
       tip:"Ran this month but stayed below Japan's iOS top 200, which game-i tracks — counted as ~¥0"}
    : {cls:"gi", k:"game-i", v:G(x.rev)+cvSub(x.rev, x.rev*bmCloud(b, ym), G),
       x:(base>0?(share*100).toFixed(0)+"% of mo":"")+(part?` · of ${G(x.total)}`:""), tip:""});
  const qg=state.qimai&&state.qimai.games&&state.qimai.games[state.tag];
  if(qg){
    const qe=qg.banners&&qg.banners[x.i];
    if(qe){ const qmm=(qe.monthly&&qe.monthly[ym])||0;
      const qbase=(qimaiMonth(ym)||{}).base||0, qpct=qbase>0?Math.round(qmm/qbase*100):0;
      cells.push({cls:"qm", k:"Qimai", v:qmm>0?fmtUSD(qmm)+cvSub(qmm, qmBannerMonthC(x.i, ym), fmtUSD):"$0", x:qmm>0?qpct+"% of mo":"China&nbsp;iOS",
        tip:`Qimai's China iPhone gross estimate for this banner in ${ym} — a real per-banner monthly figure`});
    } else cells.push({cls:"qm na", k:"Qimai", v:"—", x:"", tip:"No Qimai China-iPhone data for this banner"});
  }
  // ST & CN use the SAME blended share as the banner modal / month modal — game-i's Japan
  // split and Qimai's China-iPhone split averaged wherever Qimai has data (a ¥0 from game-i
  // still counts, halving the Qimai share), game-i alone when there's no Qimai — so a banner
  // reads ONE value everywhere.
  const giShare=giMonthShare(b, ym, x.rev, base), qmShare=qimaiShare(b, ym), blended=blendShare(giShare, qmShare);
  const bmode=shareMode({giShare, qmShare, share:blended}), bpct=Math.round(blended*100);
  const shareTxt = bmode==="both"
                 ? `game-i ${Math.round(giShare*100)}% + Qimai ${Math.round(qmShare*100)}% → blended ${bpct}%`
                     + (giShare<=0?` (below game-i's #200, so its ¥0 halves the Qimai share)`:"")
                 : `game-i's Japan share ${bpct}%`;
  if(st){ const est=blended*st.rev;
    cells.push({cls:"st", k:"Sensor&nbsp;Tower", v:"≈"+fmtUSD(est), x:"est. combined",
      tip: blended<=0 ? "Below game-i's top 200 in JP and no Qimai China revenue this month — assumed ~0 globally"
        : `Extrapolated: ${shareTxt} of the month, applied to the $${(st.rev/1e6).toFixed(1)}M Sensor Tower combined monthly. No per-banner breakdown exists — an estimate.`});
  }
  if(cnR){ const lo=blended*cnR.lo, hi=blended*(cnR.hi==null?cnR.lo:cnR.hi);
    cells.push({cls:"cn", k:"Global", v:"≈"+fmtCNYRangeC(lo,hi), x:"est. global"+(cnR.metric?" · "+esc(cnR.metric):""),
      tip: blended<=0 ? "Below game-i's top 200 in JP and no Qimai China revenue this month — assumed ~0 globally"
        : `Extrapolated: ${shareTxt} of the month, applied to the month's ${fmtCNYRange(cnR.lo,cnR.hi)} Global total`
          + (cnR.metric?` (${cnR.metric})`:"")
          + `. That total is global and all-platform while both daily sources are mobile, so this is a rough estimate`
          + (cnR.mihoyo?", and miHoYo's 支付中心 channel is excluded from it":"") + "."});
  }
  const valsHTML=`<div class="mcb-vals">`+cells.map(cc=>
    `<span class="mcv ${cc.cls}"${cc.tip?` title="${esc(cc.tip)}"`:""}>`
    +`<span class="mcv-k">${cc.k}</span><b class="mcv-v">${cc.v}</b>`
    +(cc.x?`<span class="mcv-x">${cc.x}</span>`:"")+`</span>`).join("")+`</div>`;
  // detail line: run dates (in this month) · days · below-#200 · shared THIS month
  const [Y,Mo]=(ym||"").split("-").map(Number);
  const dd = Y ? bannerDays(b, Y, Mo) : null;
  const det=[];
  if(dd){ det.push(`<span class="mcb-dates">${fmtDayMs(dd.first)}–${fmtDayMs(dd.last)}</span>`);
    det.push(`${dd.days} day${dd.days!==1?"s":""}`);
    if(dd.shared>0) det.push(`<span class="mcb-shr" title="Ran alongside ${esc(dd.withList.map(w=>w.name).join(", "))} on ${dd.shared} of its ${dd.days} days this month">▨ shared ${dd.shared}/${dd.days}d</span>`); }
  { const bl=Y?belowLine(b, dd, Y, Mo, "mcb-below"):""; if(bl) det.push(bl); }
  const detLine = det.length?`<div class="mcb-det">${det.join(" · ")}</div>`:"";
  return `<div class="mcb mcb-n${cells.length}" data-i="${x.i}" style="--av-ring:${c}">
    <div class="mcb-av">${avatarHTML(b)}</div>
    <div class="mcb-meta">
      <div class="mcb-nm"><b>${esc(bLabel(b))}</b>${en&&en!==bLabel(b)?`<span class="mcb-en">${esc(en)}</span>`:""}${b&&b.rerun?`<span class="rr">↻</span>`:""}</div>
      ${valsHTML}
      ${detLine}
    </div></div>`;
}
// A pending banner's row in a by-Month card: icon + name + "not on game-i yet" (no revenue).
function pendContribHTML(b){
  const en=b.agents&&b.agents.length?b.agents.join(" & "):"";
  return `<div class="mcb pendmcb" data-i="${b._i}" style="--av-ring:${barColor(b)}">
    <div class="mcb-av">${avatarHTML(b)}</div>
    <div class="mcb-meta">
      <div class="mcb-nm"><b>${esc(bLabel(b))}</b>${en&&en!==bLabel(b)?`<span class="mcb-en">${esc(en)}</span>`:""}</div>
      <div class="mcb-vals"><span class="mcb-pend" title="This banner isn't in game-i's data yet, so there's no daily revenue estimate — it'll fill in once game-i lists it.">not on game-i yet</span></div>
      <div class="mcb-det"><span class="mcb-dates">${fmtDayMs(Date.parse(b.start))}–${fmtDayMs(Date.parse(b.end))}</span></div>
    </div></div>`;
}
// Compact month-concurrency summary for the card (only when banners actually overlap).
function overlapCardHTML(bans, Y, Mo){
  const real=bans.filter(b=>b&&b.rank_series&&b.rank_series.length);
  if(real.length<2) return "";
  const ov=monthOverlap(real, Y, Mo);
  if(!ov.shared.length) return "";
  const nm=b=>esc(b.agents&&b.agents.length?b.agents.join(" & "):b.name);
  const chips=[...ov.solo.map(x=>({t:nm(x.b)+" alone", d:x.days, shr:false})),
               ...ov.shared.map(x=>({t:x.bs.map(nm).join(" + ")+" together", d:x.days, shr:true}))]
    .sort((a,b)=>b.d-a.d);
  const shown=chips.slice(0,6).map(c=>`<span class="mc-ovc${c.shr?" shr":""}">${c.t} <b>${c.d}d</b></span>`).join("");
  const more=chips.length>6?`<span class="mc-ovc more">+${chips.length-6}</span>`:"";
  return `<div class="mc-ov"><span class="mc-ov-h">▨ How the banners overlapped</span><div class="mc-ovc-row">${shown}${more}</div></div>`;
}
// pending banners (not on game-i) grouped by each calendar month they touch, so the
// by-Month view lists them even where game-i has no data for the month yet.
function pendingByMonth(){
  const by={};
  for(const b of state.data.banners){
    if(!b.pending) continue;
    for(const ym of new Set([String(b.start).slice(0,7), String(b.end).slice(0,7)]))
      (by[ym]=by[ym]||[]).push(b);
  }
  return by;
}
function renderMonthly(){
  const gi=state.data.monthly||{}, bm=state.monthly||{}, pend=pendingByMonth();
  const months=[...new Set([...Object.keys(gi),...Object.keys(bm),...Object.keys(pend)])].sort();
  if(!months.length){ $("#chart").innerHTML=`<div class="loading">No monthly data for this game.</div>`; return; }
  const allYears=[...new Set(months.map(m=>m.slice(0,4)))].sort().reverse();
  if(state.monthYear!=="all" && !allYears.includes(state.monthYear)) state.monthYear="all";  // reset on game switch
  // year filter now lives in the controls bar (#bYears), to the right of the Sort dropdown
  const yBtns=`<button data-my="all"${state.monthYear==="all"?' class="on"':''}>All</button>`
    + allYears.map(y=>`<button data-my="${y}"${state.monthYear===y?' class="on"':''}>${y}</button>`).join("");
  if($("#bYears")) $("#bYears").innerHTML=yBtns;
  const mval=ym=>{ const v=gi[ym]; return v!=null?v:((bm[ym]&&bm[ym].ours)||0); };
  const stM=ym=>(extMonth(ym)||{}).rev||0;
  const cnM=ym=>cnMid(cnMonth(ym));
  const qmM=ym=>{ const m=qimaiMonth(ym); return m?m.qtot:0; };
  const boM=ym=>jpUSD(mval(ym))+qmM(ym);
  const val = state.dataSource==="st" ? stM : state.dataSource==="cn" ? cnM : state.dataSource==="qimai" ? qmM : state.dataSource==="both" ? boM : mval;   // Ranking sorts by the toggled data source
  let order = state.periodSort==="ranking" ? [...months].sort((a,b)=>val(b)-val(a)) : [...months].reverse();
  if(state.reverse) order.reverse();
  if(state.monthYear!=="all") order=order.filter(ym=>ym.slice(0,4)===state.monthYear);
  if(searching()) order=order.filter(ym=>((bm[ym]&&bm[ym].banners)||[]).some(x=>searchMatch(state.data.banners[x.i])));
  if(searching() && !order.length){ $("#chart").innerHTML=noResultsHTML(); return; }
  let dtot=0,dnul=0;
  state.data.banners.forEach(b=>{const s=b.rank_series||[]; dtot+=s.length; dnul+=s.filter(x=>x==null).length;});
  // a rebuilt (official-source) game carries the Daily / Monthly share toggle, whose note
  // already explains the below-#200 gap, so this warning would only repeat it
  const lowRank = dtot && dnul/dtot>=0.15 && state.data.banners_from!=="official";
  const hasST = Object.keys(extGameMonths(state.tag)).length>0;
  let html=`<div class="yr-note">Each month shows the source estimates side by side: game-i's published <b>monthly total</b> (月次売上予測), the total we <b>reconstruct from daily ranks</b>, the <b>Qimai</b> China-iPhone total, the <b>Global</b> all-platform figure, and`
    + (hasST?` the <b>Sensor Tower</b> combined figure (from gacharevenue's published monthly reports). <b>*</b> marks approximate values (region-summed older reports, or a month the report itself calls rough).`:` (no Sensor Tower coverage for this game).`)
    + ` The bar splits the month among the banners that ran; each banner lists its game-i share and an <b>extrapolated combined</b> figure (its blended game-i + Qimai share applied to the Sensor Tower total — a rough estimate, since no per-banner breakdown exists).</div>`
    + `<div class="mo-hint">Tap or hover any character for its daily-rank detail; each card shows the full monthly breakdown, run dates &amp; below-#200 days, and how the banners overlapped.</div>`;
  if(lowRank){
    // Both columns are game-i's: "from daily ranks" is its banner figures placed on the days
    // they grew (game-i adds nothing to a banner on a day below #200), "game-i monthly" its
    // 月次売上予測, which since 2021 also counts the days below #200 ("virtual top 1000").
    // Name this game's own widest gaps, finished months only.
    const curYm=new Date().toISOString().slice(0,7);
    const gaps=Object.keys(bm).filter(ym=>gi[ym]>0 && ym<curYm).map(ym=>({ym, p:((bm[ym].ours||0)-gi[ym])/gi[ym]*100}));
    const lo=gaps.length?gaps.reduce((a,c)=>c.p<a.p?c:a):null, hi=gaps.length?gaps.reduce((a,c)=>c.p>a.p?c:a):null;
    const mname=ym=>`${MONTHS[+ym.slice(5,7)-1]} ${ym.slice(0,4)}`, pct=p=>`${p>=0?"+":""}${p.toFixed(0)}%`;
    html+=`<div class="mo-warn">⚠ <b>${Math.round(dnul/dtot*100)}% of ${esc(state.data.name)}'s banner days were below Japan's iOS top&nbsp;200.</b> `
      + `On those days game-i adds nothing to the banner that's running, while its <b>monthly total</b> (月次売上予測) still counts them — since 2021 it's built from a "virtual top 1000" that fills in the places below #200. `
      + `The two also value a day on the chart differently, so <b>from daily ranks</b> (game-i's banner figures, placed on the days they grew) and <b>game-i monthly</b> don't line up month by month`
      + (lo&&hi&&lo.p<-5&&hi.p>5 ? ` — here from <b>${pct(lo.p)}</b> in ${mname(lo.ym)} to <b>${pct(hi.p)}</b> in ${mname(hi.ym)}`
        : lo&&lo.p<-5 ? ` — down to <b>${pct(lo.p)}</b> in ${mname(lo.ym)}` : hi&&hi.p>5 ? ` — up to <b>${pct(hi.p)}</b> in ${mname(hi.ym)}` : "")
      + `. Both are game-i's own numbers; each answers a different question. <button class="infolink grwhylink" type="button">More in How these numbers work ›</button></div>`;
  }
  const lead=cnLead(state.tag);
  if(lead) html+=`<div class="mo-warn">⚠ <b>${esc(state.data.name)}'s China server runs ${lead} days ahead of the global/JP schedule.</b> Each banner really earned this <b>Qimai · China iPhone</b> revenue ~${lead} days before its game-i window, but here it's <b>mapped to the matching global month</b> so it lines up with the game-i, Sensor&nbsp;Tower and CN¥ columns and the split still sums to the month. Open a banner's <b>Qimai</b> tab to see its true China dates.</div>`;
  { const sc=cnSchedule(); if(sc) html+=`<div class="mo-warn">⚠ <b>${esc(state.data.name)}'s China edition ran its own banner order until ${esc(per(sc.sync))}</b> (it opened with ${esc(cnScheduleOrder())}), then matched the global calendar. Each of those China runs' <b>Qimai · China iPhone</b> revenue is <b>mapped to that banner's global month</b> so it lines up with the game-i, Sensor&nbsp;Tower and CN¥ columns. Open a banner's <b>Qimai</b> tab for its real China dates.</div>`; }
  let curY=null;
  order.forEach(ym=>{
    const y=ym.slice(0,4), mo=+ym.slice(5,7);
    if(state.periodSort==="timeline" && y!==curY){ curY=y; html+=`<div class="yhead">${y}</div>`; }
    const g=gi[ym], o=(bm[ym]&&bm[ym].ours)||0, bl=(bm[ym]&&bm[ym].banners)||[];
    const st=extMonth(ym);
    // composition denominator: normally split the reconstructed banner total exactly
    // (segments sum to 100%). Show an "unlisted revenue" slice ONLY when this month has a
    // synthetic ≈ banner — i.e. game-i's monthly genuinely exceeds its listed banners AND
    // the month has days with no listed banner running (computeUnlisted's test). A bare
    // revenue gap on a fully-covered month is reconstruction / month-split / partial-month
    // noise (e.g. a banner spanning into the ongoing month), not real unattributed revenue.
    const showUnlisted = state.data.banners.some(b=>b._synthetic && b.start.slice(0,7)===ym);
    const base = (showUnlisted && g!=null && g>0) ? g : o;
    // KPI scorecards
    const diff = (g!=null && g>0) ? (o-g)/g*100 : null;
    const kGi = g!=null ? `<div class="mck gi"><span class="mck-k">game-i monthly</span><span class="mck-v">${G(g)}</span>${cvSub(g, giMonthC(ym), G)}<span class="mck-n">月次売上予測${jpCloudSub(ym)}</span></div>` : "";
    // a rebuilt (official-source) game's banner sum follows the Daily / Monthly share toggle:
    // name the rule rather than "from daily ranks", which reads as a mismatch under either
    const offl = state.data.banners_from==="official", shareMode = offl && revModeOf(state.data)==="month";
    const kRe = `<div class="mck re"><span class="mck-k">${offl?(shareMode?"banners · monthly share":"banners · game-i rule"):"from daily ranks"}</span><span class="mck-v">${G(o)}</span>${cvSub(o, oursCloud(ym), G)}`
      + `<span class="mck-n">${shareMode?"every day counted":offl?`top-200 days only${diff!=null?` · ${diff>=0?"+":""}${diff.toFixed(0)}%`:""}`:diff!=null?`${diff>=0?"+":""}${diff.toFixed(0)}% vs game-i`:"reconstruction"}</span></div>`;
    const stApprox = st && st.method==="reported_approx";
    const stSub = st ? st.rough ? `<span class="usonly-tag" title="${esc((stMonthNote(ym)||{}).text||"")}">rough estimate</span>` : (st.usonly ? `<span class="usonly-tag" title="Global (US) only — no China figure available for this month, so it's undercounted">global only</span>` : (st.method==="reported"||st.method==="reported_approx" ? "combined · reported" : "combined · reconstructed")) : "";
    const kSt = st ? `<div class="mck st${st.usonly?" usonly":""}"><span class="mck-k">Sensor Tower${stApprox?" *":""}</span><span class="mck-v">${fmtUSD(st.rev)}</span><span class="mck-n">${stSub}</span></div>` : "";
    // Qimai scorecard: China iPhone gross for the month (daily source, summed)
    const qmR = qimaiMonth(ym);
    const kQm = qmR ? `<div class="mck qm"><span class="mck-k">Qimai · CN iPhone</span><span class="mck-v">${fmtUSD(qmR.qtot)}</span>${cvSub(qmR.qtot, cloudIn()?cloudMonth(ym):0, fmtUSD)}<span class="mck-n">China iOS · gross${cloudSub(cloudMonth(ym))}</span></div>` : "";
    // CN scorecard: the published monthly figure, its on-screen metric, and a note when
    // the value is a range because miHoYo's 支付中心 channel is excluded.
    const cnR = cnMonth(ym);
    const cnSubTxt = cnR ? (cnR.mihoyo ? "global · 支付中心 excluded" : "global · all platforms") : "";
    // a month inside the game's CN run that the ranking video left it out of (Stella Sora,
    // Mar–May 2026: the countdown skips it) says so, rather than the card silently vanishing
    const cnKeys=Object.keys(cnGameMonths()).sort();
    const cnGap = !cnR && cnKeys.length && ym>cnKeys[0] && ym<cnKeys[cnKeys.length-1];
    const kCn = cnR ? `<div class="mck cn"><span class="mck-k">Global ranking${cnR.metric?` · ${esc(cnR.metric)}`:""}${cnR.inferred?" *":""}</span>`
      + `<span class="mck-v">${fmtCNYRange(cnR.lo,cnR.hi)}</span><span class="mck-n">${cnSubTxt}</span></div>`
      : cnGap ? `<div class="mck cn na" title="The monthly Global ranking video for this month doesn't include ${esc(state.data.name)} — its countdown skips it, so there is no Global figure to show"><span class="mck-k">Global ranking</span><span class="mck-v">—</span><span class="mck-n">not in that month's ranking</span></div>` : "";
    // composition bar: each banner's BLENDED share of the month — game-i's JP split and
    // Qimai's China split via the same blendShare the ST/CN cells use — so a banner that
    // sat below game-i's #200 (¥0 there) but still earned in China gets a segment too.
    // Shares are normalised to the bar because a blend of two sources needn't sum to 1.
    const segs = bl.map(x=>({x, share: blendShare(giMonthShare(state.data.banners[x.i], ym, x.rev, base), qimaiShare(state.data.banners[x.i], ym))}))
      .filter(s=>s.share>0.0005);
    let sumShare = segs.reduce((a,s)=>a+s.share,0);
    const scale = sumShare>1 ? 1/sumShare : 1;
    const unlisted = showUnlisted ? Math.max(0, 1-sumShare) : 0;
    const barSegs = segs.map(s=>{ const b=state.data.banners[s.x.i];
      const dd=bannerDays(b, +y, mo), shrFrac = dd&&dd.days ? dd.shared/dd.days : 0;   // sharing WITHIN this month
      const hatch = shrFrac>0 ? `<span class="mcs-shr" style="width:${Math.min(100,Math.round(shrFrac*100))}%"></span>`:"";
      const pct = s.share*scale*100;
      return `<div class="mcs" style="width:${pct.toFixed(2)}%;background:${barColor(b)}" title="${esc(s.x.name)} · ${Math.round(pct)}% of month (blended game-i + Qimai)${shrFrac>0?` · shared ${dd.shared}/${dd.days}d this month`:""}">${hatch}</div>`;
    }).join("") + (unlisted>0.01?`<div class="mcs unlisted" style="width:${(unlisted*100).toFixed(2)}%" title="Unlisted revenue (${Math.round(unlisted*100)}%) — game-i's monthly total is higher than its listed banners cover (an event/rate-up game-i hasn't logged, or off-banner sales)"></div>`:"");
    const bar = (base>0 || segs.length) ? `<div class="mc-stack">${barSegs}</div>` : "";
    const pendHTML = (pend[ym]||[]).map(pendContribHTML).join("");
    const contribs = (bl.length || pendHTML)
      ? `<div class="mc-banners">${bl.map(x=>bannerContribHTML(x, base, st, ym, cnR)).join("")}${pendHTML}</div>`
      : `<div class="mc-empty">game-i lists no banner for this month.</div>`;
    const overlap = overlapCardHTML(bl.map(x=>state.data.banners[x.i]), +y, mo);
    // header + composition bar stay pinned to the top (bar spans the full card width);
    // only the banner list (.mc-body) centers vertically when the card is stretched to
    // match a taller row-mate.
    html+=`<div class="mc" data-period="month" data-key="${ym}">
      <div class="mc-hd"><div class="mc-month">${MONTHS[mo-1]||ym} <span class="mc-yr">${y}</span></div>
        <div class="mc-kpis">${kBoth(jpUSD(g!=null?g:o), qmR?qmR.qtot:0, "month", jpUSD(g!=null?giMonthC(ym):oursCloud(ym))+(cloudIn()?cloudMonth(ym):0))}${kGi}${kRe}${kQm}${kSt}${kCn}</div></div>
      ${st?stNoteHTML(ym):""}${bar}<div class="mc-body">${contribs}${overlap}</div></div>`;
  });
  $("#chart").innerHTML=html;
  fitBannerNames($("#chart"));
}
// Shrink a banner name that wrapped to a second line (long JP name + its EN reading) until
// it fits one line, down to a floor — so it reads as one tidy line instead of stacking. The
// parts scale in em from the row's font-size (set in CSS), so one font change moves both.
function fitBannerNames(root){
  (root||document).querySelectorAll(".mcb-nm").forEach(nm=>{
    nm.style.fontSize="";
    const en=nm.querySelector(".mcb-en"); if(en) en.style.display="";   // reset from a prior fit
    const oneLine = () => nm.offsetHeight <= (parseFloat(getComputedStyle(nm).lineHeight)||16)*1.4;
    if(oneLine()) return;                 // already a single line at the base size
    let s=13.5;
    while(s>9.5 && !oneLine()){ s-=0.5; nm.style.fontSize=s+"px"; }
    // still wrapping at the floor (a very long JP+EN name in a narrow card) → drop the
    // secondary EN reading so the primary JP name stays on one line (EN is in the modal).
    if(!oneLine() && en) en.style.display="none";
  });
}

// A year/version summary card: game-i total + Sensor Tower total as KPI scorecards,
// the change vs the previous period, and a magnitude bar. data-period/key wire the
// click-through dialog (banners of that period, ranked).
// the "game-i + Qimai $" scorecard: only while that source is picked, so the cards don't grow a
// fifth figure for everyone
function kBoth(jp, cn, kind, c=0){
  if(state.dataSource!=="both" || !(jp+cn>0)) return "";
  return `<div class="mck bo" title="${esc(`Japan ${fmtUSD(jp)} from game-i + China iPhone ${fmtUSD(cn)} from Qimai. Yen at ${fxLine()}.`)}"><span class="mck-k">Japan + China iPhone</span>`
    + `<span class="mck-v">${fmtUSD(jp+cn)}</span>${cvSub(jp+cn, c, fmtUSD)}<span class="mck-n">game-i + Qimai · US$</span></div>`;
}
// the By Year / By Version headline total: game-i's, or Japan + China iPhone under "game-i + Qimai $"
const headTot = oku => { const c=state.data.banners.reduce((a,b)=>a+jpCloudPart(b),0);
  return state.dataSource==="both" ? cvEq(jpUSD(oku)+qimaiSum(()=>true), jpUSD(c)+(cloudIn()?cloudSum(()=>true):0), fmtUSD) : cvEq(oku, c, G); };
function periodCard(o){
  const chgB = c => c!=null ? ` · <span class="chg ${c>=0?"up":"down"}"${o.lflNote?` title="${esc(o.lflNote)}"`:""}>${c>=0?"▲":"▼"}${Math.abs(c).toFixed(0)}% vs ${esc(o.chgVs)}</span>` : "";
  const giChgHTML = chgB(o.chg), giC=(o.bans||[]).reduce((a,b)=>a+jpCloudPart(b),0);
  const kGi=`<div class="mck"><span class="mck-k">game-i total</span><span class="mck-v">${G(o.rev)}</span>${cvSub(o.rev, giC, G)}`
    +`<span class="mck-n">${o.cnt} banner${o.cnt!==1?"s":""} · ${o.pct.toFixed(0)}% of all-time${giChgHTML}</span></div>`;
  const stChgHTML = o.st ? chgB(o.stChg) : "";
  const kSt=o.st?`<div class="mck st"><span class="mck-k">Sensor Tower${o.st.hasApprox?" *":""}</span><span class="mck-v">${fmtUSD(o.st.rev)}</span>`
    +`<span class="mck-n">${o.st.months} mo${o.st.hasApprox?" · approx":""}${stChgHTML}</span></div>`
    :`<div class="mck ghost"><span class="mck-k">Sensor Tower</span><span class="mck-v">—</span><span class="mck-n">no coverage</span></div>`;
  const kQm=o.qm?`<div class="mck qm"><span class="mck-k">Qimai · CN iPhone</span><span class="mck-v">${fmtUSD(o.qm.rev)}</span>${cvSub(o.qm.rev, cloudIn()?o.cloud:0, fmtUSD)}`
    +`<span class="mck-n">${o.qm.months} mo · China iOS${cloudSub(o.cloud)}${chgB(o.qmChg)}</span></div>`:"";
  // Global ranking (the monthly 收入/流水 video): a range summed month by month; its change reads
  // midpoint to midpoint. A span crossing the 收入→流水 switch adds net to gross, so it says so.
  const kCn=o.cn?`<div class="mck cn"><span class="mck-k">Global ranking${o.cn.mixed?" *":""}</span><span class="mck-v" title="${esc(fmtCNYRange(o.cn.lo,o.cn.hi))}">${fmtCNYRangeC(o.cn.lo,o.cn.hi)}</span>`
    +`<span class="mck-n"${o.cn.mixed?` title="Sums months before and after the ranking switched from 总收入 (net) to 总流水 (gross), so it mixes the two"`:""}>${o.cn.months} mo${o.cn.mixed?" · mixed 收入/流水":" · all platforms"}${chgB(o.cnChg)}</span></div>`:"";
  // magnitude bar (width = size vs the biggest period) whose fill is split into one
  // colored segment per banner — the same composition read as a by-Month card, so the
  // bar shows both how big the period was and which banners made it up.
  const bans=(o.bans||[]).filter(b=>b.rev>0.0005 && !b._synthetic);
  const realSum=bans.reduce((a,b)=>a+b.rev,0);
  const unlistedFrac = o.rev>0 ? Math.max(0,(o.rev-realSum)/o.rev) : 0;   // synthetic / not-attributed remainder
  let seg=bans.map(b=>{ const f=o.rev>0?b.rev/o.rev:0;
    return `<div class="mcs" style="width:${(f*100).toFixed(2)}%;background:${barColor(b)}" title="${esc(bnm(b))} · ${G(b.rev)} · ${(f*100).toFixed(0)}%"></div>`;
  }).join("");
  if(unlistedFrac>0.01) seg+=`<div class="mcs unlisted" style="width:${(unlistedFrac*100).toFixed(2)}%" title="Not attributed to a listed banner (${Math.round(unlistedFrac*100)}%) — ${G(o.rev-realSum)}"></div>`;
  const fill = seg
    ? `<div class="yc-fill comp" style="width:${o.w}%">${seg}</div>`
    : `<div class="yc-fill" style="width:${o.w}%"></div>`;
  const legend = bans.length ? `<div class="yc-legend">${bans.slice(0,6).map(b=>
      `<span class="yc-lg"><span class="yc-lg-dot" style="background:${barColor(b)}"></span>${esc(bnm(b))}</span>`).join("")}${bans.length>6?`<span class="yc-lg muted">+${bans.length-6} more</span>`:""}</div>` : "";
  return `<div class="yc" data-period="${o.kind}" data-key="${esc(String(o.key))}">
    <div class="yc-hd"><div class="yc-label">${esc(o.label)}${o.prog?`<span class="yc-prog">in progress</span>`:""}</div>
      <div class="mc-kpis yc-kpis">${kBoth(jpUSD(o.rev), o.qm?o.qm.rev:0, o.kind, jpUSD(giC)+(cloudIn()?o.cloud||0:0))}${kGi}${kQm}${kSt}${kCn}</div></div>
    <div class="yc-track">${fill}</div>${legend}</div>`;
}
// banner display name (agents joined, else banner name) — shared by cards & bars
function bnm(b){ return b.agents&&b.agents.length?b.agents.join(" & "):b.name; }

// ---- by-year breakdown: revenue per calendar year vs the previous year ----
function renderYearly(){
  const all=state.data.banners;
  const total=all.reduce((a,b)=>a+b.rev,0);
  const byYear={}, cnt={}, bansBy={};
  all.forEach(b=>{ byYear[b.year]=(byYear[b.year]||0)+b.rev; cnt[b.year]=(cnt[b.year]||0)+1;
    (bansBy[b.year]||(bansBy[b.year]=[])).push(b); });
  Object.values(bansBy).forEach(a=>a.sort((x,y)=>y.rev-x.rev));
  const years=Object.keys(byYear).map(Number).sort((a,b)=>a-b);
  const max=Math.max(...years.map(y=>byYear[y]));
  const nowYear=new Date(state.data.updated).getUTCFullYear();
  const stY=y=>(extSum(ym=>ym.slice(0,4)===String(y))||{}).rev||0;
  const cnY=y=>cnMid(cnSum(ym=>ym.slice(0,4)===String(y))||null);
  const qmY=y=>qimaiSum(ym=>ym.slice(0,4)===String(y));
  const vy = state.dataSource==="st" ? stY : state.dataSource==="cn" ? cnY : state.dataSource==="qimai" ? qmY : state.dataSource==="both" ? (y=>jpUSD(byYear[y])+qmY(y)) : (y=>byYear[y]);
  let order = state.periodSort==="ranking" ? [...years].sort((a,b)=>vy(b)-vy(a)) : [...years].sort((a,b)=>b-a);
  if(state.reverse) order.reverse();
  if(searching()){ order=order.filter(y=>(bansBy[y]||[]).some(searchMatch));
    if(!order.length){ $("#chart").innerHTML=noResultsHTML(); return; } }
  const head=`<div class="yr-head"><b>${esc(state.data.name)}</b> — ${headTot(total)} total across ${years.length} year${years.length>1?"s":""}</div>`
    + `<div class="yr-note">Each year shows game-i's tracked total (Japan), Qimai's China iPhone total, the Sensor Tower combined sum and the Global ranking's figure (a range). Each change compares against the year before; the year in progress compares its complete months with the same months of last year. Sensor Tower's older, region-summed months are marked <b>*</b>; the current year is in progress, so the first and latest years are partial. <b>Click a card</b> for that year's banners.</div>`;
  const rows=order.map(y=>{
    const rev=byYear[y], prev=byYear[y-1];
    const yoy = prev!=null ? (rev-prev)/prev*100 : null;
    const stCur=extSum(ym=>ym.slice(0,4)===String(y)), stPrev=extSum(ym=>ym.slice(0,4)===String(y-1));
    // only compare when the previous period has comparable coverage (avoids a full year vs a 1-month stub)
    const stChg = (stCur&&stPrev&&stPrev.rev>0&&stPrev.months>=stCur.months*0.6) ? (stCur.rev-stPrev.rev)/stPrev.rev*100 : null;
    const inY=yy=>ym=>ym.slice(0,4)===String(yy);
    const qmCur=qimaiSpan(inY(y)), cnCur=cnSum(inY(y));
    const yms=yy=>Array.from({length:12},(_,k)=>`${yy}-${String(k+1).padStart(2,"0")}`);
    const L = y===nowYear && byYear[y-1]!=null ? likeForLike(yms(y), yms(y-1), String(y-1), true) : null;
    const c = {chg:yoy, chgVs:String(y-1), stChg, qmChg:spanChg(qmCur, qimaiSpan(inY(y-1))), cnChg:spanChg(cnCur, cnSum(inY(y-1)), cnMid)};
    if(L) Object.assign(c, {chg:L.gi!=null?L.gi:null, chgVs:L.label, stChg:L.st, qmChg:L.qm, cnChg:L.cn,
      lflNote:`The year isn't over, so this compares its complete months with the same months of ${y-1}, not with all of ${y-1}.`});
    return periodCard({label:String(y), prog:y===nowYear, rev, pct: total?rev/total*100:0, cnt:cnt[y],
      ...c, st:stCur, qm:qmCur, cloud:cloudSum(inY(y)), cn:cnCur, w:Math.max(2,rev/max*100), kind:"year", key:y, bans:bansBy[y]});
  }).join("");
  $("#chart").innerHTML=head+rows;
}

// ---- by-Version breakdown: revenue per major game version (1.X, 2.X, …) ----
function renderVersions(){
  const all=state.data.banners;
  const total=all.reduce((a,b)=>a+b.rev,0);
  const byV={}, cnt={}, bansBy={};
  all.forEach(b=>{ const v=versionOf(b)||"?"; byV[v]=(byV[v]||0)+b.rev; cnt[v]=(cnt[v]||0)+1;
    (bansBy[v]||(bansBy[v]=[])).push(b); });
  Object.values(bansBy).forEach(a=>a.sort((x,y)=>y.rev-x.rev));
  const vers=Object.keys(byV).sort();          // "1.X".."9.X" sort correctly (single-digit majors)
  const max=Math.max(...vers.map(v=>byV[v]),0.1);
  const cur=vers[vers.length-1];               // latest version = in progress
  const stV=v=>(extSum(ym=>versionOfYm(ym)===v)||{}).rev||0;
  const cnV=v=>cnMid(cnSum(ym=>versionOfYm(ym)===v)||null);
  const qmV=v=>qimaiSum(ym=>versionOfYm(ym)===v);
  const vv = state.dataSource==="st" ? stV : state.dataSource==="cn" ? cnV : state.dataSource==="qimai" ? qmV : state.dataSource==="both" ? (v=>jpUSD(byV[v])+qmV(v)) : (v=>byV[v]);
  let order = state.periodSort==="ranking" ? [...vers].sort((a,b)=>vv(b)-vv(a)) : [...vers].reverse();
  if(state.reverse) order.reverse();
  if(searching()){ order=order.filter(v=>(bansBy[v]||[]).some(searchMatch));
    if(!order.length){ $("#chart").innerHTML=noResultsHTML(); return; } }
  const head=`<div class="yr-head"><b>${esc(state.data.name)}</b> — ${headTot(total)} across ${vers.length} version${vers.length>1?"s":""}</div>`
    + `<div class="yr-note">Grouped by major game version (1.X = all of v1.x, etc.). Qimai, Sensor Tower and Global ranking months are mapped to versions by date (approximate); each change compares against the version before, and the version still running against the same number of months at the start of the last one. The first and latest versions may be partial. <b>Click a card</b> for that version's banners.</div>`;
  const months=allYms();
  const rows=order.map(v=>{
    const i=vers.indexOf(v), rev=byV[v], prev=i>0?byV[vers[i-1]]:null;
    const chg = prev!=null ? (rev-prev)/prev*100 : null;
    const stCur=extSum(ym=>versionOfYm(ym)===v), stPrev=i>0?extSum(ym=>versionOfYm(ym)===vers[i-1]):null;
    const stChg = (stCur&&stPrev&&stPrev.rev>0&&stPrev.months>=stCur.months*0.6) ? (stCur.rev-stPrev.rev)/stPrev.rev*100 : null;
    const inV=vv=>ym=>versionOfYm(ym)===vv, pv=i>0?vers[i-1]:null;
    const qmCur=qimaiSpan(inV(v)), cnCur=cnSum(inV(v));
    const L = v===cur && pv ? likeForLike(months.filter(inV(v)), months.filter(inV(pv)), pv, false) : null;
    const c = {chg, chgVs:vers[i-1]||"", stChg, qmChg:pv?spanChg(qmCur, qimaiSpan(inV(pv))):null, cnChg:pv?spanChg(cnCur, cnSum(inV(pv)), cnMid):null};
    if(L) Object.assign(c, {chg:L.gi, chgVs:L.label, stChg:L.st, qmChg:L.qm, cnChg:L.cn,
      lflNote:`${v} is still running, so this compares its complete months with the same number of months at the start of ${pv}.`});
    return periodCard({label:v, prog:v===cur, rev, pct: total?rev/total*100:0, cnt:cnt[v],
      ...c, st:stCur, qm:qmCur, cloud:cloudSum(inV(v)), cn:cnCur, w:Math.max(2,rev/max*100), kind:"version", key:v, bans:bansBy[v]});
  }).join("");
  $("#chart").innerHTML=head+rows;
}
function buildTable(){
  state.data.banners.forEach((x,i)=>x._i=i);
  const rows=[...state.data.banners].filter(searchMatch).sort((a,b)=>b.rev-a.rev).map(b=>`<tr data-i="${b._i}" class="clk">
    <td>${b.cum!=null?"#"+b.cum:"—"}</td><td class="l">${esc(b.name)}</td>
    <td class="l" style="color:var(--muted)">${esc((b.agents||[]).join(", "))}</td>
    <td>${cvEq(b.rev, jpCloudPart(b), G)}</td>
    <td class="l" style="color:var(--muted)">${per(b.start)} – ${per(b.end)}</td>
    <td class="l">${b.yrank!=null?`${b.year} · #${b.yrank}/${b.ytot}`:b.year}</td></tr>`).join("");
  $("#tablewrap").innerHTML=`<table><thead><tr><th>Rank</th><th class="l">Banner</th>
    <th class="l">Agent(s)</th><th>Revenue</th><th class="l">Period</th><th class="l">Yr rank</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}
$("#tablewrap").addEventListener("click",e=>{
  const tr=e.target.closest("tr[data-i]"); if(!tr) return;
  openBanner(state.data.banners[+tr.dataset.i]);
});

// ---- tooltip (works over bar rows AND graph dots — both carry data-i) ----
const tip=$("#tip");
function place(el,e){ const pad=15,w=el.offsetWidth,h=el.offsetHeight;
  let x=e.clientX+pad,y=e.clientY+pad;
  if(x+w>innerWidth)x=e.clientX-w-pad; if(y+h>innerHeight)y=e.clientY-h-pad;
  el.style.left=Math.max(6,x)+"px"; el.style.top=Math.max(6,y)+"px"; }
function showTip(b,e){
  if(b._synthetic){
    tip.innerHTML=`<div class="body"><h4><span class="dot" style="background:var(--muted)"></span>${esc(b.name)}</h4>
      <div style="color:var(--muted);font-size:11.5px">${MONTHS[+b.start.slice(5,7)-1]} ${b.year}</div>
      <dl><dt>Est. revenue</dt><dd><b>${cvEq(b.rev, jpCloudPart(b), G)}</b></dd></dl>
      <div class="tiphint" style="color:var(--muted);border-color:var(--border)">game-i's monthly total that no listed banner covers — likely an event game-i hasn't logged</div></div>`;
    tip.hidden=false; place(tip,e); return;
  }
  const en=b.agents&&b.agents.length?b.agents.join(" & "):(b.related||"");
  const art=b.banner_img?`<img class="art"${artPos(esc(b.banner_img))} src="${esc(b.banner_img)}" alt="" referrerpolicy="no-referrer" data-fb="art" data-alt="${esc((b.icons&&b.icons[0])||"")}">`:"";
  const rr=b.rerun?` <span class="rr">↻ rerun</span>`:"";
  const hint=(b.rank_series&&b.rank_series.length)
    ? `<div class="tiphint">▸ Click to see daily rankings during the run</div>` : "";
  const sh=shareFor(b);
  // the figures of the source on screen: Qimai's and game-i + Qimai's in US$, game-i's elsewhere
  const own = state.dataSource==="qimai"||state.dataSource==="both", f = own ? fmtUSD : G, src = own ? state.dataSource : "gamei";
  const v = own ? srcVal(b) : b.rev, vc = cloudAmt(b, src), na = src==="qimai" && !bannerQimai(b).hasData;
  const shRow = sh&&sh.on
    ? `<dt>On its own</dt><dd>${cvEq(sh.soloRev, sh.soloC||0, f)}</dd>`
    + `<dt>While shared</dt><dd>${cvEq(sh.sharedRev, sh.sharedC||0, f)}</dd>` : "";
  let rkAll=[b.cum, b.cumtot], rkYr=[b.yrank, b.ytot];
  if(own && !na){ const L=state.data.banners.filter(x=>!x._synthetic && !x.pending && srcVal(x)>0), at=A=>[A.filter(x=>srcVal(x)>v).length+1, A.length];
    rkAll=at(L); rkYr=at(L.filter(x=>x.year===b.year)); }
  tip.innerHTML=`${art}<div class="body">
    <h4><span class="dot" style="background:${barColor(b)}"></span>${esc(b.name)}${rr}</h4>
    <div style="color:var(--muted);font-size:11.5px">${esc(en)}</div>
    <dl><dt>Period</dt><dd>${per(b.start)} – ${per(b.end)}</dd>
    <dt>Est. revenue</dt><dd><b>${na ? "no Qimai data" : cvEq(v, vc, f)}</b></dd>${na ? "" : `
    <dt>All-time rank</dt><dd>#${rkAll[0]} / ${rkAll[1]}</dd>
    <dt>${b.year} rank</dt><dd>#${rkYr[0]} / ${rkYr[1]}</dd>`}${shRow}</dl>${hint}</div>`;
  tip.hidden=false;
  const pad=15,w=tip.offsetWidth,h=tip.offsetHeight;
  let x=e.clientX+pad,y=e.clientY+pad;
  if(x+w>innerWidth)x=e.clientX-w-pad; if(y+h>innerHeight)y=e.clientY-h-pad;
  tip.style.left=x+"px"; tip.style.top=Math.max(6,y)+"px";
}
$("#chart").addEventListener("pointermove",e=>{
  if(e.pointerType==="touch"){ tip.hidden=true; return; }   // touch: a tap opens the full modal instead of a hover card
  const mo=e.target.closest("[data-mtip]"); if(mo){ showMonthTip(mo.dataset.mtip,e); return; }
  const el=e.target.closest("[data-i]"); if(!el){tip.hidden=true;return;}
  showTip(state.data.banners[+el.dataset.i],e);
});
$("#chart").addEventListener("pointerleave",()=>tip.hidden=true);
$("#bYearsWrap").addEventListener("click",e=>{
  const my=e.target.closest("[data-my]"); if(my){ state.monthYear=my.dataset.my; renderMonthly(); }
});
// header tiles: Highest banner → that banner; Highest month → that month's dialog
$("#tiles").addEventListener("click",e=>{
  const bt=e.target.closest("[data-i]"); if(bt){ openBanner(state.data.banners[+bt.dataset.i]); return; }
  const pe=e.target.closest("[data-period]"); if(pe){ openPeriod(pe.dataset.period, pe.dataset.key); }
});
$("#chart").addEventListener("click",e=>{
  const el=e.target.closest("[data-i]"); if(el){ openBanner(state.data.banners[+el.dataset.i]); return; }
  const pe=e.target.closest("[data-period]"); if(pe){ openPeriod(pe.dataset.period, pe.dataset.key); }
});

// ---- period dialog: every banner of a chosen year / month / version, ranked,
// with per-banner run detail (days, dates, below-#200) and month concurrency ----
const periodModal=$("#periodModal");
const _mn=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
// {days, below, first, last} for a banner's run, optionally restricted to (Y,Mo). Dates are ms.
// Per-banner run stats within (Y,Mo) — or the whole run when Y is null. `shared`
// and `withList` are scoped to the SAME window, so a July view never shows sharing
// that only happened in August (when a later banner released).
function bannerDays(b, Y, Mo){
  const s=b.rank_series; if(!s||!s.length) return null;
  const s0=Date.parse(b.start+"T00:00:00Z"), DAY=864e5, all=state.data.banners;
  let days=0, below=0, belowJp=0, shared=0, first=null, last=null; const withMap=new Map();
  for(let i=0;i<s.length;i++){ const t=s0+i*DAY, d=new Date(t);
    if(b._runs && !runsOn(b,t)) continue;               // skip a split run's paused gap (those days belong to another banner)
    if(Y!=null && !(d.getUTCFullYear()===Y && d.getUTCMonth()===Mo-1)) continue;
    days++; if(s[i]==null){ below++; if(i) belowJp++; }   // below-#200 days = while actually running
    // belowJp skips the run's FIRST day: game-i reads the rank at midnight JST, so a banner that
    // goes live later reads below #200 on its launch day (the methodology notes this)
    const others=all.filter(o=>o!==b && !o._synthetic && o._runs && runsOn(o,t) && !handoff(b,o,t));
    if(others.length){ shared++; others.forEach(o=>withMap.set(o,(withMap.get(o)||0)+1)); }
    if(first==null) first=t; last=t;
  }
  if(!days) return null;
  const withList=[...withMap.entries()].sort((a,c)=>c[1]-a[1])
    .map(([o,dd])=>({name:(o.agents&&o.agents.length?o.agents.join(" & "):o.name), days:dd}));
  return {days,below,belowJp,shared,first,last,withList};
}
const fmtDayMs=t=>{ const d=new Date(t); return `${_mn[d.getUTCMonth()]} ${d.getUTCDate()}`; };
// China iOS days below #200 during a banner's run in month Y-Mo (Qimai's end-of-day rank, on
// days Qimai covered). A China run that leads the global one is counted on the global day it
// matches, so the month is the same one the banner is listed under. null = no China rank data.
function cnBelowDays(b, Y, Mo){
  const run=cnRunSeries(b); if(!run) return null;
  const shift=(cnLead() && !cnWindow(b)) ? cnLead() : 0;
  let days=0, below=0;
  for(const r of run){ if(r.depth==null) continue;
    const d=new Date(r.iso+"T00:00:00Z"); d.setUTCDate(d.getUTCDate()+shift);
    if(Y!=null && !(d.getUTCFullYear()===Y && d.getUTCMonth()===Mo-1)) continue;
    days++; if(r.rank==null || r.rank>200) below++; }
  return days ? {days, below} : null;
}
// "Below #200: Japan iOS 2d · China iOS 0d" — Japan from game-i's ranks, China from Qimai's
function belowLine(b, dd, Y, Mo, cls){
  const cn=cnBelowDays(b, Y, Mo), jp=dd?dd.belowJp:0;
  // only the chart(s) the banner actually fell off — a 0 isn't shown
  const parts=[jp?`Japan iOS ${jp}d`:null, cn&&cn.below?`China iOS ${cn.below}d`:null].filter(Boolean);
  if(!parts.length) return "";
  const tip=`Days of this run${Y?" this month":""} outside the overall top 200 — Japan iOS from game-i's daily rank, launch day not counted (game-i reads the rank at midnight JST, before most banners go live; it adds nothing to a banner on those days)`
    + (cn?`, China iOS from Qimai's end-of-day rank (${cn.days} day${cn.days!==1?"s":""} with China data)`:"; no China rank data for this run");
  return `<span class="${cls}" title="${esc(tip)}">Below #200: ${parts.join(" · ")}</span>`;
}
// Concurrency across a calendar month: solo runs + multi-banner overlaps (by day).
function monthOverlap(bans, Y, Mo){
  const DAY=864e5, last=new Date(Date.UTC(Y,Mo,0)).getUTCDate();
  // each banner's last day with actual data (its rank_series extent) — so an ongoing
  // banner's not-yet-run scheduled days aren't counted as overlap.
  const eff=new Map(bans.map(b=>{ const s=Date.parse(b.start+"T00:00:00Z"), n=(b.rank_series||[]).length;
    return [b, n?s+(n-1)*DAY:Date.parse(b.end)]; }));
  const solo=new Map(), combos=new Map();
  for(let day=1; day<=last; day++){
    const t=Date.UTC(Y,Mo-1,day);
    // a banner that STARTS on t while another ENDS on t is a handoff — the changeover
    // day belongs to the outgoing banner, so drop the incoming one from this day.
    const on=bans.filter(b=>runsOn(b,t) && t<=eff.get(b) && !(startsOn(b,t) && bans.some(o=>o!==b && endsOn(o,t))));
    if(on.length===1) solo.set(on[0],(solo.get(on[0])||0)+1);
    else if(on.length>1){ const k=on.map(b=>b._i).sort((a,c)=>a-c).join("|");
      const c=combos.get(k)||{bs:on,days:0}; c.days++; combos.set(k,c); }
  }
  return {
    solo:[...solo.entries()].map(([b,d])=>({b,days:d})).sort((a,c)=>c.days-a.days),
    shared:[...combos.values()].sort((a,c)=>c.days-a.days),
  };
}
let _pdCur=null;
function openPeriod(kind, key){
  _pdCur=[kind, key];
  state.data.banners.forEach((x,i)=>x._i=i);
  const gname=esc(state.data.name), real=state.data.banners.filter(b=>!b._synthetic);
  let items=[], title="", sub="", extra="", qmSection="", stSection="", cnSection="", giHead="", Y=null, Mo=null;
  if(kind==="year"){
    const bs=real.filter(b=>String(b.year)===key).sort((a,b)=>b.rev-a.rev);
    items=bs.map(b=>({b, rev:b.rev}));
    title=`${gname} — ${esc(key)}`;
    const st=extSum(ym=>ym.slice(0,4)===key);
    sub=`<b>game-i</b> ${cvEq(bs.reduce((a,b)=>a+b.rev,0), bs.reduce((a,b)=>a+jpCloudPart(b),0), G)} · ${bs.length} banner${bs.length!==1?"s":""}`
      + (st?` &nbsp;·&nbsp; ${stChip(st.rev, st, `${st.months} month${st.months>1?"s":""} summed`)}`:"");
    extra=stMonthsHTML(ym=>ym.slice(0,4)===key);
  } else if(kind==="version"){
    const bs=real.filter(b=>versionOf(b)===key).sort((a,b)=>b.rev-a.rev);
    items=bs.map(b=>({b, rev:b.rev}));
    title=`${gname} — Version ${esc(key)}`;
    const st=extSum(ym=>versionOfYm(ym)===key);
    sub=`<b>game-i</b> ${cvEq(bs.reduce((a,b)=>a+b.rev,0), bs.reduce((a,b)=>a+jpCloudPart(b),0), G)} · ${bs.length} banner${bs.length!==1?"s":""}`
      + (st?` &nbsp;·&nbsp; ${stChip(st.rev, st, `${st.months} month${st.months>1?"s":""} summed, approximate`)}`:"");
    extra=stMonthsHTML(ym=>versionOfYm(ym)===key);
  } else {                                             // month — each banner's share of that calendar month
    [Y,Mo]=key.split("-").map(Number);
    real.forEach(b=>{
      const s=b.rank_series; if(!s||!s.length) return;
      const raw=revShape(b), tot=raw.reduce((a,c)=>a+c,0);
      const s0=Date.parse(b.start+"T00:00:00Z"), DAY=864e5; let share=0, active=false;
      raw.forEach((rw,i)=>{ const d=new Date(s0+i*DAY);
        if(d.getUTCFullYear()===Y && d.getUTCMonth()===Mo-1){ active=true; if(rw>0 && tot>0) share+=b.rev*rw/tot; } });
      if(active) items.push({b, rev:share, total:b.rev});   // include ran-but-below-#200 banners (share ¥0)
    });
    items.sort((a,b)=>b.rev-a.rev);
    const gi=state.data.monthly&&state.data.monthly[key], o=(state.monthly[key]&&state.monthly[key].ours)||0, st=extMonth(key);
    title=`${gname} — ${MONTHS[Mo-1]||key} ${Y}`;
    // game-i section header + explanation (mirrors the Sensor Tower one below)
    giHead=`<div class="pd-hd pd-hd-gi">
      <div class="pd-hd-main">
        <h3 class="pd-h pd-h-gi">game-i — Japan revenue (this month)</h3>
        <div class="pd-subtitle">${items.length} banner${items.length!==1?"s":""} — ${esc(state.data.name)}'s estimated <b>Japan</b> revenue for ${MONTHS[Mo-1]} ${Y}, split among the banners that ran by each day's top-grossing rank${gi!=null?` (reconstructed from ranks: ${G(o)})`:""}.${jpCloud(key)>0?` Its separate <b>cloud app</b> (${esc(state.data.cloud_app.name)}) ${jpIn()?`made about <b>${G(jpCloud(key))}</b> of this total. A banner below counts its own game-i cloud figure, where there is one`:`made about <b>${G(jpCloud(key))}</b> more, not counted here: switch on <b>Cloud app</b> right of the years to add it`}.`:""}</div>
      </div>
      <div class="pd-tot pd-tot-gi"><span class="pd-tot-v">${gi!=null?G(gi):G(o)}</span>${gi!=null?cvSub(gi, giMonthC(key), G):cvSub(o, oursCloud(key), G)}<span class="pd-tot-l">${gi!=null?"月次売上予測 · monthly total":"reconstructed total"}</span></div>
    </div>`;
    // Sensor Tower section for the month: the game's global monthly total, then each
    // banner's assumed slice of it (its share of the game-i month × the global total).
    if(st){
      const base=(gi!=null && o>0 && (gi-o)/gi>=0.08) ? gi : o;   // same denominator as bannerST
      const ap = st.method==="reported_approx";
      const stItems=items.map(it=>{ const gi=giMonthShare(it.b, key, it.rev, base), qs=qimaiShare(it.b,key);
        const share=blendShare(gi,qs); return {b:it.b, share, giShare:gi, qmShare:qs, jp:it.rev, val:share*st.rev}; })
        .sort((a,b)=>b.val-a.val);
      const stMax=Math.max(...stItems.map(x=>x.val), 1);
      const stRows=stItems.map((it,i)=>{
        const b=it.b, c=barColor(b), [bl,bd]=barShades(c), zero=it.val<1e4;   // <$0.01M
        const w=zero?0:Math.max(2, it.val/stMax*100);
        const en=b.agents&&b.agents.length?b.agents.join(" & "):"";
        const rr=b.rerun?`<span class="rr">↻</span>`:"";
        const val=zero ? `<span class="pd-val pd-below" title="Below game-i's top 200 this month, so no attributed share">$0</span>`
                       : `<span class="pd-val">≈${fmtUSD(it.val)}</span>`;
        return `<div class="pd-row" data-i="${b._i}" style="--bar-l:${bl};--bar-d:${bd};--av-ring:${c}">
          <div class="pd-rk${i<3&&!zero?` m${i+1}`:""}">${i+1}</div>
          <div class="pd-av">${avatarHTML(b)}</div>
          <div class="pd-meta">
            <div class="pd-nm"><b>${esc(bLabel(b))}</b>${en&&en!==bLabel(b)?`<span class="pd-en">${esc(en)}</span>`:""}${rr}</div>
            <div class="pd-bar"><div class="pd-track"><div class="pd-fill" style="width:${w}%"></div></div>${val}</div>
            <div class="pd-sub">${pctSub(it)}</div>
          </div></div>`;
      }).join("");
      stSection=`<div class="pd-hd pd-hd-st">
        <div class="pd-hd-main">
          <h3 class="pd-h pd-h-st">Sensor Tower — assumed combined (this month)</h3>
          <div class="pd-subtitle">${esc(state.data.name)}'s combined worldwide total for ${MONTHS[Mo-1]} ${Y}, split by each banner's share of the month.</div>
        </div>
        <div class="pd-tot pd-tot-st"><span class="pd-tot-v">${fmtUSD(st.rev)}${ap?" *":""}</span><span class="pd-tot-l">combined total</span></div>
      </div>
      ${stNoteHTML(key)}
      <div class="pd-list">${stRows}</div>`;
    }
    // CN section for the month: the same split against the Global monthly total. The range
    // is carried through per banner instead of being flattened to one number.
    const cnR=cnMonth(key);
    if(cnR){
      const base=(gi!=null && o>0 && (gi-o)/gi>=0.08) ? gi : o;   // same denominator as bannerCN
      const cnHi = cnR.hi==null?cnR.lo:cnR.hi;
      const cnItems=items.map(it=>{ const gi=giMonthShare(it.b, key, it.rev, base), qs=qimaiShare(it.b,key);
        const share=blendShare(gi,qs);
        return {b:it.b, share, giShare:gi, qmShare:qs, jp:it.rev, lo:share*cnR.lo, hi:share*cnHi}; }).sort((a,b)=>b.hi-a.hi);
      const cnMax=Math.max(...cnItems.map(x=>(x.lo+x.hi)/2), 1);
      const cnRows=cnItems.map((it,i)=>{
        const b=it.b, c=barColor(b), [bl,bd]=barShades(c), zero=it.hi<1e4;
        const w=zero?0:Math.max(2, ((it.lo+it.hi)/2)/cnMax*100);
        const en=b.agents&&b.agents.length?b.agents.join(" & "):"";
        const rr=b.rerun?`<span class="rr">↻</span>`:"";
        const val=zero ? `<span class="pd-val pd-below" title="Below game-i's top 200 this month, so no attributed share">CN¥0</span>`
                       : `<span class="pd-val">≈${fmtCNYRange(it.lo,it.hi)}</span>`;
        return `<div class="pd-row" data-i="${b._i}" style="--bar-l:${bl};--bar-d:${bd};--av-ring:${c}">
          <div class="pd-rk${i<3&&!zero?` m${i+1}`:""}">${i+1}</div>
          <div class="pd-av">${avatarHTML(b)}</div>
          <div class="pd-meta">
            <div class="pd-nm"><b>${esc(bLabel(b))}</b>${en&&en!==bLabel(b)?`<span class="pd-en">${esc(en)}</span>`:""}${rr}</div>
            <div class="pd-bar"><div class="pd-track"><div class="pd-fill" style="width:${w}%"></div></div>${val}</div>
            <div class="pd-sub">${pctSub(it)}</div>
          </div></div>`;
      }).join("");
      cnSection=`<div class="pd-hd pd-hd-cn">
        <div class="pd-hd-main">
          <h3 class="pd-h pd-h-cn">Global ranking${cnR.metric?` · ${esc(cnR.metric)}`:""} — all platforms (this month)</h3>
          <div class="pd-subtitle">${esc(state.data.name)}'s global all-platform total (mobile + PC + PlayStation) for ${MONTHS[Mo-1]} ${Y}, split by each banner's share of the month.${cnR.mihoyo?" miHoYo's 支付中心 channel is excluded from it, so the figure is understated — hence the range.":""}</div>
        </div>
        <div class="pd-tot pd-tot-cn"><span class="pd-tot-v">${fmtCNYRange(cnR.lo,cnR.hi)}</span><span class="pd-tot-l">global total</span></div>
      </div>
      <div class="pd-list">${cnRows}</div>`;
    }
    // Qimai section for the month: REAL per-banner China-iPhone revenue (a daily source,
    // summed per banner — not a share split like ST/CN).
    const qmMonth=qimaiMonth(key);
    if(qmMonth && hasQimai(state.tag)){
      const qb=state.qimai.games[state.tag].banners, qtot=qmMonth.qtot;
      const qmItems=items.map(it=>({b:it.b, val:((qb[it.b._i]&&qb[it.b._i].monthly)||{})[key]||0})).sort((a,b)=>b.val-a.val);
      const qmMax=Math.max(...qmItems.map(x=>x.val),1);
      const qmRows=qmItems.map((it,i)=>{ const b=it.b,c=barColor(b),[bl,bd]=barShades(c),zero=it.val<1;
        const w=zero?0:Math.max(2,it.val/qmMax*100);
        const cq=qmBannerMonthC(b._i, key);
        const en=b.agents&&b.agents.length?b.agents.join(" & "):"";
        const rr=b.rerun?`<span class="rr">↻</span>`:"";
        const val=zero?`<span class="pd-val pd-below" title="No Qimai China-iPhone revenue for this banner this month">$0</span>`:`<span class="pd-val">${cvEq(it.val, cq, fmtUSD)}</span>`;
        return `<div class="pd-row" data-i="${b._i}" style="--bar-l:${bl};--bar-d:${bd};--av-ring:${c}">
          <div class="pd-rk${i<3&&!zero?` m${i+1}`:""}">${i+1}</div>
          <div class="pd-av">${avatarHTML(b)}</div>
          <div class="pd-meta">
            <div class="pd-nm"><b>${esc(bLabel(b))}</b>${en&&en!==bLabel(b)?`<span class="pd-en">${esc(en)}</span>`:""}${rr}</div>
            <div class="pd-bar"><div class="pd-track"><div class="pd-fill" style="width:${w}%">${barSegs({solo:it.val-cq, soloC:cq, shared:0, sharedC:0}, it.val, fmtUSD)}</div></div>${val}</div>
            <div class="pd-sub">${qtot>0?Math.round(it.val/qtot*100):0}% of the month</div>
          </div></div>`;}).join("");
      qmSection=`<div class="pd-hd pd-hd-qm">
        <div class="pd-hd-main">
          <h3 class="pd-h pd-h-qm">Qimai — China iPhone (this month)</h3>
          <div class="pd-subtitle">${esc(state.data.name)}'s China iPhone App&nbsp;Store <b>gross</b> for ${MONTHS[Mo-1]} ${Y}, summed per banner from Qimai's daily figures — a real per-banner number, not a share of the month.${cloudMonth(key)>0 ? cloudIn() ? ` Includes <b>${fmtUSD(cloudMonth(key))}</b> from its cloud app (${esc(cloudGame().name)}).` : ` Its cloud app (${esc(cloudGame().name)}) made another <b>${fmtUSD(cloudMonth(key))}</b>, not counted here: switch on <b>Cloud app</b> right of the years to add it.` : ""}</div>
        </div>
        <div class="pd-tot pd-tot-qm"><span class="pd-tot-v">${fmtUSD(qtot)}</span>${cvSub(qtot, cloudIn()?cloudMonth(key):0, fmtUSD)}<span class="pd-tot-l">China iOS total</span></div>
      </div>
      <div class="pd-list">${qmRows}</div>`;
    }
    extra=monthCalendarHTML(items, Y, Mo)+overlapHTML(items.map(it=>it.b), Y, Mo);
  }
  const max=Math.max(...items.map(x=>x.rev), 0.1);
  const rows=items.map((it,i)=>{
    const b=it.b, c=barColor(b), [bl,bd]=barShades(c);
    const zero = it.rev < 0.001;                          // ran the period but stayed below game-i's top 200
    const w=zero?0:Math.max(2, it.rev/max*100);
    const en=b.agents&&b.agents.length?b.agents.join(" & "):"";
    const rr=b.rerun?`<span class="rr">↻</span>`:"";
    const part=it.total && it.rev<it.total-1e-9 ? ` <span class="pd-of">of ${G(it.total)}</span>`:"";
    // run detail: days & dates and SHARING, all scoped to this period (month view = that month)
    const dd = bannerDays(b, Y, Mo), shrFrac = dd&&dd.days ? dd.shared/dd.days : 0;
    const cg = zero ? 0 : (kind==="month" ? it.rev*giCloudIn(b, String(key)) : jpCloudPart(b)), sf = zero ? 0 : Math.min(1, shrFrac);
    const segs = zero ? "" : barSegs({solo:(it.rev-cg)*(1-sf), soloC:cg*(1-sf), shared:(it.rev-cg)*sf, sharedC:cg*sf}, it.rev, G, "pd-shared",
      sf>0 ? `Ran alongside ${dd.withList.map(x=>x.name).join(", ")} on ${dd.shared}/${dd.days} days here` : "");
    const valHTML = zero
      ? `<span class="pd-val pd-below" title="Ran this period but stayed below Japan's iOS top 200, which game-i tracks, so game-i attributes ~¥0">¥0 · below Japan iOS #200</span>`
      : `<span class="pd-val">${cvEq(it.rev, cg, G)}${part}</span>`;
    const meta=[];
    if(dd){ meta.push(`${fmtDayMs(dd.first)}–${fmtDayMs(dd.last)}`); meta.push(`${dd.days} day${dd.days!==1?"s":""}`);
      if(dd.shared>0) meta.push(`<span class="pd-shr-d" title="Ran alongside ${esc(dd.withList.map(x=>x.name).join(", "))}">shared ${dd.shared}/${dd.days}d</span>`); }
    else meta.push(`${per(b.start)} – ${per(b.end)}`);
    { const bl=belowLine(b, dd, Y, Mo, "pd-below-d"); if(bl) meta.push(bl); }
    return `<div class="pd-row" data-i="${b._i}" style="--bar-l:${bl};--bar-d:${bd};--av-ring:${c}">
      <div class="pd-rk${i<3&&!zero?` m${i+1}`:""}">${i+1}</div>
      <div class="pd-av">${avatarHTML(b)}</div>
      <div class="pd-meta">
        <div class="pd-nm"><b>${esc(bLabel(b))}</b>${en&&en!==bLabel(b)?`<span class="pd-en">${esc(en)}</span>`:""}${rr}</div>
        <div class="pd-bar"><div class="pd-track"><div class="pd-fill" style="width:${w}%">${segs}</div></div>${valHTML}</div>
        <div class="pd-sub">${meta.join(" · ")}</div>
      </div></div>`;
  }).join("");
  $("#pdBody").innerHTML=`<h2 id="pdTitle" class="pd-title">${title}</h2>${sub?`<div class="pd-subtitle">${sub}</div>`:""}${giHead}`
    + (items.length?`<div class="pd-list">${rows}</div>`:`<p class="pd-empty">No banners in this period.</p>`)
    + qmSection
    + stSection
    + cnSection
    + extra;
  periodModal.querySelector(".modal-card").scrollTop=0;
  periodModal.hidden=false;
}
// Sensor-Tower monthly breakdown for a year/version dialog (one bar per covered month).
function stMonthsHTML(pred){
  const mm=extGameMonths(state.tag); const list=Object.keys(mm).filter(pred).sort();
  if(!list.length) return "";
  const max=Math.max(...list.map(m=>mm[m].rev),1);
  const rows=list.map(m=>{ const v=mm[m], ap=v.method==="reported_approx";
    const [y,mo]=m.split("-"); const w=Math.max(2,v.rev/max*100);
    return `<div class="pd-mo"><span class="pd-mo-l">${_mn[+mo-1]} ${y}</span>
      <div class="pd-mo-track"><div class="pd-mo-fill" style="width:${w}%"></div></div>
      <span class="pd-mo-v">${fmtUSD(v.rev)}${ap?" *":""}</span></div>`;}).join("");
  return `<h3 class="pd-h">Sensor Tower — monthly (combined, USD)</h3><div class="pd-mos">${rows}</div>${list.map(stNoteHTML).join("")}`;
}
// Stylized month calendar: a proper month grid (weeks × weekdays) where each banner is
// drawn as a continuous colored band spanning the days it ran, Google-Calendar style.
// Each banner keeps a consistent lane so overlapping runs stack cleanly; bands round off
// on the run's real start/end and carry the character avatar + name.
function monthCalendarHTML(items, Y, Mo){
  const dim=new Date(Date.UTC(Y,Mo,0)).getUTCDate();          // days in month
  const lead=new Date(Date.UTC(Y,Mo-1,1)).getUTCDay();        // weekday of the 1st (0=Sun)
  const monthStart=Date.UTC(Y,Mo-1,1), monthEnd=Date.UTC(Y,Mo-1,dim,23,59,59);
  const today=new Date(state.data.updated);
  const todayD=(today.getUTCFullYear()===Y && today.getUTCMonth()===Mo-1) ? today.getUTCDate() : 0;
  // each run clamped to day-of-month, remembering whether the true start/end falls inside
  const runs=items.map(it=>it.b).filter(b=>b.start&&b.end).map(b=>{
    const s=Date.parse(b.start+"T00:00:00Z"), e=Date.parse(b.end+"T00:00:00Z");
    return {b, sd:Math.max(1,Math.floor((s-monthStart)/864e5)+1), ed:Math.min(dim,Math.floor((e-monthStart)/864e5)+1),
            realStart:s>=monthStart, realEnd:e<=monthEnd};
  }).filter(r=>r.ed>=r.sd).sort((a,b)=>a.sd-b.sd || b.ed-a.ed);
  if(!runs.length) return "";
  // greedy lane assignment: reuse a lane once its previous run has ended (a stable row per banner)
  const laneEnd=[];
  runs.forEach(r=>{ let L=laneEnd.findIndex(end=>end<r.sd); if(L<0){ L=laneEnd.length; laneEnd.push(0); } laneEnd[L]=r.ed; r.lane=L; });
  const nLanes=Math.max(1, laneEnd.length);

  const WD=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const head=`<div class="calm-wd">${WD.map((w,i)=>`<div class="${(i===0||i===6)?"we":""}">${w}</div>`).join("")}</div>`;
  const totalCells=Math.ceil((lead+dim)/7)*7;
  let weeks="";
  for(let base=0; base<totalCells; base+=7){
    const wStart=base-lead+1;                                   // day-of-month at this week's Sunday (can be <1)
    let cells="";
    for(let c=0;c<7;c++){ const d=base+c-lead+1, valid=d>=1&&d<=dim, we=(c===0||c===6);
      cells+=`<div class="calm-day${valid?"":" pad"}${we?" we":""}${d===todayD?" today":""}">${valid?`<span class="calm-dn">${d}</span>`:""}</div>`;
    }
    let bands="";
    runs.forEach(r=>{
      const s=Math.max(r.sd, wStart), e=Math.min(r.ed, wStart+6);
      if(e<s || e<1 || s>dim) return;
      const cS=s-wStart, cE=e-wStart;                          // 0..6 columns within the week
      const roundL = r.sd>=wStart, roundR = r.ed<=wStart+6;    // real edge vs a week-wrap continuation
      const c2=barColor(r.b), wide=(cE-cS)>=1;
      bands+=`<div class="calm-band${roundL?" crl":""}${roundR?" crr":""}" data-i="${r.b._i}"
        style="left:calc(${(cS/7*100).toFixed(3)}% + 2px);width:calc(${((cE-cS+1)/7*100).toFixed(3)}% - 4px);top:${r.lane*20}px;background:${c2}"
        title="${esc(bnm(r.b))} · ${MONTHS[Mo-1]} ${r.sd}–${r.ed}">
        <span class="calm-b-av av" style="--av-ring:${c2}">${avatarHTML(r.b)}</span>${wide?`<span class="calm-b-nm">${esc(bnm(r.b))}</span>`:""}</div>`;
    });
    weeks+=`<div class="calm-wk" style="--lanes:${nLanes}"><div class="calm-days">${cells}</div><div class="calm-bands">${bands}</div></div>`;
  }
  return `<h3 class="pd-h">Banner calendar</h3><div class="calm">${head}${weeks}</div>`;
}
// Month concurrency: which banners ran solo vs together, in days.
function overlapHTML(bans, Y, Mo){
  const real=bans.filter(b=>b.rank_series&&b.rank_series.length);
  if(real.length<1) return "";
  const ov=monthOverlap(real, Y, Mo);
  if(!ov.solo.length && !ov.shared.length) return "";
  const nm=b=>esc(b.agents&&b.agents.length?b.agents.join(" & "):b.name);
  const solo=ov.solo.map(x=>`<li><span class="ov-dot" style="background:${barColor(x.b)}"></span>${nm(x.b)} <b>alone</b> — ${x.days} day${x.days!==1?"s":""}</li>`).join("");
  const shared=ov.shared.map(x=>`<li><span class="ov-dot ov-shr"></span>${x.bs.map(nm).join(" + ")} <b>together</b> — ${x.days} day${x.days!==1?"s":""}</li>`).join("");
  return `<h3 class="pd-h">How the month's banners overlapped</h3><ul class="pd-ov">${solo}${shared}</ul>`;
}
$("#pdClose").onclick=()=>{ periodModal.hidden=true; };
periodModal.onclick=e=>{ if(e.target===periodModal) periodModal.hidden=true; };
$("#pdBody").addEventListener("click",e=>{
  const el=e.target.closest("[data-i]"); if(el) openBanner(state.data.banners[+el.dataset.i]);
});

// ---- banner detail modal (daily rank curve + revenue build-up over the run) ----
const bannerModal=$("#bannerModal");
const dayLabel=i=>{const d=new Date(dayLabel.start); d.setDate(d.getDate()+i); return `${d.getMonth()+1}/${d.getDate()}`;};
// "M/D" straight from an ISO date — used where a chart carries its own dates (e.g. the
// Qimai build-up, whose days are the banner's China run, offset from its game-i window).
const isoMD=iso=>{const [,m,d]=iso.split("-"); return `${+m}/${+d}`;};

// A banner's daily iOS top-grossing rank, drawn with #1 at the top. Gaps in the
// line are days the app sat below the trackable ~top 200 (game-i counts as ¥0).
function rankCurveSVG(b){
  const s=jpOwn(b); const n=s.length;
  const known=s.map((v,i)=>[i,v]).filter(([,v])=>v!=null);
  if(known.length<1) return "";
  // days after another banner opened mid-run: still drawn, faded — the rank then is mostly that
  // launch's, so it never counts toward this banner's peak
  const full=b.rank_series||[], isL=i=>s[i]==null && full[i]!=null;
  const lifted=full.map((v,i)=>[i,v]).filter(([i])=>isL(i));
  const worst=Math.max(...known.map(([,v])=>v), ...lifted.map(([,v])=>v));
  const ymax = worst<=10?10 : worst<=20?20 : worst<=30?30 : worst<=50?50 : worst<=100?100 : 200;
  const ph=isPhone(), W=ph?340:680,H=230,ML=38,MR=14,MT=16,MB=26, pW=W-ML-MR, pH=H-MT-MB, dr=ph?2:3;
  const xOf=i=> n>1 ? ML+(i/(n-1))*pW : ML+pW/2;
  const yOf=r=> MT+((r-1)/(ymax-1))*pH;                 // rank 1 at top
  const gridR=[...new Set([1,Math.round(ymax/4),Math.round(ymax/2),Math.round(3*ymax/4),ymax])];
  const grid=gridR.map(r=>{const y=yOf(r);
    return `<line class="grid" x1="${ML}" y1="${y.toFixed(1)}" x2="${W-MR}" y2="${y.toFixed(1)}"/>`+
      `<text class="axislbl" x="${ML-6}" y="${(y+3).toFixed(1)}" text-anchor="end">#${r}</text>`;}).join("");
  const xIdx=[...new Set([0,Math.round((n-1)/3),Math.round(2*(n-1)/3),n-1])];
  const xt=xIdx.map(i=>`<text class="axislbl" x="${xOf(i).toFixed(1)}" y="${H-8}" text-anchor="middle">${dayLabel(i)}</text>`).join("");
  let d="",pen=false;
  s.forEach((v,i)=>{ if(v==null){pen=false;return;} const x=xOf(i),y=yOf(v);
    d+=`${pen?"L":"M"}${x.toFixed(1)} ${y.toFixed(1)}`; pen=true; });
  const dots=known.map(([i,v])=>`<circle class="rc-dot" cx="${xOf(i).toFixed(1)}" cy="${yOf(v).toFixed(1)}" r="${dr}"/>`).join("");
  const [pi,pv]=known.reduce((a,c)=>c[1]<a[1]?c:a);
  const peak=`<circle class="rc-peak" cx="${xOf(pi).toFixed(1)}" cy="${yOf(pv).toFixed(1)}" r="5"/>`+
    `<text class="rc-peaklbl" x="${xOf(pi).toFixed(1)}" y="${(yOf(pv)-9).toFixed(1)}" text-anchor="${!ph?"middle":xOf(pi)>W*0.8?"end":xOf(pi)<W*0.2?"start":"middle"}">peak #${pv}</text>`;
  let d2="",pen2=false;
  full.forEach((v,i)=>{ if(!isL(i)){pen2=false;return;}
    if(!pen2 && i>0 && s[i-1]!=null) d2+=`M${xOf(i-1).toFixed(1)} ${yOf(s[i-1]).toFixed(1)}`, pen2=true;
    d2+=`${pen2?"L":"M"}${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`; pen2=true; });
  const ldots=lifted.map(([i,v])=>`<circle class="rc-dot rc-lift" cx="${xOf(i).toFixed(1)}" cy="${yOf(v).toFixed(1)}" r="${dr}"/>`).join("");
  const hits=[...known,...lifted].map(([i,v])=>`<circle class="rc-hit" data-day="${i}" cx="${xOf(i).toFixed(1)}" cy="${yOf(v).toFixed(1)}" r="9"/>`).join("");
  return `<svg class="rcsvg" viewBox="0 0 ${W} ${H}" role="img" style="--acc:${barColor(b)}">
    ${grid}${d2?`<path class="rc-line rc-lift" d="${d2}"/>`:""}<path class="rc-line" d="${d}"/>${ldots}${dots}${peak}${hits}${xt}</svg>`;
}

// game-i's published rank → daily-revenue curve (億G, from its 日別加算値 table).
// Higher rank earns more that day; below ~200 earns nothing. We don't have the
// exact per-day yen (it shifts by date and splits across concurrent banners), so
// we use this curve only to *shape* the run, then scale it so the run's total
// equals game-i's own figure. It's a reconstruction, not a reported number.
const RANK_VAL=[[1,5.90],[2,3.47],[3,3.03],[4,2.61],[5,2.03],[10,.9034],[50,.2584],[100,.1640],[200,.10]];
function rankValue(r){
  if(r==null) return 0;
  if(r<=RANK_VAL[0][0]) return RANK_VAL[0][1];
  if(r>=200) return RANK_VAL[RANK_VAL.length-1][1];
  for(let i=0;i<RANK_VAL.length-1;i++){ const[r0,v0]=RANK_VAL[i],[r1,v1]=RANK_VAL[i+1];
    if(r>=r0&&r<=r1){ const t=(Math.log(r)-Math.log(r0))/(Math.log(r1)-Math.log(r0));
      return Math.exp(Math.log(v0)+t*(Math.log(v1)-Math.log(v0))); } }
  return 0;
}
// ---- a banner's share of a day it shared ------------------------------------------
// game-i has one chart rank per GAME, so banners running at the same time all carry the same
// rank, and game-i splits that day between them by its own ガチャ売上分析 rule (the one
// scripts/scrape.py builds official-source games with): an even split, a banner's first day
// weighted ×1.8 and its last ×0.2, so a changeover day goes 90/10 to the newcomer. Checked
// against game-i's own totals (Nov 2026): pairs that overlapped with no third banner solve to
// ~0.5 of a shared day each (Pearl/Blade 0.51, Ashveil/Boothill 0.47, Remielle/Sigrid 0.50,
// Umamusume 0.51/0.53); across 7 of 10 games it makes game-i's yen-per-rank-value steadier
// from banner to banner (Star Rail 14% → 13% spread, Stella Sora 27% → 13%, Umamusume
// 26% → 18%); and the projection backtest misses less (16.5% → 14.7%). (Endfield's Tangtang
// rerun shared every day with Si then Argent Flow, so its pair can't tell the rules apart.)
// Ranks stay the game's; only REVENUE shapes (daily build-up, month split, projection) use this.
const GI_FIRST=1.8, GI_LAST=0.2;
const giDayWeight=(x,t)=>{ const s=Date.parse(x.start), e=Date.parse(x.end); return t===s&&s!==e ? GI_FIRST : t===e ? GI_LAST : 1; };
function ensureRuns(){
  for(const b of state.data.banners) if(!b._runs) b._runs = b.periods ? b.periods.map(p=>[Date.parse(p[0]),Date.parse(p[1])])
                                                                       : [[Date.parse(b.start),Date.parse(b.end)]];
}
// this banner's share of day t (1 = had it alone; 0 = not running that day)
function giDayShare(b, t){
  ensureRuns(); if(!runsOn(b,t)) return 0;
  let den=0; for(const o of state.data.banners) if(!o._synthetic && runsOn(o,t)) den+=giDayWeight(o,t);
  return den>0 ? giDayWeight(b,t)/den : 1;
}
// shares over the first n days of the run (default: its rank series), cached
function giShares(b, n){
  n = n ?? (b.rank_series||[]).length;
  if(b._giSh && b._giSh.data===state.data && b._giSh.w.length>=n) return b._giSh.w.slice(0,n);
  const s0=Date.parse(b.start), w=[]; for(let i=0;i<n;i++) w.push(giDayShare(b, s0+i*864e5));
  b._giSh={data:state.data, w}; return w.slice();
}
// a banner's daily revenue SHAPE: rank value × its share of the day
const revShape = b => { const s=b.rank_series||[], w=giShares(b, s.length); return s.map((r,i)=>rankValue(r)*w[i]*jpDayK(b,i)); };
// ---- how front-loaded a run was -------------------------------------------------
// game-i publishes one total per banner, but its daily rank curve says WHEN that total
// arrived, and the shape differs a lot between games: a Star Rail banner earns most of
// its money in the opening days, an Umamusume one keeps earning for weeks. Same weights
// dailyBreakdown() uses, computed straight off the rank series so this is cheap enough
// to run over every banner in the game for the comparison line.
const BURN_MIN_DAYS = 14;    // shorter runs can't have a meaningful "first week" share
function burnout(b){
  if(b._burn !== undefined) return b._burn;
  const s=b.rank_series||[], w=revShape(b), tot=w.reduce((a,c)=>a+c,0);
  if(!s.length || tot<=0) return (b._burn=null);
  const at=n=>w.slice(0,n).reduce((a,c)=>a+c,0)/tot;
  let run=0, half=null;
  for(let i=0;i<w.length;i++){ run+=w[i]; if(half==null && run>=tot/2) half=i+1; }
  return (b._burn={days:w.length, d3:at(3), d7:at(7), half});
}
// This game's typical first-week share, for context. Finished runs only: an ongoing
// banner's shares are taken over the days elapsed so far, not its eventual total, so
// including them would drag the median upward.
function gameBurn(){
  if(state._gameBurn !== undefined) return state._gameBurn;
  const v=[], v3=[], vh=[];
  for(const b of (state.data?state.data.banners:[])){
    if(b._synthetic || b.pending || b.ongoing) continue;
    const bo=burnout(b);
    if(bo && bo.days>=BURN_MIN_DAYS){ v.push(bo.d7); v3.push(bo.d3); vh.push(bo.half); }
  }
  if(v.length<5) return (state._gameBurn = null);
  return (state._gameBurn = {med:_med(v), med3:_med(v3), medHalf:_med(vh), n:v.length});
}
// Where a run that's still going is heading. Its OWN scheduled length, its latest day, and how
// this game's finished runs that stood at a similar level on that same day carried on from
// there: each future day is its latest day x the average of those runs' (day t / day D).
// Past the last day the peers cover (a 43-day CZN run against 22-day peers) the curve keeps
// falling at the peers' own late-run pace. Range = the 10th–90th percentile of the
// projections each peer's own path gives.
//   v      this run's daily values so far (game-i: rank values, Qimai: dollars)
//   key    its "level" per day for picking peers (game-i: rank, Qimai: dollars); null = off chart
//   peers  [{v, key}] of FINISHED runs, same units
//   L      the run's scheduled length in days
// Backtested on every finished banner of every tracked game (each left out of its own peers),
// cut at day 2 / 3 / 5 / 7 / 10 and projected to the end — median miss, game-i: 24 / 15 / 8 /
// 5 / 4 %, Qimai: 19 / 14 / 8 / 5 / 4 %, against 29 / 23 / 17 / 13 / 10 % and 25 / 18 / 13 /
// 10 / 8 % for the old read ("so far ÷ the share a typical run has banked by day D", which
// ignores run length and where the run stands now). The final lands inside the 10–90% range
// about 70% of the time. Returns {mid, lo, hi, n, near} in v's units, or null.
const PROJ_MIN_PEERS = 3;
const PROJ_NEAR = [1.5, 2, 3];  // "a similar level" on day D: within ×1.5, widening to ×2 then ×3 until
                                // 4 runs qualify (beat any single width in the backtest; CZN days 2–4: 29%)
const PROJ_EARLY = 0.9;       // days 2–3 ran ~10% high in the backtest (an opening that strong usually
                              // fades faster than its peers' average); the remaining days are scaled by this
// the peer group both readings share: finished runs at a similar level on day D, widening
// the band until 4 qualify, else every run that lasted this long
function projNear(key, peers, D){
  const k0=key[D-1];
  const ok=peers.filter(p=>p.v.length>=D && p.v[D-1]>0);
  let near=[], width=null;
  if(k0!=null) for(const f of PROJ_NEAR){
    near=ok.filter(p=>p.key[D-1]!=null && p.key[D-1]<=k0*f && p.key[D-1]>=k0/f);
    if(near.length>=4){ width=f; break; }
  }
  return width!=null ? {near, width, isNear:true} : {near:ok, width:null, isNear:false};
}
// wt (optional): this run's share of each day 0..L-1 (giShares) -- v and the peers stay in the
// game's own rank value, the run's banked and future days count at its share of them
// A run LONGER than its peers (Aha: 42 days against peers of 17–24) needs days the peers never
// had. Those used to be extended at the pace of the peers' last week, which holds the end-of-banner
// bump and the next launch's lift, so the pace came out flat (capped at 1.0) and Aha's last 19 days
// were projected at full day-22 strength: more than half her ¥3.2B. So when a run outlasts its
// peers' data, the peers are read MID-RUN, each without its last PROJ_TAIL_TRIM days, and the
// extension follows that pace. Backtest on every finished 32+-day run (cut at days 4 and 7):
// game-i's median miss on the HoYo/Kuro/Endfield long runs 12% → 8% (day 4) and 17% → 9% (day 7),
// Qimai's 11% → 6% by day 7, Umamusume unchanged; all runs 8.2% → 8.0%.
const PROJ_TAIL_TRIM = 3;
const projMidRun = peers => peers.map(p=>({...p, v:p.v.slice(0, Math.max(0, p.v.length-PROJ_TAIL_TRIM))})).filter(p=>p.v.length);
function projectRun(v, key, peers, L, wt, midRun){
  if(!midRun){                                   // does this run outlast its peers' data?
    const {near}=projNear(key, peers, v.length); let cov=-1;
    for(let t=v.length;t<L;t++) if(near.filter(p=>p.v.length>t).length>=PROJ_MIN_PEERS) cov=t;
    if(cov>=0 && cov<L-1) return projectRun(v, key, projMidRun(peers), L, wt, true) || projectRun(v, key, peers, L, wt, true);
  }
  const W=i=>wt ? (wt[i] ?? 1) : 1;
  const D=v.length, a0=v[D-1], soFar=v.reduce((a,c,i)=>a+c*W(i),0);
  if(D<2 || D>=L || !(a0>0)) return null;
  const {near, width, isNear}=projNear(key, peers, D);
  if(near.length<PROJ_MIN_PEERS) return null;
  // the average path, day D..L-1, as a multiple of day D
  const m=[]; let lastCov=-1;
  for(let t=D;t<L;t++){
    const rs=near.filter(p=>p.v.length>t).map(p=>p.v[t]/p.v[D-1]);
    if(rs.length>=PROJ_MIN_PEERS){ m[t]=rs.reduce((a,c)=>a+c,0)/rs.length; lastCov=t; }
  }
  if(lastCov<0) return null;
  // beyond the covered days: keep falling at the peers' pace over their last covered week
  const w=[]; for(let t=Math.max(D+1,lastCov-6); t<=lastCov; t++) if(m[t-1]>0 && m[t]>0) w.push(m[t]/m[t-1]);
  const g=w.length ? Math.min(1, Math.exp(w.reduce((a,c)=>a+Math.log(c),0)/w.length)) : 0;
  for(let t=lastCov+1;t<L;t++) m[t]=m[t-1]*g;
  const early=D<=3 ? PROJ_EARLY : 1;
  const fut=path=>{ let s=0; for(let t=D;t<L;t++) s+=path(t)*W(t); return s*early; };
  const mid=soFar+a0*fut(t=>m[t]);
  const each=near.map(p=>soFar+a0*fut(t=>p.v.length>t ? p.v[t]/p.v[D-1] : m[t])).sort((x,y)=>x-y);
  const q=f=>each[Math.min(each.length-1, Math.floor(each.length*f))];
  return {mid, lo:Math.min(mid,q(0.1)), hi:Math.max(mid,q(0.9)), n:near.length, near:isNear, width};
}
// The second reading: what the same peers had banked by day D as a share of their total
// over this run's length -- "so far ÷ that share". On its own it misses more than
// projectRun (it ignores how strong the run still is), but its errors are different ones,
// and it barely moves on a single odd day.
function shareRun(v, key, peers, L, wt){
  const D=v.length, soFar=v.reduce((a,c)=>a+c,0);
  let {near}=projNear(key, peers, D);
  if(near.some(p=>p.v.length<L)) near=projNear(key, projMidRun(peers), D).near;   // a shorter peer: read it mid-run if(near.length<PROJ_MIN_PEERS || !(soFar>0)) return null;
  const lg=near.map(p=>{ let tot=0; for(let t=0;t<Math.min(L,p.v.length);t++) tot+=p.v[t];
    if(p.v.length<L) tot+=p.v[p.v.length-1]*(L-p.v.length)*0.8;   // a shorter peer: its last day, easing off
    const cum=p.v.slice(0,D).reduce((a,c)=>a+c,0); return cum>0 ? Math.log(tot/cum) : null; }).filter(x=>x!=null);
  if(lg.length<PROJ_MIN_PEERS) return null;
  const U=soFar*Math.exp(lg.reduce((a,c)=>a+c,0)/lg.length);        // in the game's rank value
  if(!wt) return U;
  // banked at this run's actual shares, the rest at its average share of the days to come
  const W=i=>wt[i] ?? 1, banked=v.reduce((a,c,i)=>a+c*W(i),0);
  let ws=0; for(let t=D;t<L;t++) ws+=W(t);
  return banked + (U-soFar)*(L>D ? ws/(L-D) : 1);
}
// What the page shows. projectRun anchors on the run's LATEST day, so one odd day swings it
// (Mitya, China: $12.2M → 7.0 → 8.0 → 7.2 on days 2–5, following a slow day 4 and a steep
// day 5). Two damping steps, both checked against the same leave-one-out backtest as above
// (~3,400 game-i and ~2,900 Qimai run-days, days 2–10, every game):
//   1. blend in shareRun at 20% (geometric), and
//   2. blend the result with the same reading made a day earlier, at 20%.
// Average miss vs the final: game-i 15.9% → 15.5%, Qimai 13.1% → 12.8% -- no worse on any
// day, and the weights picked on half the games held up on the other half. Average
// day-to-day move: game-i 9.5% → 6.9%, Qimai 9.5% → 6.7%. The peer range only held the final
// ~70% of the time; widened ×1.27 around the new mid it holds it ~80% on days 2–10, which is
// what a 10th–90th range should do. Also returns `prev`: the figure the page showed a day ago.
const PROJ_SHARE_W=0.2, PROJ_LAG_W=0.2, PROJ_BAND=1.27;
function projectBlend(v, key, peers, L, wt){
  const p=projectRun(v, key, peers, L, wt); if(!p) return null;
  const s=shareRun(v, key, peers, L, wt);
  return {p, mid: s>0 ? Math.exp((1-PROJ_SHARE_W)*Math.log(p.mid)+PROJ_SHARE_W*Math.log(s)) : p.mid};
}
function projectSmooth(v, key, peers, L, wt){
  const D=v.length, at=d=>d>=2 ? projectBlend(v.slice(0,d), key.slice(0,d), peers, L, wt) : null;
  const cur=at(D); if(!cur) return null;
  const lag=(c,pr)=>pr ? Math.exp((1-PROJ_LAG_W)*Math.log(c.mid)+PROJ_LAG_W*Math.log(pr.mid)) : c.mid;
  const p1=at(D-1), mid=lag(cur, p1);
  const b=cur.p, wl=Math.log(b.lo/b.mid), wh=Math.log(b.hi/b.mid);
  return {mid, lo:Math.min(mid, mid*Math.exp(PROJ_BAND*wl)), hi:Math.max(mid, mid*Math.exp(PROJ_BAND*wh)),
          n:b.n, near:b.near, width:b.width, prev:p1 ? lag(p1, at(D-2)) : null};
}
// Per-game caches for the projection (peer sets, accuracy), keyed on the game's data object so
// Compare's cross-game reads (withCtx) can't pick up another game's.
const _projCache=new WeakMap();
function projCache(){ let c=_projCache.get(state.data); if(!c){ c={acc:{}}; _projCache.set(state.data,c); } return c; }
function projPeerSet(src){
  const c=projCache(); if(c[src]) return c[src];
  const fin=state.data.banners.filter(o=>!o._synthetic && !o.pending && !o.ongoing);
  return (c[src] = src==="gi"
    ? fin.filter(o=>o.rev>0 && (o.rank_series||[]).length>=BURN_MIN_DAYS).map(o=>({v:o.rank_series.map(rankValue), key:o.rank_series, w:giShares(o)}))
    : fin.map(o=>qimaiPosted(o)).filter(d=>d.length>=BURN_MIN_DAYS && d.reduce((a,c)=>a+c,0)>0).map(d=>({v:d, key:d})));
}
// How far off this reading has been for THIS game: every finished run cut at day D, projected
// with the others as peers, against how it really finished. {med, inRange, n} or null.
function projAccuracy(src, D){
  const c=projCache(); const k=src+D; if(c.acc[k]!==undefined) return c.acc[k];
  const runs=projPeerSet(src), errs=[]; let inR=0;
  for(const r of runs){
    if(r.v.length<=D) continue;
    const pj=projectSmooth(r.v.slice(0,D), r.key.slice(0,D), runs.filter(p=>p!==r), r.v.length, r.w); if(!pj) continue;
    const fin=r.v.reduce((a,c,i)=>a+c*(r.w ? r.w[i] : 1),0); errs.push(Math.abs(pj.mid/fin-1)); if(fin>=pj.lo && fin<=pj.hi) inR++;
  }
  return (c.acc[k] = errs.length>=6 ? {med:_med(errs), inRange:inR/errs.length, n:errs.length} : null);
}
// "How sure is it": this game's typical miss on the run's own day, and how that shrinks with
// days -- the shakiest reading is the first one.
function projSureHTML(src, D){
  const pc=x=>`${Math.max(1,Math.round(x*100))}%`, a=projAccuracy(src, D);
  const steps=[2,5,10].map(d=>[d, projAccuracy(src,d)]).filter(([,x])=>x);
  if(!a && !steps.length) return "";
  const path=steps.length>=2 ? ` It is shakiest in the first days and firms up as the run goes on — for ${esc(gameName())} the typical miss is ${steps.map(([d,x],i)=>`<b>${pc(x.med)}</b> ${i?"by":"on"} day ${d}`).join(", ")}.` : "";
  return `<div class="bm-cap bm-sure"><b>How sure:</b> ${a?`made on day ${D}, this estimate has missed the final of ${esc(gameName())}'s finished banners by a median of <b>${pc(a.med)}</b>, and the final has landed inside the range ${Math.round(a.inRange*10)} times in 10.`:""}${path}</div>`;
}
// one-clause version for the verdicts / Compare tooltip
function projSureShort(src, D){
  const a=projAccuracy(src, D); if(!a) return "";
  return ` Made on day ${D}, this estimate has missed ${esc(gameName())}'s finished banners by a median of ${Math.max(1,Math.round(a.med*100))}%, less as the days add up.`;
}
// "Why it moved": against the figure the page showed a day ago, and the day that moved it.
function projMoveHTML(pj, fmt, why){
  if(pj.prev==null) return "";
  const r=pj.mid/pj.prev-1;
  const head=Math.abs(r)<0.01 ? `About the same as yesterday's <b>${fmt(pj.prev)}</b>`
    : `${r>0?"Up":"Down"} from <b>${fmt(pj.prev)}</b> yesterday (${r>0?"+":"−"}${Math.abs(Math.round(r*100))||"<1"}%)`;
  return `<div class="bm-cap bm-move">${head}${why?`: ${why}`:""}.</div>`;
}
// The latest day against the one before, and against what this game's peers usually kept
// from that day to the next. Same units as v; fmtDay renders a day's value.
function projDayWhy(v, key, src, fmtDay){
  const D=v.length; if(D<3 || !(v[D-2]>0)) return "";
  // peers as they stood the day before: what did they do next?
  const {near}=projNear(key.slice(0,D-1), projPeerSet(src), D-1);
  const nx=near.filter(p=>p.v.length>=D && p.v[D-2]>0 && p.key[D-1]!=null && p.key[D-2]!=null);
  const nm=esc(gameName());
  if(src==="gi"){
    const a=key[D-2], b=key[D-1]; if(a==null || b==null) return "";
    const mv = b>a ? `it slipped from #${a} to #${b}` : b<a ? `it climbed from #${a} to #${b}` : `it held #${b}`;
    if(nx.length<3) return mv;
    const typ=Math.round(a*_med(nx.map(p=>p.key[D-1]/p.key[D-2])));   // where a typical peer would be now
    const same=Math.abs(b-typ)<=Math.max(2, typ*0.06);
    return `${mv}${same ? `, about where a typical ${nm} banner would be` : b>typ ? `, further than usual (a typical ${nm} banner at #${a} is at about #${typ} the next day)` : `, holding up better than usual (a typical ${nm} banner at #${a} is at about #${typ} the next day)`}`;
  }
  const keep=v[D-1]/v[D-2], pct=Math.round((keep-1)*100);
  const typ=nx.length>=3 ? _med(nx.map(p=>p.v[D-1]/p.v[D-2])) : null;
  const vs = typ==null ? "" : Math.abs(keep-typ)<0.05 ? ", about what a typical banner keeps that day"
    : keep<typ ? `, a steeper drop than usual (a typical ${nm} banner keeps about ${Math.round(typ*100)}% from one day to the next here)`
               : `, holding up better than usual (a typical ${nm} banner keeps about ${Math.round(typ*100)}% from one day to the next here)`;
  return `day ${D} came in at <b>${fmtDay(v[D-1])}</b>, ${pct<0?`${-pct}% below`:pct>0?`${pct}% above`:"level with"} day ${D-1}${vs}`;
}
// A run whose LATEST day is below game-i's #200 has nothing for projectRun to anchor on (that day
// is worth 0 on game-i). Severian, day 7 (#138 → #32 → … → #191 → off) showed no projection at
// all. Read it instead from how this game's finished runs that also dropped off the chart around
// the same day carried on: each one's final over what it had banked by the same point after its
// drop. Most add next to nothing (ZZZ: Billy, Roxy, Clara, Promeia +0%), a few climb back (Norma
// +71%). Peers: drop day within ±3 of this run's, widening to ±6 and then any, until 4 qualify.
const PROJ_OFF_NEAR = [3, 6, Infinity];
const firstOffDay = r => r.findIndex((x,k)=>k>=2 && x==null);   // index of the first day below #200
function offChartProjection(b, s, L){
  const D=s.length; if(D<3 || s[D-1]!=null || !(b.rev>0)) return null;
  const d0=firstOffDay(s); if(d0<0) return null;
  const since=D-1-d0;                                            // days it has already spent off it
  const cand=state.data.banners.filter(o=>!o._synthetic && !o.pending && !o.ongoing && o.rev>0).map(o=>{
    const r=o.rank_series||[], f=firstOffDay(r); if(f<0 || f+since>=r.length-1) return null;
    const v=r.map(rankValue), w=giShares(o), n=Math.min(L, r.length); let tot=0, by=0;
    for(let t=0;t<n;t++){ const x=v[t]*(w[t] ?? 1); tot+=x; if(t<=f+since) by+=x; }
    return by>0 ? {f, g:tot/by} : null; }).filter(Boolean);
  let near=[]; for(const wd of PROJ_OFF_NEAR){ near=cand.filter(c=>Math.abs(c.f-d0)<=wd); if(near.length>=4) break; }
  if(near.length<PROJ_MIN_PEERS) return null;
  const g=near.map(c=>c.g).sort((x,y)=>x-y), q=f=>g[Math.min(g.length-1, Math.floor(g.length*f))], gm=_med(g);
  return {mid:b.rev*gm, lo:b.rev*Math.min(gm,q(0.1)), hi:b.rev*Math.max(gm,q(0.9)), gmed:gm, n:near.length,
          near:true, off:true, d0:d0+1, prev:null, D, L, rank:null};
}
// Where a projected final would sit among this game's banners: in its year and all-time, against
// the finished ones' totals and the other ongoing ones' own projections (val(x) gives each).
function projPlace(b, mid, val){
  const B=state.data.banners.filter(x=>!x._synthetic && !x.pending && (x===b || val(x)>0));
  const v=x=>x===b ? mid : val(x), yr=B.filter(x=>x.year===b.year);
  return {y:yr.filter(x=>x!==b && v(x)>mid).length+1, yof:yr.length, c:B.filter(x=>x!==b && v(x)>mid).length+1, cof:B.length, year:b.year};
}
const giPlace = (b, pj) => projPlace(b, pj.mid, x=>x.ongoing ? ((bannerProjection(x)||{}).mid ?? x.rev) : x.rev);
const qmPlace = (b, pj) => projPlace(b, pj.mid, x=>x.ongoing ? ((qimaiProjection(x)||{}).mid ?? bannerQimai(x).total) : bannerQimai(x).total);
const placeSub = r => `<span class="sub" title="#${r.y} of ${r.yof} banners in ${r.year} · #${r.c} of ${r.cof} all-time">#${r.y}/${r.yof} in ${r.year} · #${r.c}/${r.cof} all-time</span>`;
const placeTxt = r => `which would make it <b>#${r.y}</b> of ${r.year}'s ${r.yof} banners and <b>#${r.c}</b> of ${r.cof} all-time`;
// game-i: a run's projected final total (億G). Its daily values are rank values scaled so they
// add up to game-i's figure so far; peers are this game's finished runs at a similar rank.
function bannerProjection(b){
  if(b._bproj!==undefined && b._bproj.data===state.data) return b._bproj.v;
  const set=x=>{ b._bproj={data:state.data, v:x}; return x; };
  const s=b.rank_series||[], v=s.map(rankValue);
  const L=Math.round((Date.parse(b.end)-Date.parse(b.start))/864e5)+1;
  // its share of every day of its run, the days still to come included: who it will share
  // them with is on the schedule (Tangtang's rerun has Argent Flow beside it to the end)
  const wt=giShares(b, L), sum=v.reduce((a,c,i)=>a+c*wt[i],0);
  if(!b.ongoing || !(b.rev>0) || sum<=0) return set(null);
  const p=projectSmooth(v, s, projPeerSet("gi"), L, wt); if(!p) return set(offChartProjection(b, s, L));
  // 億G per rank-value unit, this run. Yesterday's figure is put on today's scale: game-i's
  // total grows by the value of each day's rank, so the scale itself barely moves.
  const k=b.rev/sum;
  return set({mid:p.mid*k, lo:p.lo*k, hi:p.hi*k, prev:p.prev==null?null:p.prev*k, n:p.n, near:p.near, width:p.width, D:s.length, L, rank:s[s.length-1]});
}
// "the N banners that were …" — the peer group as it was picked: the rank band it came from.
function projPeersTxt(pj, nm){
  if(pj.off) return `the ${pj.n} finished ${nm} banners that also dropped below game-i's #200 around day ${pj.d0}`;
  if(!pj.near) return `the ${pj.n} finished ${nm} banners that ran at least this long`;
  const lo=Math.max(1,Math.round(pj.rank/pj.width)), hi=Math.min(200,Math.round(pj.rank*pj.width));
  return `the ${pj.n} finished ${nm} banners that were between #${lo} and #${hi} on day ${pj.D}`;
}
// "near X — between lo and hi". When the range leans hard one way (Aha, day 4: $17.0M within
// $12.8M–$35.0M, the top set by Seele's 2023 run alone), "between" alone reads as if the mid were
// wrong, so say which end is the outlier. Lopsided = one side over twice the other, in log terms.
function projRangeTxt(pj, F, tail){
  const up=Math.log(pj.hi/pj.mid), dn=Math.log(pj.mid/pj.lo);
  const head=`near <b>${F(pj.mid)}</b>`;
  if(up>0 && up>2*dn) return `${head}. The range is <b>${F(pj.lo)}</b> to <b>${F(pj.hi)}</b>, and it leans high: the strongest of them kept earning far longer than the rest, so the top end is what happens if this one does too.`;
  if(dn>0 && dn>2*up) return `${head}. The range is <b>${F(pj.lo)}</b> to <b>${F(pj.hi)}</b>, and it leans low: the weakest of them faded far faster than the rest, so the bottom end is what happens if this one does too.`;
  return `${head} — between <b>${F(pj.lo)}</b> and <b>${F(pj.hi)}</b>${tail||"."}`;
}
// Qimai: the same on its measured China-iPhone dollars (posted days only).
function qimaiPosted(b){ const bd=qimaiBD(b); return bd ? bd.days.filter(d=>!d.noData).map(d=>d.add) : []; }
function qimaiProjection(b){
  if(b._qproj!==undefined) return b._qproj;
  const v=qimaiPosted(b), L=Math.round((Date.parse(b.end)-Date.parse(b.start))/864e5)+1;
  if(!b.ongoing || !v.length) return (b._qproj=null);
  const p=projectSmooth(v, v, projPeerSet("qm"), L); if(!p) return (b._qproj=null);
  return (b._qproj=Object.assign(p, {D:v.length, L}));
}

function burnBlock(b){
  const bo=burnout(b);
  // A finished run needs enough days for its shares to mean anything; a run still
  // going is the case this block is most useful for, so it gets in from day 2 and
  // the projection carries its own (wide, early) range.
  if(!bo || (!b.ongoing && bo.days<8)) return "";
  const pc=x=>Math.round(x*100)+"%";
  const stats=`<div class="bm-stats bm-share3 bm-burn">
    <div class="bm-stat"><span class="l">First 3 days</span><span class="v">${pc(bo.d3)}</span></div>
    <div class="bm-stat"><span class="l">First week</span><span class="v">${pc(bo.d7)}</span></div>
    <div class="bm-stat"><span class="l">Half earned by</span><span class="v">Day ${bo.half}</span></div>
  </div>`;
  if(b.ongoing){
    // Shares of a total that doesn't exist yet are meaningless, so the tiles change:
    // where the run is, what this game has usually banked by now, and where that puts it.
    const D=bo.days, scheduled=Math.round((Date.parse(b.end)-Date.parse(b.start))/864e5)+1;
    const pj=bannerProjection(b);
    if(!pj){
      const last=(b.rank_series||[])[D-1];
      return `<div class="bm-cap">This run is <b>still going</b> — day <b>${D}</b> of ${scheduled}.
        ${last==null&&D>=2?`Its latest day sat below game-i's #200, where a banner earns nothing, so it holds at <b>${giPar(b)}</b> unless it climbs back.`
          :`There isn't enough finished history for ${esc(gameName())} to say where it lands yet.`}</div>`;
    }
    return `<div class="bm-stats bm-share3 bm-burn">
      <div class="bm-stat"><span class="l">Day</span><span class="v">${D} of ${scheduled}</span></div>
      <div class="bm-stat"><span class="l">Latest iOS rank</span><span class="v">${pj.off?"below #200":`#${pj.rank}`}</span></div>
      <div class="bm-stat sum"><span class="l">Tracking towards</span><span class="v">${G(pj.mid)}</span>${placeSub(giPlace(b, pj))}</div>
    </div>
    ${projMoveHTML(pj, G, projDayWhy((b.rank_series||[]).map(rankValue), b.rank_series||[], "gi"))}
    ${pj.off
      ? `<div class="bm-cap">Its latest day sat below game-i's #200, where game-i adds nothing for the day, with <b>${giPar(b)}</b> banked and <b>${scheduled-D}</b> days still to run:
      ${projPeersTxt(pj, esc(gameName()))} went on to add a median of <b>+${Math.round((pj.gmed-1)*100)}%</b> from there, which puts this one ${projRangeTxt(pj, G, ", depending on which of them it follows.")}</div>`
      : `<div class="bm-cap">At <b>#${pj.rank}</b> on day <b>${D}</b> with <b>${giPar(b)}</b> banked, and <b>${scheduled-D}</b> days still to run:
      ${projPeersTxt(pj, esc(gameName()))} carried on in a way that puts this one ${projRangeTxt(pj, G, ", depending on which of them it follows.")}</div>
    ${projSureHTML("gi", D)}`}`;
  }
  const g=gameBurn();
  if(!g) return stats;
  // A short run's first week is structurally a bigger slice of it than a three-week
  // run's, so comparing the two would be meaningless. Say so rather than going quiet.
  if(bo.days<BURN_MIN_DAYS) return stats+`<div class="bm-cap">At <b>${bo.days} days</b> this run is too short to line up against ${esc(gameName())}'s longer banners — a shorter run packs more of itself into its first week by definition.</div>`;
  const d=(bo.d7-g.med)*100;
  const verdict = Math.abs(d)<5 ? `right about typical for ${esc(gameName())}`
    : d>0 ? `<b>more front-loaded</b> than a typical ${esc(gameName())} banner`
          : `<b>a longer tail</b> than a typical ${esc(gameName())} banner`;
  // all three shares, so the reader can see WHICH part of the curve is unusual
  const gap=(mine,norm)=>{const k=Math.round((mine-norm)*100);
    return Math.abs(k)<4 ? "about the same" : `<b>${Math.abs(k)} points ${k>0?"more":"less"}</b>`;};
  return stats+`<div class="bm-cap">${verdict}. Across ${g.n} finished ${esc(gameName())} banners the
    usual one takes <b>${Math.round(g.med3*100)}%</b> in its first 3 days (this one ${gap(bo.d3,g.med3)}),
    <b>${Math.round(g.med*100)}%</b> in its first week (${gap(bo.d7,g.med)}), and is half done by
    day <b>${g.medHalf}</b> against this one's day <b>${bo.half}</b>.</div>`;
}

function dailyBreakdown(b){
  const s=b.rank_series||[]; if(!s.length) return null;
  const raw=revShape(b), sum=raw.reduce((a,c)=>a+c,0);
  if(sum<=0) return null;
  const all=state.data.banners, DAY=864e5, s0=Date.parse(b.start);
  let cum=0, cumC=0;
  // the cloud app's part of each day (months it was out), adding up to its part of the banner
  const cRaw=raw.map((w,i)=>w*(1-1/jpDayK(b,i))), cSum=cRaw.reduce((a,c)=>a+c,0), cp=jpCloudPart(b);
  const own=jpOwn(b), tk=midRunTaker(b);
  const days=s.map((rank,i)=>{ const add=b.rev*raw[i]/sum; cum+=add;
    const c=cSum>0 ? cp*cRaw[i]/cSum : 0; cumC+=c;
    const t=s0+i*DAY;
    const shared=all.some(o=>o!==b && !o._synthetic && o._runs && runsOn(o,t) && runsOn(b,t));
    // A banner taken off the store for part of its window (game-i lists it as two
    // periods -- HSR paused Himeko Nova for Rin & Gilgamesh's first days) earns nothing
    // on those days, but the chart rank isn't "below #200": it belongs to whoever ran.
    const paused = b._runs && b._runs.length>1 && !runsOn(b,t);
    const by = paused ? (all.find(o=>o!==b && !o._synthetic && o._runs && runsOn(o,t))||tk)
             : (own[i]==null&&rank!=null ? tk : null);
    // the game's rank that day: its own series' (a mid-run launch's day), or, on a paused day,
    // the series of the banner that ran instead
    const gr = rank!=null ? rank : (by && by.rank_series ? by.rank_series[Math.round((t-Date.parse(by.start))/DAY)] : null);
    return {i,rank:own[i],add,cum,c,cumC,shared,paused,other:by?takerName(by):null,otherShort:by?shortTaker(by):null,
            gameRank: own[i]==null && by ? (gr ?? null) : null}; });
  return {days};
}
function buildupSVG(bd,b,fmt=G,hitAttr="day"){
  const days=bd.days, n=days.length;
  // pending (no-Qimai-data-yet) days are drawn as nothing — the line/dots stop at the last
  // day Qimai has posted, and the total is that last real cumulative, not a padded 0-day.
  const drawn=days.filter(d=>!d.noData);
  const total=drawn.length?drawn[drawn.length-1].cum:(b.rev||1);
  const ph=isPhone(), W=ph?340:680,H=ph?210:180,ML=52,MR=14,MT=12,MB=26, pW=W-ML-MR, pH=H-MT-MB, dr=ph?2:3;
  const xOf=i=> n>1 ? ML+(i/(n-1))*pW : ML+pW/2;
  const yOf=v=> MT+(1-v/total)*pH;
  const grid=[0,.25,.5,.75,1].map(fr=>{const v=total*fr,y=yOf(v);
    return `<line class="grid" x1="${ML}" y1="${y.toFixed(1)}" x2="${W-MR}" y2="${y.toFixed(1)}"/>`+
      `<text class="axislbl" x="${ML-6}" y="${(y+3).toFixed(1)}" text-anchor="end">${fmt(v)}</text>`;}).join("");
  const bw=Math.min(16, pW/n*0.7);
  const bars=days.map(d=>{ if(d.add<=0||d.noData) return ""; const x=xOf(d.i);
    const top=MT+(1-d.add/total)*pH, h=MT+pH-top;
    return `<rect class="bu-bar${d.shared?' shr':''}" x="${(x-bw/2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0,h).toFixed(1)}" rx="2"/>`
      + (d.c>0 ? `<rect class="bu-cloud" x="${(x-bw/2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0,Math.min(h, d.c/total*pH)).toFixed(1)}" rx="2"/>` : "");}).join("");
  const line=drawn.map((d,k)=>(k?"L":"M")+xOf(d.i).toFixed(1)+" "+yOf(d.cum).toFixed(1)).join(" ");
  const cdots=drawn.map(d=>`<circle class="rc-dot" cx="${xOf(d.i).toFixed(1)}" cy="${yOf(d.cum).toFixed(1)}" r="${dr}"/>`).join("");
  const hits=drawn.map(d=>`<circle class="rc-hit" data-${hitAttr}="${d.i}" cx="${xOf(d.i).toFixed(1)}" cy="${yOf(d.cum).toFixed(1)}" r="9"/>`).join("");
  const xIdx=[...new Set([0,Math.round((n-1)/2),n-1])];
  const lbl=i=>days[i]&&days[i].iso?isoMD(days[i].iso):dayLabel(i);   // chart's own dates when it carries them
  const xt=xIdx.map(i=>`<text class="axislbl" x="${xOf(i).toFixed(1)}" y="${H-8}" text-anchor="middle">${lbl(i)}</text>`).join("");
  return `<svg class="rcsvg buildup" viewBox="0 0 ${W} ${H}" role="img" style="--acc:${barColor(b)}">
    ${grid}${bars}<path class="bu-line" d="${line}"/>${cdots}${hits}${xt}</svg>${days.some(d=>d.c>0)?`<div class="bu-key"><span class="cloudkey plain" aria-hidden="true"></span> light top of a bar = the cloud app's part of that day</div>`:""}`;
}
function dailyTable(bd,fmt=G,rankHdr="iOS&nbsp;rank"){
  const cell=d=>`<tr>
    <td class="l">${d.iso?isoMD(d.iso):dayLabel(d.i)}</td>`
    + (d.noData
      ? `<td colspan="3" class="muted qbu-nodata">no data yet</td>`
      : `<td class="rk">${d.rank!=null?'#'+d.rank
          : d.paused&&d.other?`<span class="muted" title="Banner paused: ${esc(d.other)} ran alone on this day, so the chart rank was theirs and this banner earned nothing">${d.gameRank!=null?`#${d.gameRank} · `:""}paused · ${esc(d.otherShort||d.other)}</span>`
          : d.other?`<span class="muted" title="${esc(d.other)} opened mid-run: the game's rank from this day is lifted by that launch, so it isn't counted as this banner's peak">${d.gameRank!=null?`#${d.gameRank} `:""}→ ${esc(d.otherShort||d.other)}</span>`
          : '<span class="muted">200+</span>'}</td>`
        + `<td>${d.add>=0.005?fmt(d.add)+cvSub(d.add, d.c||0, fmt):'<span class="muted">—</span>'}</td>`
        + `<td>${fmt(d.cum)}${cvSub(d.cum, d.cumC||0, fmt)}</td>`)
    + `</tr>`;
  // Dealt across two columns like the China rank table. A run is 20-30 days, which
  // is a tall scroller in one column and fits without scrolling in two. Two rather
  // than three because each column carries four fields, not two.
  const per=Math.ceil(bd.days.length/2);
  const cols=[];
  for(let i=0;i<bd.days.length;i+=per)
    cols.push(`<div class="bm-rtcol"><table class="bm-table">
      <thead><tr><th class="l">Date</th><th>${rankHdr}</th><th>+Est.</th><th>Cumulative</th></tr></thead>
      <tbody>${bd.days.slice(i,i+per).map(cell).join("")}</tbody></table></div>`);
  return `<div class="bm-tablewrap bm-rtcols cols2">${cols.join("")}</div>`;
}

// Sensor Tower detail for the banner modal: the assumption, every month the run
// touched (game-i share × real ST monthly total = assumed contribution), who else
// ran that month, and the summed total. Handles no-data / partial-run states.
// How a month's blended share is built, shown inline in the ST/CN breakdowns. When Qimai
// data exists for the month it's game-i% and Qimai% averaged; otherwise game-i alone.
// compact percent-only version of the blend, for the tight month-modal sub-lines
function pctSub(it){ const p=x=>Math.round(x*100)+"%", mode=shareMode(it);
  if(mode==="both") return `game-i ${p(it.giShare)} · Qimai ${p(it.qmShare)} → ${p(it.share)} of month`;
  return `${p(it.share)} of the month`; }
function shareMath(m){
  // both sides are the main apps: Sensor Tower and Global are split without the cloud app
  const p=x=>Math.round(x*100)+"%", mode=shareMode(m), kc=m.jpC||0, jp=G(m.jp*(1-kc)), mn=kc>0?" (main app)":"";
  if(mode==="both")
    return `game-i${mn} <b>${jp}</b> = <b>${p(m.giShare)}</b> · Qimai${cloudIn()?" (main app)":""} <b>${fmtUSD(m.qmRev)}</b> = <b>${p(m.qmShare)}</b> → blended <b>${p(m.share)}</b>`
      + (m.giShare<=0?` <span class="muted">(below game-i's #200, so its ¥0 halves the Qimai share)</span>`:"");
  return `<b>${jp}</b> JP${mn} = <b>${p(m.share)}</b> of the month`;
}
function bannerSTBlock(b){
  if(b._synthetic) return "";
  const st=bannerST(b), bm=state.monthly||{};
  const head=`<h3>Sensor Tower — assumed combined revenue</h3>`;
  const how=`<p class="bm-note bm-recon">Sensor Tower publishes only <b>${esc(gameName())}</b>'s <b>monthly worldwide</b> total, not per-banner. We give this banner the same <b>slice</b> of that total as it took of the month's daily revenue — read from <b>two daily sources</b>, game-i's Japan split and Qimai's China-iPhone split, <b>averaged where both exist</b> (game-i alone otherwise) — and add those slices across every month it ran.</p>`;
  if(!st.hasData){
    return head+how+`<p class="bm-note"><b>No Sensor Tower data yet.</b> This run is either before the reports began (Oct 2021) or entirely within months not yet published. A figure will appear here once a monthly report covers its run.</p>`;
  }
  const c=barColor(b);
  const stMonths=st.covered+st.missing;
  const headline=`<div class="bm-headline">
    <span><span class="l">Assumed combined revenue${st.partial?" so far":""}</span><div class="v">≈${fmtUSD(st.total)}</div></span>
    <span class="sub">${st.covered} of ${stMonths} month${stMonths>1?"s":""} covered · US$, worldwide, mobile</span></div>
    ${placementLine(b, placeVal.st, false, "Worldwide revenue")}`;
  const rows=st.months.map(m=>{
    const ym=m.ym, lab=`${MONTHS[+ym.slice(5,7)-1]} ${ym.slice(0,4)}`;
    const co=((bm[ym]&&bm[ym].banners)||[]).filter(x=>x.i!==b._i && x.rev>0.001)
      .sort((a,d)=>d.rev-a.rev).map(x=>{ const ob=state.data.banners[x.i];
        return `<span class="bm-cochip" style="--av-ring:${barColor(ob)}"><span class="bm-coav">${avatarHTML(ob)}</span>${esc(x.name)}</span>`; });
    const coStr = co.length ? co.join("") : `<span class="muted">ran solo this month</span>`;
    const pct=Math.round(m.share*100);
    const barW=Math.max(2, m.share*100);
    if(m.contrib==null){
      return `<div class="bm-stm">
        <div class="bm-stm-top"><span class="mo">${lab}</span><span class="v muted" title="Sensor Tower hasn't published this month yet">not yet reported</span></div>
        <div class="bm-stm-math">${shareMath(m)} of the month — combined figure lands when the ${lab} report is out.</div>
        <div class="bm-stm-co"><span class="bm-co-l">Shared the month with</span> ${coStr}</div></div>`;
    }
    return `<div class="bm-stm">
      <div class="bm-stm-top"><span class="mo">${lab}</span><span class="v">≈${fmtUSD(m.contrib)}</span></div>
      <div class="bm-stm-mbar"><span class="bm-stm-mfill" style="width:${barW.toFixed(1)}%;background:${c}"></span></div>
      <div class="bm-stm-math">${shareMath(m)} × <b>${fmtUSD(m.stMonth)}</b> combined ⟶ <b>≈${fmtUSD(m.contrib)}</b></div>
      <div class="bm-stm-co"><span class="bm-co-l">Shared the month with</span> ${coStr}</div></div>`;
  }).join("");
  const partial = st.partial
    ? `<p class="bm-note"><b>Partial run.</b> Sensor Tower covers <b>${st.covered}</b> of the <b>${st.covered+st.missing}</b> months this banner ran — the total above counts only the covered months and will grow as later reports land.</p>`
    : "";
  return head+how+headline+partial+[...new Set(st.months.filter(m=>m.contrib!=null).map(m=>m.ym))].map(stNoteHTML).join("")+`<div class="bm-stmlist">${rows}</div>`;
}
function gameName(){ const g=(state.games||[]).find(x=>x.game===state.tag); return g?g.name:state.tag; }

// rank a banner among all (and its year's) banners by assumed combined ST total
function stRankInfo(b){
  const all=(state.data.banners||[]).filter(x=>!x._synthetic && bannerST(x).hasData);
  const t=bannerST(b).total;
  const yr=all.filter(x=>x.year===b.year);
  return {
    cum: all.filter(x=>bannerST(x).total>t).length+1, cumtot: all.length,
    yrank: yr.filter(x=>bannerST(x).total>t).length+1, ytot: yr.length,
  };
}

function cnRankInfo(b){
  const mid=x=>{ const c=bannerCN(x); return (c.lo+c.hi)/2; };
  const all=(state.data.banners||[]).filter(x=>!x._synthetic && bannerCN(x).hasData);
  const t=mid(b), yr=all.filter(x=>x.year===b.year);
  return {cum: all.filter(x=>mid(x)>t).length+1, cumtot: all.length,
          yrank: yr.filter(x=>mid(x)>t).length+1, ytot: yr.length};
}

// ST-valued "shared with concurrent banners" split. The per-banner combined total
// is game-i's daily shape scaled to Sensor Tower's monthly totals, so it inherits the
// same solo/shared proportion (_share.revFrac) that game-i's daily rank split produces.
// "Ran alongside" line as avatar chips (same chip style as the month "Shared with")
function alongsideChips(sh){
  const chips=sh.with.map(x=>`<span class="bm-cochip" style="--av-ring:${barColor(x.o)}"><span class="bm-coav">${avatarHTML(x.o)}</span>${esc(x.name)} <span class="muted">${x.days}d</span></span>`).join("");
  return `<div class="bm-note bm-recon bm-along"><span class="bm-co-l">Ran alongside</span>${chips}</div>`;
}
function bannerSTShareBlock(b){
  const sh=b._share, st=bannerST(b);
  if(!sh || !sh.on || !st.hasData) return "";
  const sharedRev=st.total*sh.mainFrac, soloRev=st.total-sharedRev;
  return `<h3>Shared with concurrent banners</h3>
    <p class="bm-note">The combined figure inherits game-i's daily split — a day two or more banners ran is divided between them (equally, first day +80%, last day −80%). This one overlapped <b>${sh.with.length}</b> other banner${sh.with.length>1?"s":""} on <b>${sh.days}</b> of its ${sh.totalDays} days (up to a <b>${sh.maxN}-way</b> split), so the same <b>${Math.round(sh.revFrac*100)}%</b> of its combined total falls in shared days.</p>
    <div class="bm-stats bm-share3">
      <div class="bm-stat"><span class="l">On its own</span><span class="v">≈${fmtUSD(soloRev)}</span></div>
      <div class="bm-stat"><span class="l">While shared</span><span class="v">≈${fmtUSD(sharedRev)}</span></div>
      <div class="bm-stat sum"><span class="l">Total${st.partial?" so far":""}</span><span class="v">≈${fmtUSD(st.total)}</span></div>
    </div>
    ${alongsideChips(sh)}`;
}

// Sensor Tower view for the banner modal: ST-valued stat tiles + the detailed month breakdown
// The Global tab of a banner card: the same month-by-month arithmetic the ST tab shows,
// with the range kept intact and the metric label printed per month so a run that
// straddles the Nov 2023 basis change is obvious rather than silently averaged.
// ---- China iOS chart, day by day -------------------------------------------------
// data/ranks/cn_ios_series.json, read from Qimai's rank-trend chart (scripts/fetch_qimai_ranks.py):
//   games[tag][date] = the game's rank at the END of that China day
//   best[tag][date]  = the BEST rank it reached at any point that day
//   covered[tag]     = [first, last] date read for that game
// Inside a game's covered span a date with no rank is a real reading -- the game sat BELOW
// the chart's 200 places -- while a date outside it simply hasn't been read.
function cnCovered(tag, iso){
  const R=state.cnrank, c=R&&R.covered&&R.covered[tag];
  return c ? (iso>=c[0] && iso<=c[1]) : !!(R&&R.days&&R.days[iso]);
}
const CN_SRC_NAME={qimai:"Qimai"};
// Days the China server runs AHEAD of the global/JP banner calendar for this game (0 when
// servers are in sync). Written into qimai.json by scripts/build_qimai.py (CN_LEAD), and
// used to line the China rank window up with the banner's ACTUAL China run — same shift
// build_qimai applies to the China revenue, so rank and revenue share one window.
function cnLead(tag){ const g=state.qimai&&state.qimai.games&&state.qimai.games[tag||state.tag];
  return (g&&g.cn_lead)||0; }
// A game whose China edition ran its OWN banner order for a while (build_qimai CN_SCHEDULE —
// e.g. CZN launched in China with Fei early, then Heidemarie, then Tenebria, and has matched the
// global calendar since `sync`). For a banner from before `sync`, its China run is the window
// build_qimai gave it (qimai.json banners[i].start + daily length) — or none at all.
function cnSchedule(tag){ const g=state.qimai&&state.qimai.games&&state.qimai.games[tag||state.tag];
  return (g&&g.cn_schedule)||null; }
// "Fei, then Heidemarie, then Tenebria" — the China edition's own early order, from its schedule
function cnScheduleOrder(){ const sc=cnSchedule(); if(!sc) return "";
  return sc.runs.map(([head])=>{ const b=state.data.banners.find(x=>!x._synthetic && x.name.split(/[&・]/)[0]===head);
    return b&&b.agents&&b.agents[0] ? b.agents[0] : head; }).join(", then "); }
function cnWindow(b){
  const sc=cnSchedule(); if(!sc || b.start>=sc.sync) return null;
  const e=state.qimai.games[state.tag].banners[b._i];
  if(!e || !e.daily || !e.daily.length) return {none:true};
  const z=new Date(e.start+"T00:00:00"); z.setDate(z.getDate()+e.daily.length-1);
  return {start:e.start, end:z.getFullYear()+"-"+String(z.getMonth()+1).padStart(2,"0")+"-"+String(z.getDate()).padStart(2,"0")};
}
// A banner's last China day. When another banner STARTS on this one's end date (a same-day
// handover — Endfield, Genshin, HSR... all do it), that day's China chart is the newcomer's
// launch (Yvonne rerun's last day read #13 — that was Si), so it belongs to the incoming banner
// and the outgoing run stops the day before. scripts/build_qimai.py cuts the Qimai revenue the
// same way. Japan keeps the day: game-i's midnight-JST reading still shows the outgoing banner.
function cnRunEnd(b){
  const e=b.end;
  const handover=(state.data.banners||[]).some(o=>o!==b && !o._synthetic && o.start===e && o.start>b.start);
  if(!handover) return e;
  const d=new Date(e+"T00:00:00"); d.setDate(d.getDate()-1);
  return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}
// The banner that opens INSIDE this one's run (not a same-day start, not a handover), if any.
// From its first day the game's chart rank is that newcomer's launch, not this banner's: game-i
// and the China chart both list the GAME's rank on every banner running that day, so Endfield's
// Tangtang rerun "peaked" at #43 / #64 on Argent Flow's launch. Used by cnRunSeries and jpOwn.
function midRunTaker(b){
  if(b._taker!==undefined) return b._taker;
  const t=(state.data.banners||[]).filter(o=>o!==b && !o._synthetic && !o.pending && o.start>b.start && o.start<b.end)
    .sort((x,y)=>x.start<y.start?-1:x.start>y.start?1:0)[0]||null;
  return (b._taker=t);
}
const takerName=t=>t?((t.agents&&t.agents.length)?t.agents.join(" & "):(t.en||t.name)):null;
// table-cell form: the headliner only ("Rin Tohsaka" for Rin & Gilgamesh); the full
// name rides in the cell's tooltip
const shortTaker=t=>t?((t.agents&&t.agents.length)?t.agents[0]:(t.en||t.name)):null;
// Japan's chart rank as this banner's OWN: rank_series with the days after a mid-run launch
// blanked. Rank stats (peaks, top-10 days, Compare's rank measures) use this; the revenue
// reconstruction keeps the full rank_series, since game-i's total covers those days.
function jpOwn(b){
  if(b._jpOwn) return b._jpOwn;
  const s=b.rank_series||[], t=midRunTaker(b);
  if(!t) return (b._jpOwn=s);
  // Japan's reading is game-i's midnight one, so the newcomer's first day still shows the rank
  // from before it went live (Twilight Serenity's 12/11: #170, Where Silverwings Rest's own slide);
  // the lift starts the day after
  const k=Math.round((Date.parse(t.start)-Date.parse(b.start))/864e5);
  return (b._jpOwn=s.map((v,i)=>i>k?null:v));
}
function cnRunSeries(b){
  const R=state.cnrank; if(!R||!R.games||!R.days) return null;
  const g=R.games[state.tag]; if(!g) return null;
  const bst=(R.best&&R.best[state.tag])||{};
  const iso=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
  const out=[]; let any=false;
  const lead=cnLead();   // shift the run window back to the banner's China dates
  const win=cnWindow(b); if(win&&win.none) return null;   // never ran in China
  const d=new Date((win?win.start:b.start)+"T00:00:00"), end=new Date((win?win.end:cnRunEnd(b))+"T00:00:00"), today=new Date();
  if(lead && !win){ d.setDate(d.getDate()-lead); end.setDate(end.getDate()-lead); }
  // A banner that opens INSIDE this run (not a same-day start, not a handover) takes the game's
  // China chart from its first day: Endfield's Tangtang rerun "peaked" at #43, but #43 was Argent
  // Flow's launch on 11/5. From then on the running banner has no chart rank of its own (the day
  // keeps its revenue, which build_qimai holds at the pre-launch trend). Same rule as the Qimai split.
  const taker=win?null:midRunTaker(b), tName=takerName(taker);
  while(d<=end&&d<=today){
    const k=iso(d), day=cnCovered(state.tag,k) ? (R.days[k]||[200,"qimai"]) : null;
    if(day) any=true;
    const gl=new Date(d); gl.setDate(gl.getDate()+(win?0:lead));      // the day on the global calendar
    const taken=taker && iso(gl)>=taker.start;
    const rank=!taken&&g[k]!=null?g[k]:null;
    // best = the day's intraday best; falls back to the end-of-day rank where Qimai has no separate best.
    // Qimai's day starts with a 00:00 reading, which is just the PREVIOUS day's close — so on a
    // falling day the "best" is only yesterday carried over (Si: closed 10/15 at #13, opened 10/16
    // at #13, closed it at #27 — the 16th never reached #13 on its own). Such a carry-over is
    // dropped and the day falls back to its end-of-day rank, so a peak is never counted twice.
    const pv=new Date(d); pv.setDate(pv.getDate()-1); const prev=g[iso(pv)];
    let best=taken?null:(bst[k]!=null?bst[k]:rank);
    if(best!=null && prev!=null && best===prev && rank!==best) best=rank;
    out.push({iso:k, rank, best:best!=null&&rank!=null?Math.min(best,rank):best, raw:bst[k]!=null?bst[k]:null,
              depth:day?day[0]:null, src:day?day[1]:null, byOther:taken?tName:null,
              game:taken&&g[k]!=null?g[k]:null});        // the game's rank on a day the launch took
    d.setDate(d.getDate()+1);
  }
  return any?out:null;
}
// The China rank to DISPLAY each day: the end-of-day rank, except on the run's peak day,
// which shows the peak itself (Qimai's best reading that day) — so the line, its dots, the
// daily tables and the hover all put the peak on the day it happened (HSR's Aventurine •
// Waveflair: 9/13 reads #19, its peak, not the #27 it closed at). Stats keep end-of-day.
function cnPeakIdx(run){
  let pi=-1, pv=Infinity;
  (run||[]).forEach((x,i)=>{ const r=x.best!=null?x.best:x.rank; if(r!=null && r<pv){ pv=r; pi=i; } });
  return pi;
}
function cnShown(run){
  const pi=cnPeakIdx(run);
  return (run||[]).map((x,i)=> i===pi ? (x.best!=null?x.best:x.rank) : x.rank);
}
function cnRankSVG(run,b){
  const shown=cnShown(run);
  const known=run.map((x,i)=>[i,shown[i]]).filter(([,r])=>r!=null);
  if(!known.length) return "";
  // days another banner's launch took: the game's rank, drawn faded (never this banner's peak)
  const isL=i=>shown[i]==null && run[i] && run[i].byOther && run[i].game!=null;
  const lifted=run.map((x,i)=>[i,x.game]).filter(([i])=>isL(i));
  const n=run.length, worst=Math.max(...known.map(([,r])=>r), ...lifted.map(([,r])=>r));
  const ymax = worst<=10?10 : worst<=20?20 : worst<=30?30 : worst<=50?50 : worst<=100?100 : 200;
  const ph=isPhone(), W=ph?340:680,H=230,ML=38,MR=14,MT=16,MB=26,pW=W-ML-MR,pH=H-MT-MB, dr=ph?2:3;
  const xOf=i=> n>1 ? ML+(i/(n-1))*pW : ML+pW/2;
  const yOf=r=> MT+((r-1)/(ymax-1))*pH;
  const grid=[...new Set([1,Math.round(ymax/4),Math.round(ymax/2),Math.round(3*ymax/4),ymax])]
    .map(r=>{const y=yOf(r);
      return `<line class="grid" x1="${ML}" y1="${y.toFixed(1)}" x2="${W-MR}" y2="${y.toFixed(1)}"/>`
        +`<text class="axislbl" x="${ML-6}" y="${(y+3).toFixed(1)}" text-anchor="end">#${r}</text>`;}).join("");
  const xt=[...new Set([0,Math.round((n-1)/3),Math.round(2*(n-1)/3),n-1])]
    .map(i=>`<text class="axislbl" x="${xOf(i).toFixed(1)}" y="${H-8}" text-anchor="middle">${run[i]&&run[i].iso?isoMD(run[i].iso):dayLabel(i)}</text>`).join("");
  let d="",pen=false;
  run.forEach((x,i)=>{ const r=shown[i]; if(r==null){pen=false;return;} const px=xOf(i),py=yOf(r);
    d+=`${pen?"L":"M"}${px.toFixed(1)} ${py.toFixed(1)}`; pen=true; });
  const dots=known.map(([i,r])=>`<circle class="rc-dot" cx="${xOf(i).toFixed(1)}" cy="${yOf(r).toFixed(1)}" r="${dr}"/>`).join("");
  let d2="",pen2=false;
  run.forEach((x,i)=>{ if(!isL(i)){pen2=false;return;}
    if(!pen2 && i>0 && shown[i-1]!=null) d2+=`M${xOf(i-1).toFixed(1)} ${yOf(shown[i-1]).toFixed(1)}`, pen2=true;
    d2+=`${pen2?"L":"M"}${xOf(i).toFixed(1)} ${yOf(x.game).toFixed(1)}`; pen2=true; });
  const ldots=lifted.map(([i,r])=>`<circle class="rc-dot rc-lift" cx="${xOf(i).toFixed(1)}" cy="${yOf(r).toFixed(1)}" r="${dr}"/>`).join("");
  // days the chart is known but the game wasn't on it: a tick along the bottom
  const below=run.map((x,i)=>x.depth!=null&&shown[i]==null&&!x.byOther
    ? `<line class="grid" x1="${xOf(i).toFixed(1)}" y1="${(H-MB-3).toFixed(1)}" x2="${xOf(i).toFixed(1)}" y2="${(H-MB).toFixed(1)}"/>`:"").join("");
  // the peak — the best rank reached at ANY point of a day, the same figure the caption and the
  // placement line use — is now the plotted point of its own day (cnShown)
  const pi=cnPeakIdx(run), pv=shown[pi];
  const peak=`<circle class="rc-peak" cx="${xOf(pi).toFixed(1)}" cy="${yOf(pv).toFixed(1)}" r="5"/>`
    +`<text class="rc-peaklbl" x="${xOf(pi).toFixed(1)}" y="${(yOf(pv)-9).toFixed(1)}" text-anchor="${xOf(pi)>W*0.8?"end":xOf(pi)<W*0.2?"start":"middle"}">peak #${pv}</text>`;
  // hover targets on every charted day, including the ones the game sat below
  _cnCtx={days:run.map((x,i)=>({...x, i, isPeak:i===pi}))};
  const hits=run.map((x,i)=>x.depth==null?"":
    `<circle class="rc-hit" data-cnday="${i}" cx="${xOf(i).toFixed(1)}" cy="${(shown[i]!=null?yOf(shown[i]):isL(i)?yOf(x.game):H-MB-6).toFixed(1)}" r="9"/>`).join("");
  return `<svg class="rcsvg" viewBox="0 0 ${W} ${H}" role="img" style="--acc:${barColor(b)}">
    ${grid}${below}${d2?`<path class="rc-line rc-lift" d="${d2}"/>`:""}<path class="rc-line" d="${d}"/>${ldots}${dots}${peak}${hits}${xt}</svg>`;
}
// ---- what the China chart says about a run, next to the game's other banners --------
// Everything here is measured, not modelled: the run's own ranks, and the ranks and
// revenue of banners that came before. The one inference is the closing line, and it is
// labelled for what it is -- what similar openings went on to earn, not a forecast.
function cnRunStats(b){
  if(b._cnStats!==undefined) return b._cnStats;
  const run=cnRunSeries(b);
  if(!run) return (b._cnStats=null);
  const known=run.filter(x=>x.rank!=null), charted=run.filter(x=>x.depth!=null);
  if(!known.length) return (b._cnStats={run, charted:charted.length, days:run.length, none:true,
                                        depth:charted.length?Math.max(...charted.map(x=>x.depth)):null});
  const ranks=known.map(x=>x.rank).sort((a,c)=>a-c);
  // the peak is the best rank reached at ANY point of a day (Qimai's intraday best), which can
  // sit above that day's end-of-day reading; the other stats use the one-reading-a-day series
  let peakIdx=-1, peakRank=Infinity;
  run.forEach((x,i)=>{ const r=x.best!=null?x.best:x.rank; if(r!=null && r<peakRank){ peakRank=r; peakIdx=i; } });
  return (b._cnStats={run, charted:charted.length, days:run.length, none:false,
    open:known[0].rank, peak:peakRank, peakDay:peakIdx+1, last:known[known.length-1].rank,
    median:ranks[Math.floor(ranks.length/2)], top10:known.filter(x=>x.rank<=10).length,
    // staying power: days spent inside each tier. Correlates with revenue about as
    // strongly as the peak does (+0.55..+0.86 across games) and is NOT the same thing --
    // it separates "spiked to #8 then died" from "never beat #25 but held three weeks".
    top20:known.filter(x=>x.rank<=20).length, top50:known.filter(x=>x.rank<=50).length});
}
function cnPeers(){
  if(state._cnPeers) return state._cnPeers;
  const out=[];
  for(const p of (state.data.banners||[])){
    if(p._synthetic||p.pending) continue;
    const st=cnRunStats(p);
    if(st&&!st.none) out.push({b:p, st});
  }
  return (state._cnPeers=out);
}
const _med=a=>{ const x=[...a].sort((p,q)=>p-q); return x.length?x[Math.floor(x.length/2)]:null; };
function _place(list, val){            // 1 = best (lowest rank); ties share the better place
  const better=list.filter(v=>v<val).length;
  return {place:better+1, of:list.length};
}
function peerName(x){
  return (x.agents&&x.agents.length) ? x.agents.join(" & ") : (x.en || x.related || bLabel(x));
}
// ---- what game-i's own rank curve says about a run ---------------------------------
// The China block reasons from China's chart; this one reasons from the curve game-i
// publishes for this very banner, in the same market as the yen figure beside it. That
// makes it the stronger comparison of the two -- same source, same measure.
const ordinal = n => { const t=n%100;
  return n + (t>=11&&t<=13 ? "th" : ({1:"st",2:"nd",3:"rd"}[n%10] || "th")); };
// Running total through each day of a run, cached per banner. Same arithmetic
// dailyBreakdown does (cum at i = rev x sum(raw[0..i]) / sum(raw)) without its per-day
// overlap scan, which is O(banners) a day and would run for every peer on a game with
// 200+ of them. For a run still going, game-i's published figure IS the total so far,
// so the last point of this curve is exactly that.
function cumCurve(b){
  if(b._cumCurve!==undefined) return b._cumCurve;
  const s=b.rank_series||[];
  const raw=revShape(b), sum=raw.reduce((a,c)=>a+c,0);
  if(!s.length||sum<=0) return (b._cumCurve=null);
  let run=0;
  return (b._cumCurve=raw.map(v=>{ run+=v; return b.rev*run/sum; }));
}
const cumAtDay=(b,d)=>{ const c=cumCurve(b); return c&&c.length>=d&&d>=1 ? c[d-1] : null; };

// ---- where a banner places among this game's banners, on one measure --------------------
// All-time and within its own year, both across every banner and against its like (new
// banners against new banners, reruns against reruns — a rerun always trails new banners, so
// that comparison is the fair one for the verdict). `val` gives the measure (null = no data);
// `lowerBetter` for ranks.
// A measure can also be a KEY — an array compared item by item — so a tie on the first item is
// broken by the next (see rankKey: dozens of banners peak at #1).
const cmpKey=(a,c)=>{ if(!Array.isArray(a)) return a-c;
  for(let i=0;i<a.length;i++){ const d=(a[i]??Infinity)-(c[i]??Infinity); if(d) return d; } return 0; };
function bannerPlacement(b, val, lowerBetter){
  const v=val(b); if(v==null) return null;
  // revenue is a running total, so a banner still on sale would sit low only for being unfinished:
  // revenue placements compare finished banners only (a peak rank is set early, so ranks keep them)
  const pool=state.data.banners.filter(x=>!x._synthetic && !x.pending && val(x)!=null && (lowerBetter || !x.ongoing || x===b));
  const beats=x=> lowerBetter ? cmpKey(val(x),v)<0 : cmpKey(val(x),v)>0;
  const place=list=>({rank:1+list.filter(x=>x!==b && beats(x)).length, of:list.length});
  const yr=pool.filter(x=>x.year===b.year), like=x=>!!x.rerun===!!b.rerun;
  // banners sharing this one's headline value (its peak, for a rank key)
  const head=k=>Array.isArray(k)?k[0]:k;
  const tied=pool.filter(x=>head(val(x))===head(v)).length;
  return { all:place(pool), year:place(yr), allLike:place(pool.filter(like)), yearLike:place(yr.filter(like)), tied, head:head(v) };
}
// Peak rank as a sortable key: [peak, -days at that peak, mean of the 3 best days, median]. Peak
// rank alone ties constantly — in HSR dozens of banners touched #1 in Japan — so a tie goes to
// the banner that HELD the peak longer, then to the one whose best three days were higher, then
// to the better median. Lower is better throughout (days at the peak are negated).
function rankKey(ranks){
  const k=ranks.filter(v=>v!=null).sort((a,c)=>a-c); if(!k.length) return null;
  const p=k[0], b3=[0,1,2].map(i=>k[i]!=null?k[i]:201);
  return [p, -k.filter(v=>v===p).length, (b3[0]+b3[1]+b3[2])/3, k[Math.floor(k.length/2)]];
}
// placement -> [word, tone]; null when the field is too small to say anything
function placeWord(p){
  if(!p || p.of<3) return null;
  const q=1-(p.rank-1)/(p.of-1);                   // 1 = the best, 0 = the weakest
  return q>=0.9 ? ["one of the best","up"] : q>=0.7 ? ["strong","up"] : q>=0.4 ? ["middle of the pack","flat"]
       : q>=0.15 ? ["weak","down"] : ["one of the weakest","down"];
}
// One line under a figure: "#30 of 63 all-time · #27 of 58 among new banners · #8 of 15 in 2026
// — weak all-time, middle of the pack for 2026."
function placementLine(b, val, lowerBetter, what){
  if(b.ongoing && !lowerBetter) return val(b)==null ? "" :
    `<p class="bm-place"><span class="bm-place-what">${what}</span><span class="muted">Still running — its place among this game's banners shows once the run ends, since a total so far would rank it unfairly low.</span></p>`;
  const P=bannerPlacement(b, val, lowerBetter); if(!P) return "";
  const kind=b.rerun?"reruns":"new banners";
  const f=p=>`<b>#${p.rank}</b> of ${p.of}`;
  const parts=[`${f(P.all)} all-time`];
  if(P.allLike.of!==P.all.of) parts.push(`${f(P.allLike)} among ${kind}`);
  parts.push(`${f(P.year)} in ${b.year}` + (P.yearLike.of!==P.year.of ? ` (${f(P.yearLike)} among ${kind})` : ""));
  const wa=placeWord(P.allLike), wy=placeWord(P.yearLike);
  let verdict="";
  if(wa && wy){
    verdict = wa[0]===wy[0]
      ? `<span class="bm-place-v ${wa[1]}">${wa[0]}</span> all-time and in ${b.year}`
      : `<span class="bm-place-v ${wa[1]}">${wa[0]}</span> all-time, <span class="bm-place-v ${wy[1]}">${wy[0]}</span> for ${b.year}`;
  } else if(wa || wy){
    const w=wa||wy; verdict=`<span class="bm-place-v ${w[1]}">${w[0]}</span> ${wa?"all-time":`for ${b.year}`}`;
  }
  if(verdict) verdict=` — ${verdict}, against this game's other ${kind}.`;
  // ranks: say when the peak itself is shared, and how the tie was broken
  const ties = lowerBetter && P.tied>1
    ? ` <span class="muted">${P.tied} of this game's banners peaked at #${P.head}; ties go to more days at that peak, then the best three days.</span>` : "";
  const live=b.ongoing ? ` <span class="muted">Still running, so this is its ${lowerBetter?"peak":"total"} so far.</span>` : "";
  return `<p class="bm-place"><span class="bm-place-what">${what}</span>${parts.join(" · ")}${verdict||"."}${ties}${live}</p>`;
}
// the measures the four tabs place a banner on
const placeVal = {
  gamei: x => x.rev>0 ? x.rev : null,
  qimai: x => { const q=bannerQimai(x); return q.hasData ? q.total : null; },
  st:    x => { const s=bannerST(x); return s.hasData ? s.total : null; },
  cn:    x => { const c=bannerCN(x); return c.hasData ? cnMid({lo:c.lo, hi:c.hi}) : null; },
  jpPeak:x => rankKey(jpOwn(x)),
  cnPeak:x => { const s=cnRunStats(x); return s && !s.none ? rankKey(s.run.map(d=>d.best)) : null; },
};
function jpRunStats(b){
  if(b._jpStats!==undefined) return b._jpStats;
  const s=jpOwn(b);
  const known=s.map((v,i)=>[i,v]).filter(([,v])=>v!=null);
  if(!known.length) return (b._jpStats=null);
  const ranks=known.map(([,v])=>v), sorted=[...ranks].sort((a,c)=>a-c);
  const peakDay=known.reduce((a,c)=>c[1]<a[1]?c:a)[0];
  // What the run had banked by its peak. A rank is one day's snapshot; the running total
  // absorbs the rank->yen wobble, so it separates runs that share a peak but not a size.
  const cumPeak=cumAtDay(b, peakDay+1)||0;
  // the day it dropped off game-i's trackable ~top 200 and never came back
  let fellOff=null;
  for(let i=peakDay;i<s.length;i++){
    if(s[i]==null && s.slice(i).every(v=>v==null)){ fellOff=i; break; }
  }
  return (b._jpStats={
    open:known[0][1], peak:Math.min(...ranks), last:known[known.length-1][1],
    median:sorted[Math.floor(sorted.length/2)], days:s.length, charted:known.length,
    top10:ranks.filter(v=>v<=10).length, top20:ranks.filter(v=>v<=20).length,
    top50:ranks.filter(v=>v<=50).length,
    peakDay:peakDay+1, fellOffDay:fellOff==null?null:fellOff+1, cumPeak,
  });
}
function jpPeers(){
  if(state._jpPeers) return state._jpPeers;
  const out=[];
  for(const p of (state.data.banners||[])){
    if(p._synthetic||p.pending||p.ongoing) continue;   // peers must be finished runs
    const st=jpRunStats(p);
    if(st) out.push({b:p, st});
  }
  return (state._jpPeers=out);
}
// ---- money summaries for a set of comparable runs -----------------------------------
// A currency is only summarised when at least 3 of the peers carry it, so the median
// means something. Sensor Tower has NO rank of its own, so it can never be the thing a
// rank comparison is read against -- but it is the only worldwide figure here, so it
// rides along on both the game-i and the China read as a secondary number.
function peerMoney(near){
  const out={};
  const jp=near.map(p=>p.b.rev).filter(v=>v>0);
  if(jp.length) out.jp={lo:Math.min(...jp), hi:Math.max(...jp), md:_med(jp), n:jp.length, f:G, approx:""};
  const stv=near.map(p=>bannerST(p.b)).filter(x=>x.hasData).map(x=>x.total);
  if(stv.length>=3) out.st={lo:Math.min(...stv), hi:Math.max(...stv), md:_med(stv),
                            n:stv.length, f:fmtUSD, approx:"≈"};
  const cnv=near.map(p=>bannerCN(p.b)).filter(x=>x.hasData);
  if(cnv.length>=3){ const mids=cnv.map(cnMid);
    out.cn={lo:Math.min(...mids), hi:Math.max(...mids), md:_med(mids),
            n:cnv.length, f:fmtCNY, approx:"≈", range:fmtCNYRange}; }
  return out;
}
// CN prints its two ends through the shared range formatter so the currency isn't
// repeated three times in one sentence ("CN¥ 226.55 – 370.54M", not "CN¥ x to CN¥ y").
// Pick the runs worth comparing against. Nearest on `keyOf` first, ties broken towards
// the nearest date so a like-for-like era wins. Then drop revenue outliers measured
// against the pool's OWN median: a game's launch banner can peak exactly where an
// ordinary one does and still earn several times as much -- HSR's Seele peaked #3 like
// four later banners and out-earned them about 4x -- and one of those inside a five-run
// median drags the whole read. Falls back to the unfiltered pool when filtering would
// leave too few runs to say anything with.
const PEER_OUTLIER = 3;        // x or / the pool's own median = not the same kind of run
function pickPeers(peers, b, k0, keyOf, n){
  n = n || 5;
  const t0 = Date.parse(b.start);
  const pool = [...peers].sort((p,q) =>
      (Math.abs(keyOf(p)-k0) - Math.abs(keyOf(q)-k0))
   || (Math.abs(Date.parse(p.b.start)-t0) - Math.abs(Date.parse(q.b.start)-t0)))
    .slice(0, n*3);
  const med = _med(pool.map(p=>p.b.rev).filter(v=>v>0));
  const kept = med
    ? pool.filter(p => p.b.rev>0 && p.b.rev <= med*PEER_OUTLIER && p.b.rev >= med/PEER_OUTLIER)
    : pool;
  return (kept.length>=3 ? kept : pool).slice(0, n);
}
// A year's runs as a row of faces, best first, with this one ringed in its own colour.
// This replaces a sentence that was doing the same job in prose -- the point is to SEE
// how many sit ahead of it, not to parse two numbers out of a paragraph. Each face is
// clickable like any other comparable. Items arrive pre-sorted; `label` is what goes
// under each face (a China rank, or what a run had banked by its peak).
// How fast a run is sliding off the chart. Peak alone says how high it got and the
// running total says how big it was; neither says whether it is still holding. Slip is
// places lost per day between the peak and a fixed early checkpoint, which is
// comparable across runs of different lengths -- and readable while a run is live.
const slipOf = (peak, peakDay, rankNow, day) =>
  (rankNow==null || day<=peakDay) ? null : (rankNow-peak)/(day-peakDay);
// a rank of null means it was below the chart that day, which is worse than any number
const OFF_CHART = 200;

// "How this run compares" — one reading per line, each set against the usual run of the same
// kind. A run still going is measured against the usual run's SAME first days: a 3-day run's
// median rank and top-20 days held against whole three-week runs ("median #16 vs #126") flatter
// it for no reason. Shared by the game-i and Qimai tabs so the two read alike.
//   ranksOf(p)  a run's daily closing ranks (null = below the chart); mine = this run's
//   places      ["<b>3rd</b> of 13 debuts in 2026", …];  banked / fade / holdRead optional lines
const moneyCmp=(a,b)=>{ const r=a/b; return Math.abs(r-1)<0.08 ? "about the same as"
  : r>1 ? `<b>${Math.round((r-1)*100)}% more</b> than` : `<b>${Math.round((1-r)*100)}% less</b> than`; };
function compareFactsHTML(o){
  const {st, kind, baseLab, base, ranksOf, mine, ongoing}=o;
  const D=ongoing?st.days:null, cut=rs=>D?rs.slice(0,D):rs;
  const medR=rs=>_med(rs.map(r=>r==null?OFF_CHART:r));
  const lab=r=>r>=OFF_CHART?`${OFF_CHART}+`:`#${r}`;
  const topIn=(rs,lim)=>rs.filter(r=>r!=null && r<=lim).length;
  const dd=n=>`<b>${n}</b> day${n===1?"":"s"}`;
  const usual=`the usual ${kind} ${baseLab}${D?` over the same ${D} days`:""}`;
  const my=cut(mine), bR=base.map(p=>cut(ranksOf(p)));
  const li=[`<b>Peak:</b> <span class="fig">#${st.peak}</span> on day ${st.peakDay}${o.places.length?` — ${o.places.join(" · ")}`:""}.`];
  if(o.banked) li.push(o.banked);
  if(bR.length>=3){
    li.push(`<b>Typical day:</b> a median of <b>${lab(medR(my))}</b>${D?` over its first ${D} days`:""}, against <b>${lab(_med(bR.map(medR)))}</b> for ${usual}.`);
    li.push(`<b>Near the top:</b> ${dd(topIn(my,20))} in the top 20 and ${dd(topIn(my,50))} in the top 50${D?"":` of its ${st.days}`}, against <b>${_med(bR.map(r=>topIn(r,20)))}</b> and <b>${_med(bR.map(r=>topIn(r,50)))}</b> for ${usual}${o.holdRead?` — ${o.holdRead}`:""}.`);
  }
  if(o.fade) li.push(o.fade);
  return `<ul class="bm-facts">${li.map(x=>`<li>${x}</li>`).join("")}</ul>`;
}

function cohortStrip(items, self, label, caption, title){
  if(!items || items.length<3) return "";
  // the rerun badge is the same mark the graph avatars carry -- drawn rather than the
  // glyph, so it is centred identically (see RR_ARC)
  const rr = `<svg class="bm-rr" viewBox="-1.6 -1.6 3.2 3.2" aria-hidden="true"><circle r="1.5"/>`
    + `<path class="rr-arc" d="${RR_ARC}"/><path class="rr-head" d="${RR_HEAD}"/></svg>`;
  const chip=x=>{
    const me = x.b._i===self._i, ic=x.b.icons||[];
    const multi = ic[2]?" trio":ic[1]?" duo":"";
    return `<span class="bm-cav${me?" me":""}${multi}" data-i="${x.b._i}" style="--av-ring:${barColor(x.b)}"
      title="${esc(peerName(x.b))} — ${label(x)}${x.b.rerun?" · rerun":""}"
      ><span class="pic">${avatarHTML(x.b)}${x.b.rerun?rr:""}</span><span class="lb">${label(x)}</span></span>`;
  };
  return `<div class="bm-cohort">${title?`<span class="bm-cohort-hd">${title}</span>`:""}
    <div class="bm-cavs">${items.map(chip).join("")}</div>
    <div class="bm-cohort-cap">${caption}</div></div>`;
}
const moneySpread = m => (m.range ? `${m.approx}<b>${m.range(m.lo,m.hi)}</b>`
  : `${m.approx}<b>${m.f(m.lo)}</b> to <b>${m.f(m.hi)}</b>`) + `, median <b>${m.f(m.md)}</b>`;
// Both verdicts close the same way, so the wording lives in one place -- otherwise the
// two tabs drift apart as one gets edited. The ST line only appears when ST data exists.
const stScaleNote = m => m.st
  ? ` Sensor Tower's dollars are here for scale only: it publishes <b>no rank</b>, so it can't drive the comparison.` : "";
const ASSOC_NOTE = `Treat it as an association, not a forecast — a rerun can open high and earn little, and a banner that holds a modest rank for weeks can out-earn a spike.`;
const stAside = m => m.st
  ? ` Sensor Tower has ${m.st.n} of them at ≈<b>${fmtUSD(m.st.lo)}</b> to <b>${fmtUSD(m.st.hi)}</b> worldwide, median <b>${fmtUSD(m.st.md)}</b>.` : "";

function jpAnalysisBlock(b){
  const st=jpRunStats(b);
  if(!st) return "";
  const peers=jpPeers().filter(p=>p.b._i!==b._i);
  if(peers.length<3) return "";
  // Ranked on the PEAK, not the opening. game-i snapshots rank at midnight JST, so a
  // banner that went live after the snapshot reads far too low on day 1 -- the peak
  // (usually day 2) is the first honest reading of the same run.
  const ver=hasVersions(state.tag)?versionOf(b):null;
  const kindJP = b.rerun ? "rerun" : "debut";
  const kin = peers.filter(p=>!!p.b.rerun===!!b.rerun);
  const scopes=[];
  if(ver){ const g=kin.filter(p=>versionOf(p.b)===ver).map(p=>p.st.peak);
           if(g.length>=2) scopes.push([ver, _place([...g, st.peak], st.peak)]); }
  const yr=kin.filter(p=>p.b.year===b.year).map(p=>p.st.peak);
  if(yr.length>=2) scopes.push([String(b.year), _place([...yr, st.peak], st.peak)]);

  // same-kind, so "the usual debut" really is a median over debuts
  const sameYear=kin.filter(p=>p.b.year===b.year);
  const base=sameYear.length>=3?sameYear:kin;
  const baseLab=sameYear.length>=3?`in ${b.year}`:"across this game's history";
  const fellPeers=base.map(p=>p.st.fellOffDay).filter(v=>v!=null);

  const kind = kindJP, cohort = kin;      // same kind: a rerun peaks lower by nature
  // Banked-by-peak only compares like with like when the peaks fall at a similar point:
  // a run that re-spiked to #1 on day 16 has most of its total behind it by then, which
  // says nothing about strength next to a day-2 peak. Say so rather than compare anyway.
  const medCum=_med(base.map(p=>p.st.cumPeak).filter(v=>v>0));
  const medPeakDay=_med(base.map(p=>p.st.peakDay));
  const lateBy = medPeakDay ? st.peakDay-medPeakDay : 0;
  const comparable = medPeakDay ? lateBy<=Math.max(2, medPeakDay) : false;
  // The year's banners as faces, ordered by what each had BANKED at its own peak rather
  // than by rank: on this tab the money is the published figure and the rank only the
  // shape of it, so banked-by-peak is the better spine. Runs whose peak came far later
  // than usual are left out -- their figure counts most of the run (see `banked`).
  let yearStrip = "";
  const yrJP = peers.filter(p=>p.b.year===b.year && p.st.cumPeak>0
                 && (!medPeakDay || p.st.peakDay-medPeakDay<=Math.max(2, medPeakDay)));
  const n=v=>v===0?"none":`<b>${v}</b>`;
  if(yrJP.length>=2 && st.cumPeak>0 && comparable){
    const hi=yrJP.filter(p=>p.st.cumPeak>st.cumPeak).length, lo=yrJP.length-hi;
    yearStrip = cohortStrip(
      [...yrJP, {b, st}].sort((x,y)=>y.st.cumPeak-x.st.cumPeak), b,
      x=>G(x.st.cumPeak),
      `This game's <b>${yrJP.length+1}</b> banners in ${b.year} by what each had banked at its own
       peak \u2014 ${n(hi)} had more than this one by then, ${n(lo)} the same or less.`,
      "By estimate at its peak");
  }

  // ...and the same year by PEAK RANK. The two answer different questions: the money
  // says how big the run was by its peak, the rank says how high it actually climbed,
  // and a banner can sit high on one and low on the other. No peak-day filter here --
  // a rank is comparable whenever it happened, unlike a running total.
  let rankStrip = "";
  const yrRank = peers.filter(p=>p.b.year===b.year && p.st.peak!=null);
  if(yrRank.length>=2){
    const hi=yrRank.filter(p=>p.st.peak<st.peak).length, lo=yrRank.length-hi;
    rankStrip = cohortStrip(
      [...yrRank, {b, st}].sort((x,y)=>x.st.peak-y.st.peak), b,
      x=>`#${x.st.peak}`,
      `The same <b>${yrRank.length+1}</b> banners by peak rank, best first \u2014 ${n(hi)} peaked
       higher than this one, ${n(lo)} the same or lower.`,
      "By peak rank");
  }

  // where it sat at a fixed early checkpoint, and how fast it got there from its peak
  const chkD = Math.min(7, st.days);
  const rkJP = x => { const r=jpOwn(x.b)[chkD-1]; return r==null?OFF_CHART:r; };
  let slipLine = "", mineRank = null;
  if(chkD>=3 && st.days>=3){
    mineRank = rkJP({b, st});
    const mineSlip = slipOf(st.peak, st.peakDay, mineRank, chkD);
    const peerSlips = kin.filter(q=>q.st.days>=chkD)
      .map(q=>slipOf(q.st.peak, q.st.peakDay, rkJP(q), chkD)).filter(v=>v!=null);
    if(mineSlip!=null && peerSlips.length>=5){
      const medSlip=_med(peerSlips);
      const word = mineSlip > medSlip*1.3 ? "<b>falling faster</b> than most"
        : mineSlip < medSlip*0.7 ? "<b>holding better</b> than most"
        : "about the usual pace";
      slipLine = `<b>${mineRank>=OFF_CHART?`${OFF_CHART}+`:`#${mineRank}`}</b> by day ${chkD}, losing about <b>${mineSlip.toFixed(1)}</b> places a day since its peak — ${word} (usual: ${medSlip.toFixed(1)}).`;
    }
  }

  // one reading per line (compareFactsHTML). No "peaks like this finished around ¥X" line:
  // a running banner's forecast is the build-up's projection, a finished one's figure is final.
  const places=[];
  scopes.forEach(([lab,r],k)=>places.push(`<b>${ordinal(r.place)}</b> of ${r.of}${k?"":` ${kindJP}s`} in ${lab}`));
  if(cohort.length>=5){ const r=_place([...cohort.map(p=>p.st.peak), st.peak], st.peak);
    places.push(`<b>${ordinal(r.place)}</b> of ${r.of} all-time`); }
  const banked = !(st.cumPeak>0 && medCum) ? ""
    : comparable
      ? `<b>Banked by its peak:</b> <span class="fig">${G(st.cumPeak)}</span> — ${moneyCmp(st.cumPeak, medCum)} the usual ${kind} ${baseLab} (${G(medCum)}).`
      : `<b>Banked by its peak:</b> <span class="fig">${G(st.cumPeak)}</span>, but its peak came on day ${st.peakDay} against the usual day ${medPeakDay}, so that counts most of the run — not comparable to the usual ${kind}'s ${G(medCum)} at its own peak.`;
  let fadeLi="";
  if(slipLine) fadeLi=`<b>Fade:</b> ${slipLine}`;
  if(st.fellOffDay!=null){
    const medFell=fellPeers.length>=3?_med(fellPeers):null;
    fadeLi+=`${fadeLi?" ":"<b>Fade:</b> "}It left game-i's top 200 on <b>day ${st.fellOffDay}</b>${medFell==null?"":`, against day ${medFell} for the usual ${kind}`}.`;
  } else if(!b.ongoing) fadeLi+=`${fadeLi?" ":"<b>Fade:</b> "}It never left the chart during the run.`;
  const place=`<div class="bm-verdict call"><span class="head">Where this run sits on game-i's chart</span>
    ${compareFactsHTML({st, kind, baseLab, base, ranksOf:p=>jpOwn(p.b), mine:jpOwn(b), ongoing:b.ongoing,
      places, banked, fade:fadeLi})}
    ${yearStrip}${rankStrip}</div>`;

  // While a run is still going, the sharpest comparison is at the SAME elapsed day: what
  // had each peer banked by day D, and what did it finish at? Two banners can share a
  // peak rank and be nowhere near each other in money -- Aventurine peaked #3 with \u00a5231M
  // banked, Robin peaked #2 with \u00a5350M -- so once there is a running total to compare,
  // that total is the better basis. Peak stays the basis for finished runs, where the
  // whole curve is known and the final figure is the thing being compared anyway.
  const D=st.days;
  const sameDay=peers.filter(p=>cumAtDay(p.b,D)!=null && p.b.rev>0);
  const onCum = b.ongoing && D>=2 && b.rev>0 && sameDay.length>=5;
  const near = onCum ? pickPeers(sameDay, b, b.rev, p=>cumAtDay(p.b,D))
                     : pickPeers(peers, b, st.peak, p=>p.st.peak);
  // one row, shared by the two peer lists below so their look can't drift apart
  const peerRow=(p, sub)=>{
    const stv=bannerST(p.b), cnv=bannerCN(p.b);
    const figs=[`<span class="main">${giPar(p.b)}</span>`];
    if(stv.hasData) figs.push(`<span>ST \u2248${fmtUSD(stv.total)}</span>`);
    if(cnv.hasData) figs.push(`<span>CN \u2248${fmtCNYRange(cnv.lo,cnv.hi)}</span>`);
    return `<div class="bm-peer" data-i="${p.b._i}" title="Open ${esc(peerName(p.b))}" style="--av-ring:${barColor(p.b)}">
      <span class="av">${avatarHTML(p.b)}</span>
      <span class="who"><span class="nm">${esc(peerName(p.b))}</span>
        <span class="sub">${sub}</span></span>
      <span class="figs">${figs.join("")}</span></div>`;
  };
  const rows=near.map(p=>{
    const atD=onCum?cumAtDay(p.b,D):null;
    const sub = onCum
      ? `${G(atD)} by day ${D} \u00b7 finished ${G(p.b.rev)} \u00b7 peak #${p.st.peak} \u00b7 ${per(p.b.start)}${p.b.rerun?" \u00b7 rerun":""}`
      : `peak #${p.st.peak} on day ${p.st.peakDay}${p.st.cumPeak>0?` \u00b7 ${G(p.st.cumPeak)} by then`:""} \u00b7 opened #${p.st.open} \u00b7 ${per(p.b.start)}${p.b.rerun?" \u00b7 rerun":""}`;
    return peerRow(p, sub);
  }).join("");

  // The same list again, keyed on the chart instead of the money: who else was sitting
  // where this run sits at the same point in its own run, and what did they go on to
  // earn? Picked the same way as the list above, so the two read as a pair.
  const rkLab=v=>v>=OFF_CHART?`${OFF_CHART}+`:`#${v}`;
  let dayList="";
  if(mineRank!=null){
    const dNear=pickPeers(peers.filter(p=>p.st.days>=chkD && p.b.rev>0), b, mineRank, rkJP);
    if(dNear.length>=3) dayList=`<h3>Banners at a similar rank by day ${chkD}</h3>
      <div class="bm-peerlist">${dNear.map(p=>{
        return peerRow(p, `${rkLab(rkJP(p))} by day ${chkD} \u00b7 peak #${p.st.peak}
          \u00b7 finished ${G(p.b.rev)} \u00b7 ${per(p.b.start)}${p.b.rerun?" \u00b7 rerun":""}`);
      }).join("")}</div>`;
  }

  const money=peerMoney(near), J=money.jp, md=J.md, mineST=bannerST(b);
  const ownST=mineST.hasData?`, Sensor Tower's share of those months at <span class="fig">\u2248${fmtUSD(mineST.total)}</span>`:"";
  const daysLeft=b.ongoing
    ? Math.max(0, Math.ceil((Date.parse(b.end+"T23:59:59")-Date.now())/864e5)) : 0;
  let head, body;
  if(!b.ongoing){
    const diff=b.rev/md, word=diff>=1.25?"well above":diff>=1.05?"above":diff<=0.75?"well below":diff<=0.95?"below":"in line with";
    head="How it turned out";
    body=`game-i puts this run at <span class="fig">${giPar(b)}</span>${ownST}. The ${near.length} banners that peaked nearest <b>#${st.peak}</b> earned ${moneySpread(J)} \u2014 it landed <b>${word}</b> the peaks it resembles.${stAside(money)}`;
  } else if(daysLeft<3){
    head="Almost done";
    body=`This run ends in <b>${daysLeft}</b> day${daysLeft===1?"":"s"}, so game-i's figure \u2014 <span class="fig">${giPar(b)}</span> so far \u2014 is all but final${ownST}. No estimate needed now.`;
  } else if(bannerProjection(b)){
    // the same projection the build-up shows, so the page gives one answer
    const pj=bannerProjection(b);
    head="Tracking towards";
    body=`Day <b>${pj.D}</b> of ${pj.L}, ${pj.off?"below game-i's #200":`at <b>#${pj.rank}</b>`} and <span class="fig">${giPar(b)}</span> so far${ownST}.
      Following ${projPeersTxt(pj, esc(gameName()))} over its own ${pj.L}-day run puts it near <span class="fig">${G(pj.mid)}</span>, somewhere between <b>${G(pj.lo)}</b> and <b>${G(pj.hi)}</b>, ${placeTxt(giPlace(b, pj))}.${pj.off?"":projSureShort("gi", pj.D)}${stAside(money)}`;
  } else if(st.charted>=5 || (onCum && st.charted>=2)){
    head="Tracking towards";
    // Each peer's final divided by what it had banked by this same day is the multiple
    // still to come. Applying the median of those to this run's own total so far gives a
    // landing figure that moves every day as the total does -- the rank-peer median
    // never did, it only ever said "banners like this one ended around here".
    const mult=onCum ? near.map(p=>p.b.rev/cumAtDay(p.b,D)).filter(v=>v>0&&isFinite(v)) : [];
    if(mult.length>=3){
      const lo=b.rev*Math.min(...mult), hi=b.rev*Math.max(...mult), mid=b.rev*_med(mult);
      const atD=near.map(p=>cumAtDay(p.b,D));
      body=`<b>${st.charted}</b> charted day${st.charted===1?"":"s"} in, <b>${daysLeft}</b> left, at <span class="fig">${giPar(b)}</span> so far${ownST}.
        The ${near.length} runs closest to it at this same point had banked <b>${G(Math.min(...atD))}</b> to <b>${G(Math.max(...atD))}</b>
        by day ${D}, and went on to multiply that by a median <b>${_med(mult).toFixed(2)}\u00d7</b> \u2014 which puts this one near
        <span class="fig">${G(mid)}</span>, somewhere between <b>${G(lo)}</b> and <b>${G(hi)}</b>.${stAside(money)}`;
    } else {
      body=`<b>${st.charted}</b> charted day${st.charted===1?"":"s"} in, <b>${daysLeft}</b> left, at <span class="fig">${giPar(b)}</span> so far${ownST}. Banners that peaked nearest <b>#${st.peak}</b> finished at ${moneySpread(J)} \u2014 if this one follows them it ends around that middle.${stAside(money)}`;
    }
  } else {
    head="Too early to call";
    body=`Only <b>${st.charted}</b> charted day${st.charted===1?"":"s"} so far. ${onCum?"Runs at a similar total":"Comparable peaks"} ended anywhere in ${moneySpread(J)} \u2014 too wide to read yet.${stAside(money)}`;
  }
  const verdict=`<div class="bm-verdict"><span class="head">${head}</span>${body}
    <span class="after">Rank and revenue here come from the <b>same source and the same market</b> \u2014 game-i's rank beside game-i's yen, over ${near.length} comparable runs \u2014 which makes this the tighter of the two reads.${stScaleNote(money)} ${ASSOC_NOTE}</span></div>`;

  return `<h3>How this run compares</h3>${place}
    <h3>${onCum?`Banners at a similar total by day ${D}`:`Banners that peaked around #${st.peak}`}</h3>
    <div class="bm-peerlist">${rows}</div>${dayList}${b.ongoing?"":verdict}`;
}

// The comparables and the one judgement call: is a projection still worth making? Once a
// run is over -- or within a couple of days of over -- game-i's own figure is all but
// final, so guessing at it from China's chart adds nothing.
function cnRead(b){
  const st=cnRunStats(b);
  if(!st || st.none) return null;
  const peers=cnPeers().filter(p=>p.b._i!==b._i);
  if(peers.length<3) return null;
  const near=[...peers].sort((p,q)=>Math.abs(p.st.open-st.open)-Math.abs(q.st.open-st.open)).slice(0,5);
  const revs=near.map(p=>p.b.rev).filter(v=>v>0);
  // a run includes its end day, so "days left" counts today through b.end
  const daysLeft=b.ongoing
    ? Math.max(0, Math.ceil((Date.parse(b.end+"T23:59:59")-Date.now())/864e5)) : 0;
  return {st, peers, near, lo:Math.min(...revs), hi:Math.max(...revs), md:_med(revs),
          daysLeft, estimable:b.ongoing && daysLeft>=3};
}
function cnAnalysisBlock(b){
  const st=cnRunStats(b);
  if(!st||st.none) return "";
  const peers=cnPeers().filter(p=>p.b._i!==b._i);
  if(peers.length<3) return "";        // nothing to compare against yet
  const ver=hasVersions(state.tag)?versionOf(b):null;
  // What the rank MEANS, not just where it lands. Norms are wildly game-specific --
  // a #20 debut peak is the bottom 11% for HSR (median #6) and better than anything
  // Umamusume has ever charted (median #114) -- so every comparison here is against
  // THIS game's own runs, and only against runs of the same kind: a rerun peaks lower
  // by nature, so pooling the two flatters a weak debut. Finished runs only, since an
  // ongoing one's peak can still improve.
  const kind = b.rerun ? "rerun" : "debut";
  const cohort = peers.filter(p=>!!p.b.rerun===!!b.rerun && !p.b.ongoing);
  const pk = st.peak;

  // the same placement scopes the game-i tab shows: version, year, all-time
  const scopes=[];
  if(ver){ const g=cohort.filter(p=>versionOf(p.b)===ver).map(p=>p.st.peak);
           if(g.length>=2) scopes.push([`${ver}`, _place([...g, st.peak], st.peak)]); }
  const yrS=cohort.filter(p=>p.b.year===b.year).map(p=>p.st.peak);
  if(yrS.length>=2) scopes.push([`${b.year}`, _place([...yrS, st.peak], st.peak)]);
  const scopeLine = scopes.length
    ? ` — ` + scopes.map(([lab,r])=>`<b>${ordinal(r.place)} of ${r.of}</b> in ${lab}`).join(" \u00b7 ")
      + `, among this game's charted ${kind}s`
    : "";

  // and the same "how it ran" line: its median against the usual peak and median
  const sameYearCN = cohort.filter(p=>p.b.year===b.year);
  const baseCN = sameYearCN.length>=3?sameYearCN:cohort;
  const baseLabCN = sameYearCN.length>=3?`in ${b.year}`:"across this game's history";
  const medPeakCN=_med(baseCN.map(p=>p.st.peak)), medMedCN=_med(baseCN.map(p=>p.st.median));
  const ranLine = baseCN.length>=3
    ? ` It ran at a median of <span class="fig">#${st.median}</span>${b.ongoing?" so far":""};
       the usual ${kind} ${baseLabCN} peaks at <b>#${medPeakCN}</b> and runs at a median of
       <b>#${medMedCN}</b>.` : "";

  let rankLine = "", yearStrip = "";
  if(cohort.length>=5){
    const r=_place([...cohort.map(p=>p.st.peak), pk], pk);
    const half = r.place<=r.of/2;
    const band = half ? `top <b>${Math.max(1,Math.round(100*r.place/r.of))}%</b>`
                      : `bottom <b>${Math.max(1,Math.round(100*(r.of-r.place+1)/r.of))}%</b>`;
    rankLine = ` Among this game's <b>${r.of}</b> charted ${kind}s that is <b>${ordinal(r.place)}</b> — its ${band}.`;
  }

  // The strip shows the year's WHOLE slate, debuts and reruns together, with reruns
  // badged: the prose above is scored same-kind, but the row is meant to be the year
  // at a glance, and hiding half of it made it a worse picture of the year.
  const yrAll = peers.filter(p=>p.b.year===b.year && !p.b.ongoing);
  if(yrAll.length>=2){
    const hi=yrAll.filter(p=>p.st.peak<pk).length, lo=yrAll.length-hi;
    const n=v=>v===0?"none":`<b>${v}</b>`;
    yearStrip = cohortStrip(
      [...yrAll, {b, st}].sort((x,y)=>x.st.peak-y.st.peak), b,
      x=>`#${x.st.peak}`,
      `This game's <b>${yrAll.length+1}</b> banners in ${b.year}, best peak first —
       ${n(hi)} peaked higher than this one, ${n(lo)} the same or lower.`,
      "By peak rank");
  }

  // second axis: how long it held, not just how high it got
  let holdLine = "";
  if(cohort.length>=5){
    const m20=_med(cohort.map(p=>p.st.top20)), m50=_med(cohort.map(p=>p.st.top50));
    const hiPeak = pk <= _med(cohort.map(p=>p.st.peak));
    const held  = st.top50 >= m50;
    const read = hiPeak && held ? "it both peaked better and held longer than the usual one"
      : hiPeak && !held ? "it peaked better than most but faded earlier — a short, sharp run"
      : !hiPeak && held ? "it never peaked as high, but it held on longer than most"
      : "it neither climbed as high nor lasted as long as the usual one";
    holdLine = ` It held the <b>top 20</b> for <b>${st.top20}</b> of its ${st.days} days and the
      <b>top 50</b> for <b>${st.top50}</b>, against <b>${m20}</b> and <b>${m50}</b> for the usual
      ${kind} — ${read}.`;
  }

  // where it sat at a fixed early checkpoint, and how fast it got there from its peak
  const chkD = Math.min(7, st.days);
  const rkCN = x => { const r=(x.st.run||[])[chkD-1]; const v=r?r.rank:null; return v==null?OFF_CHART:v; };
  let slipLine = "", mineRank = null;
  if(chkD>=3 && st.days>=3){
    mineRank = rkCN({b, st});
    const mineSlip = slipOf(pk, st.peakDay, mineRank, chkD);
    const peerSlips = cohort.filter(q=>q.st.days>=chkD)
      .map(q=>slipOf(q.st.peak, q.st.peakDay, rkCN(q), chkD)).filter(v=>v!=null);
    if(mineSlip!=null && peerSlips.length>=5){
      const medSlip=_med(peerSlips);
      const word = mineSlip > medSlip*1.3 ? "<b>falling faster</b> than most"
        : mineSlip < medSlip*0.7 ? "<b>holding better</b> than most"
        : "sliding at about the usual rate";
      slipLine = ` By day ${chkD} it sat at <b>${mineRank>=OFF_CHART?`${OFF_CHART}+`:`#${mineRank}`}</b>,
        about <b>${mineSlip.toFixed(1)}</b> places a day off its peak against <b>${medSlip.toFixed(1)}</b>
        for the usual ${kind} \u2014 ${word}.`;
    }
  }

  // what a peak like this has historically been worth, same game, same kind
  let anchorLine = "";
  const anchor = cohort.filter(p=>p.b.rev>0)
    .sort((x,y)=>Math.abs(x.st.peak-pk)-Math.abs(y.st.peak-pk)).slice(0,7);
  if(anchor.length>=5){
    const revs=anchor.map(p=>p.b.rev);
    anchorLine = ` ${kind[0].toUpperCase()+kind.slice(1)}s peaking near <b>#${pk}</b> have finished around
      <span class="fig">${G(_med(revs))}</span> (${G(Math.min(...revs))} to ${G(Math.max(...revs))}).`;
  }

  const place=`<div class="bm-verdict call"><span class="head">Where this run sits on China's chart</span>
    Peaked at <span class="fig">#${pk}</span> on day ${st.peakDay}${scopeLine}.${rankLine}${ranLine}${holdLine}${slipLine}${anchorLine}
    ${st.peakDay>1?`It opened at <b>#${st.open}</b>, but an opening day is the least reliable reading
    of a run, so the comparison keys on the peak.`:``}
    ${yearStrip}
    <span class="after">#1 here is the whole Chinese App Store, not just games, so these ranks sit
    against Douyin and WeChat as well. Across every game we hold, where a run peaks tracks what it
    earns — which is why the chart position is worth reading and not just the money. Norms are
    per-game though: a #20 peak is near the bottom for this game's ${kind}s in some years and near
    the top in others, so the comparison above is always against this game alone.</span></div>`;

  // the closest peaks this game has had, with every revenue figure that exists for them
  const near=pickPeers(peers, b, st.peak, p=>p.st.peak);
  // A China rank has to be read against CHINA's revenue -- setting it beside game-i's yen
  // is an association across two markets, which is exactly what this block should avoid.
  // Yen is only the fallback when too few comparable runs carry a Global figure to median.
  const money=peerMoney(near), cnPrimary=!!money.cn, P=money.cn||money.jp;
  // one row, shared by the two peer lists below so their look can't drift apart
  const peerRow=(p, sub)=>{
    const stv=bannerST(p.b), cnv=bannerCN(p.b);
    const figs=[];
    figs.push(cnPrimary&&cnv.hasData
      ? `<span class="main">≈${fmtCNYRange(cnv.lo,cnv.hi)}</span>`
      : `<span class="main">${giPar(p.b)}</span>`);
    if(stv.hasData) figs.push(`<span>ST ≈${fmtUSD(stv.total)}</span>`);
    if(cnPrimary&&cnv.hasData) figs.push(`<span>game-i ${giPar(p.b)}</span>`);
    else if(cnv.hasData) figs.push(`<span>CN ≈${fmtCNYRange(cnv.lo,cnv.hi)}</span>`);
    return `<div class="bm-peer" data-i="${p.b._i}" title="Open ${esc(peerName(p.b))}" style="--av-ring:${barColor(p.b)}">
      <span class="av">${avatarHTML(p.b)}</span>
      <span class="who"><span class="nm">${esc(peerName(p.b))}</span>
        <span class="sub">${sub}</span></span>
      <span class="figs">${figs.join("")}</span></div>`;
  };
  const rows=near.map(p=>peerRow(p,
    `peak #${p.st.peak} on day ${p.st.peakDay} · opened #${p.st.open} · ${per(p.b.start)}${p.b.rerun?" · rerun":""}`)).join("");

  // The same list again, keyed on where each run sat at a fixed early day rather than on
  // its peak -- who else was where this one is at the same point, and what did they earn?
  const rkLabCN=v=>v>=OFF_CHART?`${OFF_CHART}+`:`#${v}`;
  let dayList="";
  if(mineRank!=null){
    const dNear=pickPeers(peers.filter(q=>q.st.days>=chkD && q.b.rev>0), b, mineRank, rkCN);
    if(dNear.length>=3) dayList=`<h3>Banners at a similar rank by day ${chkD}</h3>
      <div class="bm-peerlist">${dNear.map(q=>{
        return peerRow(q, `${rkLabCN(rkCN(q))} by day ${chkD} · peak #${q.st.peak} on day ${q.st.peakDay}
          · opened #${q.st.open} · ${per(q.b.start)}${q.b.rerun?" · rerun":""}`);
      }).join("")}</div>`;
  }

  // the read, decided by how much of this run is actually known
  const mine=bannerST(b), mineCN=bannerCN(b);
  // Only read this run's Global total against CN peers when its OWN months are all in --
  // a partial total (the newest months aren't published yet) would land "well below"
  // peers for a reason that has nothing to do with how the banner did.
  const ownCN=cnPrimary && mineCN.hasData && !mineCN.partial;
  const PV=ownCN?P:(money.jp||P), md=PV.md;
  const ownName=ownCN?"the Global ranking":"game-i";
  const ownFig=ownCN?`≈${fmtCNYRange(mineCN.lo,mineCN.hi)}`:giPar(b);
  const ownST=mine.hasData?`, Sensor Tower's share of those months at <span class="fig">≈${fmtUSD(mine.total)}</span>`:"";
  const ownJP=ownCN?`, game-i at <span class="fig">${giPar(b)}</span>`
    : (mineCN.hasData?`, the Global ranking at <span class="fig">≈${fmtCNYRange(mineCN.lo,mineCN.hi)}</span> across the ${mineCN.covered} of its ${mineCN.covered+mineCN.missing} months China has published`:"");
  const read=cnRead(b), daysLeft=read?read.daysLeft:0;
  let head, body;
  if(!b.ongoing){
    const diff=(ownCN?cnMid(mineCN):b.rev)/md;
    const word=diff>=1.25?"well above":diff>=1.05?"above":diff<=0.75?"well below":diff<=0.95?"below":"in line with";
    head="How it turned out";
    body=`This run is finished: ${ownName} puts it at <span class="fig">${ownFig}</span>${ownST}${ownJP}`
      + `. The ${near.length} banners that peaked nearest <b>#${st.peak}</b> earned ${moneySpread(PV)}, so it landed <b>${word}</b> the peaks it resembles.${stAside(money)}`;
  } else if(!read || !read.estimable){
    head="Almost done";
    body=`This run ends in <b>${daysLeft}</b> day${daysLeft===1?"":"s"}, so ${ownName}'s own figure — <span class="fig">${ownFig}</span> so far — is all but final${ownST}. No estimate here: the comparison above is the useful part, and the finished number arrives on its own.`;
  } else if(!ownCN && bannerProjection(b)){
    // Reading yen: say what the game-i tab says. Its projection runs from where this run is now,
    // over its own length — the China peers' finishes ignore what it has already banked (Pearl:
    // "finished at ¥651M–¥1.14B" with ¥1.12B already in), so they stay as context only.
    const pj=bannerProjection(b);
    head="What it is tracking towards";
    body=`Still running, day <b>${pj.D}</b> of ${pj.L}, with game-i at <span class="fig">${giPar(b)}</span> so far${ownST}. The game-i tab's projection — its latest Japan rank, followed by ${projPeersTxt(pj, esc(gameName()))} — puts it near <span class="fig">${G(pj.mid)}</span> (${G(pj.lo)} to ${G(pj.hi)}), ${placeTxt(giPlace(b, pj))}.${pj.off?"":projSureShort("gi", pj.D)} For context, the banners that peaked nearest <b>#${st.peak}</b> in China finished at ${moneySpread(PV)}.${stAside(money)}`;
  } else if(st.charted>=7){
    head="What it is tracking towards";
    body=`Still running, <b>${st.charted}</b> charted day${st.charted>1?"s":""} in, with ${ownName} at <span class="fig">${ownFig}</span> so far${ownST}. Banners that peaked nearest <b>#${st.peak}</b> finished at ${moneySpread(PV)} — if this one follows them it ends around that middle.${stAside(money)}`;
  } else {
    head="Too early to call";
    body=`Only <b>${st.charted}</b> charted day${st.charted>1?"s":""} so far. Banners that peaked nearest <b>#${st.peak}</b> ended anywhere in ${moneySpread(PV)} — a spread too wide to read anything into yet. It firms up as the run goes.${stAside(money)}`;
  }
  const why=!money.cn ? "Too few comparable runs carry a China figure"
    : !mineCN.hasData ? "This run has no China figure of its own"
    : "This run's China total covers only part of its months";
  const frame=ownCN
    ? `Rank and revenue here both come from China — its chart set beside its own revenue, over ${near.length} comparable runs — so this read stays in <b>one market</b>.`
    : `${why}, so this read falls back to Japanese revenue: a China rank set against yen, <b>across two markets</b>, over ${near.length} runs — looser than the game-i tab's own comparison.`;
  const verdict=`<div class="bm-verdict"><span class="head">${head}</span>${body}
    <span class="after">${frame}${stScaleNote(money)} ${ASSOC_NOTE}</span></div>`;

  return `<h3>How this run compares</h3>${place}
    <h3>Banners that peaked around #${st.peak}</h3>
    <div class="bm-peerlist">${rows}</div>${dayList}${verdict}`;
}
// Day-by-day rank as a table. The chart can only draw days the game was INSIDE the top
// 200 -- once it falls off, the line just stops and those days vanish. Here they stay
// visible as rows, so falling off the chart reads as an event rather than a gap. Three
// states: a rank, "200+" (the chart is known, the game wasn't in it) and "no data" (that
// day hasn't been read). No revenue columns -- China publishes a monthly total,
// never a daily one, so there is no per-day build-up to show the way game-i's tab does.
function cnRankTable(run){
  if(!run||!run.length) return "";
  const md=iso=>`${+iso.slice(5,7)}/${+iso.slice(8,10)}`;
  const shown=cnShown(run), pk=cnPeakIdx(run);
  run=run.map((x,i)=>({...x, rank:shown[i], isPeak:i===pk}));
  const cell=x=>`<tr${x.isPeak?' title="Peak — the best rank reached during this day"':""}>
    <td class="l">${md(x.iso)}</td>
    <td>${x.rank!=null ? "#"+x.rank
        : x.depth!=null ? `<span class="muted">${x.depth}+</span>`
        : `<span class="muted">no data</span>`}</td></tr>`;
  // Only two narrow columns, so one full-width table leaves a canyon between the date
  // and the rank. Deal the run into a few side-by-side tables instead: each stays
  // compact, the width is used, and a long run stops being a tall scroller. Each
  // column keeps its own header, so it reads correctly wherever the eye lands.
  const cols=Math.min(3, Math.max(1, Math.ceil(run.length/8)));
  const per=Math.ceil(run.length/cols);
  const tables=[];
  // each column is wrapped: a table with border-collapse:collapse IGNORES its own
  // padding, so the divider has to sit on a wrapper or the row rules run into it
  for(let i=0;i<run.length;i+=per)
    tables.push(`<div class="bm-rtcol"><table class="bm-table">
      <thead><tr><th class="l">Date</th><th>Rank</th></tr></thead>
      <tbody>${run.slice(i,i+per).map(cell).join("")}</tbody></table></div>`);
  return `<div class="bm-tablewrap bm-rtcols">${tables.join("")}</div>`;
}
function cnRankBlock(b, noTable){
  const tbl=run=>noTable?"":cnRankTable(run);
  const head=`<h3>Daily China iOS rank during the run</h3>`;
  const run=cnRunSeries(b);
  if(!run) return head+`<p class="bm-note">Qimai's rank history hasn't been read for this run's dates yet. See <b>How these numbers work → China iOS chart</b>.</p>`;
  const known=run.filter(x=>x.rank!=null), charted=run.filter(x=>x.depth!=null);
  const srcs=[...new Set(charted.map(x=>x.src))].map(s=>CN_SRC_NAME[s]||s);
  const depths=charted.map(x=>x.depth);
  const cover=`Held for <b>${charted.length}</b> of the run's ${run.length} day${run.length>1?"s":""}`
    +(depths.length?`, ${Math.min(...depths)===Math.max(...depths)?`<b>${depths[0]}</b> deep`:`<b>${Math.min(...depths)}–${Math.max(...depths)}</b> deep`}`:"")
    +` (${srcs.join(", ")}).`;
  if(!known.length)
    return head+`<p class="bm-note">${cover} The game sat <b>below</b> the chart's depth on every one of them — on China's all-apps chart it never entered the top ${Math.max(...depths)} during this run.</p>${tbl(run)}`;
  const first=known[0].rank, last=known[known.length-1].rank;
  const best=Math.min(...run.map(x=>x.best!=null?x.best:x.rank).filter(v=>v!=null));
  const cap=`Closed its first day at <b>#${first}</b>, peaked at <b>#${best}</b>, last seen at <b>#${last}</b>.`;
  return head+`<div class="bm-cap">${cap}</div>${placementLine(b, placeVal.cnPeak, true, "China peak rank")}${cnRankSVG(run,b)}${tbl(run)}
    <p class="bm-note">#1 is the top of China's App Store <b>all-apps</b> top-grossing chart — games compete with Douyin, WeChat and the video apps, so climbing it means out-earning them. ${cover} Each point is the rank at the <b>end of that day</b> in China; the peak is the best rank reached at <b>any point</b> of a day, so it can sit above every point on the line. Ticks along the bottom are days the game wasn't on the chart, meaning it ranked below that depth; blank stretches are days not read yet. <b>Faded</b> days come after another banner opened mid-run: the game's rank then is mostly that launch's, so they never count toward this banner's peak. This is the <b>real store chart</b>, not an estimate.</p>`;
}
function cnShareBlock(b){
  const sh=b._share, cn=bannerCN(b);
  if(!sh || !sh.on || !cn.hasData) return "";
  const shLo=cn.lo*sh.mainFrac, shHi=cn.hi*sh.mainFrac;
  return `<h3>Shared with concurrent banners</h3>
    <p class="bm-note">The Global figure inherits game-i's daily split — a day two or more banners ran is divided between them (equally, first day +80%, last day −80%). This one overlapped <b>${sh.with.length}</b> other banner${sh.with.length>1?"s":""} on <b>${sh.days}</b> of its ${sh.totalDays} days (up to a <b>${sh.maxN}-way</b> split), so the same <b>${Math.round(sh.revFrac*100)}%</b> of its Global total falls in shared days.</p>
    <div class="bm-stats bm-share3">
      <div class="bm-stat"><span class="l">On its own</span><span class="v">≈${fmtCNYRange(cn.lo-shLo,cn.hi-shHi)}</span></div>
      <div class="bm-stat"><span class="l">While shared</span><span class="v">≈${fmtCNYRange(shLo,shHi)}</span></div>
      <div class="bm-stat sum"><span class="l">Total${cn.partial?" so far":""}</span><span class="v">≈${fmtCNYRange(cn.lo,cn.hi)}</span></div>
    </div>
    ${alongsideChips(sh)}`;
}
// The Global tab: China's real store chart first, then the same month-by-month arithmetic
// the Sensor Tower tab lays out -- same cards, same bar, same "shared the month with"
// chips -- with the range kept intact and the metric labelled per month, so a run that
// straddles the Nov 2023 basis change is obvious rather than silently averaged.
function bannerCNView(b){
  const cn=bannerCN(b), bm=state.monthly||{}, c=barColor(b);
  const head=`<h3>Global ranking — assumed all-platform revenue</h3>`;
  const how=`<p class="bm-note bm-recon">The Global series publishes only <b>${esc(gameName())}</b>'s <b>monthly total</b>, not per-banner. We give this banner the same <b>slice</b> of that total as it took of the month's daily revenue — read from <b>two daily sources</b>, game-i's Japan split and Qimai's China-iPhone split, <b>averaged where both exist</b> (game-i alone otherwise) — and add those slices across every month it ran. That total is <b>global and all-platform</b> (mobile + PC + PlayStation) while both daily sources are <b>mobile</b>, so the slice is a rougher proxy here than on the Sensor Tower tab — read it as scale and trend, never as sales.</p>`;
  const na=`<span class="muted">n/a</span>`;
  if(!cn.hasData){
    const blank=[[`Est. revenue`, na], ["All-time rank (CN¥)", na], [`${b.year} rank (CN¥)`, na],
                 ["Covered months", `0${cn.missing?` <span class="muted" style="font-size:12px">/ ${cn.missing}</span>`:""}`]]
      .map(([l,v])=>tileHTML(l,v)).join("");
    return `<div class="bm-stats">${blank}</div>`+head+how
      + `<p class="bm-note"><b>No Global month covers this run.</b> The monthly series starts <b>Nov 2021</b>, and the newest month only appears once that month's video is up.</p>`
      + cnRankBlock(b)+cnAnalysisBlock(b);
  }
  const months=cn.covered+cn.missing;
  const headline=`<div class="bm-headline">
    <span><span class="l">Est. revenue${cn.partial?" so far":""}</span><div class="v">≈${fmtCNYRange(cn.lo,cn.hi)}</div></span>
    <span class="sub">${cn.covered} of ${months} month${months>1?"s":""} covered · yuan, global, all platforms</span></div>
    ${placementLine(b, placeVal.cn, false, "All-platform revenue")}`;
  const r=cnRankInfo(b);
  const tiles=[
    [`Est. revenue${b.ongoing?" so far":cn.partial?" (so far)":""}`, `≈${fmtCNYRange(cn.lo,cn.hi)}`],
    ["All-time rank (CN¥)", `#${r.cum} / ${r.cumtot}`],
    [`${b.year} rank (CN¥)`, `#${r.yrank} / ${r.ytot}`],
    ["Covered months", `${cn.covered}${cn.missing?` <span class="muted" style="font-size:12px">/ ${months}</span>`:""}`],
  ].map(([l,v])=>tileHTML(l,v)).join("");
  const rows=cn.months.map(m=>{
    const lab=`${MONTHS[+m.ym.slice(5,7)-1]} ${m.ym.slice(0,4)}`;
    const co=((bm[m.ym]&&bm[m.ym].banners)||[]).filter(x=>x.i!==b._i && x.rev>0.001)
      .sort((a,d)=>d.rev-a.rev).map(x=>{ const ob=state.data.banners[x.i];
        return `<span class="bm-cochip" style="--av-ring:${barColor(ob)}"><span class="bm-coav">${avatarHTML(ob)}</span>${esc(x.name)}</span>`; });
    const coStr = co.length ? co.join("") : `<span class="muted">ran solo this month</span>`;
    const pct=Math.round(m.share*100);
    const tag=m.metric?` <span class="bm-stm-tag">${esc(m.metric)}</span>`:"";
    if(m.cnLo==null){
      return `<div class="bm-stm">
        <div class="bm-stm-top"><span class="mo">${lab}</span><span class="v muted" title="This month isn't in the Global series yet">no Global figure</span></div>
        <div class="bm-stm-math">${shareMath(m)} of the month — the Global figure lands once that month's video is up.</div>
        <div class="bm-stm-co"><span class="bm-co-l">Shared the month with</span> ${coStr}</div></div>`;
    }
    return `<div class="bm-stm">
      <div class="bm-stm-top"><span class="mo">${lab}${tag}</span><span class="v">≈${fmtCNYRange(m.contribLo,m.contribHi)}</span></div>
      <div class="bm-stm-mbar"><span class="bm-stm-mfill" style="width:${Math.max(2,m.share*100).toFixed(1)}%;background:${c}"></span></div>
      <div class="bm-stm-math">${shareMath(m)} × <b>${fmtCNYRange(m.cnLo,m.cnHi)}</b> ⟶ <b>≈${fmtCNYRange(m.contribLo,m.contribHi)}</b>${m.mihoyo?` <span class="bm-stm-note">支付中心 excluded</span>`:""}</div>
      <div class="bm-stm-co"><span class="bm-co-l">Shared the month with</span> ${coStr}</div></div>`;
  }).join("");
  const mixWarn = cn.mixed ? `<p class="bm-note bm-warn">This run spans the <b>Nov 2023</b> change from <b>总收入</b> (normally net of the store cut) to <b>总流水</b> (gross billings). The months below are on two different bases and the total mixes them — read the per-month rows, not the sum.</p>` : "";
  const partWarn = cn.partial ? `<p class="bm-note"><b>Partial run.</b> The series covers <b>${cn.covered}</b> of the <b>${cn.covered+cn.missing}</b> months this banner ran, so the total counts only those and grows as later months are published.</p>` : "";
  return `<div class="bm-stats">${tiles}</div>`
    + head+how+headline+mixWarn+partWarn+`<div class="bm-stmlist">${rows}</div>`+cnShareBlock(b)
    + cnRankBlock(b)+cnAnalysisBlock(b);
}
// A KPI tile. A CN range is half again as long as a yen figure, so anything long enough
// to wrap gets a smaller size rather than breaking across lines mid-number.
function tileHTML(label, value, sub=""){
  const plain=String(value).replace(/<[^>]*>/g,"");
  return `<div class="bm-stat"><span class="l">${label}</span>`
       + `<span class="v${plain.length>14?" long":""}">${value}</span>${sub}</div>`;
}
function bannerSTView(b){
  // a game no Sensor Tower report covers yet (one just launched) says so, as the main views do
  if(!srcHasData("st")) return noDataHTML("st");
  const st=bannerST(b), na=`<span class="muted">n/a</span>`;
  const r=st.hasData?stRankInfo(b):null;
  const tiles=[
    [`Est. revenue${b.ongoing?" so far":st.partial?" (so far)":""}`, st.hasData?`≈${fmtUSD(st.total)}`:na],
    ["All-time rank ($)", r?`#${r.cum} / ${r.cumtot}`:na],
    [`${b.year} rank ($)`, r?`#${r.yrank} / ${r.ytot}`:na],
    ["Covered months", st.hasData?`${st.covered}${st.missing?` <span class="muted" style="font-size:12px">/ ${st.covered+st.missing}</span>`:""}`:na],
  ].map(([l,v])=>tileHTML(l,v)).join("");
  return `<div class="bm-stats">${tiles}</div>${st.hasData?webStoreNote(b):""}${bannerSTBlock(b)}${bannerSTShareBlock(b)}`;
}
// A banner that opened in the middle of another's run (Argent Flow inside the Tangtang rerun):
// what each tab does with the days they shared. [{o, newcomer, when, off}] -- `newcomer` is
// the banner that opened mid-run, `off` its start as a run-day of the other.
function midRunPairs(b){
  ensureRuns(); const DAY=864e5, out=[];
  for(const o of state.data.banners){
    if(o===b || o._synthetic || o.pending) continue;
    const [inc, nw] = o.start<b.start ? [o,b] : o.start>b.start ? [b,o] : [null,null];
    if(!inc) continue;                                              // started together: an ordinary split
    const off=Math.round((Date.parse(nw.start)-Date.parse(inc.start))/DAY);
    if(off<2 || nw.start>=inc.end) continue;                        // a changeover, not a mid-run opening
    out.push({o, inc, nw, off, when:nw.start});
  }
  return out.sort((x,y)=>x.when<y.when?-1:1);
}
const bnName = x => esc((x.agents&&x.agents.length)?x.agents.join(" & "):(x.en||x.name));
const pairLine = (b,p) => p.nw===b
  ? `This banner opened on <b>${esc(per(p.when))}</b>, in the middle of <b>${bnName(p.inc)}</b>'s run`
  : `<b>${bnName(p.nw)}</b>${p.nw.rerun?" (rerun)":""} opened on <b>${esc(per(p.when))}</b>, in the middle of this run`;
function midRunNoteGi(b){
  const ps=midRunPairs(b); if(!ps.length) return "";
  return `<p class="bm-note bm-mid"><b>Shared run.</b> ${ps.map(p=>pairLine(b,p)).join(". ")}. game-i ranks the game, not the banner, so on the days they overlap both carry the same chart rank, and game-i splits each of those days between them (equally, first day +80%, last day −80%). This banner's figure, and its daily build-up below, are its share of those days.</p>`;
}
function midRunNoteQm(b){
  const ps=midRunPairs(b); if(!ps.length) return "";
  const g=state.qimai&&state.qimai.games&&state.qimai.games[state.tag];
  // build_qimai records what it did for each pair (qimai.json banners[i].midrun)
  const rec=p=>((g&&g.banners&&g.banners[b._i]&&g.banners[b._i].midrun)||[]).find(r=>r.inc===p.inc._i && r.new===p.nw._i);
  const lines=ps.map(p=>{
    const r=rec(p), inc = p.inc===b ? "this banner" : `<b>${bnName(p.inc)}</b>`, nw = p.nw===b ? "this banner" : `<b>${bnName(p.nw)}</b>`;
    if(!r || r.base==null) return `${pairLine(b,p)}: the days they share are split the way game-i splits them`;
    return r.moved>0
      ? `${pairLine(b,p)}: an even split would hand ${inc} part of that launch, so it is capped at its pre-launch level (about <b>${fmtUSD(r.base)}</b> a day) and ${nw} gets the rest — <b>${fmtUSD(r.moved)}</b> in all`
      : `${pairLine(b,p)}: the days they share are split the way game-i splits them — ${inc}'s share never went over its pre-launch level (about ${fmtUSD(r.base)} a day), so none of it was ${p.nw===b?"this banner's":"the newcomer's"} launch money`;
  });
  return `<p class="bm-note bm-mid"><b>Shared run.</b> ${lines.join(". ")}.</p>`;
}
// Qimai tab: China iPhone gross revenue (USD), a DAILY source so it is a direct
// per-banner total (summed over the run, concurrent days split like game-i) — no
// monthly-share guess. Shows the total and its month-by-month make-up.
// the switch inside the banner window
const cloudSwitch = on => `<button type="button" class="infolink cloudsw">${on ? "Show the main app only" : "Count the cloud app everywhere"}</button>`;
// "main app + cloud app" for one banner: China (Qimai)
function cloudLine(b){
  const x=bannerCloud(b); if(!x) return "";
  const nm=esc(x.c.name), g=qimaiMain(), late=b.ongoing && g.last && x.c.last && x.c.last<g.last ? ` Cloud figures run to ${esc(per(x.c.last))}, the main app's to ${esc(per(g.last))}.` : "";
  if(x.before) return `<p class="bm-note bm-both"><b>No cloud app yet.</b> ${esc(gameName())}'s cloud app in China (${nm}) came out on ${esc(per(x.c.released))}, after this banner.</p>`;
  return `<p class="bm-note bm-both"><b>${cloudIn()?"Cloud app included":"With the cloud app"}:</b> main app ${fmtUSD(x.main)} + ${nm} ${cvc(x.total, fmtUSD)} = <b>${fmtUSD(x.main+x.total)}</b>. ${esc(gameName())}'s cloud version is a separate app on China's App&nbsp;Store, so Qimai counts it apart. ${cloudIn() ? "Every figure on this tab <b>includes</b> it." : "The figures on this tab are the <b>main app only</b>."}${late} ${cloudSwitch(cloudIn())}</p>`;
}
// a cloud figure this site corrects (scrape.py CLOUD_WRONG_END): what game-i shows, and why it's off
function cloudFixText(b){
  const o=state.data.banners.find(x=>x!==b && x.rev_cloud_gi), v=jpCloudPart(b), nm=x=>esc(cmpDisp(x));
  const [first,next]=!o ? [] : b.start<o.start ? [b,o] : [o,b];
  return `<b>Corrected here:</b> game-i's cloud page shows ${G(v*b.rev_cloud_gi/b.rev_cloud)}`
    + (o ? `, because ${nm(first)}'s end date was entered there as ${nm(next)}'s, so it splits ${nm(next)}'s days between the two. That half is moved back to ${nm(next)}; the two together stay the same. Approximate, and dropped once the date is fixed on game-i.` : ".");
}
// and Japan (game-i): its own figure for this banner on the cloud app, where it has one
function jpCloudLine(b){
  const c=state.data && state.data.cloud_app; if(!c || !b || b._synthetic || b.end<c.released) return "";
  if(!(b.rev_cloud>0)) return `<p class="bm-note bm-both"><b>Main app only.</b> ${esc(gameName())} also has a cloud app in Japan (${esc(c.name)}), but game-i has no figure for this banner on it. The cloud app's monthly totals are in <b>by Month</b>.</p>`;
  if(jpIn()){ const v=jpCloudPart(b);
    return `<p class="bm-note bm-both"><b>Cloud app included:</b> main app ${G(b.rev-v)} + ${esc(c.name)} ${cvc(v, G)} = <b>${G(b.rev)}</b>. ${b.rev_cloud_gi ? cloudFixText(b) : "Both are game-i's own figures for this banner; it analyses the cloud app as a separate app."} ${cloudSwitch(true)}</p>`; }
  return `<p class="bm-note bm-both"><b>Main app only.</b> ${esc(gameName())} also has a cloud app in Japan (${esc(c.name)}), which game-i counts apart. ${cloudSwitch(false)}</p>`;
}
function bannerQimaiView(b){
  const qm=bannerQimai(b), na=`<span class="muted">n/a</span>`, r=qm.hasData?qimaiRankInfo(b):null;
  const scheduled=Math.round((Date.parse(b.end)-Date.parse(b.start))/864e5)+1;
  const lead=cnLead(state.tag);   // China server runs this many days ahead of game-i's global dates
  const sc=cnSchedule(), win=cnWindow(b);
  const schedWarn = sc ? `<p class="bm-note bm-warn">⚠ <b>${esc(gameName())}'s China edition ran its own banner order until ${esc(per(sc.sync))}</b>, then matched the global calendar. Before that, a banner's China revenue and rank are taken from <b>when that character's banner ran in China</b>, not its game-i (global) dates${win&&!win.none?` — here <b>${esc(per(win.start))} – ${esc(per(win.end))}</b>`:win&&win.none?` — <b>this banner never ran in China then</b>, so it has no China figures`:""}. China opened with ${esc(cnScheduleOrder())} (from its official China notices).</p>` : "";
  const offWarn = schedWarn || lead ? schedWarn + (lead ? `<p class="bm-note bm-warn">⚠ <b>${esc(gameName())}'s China server runs ${lead} days ahead of the global/JP schedule.</b> game-i tracks the global banner dates, so everything below is re-aligned onto this banner's <b>actual China run</b> (~${lead} days earlier): the dates on the chart and table are the China ones and won't match the game-i banner window, and the China total is this banner's real China performance — not whatever was selling globally on the same calendar days.</p>` : "") : "";
  const tiles=[
    [`Est. revenue${b.ongoing?" so far":""}`, qm.hasData?fmtUSD(qm.total):na, cvSub(qm.total, qmCloud(b), fmtUSD)],
    ["All-time rank ($)", r?`#${r.rank} / ${r.of}`:na],
    [`${b.year} rank ($)`, r?`#${r.yrank} / ${r.yof}`:na],
    ["Run length", b.ongoing?`Day ${Math.min(scheduled,qm.daily.length||1)} of ${scheduled}`:`${scheduled} days`],
  ].map(([l,v,s])=>tileHTML(l,v,s)).join("");
  const head=`<h3>Qimai — estimated China iPhone revenue</h3>
    <p class="bm-note">Qimai's <b>daily</b> China App&nbsp;Store <b>gross</b> estimate (USD), summed over this run. On days this banner shared with another, that day's China total is split between them the way game-i splits it (a launch in the middle of another banner's run keeps its launch spending — see <b>Shared run</b> where it applies). <b>China iOS only</b> — a small slice, not comparable to game-i (Japan), Sensor&nbsp;Tower (worldwide) or CN (all platforms). See <b>How these numbers work → Qimai</b> for why it reads low.</p>
    <div class="bm-headline">
      <span><span class="l">Est. revenue${b.ongoing?" so far":""}</span><div class="v">${qm.hasData?cvEq(qm.total, qmCloud(b), fmtUSD):na}</div></span>
      <span class="sub">China · iPhone${cloudIn()?" · main + cloud app":""} · gross · Qimai's own estimate</span></div>
    ${qm.hasData ? placementLine(b, placeVal.qimai, false, "China iPhone revenue") : ""}
    ${cloudLine(b)}
    ${qm.hasData && !sc ? midRunNoteQm(b) : ""}`;
  if(!qm.hasData) return `<div class="bm-stats">${tiles}</div>${head}${schedWarn}
    <p class="bm-note">No Qimai China-iPhone revenue for this banner — ${win&&win.none
      ? "it had no banner of its own in China before the editions synced — at most a permanent-pool rate-up next to another banner, and those days count for that banner, as in game-i's own listing"
      : "its game isn't in the Qimai set yet, or it ran before Qimai's daily data"}.</p>`;
  // build-up from the real daily series — same components as game-i's tab (burn analysis,
  // bars+cumulative chart, four-column daily table), but measured China dollars not a
  // rank reconstruction, and the rank column is the China iOS rank.
  const qbd=qimaiBD(b);
  let build="";
  if(qbd){
    // its own hover context so the chart's tooltip reads China dollars + China rank,
    // not game-i's yen (_bmCtx) — same split the CN rank graph uses (_cnCtx/data-cnday).
    _qbuCtx={start:qm.start||b.start, scheduled, days:qbd.days};
    build=`<h3>Estimated revenue build-up${b.ongoing?" so far":""}</h3>
      <p class="bm-note">Qimai estimates China-iPhone revenue <b>day by day</b>, so unlike the other tabs this build-up isn't spread from a monthly total — each bar is this banner's split of that day's China total and the line is the running total, up to <b>${qmPar(b)}</b>. Still a Qimai model estimate, just at daily resolution.</p>
      ${qimaiBurnBlock(b)}
      ${buildupSVG(qbd,b,fmtUSD,"qbu")}
      ${dailyTable(qbd,fmtUSD,"China&nbsp;rank")}
      <p class="bm-note">Why the biggest day comes <b>after</b> the best rank: Qimai dates its estimate about a day behind the App&nbsp;Store chart, so the spending of a launch day shows up mostly under the <b>next</b> date. The rank is where the game stood at the end of each day; the revenue is exactly as Qimai dates it.</p>`;
  }
  return `<div class="bm-stats">${tiles}</div>${head}${offWarn}${cnRankBlock(b,true)}${build}${qimaiAnalysisBlock(b)}`;
}

// Opening a comparable stacks it ON TOP of the banner you were reading rather than
// replacing it, so closing steps back to where you were instead of dumping you out.
// A back-stack rather than a second overlay on purpose: the modal's charts share one
// hover-tooltip context (_bmCtx, dayLabel.start), and two live modals would fight
// over it. `keepStack` is what a peer click passes; every other entry point starts fresh.
let _bmStack=[], _bmCur=null;
function closeBanner(){
  if(_bmStack.length){ openBanner(_bmStack.pop(), true); return; }
  bannerModal.hidden=true; bmTip.hidden=true;
}
function openBanner(b, keepStack){
  if(!keepStack) _bmStack=[];
  _bmCur=b;
  // the card takes the banner's OWN colour (the one its bar has on the chart, light/dark shade
  // per theme) in place of the game's accent — headings, the headline figure, borders
  { const [bl,bd]=barShades(b._synthetic?GAME_ACCENT[state.tag]:barColor(b));
    bannerModal.style.setProperty("--bm-acc-l", bl); bannerModal.style.setProperty("--bm-acc-d", bd); }
  const under=_bmStack.length?_bmStack[_bmStack.length-1]:null;
  const backBar=under
    ? `<button type="button" class="bm-back" id="bmBack">← Back to ${esc(peerName(under))}</button>` : "";
  if(b._synthetic){
    const mo=`${MONTHS[+b.start.slice(5,7)-1]} ${b.year}`;
    $("#bmBody").innerHTML=backBar+`
      <div class="bm-head" style="--av-ring:var(--muted)">
        <span class="bm-art sq mono syn">≈</span>
        <div class="bm-htext"><h2 id="bmTitle">${esc(b.name)}</h2>
          <div class="bm-sub">${mo}</div></div></div>
      <div class="bm-stats">
        <div class="bm-stat"><span class="l">Unlisted revenue</span><span class="v">${G(b.rev)}</span>${cvSub(b.rev, jpCloudPart(b), G)}</div>
        <div class="bm-stat"><span class="l">Month</span><span class="v" style="font-size:13px">${mo}</span></div></div>
      <p class="bm-note">This is <b>not a game-i banner</b>. game-i's monthly total for ${mo} is <b>${giPar(b)}</b> higher than the banners it has listed — most likely a rate-up/event game-i hasn't logged yet (its banner list lags), or off-banner sales. We show it so the game's timeline and totals aren't left looking idle. The figure comes straight from game-i's monthly table (月次売上予測); there's no per-day rank detail because it isn't tied to a listed banner.</p>`;
    bannerModal.querySelector(".modal-card").scrollTop=0; tip.hidden=true; bannerModal.hidden=false; return;
  }
  if(b.pending){
    const en2=b.agents&&b.agents.length?b.agents.join(" & "):"";
    const scheduled=Math.round((Date.parse(b.end)-Date.parse(b.start))/864e5)+1;
    const icons=(b.icons||[]).slice(0,10).map(u=>`<img class="bm-pi" src="${esc(u)}" alt="" referrerpolicy="no-referrer" data-fb="remove">`).join("");
    const title=`<h2 id="bmTitle">${esc(bLabel(b))} <span class="bm-pendtag">pending</span></h2>
      ${en2&&en2!==bLabel(b)?`<div class="bm-sub">${esc(en2)}</div>`:""}
      <div class="bm-period">${per(b.start)} – ${per(b.end)}</div>`;
    const head=b.banner_img
      ? `<div class="bm-hero" style="--av-ring:${barColor(b)}"><img src="${esc(b.banner_img)}" alt="" referrerpolicy="no-referrer" data-fb="art" data-alt="${esc((b.icons&&b.icons[0])||"")}"><div class="bm-herobar">${title}</div></div>`
      : `<div class="bm-head" style="--av-ring:${barColor(b)}">${(b.icons&&b.icons[0])?`<img class="bm-art sq" src="${esc(b.icons[0])}" alt="" referrerpolicy="no-referrer" data-fb="remove">`:""}<div class="bm-htext">${title}</div></div>`;
    $("#bmBody").innerHTML = backBar + head
      + `<div class="bm-stats"><div class="bm-stat"><span class="l">Run length</span><span class="v">${scheduled} days</span></div><div class="bm-stat"><span class="l">Source</span><span class="v" style="font-size:13px">JP game data</span></div></div>`
      + (icons?`<div class="bm-picons">${icons}</div>`:"")
      + `<p class="bm-note"><b>Not on game-i yet.</b> This is a real ${esc(gameName())} banner from the game's own <b>JP</b> data — game-i hasn't logged it, so there's <b>no daily revenue estimate</b> for it. It'll pick up its ¥ figure and rank curve automatically once game-i adds it. (A brand-new character may show its Japanese name until an official English one exists.)</p>`;
    bannerModal.querySelector(".modal-card").scrollTop=0; tip.hidden=true; bannerModal.hidden=false; return;
  }
  dayLabel.start=b.start+"T00:00:00";
  const en=b.agents&&b.agents.length?b.agents.join(" & "):(b.related||"");
  const rr=b.rerun?`<span class="rr">↻ rerun</span>`:"";
  const live=b.ongoing?`<span class="bm-live">● Running</span>`:"";
  const scheduled=Math.round((Date.parse(b.end)-Date.parse(b.start))/864e5)+1;
  const elapsed=b.rank_series?b.rank_series.length:Math.min(scheduled,Math.round((Date.now()-Date.parse(b.start))/864e5)+1);
  const stats=[
    [`Est. revenue${b.ongoing?" so far":""}`, state.data.awaiting_gamei && !(b.rev>0) ? "Waiting for game-i" : G(b.rev), cvSub(b.rev, jpCloudPart(b), G)],
    ["All-time rank", `#${b.cum} / ${b.cumtot}`],
    [`${b.year} rank`, `#${b.yrank} / ${b.ytot}`],
    ["Run length", b.ongoing?`Day ${elapsed} of ${scheduled}`:`${scheduled} days`],
  ].map(([l,v,s])=>tileHTML(l,v,s)).join("");

  // header: full-width hero art when we have banner art, else icon-left compact row
  const title=`<h2 id="bmTitle">${esc(bLabel(b))} ${rr}${live}</h2>
    ${en&&en!==bLabel(b)?`<div class="bm-sub">${esc(en)}</div>`:""}
    <div class="bm-period">${per(b.start)} – ${per(b.end)}</div>`;
  const head=b.banner_img
    ? `<div class="bm-hero" style="--av-ring:${barColor(b)}">
         <img${artPos(esc(b.banner_img))} src="${esc(b.banner_img)}" alt="" referrerpolicy="no-referrer" data-fb="art" data-alt="${esc((b.icons&&b.icons[0])||"")}">
         <div class="bm-herobar">${title}</div></div>`
    : `<div class="bm-head" style="--av-ring:${barColor(b)}">
         ${b.icons&&b.icons[0]?`<img class="bm-art sq" src="${esc(b.icons[0])}" alt="" referrerpolicy="no-referrer" data-fb="remove">`:""}
         <div class="bm-htext">${title}</div></div>`;

  const s=jpOwn(b); const known=s.filter(v=>v!=null);
  let curve;
  if(known.length){
    const first=s.find(v=>v!=null), last=[...s].reverse().find(v=>v!=null), best=Math.min(...known);
    const cap=b.ongoing
      ? `Opened at <b>#${first}</b>, currently <b>#${last}</b> (peaked <b>#${best}</b>) — <b>still running</b>.`
      : `Opened at <b>#${first}</b>, peaked at <b>#${best}</b>, closed at <b>#${last}</b>.`;
    curve=`<h3>Daily iOS store rank during the run</h3>
      <div class="bm-cap">${cap}</div>
      ${placementLine(b, placeVal.jpPeak, true, "Japan peak rank")}
      ${rankCurveSVG(b)}
      <p class="bm-note">#1 is the top of Japan's App Store top-grossing chart. Breaks in the line are days the app sat below game-i's trackable ~top&nbsp;200 (counted as ¥0). <b>Faded</b> days come after another banner opened mid-run: the game's rank then is mostly that launch's, so they never count toward this banner's peak. Rank is snapshotted at midnight JST, so a launch day can read below-200 when the banner went live after the snapshot. iOS only — game-i keeps no daily Android history.</p>`;
  } else {
    curve=`<h3>Daily iOS store rank during the run</h3>
      <p class="bm-note">No daily rank data for this run — the app stayed below game-i's trackable ~top&nbsp;200 throughout (counted as ¥0), or the run predates game-i's rank history.</p>`;
  }

  const sh=b._share;
  let shareBlock="";
  if(sh&&sh.on){
    shareBlock=`<h3>Shared with concurrent banners</h3>
      <p class="bm-note">game-i splits each day's revenue among every banner running that day (equally, first day +80%, last day −80%). This one overlapped <b>${sh.with.length}</b> other banner${sh.with.length>1?"s":""} on <b>${sh.days}</b> of its ${sh.totalDays} days — up to a <b>${sh.maxN}-way</b> split. The hatched part of its bar (and the hatched days below) mark that portion.</p>
      <div class="bm-stats bm-share3">
        <div class="bm-stat"><span class="l">On its own</span><span class="v">${G(sh.soloRev)}</span>${cvSub(sh.soloRev, sh.soloC, G)}</div>
        <div class="bm-stat"><span class="l">While shared</span><span class="v">${G(sh.sharedRev)}</span>${cvSub(sh.sharedRev, sh.sharedC, G)}</div>
        <div class="bm-stat sum"><span class="l">Total</span><span class="v">${G(b.rev)}</span>${cvSub(b.rev, jpCloudPart(b), G)}</div>
      </div>
      ${alongsideChips(sh)}`;
  }

  const bd=dailyBreakdown(b);
  // context for the shared hover tooltip on both charts (keyed by day index)
  _bmCtx={start:b.start, scheduled, days:(bd?bd.days:[]).map(x=>x)};
  let build="";
  if(bd){
    build=`<h3>Estimated revenue build-up${b.ongoing?" so far":""}</h3>
      <p class="bm-note bm-recon">game-i publishes only one total per banner. This splits that ${giPar(b)} across the run by each day's rank and, on days it shared, its share of the day (bars = that day's share, line = running total), using game-i's published rank→revenue curve. It's an illustration of how the total accumulated — not a separately reported daily figure.</p>
      ${burnBlock(b)}
      ${buildupSVG(bd,b)}
      ${dailyTable(bd)}`;
  }

  const gameiHead=`<h3>game-i — estimated Japan revenue</h3>
    ${state.data.banners_from==="official"
      ? `${RECON_WARN}<p class="bm-note bm-recon">game-i tracks ${esc(gameName())}'s Japan revenue every day but has no banner page for it, so this figure is <b>rebuilt the way game-i builds its own</b>: the banner dates come from the game's <a href="${esc(state.data.source)}" target="_blank" rel="noopener">official notices</a>${b.source_url?` (<a href="${esc(b.source_url)}" target="_blank" rel="noopener">this banner</a>)`:""}, and each day's share of game-i's monthly total (月次売上予測), weighted by that day's rank, goes to the banners running that day — split equally, first day +80%, last day −80%, as game-i does — and, as on game-i, only days in the iOS top 200 count, so a run spent below the chart earns nothing here. In game-i's "G" unit (1億G ≈ ¥100 million).</p>`
      : `<p class="bm-note bm-recon">game-i publishes one figure per banner: its estimate of what the banner earned from mobile gacha <b>in Japan</b>, in its own "G" unit (1億G ≈ ¥100 million). It is the only per-banner revenue anyone publishes, which is why the other tabs lean on its shape.</p>`}
    <div class="bm-headline">
      <span><span class="l">Est. revenue${b.ongoing?" so far":""}</span><div class="v">${state.data.awaiting_gamei && !(b.rev>0) ? "Waiting for game-i" : cvEq(b.rev, jpCloudPart(b), G)}</div></span>
      <span class="sub">Japan · mobile only · ${b.simulated?"simulated until game-i publishes its figure":extraNote(b)?"game-i's estimate, split with the rerun it includes":jpCloudPart(b)>0?(b.rev_cloud_gi?"game-i's estimates, cloud app corrected here":"game-i's own estimates, main app + cloud app"):"game-i's own estimate"}${usdOn()?` · yen at ${esc(fxLine())}`:""}</span></div>
    ${b.simulated?`<p class="bm-note bm-warn"><b>Simulated.</b> ${esc(SIM_TIP)}</p>`:""}
    ${extraNote(b)?`<p class="bm-note bm-warn"><b>${b.extra?"Rerun not listed by game-i.":"Split with a rerun."}</b> ${esc(extraNote(b))}</p>`:""}
    ${webStoreNote(b)}
    ${jpCloudLine(b)}
    ${bothLine(b)}
    ${placementLine(b, placeVal.gamei, false, "Japan revenue")}
    ${midRunNoteGi(b)}`;
  // Build-up sits directly under the rank curve: it is the same run, day by day, read
  // off that very curve -- so the two belong together, before the peer comparison.
  const gameiHTML=`<div class="bm-stats">${stats}</div>${gameiHead}${curve}${build}${jpAnalysisBlock(b)}${shareBlock}`;
  const hasQM = hasQimai(state.tag);
  let active = state.dataSource==="st" ? "st" : state.dataSource==="cn" ? "cn" : state.dataSource==="qimai" ? "qimai" : "gamei";
  if(active==="qimai" && !hasQM) active="gamei";   // banner's game has no Qimai data
  // the Global tab carries two different things: China's real store chart (daily) and the
  // monthly CN¥ estimate. Either one alone is worth the tab.
  const hasCN = !!(state.cn && state.cn.games && state.cn.games[state.tag])
             || !!(state.cnrank && state.cnrank.games && state.cnrank.games[state.tag]);
  const toggle=`<div class="seg bm-seg" id="bmSrc" role="tablist" aria-label="Data source for this banner">
    <button data-bmsrc="gamei" class="${active==="gamei"?"on":""}" aria-selected="${active==="gamei"}" title="game-i's JP per-banner revenue estimate">game-i<span class="bms-sub">JP ¥</span></button>`
    + (hasQM?`<button data-bmsrc="qimai" class="${active==="qimai"?"on":""}" aria-selected="${active==="qimai"}" title="China iPhone App Store gross revenue (USD), Qimai's daily estimate">Qimai<span class="bms-sub">CN iPhone $</span></button>`:"")
    + `<button data-bmsrc="st" class="${active==="st"?"on":""}" aria-selected="${active==="st"}" title="Assumed combined worldwide revenue from the Sensor Tower monthly reports">Sensor Tower<span class="bms-sub">combined $</span></button>`
    + (hasCN?`<button data-bmsrc="cn" class="${active==="cn"?"on":""}" aria-selected="${active==="cn"}" title="Assumed global all-platform revenue from 天天背锅崩坏娘's monthly ranking (mobile + PC + console), plus China's own iPhone store chart day by day">Global<span class="bms-sub">CN¥</span></button>`:"")
    + `</div>`;
  $("#bmBody").innerHTML=backBar+head+toggle
    +`<div id="bmGamei"${active!=="gamei"?" hidden":""}>${gameiHTML}</div>`
    +(hasQM?`<div id="bmQimai"${active!=="qimai"?" hidden":""}>${bannerQimaiView(b)}</div>`:"")
    +`<div id="bmST"${active!=="st"?" hidden":""}>${bannerSTView(b)}</div>`
    +(hasCN?`<div id="bmCN"${active!=="cn"?" hidden":""}>${bannerCNView(b)}</div>`:"");
  bannerModal.querySelector(".modal-card").scrollTop=0;
  tip.hidden=true;
  bannerModal.hidden=false;
}
$("#bmClose").onclick=()=>closeBanner();
bannerModal.onclick=e=>{ if(e.target===bannerModal) closeBanner(); };

// shared hover tooltip for both in-modal charts (rank curve + revenue build-up)
let _bmCtx=null, _cnCtx=null, _qbuCtx=null;
function showCnTip(i,e){
  const day=_cnCtx&&_cnCtx.days[i]; if(!day){ bmTip.hidden=true; return; }
  const dt=new Date(day.iso+"T00:00:00");
  const where = day.rank!=null ? `#${day.rank}` : `<span style="color:var(--muted)">below #${day.depth}</span>`;
  bmTip.innerHTML=`<div class="body">
    <h4>${dt.toLocaleDateString("en",{month:"short",day:"numeric",year:"numeric"})}</h4>
    <div style="color:var(--muted);font-size:11.5px">Day ${i+1} · China, all apps</div>
    <dl>${day.isPeak && day.best!=null && day.best!==day.rank ? `<dt>Peak (during the day)</dt><dd><b>#${day.best}</b></dd><dt>End of day</dt><dd>${where}</dd>`
      : `<dt>End of day</dt><dd><b>${where}</b></dd>${day.best!=null && day.best!==day.rank ? `<dt>Best that day</dt><dd>#${day.best}</dd>` : ""}`}
    <dt>Chart known</dt><dd>${day.depth} deep</dd>
    <dt>Read from</dt><dd>${esc(CN_SRC_NAME[day.src]||String(day.src||"-"))}</dd></dl></div>`;
  bmTip.hidden=false;
  const pad=14,w=bmTip.offsetWidth,h=bmTip.offsetHeight;
  let x=e.clientX+pad,y=e.clientY+pad;
  if(x+w>innerWidth)x=e.clientX-w-pad; if(y+h>innerHeight)y=e.clientY-h-pad;
  bmTip.style.left=Math.max(6,x)+"px"; bmTip.style.top=Math.max(6,y)+"px";
}
const bmTip=$("#bmTip");
function showBmTip(dayIdx,e){
  const day=_bmCtx&&_bmCtx.days[dayIdx]; if(!day){ bmTip.hidden=true; return; }
  const d=new Date(_bmCtx.start+"T00:00:00"); d.setDate(d.getDate()+day.i);
  const dateStr=d.toLocaleDateString("en",{month:"short",day:"numeric",year:"numeric"});
  // same three states as the daily table: own rank, someone else's day (paused, or a
  // banner that launched mid-run), or genuinely below the chart
  const mu=t=>`<span style="color:var(--muted)">${t}</span>`;
  const rank = day.rank!=null ? `#${day.rank}`
    : day.paused&&day.other ? mu(`${day.gameRank!=null?`#${day.gameRank} · `:""}paused — ${esc(day.other)} ran alone`)
    : day.other ? mu(`${day.gameRank!=null?`#${day.gameRank} · `:""}lifted by ${esc(day.other)}'s launch`)
    : mu("below top 200");
  const add  = day.add>=0.005 ? "+"+cvPar(day.add, day.c||0, G) : (day.rank==null ? "¥0" : "≈¥0");
  bmTip.innerHTML=`<div class="body">
    <h4>${dateStr}</h4>
    <div style="color:var(--muted);font-size:11.5px">Day ${day.i+1} of ${_bmCtx.scheduled}</div>
    <dl><dt>iOS rank</dt><dd>${rank}</dd>
    <dt>Est. that day</dt><dd>${add}</dd>
    <dt>Cumulative</dt><dd><b>${cvEq(day.cum, day.cumC||0, G)}</b></dd></dl></div>`;
  bmTip.hidden=false;
  const pad=14,w=bmTip.offsetWidth,h=bmTip.offsetHeight;
  let x=e.clientX+pad,y=e.clientY+pad;
  if(x+w>innerWidth)x=e.clientX-w-pad; if(y+h>innerHeight)y=e.clientY-h-pad;
  bmTip.style.left=Math.max(6,x)+"px"; bmTip.style.top=Math.max(6,y)+"px";
}
// Qimai build-up chart tooltip: China dollars + China iOS rank (mirrors showBmTip, which
// is game-i's yen). Its own context (_qbuCtx) because both build-up charts live in #bmBody.
function showQbuTip(i,e){
  const day=_qbuCtx&&_qbuCtx.days[i]; if(!day){ bmTip.hidden=true; return; }
  const d=new Date(_qbuCtx.start+"T00:00:00"); d.setDate(d.getDate()+day.i);
  const dateStr=d.toLocaleDateString("en",{month:"short",day:"numeric",year:"numeric"});
  const rank = day.rank==null ? `<span style="color:var(--muted)">below top 200</span>` : `#${day.rank}`;
  const add  = day.add>=1 ? "+"+cvPar(day.add, day.c||0, fmtUSD) : "≈$0";
  bmTip.innerHTML=`<div class="body">
    <h4>${dateStr}</h4>
    <div style="color:var(--muted);font-size:11.5px">Day ${day.i+1} of ${_qbuCtx.scheduled} · China iPhone</div>
    <dl><dt>China rank</dt><dd>${rank}</dd>
    <dt>Est. that day</dt><dd>${add}</dd>
    <dt>Cumulative</dt><dd><b>${cvEq(day.cum, day.cumC||0, fmtUSD)}</b></dd></dl></div>`;
  bmTip.hidden=false;
  const pad=14,w=bmTip.offsetWidth,h=bmTip.offsetHeight;
  let x=e.clientX+pad,y=e.clientY+pad;
  if(x+w>innerWidth)x=e.clientX-w-pad; if(y+h>innerHeight)y=e.clientY-h-pad;
  bmTip.style.left=Math.max(6,x)+"px"; bmTip.style.top=Math.max(6,y)+"px";
}
$("#bmBody").addEventListener("pointermove",e=>{
  const cn=e.target.closest("[data-cnday]");
  if(cn){ showCnTip(+cn.dataset.cnday,e); return; }
  const qb=e.target.closest("[data-qbu]");
  if(qb){ showQbuTip(+qb.dataset.qbu,e); return; }
  const el=e.target.closest("[data-day]"); if(!el){ bmTip.hidden=true; return; }
  showBmTip(+el.dataset.day,e);
});
$("#bmBody").addEventListener("pointerleave",()=>bmTip.hidden=true);
$("#bmBody").addEventListener("click",e=>{
  // a comparable in "How this run compares" opens that banner in place
  if(e.target.closest("#bmBack")){ closeBanner(); return; }
  const peer=e.target.closest(".bm-peer[data-i], .bm-cav[data-i]");
  if(peer){ if(_bmCur) _bmStack.push(_bmCur); openBanner(state.data.banners[+peer.dataset.i], true); return; }
  const btn=e.target.closest("[data-bmsrc]"); if(!btn) return;
  const which=btn.dataset.bmsrc;
  $("#bmSrc").querySelectorAll("[data-bmsrc]").forEach(x=>{ const on=x===btn; x.classList.toggle("on",on); x.setAttribute("aria-selected",on); });
  const g=$("#bmGamei"), s=$("#bmST"), c=$("#bmCN"), q=$("#bmQimai");
  if(g) g.hidden=which!=="gamei";
  if(s) s.hidden=which!=="st";
  if(c) c.hidden=which!=="cn";
  if(q) q.hidden=which!=="qimai";
  bmTip.hidden=true;
});

// ---- controls ----
const isPeriodMode = m => m==="year"||m==="month"||m==="version";
function updateDirLabel(){
  const byRev = state.mode==="rank" || (isPeriodMode(state.mode) && state.periodSort==="ranking");
  $("#bDir").textContent = rankByScored()
    ? (state.reverse ? "Worst first" : "Best first")
    : byRev
    ? (state.reverse ? "Lowest first" : "Highest first")
    : (state.reverse ? "Oldest first" : "Newest first");
  const bs=$("#bSort"); if(bs) bs.value = state.periodSort;
}
function setMode(m){
  state.mode=m;
  [["bTime","time"],["bGraph","graph"],["bRank","rank"],["bYear","year"],["bMonth","month"],["bVersion","version"],["bAgree","agree"]].forEach(([id,mm])=>{
    const el=$("#"+id); el.classList.toggle("on",m===mm); el.setAttribute("aria-selected",m===mm);
  });
  if(state.data) populateGraphYears();            // the year chips depend on the view (Monthly lists month years)
  updateControlVis();
  if(state.data && revModeOf(state.data)!==state._revApplied){ updateDirLabel(); rebuildInPlace(); return; }
  updateDirLabel();
  if(!state.table) render();
}
$("#bSort").onchange=function(){ state.periodSort = this.value; updateDirLabel(); if(!state.table) render(); };
$("#revMode").querySelectorAll("[data-revmode]").forEach(btn=>btn.onclick=()=>{
  if(state.revMode===btn.dataset.revmode) return;
  state.revMode=btn.dataset.revmode; rebuildInPlace();        // rebuild every derived view from the new figures
});
// the US$ toggle: relabel the yen / yuan sources, then redraw whatever is on screen
function applyCcy(){
  const btn=$("#ccyBtn"), ok=!!(fxRate("JPY") && fxRate("CNY")), on=usdOn();
  if(btn){
    btn.hidden=!ok; btn.classList.toggle("on", on); btn.setAttribute("aria-pressed", String(on));
    btn.textContent = on ? "US$" : "¥";
    if(ok){ const f=state.fx;
      btn.title = (on ? "Showing yen and yuan in US$" : "Show yen and yuan in US$")
        + ` — $1 = ¥${f.per_usd.JPY} = CN¥${f.per_usd.CNY} (${f.source}, ${per(f.date)}). Click to switch.`; }
  }
  const gi=$("#dataSrc")&&$("#dataSrc").querySelector('[data-src="gamei"]'), cn=$("#dataSrc")&&$("#dataSrc").querySelector('[data-src="cn"]');
  if(gi) gi.textContent = on ? "game-i ¥→$" : "game-i ¥";
  if(cn) cn.textContent = on ? "Global CN¥→$" : "Global CN¥";
  const bo=$("#dataSrc")&&$("#dataSrc").querySelector('[data-src="both"]');
  if(bo && ok) bo.title=`Japan + China iPhone in one figure: game-i's yen at ${fxLine()}, plus Qimai's China iPhone dollars`;
  if(state.data){ fxNote(!state.table && !rankByScored()); foldNotes(); }
  document.documentElement.classList.toggle("ccy-usd", on);
}
// the "Today's prices" toggle (inflation), next to US$
function applyInfl(){
  const btn=$("#inflBtn"); if(!btn) return;
  const ok=!!(state.cpi && state.cpi.us && state.cpi.jp), on=inflOn();
  btn.hidden=!ok; btn.classList.toggle("on", on); btn.setAttribute("aria-pressed", String(on));
  if(ok) btn.title = on
    ? `Showing every figure in ${cpiMonth()} prices: adjusted for inflation with the US consumer price index (dollars) and Japan's (yen). Click to show them as they were earned.`
    : `Show every figure in today's prices (${cpiMonth()}), adjusted for inflation with the US consumer price index for dollars and Japan's for yen. Off: figures as they were earned.`;
  document.documentElement.classList.toggle("infl-on", on);
}
async function afterMoneyToggle(){
  if(!state.data) return;
  if(await fxRefresh()) return;          // reloaded with the new figures (and re-rendered)
  renderStats(); render();
  if(_bmCur && !bannerModal.hidden){
    const tab=document.querySelector("#bmSrc [data-bmsrc].on"), y=bannerModal.querySelector(".modal-card").scrollTop;
    openBanner(_bmCur, true);
    if(tab){ const t=document.querySelector(`#bmSrc [data-bmsrc="${tab.dataset.bmsrc}"]`); if(t && !t.classList.contains("on")) t.click(); }
    bannerModal.querySelector(".modal-card").scrollTop=y; }
  if($("#compareModal") && !$("#compareModal").hidden && typeof renderCompareResult==="function") renderCompareResult();
}
// the "Cloud app" toggle, right of the years: there only when the source on screen has a cloud
// app to add for this game (Qimai's China one, game-i's Japan one)
function applyCloudBtn(){
  const btn=$("#cloudBtn"); if(!btn) return;
  const on=cloudOn(), s=state.dataSource, every=state.table || state.mode==="agree" || rankByScored();
  const cn=!!cloudGame() && (every || s==="qimai" || s==="both"), jp=!!(state.data && state.data.cloud_app) && (every || s==="gamei" || s==="both");
  // it sits right of the years: the filter's, or the period views' own year picker
  const at=$("#gfilter").hidden ? $("#bYearsWrap") : $("#gyears"); if(btn.previousElementSibling!==at) at.after(btn);
  btn.hidden=!(cn || jp); btn.classList.toggle("on", on); btn.setAttribute("aria-pressed", String(on));
  const what=[jp?(state.data.banners.some(b=>b.rev_cloud>0)?"Japan (game-i)":"Japan (game-i, monthly totals only)"):"", cn?"China (Qimai)":""].filter(Boolean).join(" and ");
  btn.title = on ? `Counting the separate cloud app in ${what}: the lighter part of each bar. Click for the main app only.`
    : `Add the game's separate cloud app in ${what}. Off: main app only.`;
}
async function toggleCloud(){
  _cloud=!_cloud;
  try{ localStorage.setItem("cloud", _cloud ? "on" : "off"); }catch(e){}
  applyCloudBtn();
  await afterMoneyToggle();
}
if($("#cloudBtn")) $("#cloudBtn").onclick=toggleCloud;
document.addEventListener("click",e=>{ if(e.target.closest(".cloudsw")) toggleCloud(); });
if($("#inflBtn")) $("#inflBtn").onclick=async ()=>{
  _infl=!_infl;
  try{ localStorage.setItem("infl", _infl ? "on" : "off"); }catch(e){}
  applyInfl(); applyCcy();
  await afterMoneyToggle();
};
$("#ccyBtn").onclick=async ()=>{
  _ccy = _ccy==="usd" ? "native" : "usd";
  try{ localStorage.setItem("ccy",_ccy); }catch(e){}
  applyCcy(); applyInfl();
  if(!state.data) return;
  if(await fxRefresh()) return;          // reloaded in the other currency (and re-rendered)
  renderStats(); render();
  if(_bmCur && !bannerModal.hidden){        // reopen the banner window on the tab that was showing
    const tab=document.querySelector("#bmSrc [data-bmsrc].on"), y=bannerModal.querySelector(".modal-card").scrollTop;
    openBanner(_bmCur, true);
    if(tab){ const t=document.querySelector(`#bmSrc [data-bmsrc="${tab.dataset.bmsrc}"]`); if(t && !t.classList.contains("on")) t.click(); }
    bannerModal.querySelector(".modal-card").scrollTop=y; }
  if($("#compareModal") && !$("#compareModal").hidden && typeof renderCompareResult==="function") renderCompareResult();
};
$("#dataSrc").querySelectorAll("[data-src]").forEach(btn=>btn.onclick=async ()=>{
  state.dataSource=btn.dataset.src;
  $("#dataSrc").querySelectorAll("[data-src]").forEach(b=>b.classList.toggle("on",b===btn));
  applyCcy();
  if(await fxRefresh()) return;          // "game-i + Qimai $" turns the dollars on (or off again)
  renderStats();                       // header tiles follow the active data source too
  if(!state.table) render();
});
$("#bTime").onclick=()=>setMode("time");
$("#bRank").onclick=()=>setMode("rank");
$("#bGraph").onclick=()=>setMode("graph");
$("#bYear").onclick=()=>setMode("year");
$("#bMonth").onclick=()=>setMode("month");
$("#bVersion").onclick=()=>setMode("version");
$("#bAgree").onclick=()=>setMode("agree");
$("#agModeWrap").querySelectorAll("[data-agmode]").forEach(btn=>btn.onclick=()=>{
  state.agreeMode=btn.dataset.agmode;
  $("#agModeWrap").querySelectorAll("[data-agmode]").forEach(b=>b.classList.toggle("on",b===btn));
  if(!state.table) render();
});
$("#bDir").onclick=()=>{ state.reverse=!state.reverse; updateDirLabel(); if(!state.table) render(); };
$("#bTable").onclick=function(){state.table=!state.table;
  this.classList.toggle("on",state.table); this.textContent=state.table?"Chart view":"Table view";
  render();};   // render() -> updateControlVis() switches the rest of the row

// ---- Compare: head-to-head between two banners ----------------------------------
// A banner is one event, so a fair comparison is day-for-day: it caps BOTH runs to the
// number of days the SHORTER one has (an ongoing banner five days in is compared against
// only the first five days of a finished one). Every metric that exists is computed over
// that window and scored, and whichever banner wins more metrics is called the better run.
// It works across games too — the same rank-and-revenue sources apply — with a warning,
// because the games measure on different scales.
//
// The metric extractors (bannerST/bannerCN/bannerQimai/cnRunSeries/dailyBreakdown) all read
// the global `state` for the CURRENT game. To pull a banner from another game we load that
// game into its own prepared context and briefly swap the globals to it while extracting —
// see loadCtx / withCtx. Only one game's data is ever live at a time, so this reuses every
// existing (tested) calculation instead of duplicating it.
const MONTHS_ABBR=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function cmpDate(iso){ if(!iso) return ""; const [y,m]=iso.split("-"); return `${MONTHS_ABBR[+m-1]} ${y}`; }

// Prepare a game's data exactly as selectGame does, but into a cached side context rather
// than the live globals, so its banners carry the same _i / monthly attribution / sharing.
async function loadCtx(tag){
  state._ctx=state._ctx||{};
  if(state._ctx[tag]) return state._ctx[tag];
  const data=fxAdjust(await getJSON(`data/${tag}.json`));
  const save={tag:state.tag,data:state.data,monthly:state.monthly,
    gb:state._gameBurn,cp:state._cnPeers,jp:state._jpPeers};
  try{
    state.tag=tag; state.data=data;
    state.data.banners=state.data.banners.filter(b=>!b._synthetic&&!b.pending);
    applyJpCloud();
    computeMonthly();
    state.data.banners=state.data.banners.concat(computeUnlisted());
    [...state.data.banners].sort((a,b)=>b.rev-a.rev).forEach((b,i)=>b._rank=i+1);
    state.data.banners.forEach((x,i)=>x._i=i);
    computeSharing();
    state._gameBurn=undefined; state._cnPeers=undefined; state._jpPeers=undefined;
    state._ctx[tag]={tag, data:state.data, monthly:state.monthly, name:(state.data.name||tag)};
  } finally {
    Object.assign(state,{tag:save.tag,data:save.data,monthly:save.monthly,
      _gameBurn:save.gb,_cnPeers:save.cp,_jpPeers:save.jp});
  }
  return state._ctx[tag];
}
// Run fn with the globals pointed at ctx's game, then restore. Synchronous — JS is single
// threaded, so nothing else reads the globals while fn runs.
function withCtx(ctx, fn){
  const save={tag:state.tag,data:state.data,monthly:state.monthly,
    gb:state._gameBurn,cp:state._cnPeers,jp:state._jpPeers};
  try{
    state.tag=ctx.tag; state.data=ctx.data; state.monthly=ctx.monthly;
    state._gameBurn=undefined; state._cnPeers=undefined; state._jpPeers=undefined;
    return fn();
  } finally {
    Object.assign(state,{tag:save.tag,data:save.data,monthly:save.monthly,
      _gameBurn:save.gb,_cnPeers:save.cp,_jpPeers:save.jp});
  }
}
// English-preferred display name for a banner: the character(s) in English where we have
// them (agents / the `en` field), else game-i's raw name (which for HoYo games is Japanese).
function cmpDisp(b){
  if(b.agents&&b.agents.length) return b.agents.join(" & ");
  if(b.en) return b.en;
  return bLabel(b);
}
// Load every game once and index every real banner, so both pickers can search across games.
async function buildCompareIndex(){
  if(state._cmpIndex) return;
  await Promise.all((state.games||[]).map(g=>loadCtx(g.game).catch(()=>null)));
  const idx=[];
  for(const g of (state.games||[])){ const ctx=state._ctx&&state._ctx[g.game]; if(!ctx) continue;
    ctx.data.banners.forEach(b=>{ if(b._synthetic||b.pending) return;
      const disp=cmpDisp(b);
      idx.push({gtag:g.game, i:b._i, label:disp,
        en:(b.agents&&b.agents.length?b.agents.join(" & "):""), jp:(b.name&&b.name!==disp?b.name:""),
        game:g.name, icon:(b.icons&&b.icons[0])||"", rev:b.rev||0, start:b.start, rerun:!!b.rerun}); });
  }
  idx.sort((a,b)=> a.game===b.game ? b.rev-a.rev : (a.game<b.game?-1:1));
  state._cmpIndex=idx;
  const rc={}; idx.forEach(it=>{ const k=it.gtag+"|"+it.label.toLowerCase(); rc[k]=(rc[k]||0)+1; });
  state._cmpRunCounts=rc;               // how many banners share a character label (for "compare reruns")
}
// Every banner of one character (same game + display label), chronological — powers the
// one-click "compare its reruns".
function cmpRunsOf(tag,label){
  const k=(label||"").toLowerCase();
  return (state._cmpIndex||[]).filter(it=>it.gtag===tag && it.label.toLowerCase()===k)
    .slice().sort((a,b)=> a.start<b.start?-1 : a.start>b.start?1 : 0);
}

// The periods (months / years / versions) of one game that can be compared, newest first.
function gamePeriods(ctx, kind){
  return withCtx(ctx,()=>{
    if(kind==="month"){
      return Object.keys(ctx.monthly||{}).filter(ym=>/^\d{4}-\d{2}$/.test(ym)).sort().reverse()
        .map(ym=>({key:ym, label:`${MONTHS_ABBR[+ym.slice(5,7)-1]} ${ym.slice(0,4)}`}));
    }
    if(kind==="year"){
      const ys=new Set((ctx.data.banners||[]).filter(b=>!b._synthetic&&!b.pending).map(b=>+String(b.start).slice(0,4)));
      return [...ys].sort((a,b)=>b-a).map(y=>({key:String(y), label:String(y)}));
    }
    if(kind==="version"){
      const v=VERSIONS[ctx.tag]||[];
      return v.map(x=>({key:x[0], label:x[0]})).reverse();
    }
    return [];
  });
}
const _cmpISO=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
// The calendar [start,end] a comparable entity spans (end is the scheduled/period end, not
// yet capped to today — the snapshot builder does the elapsed cap).
function entityRange(ctx, kind, key){
  if(kind==="banner"){ const b=ctx.data.banners[+key]; return {start:b.start, end:b.end}; }
  if(kind==="month"){ const y=+key.slice(0,4), m=+key.slice(5,7);
    return {start:`${key}-01`, end:_cmpISO(new Date(y, m, 0))}; }              // day 0 of next month = last day
  if(kind==="year"){ return {start:`${key}-01-01`, end:`${key}-12-31`}; }
  if(kind==="version"){ const v=VERSIONS[ctx.tag]||[]; const i=v.findIndex(x=>x[0]===key);
    const start=v[i][1];
    const end = i+1<v.length ? _cmpISO(new Date(Date.parse(v[i+1][1])-864e5)) : `${new Date().getFullYear()}-12-31`;
    return {start, end}; }
  return null;
}
function periodLabel(ctx, kind, key){
  if(kind==="month"){ return {label:`${MONTHS_ABBR[+key.slice(5,7)-1]} ${key.slice(0,4)}`, sub:`${ctx.name} · month`}; }
  if(kind==="year"){ return {label:key, sub:`${ctx.name} · year`}; }
  if(kind==="version"){ return {label:`Version ${key}`, sub:`${ctx.name} · version`}; }
  return {label:key, sub:ctx.name};
}

// An entity's raw comparable data (a banner OR a period), extracted once in its own game
// context and memoised. Every kind produces the SAME shape — day-indexed jp/cn/gi/qm series
// plus full-run totals — so buildComparison treats them identically.
function entityMetrics(entity){
  const cacheKey=[entity.tag,entity.kind,entity.key].join("#");
  state._cmpMetrics=state._cmpMetrics||{};
  if(state._cmpMetrics[cacheKey]) return state._cmpMetrics[cacheKey];
  const ctx=state._ctx&&state._ctx[entity.tag];
  if(!ctx) return null;
  const m=withCtx(ctx,()=> entity.kind==="banner" ? bannerSnapshot(ctx,+entity.key) : periodSnapshot(ctx,entity.kind,entity.key));
  return (state._cmpMetrics[cacheKey]=m);
}
// One banner. Must run inside withCtx(ctx).
// The day-indexed series Compare's head-to-head runs on (bannerSnapshot here, and the journal's
// build_journal.py through the same function), cut to the days the banner actually ran (a paused
// run skips its gap). jp / cn carry the game's rank on days a banner that opened mid-run lifted
// it, flagged in jpBoost / cnBoost: those days stay this banner's, but buildComparison keeps them
// out of its peak and shrinks a staying-power point it wins on them.
// A rank another banner's launch lifted counts at what THIS banner was on course for: the pace of
// its own last three charted days (Theil–Sen on log rank, never improving), or the real rank if
// that's worse — so the penalty is the size of the lift, not a flat cut. Where Silverwings Rest
// (China) slid #32 → #34 → #35, Twilight Serenity's launch put the game at #20–31; those days
// count as #37–46. Past #200 the day counts as off the chart.
function deBoost(arr, boost){
  if(!arr || !boost) return arr;
  const out=arr.slice(), own=[];
  for(let i=0;i<arr.length;i++){
    if(!boost[i]){ if(arr[i]!=null) own.push([i,arr[i]]); continue; }
    const tail=own.slice(-3); if(!tail.length || arr[i]==null) continue;   // no own history: keep it
    const sl=[]; for(let a=0;a<tail.length;a++) for(let c=a+1;c<tail.length;c++)
      sl.push((Math.log(tail[c][1])-Math.log(tail[a][1]))/(tail[c][0]-tail[a][0]));
    const g=sl.length ? Math.max(0,_med(sl)) : 0, [li,lv]=tail[tail.length-1];
    const eff=Math.max(arr[i], lv*Math.exp(g*(i-li)));
    out[i]= eff>200 ? null : Math.round(eff);
  }
  return out;
}
function cmpSeries(b){
  const s=b.rank_series||[], own=jpOwn(b);
  const cnRun=onRunDays(b, cnRunSeries(b));
  // whether the China chart was actually recorded that day (depth known). A null rank on a
  // recorded day = genuinely below #200; a null on an unrecorded day = data not fetched yet.
  const bd=dailyBreakdown(b); let c=0;
  const qm=bannerQimai(b);
  const jpRaw=onRunDays(b, s.slice()), jpBoost=onRunDays(b, s.map((v,i)=>v!=null && own[i]==null));
  const cnRaw=cnRun?cnRun.map(x=>x.byOther ? x.game : x.rank):null, cnBoost=cnRun?cnRun.map(x=>!!x.byOther && x.game!=null):null;
  return { jp:deBoost(jpRaw, jpBoost), jpBoost, jpLifted:jpRaw,
    cn:deBoost(cnRaw, cnBoost), cnBoost, cnLifted:cnRaw,
    cnKnown:cnRun?cnRun.map(x=>x.depth!=null):null,
    cnBest:cnRun?cnRun.map(x=>x.best):null,                       // best rank reached each day (none on a lifted day)
    gi:bd?onRunDays(b, bd.days).map(d=>({add:d.add, cum:(c+=d.add)})):[],
    giC:bd?onRunDays(b, bd.days).map(d=>d.c||0):[],                  // the cloud app's part of each day
    qmC:(d=>onRunDays(b, (qm.daily||[]).map((_,i)=>d[i]||0)))((cloudIn() && ((cloudGame().banners||{})[b._i]||{}).daily)||[]), revC:jpCloudPart(b),
    qmDaily:onRunDays(b, (qm.daily||[]).slice()), hasQm:!!qm.hasData };
}
function bannerSnapshot(ctx,i){
  const b=ctx.data.banners[i]; if(!b) return null;
  const {jp, jpBoost, jpLifted, cn, cnBoost, cnLifted, cnKnown, cnBest, gi, qmDaily, hasQm, giC, qmC, revC}=cmpSeries(b);
  const qm={hasData:hasQm};
  const st=bannerST(b); const cnv=bannerCN(b);
  return {
    gtag:ctx.tag, kind:"banner", key:String(i),
    label:cmpDisp(b), name:cmpDisp(b), sub:`${ctx.name} · ${cmpDate(b.start)}${b.rerun?" · ↻ rerun":""}`,
    game:ctx.name, art:b.banner_img||"", icon:(b.icons&&b.icons[0])||"", accent:barColor(b), face:cmpFace(ctx.tag, b.name, b.banner_img),
    start:b.start, end:b.end, ongoing:!!b.ongoing, rerun:!!b.rerun,
    scheduled:runLength(b),
    rev:b.rev||0, jp, jpBoost, jpLifted, cn, cnBoost, cnLifted, cnKnown, cnBest, gi, qmDaily, giC, qmC, revC, hasQm:!!qm.hasData,
    stTotal: st.hasData?st.total:null,
    cnLo: cnv.hasData?cnv.lo:null, cnHi: cnv.hasData?(cnv.hi==null?cnv.lo:cnv.hi):null,
    runDays: Math.max(jp.length, cn?cn.length:0, qmDaily.length, gi.length),
    pct: bannerPct(ctx,i),          // standing among this game's banners (percentile)
    rival: bannerRival(b),          // biggest concurrent banner it shared the schedule with
    proj: bannerProj(b),            // where an ongoing run is tracking towards
    agents: b.agents||[],
  };
}
// A banner's overall standing among its game's banners: the mean of its available
// source percentiles (game-i / Qimai / ST / CN / JP rank / CN rank). Must run in withCtx.
function bannerPct(ctx,i){
  try{
    const A=bannerAgreement(ctx.tag); const r=A.rows.find(x=>x.key===String(i));
    if(!r) return null;
    const vals=[r.gi,r.qm,r.st,r.cn,r.jr,r.cr].filter(v=>v!=null);
    return vals.length? Math.round(vals.reduce((a,c)=>a+c,0)/vals.length) : null;
  }catch(e){ return null; }
}
// The concurrent banner this one most shared revenue with, by that rival's own size.
function bannerRival(b){
  const sh=b._share; if(!sh || !sh.on || !sh.with||!sh.with.length) return null;
  const top=sh.with.reduce((m,w)=> (w.o.rev||0)>(m.o.rev||0)?w:m, sh.with[0]);
  return { name:top.name, rev:top.o.rev||0, days:sh.days, frac:sh.revFrac };
}
// Where an ongoing run is heading — bannerProjection(), the same read the banner's build-up
// and verdict show, so Compare's card can't disagree with them.
function bannerProj(b){
  const pj=bannerProjection(b); if(!pj) return null;
  const a=pj.off ? null : projAccuracy("gi", pj.D);
  return { day:pj.D, scheduled:pj.L, rank:pj.rank, projTotal:pj.mid, lo:pj.lo, hi:pj.hi, miss:a?a.med:null, place:giPlace(b, pj) };
}
// A whole month / year / version: the game's daily series over the range, built from every
// banner that ran plus the game's real China chart. Must run inside withCtx(ctx).
function periodSnapshot(ctx, kind, key){
  const R=entityRange(ctx, kind, key); if(!R) return null;
  const startD=new Date(R.start+"T00:00:00");
  let endD=new Date(R.end+"T00:00:00");
  const today=new Date(); today.setHours(0,0,0,0);
  const ongoing = endD>today; if(ongoing) endD=today;
  const idxOf=dt=>Math.round((dt-startD)/864e5);
  const n=idxOf(endD)+1;
  if(n<=0) return null;
  const giAdd=new Array(n).fill(0), giC=new Array(n).fill(0), qmC=new Array(n).fill(0), jp=new Array(n).fill(null), qm=new Array(n).fill(0);
  let anyQm=false;
  const bans=ctx.data.banners.filter(b=>!b._synthetic&&!b.pending);
  for(const b of bans){
    const bd=dailyBreakdown(b);
    if(bd){ const s0=Date.parse(b.start);
      bd.days.forEach(d=>{ const idx=idxOf(new Date(s0+d.i*864e5));
        if(idx>=0&&idx<n){ giAdd[idx]+=d.add; giC[idx]+=d.c||0; if(d.rank!=null && (jp[idx]==null||d.rank<jp[idx])) jp[idx]=d.rank; } }); }
    else if(b.rank_series){ const s0=Date.parse(b.start);
      b.rank_series.forEach((r,i)=>{ if(r==null) return; const idx=idxOf(new Date(s0+i*864e5));
        if(idx>=0&&idx<n && (jp[idx]==null||r<jp[idx])) jp[idx]=r; }); }
    const q=bannerQimai(b);
    if(q.hasData && q.daily && q.daily.length){ const qs=Date.parse(q.start||b.start);
      const cd=(cloudIn() && ((cloudGame().banners||{})[b._i]||{}).daily)||[];
      q.daily.forEach((val,i)=>{ const idx=idxOf(new Date(qs+i*864e5)); if(idx>=0&&idx<n && val){ qm[idx]+=val; qmC[idx]+=cd[i]||0; anyQm=true; } }); }
  }
  const cn=new Array(n).fill(null), cnKnown=new Array(n).fill(false), cnBest=new Array(n).fill(null);
  const cr=state.cnrank&&state.cnrank.games&&state.cnrank.games[ctx.tag];
  const crBest=state.cnrank&&state.cnrank.best&&state.cnrank.best[ctx.tag];
  for(let idx=0; idx<n; idx++){ const iso=_cmpISO(new Date(startD.getTime()+idx*864e5));
    if(cr && cnCovered(ctx.tag, iso)) cnKnown[idx]=true;       // the China chart was read that day
    if(cr){ const v=cr[iso]; if(v!=null) cn[idx]=v; }
    cnBest[idx] = crBest&&crBest[iso]!=null ? crBest[iso] : cn[idx]; }
  let cum=0; const gi=giAdd.map(a=>({add:a, cum:(cum+=a)}));
  const inRange=ym=>ym>=R.start.slice(0,7) && ym<=R.end.slice(0,7);
  const st=extSum(inRange, ctx.tag), cnv=cnSum(inRange, ctx.tag);
  const lbl=periodLabel(ctx, kind, key);
  // characters running during the period (any overlap), biggest first — shown on the card
  const running=bans.filter(b=>b.start<=R.end && b.end>=R.start)
    .sort((a,b)=>(b.rev||0)-(a.rev||0))
    .map(b=>({label:cmpDisp(b), icon:(b.icons&&b.icons[0])||"", art:b.banner_img||"", face:cmpFace(ctx.tag, b.name, b.banner_img)}));
  return {
    gtag:ctx.tag, kind, key, label:lbl.label, name:`${lbl.label} · ${ctx.name}`, sub:lbl.sub, game:ctx.name,
    art:"", icon:"", accent:GAME_ACCENT[ctx.tag]||"#8a8a8a", banners:running,
    start:R.start, end:R.end, ongoing, rerun:false, scheduled:n,
    rev:gi.length?gi[gi.length-1].cum:0, jp, cn, cnKnown, cnBest, gi, qmDaily:qm, hasQm:anyQm, giC, qmC, revC:giC.reduce((a,v)=>a+v,0),
    stTotal: st?st.rev:null, cnLo: cnv?cnv.lo:null, cnHi: cnv?cnv.hi:null,
    runDays:n,
  };
}

// Rank stats over the first k days of a rank series (nulls = below the trackable top 200).
// `mask`, when given, marks which days actually have data — a null on an unrecorded day is
// "not fetched yet", not a real drop: it never triggers a drop-out and never counts as off-chart.
const RANK_OFF=201;                                // a recorded day below #200 counts as #201
// Theil–Sen slope (median of the pairwise slopes): a trend line that one odd day — a mid-banner
// bump, a maintenance dip — can't swing the way a first-to-last endpoint slope can
function theilSen(pts){
  const sl=[];
  for(let i=0;i<pts.length;i++) for(let j=i+1;j<pts.length;j++)
    if(pts[j][0]!==pts[i][0]) sl.push((pts[j][1]-pts[i][1])/(pts[j][0]-pts[i][0]));
  if(!sl.length) return null;
  sl.sort((a,b)=>a-b); const m=sl.length>>1;
  return sl.length%2 ? sl[m] : (sl[m-1]+sl[m])/2;
}
// boost (optional): days whose rank was lifted by another banner opening mid-run. They count
// toward staying power (median, top 10, drop-off, decay) but never toward the peak, #1 or top 3.
function cmpRankStats(arr,k,mask,best,from=1,boost=null){
  if(!arr) return {none:true};
  const win=arr.slice(0,k);
  const has=idx=> !mask || mask[idx];              // day has data (default: always)
  const isB=idx=> !!(boost && boost[idx]);
  const known=win.map((v,idx)=>[idx,v]).filter(([,v])=>v!=null);
  if(!known.length) return {none:true};
  const ownK=known.filter(([idx])=>!isB(idx)), pk=ownK.length?ownK:known;
  const vals=known.map(([,v])=>v), sorted=[...vals].sort((a,b)=>a-b);
  const ovals=pk.map(([,v])=>v), osorted=[...ovals].sort((a,b)=>a-b);
  let peak=osorted[0], peakDay=pk.find(([,v])=>v===peak)[0];
  // `best`, when given (China), is the best rank reached at any point of each day. The peak and
  // the days at #1 come from it: a banner that touched #3 at 9pm and closed the day at #5 peaked
  // at #3. Everything else stays on the one-reading-a-day series, so days are comparable.
  const bvals=best ? best.slice(0,k).map((v,idx)=>[idx,v]).filter(([idx,v])=>v!=null && has(idx) && !isB(idx)) : null;
  if(bvals && bvals.length){
    const bp=Math.min(...bvals.map(([,v])=>v));
    if(bp<peak){ peak=bp; peakDay=bvals.find(([,v])=>v===bp)[0]; }
  }
  const last=known[known.length-1][1];
  const span=(win.length-1)-peakDay;
  // top-200 drop-out: the FIRST recorded day it falls below #200 after entering the chart (a
  // mid-run exit counts, not only a trailing one). Days with no data (mask false) are skipped,
  // so a run whose recent days simply haven't been fetched isn't misread as a drop.
  const firstIdx=known[0][0]; let firstDrop=-1;
  for(let idx=firstIdx+1; idx<win.length; idx++){ if(!has(idx)) continue; if(win[idx]==null){ firstDrop=idx; break; } }
  const droppedOut = firstDrop>=0;
  // last day with data, so "no drop" scoring isn't inflated by trailing unfetched days
  let lastData=firstIdx; for(let idx=win.length-1; idx>firstIdx; idx--){ if(has(idx)){ lastData=idx; break; } }
  // every recorded day, off-chart ones as #201
  const recorded=win.map((v,idx)=>[idx,v]).filter(([idx])=>has(idx)).map(([idx,v])=>[idx, v==null?RANK_OFF:v]);
  // `from` = first run-day index the median counts. Japan (1): game-i reads the chart at midnight
  // JST, so day 1 is a reading from BEFORE the banner went up and day 2 is where every game
  // peaks. China (0): the end-of-day reading puts the launch on day 1, so nothing is skipped. (falls
  // back to all days when day 1 is the only one). Days below #200 count as #201: a run that
  // fell off the chart isn't scored on the days it was still on it.
  const medVals=recorded.filter(([idx])=>idx>=from).map(([,v])=>v).sort((a,b)=>a-b);
  const medPool=medVals.length?medVals:sorted;
  // decay after the peak, on a LOG scale: the Theil–Sen slope of ln(rank) per day from the peak
  // day on. Places-per-day scored #1→#11 the same as #100→#110, though on any rank→revenue curve
  // the first is a ~7× fall and the second ~8%. dbl = days for the rank number to double
  // (Infinity = it held or climbed after the peak).
  // Measured up to the first day it fell below #200 (that day counted at #201): once off the chart
  // every reading is the same #201, and a fit over that flat run read a banner that crashed off
  // the chart as "held" (Nov 2026). A peak followed straight by the drop is the two-point slope.
  const after=recorded.filter(([idx])=>idx>=peakDay), off=after.findIndex(([,v])=>v>=RANK_OFF);
  const tail=(off>0 ? after.slice(0, off+1) : after).map(([idx,v])=>[idx, Math.log(v)]);
  const lslope = tail.length>=3 ? theilSen(tail)
    : tail.length===2 && off>0 ? (tail[1][1]-tail[0][1])/(tail[1][0]-tail[0][0]) : null;
  const dbl = lslope==null ? null : lslope<=0 ? Infinity : Math.LN2/lslope;
  const b3=osorted.slice(0,3);
  return { none:false, peak, peakDay, open:known[0][1], last,
    med:medPool[Math.floor(medPool.length/2)],
    sum:win.reduce((a,v)=>a+(v==null?RANK_OFF:v),0),
    top1:(bvals&&bvals.length ? bvals.map(([,v])=>v) : ovals).filter(v=>v<=1).length, top3:ovals.filter(v=>v<=3).length,
    top10:vals.filter(v=>v<=10).length, top20:vals.filter(v=>v<=20).length,
    best3:b3.reduce((a,v)=>a+v,0)/b3.length,       // mean of the 3 best days — breaks ties among #1 peaks
    degrade: span>0 ? (last-peak)/span : 0, lslope, dbl, charted:known.length,
    heldDays: droppedOut ? firstDrop : lastData+1, droppedOut, dropDay: droppedOut ? firstDrop+1 : null };
}
// Compare's points: whole for a plain win, fractional once a lifted-rank penalty applies
const fmtPts=p=>{ const r=Math.round(p*10)/10; return Number.isInteger(r) ? String(r) : r.toFixed(1); };
const cmpSum=(arr,k)=>{ const w=(arr||[]).slice(0,k); return w.length?w.reduce((a,v)=>a+(v||0),0):null; };
const cmpCum=(gi,k)=>{ if(!gi||!gi.length) return null; const idx=Math.min(k,gi.length)-1; return idx>=0?gi[idx].cum:null; };

const cmpMid=(lo,hi)=> lo==null?null:(lo+(hi==null?lo:hi))/2;
// The comparable sources, in display order. Ranks default on alongside the rest.
const CMP_SOURCES=[["gamei","game-i"],["qimai","Qimai"],["st","Sensor Tower"],["cn","Global"],["jp","JP rank"],["cnrank","CN rank"]];
function cmpSources(){ const s=state.compare.sources||(state.compare.sources={});
  CMP_SOURCES.forEach(([k])=>{ if(s[k]===undefined) s[k]=true; }); return s; }
// Assemble the comparison rows for A vs B, honouring which sources are toggled on.
// N-way comparison over an array of entity snapshots (2–4). Each metric picks a single best
// side; ties among the best award no point. Returns rows (one per metric, N cells each),
// per-side points, chart availability and per-side region skew.
function buildComparison(E){
  const en=cmpSources();
  const M=E.length;
  const N=Math.min(...E.map(e=>e.runDays||0));
  const minLen=(arr)=>Math.min(N, ...E.map(e=>(arr(e)||[]).length));
  const kGI=minLen(e=>e.gi);
  const kQM=E.every(e=>e.hasQm)?minLen(e=>e.qmDaily):0;
  const kJP=minLen(e=>e.jp);
  const kCN=E.every(e=>e.cn)?minLen(e=>e.cn):0;
  // days another banner's launch lifted are already counted at this banner's own pace (deBoost),
  // and never set its peak, #1 or top 3
  const sJP=E.map(e=>cmpRankStats(e.jp,kJP,null,null,1,e.jpBoost)), sCN=E.map(e=>cmpRankStats(e.cn,kCN,e.cnKnown,e.cnBest,0,e.cnBoost));
  const rows=[];
  const rk=v=>v==null?"—":v>200?">#200":"#"+Math.round(v);
  const dOnly=v=>v==null?"—":Math.round(v)+"d";
  // rank decay: the fitted daily growth of the rank number after the peak, as ln-slope (0 = held or
  // climbed). Shown as % a day; lower is better. Same order and same win margins as the old
  // doubling time (dbl = ln2 / slope), just the right way round.
  const dec=v=>v==null?"—":v<=0?"held":"+"+Math.round((Math.exp(v)-1)*100)+"%/day";
  const push=(o)=>rows.push(Object.assign({note:"",full:false},o));
  const cellsFrom=(fn,dispFn,cFn)=>E.map((e,i)=>({v:fn(e,i), disp:dispFn?dispFn(e,i):null, c:cFn?cFn(e,i)||0:0}));   // c = the cloud app's part of v

  if(en.gamei && kGI>0){ const w=Math.min(7,kGI);
    push({group:"Revenue",src:"gamei",metric:"gamei_total",label:"Total",k:kGI,better:"high",fmt:G,cells:cellsFrom(e=>cmpCum(e.gi,kGI),null,e=>cmpSum(e.giC,kGI))});
    push({group:"Revenue",src:"gamei",metric:"gamei_peak",label:"Peak-rank day",better:"high",fmt:G,note:"revenue on its best JP-rank day",cells:cellsFrom((e,i)=>{const pd=sJP[i].none?null:sJP[i].peakDay; return (pd!=null&&pd<e.gi.length)?e.gi[pd].add:null;},null,(e,i)=>sJP[i].none?0:(e.giC||[])[sJP[i].peakDay])});
    push({group:"Revenue",src:"gamei",metric:"gamei_week",label:"First week",k:w,better:"high",fmt:G,cells:cellsFrom(e=>cmpCum(e.gi,w),null,e=>cmpSum(e.giC,w))});
    push({group:"Revenue",src:"gamei",metric:"gamei_perday",label:"Per day",k:kGI,better:"high",fmt:G,note:"revenue ÷ days compared — same days for every side, so it always follows Total; not scored",unscored:true,cells:cellsFrom(e=>{const c=cmpCum(e.gi,kGI);return c==null?null:c/kGI;},null,e=>(cmpSum(e.giC,kGI)||0)/kGI)});
  }
  if(en.qimai && kQM>0){ const w=Math.min(7,kQM);
    push({group:"Revenue",src:"qimai",metric:"qimai_total",label:"Total",k:kQM,better:"high",fmt:fmtUSD,cells:cellsFrom(e=>cmpSum(e.qmDaily,kQM),null,e=>cmpSum(e.qmC,kQM))});
    // Qimai dates revenue about a day behind the chart, so the money of the best-rank day is the NEXT entry
    push({group:"Revenue",src:"qimai",metric:"qimai_peak",label:"Peak-rank day",better:"high",fmt:fmtUSD,note:"revenue of its best CN-rank day — Qimai dates it one day later",cells:cellsFrom((e,i)=>{const pd=sCN[i].none?null:sCN[i].peakDay; if(pd==null) return null; return pd+1<e.qmDaily.length ? e.qmDaily[pd+1] : (pd<e.qmDaily.length ? e.qmDaily[pd] : null);},null,(e,i)=>{const pd=sCN[i].none?null:sCN[i].peakDay; return pd==null?0:(e.qmC||[])[pd+1<e.qmDaily.length?pd+1:pd];})});
    push({group:"Revenue",src:"qimai",metric:"qimai_week",label:"First week",k:w,better:"high",fmt:fmtUSD,cells:cellsFrom(e=>cmpSum(e.qmDaily,w),null,e=>cmpSum(e.qmC,w))});
    push({group:"Revenue",src:"qimai",metric:"qimai_perday",label:"Per day",k:kQM,better:"high",fmt:fmtUSD,note:"revenue ÷ days compared — same days for every side, so it always follows Total; not scored",unscored:true,cells:cellsFrom(e=>{const c=cmpSum(e.qmDaily,kQM);return c==null?null:c/kQM;},null,e=>(cmpSum(e.qmC,kQM)||0)/kQM)});
  }
  if(en.st && E.every(e=>e.stTotal!=null)){
    push({group:"Revenue",src:"st",metric:"st_total",label:"Total",better:"high",fmt:fmtUSD,full:true,note:"whole run — monthly source",cells:cellsFrom(e=>e.stTotal)});
    push({group:"Revenue",src:"st",metric:"st_perday",label:"Per day",better:"high",fmt:fmtUSD,full:true,note:"÷ full run length",cells:cellsFrom(e=>e.stTotal/e.scheduled)});
  }
  if(en.cn && E.every(e=>e.cnLo!=null)){
    push({group:"Revenue",src:"cn",metric:"cn_total",label:"Total",better:"high",fmt:null,full:true,note:"whole run — monthly source",
      cells:cellsFrom(e=>cmpMid(e.cnLo,e.cnHi), e=>fmtCNYRange(e.cnLo,e.cnHi))});
    push({group:"Revenue",src:"cn",metric:"cn_perday",label:"Per day",better:"high",fmt:fmtCNY,full:true,note:"÷ full run length",cells:cellsFrom(e=>cmpMid(e.cnLo,e.cnHi)/e.scheduled)});
  }
  // days a run held the top 200 before falling off (never dropping scores highest). Cell shows
  // the day it fell ("day D"), "no drop" if it held the whole window, or "—" if never charted.
  const dropCells=(stats,k)=>stats.map(s=> s.none ? {v:null,disp:null}
    : s.droppedOut ? {v:s.heldDays, disp:`day ${s.dropDay}`} : {v:k+1, disp:"no drop"});
  if(en.jp && kJP>0){ const jf=(f)=>cellsFrom((e,i)=>sJP[i].none?null:f(sJP[i]));
    push({group:"Japan rank",src:"jp",metric:"jp_peak",label:"Peak rank",k:kJP,better:"low",fmt:rk,cells:jf(s=>s.peak)});
    push({group:"Japan rank",src:"jp",metric:"jp_top1",label:"Days at #1",k:kJP,better:"high",fmt:dOnly,note:"days it held the top spot",cells:jf(s=>s.top1)});
    push({group:"Japan rank",src:"jp",metric:"jp_top3",label:"Days in top 3",k:kJP,better:"high",fmt:dOnly,cells:jf(s=>s.top3)});
    push({group:"Japan rank",src:"jp",metric:"jp_med",label:"Median rank",k:kJP,better:"low",fmt:rk,note:"from day 2 — launch day skipped; days off the chart count as below #200",cells:jf(s=>s.med)});
    push({group:"Japan rank",src:"jp",metric:"jp_top10",label:"Days in top 10",k:kJP,better:"high",fmt:dOnly,note:"staying power",cells:jf(s=>s.top10)});
    push({group:"Japan rank",src:"jp",metric:"jp_drop",label:"Dropped from top 200",k:kJP,better:"high",note:"day it fell off — later (or no drop) is better",cells:dropCells(sJP,kJP)});
    if(kJP>=5 && E.every((e,i)=>!sJP[i].none && sJP[i].charted>=3 && sJP[i].dbl!=null))
      push({group:"Japan rank",src:"jp",metric:"jp_decay",label:"Rank decay",k:kJP,better:"low",fmt:dec,note:"how fast its rank number grew each day after the peak (peak #3, then #8, #20, #40 = +143%/day, a fast fall; #3, #4, #5, #6 = +25%/day, a slow one), up to the day it fell below #200 (counted as #201). Lower is better: a slower fall",cells:jf(s=>Math.max(0,s.lslope))});
  }
  if(en.cnrank && kCN>0){ const cf=(f)=>cellsFrom((e,i)=>sCN[i].none?null:f(sCN[i]));
    push({group:"China rank",src:"cnrank",metric:"cnr_peak",label:"Peak rank",k:kCN,better:"low",fmt:rk,note:"best rank reached at any point of a day",cells:cf(s=>s.peak)});
    push({group:"China rank",src:"cnrank",metric:"cnr_top1",label:"Days at #1",k:kCN,better:"high",fmt:dOnly,note:"days it held the top spot",cells:cf(s=>s.top1)});
    push({group:"China rank",src:"cnrank",metric:"cnr_top3",label:"Days in top 3",k:kCN,better:"high",fmt:dOnly,cells:cf(s=>s.top3)});
    push({group:"China rank",src:"cnrank",metric:"cnr_med",label:"Median rank",k:kCN,better:"low",fmt:rk,note:"end-of-day rank, from launch day; days off the chart count as below #200",cells:cf(s=>s.med)});
    push({group:"China rank",src:"cnrank",metric:"cnr_top10",label:"Days in top 10",k:kCN,better:"high",fmt:dOnly,note:"staying power",cells:cf(s=>s.top10)});
    push({group:"China rank",src:"cnrank",metric:"cnr_drop",label:"Dropped from top 200",k:kCN,better:"high",note:"day it fell off — later (or no drop) is better",cells:dropCells(sCN,kCN)});
    if(kCN>=5 && E.every((e,i)=>!sCN[i].none && sCN[i].charted>=3 && sCN[i].dbl!=null))
      push({group:"China rank",src:"cnrank",metric:"cnr_decay",label:"Rank decay",k:kCN,better:"low",fmt:dec,note:"how fast its rank number grew each day after the peak (peak #3, then #8, #20, #40 = +143%/day, a fast fall; #3, #4, #5, #6 = +25%/day, a slow one), up to the day it fell below #200 (counted as #201). Lower is better: a slower fall",cells:cf(s=>Math.max(0,s.lslope))});
  }
  // score each row: single best side wins a point; a tie for best awards none. Also record how
  // close the win was (relative gap between best and runner-up), so the read-out can flag slim leads.
  const points=new Array(M).fill(0); const W={}, margin={};
  for(const r of rows){
    const vs=r.cells.map(c=>c.v), have=vs.filter(v=>v!=null);
    r.scored=!r.unscored && have.length>=2;
    if(!r.scored){ r.winner=null; continue; }
    const best = r.better==="high" ? Math.max(...have) : Math.min(...have);
    const idxs=[]; vs.forEach((v,i)=>{ if(v!=null && v===best) idxs.push(i); });
    if(idxs.length===1){ r.winner=idxs[0]; points[idxs[0]]++; W[r.metric]=idxs[0];
      const srt=[...have].sort((a,b)=> r.better==="high"?b-a:a-b), den=Math.max(Math.abs(srt[0]),Math.abs(srt[1]),1e-9);
      r.margin = margin[r.metric] = Math.abs(srt[0]-srt[1])/den;
    } else { r.winner="tie"; W[r.metric]="tie"; }
  }
  const decided=rows.filter(r=>typeof r.winner==="number").length;
  const top=Math.max(...points), leaders=points.filter(p=>p===top).length;
  const overall = (top>0 && leaders===1) ? points.indexOf(top) : "even";
  const ctxRows=[
    {label:"game-i total (full run)", cells:E.map(e=>({disp:e.rev>0?G(e.rev)+cvSub(e.rev, e.revC||0, G):"—"}))},
    {label:"Full run length", cells:E.map(e=>({disp:`${e.scheduled}d${e.ongoing?" (ongoing)":""}`}))},
  ];
  return {N,M,kGI,kQM,kJP,kCN,rows,ctxRows,points,decided,W,margin,overall,
    skews:E.map((e,i)=>({jpMed:sJP[i].none?null:sJP[i].med, cnMed:sCN[i].none?null:sCN[i].med})),
    charts:{ jp:kJP>0 && sJP.filter(s=>!s.none).length>=2, cn:kCN>0 && sCN.filter(s=>!s.none).length>=2,
             gamei:kGI>0, qimai:kQM>0 } };
}

// ---- per-category plain-English read-out of the numbers -------------------------------
// Revenue: which markets each side wins, and what a split between them implies (Japan vs
// China, mobile vs all-platform, worldwide vs Japan).
const cmpJoinList=arr=> arr.length>1 ? arr.slice(0,-1).join(", ")+" and "+arr[arr.length-1] : (arr[0]||"");
// ---- two-side (rich) read-outs ----
const CMP_CLOSE=0.10;                                  // a win under ~10% ahead reads as "narrow"
function cmpRevComment2(R,A,B){
  const nA=esc(A.name||A.label), nB=esc(B.name||B.label);
  const w=m=> R.W[m]===0?"a":R.W[m]===1?"b":(R.W[m]==="tie"?"draw":undefined);
  const close=m=> R.margin[m]!=null && R.margin[m]<CMP_CLOSE;
  const short={gamei_total:"Japan (game-i)", qimai_total:"China iPhone (Qimai)", st_total:"worldwide (Sensor Tower)", cn_total:"all-platform (CN)"};
  const totals=Object.keys(short).filter(m=>w(m)==="a"||w(m)==="b");
  if(totals.length<1) return "";
  const mark=m=> close(m) ? short[m].replace(/\)$/, ", narrowly)") : short[m];
  const list=ms=>cmpJoinList(ms.map(mark));
  const byA=totals.filter(m=>w(m)==="a"), byB=totals.filter(m=>w(m)==="b");
  if(!byB.length) return `<b>${nA}</b> out-earns ${nB} on every revenue source shown — ${list(byA)}.`;
  if(!byA.length) return `<b>${nB}</b> out-earns ${nA} on every revenue source shown — ${list(byB)}.`;
  const base=`${nA} earns more in ${list(byA)}, ${nB} more in ${list(byB)}`;
  const clauses=[];
  if(w("gamei_total") && w("qimai_total") && w("gamei_total")!==w("qimai_total"))
    clauses.push(`${w("gamei_total")==="a"?nA:nB} is the stronger earner in Japan while ${w("qimai_total")==="a"?nA:nB} leads in China, so they pull revenue from different regions`);
  if(w("cn_total")){ const mob=["gamei_total","qimai_total","st_total"].map(w).filter(x=>x==="a"||x==="b"); const cnName=w("cn_total")==="a"?nA:nB;
    if(mob.length && mob.every(x=>x!==w("cn_total")))
      clauses.push(close("cn_total")
        ? `${cnName} edges ahead once PC and console are counted (the CN all-platform figure), so that lead is marginal`
        : `${cnName} only pulls ahead once PC and console are counted (the CN all-platform figure), which hints at stronger non-mobile revenue`);
  }
  if(w("st_total") && w("gamei_total") && w("st_total")!==w("gamei_total") && !clauses.length)
    clauses.push(`${w("st_total")==="a"?nA:nB} is larger worldwide despite trailing in Japan, so it earns relatively more outside Japan`);
  return clauses.length ? `${base} — ${clauses.slice(0,2).join("; ")}.` : base+".";
}
// a "tie" where nobody scored at all (0 days at #1 each) isn't a result worth pointing at
const cmpTiedAtZero=(R,metric)=>{ const r=R.rows.find(x=>x.metric===metric); return !!r && r.cells.every(c=>!c.v); };
function cmpRankComment2(R,E,prefix,market){
  const nA=esc(E[0].name||E[0].label), nB=esc(E[1].name||E[1].label);
  const w=k=> R.W[prefix+k]===0?"a":R.W[prefix+k]===1?"b":(R.W[prefix+k]==="tie"?"draw":undefined);
  const asp=[["peak","a higher peak"],["top1","more days at #1"],["top3","more days in the top 3"],["med","a better median"],["top10","more days in the top 10"],["decay","a slower decay"]];
  const aw=[], bw=[];
  for(const [key,phrase] of asp){ const x=w(key); if(x==="a") aw.push({key,phrase}); else if(x==="b") bw.push({key,phrase}); }
  const join=arr=>cmpJoinList(arr.map(o=>o.phrase));
  const strongTied=[["peak","peak rank"],["top1","days at #1"],["top10","days in the top 10"]].filter(([k])=>w(k)==="draw" && !cmpTiedAtZero(R,prefix+k)).map(([,l])=>l);
  const tieNote = strongTied.length
    ? ` They tie on ${cmpJoinList(strongTied)} — generally the stronger indicator${strongTied.length>1?"s":""} — so they're more evenly matched than that suggests.` : "";
  if(!aw.length && !bw.length)
    return strongTied.length ? `Neck and neck on the ${market} chart — level on ${cmpJoinList(strongTied)}, the stronger indicator${strongTied.length>1?"s":""}.` : "";
  if(!bw.length) return `<b>${nA}</b> leads the ${market} chart — ${join(aw)}.${tieNote}`;
  if(!aw.length) return `<b>${nB}</b> leads the ${market} chart — ${join(bw)}.${tieNote}`;
  const peakW=w("peak"), stayK=["top3","med","top10","decay"];
  const stayA=aw.filter(o=>stayK.includes(o.key)), stayB=bw.filter(o=>stayK.includes(o.key));
  const stayWin = stayA.length>stayB.length?"a":stayB.length>stayA.length?"b":null;
  if(peakW && (peakW==="a"||peakW==="b") && stayWin && peakW!==stayWin){
    const spike=peakW==="a"?nA:nB, hold=stayWin==="a"?nA:nB, held=join(stayWin==="a"?stayA:stayB);
    return `${spike} hit a higher ${market} peak, but ${hold} held the chart better (${held}) — ${spike} was more front-loaded while ${hold} had the staying power.${tieNote}`;
  }
  return `${nA} takes ${join(aw)}; ${nB} takes ${join(bw)} — a mixed ${market} result.${tieNote}`;
}
// ---- N-side (3–4) read-outs: name the leader of the category and what they took ----
function cmpCatCountN(R,E,metrics){                         // {counts[], leaderIdx|null}
  const counts=new Array(E.length).fill(0); let any=false;
  for(const m of metrics){ const wi=R.W[m]; if(typeof wi==="number"){ counts[wi]++; any=true; } }
  if(!any) return {counts, leaderIdx:null};
  const top=Math.max(...counts), n=counts.filter(c=>c===top).length;
  return {counts, leaderIdx:(top>0&&n===1)?counts.indexOf(top):null};
}
function cmpRevCommentN(R,E){
  const metrics=["gamei_total","qimai_total","st_total","cn_total"].filter(m=>m in R.W);
  if(!metrics.length) return "";
  const {counts,leaderIdx}=cmpCatCountN(R,E,metrics);
  if(leaderIdx==null) return `No single side leads on revenue — the sources split between them.`;
  const name=esc(E[leaderIdx].name||E[leaderIdx].label);
  const closeWon=metrics.filter(m=>R.W[m]===leaderIdx && R.margin[m]!=null && R.margin[m]<CMP_CLOSE).length;
  const closeNote=closeWon?` (${closeWon===1?"one":closeWon} by a slim margin)`:"";
  return counts[leaderIdx]===metrics.length
    ? `<b>${name}</b> out-earns the rest on every revenue source shown${closeNote}.`
    : `<b>${name}</b> leads on revenue, topping ${counts[leaderIdx]} of the ${metrics.length} sources${closeNote}.`;
}
function cmpRankCommentN(R,E,prefix,market){
  const metrics=["peak","top1","top3","med","top10","decay"].map(k=>prefix+k).filter(m=>m in R.W);
  if(!metrics.length) return "";
  const {counts,leaderIdx}=cmpCatCountN(R,E,metrics);
  const strongTied=[["peak","peak rank"],["top1","days at #1"],["top10","days in the top 10"]].filter(([k])=>R.W[prefix+k]==="tie" && !cmpTiedAtZero(R,prefix+k)).map(([,l])=>l);
  const tieNote = strongTied.length ? ` The ${cmpJoinList(strongTied)} — the stronger indicator${strongTied.length>1?"s":""} — ${strongTied.length>1?"were":"was"} tied.` : "";
  if(leaderIdx==null) return `No single side owns the ${market} chart — the measures split.${tieNote}`;
  return `<b>${esc(E[leaderIdx].name||E[leaderIdx].label)}</b> leads the ${market} chart, taking ${counts[leaderIdx]} of the ${metrics.length} measures.${tieNote}`;
}
function cmpComments(R,E){
  if(E.length===2) return {
    "Revenue": cmpRevComment2(R,E[0],E[1]),
    "Japan rank": cmpRankComment2(R,E,"jp_","Japan"),
    "China rank": cmpRankComment2(R,E,"cnr_","China"),
  };
  return {
    "Revenue": cmpRevCommentN(R,E),
    "Japan rank": cmpRankCommentN(R,E,"jp_","Japan"),
    "China rank": cmpRankCommentN(R,E,"cnr_","China"),
  };
}
// One-line summary under the verdict: how decisive the win was and which categories drove it.
function cmpTLDR(R,E){
  if(!R.decided) return "";
  if(R.overall==="even") return "A dead heat — the sides trade wins across the categories.";
  const wi=R.overall, name=esc(E[wi].name||E[wi].label);
  const gap=R.points[wi]-Math.max(...R.points.filter((_,i)=>i!==wi));
  const decisive = gap>=6?"decisively":gap>=3?"comfortably":"narrowly";
  const lead=ms=>cmpCatCountN(R,E,ms.filter(m=>m in R.W)).leaderIdx;
  const rev=lead(["gamei_total","qimai_total","st_total","cn_total"]);
  const jp=lead(["jp_peak","jp_top1","jp_top3","jp_med","jp_top10","jp_drop","jp_decay"]);
  const cn=lead(["cnr_peak","cnr_top1","cnr_top3","cnr_med","cnr_top10","cnr_drop","cnr_decay"]);
  const won=[]; if(rev===wi)won.push("revenue"); if(jp===wi)won.push("the Japan chart"); if(cn===wi)won.push("the China chart");
  let s=`${name} takes it ${decisive}`;
  if(won.length) s+=`, leading on ${cmpJoinList(won)}`;
  if(E.length===2){ const li=1-wi, ceded=[];
    if(rev===li)ceded.push("revenue"); if(jp===li)ceded.push("the Japan chart"); if(cn===li)ceded.push("the China chart");
    if(ceded.length) s+=`, while ${esc(E[li].name||E[li].label)} took ${cmpJoinList(ceded)}`;
  }
  return s+".";
}

// ---- Compare card rendering (lives above the game tabs; game -> type -> entity) ----
const CMP_KINDS=[["banner","Character"],["month","Month"],["year","Year"],["version","Version"]];
function cmpArtThumb(m,cls){
  if(m.art) return `<img class="${cls||""}" src="${esc(m.art)}" alt="" referrerpolicy="no-referrer" data-fb="mono" data-nm="${esc(m.label)}"${cmpFacePos(m.face)}>`;
  if(m.icon) return `<img class="${cls||""}" src="${esc(m.icon)}" alt="" referrerpolicy="no-referrer" data-fb="mono" data-nm="${esc(m.label)}">`;
  const kindWord = m.kind==="banner" ? "" : (m.kind||"").toUpperCase();
  const artl = m.kind==="version" ? m.key : m.label;   // avoid "VERSION / Version 2.X"
  return `<span class="cmp-artmono ${cls||""}" style="--acc:${m.dispAccent||m.accent}">${kindWord?`<span class="cmp-artk">${esc(kindWord)}</span>`:""}<span class="cmp-artl">${esc(artl)}</span></span>`;
}
// Where each banner's headliner face sits, as a point in the source art (x%,y% from top-left),
// so every Compare crop can aim at the face instead of slicing through it. The bulk comes from
// data/banner_focus.json (detected by scripts/compute_focus.py in the daily refresh, keyed by
// the art URL); this map, keyed by banner name, is only for the rare art where the detected
// point is right but looks off in the crop — and it wins.
const CMP_FACE_OVERRIDE = {
  "シグリッド": {x:25, y:22},          // Sigrid — head tilted down; the detected point sits low
  "花火&景元復刻": {x:60, y:37},       // Sparkle — pull left onto her face, off the frame edge
  "ロビン・夏空の歌": {x:74, y:24},     // Robin — 16:9 promo, face hard right; pull toward centre
};
// Resolve a banner's face point: manual override first, else the detected entry for its art.
// Returns {x,y} in source-% plus natural {w,h} when known, or null when we have nothing to aim at.
function cmpFace(tag, name, art){
  const ov = CMP_FACE_OVERRIDE[name];
  const d = art && state.focus && state.focus[tag] && state.focus[tag][art];
  if(!ov && !d) return null;
  return { x: ov&&ov.x!=null ? ov.x : d.x, y: ov&&ov.y!=null ? ov.y : d.y,
           w: d?d.w:null, h: d?d.h:null };
}
// data-* attributes carrying the face point onto an <img>, read back by cmpFitWedge / used
// directly as object-position on rectangular tiles.
function cmpFaceAttrs(face){
  if(!face) return "";
  return ` data-fx="${face.x}" data-fy="${face.y}"${face.w?` data-fw="${face.w}"`:""}${face.h?` data-fh="${face.h}"`:""}`;
}
function cmpFacePos(face){ return face ? ` style="object-position:${face.x}% ${face.y}%"` : ""; }
// Geometry of the three collage wedges (fractions of the card box): the bounding box each slice
// must stay covered, the target point the face should land on, and how far to zoom in.
// `poly` is the slice's visible outline (card %, matching the CSS clip-paths); `s`..`smax` is the
// zoom range the fit may use; `tys` are candidate face heights; `low` rewards a lower face and
// `centre` penalises a face off the slice's centre line (both bottom-slice only).
const CMP_WEDGE = {
  l: {bx0:0,   bx1:0.5, by0:0, by1:0.8333, tx:0.24, ty:0.30, s:1.35, smax:2.1,
      poly:[[50,50],[50,0],[0,0],[0,83.333]]},
  r: {bx0:0.5, bx1:1,   by0:0, by1:0.8333, tx:0.76, ty:0.30, s:1.35, smax:2.1,
      poly:[[50,50],[50,0],[100,0],[100,83.333]]},
  // bottom: wide view, face low and centred left-right (the title may overlap it — it reads fine
  // over the scrim); the title flips to the right when the face comes from the art's left side
  b: {bx0:0,   bx1:1,   by0:0.5, by1:1,    tx:0.50, ty:0.80, s:1.5, smax:2.4, low:1, centre:3, flip:true,
      tys:[0.80,0.76,0.72], goal:0.10,
      poly:[[50,50],[0,83.333],[0,100],[100,100],[100,83.333]]},
};
// How far a point sits inside a polygon (px; negative = outside): its distance to the nearest edge.
function cmpInset(px,py,poly){
  let inside=false, d=Infinity;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const [xi,yi]=poly[i], [xj,yj]=poly[j];
    if(((yi>py)!==(yj>py)) && (px<(xj-xi)*(py-yi)/(yj-yi)+xi)) inside=!inside;
    const ex=xj-xi, ey=yj-yi, t=Math.max(0,Math.min(1,((px-xi)*ex+(py-yi)*ey)/((ex*ex+ey*ey)||1)));
    d=Math.min(d, Math.hypot(px-(xi+t*ex), py-(yi+t*ey)));
  }
  return inside ? d : -d;
}
// Place one wedge's art so the face lands on the slice's target, without ever showing background.
// Two stages, cheapest first:
//  1. the cover-crop itself: wide (or tall) art overflows the slice box, so object-position
//     slides that overflow to bring the face as close to the target as it allows — free, no zoom;
//  2. a transform (pan + zoom) for the rest, clamped so the slice's bounding box stays covered.
// A face at the very edge of wide art can't be panned onto the target at the base zoom, so the
// search steps zoom up (to `smax`) and keeps the placement with the best score: least zoom, and on
// the bottom slice a lower, more centred face.
function cmpFitWedge(img){
  const fx=img.dataset.fx; if(fx==null||fx==="") return;
  const p=img.parentElement, cls=p.classList;
  const w = cls.contains("cmp-cpw-l")?"l" : cls.contains("cmp-cpw-r")?"r" : cls.contains("cmp-cpw-b")?"b" : null;
  if(!w) return;
  const box=p.getBoundingClientRect(), W=box.width, H=box.height; if(!W||!H) return;
  const fy=img.dataset.fy, c=CMP_WEDGE[w], Ox=W/2, Oy=H/2, ty0=(c.tys||[c.ty])[0];
  // stage 1 — where the face sits in the <img> box before any transform
  let bx, by;
  const natW=img.naturalWidth||+img.dataset.fw, natH=img.naturalHeight||+img.dataset.fh;
  if(natW && natH){
    const sc=Math.max(W/natW, H/natH), rw=natW*sc, rh=natH*sc;
    const sx=(+fx)/100*rw, sy=(+fy)/100*rh;                 // face in the scaled art
    const offX=Math.max(W-rw, Math.min(0, c.tx*W - sx));    // slide the overflow toward the target
    const offY=Math.max(H-rh, Math.min(0, ty0*H - sy));
    const px = rw-W>0.5 ? offX/(W-rw)*100 : 50, py = rh-H>0.5 ? offY/(H-rh)*100 : 50;
    img.style.objectPosition=`${px.toFixed(2)}% ${py.toFixed(2)}%`;
    bx=sx+offX; by=sy+offY;
  } else {                                                  // no size yet: anchor on the face
    img.style.objectPosition=`${fx}% ${fy}%`;               // (it sits at its own % of the box);
    bx=(+fx)/100*W; by=(+fy)/100*H;                          // refit runs again on load
  }
  // stage 2 — pan + zoom
  const poly=c.poly.map(([x,y])=>[x/100*W, y/100*H]);
  const goal=(c.goal||0.16)*H;                              // "comfortably inside": ~a face's width
  let best=null, ok=null;
  for(let S=c.s; S<=c.smax+1e-9; S+=0.05){
    for(const tgy of (c.tys||[c.ty])){
      let tx=c.tx*W - (Ox + S*(bx-Ox)), ty=tgy*H - (Oy + S*(by-Oy));
      const txMax=c.bx0*W - Ox*(1-S), txMin=c.bx1*W - Ox*(1-S) - S*W;
      const tyMax=c.by0*H - Oy*(1-S), tyMin=c.by1*H - Oy*(1-S) - S*H;
      tx=Math.max(txMin,Math.min(txMax,tx)); ty=Math.max(tyMin,Math.min(tyMax,ty));
      const fx2=Ox+S*(bx-Ox)+tx, fy2=Oy+S*(by-Oy)+ty;
      const inset=cmpInset(fx2,fy2,poly);
      const score=(c.low||0)*(fy2/H) - (c.centre||0)*Math.abs(fx2/W - c.tx) - 0.5*(S-c.s);
      const cand={S,tx,ty,inset,score,fx2,fy2};
      if(inset>=goal && (!ok || score>ok.score+1e-6)) ok=cand;
      if(!best || inset>best.inset+0.5) best=cand;
    }
  }
  const pick=ok||best;
  img.style.transform=`translate(${pick.tx.toFixed(1)}px,${pick.ty.toFixed(1)}px) scale(${pick.S.toFixed(2)})`;
  img.style.transformOrigin="center center";
  img._fit={x:pick.fx2/W*100, y:pick.fy2/H*100, S:pick.S};  // where the face ended up (for checks)
  // Mirror the title to the right when the bottom face comes from the LEFT of its art, so the
  // two don't crowd the same corner.
  if(c.flip){
    const txt=p.closest(".cmp-artperiod")?.querySelector(".cmp-cptext");
    if(txt) txt.classList.toggle("is-right", +fx < 50);
  }
}
// Fit every wedge in a just-rendered subtree, and keep fitting each as it loads (natural size
// isn't known until then). Idempotent — safe to call again on resize.
function cmpFitCollages(root){
  (root||document).querySelectorAll(".cmp-cpw img[data-fx]").forEach(img=>{
    cmpFitWedge(img);
    if(!img._fitBound){ img._fitBound=1; img.addEventListener("load",()=>cmpFitWedge(img)); }
  });
}
if(typeof window!=="undefined" && !window._cmpFitResize){
  window._cmpFitResize=1;
  window.addEventListener("resize",()=>cmpFitCollages(document));
}
// A period (month/year/version) has no single artwork, so its card is a collage of the banner
// arts that ran during it (cropped to fill, never stretched), with the game + period overlaid.
function cmpPeriodArt(m){
  const kindWord=(m.kind||"").toUpperCase(), lab=m.kind==="version"?m.key:m.label;
  const list=(m.banners||[]).filter(b=>b.art||b.icon);
  const N=list.length;
  let grid="";
  if(N===3){
    // three wedges meeting at the centre, 120° apart (one up, two to the bottom corners) —
    // clip-path polygons so each banner art fills its slice, cropped not stretched
    const img=b=>`<img src="${esc(b.art||b.icon)}" referrerpolicy="no-referrer" data-fb="remove" alt="" title="${esc(b.label)}"${cmpFaceAttrs(b.face)}>`;
    grid=`<div class="cmp-cp3wrap">
        <div class="cmp-cpw cmp-cpw-l">${img(list[0])}</div>
        <div class="cmp-cpw cmp-cpw-r">${img(list[1])}</div>
        <div class="cmp-cpw cmp-cpw-b">${img(list[2])}</div>
      </div>
      <svg class="cmp-cp3div" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <line x1="50" y1="50" x2="50" y2="0"/><line x1="50" y1="50" x2="0" y2="83.333"/><line x1="50" y1="50" x2="100" y2="83.333"/>
      </svg>
      <div class="cmp-cpscrim"></div>`;
  } else if(N){
    const cols = N<=1?1 : N<=2?2 : N===4?2 : N<=8?3 : 4;
    const rows=Math.ceil(N/cols), empty=cols*rows-N;
    const tiles=list.map((b,idx)=>{
      const span=(idx===N-1&&empty>0)?` style="grid-column:span ${empty+1}"`:"";
      return `<div class="cmp-cptile"${span}><img src="${esc(b.art||b.icon)}" referrerpolicy="no-referrer" data-fb="remove" alt="" title="${esc(b.label)}"${cmpFacePos(b.face)}></div>`;
    }).join("");
    grid=`<div class="cmp-cpgrid" style="grid-template-columns:repeat(${cols},1fr)">${tiles}</div><div class="cmp-cpscrim"></div>`;
  }
  return `<div class="cmp-artperiod cmp-art-img${N?" has-art":""}" style="--acc:${m.dispAccent||m.accent}">
     ${grid}
     <div class="cmp-cptext">
       <span class="cmp-ap-head"><span class="cmp-ap-kind">${esc(kindWord)}</span>${esc(m.game)}</span>
       <span class="cmp-ap-label">${esc(lab)}</span>
       ${N?"":`<span class="cmp-ap-none">no banners ran</span>`}
     </div>
   </div>`;
}
function cmpPicks(){ const c=state.compare; if(!Array.isArray(c.picks)) c.picks=[]; return c.picks; }
function cmpReady(s){ return s && s.tag && s.kind && s.key!=null && s.key!==""; }
// Same exact pick (reruns are distinct banners with their own key, so they're allowed).
function cmpSame(x,y){ return x&&y && x.tag===y.tag && x.kind===y.kind && String(x.key)===String(y.key); }
function cmpDefaultGame(){ return (state.games||[]).some(g=>g.game===state.tag) ? state.tag : (state.games[0]&&state.games[0].game); }
function cmpMiniAv(m){
  if(m.icon) return `<img src="${esc(m.icon)}" referrerpolicy="no-referrer" data-fb="remove" alt="">`;
  if(m.art)  return `<img src="${esc(m.art)}" referrerpolicy="no-referrer" data-fb="remove" alt="">`;
  return `<span class="cmp-mono sm" style="--acc:${m.dispAccent||m.accent}">${esc((m.label||"?")[0]||"?")}</span>`;
}
// Give each side a distinct display colour: keep the character's own accent, but when two
// sides would share a hue (e.g. comparing a character with its own reruns) shift the later
// ones onto a fallback palette so every card, cell and chart line stays tellable apart.
const CMP_PALETTE=["#4f8fe0","#e8843c","#46b38a","#b06fd0","#d9534f","#e0b83a"];
function cmpAssignColors(E){
  const hue=hex=>hexToHsl(hex)[0]*360;
  const clash=(hex,list)=>list.some(o=>{ let d=Math.abs(hue(hex)-hue(o)); d=Math.min(d,360-d); return d<24; });
  const out=[]; let pi=0;
  for(const e of E){ let c=e.accent||"#888";
    if(clash(c,out)){ while(pi<CMP_PALETTE.length){ const cand=CMP_PALETTE[pi++]; if(!clash(cand,out)){ c=cand; break; } } }
    out.push(c); e.dispAccent=c;
  }
  return out;
}
// One picker column (by index): game, type, then the entity control. Slots after the second
// carry a remove button; a banner with reruns carries a one-click "compare its reruns".
function cmpSlotHTML(i){
  const picks=cmpPicks(), sel=picks[i]||{};
  const gameOpts=(state.games||[]).map(g=>`<option value="${g.game}"${g.game===sel.tag?" selected":""}>${esc(g.name)}</option>`).join("");
  const kindOpts=CMP_KINDS.filter(([k])=>k!=="version"||hasVersions(sel.tag)).map(([k,lab])=>`<option value="${k}"${k===sel.kind?" selected":""}>${lab}</option>`).join("");
  const takenElsewhere=(p)=>picks.some((o,j)=>j!==i && o && o.kind==="banner" && o.tag===sel.tag && +o.key===(p.i!=null?p.i:+p.key));
  let ent="";
  if(sel.kind==="banner"){
    const m=(sel.key!=null)?entityMetrics(sel):null;
    const runs = m ? (state._cmpRunCounts[sel.tag+"|"+m.label.toLowerCase()]||0) : 0;
    const chip=m?`<div class="cmp-chip" style="--acc:${m.accent}">
        <span class="cmp-chip-av">${cmpArtThumb(m)}</span>
        <span class="cmp-chip-tx"><b>${esc(m.label)}</b><span class="cmp-chip-sub">${esc(m.sub)}</span></span>
        ${runs>=2?`<button class="cmp-chip-rr" type="button" data-cmp-reruns="${i}" title="Compare all ${runs} of ${esc(m.label)}'s banners">↻ reruns</button>`:""}
        <button class="cmp-chip-x" type="button" data-cmp-clear="${i}" title="Clear" aria-label="Clear">×</button>
      </div>`:"";
    ent=`${chip}<div class="cmp-combo">
        <input class="cmp-input" type="text" data-cmp-input="${i}" autocomplete="off" spellcheck="false"
          placeholder="${sel.key!=null?"Change character…":"Search a character…"}" aria-label="Pick character for side ${i+1}">
        <div class="cmp-drop" data-cmp-drop="${i}" hidden></div></div>`;
  } else {
    const ctx=state._ctx&&state._ctx[sel.tag];
    const periods=ctx?gamePeriods(ctx, sel.kind):[];
    const opts=periods.map(p=>{ const taken=takenElsewhere(p);
      return `<option value="${esc(p.key)}"${p.key===sel.key?" selected":""}${taken?" disabled":""}>${esc(p.label)}${taken?" (in use)":""}</option>`;}).join("");
    ent=`<select class="cmp-sel cmp-entsel" data-cmp-ent="${i}" aria-label="Pick ${sel.kind} for side ${i+1}">
        <option value="">Choose a ${esc(sel.kind)}…</option>${opts}</select>`;
  }
  return `<div class="cmp-slot">
     <div class="cmp-slot-h"><span>Side ${i+1}</span>${picks.length>2?`<button class="cmp-slotrm" type="button" data-cmp-remove="${i}" title="Remove this side" aria-label="Remove">×</button>`:""}</div>
     <div class="cmp-controls">
       <select class="cmp-sel" data-cmp-game="${i}" aria-label="Game for side ${i+1}">${gameOpts}</select>
       <select class="cmp-sel" data-cmp-kind="${i}" aria-label="What to compare for side ${i+1}">${kindOpts}</select>
     </div>
     <div class="cmp-entpick">${ent}</div>
   </div>`;
}
function renderCmpDrop(i,q){
  const picks=cmpPicks(), sel=picks[i]; const d=$(`[data-cmp-drop="${i}"]`); if(!d||!sel) return;
  const taken=new Set(picks.filter((o,j)=>j!==i && o && o.kind==="banner" && o.tag===sel.tag).map(o=>+o.key));
  const ql=(q||"").trim().toLowerCase();
  let items=(state._cmpIndex||[]).filter(it=>it.gtag===sel.tag && !taken.has(it.i));
  if(ql) items=items.filter(it=>it.label.toLowerCase().includes(ql)
    || (it.en&&it.en.toLowerCase().includes(ql)) || (it.jp&&it.jp.toLowerCase().includes(ql)));
  items=items.slice().sort((a,b)=> a.start<b.start?1 : a.start>b.start?-1 : 0);   // newest release first, all of them
  if(!items.length){ d.innerHTML=`<div class="cmp-drop-empty">No matches</div>`; d.hidden=false; cmpSizeDrop(d); return; }
  d.innerHTML=items.map(it=>`<div class="cmp-drop-item" data-cmp-pick="${it.i}" data-slot="${i}">
     <span class="cmp-di-av">${it.icon?`<img src="${esc(it.icon)}" referrerpolicy="no-referrer" data-fb="remove" alt="">`:`<span class="cmp-mono sm">${esc((it.label||"?")[0]||"?")}</span>`}</span>
     <span class="cmp-di-tx"><b>${esc(it.label)}</b><span class="cmp-di-sub">${esc(cmpDate(it.start))}${it.rerun?" · ↻":""}</span></span>
     <span class="cmp-di-rev">${it.rev>0?G(it.rev):""}</span></div>`).join("");
  d.hidden=false;
  cmpSizeDrop(d);
}
// The list is absolutely positioned inside the dialog, whose overflow clips it. Cap its height
// to the room left below the input so it scrolls internally instead of being cut off.
function cmpSizeDrop(d){
  const card=d.closest(".modal-card");
  const floor=card ? card.getBoundingClientRect().bottom : window.innerHeight;
  const avail=Math.min(floor, window.innerHeight) - d.getBoundingClientRect().top - 12;
  d.style.maxHeight=Math.max(140, Math.min(360, avail))+"px";
}
function wireComparePickers(){
  cmpPicks().forEach((p,i)=>{
    const inp=$(`[data-cmp-input="${i}"]`); if(!inp) return;
    inp.addEventListener("input",()=>renderCmpDrop(i,inp.value));
    inp.addEventListener("focus",()=>renderCmpDrop(i,inp.value));
    inp.addEventListener("blur",()=>setTimeout(()=>{ const d=$(`[data-cmp-drop="${i}"]`); if(d) d.hidden=true; },160));
  });
}
// ---- shareable link (encodes picks + which sources are off, in the ?c= query) ----
function cmpEncodePicks(){ return cmpPicks().filter(cmpReady).map(p=>`${p.tag}:${p.kind}:${p.key}`).join("~"); }
function cmpUpdateURL(){
  try{ const url=new URL(location.href), c=cmpEncodePicks();
    if(c) url.searchParams.set("c",c); else url.searchParams.delete("c");
    const off=CMP_SOURCES.filter(([k])=>!cmpSources()[k]).map(([k])=>k).join(",");
    if(off) url.searchParams.set("coff",off); else url.searchParams.delete("coff");
    history.replaceState(null,"",url);
  }catch(e){}
}
function cmpParseURL(){
  try{ const p=new URLSearchParams(location.search), c=p.get("c"); if(!c) return null;
    // a ?c= link is anyone's text: keep only picks shaped like ones cmpEncodePicks makes
    const KEY={banner:/^\d{1,5}$/, month:/^\d{4}-\d{2}$/, year:/^\d{4}$/, version:/^[\w.]{1,12}$/};
    const picks=c.split("~").filter(Boolean).slice(0,4).map(s=>{ const [tag,kind,key]=s.split(":");
      return {tag, kind, key: kind==="banner"?+key:key}; })
      .filter(p=>KEY[p.kind] && KEY[p.kind].test(String(p.key)) && state.games.some(g=>g.game===p.tag));
    return {picks, off:(p.get("coff")||"").split(",").filter(Boolean)};
  }catch(e){ return null; }
}
// ---- overlay chart: every side's daily curve on one axis, over the day-capped window ----
function cmpChartSVG(E,R){
  const kind=state.compare.chart, rankMode=(kind==="jp"||kind==="cn");
  const k = kind==="jp"?R.kJP : kind==="cn"?R.kCN : kind==="gamei"?R.kGI : R.kQM;
  if(!k) return "";
  const series=E.map(e=>{ let pts, ptsC=null;
    if(kind==="jp") pts=(e.jp||[]).slice(0,k);
    else if(kind==="cn") pts=(e.cn||[]).slice(0,k);
    else if(kind==="gamei") { pts=(e.gi||[]).slice(0,k).map(d=>d.cum); let c=0; ptsC=(e.giC||[]).slice(0,k).map(v=>(c+=v)); }
    else { let cum=0; pts=(e.qmDaily||[]).slice(0,k).map(v=>(cum+=(v||0))); let c=0; ptsC=(e.qmC||[]).slice(0,k).map(v=>(c+=v)); }
    // a rank lifted by another banner's launch is drawn hollow: on the line, but not its own
    const boost = kind==="jp" ? (e.jpBoost||[]).slice(0,k) : kind==="cn" ? (e.cnBoost||[]).slice(0,k) : [];
    const lifted = kind==="jp" ? (e.jpLifted||[]) : kind==="cn" ? (e.cnLifted||[]) : [];
    return {name:e.name||e.label, accent:e.dispAccent||e.accent, pts, ptsC, boost, lifted};
  });
  const W=isPhone()?340:720,H=250,ML=52,MR=14,MT=14,MB=26,pW=W-ML-MR,pH=H-MT-MB, n=k;
  const xOf=i=> n>1?ML+(i/(n-1))*pW:ML+pW/2;
  let grid, yOf;
  if(rankMode){
    const worst=Math.max(1,...series.flatMap(s=>s.pts.filter(v=>v!=null)));
    const ymax = worst<=10?10:worst<=20?20:worst<=30?30:worst<=50?50:worst<=100?100:200;
    yOf=r=>MT+((r-1)/(ymax-1))*pH;
    grid=[...new Set([1,Math.round(ymax/4),Math.round(ymax/2),Math.round(3*ymax/4),ymax])]
      .map(r=>{const y=yOf(r);return `<line class="grid" x1="${ML}" y1="${y.toFixed(1)}" x2="${W-MR}" y2="${y.toFixed(1)}"/><text class="axislbl" x="${ML-6}" y="${(y+3).toFixed(1)}" text-anchor="end">#${r}</text>`;}).join("");
  } else {
    const max=Math.max(1,...series.flatMap(s=>s.pts.filter(v=>v!=null)));
    const fmt=kind==="gamei"?G:fmtUSD;
    yOf=v=>MT+(1-v/max)*pH;
    grid=[0,.25,.5,.75,1].map(fr=>{const v=max*fr,y=yOf(v);return `<line class="grid" x1="${ML}" y1="${y.toFixed(1)}" x2="${W-MR}" y2="${y.toFixed(1)}"/><text class="axislbl" x="${ML-6}" y="${(y+3).toFixed(1)}" text-anchor="end">${fmt(v)}</text>`;}).join("");
  }
  const xt=[...new Set([0,Math.round((n-1)/3),Math.round(2*(n-1)/3),n-1])].filter(i=>i>=0)
    .map(i=>`<text class="axislbl" x="${xOf(i).toFixed(1)}" y="${H-8}" text-anchor="middle">d${i+1}</text>`).join("");
  const lines=series.map(s=>{ let d="",pen=false;
    s.pts.forEach((v,i)=>{ if(v==null){pen=false;return;} const x=xOf(i),y=yOf(v); d+=`${pen?"L":"M"}${x.toFixed(1)} ${y.toFixed(1)}`; pen=true; });
    const dots=s.pts.map((v,i)=>v==null?"":s.boost[i]
      ? `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(v).toFixed(1)}" r="2.6" fill="var(--surface)" stroke="${s.accent}" stroke-width="1.4"><title>another banner's launch lifted the game to #${s.lifted[i]}; counted as #${v}, this banner's own pace</title></circle>`
      : `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(v).toFixed(1)}" r="2.4" fill="${s.accent}"/>`).join("");
    return `<path d="${d}" fill="none" stroke="${s.accent}" stroke-width="2.2" stroke-linejoin="round"/>${dots}`;
  }).join("");
  // hover layer: a guideline, a highlight group filled on hover, and one invisible band per day
  const guide=`<line id="cmpGuide" class="cmp-guide" x1="0" y1="${MT}" x2="0" y2="${MT+pH}" style="opacity:0"/>`;
  const bandHalf = n>1 ? (pW/(n-1))/2 : pW/2;
  const hits=Array.from({length:n},(_,i)=>{ const x=Math.max(ML, xOf(i)-bandHalf), w=Math.min(W-MR-x, bandHalf*2);
    return `<rect class="cmp-hit" data-cd="${i}" x="${x.toFixed(1)}" y="${MT}" width="${Math.max(0,w).toFixed(1)}" height="${pH}" fill="transparent"/>`;}).join("");
  _cmpChartCtx={ series, n, rankMode, xOf, yOf, MT, botY:MT+pH,
    fmt: rankMode?null:(kind==="gamei"?G:fmtUSD) };
  const legend=`<div class="cmp-legend">${series.map(s=>`<span class="cmp-leg"><span class="cmp-legdot" style="background:${s.accent}"></span>${esc(s.name)}</span>`).join("")}</div>`;
  return `<svg class="cmp-chartsvg rcsvg" viewBox="0 0 ${W} ${H}" role="img">${grid}${guide}<g id="cmpHi"></g>${lines}${xt}${hits}</svg>${legend}`;
}
let _cmpChartCtx=null;
// hover read-out for the overlay chart: lists every side's value at the hovered day (so
// overlapping / near-overlapping lines are still separable), with a guideline and dot markers.
function cmpChartTip(i,e){
  const c=_cmpChartCtx, svg=document.querySelector("#cmpBody .cmp-chartsvg"); if(!c||!svg){ bmTip.hidden=true; return; }
  const x=c.xOf(i);
  const g=svg.querySelector("#cmpGuide"); if(g){ g.setAttribute("x1",x.toFixed(1)); g.setAttribute("x2",x.toFixed(1)); g.style.opacity="1"; }
  const hi=svg.querySelector("#cmpHi");
  if(hi) hi.innerHTML=c.series.map(s=>{ const v=s.pts[i]; if(v==null) return "";
    return `<circle cx="${x.toFixed(1)}" cy="${c.yOf(v).toFixed(1)}" r="4.5" fill="${s.accent}" stroke="var(--surface)" stroke-width="1.6"/>`;}).join("");
  const val=(v,cl)=> v==null ? '<span style="color:var(--muted)">below #200</span>' : (c.rankMode?("#"+v):cvPar(v, cl||0, c.fmt));
  const rows=c.series.map(s=>`<div class="cmp-tiprow"><span class="cmp-tipdot" style="background:${s.accent}"></span><span class="cmp-tipnm">${esc(s.name)}</span><span class="cmp-tipval">${val(s.pts[i], s.ptsC&&s.ptsC[i])}</span></div>`).join("");
  bmTip.innerHTML=`<div class="body"><div class="cmp-tiphd">Day ${i+1}</div>${rows}</div>`;
  bmTip.hidden=false;
  const pad=14,w=bmTip.offsetWidth,h=bmTip.offsetHeight;
  let px=e.clientX+pad,py=e.clientY+pad;
  if(px+w>innerWidth)px=e.clientX-w-pad; if(py+h>innerHeight)py=e.clientY-h-pad;
  bmTip.style.left=Math.max(6,px)+"px"; bmTip.style.top=Math.max(6,py)+"px";
}
function cmpChartHideTip(){ bmTip.hidden=true; const svg=document.querySelector("#cmpBody .cmp-chartsvg"); if(!svg) return;
  const g=svg.querySelector("#cmpGuide"); if(g) g.style.opacity="0"; const hi=svg.querySelector("#cmpHi"); if(hi) hi.innerHTML=""; }
async function renderCompare(){
  const body=$("#cmpBody"); if(!body) return;
  if(!state._cmpIndex){
    body.innerHTML=`<div class="cmp-loading">Loading every game for comparison…</div>`;
    try{ await buildCompareIndex(); }
    catch(e){ body.innerHTML=`<div class="cmp-loading err">Couldn't load the games to compare (${esc(e.message||e)}).</div>`; return; }
  }
  const picks=cmpPicks(), dg=cmpDefaultGame();
  if(picks.length<2){ while(picks.length<2) picks.push({tag:dg, kind:"banner", key:null}); }
  // prefill side 1 with the game's top banner so it isn't empty on first open
  if(picks[0].kind==="banner" && picks[0].key==null){
    const first=(state._cmpIndex||[]).find(it=>it.gtag===picks[0].tag); if(first) picks[0].key=first.i;
  }
  cmpUpdateURL();
  // widen the dialog with more sides, shrink back with fewer, so it fits the cards
  const card=document.querySelector("#compareModal .modal-card");
  if(card) card.style.maxWidth=({2:900,3:1060,4:1200}[picks.length]||900)+"px";
  body.innerHTML=`<div class="cmp-wrap">
      <div class="cmp-intro">Pick two to four of anything — a <b>character</b>, a <b>month</b>, a <b>year</b> or a <b>version</b>, from any game. Every metric is compared <b>day for day</b> over the shortest one, and whoever wins the most comes out on top.</div>
      <div class="cmp-pickers">${picks.map((p,i)=>cmpSlotHTML(i)).join("")}${picks.length<4?`<button class="cmp-add" type="button" data-cmp-add title="Add another side">＋<span>Add</span></button>`:""}</div>
      <div class="cmp-toolbar"><button class="cmp-linkbtn" type="button" data-cmp-link>🔗 Copy link</button></div>
      <div id="cmpResult"></div></div>`;
  wireComparePickers();
  renderCompareResult();
}
function renderCompareResult(){
  const host=$("#cmpResult"); if(!host) return;
  const allPicks=cmpPicks();
  const readyIdx=allPicks.map((_,idx)=>idx).filter(idx=>cmpReady(allPicks[idx]));   // original slot indices
  const picks=readyIdx.map(idx=>allPicks[idx]);
  if(picks.length<2){
    host.innerHTML=`<div class="cmp-empty">${picks.length?"Pick a second thing to compare.":"Choose a game, a type, then a pick on each side."}</div>`; return;
  }
  for(let i=0;i<picks.length;i++) for(let j=i+1;j<picks.length;j++) if(cmpSame(picks[i],picks[j])){
    host.innerHTML=`<div class="cmp-empty">Two sides are the same ${picks[i].kind==="banner"?"banner":picks[i].kind} — pick different things to compare.</div>`; return;
  }
  const E=picks.map(entityMetrics).filter(Boolean);
  if(E.length<2){ host.innerHTML=`<div class="cmp-empty">Couldn't read one of the picks.</div>`; return; }
  cmpAssignColors(E);                 // distinct per-side colour (de-collides same-character reruns)
  const R=buildComparison(E), M=E.length;
  const crossGame=new Set(E.map(e=>e.gtag)).size>1, mixedKind=new Set(E.map(e=>e.kind)).size>1;

  // ---- warnings ----
  const warns=[];
  const shorter = E.reduce((m,e)=> e.runDays<m.runDays?e:m, E[0]);
  warns.push(`<b>Comparing the first ${R.N} day${R.N!==1?"s":""}</b> — the length of the shortest run${shorter.ongoing?` (${esc(shorter.label)} is still ongoing, day ${shorter.runDays})`:""}. Every scored metric is measured over that same window for all sides.`);
  if(crossGame) warns.push(`<b>Different games.</b> These are measured on different scales and player bases — treat cross-game revenue and rank gaps as rough, not like-for-like.`);
  if(mixedKind) warns.push(`<b>Different scopes.</b> A character, a month and a version cover different spans — the day-for-day cap keeps it fair, but read it as a curiosity.`);
  if(R.kCN===0) warns.push(`No shared <b>China rank</b> window — at least one side has no China chart data, so those rows are skipped.`);
  if(R.kQM===0) warns.push(`No shared <b>Qimai</b> window — at least one side has no China-iPhone revenue data, so those rows are skipped.`);

  // ---- side cards ----
  const even=R.overall==="even";
  const skewChip=i=>{ const s=R.skews[i]; if(s.jpMed==null||s.cnMed==null) return "";
    const d=s.jpMed-s.cnMed, lab=d>=8?"China-leaning":d<=-8?"Japan-leaning":"Balanced JP/CN";
    return `<span class="cmp-chip2" title="Median rank over the window (Japan from day 2, China from launch day) — Japan #${Math.round(s.jpMed)} vs China #${Math.round(s.cnMed)}">${lab}</span>`; };
  const pctChip=e=> e.pct!=null?`<span class="cmp-chip2" title="Mean percentile across its available sources, among ${esc(e.game)}'s banners (higher = stronger)">${ordinal(e.pct)} pct · ${esc(e.game)}</span>`:"";
  const noteLines=e=>{ let h="";
    if(e.rival) h+=`<div class="cmp-cardnote" title="About ${Math.round(e.rival.frac*100)}% of this run's revenue overlapped a concurrent banner, which can split spending">↔ ran alongside <b>${esc(e.rival.name)}</b></div>`;
    if(e.proj) h+=`<div class="cmp-cardnote" title="From its latest rank (${e.proj.rank==null?"below #200":`#${e.proj.rank}`}) and how this game's finished banners at a similar rank carried on, over its own ${e.proj.scheduled}-day run — ${G(e.proj.lo)} to ${G(e.proj.hi)}${e.proj.miss!=null?`. Made on day ${e.proj.day}, this estimate has missed finished banners by a median of ${Math.max(1,Math.round(e.proj.miss*100))}%`:""}">→ tracking toward <b>${G(e.proj.projTotal)}</b> (day ${e.proj.day} of ${e.proj.scheduled}${e.proj.place?` · would be #${e.proj.place.y}/${e.proj.place.yof} in ${e.proj.place.year}, #${e.proj.place.c}/${e.proj.place.cof} all-time`:""})</div>`;
    return h; };
  const card=(e,i)=>{
    const won=R.overall===i, lost=!even && !won;
    const ribbon = even ? `<span class="cmp-ribbon tie">TIE</span>` : won ? `<span class="cmp-ribbon win">★ WINNER</span>` : `<span class="cmp-ribbon lose">LOSER</span>`;
    const art = e.kind==="banner" ? cmpArtThumb(e,"cmp-art-img") : cmpPeriodArt(e);
    return `<div class="cmp-side${won?" is-win":""}${lost?" is-lose":""}${even?" is-tie":""}" style="--acc:${e.dispAccent||e.accent}" data-cmp-side="${readyIdx[i]}" title="Click to change this side">
        <div class="cmp-art">${art}${ribbon}</div>
        <div class="cmp-sidename"><b>${esc(e.label)}</b>
          <span class="cmp-sidesub">${esc(e.sub)}${e.ongoing?" · ● ongoing":""}</span>
          <div class="cmp-chips">${R.decided?`<span class="cmp-scorepill">won ${fmtPts(R.points[i])} of ${R.decided}</span>`:""}${skewChip(i)}${pctChip(e)}</div>
          ${noteLines(e)}
        </div>
      </div>`;
  };
  const vs=`<div class="cmp-vs cmp-cols${M}">${E.map((e,i)=>card(e,i)).join("")}</div>`;

  // ---- verdict (head-to-head phrasing for two sides, a points line for more) ----
  const tied=R.rows.filter(r=>r.winner==="tie").length;
  let verdict;
  if(!R.decided) verdict=`No decisive metrics for the selected sources.`;
  else if(M===2){
    const drawn = tied?` (${tied} drawn)`:"";
    verdict = even
      ? `<b>It's a tie</b> — ${fmtPts(R.points[0])} each${drawn}.`
      : `<b>${esc(E[R.overall].name||E[R.overall].label)}</b> wins the head-to-head, ${fmtPts(Math.max(R.points[0],R.points[1]))}–${fmtPts(Math.min(R.points[0],R.points[1]))}${drawn}.`;
  } else {
    const pointsStr=E.map((e,i)=>`${esc(e.label)} ${fmtPts(R.points[i])}`).join(" · ");
    verdict = even ? `<b>Too close to call</b> — ${pointsStr}.` : `<b>${esc(E[R.overall].name||E[R.overall].label)}</b> comes out on top — ${pointsStr}.`;
  }
  // a side whose rank was lifted by another banner opening mid-run: say why its points are fractional
  const lifted=E.map((e,i)=>({e, n:Math.max(((e.jpBoost||[]).slice(0,R.kJP)).filter(Boolean).length, ((e.cnBoost||[]).slice(0,R.kCN)).filter(Boolean).length)})).filter(x=>x.n>0);
  if(R.decided && lifted.length) verdict += ` <span class="cmp-liftnote">${lifted.map(x=>`${esc(x.e.name||x.e.label)}'s rank was lifted by another banner's launch on ${x.n} of the compared days`).join("; ")} — those days count at the rank it was on course for before that launch, and never toward its peak.</span>`;
  const tldr=cmpTLDR(R,E);

  // ---- charts ----
  const chartTypes=[["jp","JP rank"],["cn","CN rank"],["gamei","game-i ¥"],["qimai","Qimai $"]].filter(([t])=>R.charts[t]);
  let chartHTML="";
  if(chartTypes.length){
    if(!R.charts[state.compare.chart]) state.compare.chart=chartTypes[0][0];
    chartHTML=`<div class="cmp-charts">
      <div class="cmp-chartsel">${chartTypes.map(([t,l])=>`<button type="button" class="cmp-chartbtn${state.compare.chart===t?" on":""}" data-cmp-chart="${t}">${l}</button>`).join("")}</div>
      ${cmpChartSVG(E,R)}</div>`;
  }

  // ---- source toggles ----
  const en=cmpSources();
  const avail={ gamei:R.kGI>0, qimai:R.kQM>0, st:E.every(e=>e.stTotal!=null), cn:E.every(e=>e.cnLo!=null), jp:R.kJP>0, cnrank:R.kCN>0 };
  const tog=`<div class="cmp-srcbar"><span class="cmp-srclabel">Sources</span>${CMP_SOURCES.map(([k,lab])=>
    `<button type="button" class="cmp-srctog${en[k]?" on":""}${avail[k]?"":" na"}" data-cmp-src="${k}"${avail[k]?"":' disabled title="No data for these picks"'}>${lab}</button>`).join("")}</div>`;

  // ---- metric table ----
  const comments=cmpComments(R,E);
  const cell=(r,i)=>{ const c=r.cells[i], v=c.v, win=r.winner===i;
    const txt = v==null?'<span class="cmp-na">—</span>':(c.disp!=null?esc(c.disp):(r.fmt?r.fmt(v)+cvSub(v, c.c||0, r.fmt):String(v)));
    return `<div class="cmp-cell${win?" w":""}" style="--acc:${E[i].dispAccent||E[i].accent}">${txt}${win?'<span class="cmp-tick">✓</span>':""}</div>`; };
  const mhead=`<div class="cmp-mrow cmp-mhead"><div class="cmp-lab"></div>${E.map(e=>
    `<div class="cmp-mh" style="--acc:${e.dispAccent||e.accent}"><span class="cmp-mh-av">${cmpMiniAv(e)}</span><span class="cmp-mh-nm">${esc(e.name||e.label)}</span></div>`).join("")}</div>`;
  const SRC_SUB={ gamei:`game-i — Japan mobile${cloudOn()?" + cloud apps":""} (¥)`, qimai:`Qimai — China iPhone${cloudOn()?" + cloud apps":""} ($)`,
    st:"Sensor Tower — worldwide mobile ($)", cn:"CN — all-platform, incl. PC/console (CN¥)" };
  let rowsHTML="", lastGroup="", lastSrc="";
  const flush=g=>{ if(comments[g]) rowsHTML+=`<div class="cmp-comment">${comments[g]}</div>`; };
  for(const r of R.rows){
    if(r.group!==lastGroup){ if(lastGroup) flush(lastGroup); rowsHTML+=`<div class="cmp-grp">${esc(r.group)}</div>`; lastGroup=r.group; lastSrc=""; }
    if(r.group==="Revenue" && r.src!==lastSrc){ rowsHTML+=`<div class="cmp-subgrp">${esc(SRC_SUB[r.src]||r.src)}</div>`; lastSrc=r.src; }
    const kNote = r.full ? "" : (r.k&&r.k!==R.N ? `<span class="cmp-k">first ${r.k}d</span>` : "");
    rowsHTML+=`<div class="cmp-mrow cmp-row${r.scored?"":" cmp-unscored"}">
        <div class="cmp-lab"><span class="cmp-lab-t">${esc(r.label)}</span>${kNote}${r.note?`<span class="cmp-note">${esc(r.note)}</span>`:""}${r.winner==="tie"?`<span class="cmp-draw">tie</span>`:""}</div>
        ${E.map((e,i)=>cell(r,i)).join("")}
      </div>`;
  }
  if(lastGroup) flush(lastGroup);
  if(!R.rows.length) rowsHTML=`<div class="cmp-empty" style="margin:14px">No metrics for the selected sources — turn some on above.</div>`;
  rowsHTML+=`<div class="cmp-grp">For reference — full run<span class="cmp-grp-sub">not day-capped, so not scored</span></div>`;
  for(const r of R.ctxRows){
    rowsHTML+=`<div class="cmp-mrow cmp-row cmp-unscored"><div class="cmp-lab"><span class="cmp-lab-t">${esc(r.label)}</span></div>${r.cells.map((c,i)=>`<div class="cmp-cell" style="--acc:${E[i].dispAccent||E[i].accent}">${c.disp}</div>`).join("")}</div>`;
  }

  host.innerHTML=`${vs}
    <div class="cmp-verdict">${verdict}${tldr?`<div class="cmp-tldr">${tldr}</div>`:""}</div>
    <div class="cmp-warn">${warns.map(w=>`<p>${w}</p>`).join("")}</div>
    ${chartHTML}
    ${tog}
    <div class="cmp-metrics" style="--cols:${M}">${mhead}${rowsHTML}</div>`;
  cmpFitCollages(host);   // pan each 3-wedge art onto its face (needs the DOM box sizes)
}
// Open a compared entity's own detail dialog (banner modal / period modal). These read the
// live game state, so switch to that game first; the detail modal layers above the compare one.
async function openCompareDetail(p){
  if(!cmpReady(p)) return;
  if(state.tag!==p.tag){ try{ await selectGame(p.tag); }catch(e){ return; } }
  if(p.kind==="banner"){ const b=state.data.banners[+p.key]; if(b) openBanner(b); }
  else openPeriod(p.kind, String(p.key));
}
// Compare dialog open/close.
$("#cmpOpen").onclick=()=>{ $("#compareModal").hidden=false; renderCompare(); };
$("#cmpClose").onclick=()=>{ $("#compareModal").hidden=true; cmpChartHideTip(); };
$("#compareModal").addEventListener("click",e=>{ if(e.target.id==="compareModal"){ $("#compareModal").hidden=true; cmpChartHideTip(); } });
// picker actions (delegated once on the persistent dialog body). Character picks fire on
// mousedown+preventDefault so the input doesn't blur and hide the list before the pick lands.
$("#cmpBody").addEventListener("mousedown",e=>{
  const pick=e.target.closest("[data-cmp-pick]"); if(!pick) return;
  e.preventDefault();
  const i=+pick.dataset.slot, picks=cmpPicks();
  picks[i]={tag:picks[i].tag, kind:"banner", key:+pick.dataset.cmpPick};
  renderCompare();
});
$("#cmpBody").addEventListener("click",e=>{
  const picks=cmpPicks();
  const clr=e.target.closest("[data-cmp-clear]");
  if(clr){ const s=picks[+clr.dataset.cmpClear]; if(s) s.key=null; renderCompare(); return; }
  const rr=e.target.closest("[data-cmp-reruns]");
  if(rr){ const s=picks[+rr.dataset.cmpReruns], m=entityMetrics(s);
    if(m){ const runs=cmpRunsOf(s.tag,m.label).slice(0,4);
      if(runs.length>=2){ state.compare.picks=runs.map(it=>({tag:it.gtag,kind:"banner",key:it.i})); } }
    renderCompare(); return; }
  const rm=e.target.closest("[data-cmp-remove]");
  if(rm){ if(picks.length>2){ picks.splice(+rm.dataset.cmpRemove,1); renderCompare(); } return; }
  // click a result card -> open that entity's detail dialog (banner modal, or period modal)
  const sideCard=e.target.closest("[data-cmp-side]");
  if(sideCard){ openCompareDetail(cmpPicks()[+sideCard.dataset.cmpSide]); return; }
  if(e.target.closest("[data-cmp-add]")){ if(picks.length<4){ picks.push({tag:cmpDefaultGame(),kind:"banner",key:null}); renderCompare(); } return; }
  const src=e.target.closest("[data-cmp-src]");
  if(src && !src.disabled){ const s=cmpSources(); s[src.dataset.cmpSrc]=!s[src.dataset.cmpSrc]; cmpUpdateURL(); renderCompareResult(); return; }
  const ch=e.target.closest("[data-cmp-chart]");
  if(ch){ state.compare.chart=ch.dataset.cmpChart; renderCompareResult(); return; }
  const lk=e.target.closest("[data-cmp-link]");
  if(lk){ cmpUpdateURL(); const done=()=>{ lk.classList.add("ok"); lk.textContent="✓ Copied!"; setTimeout(()=>{ lk.classList.remove("ok"); lk.textContent="🔗 Copy link"; },1600); };
    if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(location.href).then(done,done); else done(); return; }
});
// overlay-chart hover: show every side's value at the hovered day (handles line overlap)
$("#cmpBody").addEventListener("mousemove",e=>{
  const hit=e.target.closest(".cmp-hit");
  if(hit) cmpChartTip(+hit.dataset.cd,e); else if(!bmTip.hidden) cmpChartHideTip();
});
$("#cmpBody").addEventListener("mouseleave",cmpChartHideTip);
$("#cmpBody").addEventListener("change",e=>{
  const picks=cmpPicks();
  const g=e.target.closest("[data-cmp-game]");
  if(g){ const s=picks[+g.dataset.cmpGame]; s.tag=g.value;
    if(s.kind==="version" && !hasVersions(s.tag)) s.kind="banner"; s.key=null; renderCompare(); return; }
  const k=e.target.closest("[data-cmp-kind]");
  if(k){ const s=picks[+k.dataset.cmpKind]; s.kind=k.value; s.key=null; renderCompare(); return; }
  const en=e.target.closest("[data-cmp-ent]");
  if(en){ const s=picks[+en.dataset.cmpEnt]; s.key=en.value||null; cmpUpdateURL(); renderCompareResult(); return; }
});

// ---- character search + autocomplete (applies to every view) ----
const searchInput=$("#searchInput"), searchAC=$("#searchAC"), searchClear=$("#searchClear");
let _acItems=[], _acSel=-1;
// unique characters for this game (icon + display name + JP name), from real banners
function charIndex(){
  const seen=new Map();
  (state.data?state.data.banners:[]).forEach(b=>{ if(b._synthetic) return;
    const label=bnm(b), key=label.toLowerCase();
    const prev=seen.get(key);
    if(!prev) seen.set(key,{label, jp:b.name!==label?b.name:"", icon:(b.icons&&b.icons[0])||"", rev:b.rev, n:1});
    else { prev.rev+=b.rev; prev.n++; if(!prev.icon&&b.icons&&b.icons[0]) prev.icon=b.icons[0]; }
  });
  return [...seen.values()].sort((a,c)=>c.rev-a.rev);
}
function applySearch(v){
  state.search=v;
  searchClear.hidden=!v;
  if(!state.table) render(); else buildTable();
}
function renderAC(){
  const q=(searchInput.value||"").trim().toLowerCase();
  if(!q){ searchAC.hidden=true; searchAC.innerHTML=""; _acItems=[]; _acSel=-1; return; }
  _acItems=charIndex().filter(c=>c.label.toLowerCase().includes(q)||(c.jp&&c.jp.toLowerCase().includes(q))).slice(0,8);
  _acSel=-1;
  if(!_acItems.length){ searchAC.hidden=true; searchAC.innerHTML=""; return; }
  searchAC.innerHTML=_acItems.map((c,i)=>`<div class="search-ac-item" role="option" data-i="${i}">
    ${c.icon?`<img src="${esc(c.icon)}" alt="" referrerpolicy="no-referrer" data-fb="remove">`:`<span class="search-ac-ph"></span>`}
    <span class="search-ac-tx"><b>${esc(c.label)}</b>${c.jp?`<span class="search-ac-jp">${esc(c.jp)}</span>`:""}</span>
    <span class="search-ac-n">${c.n>1?c.n+" banners":G(c.rev)}</span></div>`).join("");
  searchAC.hidden=false;
}
function pickAC(i){ const c=_acItems[i]; if(!c) return; searchInput.value=c.label; applySearch(c.label); searchAC.hidden=true; searchInput.focus(); }
searchInput.addEventListener("input",()=>{ applySearch(searchInput.value); renderAC(); });
searchInput.addEventListener("focus",renderAC);
searchInput.addEventListener("keydown",e=>{
  if(e.key==="Escape"){ if(searchAC.hidden && searchInput.value){ searchInput.value=""; applySearch(""); } else { searchAC.hidden=true; } return; }
  if(searchAC.hidden||!_acItems.length) return;
  if(e.key==="ArrowDown"){ e.preventDefault(); _acSel=(_acSel+1)%_acItems.length; }
  else if(e.key==="ArrowUp"){ e.preventDefault(); _acSel=(_acSel-1+_acItems.length)%_acItems.length; }
  else if(e.key==="Enter"){ e.preventDefault(); pickAC(_acSel>=0?_acSel:0); return; }
  else return;
  searchAC.querySelectorAll(".search-ac-item").forEach((el,i)=>el.classList.toggle("sel",i===_acSel));
});
searchAC.addEventListener("mousedown",e=>{ const it=e.target.closest(".search-ac-item"); if(it){ e.preventDefault(); pickAC(+it.dataset.i); } });
searchInput.addEventListener("blur",()=>setTimeout(()=>{ searchAC.hidden=true; },120));
searchClear.onclick=()=>{ searchInput.value=""; applySearch(""); searchAC.hidden=true; searchInput.focus(); };
// "Clear search" link inside a no-results message
$("#chart").addEventListener("click",e=>{ if(e.target.id==="clearSearch2"){ searchInput.value=""; applySearch(""); } });
function resetSearch(){ if(searchInput){ searchInput.value=""; } state.search=""; if(searchClear) searchClear.hidden=true; if(searchAC){ searchAC.hidden=true; searchAC.innerHTML=""; } }

// ---- methodology modal ----
const infoModal=$("#infoModal");
// On phones a source note folds to its bold headline plus a "more" button, so the banners start
// higher up (style.css hides the rest and, on wider screens, the button). Re-run after a render,
// which rewrites some notes; open/closed is a class on the note itself, so it survives that.
const FOLD_NOTES=["stnote","cnnote","qmnote","fxnote","cloudnote","webstorenote"];
function foldNotes(){
  FOLD_NOTES.forEach(id=>{ const el=$("#"+id); if(!el || el.hidden) return;
    el.classList.add("foldnote");
    let bt=el.querySelector(".note-more");
    if(!bt){ bt=document.createElement("button"); bt.type="button"; bt.className="note-more"; el.appendChild(bt); }
    const open=el.classList.contains("open");
    bt.textContent=open?"less":"more"; bt.setAttribute("aria-expanded",open);
  });
}
document.addEventListener("click",e=>{
  const bt=e.target.closest(".note-more"); if(!bt) return;
  bt.parentElement.classList.toggle("open"); foldNotes();
});
$("#aboutBtn").onclick=()=>{ const on=$(".hd-main").classList.toggle("open"); $("#aboutBtn").setAttribute("aria-expanded",on); };
// the source note for converted dollars: the "game-i + Qimai $" view, or game-i / CN shown in US$
function fxNote(show){
  const el=$("#fxnote"); if(!el) return;
  const s=state.dataSource, fx = show && (s==="both" || (usdOn() && (s==="gamei" || s==="cn")));
  const infl = show && inflOn() && !(s==="cn" && !usdOn());
  el.hidden=!(fx || infl); if(!(fx || infl)) return;
  const usCur = usdOn() || usdSrc(s);
  const inflTxt = infl ? ` <b>In ${cpiMonth(usCur ? "us" : "jp")} prices.</b> Every figure is adjusted for inflation with ${usCur ? "the US consumer price index" : "Japan's consumer price index"}, month by month, so an older banner counts what its spending would be worth today. Switch off with <b>Today's prices</b> at the top; more in <b>How these numbers work → Today's prices</b>.` : "";
  if(!fx){ el.innerHTML = inflTxt.trim(); return; }
  el.innerHTML = s==="both"
    ? `<b>Japan + China iPhone, in US$.</b> game-i's Japan estimate (App Store + Google Play, in yen) converted at <b>${esc(fxLine())}</b>, plus Qimai's China iPhone App Store estimate (already in dollars). This is the only view that adds two sources together, and it is two stores, not worldwide revenue: Sensor Tower is the worldwide figure, and Android in China isn't in either. A banner with no Qimai figure counts Japan alone and is tagged <span class="pill">JP only</span>.`
    : s==="cn"
    ? `<b>Shown in US$.</b> The Global ranking's yuan converted at <b>each month's average ECB rate</b> (today $1 = CN¥${fxRate("CNY")}): the source gives one figure per month, so a banner's share of each month goes at that month's rate. The yuan moves less than the yen (about CN¥6.45 per dollar in 2021, CN¥7.2 in 2024), so this shifts figures by up to about 10%. Switch back with the <b>US$</b> button at the top.`
    : `<b>Shown in US$.</b> game-i's yen converted at <b>${esc(fxLine())}</b>. Switch back with the <b>US$</b> button at the top.`;
  el.innerHTML += s==="cn" ? ` More in <b>How these numbers work → US$ conversion</b>.`
    : ` A banner goes day by day and a month at its average, so a 2021 banner is in 2021 dollars (the yen was ~¥104 then). More in <b>How these numbers work → US$ conversion</b>.`;
  el.innerHTML += inflTxt;
}
// while "Cloud app" is on: what it adds here, and why old and new banners aren't on equal terms
function cloudNote(show){
  const el=$("#cloudnote"); if(!el) return;
  const s=state.dataSource, c=(s==="qimai"||s==="both") && cloudIn() ? cloudGame() : null, j=(s==="gamei"||s==="both") && jpIn() ? state.data.cloud_app : null;
  el.hidden=!(show && (c || j)); if(el.hidden) return;
  const jt=j ? Object.values(j.monthly).reduce((a,v)=>a+v,0) : 0;
  el.innerHTML = `<b>Cloud app included <span class="cloudkey" aria-hidden="true"></span></b> — the light part of a bar, and every figure reads <b>main app + cloud = total</b>. `
    + (j ? `<b>Japan:</b> ${esc(j.name)}, out since ${esc(per(j.released))}, <b>${G(jt)}</b> so far. ${state.data.banners.some(b=>b.rev_cloud>0) ? "Banners and months are both game-i's own figures"+(state.data.banners.some(b=>b.rev_cloud_gi)?" (two banners corrected for a wrong date there, see their windows)":"")+"; a banner it has no cloud figure for shows the main app only." : "game-i has no figure per banner for it yet, so it counts in the <b>monthly</b> totals only."} ` : "")
    + (c ? `<b>China:</b> ${esc(c.name)}, out since ${esc(per(c.released))}, <b>${fmtUSD(cloudSum(()=>true))}</b> so far, from Qimai's daily figures. ` : "")
    + `Banners from before then have none, so they compare a little lower than newer ones. More in <b>How these numbers work → Qimai</b>.`;
}
// the banner window's "Japan + China iPhone" line: game-i in dollars plus Qimai
function bothLine(b){
  if(!hasQimai(state.tag) || !fxRate("JPY") || b._synthetic) return "";
  const x=bannerBoth(b);
  return `<p class="bm-note bm-both"><b>Japan + China iPhone: ${fmtUSD(x.total)}</b> — game-i ${cvPar(x.jp, jpUSD(jpCloudPart(b)), fmtUSD)} + ${x.hasCN?`Qimai ${cvPar(x.cn, qmCloud(b), fmtUSD)}`:"no Qimai figure for this banner"}, with the yen at ${esc(fxLine())}.</p>`;
}
function showInfoTab(which){
  $("#infoToggle").querySelectorAll("[data-info]").forEach(b=>b.classList.toggle("on",b.dataset.info===which));
  $("#infoGamei").hidden = which!=="gamei";
  $("#infoST").hidden    = which!=="st";
  if($("#infoCN")) $("#infoCN").hidden = which!=="cn";
  if($("#infoQimai")) $("#infoQimai").hidden = which!=="qimai";
  if($("#infoCNChart")) $("#infoCNChart").hidden = which!=="cnchart";
  if($("#infoBoth")){ $("#infoBoth").hidden = which!=="both"; const r=$("#infoFxRate"); if(r) r.textContent=fxLine(true)||"the latest daily rate"; }
  if($("#infoInfl")){ $("#infoInfl").hidden = which!=="infl"; const ex=$("#infoInflEx"), c=state.cpi;
    if(ex && c && c.us && c.jp){ const r=(ym,cur)=>cpiK(ym,cur).toFixed(2);
      ex.innerHTML = `<b>How much it adds</b> (to ${cpiMonth("us")} prices): a dollar from <b>September 2020</b> (Genshin's launch) counts <b>×${r("2020-09","us")}</b>, from January 2022 <b>×${r("2022-01","us")}</b>, January 2024 <b>×${r("2024-01","us")}</b>, January 2026 <b>×${r("2026-01","us")}</b>. Yen, by Japan's index: <b>×${r("2020-09","jp")}</b>, <b>×${r("2022-01","jp")}</b>, <b>×${r("2024-01","jp")}</b> and <b>×${r("2026-01","jp")}</b>. So a $10M banner from September 2020 shows as <b>${fmtUSD(1e7*cpiK("2020-09","us"))}</b>.`; } }
  if($("#infoFx")){ $("#infoFx").hidden = which!=="fx"; const ex=$("#infoFxEx"), now=fxRate("JPY");
    const m=["2021-01","2024-01"].map(ym=>[ym, fxMonth(ym,0)]).filter(([,r])=>r);
    const c=["2021-11","2024-07"].map(ym=>[ym, fxMonth(ym,1)]).filter(([,r])=>r), cnow=fxRate("CNY");
    if(ex) ex.innerHTML = (now && m.length===2 && state.fx ? `<b>The yen:</b> a dollar bought <b>¥${m[0][1].toFixed(1)}</b> on average in January 2021, <b>¥${m[1][1].toFixed(1)}</b> in January 2024 and <b>¥${now}</b> today (${per(state.fx.date)}). So ¥1B of spending is <b>${fmtUSD(1e9/m[0][1])}</b> in January 2021, <b>${fmtUSD(1e9/m[1][1])}</b> in January 2024 and <b>${fmtUSD(1e9/now)}</b> if spent today.` : "")
      + (cnow && c.length===2 ? `<br><b>The yuan</b> moves less: <b>CN¥${c[0][1].toFixed(2)}</b> per dollar in November 2021 (where the Global ranking starts), <b>CN¥${c[1][1].toFixed(2)}</b> in July 2024 and <b>CN¥${cnow}</b> today, so CN¥1B is <b>${fmtUSD(1e9/c[0][1])}</b>, <b>${fmtUSD(1e9/c[1][1])}</b> and <b>${fmtUSD(1e9/cnow)}</b>.` : ""); }
  const card=infoModal.querySelector(".modal-card"); if(card) card.scrollTop=0;
}
$("#infoToggle").querySelectorAll("[data-info]").forEach(btn=>btn.onclick=()=>showInfoTab(btn.dataset.info));
// "More in How these numbers work" under the daily/monthly toggle: open game-i's page at that section
document.addEventListener("click",e=>{ const l=e.target.closest(".grwhylink,.reconlink,.webstorelink"); if(!l) return;
  showInfoTab("gamei"); infoModal.hidden=false;
  const h=document.getElementById(l.classList.contains("webstorelink")?"giWebStore":l.classList.contains("reconlink")?"giOfficial":"giDailyMonthly");
  if(h) setTimeout(()=>h.scrollIntoView({block:"start"}),30); });
$("#infoBtn").onclick=()=>{ showInfoTab(state.dataSource==="st"?"st":state.dataSource==="cn"?"cn":state.dataSource==="qimai"?"qimai":state.dataSource==="both"?"both":"gamei"); infoModal.hidden=false; };
// click a worked-example source image to enlarge it in a lightbox
const lightbox=$("#lightbox"), lightboxImg=$("#lightboxImg");
$("#infoModal").addEventListener("click",e=>{ const im=e.target.closest(".info-ex-img");
  if(im){ lightboxImg.src=im.dataset.full||im.currentSrc||im.src; lightboxImg.alt=im.alt; lightbox.hidden=false; } });
lightbox.onclick=()=>{ lightbox.hidden=true; lightboxImg.src=""; };
$("#infoClose").onclick=()=>{ infoModal.hidden=true; };
infoModal.onclick=e=>{ if(e.target===infoModal) infoModal.hidden=true; };
addEventListener("keydown",e=>{ if(e.key==="Escape"){
  if(!lightbox.hidden){ lightbox.hidden=true; lightboxImg.src=""; return; }
  if(!infoModal.hidden){ infoModal.hidden=true; return; }   // sits above the banner window it can open from
  if(!bannerModal.hidden){ closeBanner(); return; }   // step back down the stack first
  if(!periodModal.hidden){ periodModal.hidden=true; return; }   // period detail sits above compare
  const cm=$("#compareModal"); if(cm && !cm.hidden){ cm.hidden=true; return; }
  infoModal.hidden=true; } });

init().catch(e=>{$("#chart").innerHTML=`<div class="loading">Failed to load data: ${e}</div>`;});
