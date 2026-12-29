#!/usr/bin/env python3
"""Build data/qimai.json — per-banner China-iPhone revenue from Qimai's daily figures.

Qimai gives one China-iPhone gross figure per GAME per day (USD, App Store, model
estimate). This attributes each day's game total to the banners running that day, split
in proportion to game-i's reconstructed daily revenue for each (equal split if none of
the running banners is on game-i's JP chart that day; 100% to a solo banner). So Qimai
sets the daily dollar LEVEL and game-i's daily shape sets the SPLIT between co-runners.

Output per game:
  monthly[ym] = {qtot, attr, base}   # full Qimai month, attributed-to-banners, share denom
  banners[idx] = {total, monthly{ym:rev}, start, daily:[...]}  # idx = banner array index (=_i)
    daily[j] = attributed Qimai revenue on the banner's day j (start + j), aligned to its
               rank_series, so the modal can draw a real day-by-day build-up.

A game with a separate CLOUD app on China's App Store (data/qimai_daily/<tag>-cloud.json) also
gets games[tag].cloud = {name, released, first, last, monthly, banners}: that app's own revenue,
split among the banners by the same rules. It is never mixed into the figures above; the site
adds the two when the viewer turns "Cloud app" on.

Source daily files: data/qimai_daily/<tag>.json  ({first, daily[]}), one per game.
Run from the gacha-tracker repo root (or anywhere — paths are absolute below).
"""
import json, io, math, datetime, collections, os, sys

GT   = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # gacha-tracker/
DAILY = os.path.join(GT, "data", "qimai_daily")                      # raw game-total daily lives here
# every game that has BOTH a raw-daily file and a banner file, sorted for stable output
GAMES = sorted(t[:-5] for t in os.listdir(DAILY)
               if t.endswith(".json") and os.path.exists(os.path.join(GT, "data", t)))

# Days the CHINA server runs AHEAD of the global/JP server, per game. game-i tracks the
# global (Japan) banner calendar, but some games run China on an offset schedule, so a
# banner's China revenue lands on DIFFERENT calendar dates than its game-i (global) window.
# We shift each banner's China attribution window back by this many days so the China
# dollars land on the banner's ACTUAL China run, not its global one. 0 = servers in sync
# (HoYo games update every server in one maintenance, so no offset).
#   NTE (异环): CN and global run a deliberate, consistent 6-day offset, CN first
#   (CN launched Apr 23 vs global Apr 29; v1.3 CN Aug 13 vs global Aug 19). Verified 2026-09.
CN_LEAD = {"nte": 6}

# A game whose China edition ran its OWN banner order for a while — not a constant offset, so
# CN_LEAD can't describe it. Before `sync`, each China day goes to the banner of the character
# China was actually running (matched to the site's banner by headliner name, folded like the
# global list: the permanent-pool rate-ups China ran alongside are not banners); from `sync`
# on, China follows the global calendar (lead 0). Global banners that never ran in China
# before `sync` get no China revenue. Source: the CN edition's official TapTap feed
# (taptap.cn/app/759688, 营救概率提升 notices).
#   CZN (卡厄思梦境, CN by Tencent, launched 2026-05-28): opened with 绯/Fei EARLY (global
#   7/08), then 海德玛丽/Heidemarie (global 4/29), 泰妮布里雅/Tenebria (global 6/17), and from
#   7/29 (希露德/Hilde) runs the same banners on the same dates as global.
CN_SCHEDULE = {
    "czn": {"sync": "2026-07-29", "runs": [
        ("フェイ",       "2026-05-28", "2026-06-16"),
        ("ハイデマリ",   "2026-06-17", "2026-07-07"),
        ("テネブレア",   "2026-07-08", "2026-07-28"),
    ]},
}

# the cloud apps: name and release date on China's App Store
CLOUD_APPS = {
    "genshin":  ("云·原神", "2022-01-09"),       "hsr":   ("云·星穹铁道", "2024-05-07"),
    "zzz":      ("云·绝区零", "2024-12-19"),     "wuwa":  ("云·鸣潮", "2025-02-12"),
    "endfield": ("云·终末地", "2026-07-15"),     "nte":   ("云·异环", "2026-05-27"),
    "lads":     ("云·恋与深空", "2025-12-26"),   "azurp": ("云·蓝色星原：旅谣", "2026-11-25"),
}

RANK_VAL = [[1,5.90],[2,3.47],[3,3.03],[4,2.61],[5,2.03],[10,.9034],[50,.2584],[100,.1640],[200,.10]]
def rankValue(r):
    if r is None: return 0.0
    if r <= RANK_VAL[0][0]: return RANK_VAL[0][1]
    if r >= 200: return RANK_VAL[-1][1]
    for i in range(len(RANK_VAL)-1):
        r0,v0 = RANK_VAL[i]; r1,v1 = RANK_VAL[i+1]
        if r0 <= r <= r1:
            t = (math.log(r)-math.log(r0))/(math.log(r1)-math.log(r0))
            return math.exp(math.log(v0)+t*(math.log(v1)-math.log(v0)))
    return 0.0
def ym(d): return d.strftime("%Y-%m")

HOLE_RATIO = 4      # neighbours further apart than this = a ramp (launch/maintenance), not a hole
HOLE_FLOOR = 2000   # a real day for these games is never this low mid-run; below it + a 10x
                    # drop from both neighbours means Qimai failed to model that day
def fill_holes(daily):
    """Qimai sometimes returns a near-zero estimate for a day it failed to model (e.g. $5
    sitting between $17K and $11K). Replace an INTERIOR day with its two neighbours' average
    only when it is BOTH under 10% of that average AND absolutely tiny (< HOLE_FLOOR) — so a
    genuine low day that just happens to sit between two launch spikes (tens of thousands, not
    a hole) is left alone. Applied at BUILD time only: the raw daily files keep Qimai's original
    values, and a later rebuild picks up the real figure if Qimai fixes it.
    The two neighbours must also be ALIKE (within HOLE_RATIO of each other): a hole sits inside a
    flat stretch. A near-zero day next to a launch jump is a real one — the game was down for its
    update (Endfield 2026-10-15: $6.5K, $3, $748K — off the chart through maintenance), and
    averaging it invented a $377K day that was then split between the outgoing and new banner."""
    out = daily[:]
    for i in range(1, len(daily)-1):
        a, b = daily[i-1], daily[i+1]
        if a > 0 and b > 0 and max(a, b) <= HOLE_RATIO*min(a, b)                 and daily[i] < HOLE_FLOOR and daily[i] < 0.10*(a+b)/2:
            out[i] = round((a+b)/2)
    return out

def load_qimai(tag):
    r = json.load(io.open(os.path.join(DAILY, f"{tag}.json"), encoding="utf-8"))
    d0 = datetime.date.fromisoformat(r["first"])
    daily = fill_holes([(v or 0) for v in r["daily"]])
    return {d0+datetime.timedelta(days=i): v for i,v in enumerate(daily)}

out = {"meta": {"source":"qimai pred/revenue","currency":"USD","country":"cn","device":"iphone",
       "note":"Per-banner China-iPhone revenue. Each day's Qimai game total is split among that "
              "day's running banners in proportion to game-i's reconstructed daily revenue "
              "(equal if none charted in JP). monthly[ym]={qtot,attr,base}; banners[idx]="
              "{total,monthly,start,daily[] aligned to the banner's rank_series days}.",
       # the latest China day Qimai has been read for (China calendar). The site's "updated"
       # stamp uses this: game-i's own stamp runs a day ahead (JST, scraped after midnight there)
       "last": max((json.load(io.open(os.path.join(DAILY, f"{t}.json"), encoding="utf-8")).get("last") or "")
                   for t in GAMES) or None},
       "games": {}}

def attribute(tag, q, cloud=False):
    """One app's daily China revenue `q` ({date: $}) split among the game's banners. Called for the
    game's main app and again for its cloud app, whose launch spikes are smaller: the noise floors
    of the two reattribution steps are scaled down for it."""
    BASE_MIN, EXCESS_MIN = (100, 2500) if cloud else (1000, 25000)
    data = json.load(io.open(f"{GT}/data/{tag}.json", encoding="utf-8"))
    banners = [b for b in data["banners"] if not b.get("_synthetic")]
    lead = CN_LEAD.get(tag, 0)   # China server runs this many days ahead of global
    sched = CN_SCHEDULE.get(tag)
    sync = datetime.date.fromisoformat(sched["sync"]) if sched else None
    binfo = []
    # A day two banners share carries ONE rank (game-i charts the game, not the banner), and
    # game-i splits that day between them by its ガチャ売上分析 rule: evenly, a banner's first
    # day x1.8 and its last x0.2 (scrape.py official_revenue; app.js giDayShare). The daily
    # shape uses this banner's share of each day, so its game-i total isn't piled onto days it
    # only half had.
    D10 = lambda x: datetime.date.fromisoformat(x[:10])
    spans = [([(D10(p[0]), D10(p[1])) for p in b["periods"]] if b.get("periods") else [(D10(b["start"]), D10(b["end"]))],
              D10(b["start"]), D10(b["end"])) for b in banners]
    def day_w(sp, d):
        _, s0, e0 = sp
        return 1.8 if d == s0 and s0 != e0 else (0.2 if d == e0 else 1.0)
    def on(sp, d): return any(a <= d <= z for a, z in sp[0])
    def share(k, d):
        if not on(spans[k], d): return 0.0
        den = sum(day_w(sp, d) for sp in spans if on(sp, d))
        return day_w(spans[k], d) / den if den > 0 else 1.0
    for idx,b in enumerate(banners):
        s = b.get("rank_series") or []
        start = datetime.date.fromisoformat(b["start"][:10])
        raw = [rankValue(x) * share(idx, start + datetime.timedelta(days=i)) for i, x in enumerate(s)]; tot = sum(raw) or 0
        rev = b.get("rev") or 0
        gid = [(rev*rw/tot) if tot>0 else 0.0 for rw in raw]   # game-i reconstructed daily
        # China-ahead games (lead>0): an ONGOING banner's China run is already `lead` days
        # further along than game-i's global rank_series reaches (game-i only has up to today's
        # global date). Let the ongoing banner claim those extra China days too, or its build-up
        # stalls `lead` days behind the calendar. Extra days get no game-i weight (they split
        # equally, i.e. 100% to a solo ongoing banner). Past banners have a complete series.
        run_days = (datetime.date.fromisoformat(b["end"][:10]) - start).days + 1
        # Same-day handover: when another banner STARTS on this one's end date, that China day is
        # the newcomer's launch day, not this banner's last one, so it is left off here (the
        # site's China rank run drops it too — see cnRunEnd in app.js). Japan keeps it: game-i's
        # midnight-JST reading that day still belongs to the outgoing banner.
        if any(o is not b and o["start"][:10] == b["end"][:10] and o["start"][:10] > b["start"][:10]
               for o in banners):
            run_days -= 1
        n = min(len(s), run_days)
        if not s:
            # never in Japan's top 200, so game-i has no daily shape for it — but it still ran,
            # and China may well have been spending on it: give it its run days (through
            # today) with no game-i weight, so it takes an equal share of each China day
            n = max(0, min(run_days, (datetime.date.today() - start).days + 1))
            gid = [0.0] * n
        ext = min(lead, max(0, run_days - n)) if b.get("ongoing") else 0
        bi = {"idx":idx, "start":start, "cn0":start - datetime.timedelta(days=lead),
              "len":n, "gid":gid, "ext":ext}
        if sched and start < sync:
            bi["len"] = bi["ext"] = 0        # before China caught up: only CN_SCHEDULE runs count
        binfo.append(bi)
    if sched:
        for head, a, z in sched["runs"]:
            a, z = datetime.date.fromisoformat(a), datetime.date.fromisoformat(z)
            cands = [bi for bi in binfo if banners[bi["idx"]]["name"].split("&")[0].split("・")[0] == head]
            if not cands:
                print(f"{tag}: CN_SCHEDULE {head} matches no banner", file=sys.stderr); continue
            # the character's debut banner (a rerun, if any, is a separate global run)
            bi = min(cands, key=lambda x: (banners[x["idx"]].get("rerun", False), x["start"]))
            days = (z - a).days + 1
            bi.update({"cn0": a, "len": days, "ext": 0, "gid": [1.0] * days, "sched": True})
    bmonthly = collections.defaultdict(lambda: collections.defaultdict(float))
    btotal   = collections.defaultdict(float)
    bdaily   = collections.defaultdict(dict)   # idx -> {j: value}
    gm = collections.defaultdict(lambda: {"qtot":0.0, "attr":0.0})
    for d,inc in q.items():
        # MONTHLY buckets use the GLOBAL-equivalent month (China date + lead) so the
        # by-Month view — which lists banners by their game-i/global month — stays complete
        # and consistent: a banner's China revenue lands in the same month its global run
        # is shown under, so the column sums to 100% instead of orphaning revenue whose CN
        # month differs from its global month. The DAILY series (below) stays on true China
        # dates for the banner modal; only the month rollup is re-aligned.
        gmo = ym(d + datetime.timedelta(days=lead))
        run = []
        for bi in binfo:
            # China date d maps to run-day j of the banner's CHINA window (cn0: its global start
            # shifted back by `lead`, or its CN_SCHEDULE start). gid (game-i's daily shape) is
            # indexed by run-day, not calendar, so it stays valid under the shift.
            j = (d - bi["cn0"]).days
            if 0 <= j < bi["len"] + bi["ext"]:
                # a day outside the banner's `periods` (paused, or counted inside another banner:
                # scrape.py EXTRA_BANNERS) isn't its day, so it takes no equal share of it either
                if banners[bi["idx"]].get("periods") and not on(spans[bi["idx"]], bi["start"] + datetime.timedelta(days=j)):
                    continue
                w = bi["gid"][j] if j < bi["len"] else 0.0   # ahead-tail days have no game-i weight
                run.append((bi["idx"], j, w))
        # a CN_SCHEDULE day is filed under the GLOBAL month of the banner it goes to (that
        # banner's run-day j on the global calendar), as CN_LEAD files NTE's — so the by-Month
        # view lists it with the banner's game-i month and the column still sums
        sch = [r for r in run if next(b for b in binfo if b["idx"] == r[0]).get("sched")]
        if sch:
            b0 = next(b for b in binfo if b["idx"] == sch[0][0])
            gmo = ym(b0["start"] + datetime.timedelta(days=sch[0][1]))
        gm[gmo]["qtot"] += inc
        if inc <= 0: continue
        if not run: continue
        wsum = sum(w for _,_,w in run)
        for idx,j,w in run:
            a = inc*w/wsum if wsum>0 else inc/len(run)
            bmonthly[idx][gmo] += a; btotal[idx] += a
            bdaily[idx][j] = bdaily[idx].get(j,0.0) + a
        gm[gmo]["attr"] += inc

    # ---- handoff-day reattribution -------------------------------------------------------
    # A new banner's China launch spikes revenue on the day BEFORE game-i lists its start
    # (game-i logs the first FULL day), so that launch money lands on the OUTGOING banner's
    # last day — e.g. ZZZ Norma's last day read $319K (16x her ~$27K trend, 41% of her whole
    # total) but it was Remielle's launch. Keep the outgoing banner at its own end-of-run
    # TREND (a rising end-of-banner bump is normal) and move only the excess to the incoming
    # banner. Fires only on a clean handoff (next banner starts the very next day) with a
    # genuine spike, so an ordinary end boost is left untouched.
    def handoff_baseline(tail):                    # tail = up to 4 real days before the spike
        pos = [t for t in tail if t > BASE_MIN][-4:]
        if len(pos) < 3: return None               # not enough history to trust a trend
        med = sorted(pos)[len(pos)//2]
        n = len(pos); mx = (n-1)/2.0; my = sum(pos)/n
        den = sum((i-mx)**2 for i in range(n)) or 1
        slope = sum((i-mx)*(pos[i]-my) for i in range(n))/den
        pred = my + slope*(n-mx)                    # extrapolate one day (captures the end boost)
        return min(max(pred, pos[-1]), 2*med)      # allow a rising end, never below it, cap 2x median
    for bi in binfo:
        idx = bi["idx"]; nxt = idx+1
        if nxt >= len(banners) or idx not in btotal or nxt not in btotal: continue
        end    = datetime.date.fromisoformat(banners[idx]["end"][:10])
        nstart = datetime.date.fromisoformat(banners[nxt]["start"][:10])
        if (nstart - end).days != 1: continue                  # not a clean 1-day handoff
        L = bi["len"]; spike = bdaily[idx].get(L-1, 0.0)
        base = handoff_baseline([bdaily[idx].get(L-1-k, 0.0) for k in range(4,0,-1)])
        if not base or spike < 3*base: continue                # gate: real launch-sized spike only
        excess = spike - base
        if excess < EXCESS_MIN: continue                            # skip noise
        gmo = ym(bi["start"] + datetime.timedelta(days=L-1))   # global month of the spike day
        bdaily[idx][L-1] -= excess; btotal[idx] -= excess; bmonthly[idx][gmo] -= excess
        bdaily[nxt][0] = bdaily[nxt].get(0,0.0) + excess       # lump into the incoming's day 1
        btotal[nxt] += excess; bmonthly[nxt][gmo] += excess    # keep it in the same (real) month

    # ---- mid-run launch reattribution -----------------------------------------------------
    # When a banner opens in the MIDDLE of another's run (Endfield's Minho, 11/5, inside the
    # Tangtang rerun scout), the split above follows game-i's reconstructed daily revenue, and
    # game-i shares those days out evenly (both banners read the game's one rank, #64) -- so the
    # rerun would keep about half of Minho's launch money. That money is the launch's. Instead
    # the running banner keeps its own pre-launch TREND (the handoff baseline) and the newcomer
    # gets the rest of each shared day. Banners that start together are untouched.
    moved_total = 0.0
    midrun = collections.defaultdict(list)      # idx -> [{inc, new, base, moved}] for the site's note
    for nb in binfo:
        n_idx = nb["idx"]
        if n_idx not in btotal: continue
        for ib in binfo:
            i_idx = ib["idx"]
            if i_idx == n_idx or i_idx not in btotal: continue
            off = (nb["cn0"] - ib["cn0"]).days          # newcomer's start, as the incumbent's run-day
            if off < 2 or off >= ib["len"]: continue     # must open after the incumbent, inside its run
            base = handoff_baseline([bdaily[i_idx].get(off-k, 0.0) for k in range(4,0,-1)])
            rec = {"inc": i_idx, "new": n_idx, "base": round(base) if base else None, "moved": 0}
            midrun[i_idx].append(rec); midrun[n_idx].append(rec)
            if not base: continue                        # no pre-launch history to keep it at
            for j in range(off, ib["len"]):
                jn = j - off
                if jn >= nb["len"] + nb["ext"]: break
                have = bdaily[i_idx].get(j, 0.0)
                move = have - min(have, base)
                if move <= 0: continue
                gmo = ym(ib["cn0"] + datetime.timedelta(days=j+lead))
                bdaily[i_idx][j] -= move; btotal[i_idx] -= move; bmonthly[i_idx][gmo] -= move
                bdaily[n_idx][jn] = bdaily[n_idx].get(jn, 0.0) + move
                btotal[n_idx] += move; bmonthly[n_idx][gmo] += move
                moved_total += move; rec["moved"] += round(move)
    if moved_total: print(f"{tag}{' cloud' if cloud else ''}: mid-run launches: moved ${moved_total:,.0f} from running banners to the newcomers", file=sys.stderr)

    monthly = {}
    for m,v in gm.items():
        qt,at = round(v["qtot"]), round(v["attr"])
        monthly[m] = {"qtot":qt, "attr":at, "base": qt if (qt>0 and (qt-at)/qt>=0.08) else at}
    bans = {}
    for bi in binfo:
        idx = bi["idx"]
        if idx not in btotal: continue
        mo = {k:round(x) for k,x in bmonthly[idx].items() if round(x) > 0}
        daily = [round(bdaily[idx].get(j,0.0)) for j in range(bi["len"] + bi["ext"])]
        # start = the banner's CHINA run start (global start shifted back by `lead`), so the
        # daily[] series and its labels line up with when the banner actually ran in China.
        cn_start = bi["cn0"]
        bans[str(idx)] = {"total":round(btotal[idx]), "start":cn_start.isoformat(),
                          "monthly":mo, "daily":daily,
                          # a banner opened mid-run: what the step above did (none moved = the
                          # running banner's even share never went over its pre-launch level)
                          **({"midrun": midrun[idx]} if midrun.get(idx) else {})}
    # first/last China date Qimai actually has data for, so the site can label a banner day
    # that game-i's (global) calendar reaches but Qimai hasn't posted yet as "no data yet"
    # rather than a real ¥0 / below-#200 day.
    cov = sorted(q)
    life = round(sum(q.values())); attr = round(sum(btotal.values()))
    print(f"{tag}{' cloud' if cloud else ''}: lifetime ${life:,} | {len(bans)} banners ${attr:,} ({100*attr/max(life,1):.1f}%) | "
          f"daily points {sum(len(v['daily']) for v in bans.values())}")
    return {"cn_lead": lead,
                         **({"cn_schedule": {"sync": sched["sync"], "runs": [list(r) for r in sched["runs"]]}} if sched else {}),
                         "first": cov[0].isoformat() if cov else None,
                         "last":  cov[-1].isoformat() if cov else None,
                         "monthly": dict(sorted(monthly.items())), "banners": bans}

for tag in GAMES:
    out["games"][tag] = attribute(tag, load_qimai(tag))
    if tag in CLOUD_APPS and os.path.exists(os.path.join(DAILY, f"{tag}-cloud.json")):
        c = attribute(tag, load_qimai(f"{tag}-cloud"), cloud=True)
        name, released = CLOUD_APPS[tag]
        out["games"][tag]["cloud"] = {"name": name, "released": released,
            **{k: c[k] for k in ("first", "last", "monthly", "banners")}}

path = f"{GT}/data/qimai.json"
json.dump(out, io.open(path,"w",encoding="utf-8"), ensure_ascii=False, separators=(",",":"))
print("wrote", path, os.path.getsize(path), "bytes")
