"""Opportunities, links, activities, LinkedIn rows and templates for the example database (all fictional).

People and contacts are addressed by first name (see _example_people.py). Dates are offsets in days from today:
negative = in the past.
"""

# account, title, stage, amount EUR, outcome (None = open), last checked N days ago (None = never), scenario of a note to link
OPPORTUNITIES = [
    ("Acme Retail", "Acme customer data platform", "propose", 420000, None, 2, "workshop"),
    ("Acme Retail", "Acme Atlas Warehouse renewal 2027", "negotiate", 240000, None, 21, "pricing"),
    ("Acme Retail", "Acme analytics expansion", "qualify", 80000, None, None, None),
    ("Sunrise Supermarkets", "Sunrise real-time inventory", "design", 310000, None, 5, "demo"),
    ("Sunrise Supermarkets", "Sunrise Currents Streaming subscription", "qualify", 95000, None, 40, None),
    ("Tulip Home & Garden", "Tulip stock data consolidation", "qualify", 120000, None, 12, None),
    ("Orchard Foods", "Orchard demand forecasting", "design", 180000, None, 0, None),
    ("Bluefield Energy", "Bluefield smart meter pipeline", "negotiate", 650000, None, 0, "pricing"),
    ("Bluefield Energy", "Bluefield Beacon Observability rollout", "propose", 210000, None, 9, "demo"),
    ("Granite Construction", "Granite site data inventory", "qualify", 60000, None, 55, None),
    ("Ironbridge Steel", "Ironbridge predictive maintenance", "design", 275000, None, 7, "workshop"),
    ("Aurora Solar", "Aurora yield forecasting", "propose", 340000, None, 1, "poc"),
    ("Aurora Solar", "Aurora data lake extension", "engage", 150000, None, None, None),
    ("Summit Chemicals", "Summit process data archive", "qualify", 90000, None, 47, None),
    ("Elbtal Stadtwerke", "Elbtal grid control events", "design", 230000, None, 15, None),
    ("Evergreen Bank", "Evergreen risk reporting modernisation", "closing", 980000, None, 0, "exec"),
    ("Evergreen Bank", "Evergreen Sentinel Data Security audit", "negotiate", 310000, None, 6, "security"),
    ("Evergreen Bank", "Evergreen model governance", "propose", 260000, None, 20, None),
    ("Harbor Insurance", "Harbor claims analytics", "negotiate", 540000, None, 1, "pricing"),
    ("Harbor Insurance", "Harbor fraud detection", "design", 390000, None, 11, None),
    ("Harbor Insurance", "Harbor Atlas Warehouse modernisation 2025", "closed", 420000, "won", 100, None),
    ("Cobalt Capital", "Cobalt quant platform", "propose", 720000, None, 4, None),
    ("Lakeside Savings Bank", "Lakeside access governance", "qualify", 130000, None, 33, None),
    ("Meridian Payments", "Meridian payment streaming", "design", 450000, None, 8, None),
    ("Pinecrest Re", "Pinecrest model risk", "engage", 70000, None, None, None),
    ("Pinecrest Re", "Pinecrest model inventory", "closed", 55000, "lost", 150, None),
    ("Cedar Health", "Cedar patient data platform", "propose", 780000, None, 3, "workshop"),
    ("Cedar Health", "Cedar Sentinel Data Security compliance", "closing", 190000, None, 0, "security"),
    ("Riverside City Council", "Riverside service automation", "design", 160000, None, 18, None),
    ("Westmark University", "Westmark research data hub", "qualify", 100000, None, 29, None),
    ("Alpine Regional Hospital", "Alpine image exchange", "propose", 85000, None, 10, None),
    ("Alpine Regional Hospital", "Alpine Swift Transfer licences", "closed", 38000, "won", 70, None),
    ("Northwind Logistics", "Northwind supply chain visibility", "negotiate", 890000, None, 2, "pricing"),
    ("Northwind Logistics", "Northwind capacity optimisation", "design", 140000, None, 14, None),
    ("Northwind Logistics", "Northwind Beacon Observability pilot", "closed", 45000, "won", 120, None),
    ("Delta Freight", "Delta route optimisation", "propose", 205000, None, 6, None),
    ("Delta Freight", "Delta telematics integration", "closed", 60000, "lost", 90, None),
    ("Skyline Airways", "Skyline flight ops lakehouse", "design", 580000, None, 9, None),
    ("Crossroads Rail", "Crossroads maintenance planning", "qualify", 110000, None, 38, None),
]

# account, title, url (plain link entries: Box, SharePoint, Mural, Teams, monday.com, wiki)
LINKS = [
    ("Acme Retail", "Shared project folder", "https://example.ent.box.com/folder/123456789"),
    ("Acme Retail", "Solution design deck", "https://example-my.sharepoint.com/:p:/g/personal/team/acme-design-deck"),
    ("Acme Retail", "Workshop board", "https://app.mural.co/t/exampleteam/m/exampleteam/1700000000001/acme-workshop"),
    ("Acme Retail", "Team channel", "https://teams.microsoft.com/l/channel/example-acme/General"),
    ("Bluefield Energy", "Document folder", "https://example.ent.box.com/folder/223456789"),
    ("Bluefield Energy", "Site workshop board", "https://app.mural.co/t/exampleteam/m/exampleteam/1700000000002/bluefield"),
    ("Bluefield Energy", "Delivery tracker", "https://example.monday.com/boards/1234567890"),
    ("Evergreen Bank", "Risk reporting folder", "https://example-my.sharepoint.com/:f:/g/personal/team/evergreen-risk"),
    ("Evergreen Bank", "Architecture whiteboard", "https://app.mural.co/t/exampleteam/m/exampleteam/1700000000003/evergreen"),
    ("Evergreen Bank", "Security answers", "https://example.ent.box.com/file/323456789"),
    ("Harbor Insurance", "Claims data model", "https://example-my.sharepoint.com/:x:/g/personal/team/harbor-model"),
    ("Harbor Insurance", "Kickoff board", "https://app.mural.co/t/exampleteam/m/exampleteam/1700000000004/harbor"),
    ("Cedar Health", "Compliance checklist", "https://example.ent.box.com/file/423456789"),
    ("Cedar Health", "Reference design", "https://example-my.sharepoint.com/:p:/g/personal/team/cedar-reference"),
    ("Northwind Logistics", "Supply chain folder", "https://example.ent.box.com/folder/523456789"),
    ("Northwind Logistics", "Pilot board", "https://app.mural.co/t/exampleteam/m/exampleteam/1700000000005/northwind"),
    ("Northwind Logistics", "Team channel", "https://teams.microsoft.com/l/channel/example-northwind/General"),
    ("Skyline Airways", "Data office wiki", "https://example.atlassian.net/wiki/spaces/SKY/overview"),
    ("Cobalt Capital", "Quant platform sizing", "https://example-my.sharepoint.com/:x:/g/personal/team/cobalt-sizing"),
    ("Aurora Solar", "Yield forecast board", "https://app.mural.co/t/exampleteam/m/exampleteam/1700000000006/aurora"),
]

# account, title, due offset, status, team, customers (they owe it), note scenario or None, extra fields
# Mixed German and English on purpose: that is how the notes look in practice.
ACTIVITIES = [
    # open and overdue
    ("Acme Retail", "Sicherheitsfragebogen vervollständigen", -9, "open", ["Casey"], [], "security", {}),
    ("Acme Retail", "Send the sizing configuration to Marcus", -3, "open", ["Sam"], [], "sizing", {}),
    ("Bluefield Energy", "Messwert-Export mit dem Leitstand abstimmen", -5, "open", ["Robin"], [], None, {}),
    ("Evergreen Bank", "Penetrationstest-Bericht anfordern", -12, "open", ["Leon"], [], "security", {}),
    ("Harbor Insurance", "Datenmodell für Kfz-Schäden finalisieren", -4, "open", ["Sam"], [], "workshop", {}),
    ("Cedar Health", "Compliance-Checkliste an den Kunden schicken", -2, "open", ["Amara"], [], "security", {}),
    ("Northwind Logistics", "Capacity report for the steering committee", -6, "open", ["Lena"], [], None, {}),
    ("Delta Freight", "Review the route data samples", -8, "open", ["Sam"], [], None, {}),
    ("Skyline Airways", "Angebot Lakehouse überarbeiten", -1, "open", ["Felix"], [], "pricing", {}),
    ("Sunrise Supermarkets", "Pilotfilialen mit Heike abstimmen", -7, "open", ["Marta"], [], "kickoff", {}),
    # open, due soon
    ("Acme Retail", "Budgetfreigabe bestätigen", 0, "open", ["Alex"], [], "pricing", {}),
    ("Northwind Logistics", "Send the fixed-price offer to Stefan", 0, "open", ["Alex"], [], "partner", {}),
    ("Evergreen Bank", "Prepare the board briefing slides", 1, "open", ["Jonas"], [], "exec", {}),
    ("Bluefield Energy", "Vertragsentwurf an den Einkauf schicken", 1, "open", ["Riley"], [], "pricing", {}),
    ("Harbor Insurance", "Review pricing options with the sales manager", 2, "open", ["Jonas", "Viktor"], [], "pricing", {}),
    ("Meridian Payments", "Brook Event Bus reference architecture walkthrough", 2, "open", ["Ines"], [], None, {}),
    ("Cedar Health", "Schulungsplan für die Fachbereiche", 3, "open", ["Avery"], [], None, {}),
    ("Aurora Solar", "Update the yield forecast sizing", 3, "open", ["Sara"], [], "sizing", {}),
    # open, later
    ("Acme Retail", "Architecture review with the CIO", 7, "open", ["Alex", "Sam"], [], None, {"due_time": "14:00", "due_end_time": "15:30", "description": "Timed activity: shows as a meeting in the calendar feed."}),
    ("Granite Construction", "Workshop mit der Standort-IT", 5, "open", ["Daniel"], [], None, {"due_time": "10:00", "due_end_time": "12:00"}),
    ("Ironbridge Steel", "Vor-Ort-Termin im Werk planen", 9, "open", ["Daniel"], [], "onsite", {}),
    ("Cobalt Capital", "Proof-of-concept scope document", 12, "open", ["Felix"], [], None, {}),
    ("Riverside City Council", "Demo of the Relay Automation automation", 6, "open", ["Nina"], [], "demo", {}),
    ("Westmark University", "Datenschutz-Folgenabschätzung anstoßen", 14, "open", ["Mira"], [], None, {}),
    ("Alpine Regional Hospital", "Swift Transfer-Test mit dem Radiologie-Team", 10, "open", ["Mateo"], [], None, {}),
    ("Orchard Foods", "Prognosemodell-Review", 11, "open", ["Noah"], [], None, {}),
    # in progress
    ("Acme Retail", "Proof of Concept für die Loyalty-Daten", 5, "in_progress", ["Jamie"], [], "workshop", {}),
    ("Evergreen Bank", "Risk reporting proposal", 9, "in_progress", ["Jonas", "Jordan"], [], "exec", {}),
    ("Harbor Insurance", "Fraud detection feasibility", 14, "in_progress", ["Elif"], [], None, {}),
    ("Bluefield Energy", "Prototyp der Smart-Meter-Pipeline", 4, "in_progress", ["Robin", "Jordan"], [], "poc", {}),
    ("Cedar Health", "Referenzdesign on-premises", 6, "in_progress", ["Jamie"], [], "workshop", {}),
    ("Northwind Logistics", "Beacon Observability dashboards for the supply chain", 8, "in_progress", ["Ines"], [], "demo", {}),
    ("Skyline Airways", "Datenmodell Flugbetrieb", 10, "in_progress", ["Felix"], [], None, {}),
    ("Delta Freight", "Route optimisation model", 7, "in_progress", ["Noah"], [], None, {}),
    ("Sunrise Supermarkets", "Currents Streaming-Konnektoren testen", 3, "in_progress", ["Felix"], [], None, {}),
    ("Aurora Solar", "Yield dataset onboarding", 12, "in_progress", ["Noah"], [], None, {}),
    ("Lakeside Savings Bank", "Rollenkonzept für Sentinel Data Security", 9, "in_progress", ["Amara"], [], None, {}),
    ("Elbtal Stadtwerke", "Eventmodell der Netzleitstelle", 15, "in_progress", ["Tobias"], [], None, {}),
    # they owe it (assigned to customer contacts)
    ("Acme Retail", "Daten aus dem Webshop exportieren", -2, "open", [], ["Priya"], "sizing", {}),
    ("Acme Retail", "Netzwerkfreigabe für die Pilotumgebung", 3, "open", [], ["Marcus"], "onsite", {}),
    ("Evergreen Bank", "Security questionnaire answers", -5, "open", [], ["Liam"], "security", {}),
    ("Evergreen Bank", "Provide the report timings per quarter", 4, "in_progress", [], ["Mei"], None, {}),
    ("Harbor Insurance", "Entscheidung über den Pilotumfang", 6, "open", [], ["Sofia"], None, {}),
    ("Harbor Insurance", "Beispieldaten Kfz-Schäden bereitstellen", -3, "in_progress", [], ["Gregor"], None, {}),
    ("Bluefield Energy", "Zugang zur Historian-Schnittstelle", -10, "open", [], ["Tomás"], "onsite", {}),
    ("Cedar Health", "Testdaten anonymisieren", 5, "open", [], ["Kofi"], None, {}),
    ("Northwind Logistics", "Rahmenvertrag mit dem Einkauf prüfen", 8, "open", [], ["Elena"], "pricing", {}),
    ("Northwind Logistics", "Provide API access for the tracking events", -1, "open", [], ["Stefan"], None, {}),
    ("Sunrise Supermarkets", "Filial-Stammdaten liefern", 2, "open", [], ["Tariq"], None, {}),
    ("Skyline Airways", "Confirm the data owner for the crew data", 11, "open", [], ["Hugo"], None, {}),
    # completed (older ones are archived automatically by the auto-archive job)
    ("Acme Retail", "Share the workshop notes", -6, "completed", ["Sam"], [], "workshop", {}),
    ("Acme Retail", "Rechenzentrumsbesuch buchen", -20, "completed", ["Jamie"], [], "onsite", {}),
    ("Acme Retail", "Create the shared project folder", -40, "completed", ["Taylor"], [], "kickoff", {}),
    ("Acme Retail", "Kickoff-Agenda verschicken", -95, "completed", ["Alex"], [], "kickoff", {}),
    ("Acme Retail", "Introduce the partner to Priya", -70, "completed", ["Alex"], [], "partner", {}),
    ("Bluefield Energy", "Share the grid data findings", -7, "completed", ["Riley"], [], None, {}),
    ("Bluefield Energy", "Format des Historian-Exports prüfen", -26, "completed", ["Robin"], [], None, {}),
    ("Bluefield Energy", "Pilotvereinbarung unterschreiben lassen", -75, "completed", ["Riley"], [], None, {}),
    ("Evergreen Bank", "Prepare the executive briefing", -20, "completed", ["Jonas"], [], "exec", {}),
    ("Evergreen Bank", "Run the risk reporting kickoff", -45, "completed", ["Jordan"], [], "kickoff", {}),
    ("Evergreen Bank", "Datenschutzvorgaben der Aufsicht zusammenfassen", -110, "completed", ["Philipp"], [], None, {}),
    ("Harbor Insurance", "Kfz-Schäden: erste Datenanalyse", -16, "completed", ["Elif"], [], None, {}),
    ("Harbor Insurance", "Intro call with the claims team", -88, "completed", ["Jonas"], [], "kickoff", {}),
    ("Harbor Insurance", "Datenqualität: fehlende Datumsfelder melden", -52, "completed", ["Morgan"], [], None, {}),
    ("Cedar Health", "Send the compliance questionnaire", -9, "completed", ["Katrin"], [], None, {}),
    ("Cedar Health", "Draft an on-premises reference design", -35, "completed", ["Jamie"], [], None, {}),
    ("Cedar Health", "Erstgespräch mit dem CIO vorbereiten", -120, "completed", ["Katrin"], [], None, {}),
    ("Northwind Logistics", "Telematik-Partner vorstellen", -14, "completed", ["Lena"], [], "partner", {}),
    ("Northwind Logistics", "Pilot environment access for Robin", -48, "completed", ["Oskar"], [], None, {}),
    ("Northwind Logistics", "Lieferketten-Daten inventarisieren", -100, "completed", ["Lena"], [], None, {}),
    ("Delta Freight", "Get the telematics API description", -5, "completed", ["Morgan"], [], None, {}),
    ("Delta Freight", "Routendaten-Muster auswerten", -61, "completed", ["Sam"], [], None, {}),
    ("Skyline Airways", "Send the reference architecture", -18, "completed", ["Alex"], [], None, {}),
    ("Skyline Airways", "Datenbüro-Workshop moderieren", -66, "completed", ["Felix"], [], "workshop", {}),
    ("Aurora Solar", "Prognosedaten der letzten zwei Jahre laden", -30, "completed", ["Sara"], [], None, {}),
    ("Ironbridge Steel", "Sensorliste des Walzwerks besorgen", -42, "completed", ["Ines"], [], None, {}),
    ("Cobalt Capital", "Latency requirements workshop", -37, "completed", ["Felix"], [], "workshop", {}),
    ("Meridian Payments", "Share the streaming benchmark", -24, "completed", ["Ines"], [], None, {}),
    ("Riverside City Council", "Playbook-Beispiele zeigen", -33, "completed", ["Nina"], [], None, {}),
    ("Westmark University", "Research data catalogue draft", -81, "completed", ["Mira"], [], None, {}),
    ("Alpine Regional Hospital", "Bildgrößen und Netzbandbreite messen", -57, "completed", ["Mateo"], [], None, {}),
    ("Sunrise Supermarkets", "Warenwirtschaft-Schnittstellen dokumentieren", -28, "completed", ["Felix"], [], None, {}),
    ("Orchard Foods", "Absatzhistorie bereinigen", -73, "completed", ["Noah"], [], None, {}),
    ("Lakeside Savings Bank", "Prüfbericht der Revision einholen", -92, "completed", ["Amara"], [], None, {}),
    # cancelled
    ("Granite Construction", "Zweiten Workshop terminieren (Kunde verschiebt)", -22, "cancelled", ["Daniel"], [], None, {}),
    ("Maple Fashion", "Pilot with the old project lead", -64, "cancelled", ["Marta"], [], None, {}),
    ("Summit Chemicals", "Besuch im Werk Ludwigshafen (abgesagt)", -40, "cancelled", ["Daniel"], [], None, {}),
    # personal accounts: shown masked on Home and in their own "Private" box on Activities (with Include private)
    ("Learning & Enablement", "Finish the cloud architecture course module", 2, "in_progress", [], [], None, {}),
    ("Career & 1:1s", "Prepare the goals review for the next 1:1", 4, "open", [], [], None, {}),
    ("Learning & Enablement", "Book the certification exam date", -2, "completed", [], [], None, {}),
]

# a few activities archived by hand (title prefixes of ACTIVITIES, status completed)
ARCHIVED_BY_USER = ["Share the grid data findings", "Send the compliance questionnaire"]

# account, title, description, pattern, recurrence_day (weekday 0-6 for weekly, day of month for monthly), next date offset
RECURRING = [
    ("Acme Retail", "Weekly pilot sync", "Status round with the customer team", "weekly", 1, 3),
    ("Evergreen Bank", "Monatliches Steering-Meeting", "Steering mit Fachbereich und IT, Protokoll am selben Tag", "monthly", 12, 10),
    ("Northwind Logistics", "Check-in mit dem Integrationspartner", "Stand der Konnektoren und offene Risiken", "biweekly", 3, 5),
    ("Harbor Insurance", "Quartalsplanung vorbereiten", "Zahlen, Risiken und Wünsche für das nächste Quartal sammeln", "quarterly", 1, 25),
    ("Bluefield Energy", "Backup- und Betriebsbericht prüfen", "Monatlicher Blick auf Laufzeiten und Alarme", "monthly", 2, 7),
]

# account, customer first name, status, note, days since the status changed
LINKEDIN_CONTACTS = [
    ("Acme Retail", "Dana", "accepted", "Sieht die Plattform als Chefsache, antwortet schnell auf Nachrichten.", 12),
    ("Acme Retail", "Priya", "responded", "Interessiert an einem Austausch mit anderen Datenverantwortlichen.", 2),
    ("Evergreen Bank", "Liam", "sent", "Sicherheitsarchitekt, folgt Veröffentlichungen zu Datenschutz.", 10),
    ("Harbor Insurance", "Sofia", "accepted", "Spricht auf Branchenkonferenzen über Datenstrategie.", 3),
    ("Northwind Logistics", "Elena", "ghosted", "Keine Reaktion seit drei Wochen, besser über den Einkauf gehen.", 21),
    ("Cedar Health", "Miriam", "sent", "Medizininformatik, Thema FHIR und Datenschutz.", 4),
    ("Skyline Airways", "Hugo", "responded", "Hat nach der Referenzarchitektur gefragt.", 1),
]
# account, customer first name, message, days since it was sent
LINKEDIN_OUTREACH = [
    ("Acme Retail", "Dana", "Hallo Dana, danke für den guten Austausch im Kickoff. Anbei die Zusammenfassung der drei Anwendungsfälle, die wir priorisiert haben. Wenn es hilft, bringe ich im nächsten Termin ein kurzes Beispiel aus einem ähnlichen Vorhaben mit.", 9),
    ("Harbor Insurance", "Sofia", "Hi Sofia, great to see your talk on claims data strategy. We are looking at similar quality problems in motor claims, happy to share what worked and what did not.", 8),
    ("Skyline Airways", "Hugo", "Hallo Hugo, wie besprochen schicke ich Ihnen die Referenzarchitektur für Flugbetriebsdaten. Gerne gehen wir sie in 30 Minuten gemeinsam durch.", 5),
    ("Evergreen Bank", "Liam", "Hi Liam, thanks for sending the security questionnaire. I am collecting the answers on data residency and will come back to you by Friday.", 10),
]

# name, description, meeting type, tags, content
TEMPLATES = [
    ("Kundenworkshop", "Agenda und Ergebnisse eines Workshops", "customer", ["workshop"],
     "## Ziel\n\n## Teilnehmer\n\n## Besprochen\n- \n\n## Entscheidungen\n1. \n\n## Next steps\n- [ ] **Name**: Aufgabe bis Datum"),
    ("Weekly account sync", "Short internal status round", "internal", ["weekly"],
     "## Status\n- \n\n## Risks\n- \n\n## Next steps\n- [ ] **Name**: task by date"),
    ("Executive briefing", "Preparation for a short briefing", "customer", ["executive"],
     "## Key message\n\n## Three numbers\n1. \n2. \n3. \n\n## Questions to expect\n- \n\n## Next steps\n- [ ] "),
    ("Sicherheitsprüfung", "Checkliste für Sicherheitsfragen des Kunden", "internal", ["security", "compliance"],
     "## Fragen\n- Datenstandort\n- Verschlüsselung\n- Zugriffsrechte\n- Aufbewahrung\n\n## Offen\n- [ ] "),
]

SAVED_VIEWS = [
    ("accounts", "Accounts with notes", {"only_with_notes": True}),
    ("accounts", "Alex Morgan's accounts", {"person": "Alex", "only_with_notes": True}),
    ("notes", "Customer meetings", {"meeting_type": "customer"}),
    ("activities", "Open and in progress", {"status": "open"}),
]

# account -> health settings (manual cadence, snooze, level override)
HEALTH = {
    "Acme Retail": {"cadence_days": 14},
    "Aurora Solar": {"snooze_days": 20, "note": "Kunde ist bis Monatsende im Sommerurlaub, danach weiter."},
    "Granite Construction": {"override_level": "watch", "note": "Projekt ruht, Budget für nächstes Jahr offen."},
    "Evergreen Bank": {"cadence_days": 7},
}
