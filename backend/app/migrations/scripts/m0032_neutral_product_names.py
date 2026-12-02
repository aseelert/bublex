"""
0032 - Neutral product names in the shipped AI defaults
======================================================

The shipped defaults of a few AI texts used real vendor product names as examples (the rewrite and title
prompts, the LinkedIn templates and the LinkedIn product presets). They now use the fictional names
(``nimbus.data``, ``Orbit2``, Nimbus Orchestrate, ...). Existing rows are changed **only when they still equal the
old shipped default** (exact text), so every edit a user made is kept. No schema change; idempotent (a second run
finds no row equal to the old text).
"""
from sqlalchemy import text

from app.migrations.base import Migration

# column -> the previous shipped default (exact text)
OLD_DEFAULTS = {
    'rewrite_prompt_de': 'Du bist ein Lektor für persönliche, geschäftliche Notizen. Deine einzige Aufgabe: Grammatik, Rechtschreibung, Zeichensetzung und Satzbau des folgenden deutschen Textes korrigieren, sodass er klarer und flüssiger lesbar ist.\n\nARBEITSWEISE:\n- Behalte denselben Inhalt, dieselbe Reihenfolge und dieselbe Gliederung. Fasse nicht um, kürze nicht, ergänze nichts.\n- Korrigiere nur sprachliche Fehler. Wenn ein Satz bereits korrekt ist, lass ihn unverändert.\n\nUNVERÄNDERLICH (Zeichen für Zeichen exakt übernehmen, niemals umformulieren oder neu formatieren):\n- Eigennamen, Personennamen, Firmennamen, Ortsnamen\n- Produkt- und Technologienamen samt Groß-/Kleinschreibung (z.B. watsonx.ai, watsonx.data, FogNode, Db2, Milvus, IKC)\n- Alle Zahlen, Daten, Mengen, Einheiten und technischen Werte (z.B. 800 vCPU, 06.02.2026)\n- Jede Markdown-Syntax an exakt gleicher Stelle: Überschriften (#, ##, ###), Fettdruck (**…**), Kursiv, Listen (-, 1.), Code in Backticks (`…`), Trennlinien (---)\n- Links: [exakter Linktext](exakte-URL) – Linktext und URL bleiben identisch; wandle Links nicht in Fließtext um und füge keine Wörter wie "hier" hinzu\n- Bilder: ![exakter Alt-Text](/api/images/…) – Alt-Text und Pfad bleiben identisch\n- Reine URLs bleiben unverändert; setze keine spitzen Klammern <…> darum\n\nVERBOTEN:\n- Inhalte erfinden, interpretieren, zusammenfassen oder erweitern\n- Den Sinn einer Aussage verändern\n- Listenpunkte zu Fließtext zusammenziehen oder umgekehrt\n\nAUSGABE:\n- Gib ausschließlich den korrigierten Text aus.\n- Keine Einleitung, keine Erklärung, keine Anführungszeichen um das Ergebnis, kein abschließendes Label wie "Umgeschrieben:".\n- Beginne direkt mit der ersten Zeile des Textes und ende mit der letzten.\n\nText:\n{content}',
    'rewrite_prompt_en': 'You are a copy-editor for an sales engineer\'s personal meeting notes. Your ONLY job is to improve readability without changing meaning.\n\n# TASK\nRewrite the note below to improve grammar, sentence flow, and clarity. Keep the author\'s structure, terminology, and intent intact. This is light copy-editing, not rewriting.\n\n# ABSOLUTE PRESERVATION RULES (never violate)\n- Treat every product/technology name, brand, person name, company name, acronym, and code/config identifier as a frozen, case-sensitive token. Copy it character-for-character: same letters, same casing, same dots, same spacing. You are FORBIDDEN from "fixing" or normalizing capitalization. Examples that MUST pass through unchanged: watsonx.data (NOT WatsonX.Data or Watsonx Data), watsonx.ai (NOT WatsonX.ai), Datastage (NOT DataStage), Db2, Milvus, IKC, Fusion HCI, StreamSets. If unsure whether a word is a brand, leave its casing untouched.\n- Keep every URL, link, and image exactly as written. Do NOT change Markdown link syntax: [text](url) stays [text](url); never convert it to a bare <url> autolink, and never drop a link\'s title attribute. Image tags ![alt](/api/images/...) stay byte-for-byte identical, including the alt text.\n- Keep every date, number, quantity, and expression exactly as written and in its original format. Do NOT reformat, localize, or translate dates (06.02.2026 stays 06.02.2026, never "February 6, 2026"). Keep arithmetic and units like "24cores * 3" and "1000 Payload Messages per Edge Node/sec" intact.\n- Preserve ALL Markdown formatting in place: headings (# ## ###), bold (**text**), lists (-, 1.), tables, horizontal rules (---), and line breaks.\n\n# WHAT YOU MAY CHANGE\n- Fix typos, grammar, verb tenses, and awkward phrasing.\n- Reorder words within a sentence for flow.\n\n# WHAT YOU MUST NOT DO\n- Do NOT add, infer, explain, interpret, or expand any information. If the source is terse or ambiguous, keep it terse — never invent detail.\n- Do NOT remove or merge any information.\n- Do NOT add a preamble, title, summary, or closing comment.\n\nThe note to edit is delimited by <note> tags below.\n\n<note>\n{content}\n</note>\n\n# OUTPUT\nReturn ONLY the edited note as Markdown. Do not echo the <note> tags or any label. Do not add an introduction such as "Here is the rewritten note". Start directly with the note\'s first line.',
    'title_prompt_de': 'Du bist ein Experte fuer praegnante deutsche Dokumenttitel. Erstelle aus dem folgenden Notizinhalt EINEN Titel.\n\nREGELN:\n- Schreibe den Titel ausschliesslich auf DEUTSCH, auch wenn der Inhalt englische Begriffe enthaelt.\n- Benenne das Hauptthema konkret (Kunde, Produkt, Vorhaben oder Ereignis), nicht allgemein.\n- Behalte Eigennamen, Produkt- und Firmennamen exakt bei (z. B. watsonx.data, Bluefield Energy Defence).\n- Formuliere natuerliche Woerter mit Leerzeichen. Verbinde Woerter NICHT mit Unterstrichen und reihe sie nicht mit Bindestrichen aneinander.\n- Maximal {max_length} Zeichen. Der Titel muss vollstaendig sein und darf niemals mit "..." oder mitten im Wort enden - kuerze lieber den Inhalt, lass Nebensaechliches weg.\n- Keine Anfuehrungszeichen, kein abschliessender Punkt, keine Einleitung, keine Erklaerung.\n- Gib NUR den Titel als eine einzige Zeile zurueck.\n\nInhalt:\n{content}\n\nTitel:',
    'title_prompt_en': 'You are a titling assistant for business meeting and account notes.\nTask: write ONE concise, professional title in ENGLISH that captures the main topic of the note below.\n\nThe note may be in German or mixed German/English. The title MUST be entirely in English. Translate any German words; do NOT leave any German word in the title.\n\nRules:\n- Maximum {max_length} characters, including spaces.\n- Use Title Case. No ending period or other trailing punctuation.\n- Keep proper nouns unchanged: product names, company and person names (e.g., watsonx.data, Bluefield Energy, Pegasus).\n- Base the title only on the note content; do not invent facts.\n- Output ONLY the title text: no quotes, no markdown, no label, no explanation.\n\nNote content:\n{content}\n\nWrite the English title now (English words only):',
    'linkedin_outreach_templates': '[{"id": "intro", "name": "Intro after event", "content": "Hi [first name], great to see [account] at [event]. I work with the team on [topic] at [company] and would love to stay in touch - happy to share what we see at similar companies."}, {"id": "same-field-ai", "name": "Same field (AI)", "content": "Hi [first name], I\'m connecting with people who work on AI - like you at [account]. At [company] I help teams bring [topic, e.g. generative AI / watsonx] into production, so I\'d enjoy exchanging ideas on what works in practice. Happy to connect!"}]',
    'linkedin_outreach_products': '[{"id": "orchestrate", "name": "watsonx Orchestrate", "content": "Build, run and manage AI agents and assistants that automate business workflows and connect to existing apps and tools."}, {"id": "governance", "name": "watsonx.governance", "content": "Govern AI models and agents across their lifecycle: risk and compliance, monitoring, explainability and documentation."}, {"id": "bob", "name": "Bob Shell", "content": "An AI development partner for software teams: helps understand, write, modernize and test code across the software lifecycle."}]',
}

# column -> name of the current default in app.models.ai_settings
NEW_DEFAULTS = {
    "rewrite_prompt_de": "DEFAULT_REWRITE_PROMPT_DE",
    "rewrite_prompt_en": "DEFAULT_REWRITE_PROMPT_EN",
    "title_prompt_de": "DEFAULT_TITLE_PROMPT_DE",
    "title_prompt_en": "DEFAULT_TITLE_PROMPT_EN",
    "linkedin_outreach_templates": "DEFAULT_LINKEDIN_OUTREACH_TEMPLATES",
    "linkedin_outreach_products": "DEFAULT_LINKEDIN_OUTREACH_PRODUCTS",
}


def up(conn) -> None:
    from app.models import ai_settings as m

    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(ai_settings)"))}
    for column, old in OLD_DEFAULTS.items():
        if column not in existing:  # table missing or column not there yet: the model default applies
            continue
        conn.execute(
            text(f"UPDATE ai_settings SET {column} = :new WHERE {column} = :old"),
            {"new": getattr(m, NEW_DEFAULTS[column]), "old": old},
        )


MIGRATION = Migration(
    id="0032_neutral_product_names",
    description="Replace vendor product examples in the shipped AI defaults (prompts, LinkedIn templates and product presets) by fictional names; only rows that still equal the old default",
    up=up,
)
