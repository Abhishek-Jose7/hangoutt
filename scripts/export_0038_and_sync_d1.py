#!/usr/bin/env python3
"""
Builds compact, batched drizzle/migrations/0038_verified_place_prices.sql
directly from all verified local.db place_costs & gastrobar reclassifications,
ready for fast remote D1 execution.
"""

import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCAL_DB = ROOT / "local.db"
OUT_SQL = ROOT / "drizzle" / "migrations" / "0038_verified_place_prices.sql"

BAR_CATEGORY_RECLASSIFY_RE = re.compile(
    r"&\s*bar\b|\bkitchen\s*&\s*bar\b|\bcafe\s*&\s*bar\b|\brestro\s*-?\s*bar\b|\bresto\s*-?\s*bar\b|"
    r"\btaproom\b|\bbrewery\b|\bskydeck\b|\bbutterfly\s*high\b|\bmansionairre\b",
    re.I,
)


def sql_str(v):
    return "'" + str(v).replace("'", "''") + "'"


def main():
    db = sqlite3.connect(str(LOCAL_DB))
    db.row_factory = sqlite3.Row

    rows = db.execute("""
        SELECT p.id, p.name, pc.mandatory_cost, pc.optional_cost_min, pc.optional_cost_max
        FROM places p
        JOIN place_costs pc ON pc.place_id = p.id
        WHERE p.is_hidden = 0 AND p.source_name != 'CURATED'
        ORDER BY p.id
    """).fetchall()

    bar_ids = [
        r["id"]
        for r in db.execute("SELECT id, name FROM places WHERE is_hidden = 0").fetchall()
        if BAR_CATEGORY_RECLASSIFY_RE.search(r["name"] or "")
    ]

    sql_lines = [
        "-- Full reconciled MMR venue pricing & gastrobar categorization across all active places."
    ]

    CHUNK = 120
    for i in range(0, len(rows), CHUNK):
        batch = rows[i : i + CHUNK]
        vals = ", ".join(
            f"({sql_str(r['id'])}, {int(r['mandatory_cost'])}, {int(r['optional_cost_min'])}, {int(r['optional_cost_max'])})"
            for r in batch
        )
        sql_lines.append(
            f"INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES {vals};"
        )
        sql_lines.append("--> statement-breakpoint")

    if bar_ids:
        for i in range(0, len(bar_ids), CHUNK):
            batch_ids = bar_ids[i : i + CHUNK]
            id_list = ", ".join(sql_str(pid) for pid in batch_ids)
            sql_lines.append(
                f"DELETE FROM place_categories WHERE category = 'CAFE' AND place_id IN ({id_list});"
            )
            sql_lines.append("--> statement-breakpoint")
            cat_vals = ", ".join(
                f"(lower(hex(randomblob(16))), {sql_str(pid)}, 'RESTAURANT')"
                for pid in batch_ids
            )
            sql_lines.append(
                f"INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES {cat_vals};"
            )
            sql_lines.append("--> statement-breakpoint")

    db.close()
    OUT_SQL.write_text("\n".join(sql_lines) + "\n", encoding="utf-8")
    print(f"Exported {len(rows)} place_costs rows and {len(bar_ids)} gastrobar category checks into {OUT_SQL} ({len(sql_lines)} lines).")


if __name__ == "__main__":
    main()
