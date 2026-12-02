#!/usr/bin/env python3
"""Make the product highlights of a built starter database match data/product_highlights.json exactly.

The API refuses names that differ only in upper/lower case (for example DataStage and Datastage), but
the real Horizon list has such pairs. This adds the missing exact names straight into the database
file of the temporary build (never a real instance). Usage: _finish_highlights.py <notes.db>
"""
import json
import os
import sqlite3
import sys

seed = os.path.join(os.path.dirname(__file__), "data", "product_highlights.json")
wanted = json.load(open(seed, encoding="utf-8"))
conn = sqlite3.connect(sys.argv[1])
have = {row[0] for row in conn.execute("SELECT product_name FROM product_highlights")}
added = 0
for h in wanted:
    if h["product_name"] not in have:
        conn.execute("INSERT INTO product_highlights (product_name, is_competitor) VALUES (?, ?)", (h["product_name"], int(h["is_competitor"])))
        have.add(h["product_name"])
        added += 1
conn.commit()
total = conn.execute("SELECT count(*) FROM product_highlights").fetchone()[0]
conn.close()
print(f"product highlights: {total} (added {added} that differ only in case)")
assert total == len(wanted), (total, len(wanted))
