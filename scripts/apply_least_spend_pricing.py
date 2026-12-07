#!/usr/bin/env python3
"""
apply_least_spend_pricing.py
Converts venue `place_costs` from "comfortable sit-down spend" to honest:
  - mandatory_cost + optional_cost_min = REALISTIC LEAST SPEND per person
    (1 coffee/beverage/starter or shared dish at eateries; true single game /
     minimum playcard / entry ticket for flexible venues; exact hard floor for
     fixed-ticket attractions & fixed-price buffets)
  - optional_cost_max (+ mandatory_cost) = COMFORTABLE typical visit spend per person
Generates drizzle/migrations/0041_least_spend_pricing.sql and updates local.db.
"""

import re
import sqlite3
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCAL_DB = ROOT / "local.db"
OUT_SQL = ROOT / "drizzle" / "migrations" / "0041_least_spend_pricing.sql"

FINE_DINE_RE = re.compile(
    r"\b(fine\s*din|tasting\s*menu|taj\s+(lands|mahal\s+palace|mahal\s+tower|santacruz|president|wellington)|"
    r"the\s+oberoi|cou\s*cou\s*by\s*oberoi|trident\b|the\s+westin|st\.?\s*regis|sofitel|four\s*seasons|"
    r"jw\s*marriott|courtyard\s+by\s+marriott|grand\s*hyatt|the\s*leela|itc\s*maratha|itc\s*grand|sahara\s*star|"
    r"masque|wasabi|yauatcha|hakkasan)\b",
    re.I,
)
GASTROBAR_RE = re.compile(
    r"&\s*bar\b|\bkitchen\s*&\s*bar\b|\bcafe\s*&\s*bar\b|\bbar\s*&\s*kitchen\b|\brestro\s*-?\s*bar\b|"
    r"\bgastropub\b|\btaproom\b|\bmicrobrewery\b|\bbrewery\b|\bskydeck\b|\blounge\b|"
    r"\bbutterfly\s*high\b|\bsocial\b|\bhitchki\b|\birish\s*house\b|\btap\s+resto\b|\bmansionairre\b|\b1\s*bhk\b",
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

    updates = []
    stats = Counter()

    for r in rows:
        pid = r["id"]
        name = (r["name"] or "").strip()
        man = int(r["mandatory_cost"] or 0)
        omin = int(r["optional_cost_min"] or 0)
        omax = int(r["optional_cost_max"] or 0)
        cats = [c.strip().upper() for c in (r["cats"] or "").split(",") if c.strip()]
        primary = next((c for c in cats if c not in ("FOOD_STOP", "OPTIONAL_STOP", "PRIMARY_EXPERIENCE")), cats[0] if cats else "")

        new_man, new_min, new_max = man, omin, omax

        if man == 0 and any(c in FOOD_CATS for c in cats):
            if FIXED_BUFFET_RE.search(name):
                stats["KEPT_FIXED_BUFFET"] += 1
            elif omin > 0:
                comfort_min = omin
                comfort_max = max(omax, int(round(comfort_min * 1.15)))
                is_fine = bool(FINE_DINE_RE.search(name)) or comfort_min >= 1400
                is_bar = bool(GASTROBAR_RE.search(name))
                if is_fine:
                    least = round25(max(650, comfort_min * 0.55))
                    stats["EATERY_FINE_LEAST"] += 1
                elif is_bar and comfort_min >= 500:
                    least = round25(max(275, comfort_min * 0.52))
                    stats["EATERY_BAR_LEAST"] += 1
                elif primary == "DESSERT":
                    least = round25(max(60, comfort_min * 0.55))
                    stats["EATERY_DESSERT_LEAST"] += 1
                else:
                    least = round25(max(75, comfort_min * 0.55))
                    stats["EATERY_CASUAL_LEAST"] += 1

                new_min = min(least, comfort_min)
                new_max = comfort_max
        elif primary == "MALL":
            new_min = min(omin, 100) if omin > 0 else 100
            new_max = max(omax, 500)
            stats["MALL_LEAST"] += 1
        elif primary == "MOVIE":
            if man >= 300:
                new_man = 250
                new_max = max(omax, 350)
                stats["MOVIE_WEEKDAY_FLOOR"] += 1
        elif primary == "ARCADE":
            if re.search(r"\btimezone\b", name, re.I) and man > 350:
                new_man = 350
                new_min = 0
                new_max = max(omax, 500)
                stats["TIMEZONE_CARD_MIN"] += 1
            elif omin > 0 and man > 0:
                # Extra snacks/games beyond entry shouldn't force higher minimum
                new_max = max(omax, omin + omax)
                new_min = 0
                stats["ARCADE_OPT_MIN_CLEARED"] += 1
        elif primary in ("BOWLING", "SPORTS"):
            if re.search(r"\bthe\s*game\s*palacio\b|\bsm+a+a*s+h\b", name, re.I):
                new_max = max(omax, omin + omax)
                new_min = 0
                stats["GAMING_LOUNGE_ENTRY"] += 1
            elif omin > 0 and man >= 200:
                # 1 game/session ticket (mandatory) shouldn't be inflated by optional F&B
                new_max = max(omax, omin + omax)
                new_min = 0
                stats["ACTIVITY_OPT_MIN_CLEARED"] += 1

        if (new_man, new_min, new_max) != (man, omin, omax):
            total_min = new_man + new_min
            bf = round(max(0.0, min(1.0, 1.0 - (total_min / 1500.0))), 3)
            updates.append((pid, new_man, new_min, new_max, bf))
            cur.execute(
                "INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES (?, ?, ?, ?)",
                (pid, new_man, new_min, new_max),
            )
            cur.execute("UPDATE place_scores SET budget_friendliness = ? WHERE place_id = ?", (bf, pid))

    db.commit()
    db.close()

    sql_lines = [
        "-- Least-spend (mandatory + optional_cost_min) vs comfortable-spend (optional_cost_max) calibration.",
        "-- Keeps fixed-ticket attractions & buffets exact while modeling sharing/single-drink minimum spend at eateries.",
    ]
    CHUNK = 120
    for i in range(0, len(updates), CHUNK):
        batch = updates[i : i + CHUNK]
        vals = ", ".join(f"({sql_str(pid)}, {man}, {omin}, {omax})" for pid, man, omin, omax, _ in batch)
        sql_lines.append(
            f"INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES {vals};"
        )
        for pid, _, _, _, bf in batch:
            sql_lines.append(f"UPDATE place_scores SET budget_friendliness = {bf} WHERE place_id = {sql_str(pid)};")

    OUT_SQL.write_text("\n".join(sql_lines) + "\n", encoding="utf-8")
    print("=== Least-Spend Pricing Summary ===")
    for k, v in stats.most_common():
        print(f"  {k:28s}: {v}")
    print(f"Updated {len(updates)} rows in local.db -> {OUT_SQL} ({len(sql_lines)} lines)")


if __name__ == "__main__":
    main()
