#!/usr/bin/env python3
"""
Translate banner labels to official English character names for the data-only
games. Results are cached per game in icons/names/<tag>.json so daily runs don't
re-query the wikis.

Two strategies:
  * Arknights   — committed JP->EN operator map from game data (exact, incl. alters).
  * Others      — search the game's Fandom wiki (JP name -> English page title),
                  which we verified is JP-searchable. Character names are pulled
                  from either the banner title or the `related` rate-up list.
"""
import json, re, sys, ssl, urllib.request, urllib.parse, urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
NAMES = ROOT / "icons" / "names"
AK_MAP = NAMES / "arknights_map.json"
AK_SRC = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData_YoStar/master/{}/gamedata/excel/character_table.json"
_CTX = ssl.create_default_context(); _CTX.check_hostname = False; _CTX.verify_mode = ssl.CERT_NONE

# Fandom-based games: wiki domain + how to pull JP character names from a banner
FANDOM = {
    "uma":         {"wiki": "umamusume.fandom.com", "extract": "uma"},
}


def _open(url):
    req = urllib.request.Request(url, headers={"User-Agent": "gacha-tracker"})
    try:
        return urllib.request.urlopen(req, timeout=30)
    except (ssl.SSLError, urllib.error.URLError) as e:
        if isinstance(e, ssl.SSLError) or isinstance(getattr(e, "reason", None), ssl.SSLError):
            return urllib.request.urlopen(req, timeout=30, context=_CTX)
        raise


def getj(url):
    return json.loads(_open(url).read().decode("utf-8", "replace"))


# ---- per-game name extraction (returns a list of JP character names) ----
def extract(kind, b):
    name, rel = b["name"], b.get("related", "")
    if kind == "amp":                       # GFL2: banner title is the doll(s)
        return [t.strip() for t in re.split(r"[&＆/／]", name) if t.strip()][:3]
    if kind == "ba":                        # Blue Archive: ★3「Name(skin)」
        out = []
        for m in re.findall(r"「([^」]+)」", rel):
            out.append(re.sub(r"[（(][^）)]*[）)]", "", m).strip())
        return out[:3]
    if kind == "uma":                       # Umamusume: ★3[skin]Name
        return [m.strip() for m in re.findall(r"\][^\[、,/]*?([一-龠ぁ-んァ-ヶー・]{2,})(?=[、,/\[]|$)", rel)][:3]
    if kind == "fgo":                       # FGO: comma-separated servants
        return [t.strip() for t in re.split(r"[,、\n]", rel) if t.strip() and "種類" not in t and "年へ" not in t][:3]
    return []


# franchise / event / system pages a fuzzy search returns when a name has no page
BLOCK = {"Fate", "OATH System", "Gacha", "Umamusume", "Blue Archive", "Arknights",
         "Girls' Frontline 2: Exilium", "Girls' Frontline", "Granblue Fantasy"}


def bad_title(t):
    low = t.lower()
    return (":" in t or " - " in t or t.endswith(")") or t in BLOCK
            or " by the " in low or low.startswith("list of")
            or "campaign" in low or "event" in low or "summon" in low
            or bool(re.search(r"\b(19|20)\d\d\b", t)))          # event pages with a year


def resolve(dom, jp, cache):
    if jp in cache:
        return cache[jp]
    en = ""
    try:
        url = (f"https://{dom}/api.php?action=query&list=search&srlimit=4&format=json"
               f"&srsearch={urllib.parse.quote(jp)}")
        for r in getj(url)["query"]["search"]:
            t = r["title"].split("/")[0].strip()   # drop subpages e.g. Oguri Cap/Real Life
            if bad_title(t):
                continue
            en = t
            break
    except Exception as e:
        print(f"  [{dom}] {jp}: {e}")
    cache[jp] = en
    return en


def translate_fandom(tag, cfg):
    dfile = DATA / f"{tag}.json"
    data = json.loads(dfile.read_text(encoding="utf-8"))
    cfile = NAMES / f"{tag}.json"
    cache = json.loads(cfile.read_text(encoding="utf-8")) if cfile.exists() else {}
    dom, hit = cfg["wiki"], 0
    for b in data["banners"]:
        agents = []
        for jp in extract(cfg["extract"], b):
            en = resolve(dom, jp, cache)
            if en and en not in agents:
                agents.append(en)
        b["agents"] = agents[:3]
        if agents:
            b["en"] = " & ".join(agents[:3]); hit += 1
        else:
            b.pop("en", None)
    NAMES.mkdir(parents=True, exist_ok=True)
    cfile.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")
    dfile.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[{tag}] translated {hit}/{len(data['banners'])} banners")


# ---- Arknights (game-data map) ----
def refresh_ak_map():
    ja, en = getj(AK_SRC.format("ja_JP")), getj(AK_SRC.format("en_US"))
    fresh = {v["name"]: en[cid]["name"] for cid, v in ja.items()
             if v.get("name") and en.get(cid, {}).get("name") and v.get("profession") not in ("TOKEN", "TRAP")}
    NAMES.mkdir(parents=True, exist_ok=True)
    m = json.loads(AK_MAP.read_text(encoding="utf-8")) if AK_MAP.exists() else {}   # merge, never drop
    added = [k for k in fresh if k not in m]
    m.update(fresh)
    AK_MAP.write_text(json.dumps(m, ensure_ascii=False, indent=0), encoding="utf-8")
    print(f"arknights map: {len(m)} operators (+{len(added)} new)")


def translate_arknights():
    dfile = DATA / "arknights.json"
    if not dfile.exists():
        return
    if not AK_MAP.exists():
        refresh_ak_map()
    m = json.loads(AK_MAP.read_text(encoding="utf-8"))
    data = json.loads(dfile.read_text(encoding="utf-8"))
    hit = 0
    for b in data["banners"]:
        # related uses two formats: "星6：Name" and "★6 Name" (space)
        ops = re.findall(r"(?:星6：|★6[ 　]+)([^\s★星（(、,]+)", b.get("related", ""))[:3]
        agents = [m[o] for o in ops if o in m]
        b["agents"] = agents[:3]
        if agents:
            b["en"] = " & ".join(agents[:3]); hit += 1
        else:
            b.pop("en", None)
    dfile.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[arknights] translated {hit}/{len(data['banners'])} banners")


_NAME_STRIP = re.compile(r"復刻|ピックアップ|初回|※.*|\d+|[（）()「」『』・･\s　]")
GENSHIN_MAP = NAMES / "genshin_map.json"
YATTA = "https://gi.yatta.moe/api/v2/{}/avatar"


def refresh_genshin_map():
    ja = getj(YATTA.format("jp"))["data"]["items"]
    en = getj(YATTA.format("en"))["data"]["items"]
    fresh = {ja[c]["name"]: en[c]["name"] for c in ja
             if c in en and ja[c].get("name") and en[c].get("name") and "旅人" not in ja[c]["name"]}
    NAMES.mkdir(parents=True, exist_ok=True)
    # Merge, never drop: yatta.moe is CDN-cached / eventually-consistent, so a
    # single fetch can transiently miss a brand-new character. Overwriting would
    # wipe names we already had (and undo them on the site) — so only add/update.
    m = json.loads(GENSHIN_MAP.read_text(encoding="utf-8")) if GENSHIN_MAP.exists() else {}
    added = [k for k in fresh if k not in m]
    m.update(fresh)
    GENSHIN_MAP.write_text(json.dumps(m, ensure_ascii=False, indent=0), encoding="utf-8")
    print(f"genshin map: {len(m)} characters (+{len(added)} new{': '+','.join(added) if added else ''})")


def translate_genshin():
    """Genshin banner names are the character(s). Enka (used by enrich_icons) lags on
    brand-new characters, so override names from a committed JP->EN map built from
    Project Amber (gi.yatta.moe), which is more current. Icons still come from Enka."""
    dfile, mfile = DATA / "genshin.json", NAMES / "genshin_map.json"
    if not dfile.exists() or not mfile.exists():
        return
    m = json.loads(mfile.read_text(encoding="utf-8"))
    data = json.loads(dfile.read_text(encoding="utf-8"))
    hit = 0
    for b in data["banners"]:
        agents = []
        for t in re.split(r"[&＆/／、,と]", b["name"]):   # と = Genshin's character "and"
            k = _NAME_STRIP.sub("", t).strip()
            if k in m and m[k] not in agents:
                agents.append(m[k])
        if agents:                       # prefer the more-current map; keep enrich's if none
            b["agents"] = agents[:3]; b["en"] = " & ".join(agents[:3]); hit += 1
    dfile.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[genshin] translated {hit}/{len(data['banners'])} banners")


def translate_endfield():
    """Endfield banner names are the operator; map JP->EN from a small committed map.
    (No reliable auto source: the EN wiki has no JP names and the game data is CN-only.)"""
    dfile, mfile = DATA / "endfield.json", NAMES / "endfield_map.json"
    if not dfile.exists() or not mfile.exists():
        return
    m = json.loads(mfile.read_text(encoding="utf-8"))
    data = json.loads(dfile.read_text(encoding="utf-8"))
    hit = 0
    for b in data["banners"]:
        # a rerun is titled 再現スカウト「#1」イヴォンヌ: the operator follows the reprise prefix
        name = re.sub(r"^再現スカウト「[^」]*」", "", b["name"])
        toks = [t.strip() for t in re.split(r"[&＆/／]", name) if t.strip()]
        agents = [m[t] for t in toks if t in m]
        b["agents"] = agents[:3]
        if agents:
            b["en"] = " & ".join(agents[:3]); hit += 1
        else:
            b.pop("en", None)
    dfile.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[endfield] translated {hit}/{len(data['banners'])} banners")


SP_API = "https://silverpalace.elementagames.com/server/index.php/home/news_list?lang={}&type=events&page={}&size=10"


def _sp_rows(lang):
    """Every 'events' notice of the Silver Palace news API (the server caps size at 10)."""
    rows, page, total = [], 1, 1
    while page <= total and page <= 20:
        with _open(SP_API.format(lang, page)) as r:
            d = json.loads(r.read().decode("utf-8")).get("data") or {}
        rows += d.get("list") or []
        total = int(d.get("total_page") or 1); page += 1
    return rows


def refresh_silverpalace_map():
    """JP->EN for Silver Palace's limited ★5 characters. Each limited character banner is one
    期間限定演目 notice in Japanese and one 'Limited-Time Repertoire' notice in English, posted
    at the same show_time; their desc names the character (限定★5キャラクター「X」 /
    limited 5-star character "X"). Weapon-type 'Monologue' banners are skipped. Names already
    in the map are kept, so a hand fix there wins."""
    mfile = NAMES / "silverpalace_map.json"
    m = json.loads(mfile.read_text(encoding="utf-8")) if mfile.exists() else {}
    try:
        jp = [r for r in _sp_rows("ja-jp") if "期間限定演目" in (r.get("title") or "")]
        en = [r for r in _sp_rows("en-us") if "Limited-Time Repertoire" in (r.get("title") or "")]
    except Exception as e:
        print(f"[silverpalace] news API unavailable (non-fatal): {e}")
        return m
    # Pair by show_time, but only when that moment has exactly one character notice on each
    # side: two banners posted together can't be told apart (the JP/EN ids differ), and a wrong
    # pair would stick in the map for good (setdefault), so those wait for a hand entry.
    by_t = {}
    for lang, rows in (("jp", jp), ("en", en)):
        for r in rows:
            by_t.setdefault(r.get("show_time"), {"jp": [], "en": []})[lang].append(r)
    for t, g in by_t.items():
        if len(g["jp"]) != 1 or len(g["en"]) != 1:
            if g["jp"] and g["en"]:
                print(f"[silverpalace] {len(g['jp'])} JP / {len(g['en'])} EN banner notices at {t}: "
                      f"not paired, add the names to {mfile.name} by hand")
            continue
        j = re.findall(r"限定★5キャラクター「([^」]+)」", g["jp"][0].get("desc") or "")
        k = re.findall(r'limited 5-star character "([^"]+)"', g["en"][0].get("desc") or "", re.I)
        if len(j) == len(k):
            for a, b in zip(j, k):
                m.setdefault(a, b)
    mfile.write_text(json.dumps(m, ensure_ascii=False, indent=0), encoding="utf-8")
    return m


_SP_STRIP = re.compile(r"復刻|ピックアップ|※.*|\d+|[（）()「」『』\s　]")


def translate_silverpalace():
    """Silver Palace banners are named after the limited ★5 character (game-i: シンデレラ)."""
    dfile = DATA / "silverpalace.json"
    if not dfile.exists():
        return
    m = refresh_silverpalace_map()
    data = json.loads(dfile.read_text(encoding="utf-8"))
    hit = 0
    for b in data["banners"]:
        # game-i writes a rerun as シンデレラ復刻 / （復刻） / 復刻2; ・ stays (it can be part of a name)
        toks = [_SP_STRIP.sub("", t) for t in re.split(r"[&＆/／、]", b["name"])]
        toks = [t for t in toks if t]
        agents = [m[t] for t in toks if t in m]
        if agents:
            b["agents"] = agents[:3]; b["en"] = " & ".join(agents[:3]); hit += 1
    dfile.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[silverpalace] translated {hit}/{len(data['banners'])} banners")


def main():
    if "--refresh" in sys.argv:
        refresh_genshin_map()
    translate_endfield()
    try:                     # a surprise in its news API must not stop the other games below
        translate_silverpalace()
    except Exception as e:
        print(f"[silverpalace] translation skipped (non-fatal): {e}")
    translate_genshin()
    for tag, cfg in FANDOM.items():
        if (DATA / f"{tag}.json").exists():
            translate_fandom(tag, cfg)


if __name__ == "__main__":
    main()
