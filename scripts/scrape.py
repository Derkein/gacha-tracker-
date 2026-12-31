#!/usr/bin/env python3
"""
Scrape gacha banner revenue estimates from game-i.daa.jp.

Pure standard library (urllib/re/json) so CI needs no pip install.
For each configured game it fetches the current-year page plus every
linked historical year (&yyyy=YYYY) and writes data/<tag>.json.

Each banner record:
    name        banner title (usually the headline character)
    start,end   run dates (YYYY-MM-DD)
    rev         revenue estimate in 億G (100M units)
    yrank,ytot  rank within its calendar year / number of banners that year
    cum,cumtot  all-time rank / total banners tracked
    year        calendar year of the banner
    related     related characters string (game-i's 関連キャラ)
    banner_img  official banner splash art URL (may be null)
"""
import re, json, time, html, sys, urllib.request, urllib.parse, urllib.error
from datetime import datetime, timezone, timedelta, date
from pathlib import Path

BASE = "https://game-i.daa.jp/"
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

# Manual banner-art overrides (tag -> {banner name -> local art path}). Some banners' scraped
# art is a busy event promo with no character face; this swaps in a proper splash committed to
# the repo (icons/banner_art/). Applied on every scrape so it survives the daily refresh.
def _load_banner_overrides():
    p = ROOT / "icons" / "banner_overrides.json"
    try:
        import json as _j
        return _j.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}
BANNER_OVERRIDES = _load_banner_overrides()

# tag -> game-i wiki page under ガチャ分析/ , plus display metadata.
# `apid` (App Store id) also addresses game-i's per-app page ?APP/<apid>, which we
# scrape for today's store ranks and the daily rank history sparkline.
GAMES = {
    "zzz":      {"page": "ガチャ分析/ゼンレスゾーンゼロ",        "name": "Zenless Zone Zero",  "jp": "ゼンレスゾーンゼロ",  "apid": "1606356401"},
    "hsr":      {"page": "ガチャ分析/崩壊：スターレイル",        "name": "Honkai: Star Rail",  "jp": "崩壊：スターレイル",  "apid": "1599719154"},
    "wuwa":     {"page": "ガチャ分析/鳴潮",                  "name": "Wuthering Waves",    "jp": "鳴潮",            "apid": "6475033368"},
    "genshin":  {"page": "ガチャ分析/原神",                  "name": "Genshin Impact",     "jp": "原神",            "apid": "1517783697"},
    "endfield": {"page": "ガチャ分析/アークナイツ：エンドフィールド", "name": "Arknights: Endfield","jp": "アークナイツ：エンドフィールド", "apid": "6752642477"},
    "nte":      {"page": "ガチャ分析/NTE： Neverness to Everness", "name": "Neverness to Everness", "jp": "NTE： Neverness to Everness", "apid": "6754593077"},
    # game-i keeps these apps' daily ranks and monthly totals but never made them a
    # ガチャ分析 page, so the banner list comes from the game's OFFICIAL JP news feed
    # (scripts/official_banners.py) and the revenue is rebuilt the way game-i builds its
    # own (see official_revenue).
    "stellasora":  {"apid": "6657974534", "name": "Stella Sora", "jp": "ステラソラ",
                    "official": "https://stellasora.jp/news/"},
    "czn":         {"apid": "6502326151", "name": "Chaos Zero Nightmare", "jp": "カオスゼロナイトメア",
                    "official": "https://page.onstove.com/chaoszeronightmare/jp"},
    # game-i stopped logging its banners in June 2025; Infold's JP press releases (PR TIMES)
    # announce every new limited ★5 event, with the leads it features
    "lads":        {"apid": "6443467980", "name": "Love and Deepspace", "jp": "恋と深空",
                    "official": "https://prtimes.jp/main/html/searchrlp/company_id/131862"},
    # Manjuu / Yostar, launched 2026-11-26 in Japan, Korea, Taiwan and China (no global
    # server yet): game-i has no ガチャ分析 page, so the banners come from the official JP site
    "azurp":       {"apid": "6787982572", "name": "Azur Promilia", "jp": "アズールプロミリア",
                    "official": "https://azurpromilia.jp/news"},
    # Happy Elements (overseas label Elementa Games), launched 2026-12-14 worldwide and in
    # China at the same moment. game-i logged it on launch day (ガチャ分析/白銀の城), so it is a
    # plain game-i game; the official news API only supplies English names (translate_names).
    "silverpalace": {"page": "ガチャ分析/白銀の城", "name": "Silver Palace", "jp": "白銀の城",
                     "apid": "6758292278"},
    # Top popular gacha titles game-i tracks (resolved by App Store id at runtime,
    # so we don't hardcode long JP page names full of ：＆！／). Data-only: these
    # use banner-art thumbnails, not character icons. Kept last: the site's game rail
    # follows this order.
    "uma":         {"apid": "1325457827", "name": "Umamusume: Pretty Derby"},
}

UA = {"User-Agent": "Mozilla/5.0 (gacha-tracker; +https://github.com/)"}


def resolve_page(meta):
    """Return the ガチャ分析/<name> wiki page for a game, following the app_gacha
    redirect when only an App Store id is configured."""
    if meta.get("page"):
        return meta["page"]
    url = BASE + f"?cmd=app_gacha&apid={meta['apid']}"

    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a):
            return None
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        opener.open(urllib.request.Request(url, headers=UA), timeout=40)
    except urllib.error.HTTPError as e:
        loc = e.headers.get("Location")
        if loc and "?" in loc:
            return urllib.parse.unquote(loc.split("?", 1)[1])
    raise RuntimeError(f"could not resolve gacha page for apid={meta.get('apid')}")


def fetch(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            return urllib.request.urlopen(req, timeout=40).read().decode("utf-8", "replace")
        except Exception as e:
            if i == tries - 1:
                raise
            time.sleep(1.5 * (i + 1))


def game_icon(tag):
    """The game's App Store icon, for the site's game picker. Fetched once (Apple's lookup API
    by the same apid game-i uses) and committed as icons/games/<tag>.png; None if unavailable."""
    rel = f"icons/games/{tag}.png"
    path = ROOT / rel
    if path.exists():
        return rel
    try:
        res = json.loads(fetch(f"https://itunes.apple.com/jp/lookup?id={GAMES[tag]['apid']}"))["results"]
        art = res[0].get("artworkUrl512") or res[0]["artworkUrl100"]
        art = re.sub(r"/[^/]+$", "/128x128bb.png", art)     # mzstatic renders any size by filename
        raw = urllib.request.urlopen(urllib.request.Request(art, headers=UA), timeout=40).read()
        if not raw.startswith(b"\x89PNG"):
            raise ValueError("not a PNG")
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(raw)
        return rel
    except Exception as e:
        print(f"[{tag}] app icon unavailable (non-fatal): {e}", file=sys.stderr)
        return None


def page_url(page, year=None):
    u = BASE + "?" + urllib.parse.quote(page)
    if year:
        u += "&yyyy=" + str(year)
    return u


def clean(s):
    s = re.sub(r"<[^>]+>", "", s)
    return html.unescape(s).strip()


def parse_banners(hpage, year):
    rows = []
    parts = re.split(r"(<h3[^>]*>.*?</h3>)", hpage, flags=re.S)
    for i in range(1, len(parts), 2):
        name = clean(parts[i])
        body = parts[i + 1] if i + 1 < len(parts) else ""
        if "実施期間" not in body:
            continue
        t = re.sub(r"<br[^>]*>", " ", body)
        t = re.sub(r"<[^>]+>", " ", t)
        t = html.unescape(re.sub(r"\s+", " ", t))
        mp = re.search(r"実施期間\s*(\d{4})年(\d{2})月(\d{2})日\s*～\s*(\d{4})年(\d{2})月(\d{2})日", t)
        # game-i shows small/brand-new totals in 万G (10,000s) instead of 億G (1e8);
        # accept both (and thousands separators) so day-1 banners aren't dropped.
        mr = re.search(r"売上予測\s*([\d,.]+)\s*(億|万)G", t)
        mk = re.search(r"集計順位\s*【年間】(\d+)位\s*/\s*全(\d+)件\s*【累計】(\d+)位\s*/\s*全(\d+)件", t)
        # a banner game-i has LISTED but not figured yet (売上予測 -, its first day or two):
        # kept, flagged, and simulated with game-i's own rules (simulate_unlisted)
        unfigured = bool(mp) and not mr and re.search(r"売上予測\s*-", t) is not None
        if not (mp and ((mr and mk) or unfigured)):
            continue
        rev = float(mr.group(1).replace(",", "")) if mr else 0.0
        if mr and mr.group(2) == "万":   # 万G -> 億G (1億 = 10,000万)
            rev = round(rev / 10000.0, 4)
        img = re.search(r'data-src="([^"]+)"', body) or re.search(r'<img[^>]+src="(https?://[^"]+)"', body)
        rel = re.search(r"関連キャラなど\s*</h4>\s*<p>(.*?)</p>", body, re.S)
        rows.append({
            "name": name,
            "start": f"{mp.group(1)}-{mp.group(2)}-{mp.group(3)}",
            "end": f"{mp.group(4)}-{mp.group(5)}-{mp.group(6)}",
            "rev": rev,
            "yrank": int(mk.group(1)) if mk else None, "ytot": int(mk.group(2)) if mk else None,
            "cum": int(mk.group(3)) if mk else None, "cumtot": int(mk.group(4)) if mk else None,
            **({"_unfigured": True} if unfigured else {}),
            "year": int(year),
            "related": clean(rel.group(1)) if rel else "",
            "banner_img": img.group(1) if img else None,
        })
    return rows


# Games whose banner NAME is the character(s) (so 復刻 attaches per-character).
# Event-named games (Arknights, FGO, Uma) are handled by plain "復刻 in name".
CHRONO_GAMES = {"zzz", "hsr", "wuwa", "genshin", "nte", "endfield", "bluearchive", "silverpalace"}
_HEAD_SPLIT = re.compile(r"[&＆、,]")        # NB: not / — it would split "Fate/Grand Order"
_HEAD_STRIP = re.compile(r"復刻|[（）()「」『』［］\[\]・･．·\s　]")
# Genshin lists its two concurrent 5-stars joined by と ("and"), and tags each with
# ピックアップ / 初回 / 復刻 / a rerun number / a ※note. The headliner is the FIRST one,
# so we must split on と and strip those tags to key it. と is a Genshin-only convention
# here — Blue Archive / Arknights use と as a normal particle inside titles, so this
# split must NOT be applied to them (hence the per-game switch in mark_reruns).
_HEAD_SPLIT_G = re.compile(r"[&＆、,と]")
_HEAD_STRIP_G = re.compile(r"復刻|ピックアップ|初回|※.*|\d+|[（）()「」『』［］\[\]・･．·\s　]")


def mark_reruns(banners, chrono, tag=None):
    """Set `rerun` per banner.

    A banner like 花火&景元復刻 is Sparkle's DEBUT paired with a Jing Yuan rerun —
    the 復刻 belongs to the *second* character, so the banner isn't a rerun. For
    character-named games we therefore look only at the HEADLINER (first character):
    it's a rerun if that first character carries 復刻, or already headlined an
    earlier banner (first appearance = debut). Event-named games just use 復刻.
    """
    # 復刻 (fukkoku) and 再現 (saigen, Endfield's "再現スカウト") both mean a rerun banner.
    if not chrono:
        for b in banners:
            b["rerun"] = ("復刻" in b["name"]) or ("再現" in b["name"])
        return banners
    split, strip = (_HEAD_SPLIT_G, _HEAD_STRIP_G) if tag == "genshin" else (_HEAD_SPLIT, _HEAD_STRIP)
    seen = set()
    for b in sorted(banners, key=lambda x: (x["start"], x["name"])):
        head = split.split(b["name"])[0]
        key = strip.sub("", head)
        b["rerun"] = ("復刻" in head) or ("再現" in b["name"]) or (key in seen)
        if key:
            seen.add(key)
    return banners


def merge_split_runs(banners):
    """Combine consecutive entries with the SAME name that game-i split when a
    limited banner was paused and resumed within one patch — e.g. HSR ran Himeko,
    paused her for another limited banner, then resumed her alongside it. That's
    ONE continuous run, not a rerun. We sum the revenue, span the earliest start
    to the latest end, and keep the original sub-periods so the rank series can
    null out the gap days (when the banner wasn't actually up). A genuine rerun is
    a later patch — a gap far larger than a pause — so it stays separate."""
    from collections import OrderedDict
    groups = OrderedDict()
    for b in banners:
        groups.setdefault(b["name"], []).append(b)
    out = []
    for name, g in groups.items():
        g.sort(key=lambda x: x["start"])
        clusters = [[g[0]]]
        for b in g[1:]:
            gap = (date.fromisoformat(b["start"]) - date.fromisoformat(clusters[-1][-1]["end"])).days
            (clusters[-1].append(b) if gap <= 35 else clusters.append([b]))
        for cl in clusters:
            # A genuine pause-and-resume is ONE banner shown 2-3 times inside a single
            # patch. Games with a GENERIC gacha name (Uma/FGO — every pickup shares the
            # same "…ガチャ" title) would otherwise chain dozens of unrelated pickups into
            # one multi-year "banner", so only merge a short, few-part cluster.
            span = (date.fromisoformat(max(x["end"] for x in cl))
                    - date.fromisoformat(min(x["start"] for x in cl))).days
            if len(cl) == 1 or len(cl) > 3 or span > 49:
                out.extend(cl)
                continue
            m = dict(max(cl, key=lambda x: x["rev"]))     # keep ranks/img from the biggest slice
            m["start"] = min(x["start"] for x in cl)
            m["end"] = max(x["end"] for x in cl)
            m["rev"] = round(sum(x["rev"] for x in cl), 4)
            m["periods"] = [[x["start"], x["end"]] for x in cl]
            out.append(m)
    out.sort(key=lambda x: (x["start"], x["name"]))
    return out


def _rank(pat, h):
    m = re.search(pat, h)
    if not m or m.group(1) == "-":
        return None
    return int(m.group(1).replace(",", ""))


def _jst_now():
    return datetime.now(timezone.utc) + timedelta(hours=9)   # game-i is JST


def _prev_ym(ym):
    y, m = map(int, ym.split("/"))
    m -= 1
    if m == 0:
        y, m = y - 1, 12
    return f"{y}/{m:02d}"


# game-i's per-app chart feed (cmd=app_detail_js) returns two months of daily
# top-grossing ranks per request: the requested month (当月, column 10) and the
# one before it (前月, column 7). We cache both so stitching a banner's run pulls
# each month at most once per store. Ranks are None on days the app sat below the
# trackable ~top 200 ("null" in the feed) — game-i counts those as ¥0.
_month_cache = {}


def _parse_feed(js):
    prev, cur = {}, {}
    for line in re.findall(r"\[('\d+日'[^\]]*)\]", js):
        day = int(re.match(r"'(\d+)日'", line).group(1))
        f = re.sub(r"'[^']*'", "", line).split(",")   # drop quoted date+annotations, keep commas
        if len(f) < 11:
            continue
        prev[day] = int(f[7]) if f[7].strip().isdigit() else None
        cur[day] = int(f[10]) if f[10].strip().isdigit() else None
    return prev, cur


def month_ranks(apid, ym, android=False):
    """{day:int -> rank|None} of daily top-grossing rank for one month, cached."""
    key = (apid, ym, android)
    if key in _month_cache:
        return _month_cache[key]
    url = BASE + f"?cmd=app_detail_js&apid={apid}&Ym={ym}&width=95%25&height=300px&And={'1' if android else ''}"
    try:
        prev, cur = _parse_feed(fetch(url))
        time.sleep(0.25)
    except Exception:
        prev, cur = {}, {}
    _month_cache[key] = cur
    _month_cache.setdefault((apid, _prev_ym(ym), android), prev)   # free previous month
    return cur


_est_cache = {}


def month_est(apid, ym):
    """{day -> rank} for one month including game-i's 推測 (estimated) rank on days the app
    sat below the trackable chart — the feed's column 4. Only used to weight a month's
    days against each other (official_revenue); the official rank wins where present."""
    if (apid, ym) in _est_cache:
        return _est_cache[(apid, ym)]
    url = BASE + f"?cmd=app_detail_js&apid={apid}&Ym={ym}&width=95%25&height=300px&And="
    out = {}
    try:
        for line in re.findall(r"\[('\d+日'[^\]]*)\]", fetch(url)):
            day = int(re.match(r"'(\d+)日'", line).group(1))
            f = re.sub(r"'[^']*'", "", line).split(",")
            if len(f) < 11:
                continue
            v = f[10] if f[10].strip().isdigit() else f[4]
            out[day] = int(v) if v.strip().isdigit() else None
        time.sleep(0.25)
    except Exception:
        pass
    _est_cache[(apid, ym)] = out
    return out


# game-i's rank -> daily revenue shape (億G at each rank; same table as app.js RANK_VAL),
# continued past #200 along the #100 -> #200 slope for the estimated (推測) ranks.
RANK_VAL = [[1, 5.90], [2, 3.47], [3, 3.03], [4, 2.61], [5, 2.03], [10, .9034], [50, .2584], [100, .1640], [200, .10]]


def rank_value(r):
    import math
    if r is None:
        return 0.0
    if r <= 1:
        return RANK_VAL[0][1]
    if r >= 200:
        return 0.10 * (r / 200) ** (math.log(0.10 / 0.164) / math.log(2))
    for (r0, v0), (r1, v1) in zip(RANK_VAL, RANK_VAL[1:]):
        if r0 <= r <= r1:
            t = (math.log(r) - math.log(r0)) / (math.log(r1) - math.log(r0))
            return math.exp(math.log(v0) + t * (math.log(v1) - math.log(v0)))
    return 0.0


def official_revenue(apid, banners, monthly):
    """Per-banner revenue for an official-source game, built the way game-i builds its own:
      1. a day's revenue = that month's game-i total (月次売上予測, the sum of its daily
         rank values) x the day's share of the month by rank (game-i's 推測 rank fills
         the days below the chart, so they keep their share of the month);
      2. only days ON the iOS top-grossing chart (<= #200) count towards a banner, as on
         every game-i banner page: game-i's MONTHLY total keeps growing while a game sits
         below the chart (ZZZ, Oct 2026: +~0.05億G a day), but a banner's total stops —
         Roxy stayed at 1.11億G from the day ZZZ dropped below #200. The below-chart days
         keep their share of the month; it just isn't credited to any banner. On the two
         CZN banners game-i did list: 2.14 / 1.46 against its 2.16 / 1.74 億G;
      3. a day is split between the banners running that day, the first day weighted
         +80% and the last -80% (game-i's own ガチャ売上分析 rules).
    A banner that never reached the top 200 therefore earns 0, as it would on game-i.
    `rev_month` is the same split over EVERY day (the below-chart days at game-i's 推測 rank),
    so the banners add up to game-i's whole monthly total — the site's "Monthly share" toggle.
    `rev_ym` / `rev_month_ym` break both down by calendar month ({"YYYY-MM": 億G}, every month
    the run touched, 0 included) for the site's by-Month view."""
    today = _jst_now().date()
    spans = [(b, date.fromisoformat(b["start"]), date.fromisoformat(b["end"])) for b in banners]
    day_val = {}
    for ym in sorted({f"{d.year}/{d.month:02d}" for _, s, e in spans
                      for d in (s + timedelta(days=i) for i in range((min(e, today) - s).days + 1))}):
        y, m = map(int, ym.split("/"))
        tot = monthly.get(f"{y}-{m:02d}")
        est = month_est(apid, ym)
        if tot and not any(v is not None for v in est.values()):
            # game-i's daily feed came back empty (timeout / its アタック対策 throttling): a month
            # with revenue but no ranks would read as ¥0 for every banner. Fail loudly instead,
            # so main() keeps the last good data file.
            raise RuntimeError(f"game-i daily feed returned no ranks for {ym}")
        w = {d: rank_value(r) for d, r in est.items() if r is not None}
        ws = sum(w.values())
        if not tot or ws <= 0:
            continue
        for d, v in w.items():
            day_val[date(y, m, d)] = tot * v / ws
    for b in banners:
        b["rev"] = b["rev_month"] = 0.0
        b["rev_ym"], b["rev_month_ym"] = {}, {}
    for b, s, e in spans:
        rs = b.get("rank_series") or []
        for i in range((min(e, today) - s).days + 1):
            d = s + timedelta(days=i)
            ym = f"{d.year}-{d.month:02d}"
            b["rev_ym"].setdefault(ym, 0.0); b["rev_month_ym"].setdefault(ym, 0.0)
            if d not in day_val:
                continue
            on = [(x, xs, xe) for x, xs, xe in spans if xs <= d <= xe]
            wt = lambda xs, xe: 1.8 if d == xs and xs != xe else (0.2 if d == xe else 1.0)
            share = day_val[d] * wt(s, e) / sum(wt(xs, xe) for _, xs, xe in on)
            b["rev_month"] += share                         # every day: the month shared out
            b["rev_month_ym"][ym] += share
            if i < len(rs) and rs[i] is not None:           # game-i's rule: top-200 days only
                b["rev"] += share
                b["rev_ym"][ym] += share
    for b in banners:
        b["rev"], b["rev_month"] = round(b["rev"], 4), round(b["rev_month"], 4)
        for k in ("rev_ym", "rev_month_ym"):
            b[k] = {ym: round(v, 4) for ym, v in b[k].items()}
    # game-i's two rankings: within the calendar year, and all-time
    for i, b in enumerate(sorted(banners, key=lambda x: -x["rev"])):
        b["cum"], b["cumtot"] = i + 1, len(banners)
    for y in {b["year"] for b in banners}:
        yr = sorted([b for b in banners if b["year"] == y], key=lambda x: -x["rev"])
        for i, b in enumerate(yr):
            b["yrank"], b["ytot"] = i + 1, len(yr)


# Reruns game-i leaves out of its list because it counts them inside another banner (its note on
# ケーちゃん: "同時開催の再現スカウト（ギルベルタ、12/16からロッシ）は…このガチャに含めています"), but which
# run on after that banner ends. They get a row of their own, and the days both were up are split
# between the two by game-i's rule (figure_extra), like any two banners it does list. `match`:
# once game-i lists the character itself around that date, its row wins.
EXTRA_BANNERS = {"endfield": [{
    "name": "再現スカウト「#1」ロッシ", "match": "ロッシ", "start": "2026-12-16", "end": "2027-01-07",
    "within": "ケーちゃん", "related": "★6 ロッシ",
    "banner_img": "icons/banner_art/endfield-rossi-rerun.webp"}]}


def add_extra(tag, banners):
    """Append the EXTRA_BANNERS game-i doesn't list (see there). Figures: figure_extra."""
    for x in EXTRA_BANNERS.get(tag, []):
        s = date.fromisoformat(x["start"])
        if any(x["match"] in b["name"] and abs((date.fromisoformat(b["start"]) - s).days) <= 14 for b in banners):
            continue
        banners.append({"name": x["name"], "start": x["start"], "end": x["end"], "rev": 0.0,
                        "yrank": None, "ytot": None, "cum": None, "cumtot": None, "year": s.year,
                        "related": x["related"], "banner_img": x["banner_img"],
                        "extra": {"within": x["within"]}})
    banners.sort(key=lambda b: (b["start"], b["name"]))
    return banners


def figure_extra(apid, banners, monthly):
    """Revenue of the extra banners. game-i's figure for the banner they are counted inside is
    spread over that banner's days by rank, and each day both were up is split by game-i's rule
    (evenly, first day x1.8, last day x0.2): the extra banner's part moves to its own row, so the
    two still add up to game-i's figure (kept as `rev_gamei`). Days after that banner ended come
    from official_revenue. Every other banner keeps game-i's published figure."""
    import copy
    D = date.fromisoformat
    todo = [b for b in banners if b.get("extra")]
    today = _jst_now().date()
    known = [o for o in banners if o not in todo]

    def share(b, d, group):
        wt = lambda o: 1.8 if d == D(o["start"]) else (0.2 if d == D(o["end"]) else 1.0)
        on = [o for o in group if D(o["start"]) <= d <= D(o["end"])]
        return wt(b) / sum(wt(o) for o in on) if b in on else 0.0

    for b in todo:
        host = next((o for o in known if o["name"].split("&")[0] == b["extra"]["within"]
                     and o["start"] <= b["start"] <= o["end"]), None)
        if host and host.get("rank_series"):
            days = [(D(host["start"]) + timedelta(days=i), rank_value(r)) for i, r in enumerate(host["rank_series"])]
            tot = sum(v * share(host, d, known) for d, v in days)
            if tot > 0:
                keep = sum(v * share(host, d, known + [b]) for d, v in days)
                host["rev_gamei"] = host["rev"]
                host["rev"] = round(host["rev_gamei"] * keep / tot, 4)
                b["rev"] = round(host["rev_gamei"] - host["rev"], 4)
        cf = D(host["end"]) + timedelta(days=1) if host else D(b["start"])
        after = (b.get("rank_series") or [])[(cf - D(b["start"])).days:]
        if cf <= today and any(v is not None for v in after):      # never on the chart = 0, as on game-i
            me = copy.deepcopy(b)
            me["start"], me["rank_series"] = cf.isoformat(), after
            official_revenue(apid, [copy.deepcopy(o) for o in known if o["end"] >= me["start"]] + [me], monthly)
            b["rev"] = round(b["rev"] + me["rev"], 4)
    if todo:                                      # game-i's two rankings, with these rows counted in
        for grp, r, n in [(banners, "cum", "cumtot")] + [([o for o in banners if o["year"] == y], "yrank", "ytot")
                                                       for y in {b["year"] for b in todo}]:
            for i, o in enumerate(sorted(grp, key=lambda o: -o["rev"])):
                o[r], o[n] = i + 1, len(grp)
    return len(todo)


def simulate_unlisted(apid, banners, monthly):
    """game-i lists a new banner a day or two before it publishes its figure (売上予測 -). Until
    it does, estimate the banner with game-i's own rules (official_revenue: the month's total split
    over its days by rank, top-200 days only, a handover day shared +80% / -80%) run over it and the
    banners alongside it, and mark it `simulated`. Only the new banner's figure is taken; every other
    banner keeps game-i's published one. game-i's figure replaces the estimate on the first refresh
    after it publishes one (the flag simply isn't set again)."""
    import copy
    todo = [b for b in banners if b.pop("_unfigured", False)]
    if not todo:
        return 0
    lo = min(b["start"] for b in todo)
    ctx = [copy.deepcopy(b) for b in banners if b["end"] >= lo]          # everything that ran alongside
    official_revenue(apid, ctx, monthly)
    by = {(c["start"], c["name"]): c for c in ctx}
    known = [x for x in banners if x not in todo]
    for b in todo:
        b["rev"] = by[(b["start"], b["name"])]["rev"]; b["simulated"] = True
        yr = [x for x in known if x["year"] == b["year"]]
        b["yrank"] = 1 + sum(x["rev"] > b["rev"] for x in yr)
        b["ytot"] = max([x.get("ytot") or 0 for x in yr] + [len(yr) + 1])
        b["cum"] = 1 + sum(x["rev"] > b["rev"] for x in known)
        b["cumtot"] = max([x.get("cumtot") or 0 for x in known] + [len(known) + 1])
    return len(todo)


def scrape_official(tag, meta):
    """Banner list from the game's official news (started banners only), with English
    headliner names from its English channel."""
    import official_banners
    today = _jst_now().date()
    names = official_banners.english_names(tag, ROOT)
    out = []
    for b in official_banners.SOURCES[tag]():
        if date.fromisoformat(b["start"]) > today:
            continue                                        # announced, not running yet
        en = [names[h] for h in b["name"].split("・") if h in names]
        if en and not b.get("agents"):
            b["agents"], b["en"] = en, " & ".join(en)
        b["source_url"] = b.pop("src", None)
        out.append(b)
    mark_reruns(out, True, tag)
    for b in out:                                   # the notice itself says 復刻 (LADS)
        b["rerun"] = b["rerun"] or bool(b.pop("rerun_hint", False))
    art = getattr(official_banners, "character_art", lambda t: {})(tag)   # per-character art
    first = {}
    for b in sorted(out, key=lambda x: x["start"]):
        # a standard-pool rate-up (Stella Sora 熟練巡遊者募集, CZN 常設) ranks below new banners
        # when folding (fold_reruns), but it is only a RERUN if the character had a banner
        # before — mark_reruns' call. Stella Sora's Nazuna and Nanoha debuted on one.
        b["standard"] = bool(b.get("standard"))
        head = b["name"].split("・")[0]
        if head in art:                                     # the character's own art beats banner art
            b["banner_img"] = art[head]
        elif b.get("banner_img"):
            first.setdefault(head, b["banner_img"])
        elif head in first:                                 # reruns from patch notes carry no art:
            b["banner_img"] = first[head]                   # reuse the character's earlier banner
        # committed splash art for a banner whose notice has none (icons/banner_overrides.json)
        b["banner_img"] = BANNER_OVERRIDES.get(tag, {}).get(b["name"]) or b.get("banner_img")
    out = fold_reruns(out)
    for b in out:
        b.pop("standard", None)
    return out


def fold_reruns(banners):
    """game-i's listing rule. A rerun running alongside a new banner is NOT a banner of its
    own — WuWa lists only the new character each patch, HSR/ZZZ fold the rerun into the main
    entry ("A&B") — it only gets an entry when it is the only banner up. Priority: new
    banner > limited rerun > standard-pool rate-up. A lower-priority banner on exactly the
    same dates as a higher one is merged into it ("A & B"); one whose every day is covered by
    higher-priority banners is dropped (those days go to them); one with days of its own
    stays, sharing the overlap days as game-i splits any concurrent banners."""
    rank = lambda b: 2 if b["standard"] else (1 if b["rerun"] else 0)
    D = date.fromisoformat
    kept = []
    for b in sorted(banners, key=lambda x: (rank(x), x["start"])):
        hi = [k for k in kept if rank(k) < rank(b)]
        same = next((k for k in hi if k["start"] == b["start"] and k["end"] == b["end"]), None)
        if same:
            same["name"] += "&" + b["name"]
            if b.get("en"):
                # an entry named by its wish (LADS, `leads` set) with no English name yet adds none
                base = same.get("agents") or ([] if "leads" in same else [same.get("en") or same["name"]])
                same["agents"] = list(dict.fromkeys(base + (b.get("agents") or [b["en"]])))
                same["en"] = " & ".join(same["agents"])
            if b.get("leads"):                      # LADS: who the merged entries feature
                same["leads"] = list(dict.fromkeys((same.get("leads") or []) + b["leads"]))
            continue
        s, e = D(b["start"]), D(b["end"])
        days = [s + timedelta(days=i) for i in range((e - s).days + 1)]
        if days and all(any(D(k["start"]) <= d <= D(k["end"]) for k in hi) for d in days):
            continue
        kept.append(b)
    return sorted(kept, key=lambda x: (x["start"], x["name"]))


def _month_list(d, ym):
    return [d.get(k) for k in range(1, (max(d) if d else 0) + 1)]


def scrape_now(apid):
    """Today's store standing from game-i's per-app page (?APP/<apid>) plus the
    daily iOS top-grossing rank history (previous + current month) for the tile
    sparkline."""
    h = fetch(BASE + f"?APP/{apid}")
    now = {
        "ios":     _rank(r"iOS 総合: ([\d,\-]+)位", h),
        "android": _rank(r"Android: ([\d,\-]+)位", h),
        "month":   _rank(r"月間売上: ([\d,\-]+)位", h),
    }
    m = re.search(r"var max=([\d.]+);", h)                 # 翌日加算売上 (yen)
    now["next_add"] = round(float(m.group(1))) if m else None
    ym = _jst_now().strftime("%Y/%m")
    cur = month_ranks(apid, ym)                            # caches previous month too
    prev = month_ranks(apid, _prev_ym(ym))                 # cache hit
    pa, ca = _month_list(prev, ym), _month_list(cur, ym)
    if any(v is not None for v in pa + ca):
        now["ym"] = ym
        now["ranks"] = {"prev": pa, "cur": ca}
    return now


def scrape_monthly(apid):
    """game-i's per-app monthly revenue table (月次売上予測) as {'YYYY-MM': 億G}.
    This is game-i's own monthly total, independent of our per-banner figures —
    the site uses it to reconcile against the banners active each month."""
    h = fetch(BASE + f"?APP/{apid}")
    i = h.find("月次売上予測")
    if i < 0:
        return {}
    seg = re.sub(r"<[^>]+>", " ", h[i:i + 16000])
    out = {}
    for y, mo, v, unit in re.findall(r"(20\d\d)/(\d\d)\s*([\d,.]+)\s*(億|万)G", seg):
        val = float(v.replace(",", ""))
        out[f"{y}-{mo}"] = round(val / 10000.0, 4) if unit == "万" else val
    return out


# Games with a separate CLOUD app on Japan's App Store that game-i also tracks. Its ranks almost
# never reach the top 200, so there is no daily shape to give a banner: only game-i's own monthly
# totals are kept (data/<tag>.json "cloud_app"), shown beside the main app's and never added in.
CLOUD_JP = {
    "zzz":  {"apid": "6748930656", "name": "ゼンレスゾーンゼロ・クラウド版", "released": "2026-02-04"},
    "lads": {"apid": "6747174029", "name": "恋と深空・クラウド版", "released": "2026-10-18"},
}

def cloud_app(tag):
    """{apid, name, released, monthly} for a game in CLOUD_JP, else None. A failed or empty fetch
    keeps the months already on disk."""
    c = CLOUD_JP.get(tag)
    if not c:
        return None
    try:
        old = (json.loads((DATA / f"{tag}.json").read_text(encoding="utf-8")).get("cloud_app") or {}).get("monthly") or {}
    except (OSError, ValueError):
        old = {}
    try:
        new = scrape_monthly(c["apid"])
    except Exception as e:
        print(f"[{tag}] cloud app monthly failed (non-fatal): {e}", file=sys.stderr)
        new = {}
    m = {**old, **new}
    return {**c, "monthly": dict(sorted(m.items()))} if m else None


# A wrong date typed into game-i's cloud page (its entries are password-protected, so only their
# author can correct them). The first banner's end was entered as the NEXT one's, so game-i halves
# every day of the next banner's run between the two: the next banner's published figure is one
# half and the other half sits in the first's. Undone only while the wrong end date is still there.
CLOUD_WRONG_END = {
    "zzz": [{"start": "2026-03-04", "wrong_end": "2026-04-15", "next": "2026-03-24"}],   # Aria / Nangong Yu
}


def _undo_wrong_end(tag, rows):
    for w in CLOUD_WRONG_END.get(tag, []):
        a = [r for r in rows if r["start"] == w["start"] and r["end"] == w["wrong_end"]]
        b = [r for r in rows if r["start"] == w["next"] and r["end"] <= w["wrong_end"]]
        if len(a) != 1 or len(b) != 1 or a[0].get("_unfigured") or b[0].get("_unfigured"):
            continue
        a, b = a[0], b[0]
        half = b["rev"]
        if not 0 < half < a["rev"]:
            continue
        for r, v in ((a, a["rev"] - half), (b, b["rev"] + half)):
            r["_gi"], r["rev"] = r["rev"], round(v, 4)
        print(f"[{tag}] cloud app: wrong end date undone, {a['name']} {a['_gi']} -> {a['rev']}, "
              f"{b['name']} {b['_gi']} -> {b['rev']}")


def _cloud_page(apid):
    """The cloud app's own ガチャ分析 page, or None while nobody has entered its banners: game-i then
    sends the same link to the empty entry form."""
    req = urllib.request.Request(BASE + f"?cmd=app_gacha&apid={apid}", headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        q = urllib.parse.unquote(urllib.parse.urlparse(r.geturl()).query).split("&")[0]
    return q if q.startswith("ガチャ分析/") else None


def cloud_banners(tag, banners):
    """Put game-i's own figure for the cloud app on each banner (rev_cloud, 億G), from the cloud
    app's ガチャ分析 page. A banner game-i has no cloud figure for gets none: nothing is estimated.
    If the page can't be read, the figures already on disk are kept."""
    c = CLOUD_JP.get(tag)
    if not c:
        return
    key = lambda b: _HEAD_STRIP.sub("", b["name"])
    day = lambda b: date.fromisoformat(b["start"])
    try:
        page, rows = _cloud_page(c["apid"]), []
        if page:
            for y in range(int(c["released"][:4]), _jst_now().year + 1):
                rows += parse_banners(fetch(page_url(page, y)), y)
            if not rows:
                raise ValueError("no banners read")
            _undo_wrong_end(tag, rows)
    except Exception as e:
        print(f"[{tag}] cloud app banners failed (non-fatal), keeping the stored figures: {e}", file=sys.stderr)
        try:
            old = json.loads((DATA / f"{tag}.json").read_text(encoding="utf-8"))["banners"]
        except (OSError, ValueError, KeyError):
            return
        had = {(b["start"], b["name"]): {k: b[k] for k in ("rev_cloud", "rev_cloud_gi") if k in b} for b in old}
        for b in banners:
            b.update(had.get((b["start"], b["name"]), {}))
        return
    n, spare = 0, []
    for r in rows:
        if r.get("_unfigured"):
            continue
        # the same banner: same name, opening within 10 days (people type these in by hand);
        # else the only one that opened that very day
        near = sorted((b for b in banners if key(b) == key(r) and abs((day(b) - day(r)).days) <= 10),
                      key=lambda b: abs((day(b) - day(r)).days))
        same = [b for b in banners if b["start"] == r["start"]]
        hit = near[0] if near else same[0] if len(same) == 1 else None
        if hit is None or "rev_cloud" in hit:
            spare.append(f"{r['start']} {r['name']}")
            continue
        hit["rev_cloud"] = r["rev"]
        if "_gi" in r:
            hit["rev_cloud_gi"] = r["_gi"]          # what game-i shows, before the correction
        n += 1
    print(f"[{tag}] cloud app: game-i figure on {n} banner(s)" + (f"; not matched: {spare}" if spare else ""))


def attach_rank_series(apid, banners, tag=None):
    """Per-banner daily iOS top-grossing rank across each run, stitched from the
    monthly feeds and aligned to the banner's start date (index 0 = start day).
    null on days below the trackable ~top 200. game-i only keeps the iOS daily
    series (its model is iOS-regressed; Android is a live snapshot only), so this
    is iOS-only.

    The series stops at *today* (JST), never at the scheduled end date — a banner
    still running has no data past today, and game-i occasionally carries stray
    future-dated rows we must not treat as real. `ongoing` marks a run scheduled
    to continue past today. Skips banners with no tracked day."""
    today = _jst_now().date()
    # A finished banner's rank series never changes, so reuse the one we already
    # computed last run and only fetch the network for new or still-running
    # banners. Essential now that we backfill full history — otherwise every daily
    # run would re-fetch years of month feeds.
    prev = {}
    if tag:
        pf = DATA / f"{tag}.json"
        if pf.exists():
            try:
                for ob in json.loads(pf.read_text(encoding="utf-8")).get("banners", []):
                    if ob.get("rank_series") and not ob.get("ongoing"):
                        prev[(ob["start"], ob["end"], ob["name"])] = ob["rank_series"]
            except Exception:
                pass
    hit = 0
    for b in banners:
        try:
            s, e = date.fromisoformat(b["start"]), date.fromisoformat(b["end"])
        except ValueError:
            continue
        b["ongoing"] = e > today
        cached = prev.get((b["start"], b["end"], b["name"]))
        # Trust the cache only for banners that ended before last year. game-i still
        # edits the recent window — adds reruns, backfills late rows — so always
        # re-fetch this year and the one before it; older history never changes.
        if cached is not None and not b["ongoing"] and e.year < today.year - 1:
            b["rank_series"] = cached
            hit += 1
            continue
        last = min(e, today)
        if last < s or (e - s).days > 400:                 # not started yet / glitchy range
            continue
        # merged (paused-and-resumed) runs carry their sub-periods; null the gap
        # days so revenue isn't attributed to days the banner wasn't actually up.
        pspans = [(date.fromisoformat(p0), date.fromisoformat(p1)) for p0, p1 in b["periods"]] if b.get("periods") else None
        series, d = [], s
        while d <= last:
            up = pspans is None or any(p0 <= d <= p1 for p0, p1 in pspans)
            series.append(month_ranks(apid, f"{d.year}/{d.month:02d}", False).get(d.day) if up else None)
            d += timedelta(days=1)
        if any(v is not None for v in series):
            b["rank_series"] = series
            hit += 1
    return hit


def scrape_game(tag, meta):
    meta["page"] = resolve_page(meta)
    meta.setdefault("jp", meta["page"].split("/", 1)[1] if "/" in meta["page"] else meta["page"])
    # game-i only *links* the last couple of years on the default page, but every
    # older year back to the game's launch is reachable at ?yyyy=YYYY. Walk back
    # from this year until a year has no banners (past the game's first year);
    # game-i's data itself starts in 2018, so that's the floor.
    # The year is JAPAN's, and every year is asked for by name: at midnight JST on 1 January the
    # default page switches to the new, still empty year (it cost all of 2026 on 2026-12-31 UTC).
    newest = _jst_now().year
    banners, y = [], newest
    while y >= 2018:
        rows = parse_banners(fetch(page_url(meta["page"], y)), y)
        if not rows and banners:
            break                       # gone past the game's first tracked year
        banners += rows
        y -= 1
        time.sleep(0.4)
    # de-dupe by (start,name) and sort chronologically
    seen, uniq = set(), []
    for b in sorted(banners, key=lambda x: (x["start"], x["name"])):
        key = (b["start"], b["name"])
        if key in seen:
            continue
        seen.add(key)
        uniq.append(b)
    uniq = merge_split_runs(uniq)                 # fold paused-and-resumed runs into one
    uniq = add_extra(tag, uniq)                   # reruns game-i only counts inside another banner
    ov = BANNER_OVERRIDES.get(tag, {})            # swap in committed splash art for chosen banners
    if ov:
        for b in uniq:
            if b.get("name") in ov:
                b["banner_img"] = ov[b["name"]]
    return fold_launch_reruns(mark_reruns(uniq, tag in CHRONO_GAMES, tag), tag)


# keep in step with face_icons.SHOW_FOLDED: games whose folded same-day rerun is shown by name
SHOW_FOLDED = {"endfield"}


def fold_launch_reruns(banners, tag=None):
    """A rerun that opens the SAME DAY as a new banner and ends inside it is folded into that
    banner, the way HSR/ZZZ list one as "A&B復刻": game-i gives Endfield's its own row and splits
    the period 50/50 (ケーちゃん + the Gilberta rerun, Nov 2026: 0.2134 each), so two rows with the
    same start would only ever show the same value and rank. The new banner takes the whole
    revenue; for games in face_icons.SHOW_FOLDED (Endfield) it is also named
    "ケーちゃん&ギルベルタ復刻" and face_icons.py adds the rerun character's name and icon. A rerun that opens on a different day (HSR's second-half reruns,
    Endfield's Tangtang rerun) keeps its own row and its own days."""
    out = []
    for r in banners:
        host = r.get("rerun") and next((n for n in banners if not n.get("rerun") and n is not r
                                        and n["start"] == r["start"] and r["end"] <= n["end"]), None)
        if host:
            host["rev"] = round((host.get("rev") or 0) + (r.get("rev") or 0), 4)
            if tag in SHOW_FOLDED:
                who = re.sub(r"^.*」", "", r["name"]).replace("復刻", "").strip() or r["name"]
                host["name"] += f"&{who}復刻"
            host.setdefault("folded", []).append(r["name"])
            continue
        out.append(r)
    return out


def lost_banners(tag, banners):
    """Why this fresh banner list must not replace the stored one, or "" when it may. A list only
    ever grows (a merge or a fold can take one or two away), so a big drop means the page was read
    wrong, and saving it would wipe those banners off the site."""
    p = DATA / f"{tag}.json"
    if not p.exists():
        return ""
    try:
        had = len(json.loads(p.read_text(encoding="utf-8"))["banners"])
    except Exception:
        return ""                         # unreadable file: anything fresh is better
    if not banners and had:
        return f"no banners read, {had} stored"
    return f"only {len(banners)} banners read, {had} stored" if had - len(banners) > max(2, had * 0.05) else ""


def main():
    # --index-only: rebuild data/index.json from the data files already on disk, scraping
    # nothing — used to settle a merge where the daily refresh and a local run both wrote it
    index_only = "--index-only" in sys.argv
    only = [] if index_only else ([a for a in sys.argv[1:] if not a.startswith("--")] or list(GAMES))
    DATA.mkdir(exist_ok=True)
    summary = []
    for tag in only:
        meta = GAMES[tag]
        try:
            banners = scrape_official(tag, meta) if meta.get("official") else scrape_game(tag, meta)
        except Exception as e:
            print(f"[{tag}] FAILED: {e}", file=sys.stderr)
            continue
        lost = lost_banners(tag, banners)
        if lost:
            print(f"[{tag}] FAILED: {lost} — keeping the previous data", file=sys.stderr)
            continue
        now = None
        try:
            now = scrape_now(meta["apid"])
        except Exception as e:
            print(f"[{tag}] now-status failed (non-fatal): {e}", file=sys.stderr)
        monthly = {}
        try:
            monthly = scrape_monthly(meta["apid"])
        except Exception as e:
            print(f"[{tag}] monthly failed (non-fatal): {e}", file=sys.stderr)
        try:
            got = attach_rank_series(meta["apid"], banners, tag)
            print(f"[{tag}] daily rank series on {got}/{len(banners)} banners")
        except Exception as e:
            print(f"[{tag}] rank-series failed (non-fatal): {e}", file=sys.stderr)
            if meta.get("official"):
                continue                     # its revenue is BUILT from those ranks: keep the old file
        if not meta.get("official") and any(b.get("_unfigured") for b in banners):
            try:
                n = simulate_unlisted(meta["apid"], banners, monthly)
                print(f"[{tag}] {n} banner(s) listed by game-i without a figure yet: simulated")
            except Exception as e:                # keep it listed at 0 rather than lose the refresh
                for b in banners:
                    if b.pop("_unfigured", False): b["simulated"] = True
                print(f"[{tag}] simulating unfigured banners failed (non-fatal): {e}", file=sys.stderr)
        if any(b.get("extra") for b in banners):
            try:
                figure_extra(meta["apid"], banners, monthly)
            except Exception as e:                # keep its row at 0 rather than lose the refresh
                print(f"[{tag}] figuring extra banners failed (non-fatal): {e}", file=sys.stderr)
        awaiting = False
        if meta.get("official"):
            # every figure of an official-source game is rebuilt from game-i's daily data, so a
            # failed / empty feed must not overwrite yesterday's numbers with zeros
            if not monthly and (DATA / f"{tag}.json").exists():
                print(f"[{tag}] FAILED: no monthly table from game-i — keeping the previous data", file=sys.stderr)
                continue
            if not monthly:
                # a game just added, that game-i hasn't logged a day of yet (Azur Promilia on its
                # launch day): list its banners with no revenue so it shows up; figures follow
                print(f"[{tag}] no game-i data yet (new game): banners listed without revenue")
                awaiting = True
                for i, b in enumerate(banners):
                    b["rev"] = b["rev_month"] = 0.0
                    b["rev_ym"], b["rev_month_ym"] = {}, {}
                    b["cum"], b["cumtot"] = i + 1, len(banners)
                    b["yrank"], b["ytot"] = 1 + sum(x["year"] == b["year"] for x in banners[:i]), sum(x["year"] == b["year"] for x in banners)
            else:
                try:
                    official_revenue(meta["apid"], banners, monthly)
                except Exception as e:
                    print(f"[{tag}] FAILED: {e} — keeping the previous data", file=sys.stderr)
                    continue
        cloud_banners(tag, banners)
        out = {
            "game": tag,
            "name": meta["name"],
            **({"awaiting_gamei": True} if awaiting else {}),
            "jp": meta["jp"],
            "unit": "億G",
            "source": meta["official"] if meta.get("official") else page_url(meta["page"]),
            # banner list from the official notices, figures rebuilt from game-i's daily data
            "banners_from": "official" if meta.get("official") else "game-i",
            "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "count": len(banners),
            "now": now,
            "monthly": monthly,
            **({"cloud_app": cl} if (cl := cloud_app(tag)) else {}),
            "banners": banners,
        }
        (DATA / f"{tag}.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
        total = round(sum(b["rev"] for b in banners), 1)
        print(f"[{tag}] {len(banners)} banners, total {total} 億G -> data/{tag}.json")
        summary.append({"game": tag, "name": meta["name"], "jp": meta["jp"], "count": len(banners),
                        "total_oku": total, "updated": out["updated"]})

    # Rebuild the index from what's on disk, preferring this run's fresh summary
    # and falling back to the already-committed data file for any game that failed
    # (e.g. a game-i timeout). A failed scrape must NEVER drop a game or, worst of
    # all, publish an empty index that breaks the site — so we keep the last-good
    # entry and only fail loudly if literally nothing usable exists.
    fresh = {s["game"]: s for s in summary}
    games = []
    for tag in GAMES:
        if tag in fresh:
            games.append(fresh[tag]); continue
        p = DATA / f"{tag}.json"
        if p.exists():
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                games.append({"game": tag, "name": d.get("name", tag), "jp": d.get("jp"), "count": len(d["banners"]),
                              "total_oku": round(sum(b["rev"] for b in d["banners"]), 1),
                              "updated": d["updated"]})
            except Exception as e:
                print(f"[{tag}] could not read existing data: {e}", file=sys.stderr)
    for g in games:
        g["icon"] = game_icon(g["game"])
    if not games:
        print("all scrapes failed and no existing data on disk — leaving index.json untouched", file=sys.stderr)
        sys.exit(1)
    (DATA / "index.json").write_text(json.dumps({"games": games}, ensure_ascii=False, indent=1), encoding="utf-8")
    kept = len(games) - len(fresh)
    print(f"wrote data/index.json with {len(games)} games ({len(fresh)} fresh, {kept} kept from disk)")
    if not fresh and not index_only:
        print("WARNING: every game failed to scrape this run (game-i unreachable?)", file=sys.stderr)
        sys.exit(1)   # fail the CI step so a total outage doesn't commit a no-op 'refresh'


if __name__ == "__main__":
    main()
