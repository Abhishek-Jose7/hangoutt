#!/usr/bin/env python3
"""
verify_and_sync_prices.py
Fast pre-indexed audit and reconciliation of MMR venue prices across local.db
and drizzle/migrations/0038_verified_place_prices.sql.
"""

import json
import math
import re
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCAL_DB = ROOT / "local.db"
PLACES_CACHE = ROOT / "scraper" / "places_cache.sqlite"
OUT_SQL = ROOT / "drizzle" / "migrations" / "0038_verified_place_prices.sql"

FINE_DINE_RE = re.compile(
    r"\b(fine\s*din|tasting\s*menu|taj\s+(lands|mahal\s+palace|mahal\s+tower|santacruz|president|wellington)|"
    r"the\s+oberoi|cou\s*cou\s*by\s*oberoi|trident\b|the\s+westin|st\.?\s*regis|sofitel|four\s*seasons|"
    r"jw\s*marriott|courtyard\s+by\s+marriott|grand\s*hyatt|the\s*leela|itc\s*maratha|itc\s*grand|sahara\s*star|"
    r"masque|wasabi|yauatcha|hakkasan)\b",
    re.I,
)
GASTROBAR_RE = re.compile(
    r"&\s*bar\b|\bkitchen\s*&\s*bar\b|\bcafe\s*&\s*bar\b|\bbar\s*&\s*kitchen\b|\brestro\s*-?\s*bar\b|"
    r"\bresto\s*-?\s*bar\b|\bgastropub\b|\btaproom\b|\bmicrobrewery\b|\bbrewery\b|\bskydeck\b|"
    r"\brooftop\b.*\b(bar|lounge)\b|\bspeakeasy\b|\blounge\b|\bbutterfly\s*high\b|\bsocial\b|"
    r"\bhitchki\b|\birish\s*house\b|\btap\s+resto\b|\bmansionairre\b",
    re.I,
)
BAR_CATEGORY_RECLASSIFY_RE = re.compile(
    r"&\s*bar\b|\bkitchen\s*&\s*bar\b|\bcafe\s*&\s*bar\b|\brestro\s*-?\s*bar\b|\bresto\s*-?\s*bar\b|"
    r"\btaproom\b|\bbrewery\b|\bskydeck\b|\bbutterfly\s*high\b|\bmansionairre\b",
    re.I,
)
QSR_OR_BUDGET_CHAIN_RE = re.compile(
    r"\b(chai\s*point|chaayos|abcoffee|mcdonald|burger\s*king|kfc|subway|domino|pizza\s*hut|"
    r"cafe\s*creme|caf[eé]\s*cr[eè]me|monginis|natural\s*ice\s*cream|naturals\s*ice|apsara\s*ice|"
    r"gianis|havmor|merwans|udupi|shree\s*sagar|shiv\s*sagar|kailash\s*parbat|baskin\s*robbins|tibbs)\b",
    re.I,
)
MID_CAFE_CHAIN_RE = re.compile(
    r"\b(starbucks|blue\s*tokai|third\s*wave|subko|boojee|araku|di\s*bella|theobroma|le\s*15|"
    r"poetry\s*by\s*love|candies|nutcracker|mockingbird|prithvi\s*cafe|aromas|smoke\s*house\s*deli|"
    r"indigo\s*deli|pizzaexpress|pop\s*tates)\b",
    re.I,
)

VERIFIED_OVERRIDES = [
    (re.compile(r"\bkoa\b.*\b(cafe|bar)\b|\bkoa\s*-\s*cafe", re.I), (0, 850, 1500, "EazyDiner/Zomato")),
    (re.compile(r"\bcafe\s+relish\s+meadows\b", re.I), (0, 650, 850, "Zomato/Places EXPENSIVE")),
    (re.compile(r"\bbutterfly\s+high\b", re.I), (0, 750, 1100, "EazyDiner")),
    (re.compile(r"\bspotlight\s+skydeck\b", re.I), (0, 1100, 1500, "EazyDiner")),
    (re.compile(r"\bmansionairre\b", re.I), (0, 1100, 1500, "EazyDiner")),
    (re.compile(r"\b1522\s+bar\s*&\s*kitchen", re.I), (0, 900, 1100, "EazyDiner/Zomato")),
]

STOP_TOKENS = frozenset({"the", "cafe", "restaurant", "and", "mumbai", "navi", "thane", "west", "east", "bar", "kitchen"})
NON_ALNUM_RE = re.compile(r"[^a-z0-9\s]+")


def precompute_tokens(s):
    norm = " ".join(NON_ALNUM_RE.sub(" ", (s or "").lower()).split())
    toks = frozenset(t for t in norm.split() if len(t) > 1 and t not in STOP_TOKENS)
    if not toks:
        toks = frozenset(norm.split())
    return norm, toks


def tokens_tightly_match(norm_a, toks_a, norm_b, toks_b):
    if not norm_a or not norm_b:
        return False
    if norm_a == norm_b:
        return True
    if not toks_a or not toks_b:
        return False
    inter = len(toks_a & toks_b)
    if inter == 0:
        return False
    union = len(toks_a) + len(toks_b) - inter
    return (inter / union) >= 0.80 or (len(toks_a) >= 2 and toks_a == toks_b)


def haversine_m(lat1, lng1, lat2, lng2):
    R = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * R * math.asin(math.sqrt(a))


def estimate_cost(name, cat, price_level=None, google_types=None):
    cat = (cat or "RESTAURANT").upper()
    if cat not in ("CAFE", "RESTAURANT", "DESSERT", "PARK", "ART_GALLERY"):
        return None

    is_dessert = cat == "DESSERT"
    is_cafe = cat == "CAFE"

    if QSR_OR_BUDGET_CHAIN_RE.search(name):
        return (0, 150 if is_dessert else 200, 300 if is_dessert else 400, "QSR_CHAIN")
    if MID_CAFE_CHAIN_RE.search(name):
        return (0, 400, 750, "MID_CAFE_CHAIN")

    types_set = {str(t).lower() for t in (google_types or [])}
    is_bar = bool(GASTROBAR_RE.search(name)) or bool(
        types_set & {"bar", "pub", "night_club", "wine_bar", "cocktail_bar", "bar_and_grill", "sports_bar"}
    )
    is_fine = bool(FINE_DINE_RE.search(name))

    pl = (price_level or "").upper().strip() if price_level else None
    if pl == "PRICE_LEVEL_FREE" and cat in ("PARK", "ART_GALLERY"):
        return (0, 0, 0, "PL_FREE")
    if cat in ("PARK", "ART_GALLERY"):
        return None

    if pl == "PRICE_LEVEL_VERY_EXPENSIVE" or is_fine:
        if is_dessert and not is_fine:
            return (0, 450, 850, "PL_VERY_EXPENSIVE_DESSERT")
        return (0, 1500, 2800, "PL_VERY_EXPENSIVE" if pl else "FINE_DINE")
    if pl == "PRICE_LEVEL_EXPENSIVE":
        if is_bar:
            return (0, 950, 1550, "PL_EXPENSIVE_BAR")
        if is_dessert:
            return (0, 350, 650, "PL_EXPENSIVE_DESSERT")
        if is_cafe:
            return (0, 600, 950, "PL_EXPENSIVE_CAFE")
        return (0, 650, 1050, "PL_EXPENSIVE_REST")
    if pl == "PRICE_LEVEL_MODERATE":
        if is_bar:
            return (0, 750, 1200, "PL_MODERATE_BAR")
        if is_dessert:
            return (0, 250, 450, "PL_MODERATE_DESSERT")
        if is_cafe:
            return (0, 350, 650, "PL_MODERATE_CAFE")
        return (0, 450, 850, "PL_MODERATE_REST")
    if pl == "PRICE_LEVEL_INEXPENSIVE":
        if is_bar:
            return (0, 550, 900, "PL_INEXPENSIVE_BAR")
        if is_dessert:
            return (0, 150, 300, "PL_INEXPENSIVE_DESSERT")
        if is_cafe:
            return (0, 200, 400, "PL_INEXPENSIVE_CAFE")
        return (0, 250, 500, "PL_INEXPENSIVE_REST")

    if is_bar:
        return (0, 800, 1350, "GASTROBAR_HEURISTIC")

    if is_dessert:
        return (0, 180, 400, "DEFAULT_DESSERT")
    if is_cafe:
        return (0, 300, 600, "DEFAULT_CAFE")
    return (0, 400, 850, "DEFAULT_RESTAURANT")


def sql_str(v):
    return "'" + str(v).replace("'", "''") + "'"


def main():
    kv_conn = sqlite3.connect(str(PLACES_CACHE))
    cached_by_id = {}
    for _, v in kv_conn.execute("SELECT k, v FROM kv"):
        try:
            obj = json.loads(v)
        except Exception:
            continue
        places = obj if isinstance(obj, list) else (obj.get("places") if isinstance(obj, dict) and "places" in obj else ([obj] if isinstance(obj, dict) else []))
        for p in places:
            if not isinstance(p, dict) or not p.get("id"):
                continue
            pid = p["id"]
            pl = p.get("priceLevel") or p.get("price_level")
            prev = cached_by_id.get(pid)
            if not prev or (not prev["priceLevel"] and pl):
                loc = p.get("location") or {}
                name = str((p.get("displayName") or {}).get("text") if isinstance(p.get("displayName"), dict) else p.get("name", ""))
                norm, toks = precompute_tokens(name)
                cached_by_id[pid] = {
                    "id": pid,
                    "name": name,
                    "norm": norm,
                    "toks": toks,
                    "lat": loc.get("latitude"),
                    "lng": loc.get("longitude"),
                    "priceLevel": pl,
                    "types": p.get("types") or [],
                }
    kv_conn.close()

    cache_by_norm = defaultdict(list)
    cache_grid = defaultdict(list)
    for rec in cached_by_id.values():
        if rec["norm"]:
            cache_by_norm[rec["norm"]].append(rec)
        if rec["lat"] is not None and rec["lng"] is not None:
            cache_grid[(round(rec["lat"] * 300), round(rec["lng"] * 300))].append(rec)

    db = sqlite3.connect(str(LOCAL_DB))
    db.row_factory = sqlite3.Row

    district_grid = defaultdict(list)
    for r in db.execute("""
        SELECT p.id, p.name, p.lat, p.lng, p.opening_hours_json
        FROM places p
        WHERE p.source_name = 'DISTRICT_WEB' AND p.is_hidden = 0
    """):
        try:
            pr = json.loads(r["opening_hours_json"] or "{}").get("priceRange", "")
        except Exception:
            pr = ""
        m = re.search(r"(\d[\d,]*)", str(pr))
        if m and r["lat"] is not None and r["lng"] is not None:
            cft = int(m.group(1).replace(",", ""))
            pp_min = max(100, round(cft / 2))
            pp_max = max(pp_min, round(pp_min * 1.5))
            norm, toks = precompute_tokens(r["name"])
            district_grid[(round(r["lat"] * 300), round(r["lng"] * 300))].append({
                "name": r["name"], "norm": norm, "toks": toks,
                "lat": r["lat"], "lng": r["lng"], "cost": (0, pp_min, pp_max),
            })

    all_rows = db.execute("""
        SELECT p.id, p.name, p.source_name, p.source_place_id, p.lat, p.lng,
               p.opening_hours_json,
               pc.mandatory_cost, pc.optional_cost_min, pc.optional_cost_max,
               GROUP_CONCAT(cat.category) AS cats
        FROM places p
        LEFT JOIN place_costs pc ON pc.place_id = p.id
        LEFT JOIN place_categories cat ON cat.place_id = p.id
        WHERE p.is_hidden = 0
        GROUP BY p.id
    """).fetchall()

    basis_counts = Counter()
    cost_updates = []
    cat_updates = []

    for r in all_rows:
        pid = r["id"]
        name = r["name"]
        src = r["source_name"]
        if src == "CURATED":
            continue
        spid = r["source_place_id"]
        lat, lng = r["lat"], r["lng"]
        cur_man = r["mandatory_cost"] if r["mandatory_cost"] is not None else 0
        cur_min = r["optional_cost_min"] if r["optional_cost_min"] is not None else 0
        cur_max = r["optional_cost_max"] if r["optional_cost_max"] is not None else 0
        cats = [c for c in (r["cats"] or "").split(",") if c]
        primary_cat = next((c for c in cats if c in ("RESTAURANT", "CAFE", "DESSERT")), cats[0] if cats else "RESTAURANT")
        norm, toks = precompute_tokens(name)
        is_qsr = bool(QSR_OR_BUDGET_CHAIN_RE.search(name))

        new_cost = None
        new_basis = None

        for pat, (vm, vmin, vmax, label) in VERIFIED_OVERRIDES:
            if pat.search(name):
                new_cost = (vm, vmin, vmax)
                new_basis = f"VERIFIED:{label}"
                break

        if new_cost is None and src == "DISTRICT_WEB":
            try:
                pr = json.loads(r["opening_hours_json"] or "{}").get("priceRange", "")
            except Exception:
                pr = ""
            m = re.search(r"(\d[\d,]*)", str(pr))
            if m:
                cft = int(m.group(1).replace(",", ""))
                pp_min = max(100, round(cft / 2))
                pp_max = max(pp_min, round(pp_min * 1.5))
                new_cost = (0, pp_min, pp_max)
                new_basis = "DISTRICT_OWN"

        if new_cost is None and primary_cat in ("CAFE", "RESTAURANT", "DESSERT") and lat is not None and lng is not None and not is_qsr:
            gx, gy = round(lat * 300), round(lng * 300)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for cand in district_grid.get((gx + dx, gy + dy), ()):
                        if tokens_tightly_match(norm, toks, cand["norm"], cand["toks"]) and haversine_m(lat, lng, cand["lat"], cand["lng"]) <= 200:
                            new_cost = cand["cost"]
                            new_basis = "DISTRICT_MATCH"
                            break
                    if new_cost:
                        break
                if new_cost:
                    break

        g_rec = cached_by_id.get(spid) if spid else None
        if not g_rec and lat is not None and lng is not None and not is_qsr:
            best_d = 9999.0
            for cand in cache_by_norm.get(norm, ()):
                if cand["lat"] is not None:
                    d = haversine_m(lat, lng, cand["lat"], cand["lng"])
                    if d <= 200 and d < best_d:
                        best_d = d
                        g_rec = cand
            if not g_rec:
                gx, gy = round(lat * 300), round(lng * 300)
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        for cand in cache_grid.get((gx + dx, gy + dy), ()):
                            if tokens_tightly_match(norm, toks, cand["norm"], cand["toks"]):
                                d = haversine_m(lat, lng, cand["lat"], cand["lng"])
                                if d <= 150 and d < best_d:
                                    best_d = d
                                    g_rec = cand

        g_types = g_rec["types"] if g_rec else []
        if "CAFE" in cats and "RESTAURANT" not in cats and BAR_CATEGORY_RECLASSIFY_RE.search(name):
            cat_updates.append(pid)
            primary_cat = "RESTAURANT"

        if new_cost is None:
            est = estimate_cost(
                name,
                primary_cat,
                price_level=(g_rec["priceLevel"] if g_rec else None),
                google_types=g_types,
            )
            if est:
                new_cost = est[:3]
                new_basis = est[3]

        if new_cost:
            nm, nmin, nmax = new_cost
            basis_counts[new_basis] += 1
            if (nm, nmin, nmax) != (cur_man, cur_min, cur_max):
                bf = round(max(0.0, min(1.0, 1.0 - (nmin / 1500.0))), 3)
                cost_updates.append((pid, name, cur_man, cur_min, cur_max, nm, nmin, nmax, new_basis, bf))

    print("=== Basis Summary ===")
    for k, v in basis_counts.most_common():
        print(f"  {k:28s}: {v}")
    print(f"Total price updates: {len(cost_updates)} | CAFE->RESTAURANT bar reclassifications: {len(cat_updates)}")

    print("\n=== Spot Audit ===")
    audit_names = ("koa", "relish", "butterfly high", "spotlight skydeck", "mansionairre", "masque", "cincin", "cafe creme", "café crème", "third wave")
    for row in cost_updates:
        nl = row[1].lower()
        if any(a in nl for a in audit_names):
            print(f"  {row[1][:45]:45s} | {row[8]:24s} | {row[3]}..{row[4]} -> {row[6]}..{row[7]}")

    sql_lines = ["-- Reconciled venue pricing & gastrobar categorization from verified Google Places cache, District prices, and MMR benchmarks."]
    cur = db.cursor()
    for pid, name, _, _, _, nm, nmin, nmax, basis, bf in cost_updates:
        cur.execute(
            "INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES (?, ?, ?, ?)",
            (pid, nm, nmin, nmax),
        )
        cur.execute("UPDATE place_scores SET budget_friendliness = ? WHERE place_id = ?", (bf, pid))
        sql_lines.append(
            f"INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES ({sql_str(pid)}, {nm}, {nmin}, {nmax});"
        )
        sql_lines.append("--> statement-breakpoint")
        sql_lines.append(
            f"UPDATE place_scores SET budget_friendliness = {bf} WHERE place_id = {sql_str(pid)};"
        )
        sql_lines.append("--> statement-breakpoint")

    for pid in cat_updates:
        cur.execute("DELETE FROM place_categories WHERE place_id = ? AND category = 'CAFE'", (pid,))
        cur.execute("INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES (lower(hex(randomblob(16))), ?, 'RESTAURANT')", (pid,))
        sql_lines.append(f"DELETE FROM place_categories WHERE place_id = {sql_str(pid)} AND category = 'CAFE';")
        sql_lines.append("--> statement-breakpoint")
        sql_lines.append(
            f"INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES (lower(hex(randomblob(16))), {sql_str(pid)}, 'RESTAURANT');"
        )
        sql_lines.append("--> statement-breakpoint")

    db.commit()
    db.close()

    OUT_SQL.write_text("\n".join(sql_lines) + "\n", encoding="utf-8")
    print(f"Wrote migration {OUT_SQL} ({len(sql_lines)} lines) and updated {LOCAL_DB}.")


if __name__ == "__main__":
    main()
