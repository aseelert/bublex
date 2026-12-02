"""Note text for the example database: scenario templates in German and English, product details.

All text is fictional. Placeholders: {acct} account, {c1}/{c2} customer contacts, {t1}/{t2}/{t3} team members,
{p1}/{p2} products, {topic} account topic, {d1}/{d2} product detail lines, {n1}/{n2}/{n3} numbers, {wd} weekday phrase.
"""

# product -> {lang: [detail lines]}
DETAILS = {
    "Nimbus Data Platform": {"de": ["Lakehouse auf Object Storage, offene Tabellenformate", "Abfragen über die SQL-Engine, bestehende BI-Tools bleiben nutzbar"],
                     "en": ["lakehouse on object storage with open table formats", "queries via the SQL engine, existing BI tools keep working"]},
    "Atlas Warehouse": {"de": ["Atlas Warehouse-Warehouse bleibt für das Finanzreporting führend", "Migration der Lizenzen auf das neue Metrik-Modell prüfen"],
            "en": ["the Atlas Warehouse warehouse stays the system of record for finance reporting", "check moving the licences to the new metric model"]},
    "Currents Streaming": {"de": ["Ereignisse aus dem Kernsystem laufen bereits über Currents Streaming, drei Topics sind produktiv", "Schema Registry noch nicht überall genutzt"],
                  "en": ["events from the core system already flow through Currents Streaming, three topics are in production", "schema registry is not used everywhere yet"]},
    "Brook Event Bus": {"de": ["Brook Event Bus-Cluster läuft on-premises, Betrieb ist aufwendig", "Durchsatz im Peak etwa 40.000 Nachrichten pro Sekunde"],
              "en": ["the Brook Event Bus cluster runs on premises and is costly to operate", "peak throughput is about 40,000 messages per second"]},
    "Ember Analytics Engine": {"de": ["Ember Analytics Engine-Jobs laufen nachts, Laufzeit wächst mit dem Datenvolumen", "Notebooks der Fachanalysten greifen direkt auf Rohdaten zu"],
              "en": ["Ember Analytics Engine jobs run overnight and their runtime grows with the data volume", "analyst notebooks read raw data directly"]},
    "Sentinel Data Security": {"de": ["Datenbankzugriffe sollen lückenlos protokolliert werden (Audit)", "Schwachstellen-Scan für die 120 Datenbanken fehlt bisher"],
                 "en": ["database access has to be logged without gaps for the audit", "no vulnerability scan exists yet for the 120 databases"]},
    "Lumen AI Studio": {"de": ["Erste Anwendungsfälle: Zusammenfassung von Dokumenten und Klassifikation von Eingängen", "Modelle sollen lokal oder in der eigenen Cloud-Region laufen"],
                   "en": ["first use cases: document summaries and classifying incoming requests", "models have to run locally or in the customer's own cloud region"]},
    "Lumen Governance": {"de": ["Modellinventar existiert nur als Tabelle, Freigaben laufen per E-Mail", "Aufsicht verlangt Nachweis zu Fairness und Drift"],
                           "en": ["the model inventory is only a spreadsheet and approvals go by e-mail", "the regulator asks for evidence on fairness and drift"]},
    "Beacon Observability": {"de": ["Beobachtbarkeit für 60 Services, Alarme heute zu laut", "Trace-Daten sollen mit den Betriebs-Tickets verknüpft werden"],
                "en": ["observability for 60 services, alerts are too noisy today", "traces should be linked to the operations tickets"]},
    "Tempo Resource Optimizer": {"de": ["Auslastung der Cluster liegt im Schnitt bei 35 %", "Empfehlungen zunächst nur anzeigen, nicht automatisch ausführen"],
                   "en": ["cluster utilisation averages 35%", "show the recommendations first, do not execute them automatically"]},
    "Conduit Integration": {"de": ["Etwa 300 ETL-Jobs, Dokumentation unvollständig", "Migration in kleinen Wellen nach Fachbereich"],
                  "en": ["about 300 ETL jobs with incomplete documentation", "migrate in small waves by business unit"]},
    "Forge Asset Manager": {"de": ["Wartungsaufträge werden teils noch auf Papier erfasst", "Sensordaten sollen Aufträge automatisch auslösen"],
               "en": ["some maintenance orders are still captured on paper", "sensor data should trigger work orders automatically"]},
    "Prism Reporting": {"de": ["Berichte kommen aus über 200 Excel-Dateien", "Self-Service für die Filialleiter ist gewünscht"],
                         "en": ["reports come from more than 200 Excel files", "self-service for store managers is requested"]},
    "Keel Container Platform": {"de": ["Container-Plattform wird derzeit evaluiert, zwei Teams testen", "Betrieb soll bei einem Partner liegen"],
                  "en": ["the container platform is under evaluation, two teams are testing", "operations should sit with a partner"]},
    "Relay Automation": {"de": ["Automatisierung der Patch-Zyklen spart laut Pilot zwei Tage pro Monat", "Playbooks liegen im internen Git"],
                "en": ["automating the patch cycles saves two days a month according to the pilot", "playbooks live in the internal Git"]},
    "Swift Transfer": {"de": ["Große Bilddateien (bis 8 GB) brauchen schnellen, gesicherten Transfer", "Bisher Versand per Datenträger"],
               "en": ["large image files (up to 8 GB) need fast, secure transfer", "so far they are shipped on physical media"]},
}
GENERIC_DETAILS = {"de": ["bestehende Systeme bleiben zunächst bestehen", "Betrieb und Verantwortung noch offen"],
                   "en": ["existing systems stay in place for now", "operations and ownership are still open"]}

# scenario -> (meeting type, tags, {lang: (title, body)})
SCENARIOS = {
    "kickoff": ("customer", ["kickoff", "programme"], {
        "de": ("Kickoff: {topic}", """## Ziel
Start des Vorhabens **{topic}** bei {acct}: Rollen, Zeitplan und erste Anwendungsfälle klären.

## Teilnehmer
{c1} (Sponsor), {c2}, {t1}, {t2}

## Besprochen
- Ausgangslage: Daten liegen in mehreren Silos, Berichte weichen um bis zu {n1} % voneinander ab
- Zielbild mit **{p1}**, bestehende Systeme bleiben zunächst bestehen
- {d1}
- Pilot in {n2} Wochen, danach Entscheidung über den Rollout

## Nächste Schritte
- [ ] **{t1}**: Terminserie für das Steering einrichten und das Protokoll schicken
- [ ] **{c1}**: Ansprechpartner für Fachbereich und IT benennen
- [ ] **{t2}**: Sizing-Annahmen bis {wd} abstimmen"""),
        "en": ("Kickoff: {topic}", """## Goal
Start of the **{topic}** programme at {acct}: agree roles, timeline and the first use cases.

## Attendees
{c1} (sponsor), {c2}, {t1}, {t2}

## Discussed
- Today the data sits in several silos and reports differ by up to {n1}%
- Target picture based on **{p1}**; existing systems stay for now
- {d1}
- Pilot in {n2} weeks, then a decision on the rollout

## Next steps
- [ ] **{t1}**: set up the steering meeting series and send the minutes
- [ ] **{c1}**: name contacts for the business side and IT
- [ ] **{t2}**: agree the sizing assumptions by {wd}"""),
    }),
    "workshop": ("customer", ["workshop", "architecture"], {
        "de": ("Architektur-Workshop {topic}", """## Ziel
Zielarchitektur für **{topic}** festlegen und die ersten drei Anwendungsfälle priorisieren.

## Besprochen
- Heute: drei Quellsysteme, Berichte widersprechen sich, Fachbereiche warten auf die IT
- Vorschlag: **{p1}** als zentrale Datenbasis, {p2} bleibt für das Kernreporting
- {d1}
- Sicherheit: Single Sign-on und zeilenweise Zugriffsrechte sind Pflicht

## Entscheidungen
1. Start mit den Daten mit dem geringsten rechtlichen Risiko
2. Pilot mit {n1} Anwendern, Review nach sechs Wochen
3. {t2} erstellt den Sizing-Vorschlag, {t3} baut einen kleinen Proof of Concept

## Offene Fragen
- Wer verantwortet die Datenqualitätsregeln auf Kundenseite?
- Ist der laufende Test eines Wettbewerbers ein Hindernis oder eine Eingabe?

## Next steps
- [ ] **{t2}**: Sizing-Vorschlag bis {wd} schicken
- [ ] **{c1}**: Datenqualitäts-Verantwortlichen benennen
- [ ] **{t3}**: Proof-of-Concept-Umgebung vorbereiten
- [x] **{t1}**: Workshop-Protokoll an alle Teilnehmer verschickt"""),
        "en": ("Architecture workshop {topic}", """## Goal
Agree the target architecture for **{topic}** and prioritise the first three use cases.

## What we discussed
- Today: three source systems, reports contradict each other, business units wait for IT
- Proposal: **{p1}** as the central data foundation, {p2} stays for core reporting
- {d1}
- Security: single sign-on and row-level access are hard requirements

## Decisions
1. Start with the data that carries the smallest legal risk
2. Pilot with {n1} users, review after six weeks
3. {t2} prepares the sizing proposal, {t3} builds a small proof of concept

## Open points
- Who owns the data quality rules on the customer side?
- Is the competitor's trial running today a blocker or an input?

## Next steps
- [ ] **{t2}**: send the sizing proposal by {wd}
- [ ] **{c1}**: name the data quality owner
- [ ] **{t3}**: prepare the proof-of-concept environment
- [x] **{t1}**: workshop minutes sent to all attendees"""),
    }),
    "demo": ("customer", ["demo", "product"], {
        "de": ("Demo {p1} für {acct}", """Demo vor {n1} Teilnehmern aus Fachbereich und IT.

- Gezeigt: {p1} mit den Daten aus dem Pilot, danach Fragen
- Positiv: Antwortzeiten, einfache Anbindung der vorhandenen BI-Werkzeuge
- Kritisch: {c1} fragt nach Betriebsaufwand und Lizenzmodell
- {d1}

## Nächste Schritte
- [ ] **{t1}**: Aufzeichnung und Folien bis {wd} schicken
- [ ] **{c2}**: interne Rückmeldung der Fachbereiche einsammeln
- [ ] **{t2}**: Preisindikation für drei Szenarien vorbereiten"""),
        "en": ("Demo {p1} for {acct}", """Demo for {n1} attendees from the business and IT.

- Shown: {p1} with the pilot data, then questions
- Positive: response times, easy connection of the existing BI tools
- Critical: {c1} asks about operating effort and the licence model
- {d1}

## Next steps
- [ ] **{t1}**: send the recording and slides by {wd}
- [ ] **{c2}**: collect internal feedback from the business units
- [ ] **{t2}**: prepare a price indication for three scenarios"""),
    }),
    "sizing": ("internal", ["sizing", "architecture"], {
        "de": ("Sizing-Annahmen {acct}", """Sizing für den Pilot, Stand nach dem Workshop:

- {n1} TB Bestandsdaten, Wachstum etwa {n2} % pro Quartal
- {n3} Pilotanwender, später bis zu 40
- Spitzenlast: Montagmorgen, etwa 30 parallele Abfragen
- {d1}

**Annahme mit {c1} zu bestätigen:** Die Daten lassen sich nachts exportieren, ein Streaming ist nicht nötig.

## Nächste Schritte
- [ ] **{t1}**: Konfiguration bis {wd} fertigstellen
- [ ] **{t2}**: Annahmen mit {c1} telefonisch abgleichen"""),
        "en": ("Sizing assumptions {acct}", """Sizing for the pilot, state after the workshop:

- {n1} TB of existing data, growing about {n2}% per quarter
- {n3} pilot users, up to 40 later
- Peak load: Monday morning, about 30 parallel queries
- {d1}

**Assumption to confirm with {c1}:** the data can be exported nightly, streaming is not needed.

## Next steps
- [ ] **{t1}**: finish the configuration by {wd}
- [ ] **{t2}**: confirm the assumptions with {c1} by phone"""),
    }),
    "security": ("internal", ["security", "compliance"], {
        "de": ("Sicherheitsfragebogen {acct}", """{c1} hat den Fragebogen mit {n1} Fragen geschickt.

- Offen: Aussage zum Datenstandort, Penetrationstest-Bericht, Aufbewahrungsfristen für Backups
- Zugriffssteuerung und Verschlüsselung sind beantwortet
- {d1}

## Nächste Schritte
- [ ] **{t1}**: fehlende Antworten bis {wd} sammeln
- [ ] **{c1}**: Rückfragen des Datenschutzbeauftragten weitergeben
- [ ] **{t2}**: Pen-Test-Bericht von der Sicherheitsabteilung anfordern"""),
        "en": ("Security questionnaire {acct}", """{c1} sent the questionnaire with {n1} questions.

- Open: statement on data residency, penetration test report, backup retention
- Access control and encryption are answered
- {d1}

## Next steps
- [ ] **{t1}**: collect the missing answers by {wd}
- [ ] **{c1}**: pass on follow-up questions from the data protection officer
- [ ] **{t2}**: request the pen test report from the security team"""),
    }),
    "pricing": ("internal", ["pricing", "commercial"], {
        "de": ("Preisgestaltung {acct}", """Interne Abstimmung zum Angebot für **{topic}**. Nur für das Account-Team.

- Rabattrahmen und Freigabegrenzen für Szenario A und B
- Wettbewerber liegt laut {c1} etwa {n1} % darunter, aber ohne Betrieb
- Freigabe braucht zwei Unterschriften, Geschäftsjahr endet im März

## Nächste Schritte
- [ ] **{t1}**: Angebot mit drei Optionen bis {wd} fertigstellen
- [ ] **{t2}**: Freigabe beim Sales Manager einholen"""),
        "en": ("Pricing {acct}", """Internal alignment on the offer for **{topic}**. For the account team only.

- Discount range and approval limits for scenario A and B
- According to {c1} the competitor is about {n1}% lower, but without operations
- Approval needs two signatures, the fiscal year ends in March

## Next steps
- [ ] **{t1}**: finish the offer with three options by {wd}
- [ ] **{t2}**: get approval from the sales manager"""),
    }),
    "exec": ("customer", ["executive", "briefing"], {
        "de": ("Executive Briefing {acct}", """Briefing für {c1} (30 Minuten), anschließend Fragen zu Regulierung und Budget.

- Kernbotschaft: weniger Aufwand im Reporting, saubere Datenbasis, klarer Betriebsrahmen
- {c1} will einen Business Case mit drei Kennzahlen, kein Technikpapier
- Entscheidungsfenster: nächstes Quartal

## Nächste Schritte
- [ ] **{t1}**: Business Case auf zwei Seiten bis {wd}
- [ ] **{c1}**: Termin mit dem Finanzvorstand anfragen"""),
        "en": ("Executive briefing {acct}", """Briefing for {c1} (30 minutes), followed by questions on regulation and budget.

- Key message: less reporting effort, a clean data foundation, a clear operating model
- {c1} wants a business case with three figures, not a technical paper
- Decision window: next quarter

## Next steps
- [ ] **{t1}**: two-page business case by {wd}
- [ ] **{c1}**: ask for a slot with the CFO"""),
    }),
    "partner": ("partner", ["partner", "delivery"], {
        "de": ("Partnergespräch {acct}", """Gespräch mit dem Integrationspartner zu **{topic}**.

- Fertiger Konnektor vorhanden, Anpassung etwa {n1} Wochen
- Festpreisangebot inklusive zwei Workshops wird angefragt
- Risiko: kleines Team, im Herbst nur ein Senior verfügbar
- {d1}

## Nächste Schritte
- [ ] **{t1}**: Festpreisangebot beim Partner anfragen
- [ ] **{t2}**: Rollenverteilung zwischen Partner und uns skizzieren"""),
        "en": ("Partner call {acct}", """Call with the integration partner about **{topic}**.

- A ready connector exists, adapting it takes about {n1} weeks
- A fixed-price offer including two workshops is being requested
- Risk: small team, only one senior engineer available in autumn
- {d1}

## Next steps
- [ ] **{t1}**: ask the partner for the fixed-price offer
- [ ] **{t2}**: sketch the split of roles between the partner and us"""),
    }),
    "onsite": ("onsite", ["onsite", "site-visit"], {
        "de": ("Vor-Ort-Termin bei {acct}", """Besuch bei {acct} mit {c1}.

- Rechenzentrum und Leitstand besichtigt, Hardware ist fünf Jahre alt, Ersatz ist ohnehin geplant
- Netzanbindung zur Cloud-Region ausreichend für den Pilot
- Fachbereich zeigt seine heutigen Excel-Auswertungen, Medienbrüche sind deutlich sichtbar
- {d1}
- Fotos hängen an dieser Notiz

## Nächste Schritte
- [ ] **{t1}**: Ergebnisse als Kurzbericht bis {wd} an {c1}
- [ ] **{c1}**: Zugang für die Pilotumgebung beantragen"""),
        "en": ("On-site visit at {acct}", """Visit at {acct} with {c1}.

- Toured the data centre and control room, hardware is five years old and replacement is planned anyway
- Network link to the cloud region is sufficient for the pilot
- The business unit showed today's spreadsheets, the media breaks are obvious
- {d1}
- Photos are attached to this note

## Next steps
- [ ] **{t1}**: send a short report to {c1} by {wd}
- [ ] **{c1}**: request access for the pilot environment"""),
    }),
    "email": ("email", ["email", "follow-up"], {
        "de": ("E-Mail: Zusammenfassung {acct}", """Zusammenfassung des Austauschs mit {c1}.

- Angebot und Sizing-Blatt wurden verschickt
- Rückfrage zu Mandantentrennung und Betriebsmodell, Antwort folgt
- {c1} leitet intern weiter und meldet sich bis {wd}

## Nächste Schritte
- [ ] **{t1}**: Antwort zu Mandantentrennung bis {wd}
- [ ] **{c1}**: interne Rückmeldung geben"""),
        "en": ("E-mail recap {acct}", """Summary of the exchange with {c1}.

- The offer and the sizing sheet were sent
- Question about tenant separation and the operating model, answer follows
- {c1} forwards it internally and will reply by {wd}

## Next steps
- [ ] **{t1}**: answer the tenant separation question by {wd}
- [ ] **{c1}**: give internal feedback"""),
    }),
    "weekly": ("internal", ["weekly", "sync"], {
        "de": ("Wöchentlicher Account-Sync {acct}", """Kurzer interner Sync.

- Überfällig: Antworten zum Sicherheitsfragebogen, Budgetbestätigung
- {c1} hat das Pilotteam freigegeben, Start in zwei Wochen
- Opportunity wurde in die nächste Phase verschoben
- {d1}

## Next steps
- [ ] **{t1}**: Überfälliges bis {wd} klären
- [ ] **{t2}**: Agenda für den Pilotstart vorbereiten"""),
        "en": ("Weekly account sync {acct}", """Short internal sync.

- Overdue: security questionnaire answers, budget confirmation
- {c1} released the pilot team, start in two weeks
- The opportunity moved to the next stage
- {d1}

## Next steps
- [ ] **{t1}**: clear the overdue items by {wd}
- [ ] **{t2}**: prepare the agenda for the pilot start"""),
    }),
    "poc": ("customer", ["poc", "pilot"], {
        "de": ("Proof of Concept Readout {acct}", """Ergebnis des Pilots für **{topic}** mit {n1} Anwendern.

- Abfragen laufen im Schnitt {n2} mal schneller als im Altsystem
- Fachbereich hat zwei eigene Auswertungen ohne IT gebaut
- {d1}
- Offene Punkte: Rechtekonzept, Betrieb nach dem Pilot

## Entscheidung
{c1} möchte den Rollout in zwei Wellen und bittet um ein Angebot.

## Nächste Schritte
- [ ] **{t1}**: Rollout-Plan und Angebot bis {wd}
- [ ] **{c1}**: Lenkungskreis für den Rollout terminieren"""),
        "en": ("Proof of concept readout {acct}", """Result of the **{topic}** pilot with {n1} users.

- Queries run {n2} times faster on average than on the old system
- The business built two of its own reports without IT
- {d1}
- Open: access concept, operations after the pilot

## Decision
{c1} wants the rollout in two waves and asks for an offer.

## Next steps
- [ ] **{t1}**: rollout plan and offer by {wd}
- [ ] **{c1}**: schedule the steering committee for the rollout"""),
    }),
    "renewal": ("internal", ["renewal", "planning"], {
        "de": ("Verlängerung vorbereiten {acct}", """Vorbereitung der Vertragsverlängerung.

- Nutzung: {n1} % der lizenzierten Kapazität
- Risiko: Budgetkürzung im Fachbereich, Ansprechpartner {c1} wechselt die Rolle
- Chance: Erweiterung um {p2}, wenn der Pilot überzeugt
- {d1}

## Nächste Schritte
- [ ] **{t1}**: Nutzungsbericht bis {wd} erstellen
- [ ] **{t2}**: Termin mit {c1} zur Verlängerung abstimmen"""),
        "en": ("Prepare the renewal {acct}", """Preparation for the contract renewal.

- Usage: {n1}% of the licensed capacity
- Risk: budget cut in the business unit, contact {c1} changes role
- Opportunity: extend with {p2} if the pilot convinces
- {d1}

## Next steps
- [ ] **{t1}**: write the usage report by {wd}
- [ ] **{t2}**: agree a renewal meeting with {c1}"""),
    }),
    "qbr": ("customer", ["qbr", "review"], {
        "de": ("Quartalsgespräch {acct}", """Quartalsgespräch mit {c1} und {c2}.

- Erreicht: Pilot abgeschlossen, {n1} Anwender produktiv
- Offen: Betriebsübergabe, Schulung der Fachbereiche
- Wunsch des Kunden: monatlicher Statusbericht, ein fester Ansprechpartner im Support
- {d1}

## Nächste Schritte
- [ ] **{t1}**: Statusbericht-Vorlage bis {wd}
- [ ] **{c2}**: Schulungstermine mit den Fachbereichen abstimmen"""),
        "en": ("Quarterly review {acct}", """Quarterly review with {c1} and {c2}.

- Achieved: pilot finished, {n1} users in production
- Open: handover to operations, training for the business units
- Customer wish: monthly status report, one fixed support contact
- {d1}

## Next steps
- [ ] **{t1}**: status report template by {wd}
- [ ] **{c2}**: agree training dates with the business units"""),
    }),
    "competitor": ("internal", ["competition"], {
        "de": ("Wettbewerb bei {acct}", """Beobachtungen zum Wettbewerb.

- Ein Analystenteam testet einen Wettbewerber, nicht mit den Kerndaten verbunden
- {c1} will beides vergleichen, kein Austausch gewünscht
- Strategie: Pilot offen für beide Werkzeuge halten, Mehrwert bei Governance und Betrieb zeigen
- {d1}"""),
        "en": ("Competition at {acct}", """Observations on the competition.

- An analyst team is testing a competitor, not connected to the core data
- {c1} wants to compare both, no replacement wanted
- Strategy: keep the pilot open for both tools, show the value in governance and operations
- {d1}"""),
    }),
    "idea": ("generic", ["idea"], {
        "de": ("Idee: Referenzarchitektur {topic}", """Was wir bei {acct} lernen, als wiederverwendbares Muster festhalten (ohne Kundenangaben).

- Datenfluss in drei Schichten: Quelle, Aufbereitung, Bereitstellung
- {d1}
- Als Folie und als Kurzbeschreibung für Kollegen ablegen"""),
        "en": ("Idea: reference architecture {topic}", """Capture what we learn at {acct} as a reusable pattern (without customer details).

- Data flow in three layers: source, preparation, serving
- {d1}
- Store it as a slide and a short description for colleagues"""),
    }),
}

# order in which an account's notes tell their story (oldest first)
STORY = ["kickoff", "workshop", "sizing", "security", "partner", "demo", "pricing", "onsite", "email", "weekly",
         "poc", "exec", "competitor", "qbr", "renewal", "idea"]

PERSONAL_NOTES = {
    "Learning & Enablement": [
        ("Zertifizierung: Lernplan", ["learning"], "## Plan\n- Modul 1 und 2 bis Ende des Monats\n- Prüfung im nächsten Quartal\n\n## Next steps\n- [ ] **Ich**: zwei Stunden pro Woche im Kalender blocken"),
        ("Notes: webinar on data lakehouse patterns", ["learning", "webinar"], "Key takeaways:\n- open table formats make migrations easier\n- governance first, then performance\n\nWorth sharing with the team in the next sync."),
        ("Buchnotizen: Verkaufsgespräche führen", ["learning", "books"], "Drei Ideen für das nächste Kundengespräch:\n- erst die Folgen des Problems beschreiben lassen\n- Entscheider früh fragen, wie sie entscheiden\n- Gesprächsziel am Anfang laut aussprechen"),
    ],
    "Career & 1:1s": [
        ("1:1 mit der Führungskraft", ["1on1"], "## Themen\n- Pipeline der nächsten zwei Quartale\n- Wunsch: mehr Zeit für Kundenworkshops\n\n## Next steps\n- [ ] **Ich**: Vorschlag für die Zielvereinbarung bis Freitag"),
        ("Development plan draft", ["career"], "Focus areas for the year: data governance, executive conversations, partner co-selling.\nAsk for a stretch assignment with a strategic account."),
        ("Feedback gesammelt", ["career", "feedback"], "- Stark: Vorbereitung, klare Zusammenfassungen\n- Besser: früher eskalieren, wenn ein Termin wackelt"),
    ],
}
