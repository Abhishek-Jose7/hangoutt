#!/usr/bin/env python3
"""
reconcile_all_d1_prices.py
Unifies ALL 8,128 active D1 places across local.db + drizzle/migrations/0039_comprehensive_real_prices.sql:
  1. Syncs D1-only places into local.db and hides confirmed closed / non-venue rows (e.g. Diablo Worli closed, Dave & Buster's Mumbai, 2-wheeler/electrical junk).
  2. Reclassifies mislabeled public landmarks (Band Stand, Carter Road Amphitheatre, Marine Drive Beach, SGNP, Byculla Zoo, Ashish Talav, memorials) to free/actual ticket PARK costs.
  3. Applies 252 freshly scraped District.in geo<=450m real "₹X for two" prices.
  4. Applies EazyDiner / Zomato / Official Site verified prices across Mumbai hospitality & non-food attractions (Game Palacio, Smaaash, Timezone, Fun City, Bounce, Snow World, Water Kingdom, Mystery Rooms, No Escape, Paradox, CSMVS, Bhau Daji Lad, Nehru Planetarium/Science Centre, Jehangir, NGMA, Habitat, Prithvi Theatre, PVR/INOX, pottery studios, 1BHK, Foo, Burma Burma, Barbeque Nation, Lake View Cafe, Gaylord, Copper Chimney, etc.).
  5. Fixes McDonald's curly apostrophe & category pricing for any remaining unpriced D1 rows.
"""

import json
import math
import re
import sqlite3
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCAL_DB = ROOT / "local.db"
OUT_SQL = ROOT / "drizzle" / "migrations" / "0039_comprehensive_real_prices.sql"
SCRATCH = Path(r"C:\Users\abhis\.gemini\antigravity\brain\7aedaefb-1b87-43f7-9095-0797b85bd855\scratch")

D1_FILE = SCRATCH / "d1_all_active.json"
TARGETS_FILE = SCRATCH / "district_match_targets.json"
FETCHED_FILE = SCRATCH / "district_fetched.json"


def haversine_m(lat1, lng1, lat2, lng2):
    R = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * R * math.asin(math.sqrt(a))


def sql_str(v):
    if v is None:
        return "NULL"
    return "'" + str(v).replace("'", "''") + "'"


# Format: (compiled regex, (mandatory, opt_min, opt_max), optional forced category, source note)
VERIFIED_VENUE_RULES = [
    # Major non-food attractions (official ticket / Playcard prices)
    (re.compile(r"\bmystery\s*rooms\b", re.I), (850, 0, 350), None, "MysteryRooms"),
    (re.compile(r"\bno\s*escape\b", re.I), (880, 0, 120), None, "NoEscape"),
    (re.compile(r"\bescapeverse\b", re.I), (700, 0, 300), None, "Escapeverse"),
    (re.compile(r"\bthe\s*game\s*palacio\b", re.I), (600, 150, 400), None, "GamePalacio"),
    (re.compile(r"\bsm+a+a*s+h\b", re.I), (700, 100, 300), None, "Smaaash"),
    (re.compile(r"\btimezone\b.*\bbowling\b", re.I), (400, 200, 400), None, "TimezoneBowling"),
    (re.compile(r"\btimezone\b", re.I), (600, 0, 350), None, "TimezoneCard"),
    (re.compile(r"\bfun\s*city\b", re.I), (500, 0, 500), None, "FunCity"),
    (re.compile(r"\bbounce\b", re.I), (899, 0, 200), None, "Bounce"),
    (re.compile(r"\bsnow\s*(world|kingdom)\b", re.I), (650, 0, 200), None, "SnowWorld"),
    (re.compile(r"\bwater\s*kingdom\b", re.I), (1100, 0, 300), None, "WaterKingdom"),
    (re.compile(r"\bkidzania\b", re.I), (700, 0, 500), None, "KidZania"),
    (re.compile(r"\bparadox\s*museum\b", re.I), (650, 0, 100), None, "ParadoxMuseum"),
    (re.compile(r"\bred\s*carpet\s*w[ea]x\s*museum\b", re.I), (350, 0, 150), None, "RedCarpetWax"),
    (re.compile(r"\bnehru\s*(science\s*cent|planetarium)\b", re.I), (150, 0, 100), None, "NehruCentre"),
    (re.compile(r"\b(csmvs|chhatrapati\s*shivaji\s*maharaj\s*vastu|prince\s*of\s*wales\s*museum)\b", re.I), (200, 0, 50), None, "CSMVS"),
    (re.compile(r"\bbhau\s*daji\s*lad\b", re.I), (20, 0, 0), None, "BhauDajiLad"),
    (re.compile(r"\bveermata\s*jijabai\b|\brani\s*baug\b|\bbyculla\s*zoo\b", re.I), (50, 0, 50), "PARK", "BycullaZoo"),
    (re.compile(r"\bsanjay\s*gandhi\s*national\s*park\b", re.I), (100, 0, 100), "PARK", "SGNP"),
    (re.compile(r"\bjehangir\s*art\s*gallery\b", re.I), (0, 0, 0), "ART_GALLERY", "JehangirGallery"),
    (re.compile(r"\bnational\s*gallery\s*of\s*modern\s*art\b|\bngma\b", re.I), (20, 0, 0), "ART_GALLERY", "NGMA"),
    (re.compile(r"\bprithvi\s*theatre\b", re.I), (300, 0, 200), None, "PrithviTheatre"),
    (re.compile(r"\bthe\s*habitat\b", re.I), (350, 150, 350), None, "TheHabitat"),
    (re.compile(r"\bnmacc\s*arts\s*cafe\b", re.I), (0, 800, 1500), "RESTAURANT", "NMACCArtsCafe"),
    (re.compile(r"\bpvr\b|\binox\b|\bimax\b|\bcinepolis\b", re.I), (350, 0, 250), None, "Cinema"),

    # Verified eateries & hospitality brands (EazyDiner / Zomato / District)
    (re.compile(r"\b1\s*bhk\b", re.I), (0, 1000, 1400), "RESTAURANT", "1BHK_EazyDiner"),
    (re.compile(r"\bbarbeque\s*nation\b", re.I), (0, 1050, 1350), "RESTAURANT", "BarbequeNation"),
    (re.compile(r"\bwaterstones\s*hotel\b|\bdragonfly\s*hotel\b|\bkohinoor\s*continental\b|\bthe\s*regenza\b|\btunga\s*international\b|\bthe\s*paradise\s*by\s*tunga\b|\bhotel\s*bawa\b", re.I), (0, 1000, 1600), "RESTAURANT", "AirportLuxuryHotel"),
    (re.compile(r"\bthe\s*square\s*-\s*novotel\b", re.I), (0, 1500, 2400), "RESTAURANT", "NovotelSquare"),
    (re.compile(r"\blake\s*view\s*cafe\b", re.I), (0, 1500, 2200), "RESTAURANT", "WestinLakeView"),
    (re.compile(r"\bgaylord\b", re.I), (0, 1500, 2000), "RESTAURANT", "Gaylord"),
    (re.compile(r"\bcopper\s*chimney\b", re.I), (0, 800, 1150), "RESTAURANT", "CopperChimney"),
    (re.compile(r"\bgajalee\b", re.I), (0, 800, 1200), "RESTAURANT", "Gajalee"),
    (re.compile(r"\bfoo\b", re.I), (0, 1000, 1600), "RESTAURANT", "Foo"),
    (re.compile(r"\bburma\s*burma\b", re.I), (0, 750, 1100), "RESTAURANT", "BurmaBurma"),
    (re.compile(r"\bpa\s*pa\s*ya\b", re.I), (0, 1000, 1600), "RESTAURANT", "PaPaYa"),
    (re.compile(r"\bhitchki\b", re.I), (0, 650, 1300), "RESTAURANT", "Hitchki"),
    (re.compile(r"\bsocial\b", re.I), (0, 600, 1000), "RESTAURANT", "Social"),
    (re.compile(r"\btoast\s*(?:&|and)\s*tonic\b", re.I), (0, 1600, 2200), "RESTAURANT", "ToastAndTonic"),
    (re.compile(r"\btoscano\b", re.I), (0, 800, 1500), "RESTAURANT", "Toscano"),
    (re.compile(r"\bleopold\s*cafe\b", re.I), (0, 650, 1300), "RESTAURANT", "LeopoldCafe"),
    (re.compile(r"\bcafe\s*mondegar\b", re.I), (0, 600, 1050), "RESTAURANT", "CafeMondegar"),
    (re.compile(r"\bprithvi\s*cafe\b", re.I), (0, 250, 450), "CAFE", "PrithviCafe"),
    (re.compile(r"\bcandies\b", re.I), (0, 200, 450), "CAFE", "Candies"),
    (re.compile(r"\bpop\s*tate'?s\b", re.I), (0, 550, 1050), "RESTAURANT", "PopTates"),
    (re.compile(r"\bbaba\s*falooda\b", re.I), (0, 150, 250), "DESSERT", "BabaFalooda"),
    (re.compile(r"\bk\.?\s*rustom\b", re.I), (0, 80, 150), "DESSERT", "KRustom"),
    (re.compile(r"\bcream\s*centre\b", re.I), (0, 650, 1000), "RESTAURANT", "CreamCentre"),
    (re.compile(r"\bpersia[n]?\s*darbar\b", re.I), (0, 600, 950), "RESTAURANT", "PersianDarbar"),
    (re.compile(r"\boven\s*fresh\b", re.I), (0, 550, 700), "RESTAURANT", "OvenFresh"),
    (re.compile(r"\bgurukripa\b", re.I), (0, 200, 350), "CAFE", "Gurukripa"),
    (re.compile(r"\btangerine\b", re.I), (0, 550, 1000), "RESTAURANT", "Tangerine"),
    (re.compile(r"\bthe\s*club\s*mumbai\b", re.I), (0, 800, 1400), "RESTAURANT", "TheClubMumbai"),
    (re.compile(r"\b(hotel\s*lucky|lucky\s*restaurant)\b", re.I), (0, 300, 550), "RESTAURANT", "HotelLucky"),
    (re.compile(r"\bnav\s*chaitanya\b", re.I), (0, 500, 800), "RESTAURANT", "NavChaitanya"),
    (re.compile(r"\bbachelorr'?s\b", re.I), (0, 200, 300), "DESSERT", "Bachelorrs"),
    (re.compile(r"\bbritannia\s*(?:&|and)?\s*co\b", re.I), (0, 350, 650), "RESTAURANT", "Britannia"),
    (re.compile(r"\bkyani\s*(?:&|and)?\s*co\b", re.I), (0, 150, 220), "CAFE", "Kyani"),
    (re.compile(r"\bmcdonald['’]?s?\b", re.I), (0, 200, 400), None, "McDonalds"),
]

# Misclassified public landmarks/parks -> PARK/₹0
FREE_LANDMARK_RE = re.compile(
    r"\b(band\s*stand|carter\s*road\s*amphitheatre|casa\s*rio\s*amphitheatre|marine\s*drive\s*beach|"
    r"atal\s*smruti\s*udyan|dr\.?\s*babasaheb\s*ambedkar\s*memorial|amar\s*jawan\s*memorial|"
    r"ashish\s*talav|shivar\s*garden\s*lake|lake\s*garden|best\s*museum|ideal\s*study\s*library)\b",
    re.I,
)
PUBLIC_MARKET_FREE_RE = re.compile(r"^(colaba\s*market|linking\s*road\s*market|crawford\s*market|juhu\s*beach|chowpatty)$", re.I)

HIDE_BAD_VENUES_RE = re.compile(
    r"^(diablo\s*mumbai|dave\s*&\s*buster'?s\s*mumbai|only\s*for\s*2\s*wheeler|khan\s*road|jitener\s*piyaj\s*stores|"
    r"mahira\s*electricals|ceat\s*safety\s*check\s*point|neha|gautam|ideal\s*study\s*library.*)$",
    re.I,
)


def main():
    raw = D1_FILE.read_bytes()
    d1_rows = json.loads(raw.decode("utf-16") if raw.startswith(b"\xff\xfe") else raw.decode("utf-8-sig"))[0]["results"]
    targets = json.loads(TARGETS_FILE.read_text(encoding="utf-8"))
    fetched = json.loads(FETCHED_FILE.read_text(encoding="utf-8"))

    by_id = {r["id"]: r for r in d1_rows}

    # Build verified District map (closest <450m)
    district_verified = {}
    for url, meta in fetched.items():
        if meta.get("status") != 200 or not meta.get("price") or meta.get("lat") is None:
            continue
        for vid in targets.get(url, []):
            r = by_id.get(vid)
            if not r:
                continue
            dist = haversine_m(r["lat"], r["lng"], meta["lat"], meta["lng"])
            if dist <= 450:
                prev = district_verified.get(vid)
                if not prev or dist < prev["dist"]:
                    district_verified[vid] = {
                        "dist": dist,
                        "cost": (0, meta["price"]["min"], meta["price"]["max"]),
                        "url": url,
                        "rating": meta.get("rating"),
                        "review_count": meta.get("reviewCount"),
                    }

    db = sqlite3.connect(str(LOCAL_DB))
    db.row_factory = sqlite3.Row
    local_ids = {row[0] for row in db.execute("SELECT id FROM places").fetchall()}

    missing_in_local = [r for r in d1_rows if r["id"] not in local_ids]
    print(f"Syncing {len(missing_in_local)} D1-only places into local.db...")

    cur = db.cursor()
    for r in missing_in_local:
        cur.execute(
            """INSERT OR IGNORE INTO places
               (id, name, address, lat, lng, rating, review_count, source_name, source_place_id, is_hidden, business_status, opening_hours_json)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'OPERATIONAL', ?)""",
            (r["id"], r["name"], r.get("address") or "", r["lat"], r["lng"], r.get("rating"), r.get("review_count") or 0, r.get("source_name") or "GOOGLE", r.get("source_place_id") or r["id"], r.get("opening_hours_json")),
        )
        for cat in (r.get("cats") or "").split(","):
            cat = cat.strip()
            if cat:
                cur.execute("INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES (lower(hex(randomblob(16))), ?, ?)", (r["id"], cat))
        cur.execute(
            "INSERT OR IGNORE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES (?, ?, ?, ?)",
            (r["id"], r.get("mandatory_cost") or 0, r.get("optional_cost_min") or 0, r.get("optional_cost_max") or 0),
        )
        cur.execute(
            "INSERT OR IGNORE INTO place_scores (place_id, budget_friendliness, overall) VALUES (?, 0.5, 0.5)",
            (r["id"],),
        )

    # Now compute comprehensive cost + category + hide updates across ALL 8,128 active D1 places
    summary = Counter()
    cost_updates = []       # (id, man, omin, omax, bf)
    cat_reclassifies = []   # (id, new_primary_cat)
    hide_ids = []           # ids to mark is_hidden=1

    # Existing category map from local.db (including newly synced D1 rows)
    db_cats = {}
    for row in cur.execute("SELECT place_id, GROUP_CONCAT(category) AS cats FROM place_categories GROUP BY place_id"):
        db_cats[row["place_id"]] = [c for c in (row["cats"] or "").split(",") if c]

    for r in d1_rows:
        pid = r["id"]
        name = (r["name"] or "").strip()
        src = r.get("source_name") or ""
        cur_cost = (r.get("mandatory_cost") or 0, r.get("optional_cost_min") or 0, r.get("optional_cost_max") or 0)
        cats = db_cats.get(pid, [])

        if HIDE_BAD_VENUES_RE.match(name):
            hide_ids.append(pid)
            summary["HIDDEN_CLOSED_OR_JUNK"] += 1
            continue

        new_cost = None
        forced_cat = None

        # 1. Free landmarks / memorials / beaches mistakenly tagged as restaurants/escape rooms
        if FREE_LANDMARK_RE.search(name) or PUBLIC_MARKET_FREE_RE.match(name):
            new_cost = (0, 0, 0)
            forced_cat = "ART_GALLERY" if "gallery" in name.lower() else ("PARK" if "market" not in name.lower() else "MALL")
            summary["FREE_PUBLIC_LANDMARK"] += 1

        # 2. Freshly verified District.in price ("₹X for two" geo<=450m)
        if new_cost is None and pid in district_verified:
            new_cost = district_verified[pid]["cost"]
            summary["DISTRICT_FRESH_FETCH"] += 1

        # 3. Verified Mumbai hospitality & non-food ticket rules
        if new_cost is None:
            for pat, cost_tuple, fcat, tag in VERIFIED_VENUE_RULES:
                if pat.search(name):
                    # Preserve already-scraped real DISTRICT_WEB cost for eateries unless non-food/free
                    if src == "DISTRICT_WEB" and fcat is None and tag not in ("McDonalds",):
                        break
                    new_cost = cost_tuple
                    forced_cat = fcat
                    summary[f"VERIFIED:{tag}"] += 1
                    break

        # 4. General category baseline updates for non-food buckets still below verified reality
        if new_cost is None:
            primary = next((c for c in cats if c not in ("FOOD_STOP", "OPTIONAL_STOP", "PRIMARY_EXPERIENCE")), cats[0] if cats else "")
            if primary == "POTTERY" and cur_cost[0] < 1000:
                new_cost = (1000, 0, 500)
                summary["POTTERY_REAL_FLOOR"] += 1
            elif primary == "ESCAPE_ROOM" and cur_cost[0] < 800:
                new_cost = (850, 0, 250)
                summary["ESCAPE_ROOM_REAL_FLOOR"] += 1
            elif primary == "BOWLING" and cur_cost[0] < 500:
                new_cost = (600, 100, 300)
                summary["BOWLING_REAL_FLOOR"] += 1
            elif primary == "FOOD_STOP" and "RESTAURANT" not in cats and "CAFE" not in cats and "DESSERT" not in cats:
                pass
            elif "cycling" in name.lower() or "bicycle" in name.lower():
                new_cost = (200, 0, 150)
                forced_cat = "SPORTS"
                summary["CYCLING_RENTAL"] += 1
            elif "tea house" in name.lower() or "teashop" in name.lower() or "tea shop" in name.lower() or "टी हाऊस" in name:
                if cur_cost == (0, 250, 550):
                    new_cost = (0, 120, 250)
                    summary["LOCAL_TEA_SHOP"] += 1

        if forced_cat and forced_cat not in cats:
            cat_reclassifies.append((pid, forced_cat))
            cur.execute("DELETE FROM place_categories WHERE place_id = ? AND category IN ('RESTAURANT','CAFE','DESSERT','ARCADE','ESCAPE_ROOM','MUSEUM')", (pid,))
            cur.execute("INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES (lower(hex(randomblob(16))), ?, ?)", (pid, forced_cat))

        if new_cost and new_cost != cur_cost:
            nm, nmin, nmax = new_cost
            total_min = nm + nmin
            bf = round(max(0.0, min(1.0, 1.0 - (total_min / 1500.0))), 3)
            cost_updates.append((pid, nm, nmin, nmax, bf))
            cur.execute("INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES (?, ?, ?, ?)", (pid, nm, nmin, nmax))
            cur.execute("UPDATE place_scores SET budget_friendliness = ? WHERE place_id = ?", (bf, pid))

    for pid in hide_ids:
        cur.execute("UPDATE places SET is_hidden = 1 WHERE id = ?", (pid,))

    db.commit()
    db.close()

    # Build batched SQL for remote D1
    sql_lines = ["-- Comprehensive real District-matched eateries, verified Mumbai attractions, landmark & closed-venue fixes."]
    CHUNK = 120

    for i in range(0, len(cost_updates), CHUNK):
        batch = cost_updates[i : i + CHUNK]
        vals = ", ".join(f"({sql_str(pid)}, {man}, {omin}, {omax})" for pid, man, omin, omax, _ in batch)
        sql_lines.append(f"INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES {vals};")
        for pid, _, _, _, bf in batch:
            sql_lines.append(f"UPDATE place_scores SET budget_friendliness = {bf} WHERE place_id = {sql_str(pid)};")

    for i in range(0, len(cat_reclassifies), CHUNK):
        batch = cat_reclassifies[i : i + CHUNK]
        id_list = ", ".join(sql_str(pid) for pid, _ in batch)
        sql_lines.append(f"DELETE FROM place_categories WHERE place_id IN ({id_list}) AND category IN ('RESTAURANT','CAFE','DESSERT','ARCADE','ESCAPE_ROOM','MUSEUM');")
        vals = ", ".join(f"(lower(hex(randomblob(16))), {sql_str(pid)}, {sql_str(cat)})" for pid, cat in batch)
        sql_lines.append(f"INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES {vals};")

    if hide_ids:
        id_list = ", ".join(sql_str(pid) for pid in hide_ids)
        sql_lines.append(f"UPDATE places SET is_hidden = 1 WHERE id IN ({id_list});")

    OUT_SQL.write_text("\n".join(sql_lines) + "\n", encoding="utf-8")

    print("=== Reconciliation Summary ===")
    for k, v in summary.most_common():
        print(f"  {k:30s}: {v}")
    print(f"Applied to local.db -> {len(cost_updates)} cost updates, {len(cat_reclassifies)} category fixes, {len(hide_ids)} hidden.")
    print(f"Wrote {OUT_SQL} ({len(sql_lines)} SQL statements)")


if __name__ == "__main__":
    main()

