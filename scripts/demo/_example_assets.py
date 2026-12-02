"""Small generated attachments for the example database: charts, whiteboards, diagrams (PNG) and a few files.

Needs Pillow (in the backend virtualenv); openpyxl is optional (a CSV is used when it is missing).
Everything is fictional and tiny (a few KB each).
"""
import io
import random

from PIL import Image, ImageDraw, ImageFont

W, H = 960, 600
INK = (30, 41, 59)
MUTE = (100, 116, 139)
PAPER = (250, 250, 247)
PALETTE = [(37, 99, 235), (124, 58, 237), (5, 150, 105), (245, 158, 11), (220, 38, 38), (14, 165, 233)]
STICKY = [(254, 243, 199), (220, 252, 231), (219, 234, 254), (237, 233, 254), (255, 228, 230)]


def _font(size):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # old Pillow
        return ImageFont.load_default()


def _canvas(title, subtitle=None, bg=PAPER):
    img = Image.new("RGB", (W, H), bg)
    d = ImageDraw.Draw(img)
    d.text((40, 28), title, fill=INK, font=_font(30))
    if subtitle:
        d.text((40, 70), subtitle, fill=MUTE, font=_font(18))
    d.line((40, 100, W - 40, 100), fill=(226, 232, 240), width=2)
    return img, d


def _png(img):
    out = io.BytesIO()
    img.convert("P", palette=Image.ADAPTIVE, colors=48).save(out, "PNG", optimize=True)
    return out.getvalue()


def bar_chart(title, subtitle, labels, values, unit=""):
    img, d = _canvas(title, subtitle)
    top, bottom, left = 140, H - 90, 90
    peak = max(values) * 1.15
    d.line((left, top, left, bottom), fill=MUTE, width=2)
    d.line((left, bottom, W - 50, bottom), fill=MUTE, width=2)
    step = (W - 50 - left) / len(values)
    for i, (label, value) in enumerate(zip(labels, values)):
        x0 = left + 20 + i * step
        x1 = x0 + step * 0.6
        y0 = bottom - (bottom - top) * value / peak
        d.rounded_rectangle((x0, y0, x1, bottom), radius=6, fill=PALETTE[i % len(PALETTE)])
        d.text((x0, y0 - 24), f"{value}{unit}", fill=INK, font=_font(18))
        d.text((x0, bottom + 10), label, fill=MUTE, font=_font(16))
    return _png(img)


def line_chart(title, subtitle, labels, series):
    img, d = _canvas(title, subtitle)
    top, bottom, left, right = 140, H - 90, 90, W - 60
    peak = max(max(values) for _, values in series) * 1.15
    d.line((left, top, left, bottom), fill=MUTE, width=2)
    d.line((left, bottom, right, bottom), fill=MUTE, width=2)
    for k, (name, values) in enumerate(series):
        pts = [(left + 20 + i * (right - left - 40) / (len(values) - 1), bottom - (bottom - top) * v / peak) for i, v in enumerate(values)]
        d.line(pts, fill=PALETTE[k], width=5)
        for p in pts:
            d.ellipse((p[0] - 6, p[1] - 6, p[0] + 6, p[1] + 6), fill=PALETTE[k])
        d.text((right - 200, top + 6 + k * 26), f"■ {name}", fill=PALETTE[k], font=_font(18))
    for i, label in enumerate(labels):
        d.text((left + 20 + i * (right - left - 40) / (len(labels) - 1) - 14, bottom + 10), label, fill=MUTE, font=_font(16))
    return _png(img)


def boxes(title, subtitle, layers):
    """layers: list of rows, each row a list of box labels; arrows between the rows."""
    img, d = _canvas(title, subtitle)
    row_h = (H - 150) / len(layers)
    centers = []
    for r, row in enumerate(layers):
        y0 = 125 + r * row_h
        bw = (W - 120) / len(row)
        xs = []
        for c, label in enumerate(row):
            x0 = 60 + c * bw + 12
            x1 = x0 + bw - 24
            d.rounded_rectangle((x0, y0, x1, y0 + row_h - 36), radius=14, fill=PALETTE[(r + c) % len(PALETTE)])
            tw = d.textlength(label, font=_font(22))
            d.text(((x0 + x1) / 2 - tw / 2, y0 + (row_h - 36) / 2 - 12), label, fill=(255, 255, 255), font=_font(22))
            xs.append((x0 + x1) / 2)
        centers.append((y0, xs))
    for (y0, xs), (y1, xs2) in zip(centers, centers[1:]):
        ya, yb = y0 + row_h - 36, y1
        for x in xs:
            d.line((x, ya, x, yb), fill=MUTE, width=3)
            d.polygon([(x - 7, yb - 10), (x + 7, yb - 10), (x, yb)], fill=MUTE)
    return _png(img)


def sticky_board(title, subtitle, notes, seed=1):
    img, d = _canvas(title, subtitle, bg=(245, 245, 240))
    rng = random.Random(seed)
    cols = 4
    for i, text in enumerate(notes):
        c, r = i % cols, i // cols
        x0 = 50 + c * 225 + rng.randint(-6, 6)
        y0 = 130 + r * 150 + rng.randint(-6, 6)
        d.rectangle((x0 + 4, y0 + 4, x0 + 200, y0 + 130), fill=(215, 215, 205))
        d.rectangle((x0, y0, x0 + 196, y0 + 126), fill=STICKY[i % len(STICKY)])
        words, line, y = text.split(), "", y0 + 14
        for w in words:
            if d.textlength(line + w, font=_font(18)) > 168:
                d.text((x0 + 14, y), line, fill=INK, font=_font(18))
                y, line = y + 24, ""
            line += w + " "
        d.text((x0 + 14, y), line, fill=INK, font=_font(18))
    return _png(img)


def node_graph(title, subtitle, nodes, edges):
    img, d = _canvas(title, subtitle)
    pos = {}
    for i, name in enumerate(nodes):
        pos[name] = (110 + (i % 4) * 245, 190 + (i // 4) * 170)
    for a, b in edges:
        d.line((*pos[a], *pos[b]), fill=(148, 163, 184), width=4)
    for i, name in enumerate(nodes):
        x, y = pos[name]
        d.ellipse((x - 62, y - 40, x + 62, y + 40), fill=PALETTE[i % len(PALETTE)])
        tw = d.textlength(name, font=_font(18))
        d.text((x - tw / 2, y - 11), name, fill=(255, 255, 255), font=_font(18))
    return _png(img)


def scene(title, subtitle, kind):
    """Simple 'photo' placeholders: a server room with racks or a building front."""
    img, d = _canvas(title, subtitle, bg=(226, 232, 240))
    if kind == "racks":
        for i in range(6):
            x0 = 70 + i * 140
            d.rectangle((x0, 130, x0 + 110, 540), fill=(51, 65, 85))
            for j in range(9):
                d.rectangle((x0 + 10, 142 + j * 42, x0 + 100, 168 + j * 42), fill=(71, 85, 105))
                d.ellipse((x0 + 14, 150 + j * 42, x0 + 22, 158 + j * 42), fill=(34, 197, 94) if (i + j) % 3 else (245, 158, 11))
    else:
        d.rectangle((120, 220, 840, 540), fill=(148, 163, 184))
        d.polygon([(100, 220), (480, 130), (860, 220)], fill=(100, 116, 139))
        for i in range(5):
            d.rectangle((170 + i * 135, 290, 250 + i * 135, 380), fill=(226, 232, 240))
        d.rectangle((430, 410, 530, 540), fill=(71, 85, 105))
    return _png(img)


def images():
    """(filename, bytes) for every generated image, keyed by name."""
    return {
        "architecture-overview.png": boxes("Target architecture", "Sketch from the workshop", [["Webshop", "CRM", "Loyalty"], ["Ingestion and quality rules"], ["Lakehouse", "Warehouse (finance)"], ["BI and self-service analytics"]]),
        "target-state-sketch.png": sticky_board("Target state: what we agreed", "Whiteboard photo, redrawn", ["One governed copy of customer data", "Analysts query without waiting for IT", "SSO and row-level access", "Start with loyalty and web shop", "Pilot with 5 analysts", "Review after 6 weeks", "Data quality owner on customer side", "Keep the finance warehouse"], 2),
        "sizing-chart.png": bar_chart("Pilot sizing", "Data volume in TB per source", ["Loyalty", "Web shop", "CRM", "Stores", "Logs"], [2, 6, 1, 3, 4], " TB"),
        "server-room.png": scene("Server room", "On-site visit", "racks"),
        "data-center-entrance.png": scene("Data centre entrance", "On-site visit", "building"),
        "risk-report-timeline.png": line_chart("Risk report: days to finish", "Before and after the pilot", ["Q1", "Q2", "Q3", "Q4"], [("Today", [9, 9, 8, 9]), ("Pilot", [9, 6, 4, 2])]),
        "use-case-board.png": sticky_board("Claims analytics: use cases", "Mural export", ["Fraud signals in motor claims", "Claims duration forecast", "Missing date fields", "Document intake with AI", "Subrogation potential", "Customer notification", "Reserve accuracy", "Garage network quality"], 5),
        "claims-funnel.png": bar_chart("Claims handling funnel", "Share of claims per stage", ["Intake", "Check", "Decision", "Payout", "Closed"], [100, 92, 80, 71, 66], "%"),
        "supply-chain-map.png": node_graph("Supply chain visibility", "Systems and event flows", ["Port", "Customs", "Carrier", "Warehouse", "Tracking", "ERP", "Portal", "Analytics"], [("Port", "Customs"), ("Customs", "Tracking"), ("Carrier", "Tracking"), ("Warehouse", "Tracking"), ("Tracking", "Analytics"), ("ERP", "Analytics"), ("Analytics", "Portal")]),
        "latency-comparison.png": bar_chart("Query latency", "Median seconds, old system vs pilot", ["Report A", "Report B", "Report C", "Ad hoc"], [48, 31, 62, 15], " s"),
        "pipeline-overview.png": boxes("Forecast pipeline", "Yield forecasting data flow", [["Inverter data", "Weather feed"], ["Stream ingestion"], ["Feature store", "Model training"], ["Daily forecast"]]),
        "patient-data-flow.png": boxes("Patient data platform", "Stays inside the hospital network", [["Clinical systems", "Imaging"], ["Pseudonymisation"], ["Governed data store"], ["Research and reporting"]]),
        "org-chart-sketch.png": node_graph("Programme organisation", "Roles from the kickoff", ["Sponsor", "Programme lead", "Data side", "IT side", "Security", "Business", "Partner", "Our team"], [("Sponsor", "Programme lead"), ("Programme lead", "Data side"), ("Programme lead", "IT side"), ("IT side", "Security"), ("Data side", "Business"), ("Programme lead", "Partner"), ("Programme lead", "Our team")]),
        "meter-readings-chart.png": line_chart("Smart meter readings", "Readings per hour, thousands", ["00", "06", "12", "18", "24"], [("Received", [120, 310, 520, 640, 280]), ("Late", [4, 18, 44, 61, 12])]),
        "retention-roadmap.png": boxes("Retention roadmap", "Hot, warm and archive storage", [["Last 30 days (fast)"], ["30 days to 2 years (standard)"], ["2 to 10 years (archive)"]]),
    }


def _pdf(lines):
    """A tiny valid one-page PDF with the given text lines (no external library)."""
    def esc(s):
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)").encode("latin-1", "replace").decode("latin-1")

    body = ["BT", "/F1 18 Tf", "56 780 Td", "22 TL"] + [f"({esc(l)}) Tj T*" for l in lines] + ["ET"]
    stream = "\n".join(body)
    objs = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = "%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out.encode("latin-1", "replace")))
        out += f"{i} 0 obj\n{o}\nendobj\n"
    xref = len(out.encode("latin-1", "replace"))
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    return out.encode("latin-1", "replace")


def _xlsx(rows, title="Sheet1"):
    try:
        import openpyxl
    except ImportError:
        return None
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = title
    for r in rows:
        ws.append(r)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def _csv(rows):
    return ("\n".join(",".join(str(c) for c in r) for r in rows) + "\n").encode()


def _vtt(speakers, lines):
    out = ["WEBVTT", ""]
    for i, (who, text) in enumerate(lines):
        t0, t1 = i * 14, i * 14 + 12
        out += [f"{i + 1}", f"00:{t0 // 60:02d}:{t0 % 60:02d}.000 --> 00:{t1 // 60:02d}:{t1 % 60:02d}.000", f"<v {who}>{text}</v>", ""]
    return "\n".join(out).encode()


def files():
    """name -> (bytes, mime). The XLSX files fall back to CSV without openpyxl."""
    sizing = [["source", "volume_tb", "growth_pct_per_quarter"], ["Loyalty", 2, 15], ["Web shop events", 6, 15], ["CRM", 1, 5], ["Store systems", 3, 8]]
    timings = [["quarter", "report", "days_today", "days_target"], ["Q1", "Liquidity", 9, 3], ["Q1", "Credit risk", 8, 2], ["Q2", "Liquidity", 9, 3], ["Q2", "Credit risk", 9, 2]]
    out = {
        "event-volumes.csv": (_csv([["week", "loyalty_gb", "webshop_gb"], [1, 2000, 6000], [2, 2050, 6150], [3, 2110, 6300], [4, 2170, 6460]]), "text/csv"),
        "questionnaire-status.csv": (_csv([["section", "total", "answered"], ["Residency", 12, 7], ["Access", 20, 20], ["Backup", 10, 4], ["Encryption", 8, 8]]), "text/csv"),
        "meter-readings-sample.csv": (_csv([["meter_id", "hour", "kwh", "late"], ["M-1001", "06:00", 0.42, "no"], ["M-1002", "06:00", 0.37, "no"], ["M-1003", "06:00", 0.55, "yes"], ["M-1004", "07:00", 0.61, "no"]]), "text/csv"),
        "reference-architecture.pdf": (_pdf(["Reference architecture: governed data platform", "", "1. Sources: operational systems, files, event streams", "2. Ingestion with quality rules and lineage", "3. Lakehouse for open formats, warehouse for finance", "4. Governance: catalogue, access policies, audit", "5. Serving: BI, notebooks, APIs", "", "Fictional example document for the demo data."]), "application/pdf"),
        "teams-transcript-workshop.vtt": (_vtt(None, [
            ("Priya Raman", "Let's start with the three source systems and where the numbers disagree."),
            ("Sam Rivera", "In the loyalty data we see duplicates, web shop events arrive twice during peaks."),
            ("Marcus Oyelaran", "Network-wise the nightly export is fine, streaming would need a firewall change."),
            ("Alex Morgan", "Then we agree: nightly export for the pilot, streaming as phase two."),
            ("Priya Raman", "Fine. Who owns the data quality rules on our side?"),
            ("Dana Whitfield", "I will name someone by Friday."),
        ]), "text/vtt"),
        "teams-transcript-demo.vtt": (_vtt(None, [
            ("Stefan Böhm", "Wir sehen im Dashboard noch keine Verzögerungen vom Hafen."),
            ("Lena Hofmann", "Das liegt am Konnektor, die Ereignisse kommen bisher nur stündlich."),
            ("Elena Fischer", "Für den Einkauf wäre ein Alarm bei mehr als sechs Stunden Verzug wichtig."),
            ("Lena Hofmann", "Das bauen wir als Regel ein und zeigen es im nächsten Termin."),
        ]), "text/vtt"),
    }
    for name, rows in (("sizing-model.xlsx", sizing), ("report-timings.xlsx", timings)):
        data = _xlsx(rows)
        if data is not None:
            out[name] = (data, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        else:
            out[name.replace(".xlsx", ".csv")] = (_csv(rows), "text/csv")
    return out
