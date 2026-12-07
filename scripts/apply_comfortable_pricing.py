#!/usr/bin/env python3
"""
apply_comfortable_pricing.py
Uses verified 0039 baseline (from git commit 93cfa28:local.db) to set realistic
"comfortably dine / hangout" pricing across local.db + 0042_comfortable_dine_pricing.sql:
  - optional_cost_min = ~82% of verified costForTwo/2 (or exact ticket/buffet minimum)
    so users can genuinely eat a main/pizza/combo + drink without pinching for light bites.
  - optional_cost_max = typical full dine-in / drinks upper bound from 0039.
  - Reclassifies mis-tagged gastrobars / Bar & Kitchen / Restro / Dhaba / Lounge rows
    from CAFE -> RESTAURANT so Bar & Kitchen spots never show up as coffee stops.
"""

import re
import sqlite3
import subprocess
import tempfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCAL_DB = ROOT / "local.db"
OUT_SQL = ROOT / "drizzle" / "migrations" / "0042_comfortable_dine_pricing.sql"

GASTROBAR_RE = re.compile(
    r"&\s*bar\b|\bkitchen\s*&\s*bar\b|\bbar\s*(?:&|and)\s*kitchen\b|\bkitchen\s*(?:&|and)\s*bar\b|"
    r"\brestro\b|\bgastropub\b|\btaproom\b|\bmicrobrewery\b|\bbrewery\b|\bskydeck\b|"
    r"\brooftop\b.*\b(bar|lounge)\b|\blounge\b|\bdhaba\b|\bpizza\s*shop\s*(?:&|and)\s*bar\b|"
    r"\bbutterfly\s*high\b|\bsocial\b|\bhitchki\b|\birish\s*house\b|\btap\s+resto\b|\bmansionairre\b|\b1\s*bhk\b",
    re.I,
)
CAFE_EXEMPT_BAR_RE = re.compile(
    r"\b(coffee\s*bar|espresso\s*bar|juice\s*bar|milkshake\s*bar|dessert\s*bar|ice\s*cream\s*bar|chai\s*bar|tea\s*bar|matcha\s*bar)\b",
    re.I,
)
FINE_DINE_RE = re.compile(
    r"\b(fine\s*din|tasting\s*menu|taj\s+(lands|mahal\s+palace|mahal\s+tower|santacruz|president|wellington)|"
    r"the\s+oberoi|cou\s*cou\s*by\s*oberoi|trident\b|the\s+westin|st\.?\s*regis|sofitel|four\s*seasons|"
    r"jw\s*marriott|courtyard\s+by\s+marriott|grand\s*hyatt|the\s*leela|itc\s*maratha|itc\s*grand|sahara\s*star|"
    r"masque|wasabi|yauatcha|hakkasan|olive\s*bar)\b",
    re.I,
)
FIXED_BUFFET_RE = re.compile(
    r"\b(barbeque\s*nation|bbq\s*nation|absolute\s*barbec?u?es|ab'?s\s*-?\s*absolute|sigree|global\s*fusion|"
    r"pirates\s*of\s*grill|flechazo|mainland\s*china\s*buffet)\b",
    re.I,
)
FOOD_CATS = {"CAFE", "RESTAURANT", "DESSERT", "FOOD_STOP"}


def round25(val: float) -> int:
    return max(0, int(round(val / 25.0) * 25))


def sql_str(v: str) -> str:
    return "'" + str(v).replace("'", "''") + "'"


def main():
    tmp_dir = Path(tempfile.mkdtemp(prefix="hangout_0039_"))
    ref_db_path = tmp_dir / "ref_0039.db"
    ref_bytes = subprocess.check_output(["git", "show", "93cfa28:local.db"], cwd=str(ROOT))
    ref_db_path.write_bytes(ref_bytes)

    ref_conn = sqlite3.connect(str(ref_db_path))
    ref_costs = {
        row[0]: (int(row[1] or 0), int(row[2] or 0), int(row[3] or 0))
        for row in ref_conn.execute("SELECT place_id, mandatory_cost, optional_cost_min, optional_cost_max FROM place_costs")
    }
    ref_conn.close()

    db = sqlite3.connect(str(LOCAL_DB))
    db.row_factory = sqlite3.Row
    cur = db.cursor()

    rows = cur.execute(
        """
        SELECT p.id, p.name, pc.mandatory_cost, pc.optional_cost_min, pc.optional_cost_max,
               GROUP_CONCAT(DISTINCT c.category) AS cats
        FROM places p
        JOIN place_costs pc ON pc.place_id = p.id
        LEFT JOIN place_categories c ON c.place_id = p.id
        WHERE p.is_hidden = 0
        GROUP BY p.id
        """
    ).fetchall()

    stats = Counter()
    cost_updates = []
    reclassifies = []

    for r in rows:
        pid = r["id"]
        name = (r["name"] or "").strip()
        cur_man = int(r["mandatory_cost"] or 0)
        cur_min = int(r["optional_cost_min"] or 0)
        cur_max = int(r["optional_cost_max"] or 0)
        base_man, base_min, base_max = ref_costs.get(pid, (cur_man, cur_min, cur_max))

        cats = [c.strip().upper() for c in (r["cats"] or "").split(",") if c.strip()]
        primary = next((c for c in cats if c not in ("FOOD_STOP", "OPTIONAL_STOP", "PRIMARY_EXPERIENCE")), cats[0] if cats else "")

        # Reclassify mislabeled bars/kitchens/lounges/dhabas tagged as CAFE -> RESTAURANT
        is_bar = bool(GASTROBAR_RE.search(name)) and not bool(CAFE_EXEMPT_BAR_RE.search(name))
        if is_bar and "CAFE" in cats:
            reclassifies.append(pid)
            cur.execute("DELETE FROM place_categories WHERE place_id = ? AND category = 'CAFE'", (pid,))
            cur.execute(
                "INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES (lower(hex(randomblob(16))), ?, 'RESTAURANT')",
                (pid,),
            )
            cats = ["RESTAURANT" if c == "CAFE" else c for c in cats]
            primary = "RESTAURANT"
            stats["RECLASSIFIED_BAR_CAFE_TO_RESTAURANT"] += 1

        new_man, new_min, new_max = cur_man, cur_min, cur_max

        if base_man == 0 and any(c in FOOD_CATS for c in cats):
            if FIXED_BUFFET_RE.search(name):
                new_man, new_min, new_max = base_man, base_min, base_max
                stats["FIXED_BUFFET_KEPT"] += 1
            elif base_min > 0:
                comfort_base = base_min
                comfort_top = max(base_max, int(round(comfort_base * 1.20)))
                is_fine = bool(FINE_DINE_RE.search(name)) or comfort_base >= 1400
                if is_fine:
                    target_min = round25(max(950, comfort_base * 0.80))
                    stats["EATERY_FINE_COMFORT"] += 1
                elif is_bar:
                    target_min = round25(max(450, comfort_base * 0.82))
                    stats["EATERY_BAR_COMFORT"] += 1
                elif primary == "DESSERT":
                    target_min = round25(max(125, comfort_base * 0.82))
                    stats["EATERY_DESSERT_COMFORT"] += 1
                elif primary == "CAFE":
                    target_min = round25(max(150, comfort_base * 0.82))
                    stats["EATERY_CAFE_COMFORT"] += 1
                else:
                    target_min = round25(max(200, comfort_base * 0.82))
                    stats["EATERY_CASUAL_COMFORT"] += 1

                new_man = 0
                new_min = min(target_min, comfort_top)
                new_max = max(new_min, comfort_top)
        elif primary == "MALL":
            new_min = 150
            new_max = max(cur_max, 500)
            if (new_man, new_min, new_max) != (cur_man, cur_min, cur_max):
                stats["MALL_COMFORT"] += 1
        elif primary in ("MOVIE", "ARCADE", "BOWLING", "SPORTS"):
            # Keep comfortable activity minimums aligned cleanly
            if cur_min != base_min or cur_man != base_man or cur_max != base_max:
                new_man, new_min, new_max = cur_man, cur_min, max(cur_max, base_max)
                if primary == "ARCADE" and cur_man < 250:
                    new_man = min(250, max(base_man, cur_man))
                stats[f"ACTIVITY_KEEP_{primary}"] += 1

        if (new_man, new_min, new_max) != (cur_man, cur_min, cur_max):
            total_min = new_man + new_min
            bf = round(max(0.0, min(1.0, 1.0 - (total_min / 1500.0))), 3)
            cost_updates.append((pid, new_man, new_min, new_max, bf))
            cur.execute(
                "INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES (?, ?, ?, ?)",
                (pid, new_man, new_min, new_max),
            )
            cur.execute("UPDATE place_scores SET budget_friendliness = ? WHERE place_id = ?", (bf, pid))

    db.commit()
    db.close()

    # Cleanup temp reference file
    try:
        ref_db_path.unlink(missing_ok=True)
        tmp_dir.rmdir()
    except OSError:
        pass

    sql_lines = [
        "-- Comfortable dine pricing (~82% of verified average costForTwo/2, gastrobars >= 450)",
        "-- and reclassification of Bar & Kitchen / Restro / Lounge venues out of CAFE category.",
    ]
    CHUNK = 120
    for i in range(0, len(reclassifies), CHUNK):
        batch = reclassifies[i : i + CHUNK]
        id_list = ", ".join(sql_str(pid) for pid in batch)
        sql_lines.append(f"DELETE FROM place_categories WHERE place_id IN ({id_list}) AND category = 'CAFE';")
        vals = ", ".join(f"(lower(hex(randomblob(16))), {sql_str(pid)}, 'RESTAURANT')" for pid in batch)
        sql_lines.append(f"INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES {vals};")

    for i in range(0, len(cost_updates), CHUNK):
        batch = cost_updates[i : i + CHUNK]
        vals = ", ".join(f"({sql_str(pid)}, {man}, {omin}, {omax})" for pid, man, omin, omax, _ in batch)
        sql_lines.append(
            f"INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES {vals};"
        )
        for pid, _, _, _, bf in batch:
            sql_lines.append(f"UPDATE place_scores SET budget_friendliness = {bf} WHERE place_id = {sql_str(pid)};")

    OUT_SQL.write_text("\n".join(sql_lines) + "\n", encoding="utf-8")
    print("=== Comfortable Pricing & Reclassification Summary ===")
    for k, v in stats.most_common():
        print(f"  {k:36s}: {v}")
    print(f"Applied {len(cost_updates)} cost updates, {len(reclassifies)} CAFE->RESTAURANT fixes -> {OUT_SQL} ({len(sql_lines)} lines)")


if __name__ == "__main__":
    main()
