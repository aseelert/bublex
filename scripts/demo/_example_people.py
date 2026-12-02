"""Fictional master data for the example database: roles, people, customer contacts, groups and accounts.

Everything here is made up. Company names, people and e-mail domains (example.com) do not refer to real
organisations or persons. People and contacts are addressed by FIRST NAME inside the seed scripts, so the
first names are unique on purpose.
"""

ROLES = [
    ("Client Executive", "Owns the customer relationship and the account plan", "#2563EB"),
    ("Account Executive", "Sells and manages opportunities", "#0EA5E9"),
    ("Sales Manager", "Leads a sales team, reviews the pipeline", "#1D4ED8"),
    ("Solution Architect", "Designs the technical solution", "#7C3AED"),
    ("Technical Specialist", "Hands-on expert for one product area", "#059669"),
    ("Customer Success", "Makes sure the customer gets value", "#D97706"),
    ("Partner Manager", "Works with integration and delivery partners", "#ORBIT2777"),
    ("Data Scientist", "Models, proofs of concept and AI use cases", "#0D9488"),
    ("Security Specialist", "Security, compliance and data protection", "#DC2626"),
    ("Delivery Lead", "Plans and runs projects after the deal", "#65A30D"),
]

# first name, last name, role, title, show in the main filter
PEOPLE = [
    ("Alex", "Morgan", "Client Executive", "Client Executive DACH", True),
    ("Riley", "Quinn", "Client Executive", "Senior Client Executive", True),
    ("Katrin", "Vogel", "Account Executive", "Account Executive Public Sector", False),
    ("Jonas", "Albrecht", "Account Executive", "Account Executive Financial Services", False),
    ("Marta", "Kowalski", "Account Executive", "Account Executive Retail", False),
    ("Daniel", "Okafor", "Account Executive", "Account Executive Industry", False),
    ("Sam", "Rivera", "Solution Architect", "Solution Architect Data & AI", True),
    ("Jordan", "Lee", "Solution Architect", "Solution Architect Hybrid Cloud", False),
    ("Avery", "Stone", "Solution Architect", "Principal Solution Architect", False),
    ("Lena", "Hofmann", "Solution Architect", "Solution Architect Automation", False),
    ("Petra", "Lindner", "Solution Architect", "Solution Architect Security", False),
    ("Tobias", "Reinhardt", "Solution Architect", "Solution Architect Integration", False),
    ("Jamie", "Chen", "Technical Specialist", "Technical Specialist Data Management", False),
    ("Casey", "Patel", "Technical Specialist", "Technical Specialist Security", False),
    ("Robin", "Hayes", "Technical Specialist", "Technical Specialist Integration", False),
    ("Nina", "Berger", "Technical Specialist", "Technical Specialist Automation", False),
    ("Felix", "Wagner", "Technical Specialist", "Technical Specialist Data & AI", False),
    ("Ines", "Duarte", "Technical Specialist", "Technical Specialist Observability", False),
    ("Mateo", "Ruiz", "Technical Specialist", "Technical Specialist Hybrid Cloud", False),
    ("Sara", "Lindgren", "Technical Specialist", "Technical Specialist Analytics", False),
    ("Taylor", "Brooks", "Customer Success", "Customer Success Manager", False),
    ("Morgan", "Diaz", "Customer Success", "Customer Success Manager", False),
    ("Hanna", "Weber", "Customer Success", "Senior Customer Success Manager", False),
    ("Oskar", "Nilsson", "Customer Success", "Customer Success Manager", False),
    ("Greta", "Neumann", "Sales Manager", "Sales Manager Retail & Industry", False),
    ("Viktor", "Sommer", "Sales Manager", "Sales Manager Financial Services", False),
    ("Claire", "Dubois", "Partner Manager", "Partner Manager Integrators", False),
    ("Benedikt", "Roth", "Partner Manager", "Partner Manager Cloud", False),
    ("Yusuf", "Demir", "Partner Manager", "Partner Manager ISVs", False),
    ("Elif", "Kaya", "Data Scientist", "Data Scientist", False),
    ("Noah", "Fischer", "Data Scientist", "Senior Data Scientist", False),
    ("Mira", "Jansen", "Data Scientist", "Data Scientist", False),
    ("Leon", "Schubert", "Security Specialist", "Security Specialist", False),
    ("Amara", "Nwosu", "Security Specialist", "Security Specialist Data Protection", False),
    ("Philipp", "Kramer", "Security Specialist", "Security Specialist Compliance", False),
    ("Sofie", "Andersen", "Delivery Lead", "Delivery Lead", False),
    ("Emil", "Haas", "Delivery Lead", "Delivery Lead Data Platforms", False),
    ("Rosa", "Martinez", "Delivery Lead", "Delivery Lead", False),
    ("Paul", "Winter", "Account Executive", "Business Development Representative", False),
    ("Julia", "Brandl", "Technical Specialist", "Technical Specialist Sales Engineering", False),
]

# first name, last name, title, account
CONTACTS = [
    ("Dana", "Whitfield", "Chief Information Officer", "Acme Retail"),
    ("Priya", "Raman", "Head of Data Platform", "Acme Retail"),
    ("Marcus", "Oyelaran", "IT Operations Lead", "Acme Retail"),
    ("Heike", "Lorenz", "Leiterin Filial-IT", "Sunrise Supermarkets"),
    ("Tariq", "Hussain", "Data Engineering Manager", "Sunrise Supermarkets"),
    ("Camille", "Laurent", "Head of E-Commerce", "Maple Fashion"),
    ("Ben", "Adler", "Finance Director", "Corner Café Group"),
    ("Sanne", "de Vries", "Chief Digital Officer", "Tulip Home & Garden"),
    ("Ivan", "Petrov", "Supply Chain Analytics Lead", "Orchard Foods"),
    ("Tomás", "Herrera", "Plant IT Manager", "Bluefield Energy"),
    ("Linnea", "Lindqvist", "Digital Programme Lead", "Bluefield Energy"),
    ("Oliver", "Finch", "IT Director", "Granite Construction"),
    ("Ralf", "Zimmermann", "Leiter Produktions-IT", "Ironbridge Steel"),
    ("Nadia", "Haddad", "VP Data & Analytics", "Aurora Solar"),
    ("Bettina", "Roth", "Head of Process Data", "Summit Chemicals"),
    ("Liam", "O'Connor", "Security Architect", "Evergreen Bank"),
    ("Mei", "Tanaka", "Business Analyst Risk", "Evergreen Bank"),
    ("Sofia", "Novak", "Chief Data Officer", "Harbor Insurance"),
    ("Gregor", "Hahn", "Leiter Schadenmanagement-IT", "Harbor Insurance"),
    ("Victoria", "Ashby", "Head of Quant Platform", "Cobalt Capital"),
    ("Jürgen", "Matthes", "Bereichsleiter IT", "Lakeside Savings Bank"),
    ("Anja", "Keller", "Datenschutzbeauftragte", "Lakeside Savings Bank"),
    ("Raj", "Malhotra", "VP Engineering", "Meridian Payments"),
    ("Eleanor", "Voss", "Chief Risk Officer", "Pinecrest Re"),
    ("Kofi", "Mensah", "Data Engineer", "Cedar Health"),
    ("Miriam", "Aldous", "Medical Informatics Lead", "Cedar Health"),
    ("Patrick", "Doyle", "Head of Digital Services", "Riverside City Council"),
    ("Lukas", "Brandt", "Director Research IT", "Westmark University"),
    ("Sabine", "Egger", "Chief Information Officer", "Alpine Regional Hospital"),
    ("Elena", "Fischer", "Procurement Manager", "Northwind Logistics"),
    ("Stefan", "Böhm", "Head of Platform", "Northwind Logistics"),
    ("Isabel", "Carvalho", "Fleet Analytics Manager", "Delta Freight"),
    ("Magnus", "Eriksen", "Fleet Technology Lead", "Fjord Marine"),
    ("Hugo", "Marchetti", "Head of Data Office", "Skyline Airways"),
    ("Zoe", "Papadakis", "Chief Technology Officer", "Velo Mobility"),
    ("Anton", "Vasiliev", "Head of Rail IT", "Crossroads Rail"),
    ("Rita", "Solberg", "Enterprise IT Lead", "Quartz Telecom"),
    ("Colin", "Barker", "Digital Director", "Pelican Travel"),
]

CLUSTERS = [
    ("Retail & Consumer", "Retail, fashion, food and consumer brands"),
    ("Energy & Industry", "Utilities, energy, steel, chemicals and construction"),
    ("Financial Services", "Banks, insurers, payments and asset managers"),
    ("Public & Health", "Hospitals, universities and public authorities"),
    ("Logistics & Mobility", "Freight, airlines, rail and mobility providers"),
]
ARCHIVED_CLUSTER = ("Legacy Pilots 2024", "Closed pilots from 2024, kept for reference")

# name, icon, colour, cluster, city, n_notes, last_note_days_ago (None = recent), language ("de"|"en"|"mix"),
# products, topic (de, en), team first names, language of the account topic
ACCOUNTS = [
    # --- Retail & Consumer
    ("Acme Retail", "ShoppingBag", "#2563EB", "Retail & Consumer", "Hamburg", 14, 0, "mix", ["Nimbus Data Platform", "Atlas Warehouse"], ("Kundendatenplattform", "customer data platform"), ["Alex", "Sam", "Jamie", "Taylor", "Casey"]),
    ("Sunrise Supermarkets", "Sun", "#F59E0B", "Retail & Consumer", "Köln", 7, 2, "de", ["Currents Streaming", "Ember Analytics Engine"], ("Echtzeit-Warenwirtschaft", "real-time inventory"), ["Marta", "Felix", "Hanna"]),
    ("Maple Fashion", "Shirt", "#ORBIT2777", "Retail & Consumer", "Berlin", 3, 21, "en", ["Lumen AI Studio", "Atlas Warehouse"], ("Personalisierung im Webshop", "web shop personalisation"), ["Marta", "Elif"]),
    ("Corner Café Group", "Coffee", "#92400E", "Retail & Consumer", "München", 2, 75, "de", ["Prism Reporting"], ("Filialreporting", "store reporting"), ["Greta", "Sara"]),
    ("Tulip Home & Garden", "Flower2", "#16A34A", "Retail & Consumer", "Düsseldorf", 3, 40, "mix", ["Nimbus Data Platform", "Conduit Integration"], ("Bestandsdaten zusammenführen", "consolidating stock data"), ["Marta", "Jamie"]),
    ("Orchard Foods", "Apple", "#DC2626", "Retail & Consumer", "Hannover", 4, 12, "mix", ["Ember Analytics Engine", "Tempo Resource Optimizer"], ("Absatzprognose", "demand forecasting"), ["Greta", "Noah", "Oskar"]),
    # --- Energy & Industry
    ("Bluefield Energy", "Zap", "#F59E0B", "Energy & Industry", "Hamburg", 11, 1, "mix", ["Brook Event Bus", "Beacon Observability"], ("Smart-Meter-Daten", "smart meter data"), ["Riley", "Jordan", "Robin", "Ines"]),
    ("Granite Construction", "Building2", "#78716C", "Energy & Industry", "Stuttgart", 3, 58, "de", ["Forge Asset Manager", "Prism Reporting"], ("Baustellendaten", "construction site data"), ["Daniel", "Robin"]),
    ("Ironbridge Steel", "Factory", "#475569", "Energy & Industry", "Duisburg", 4, 9, "de", ["Forge Asset Manager", "Beacon Observability"], ("vorausschauende Wartung", "predictive maintenance"), ["Daniel", "Ines", "Mira"]),
    ("Aurora Solar", "SunMedium", "#EAB308", "Energy & Industry", "Kiel", 6, 4, "en", ["Nimbus Data Platform", "Ember Analytics Engine"], ("Ertragsprognose", "yield forecasting"), ["Riley", "Sara", "Noah"]),
    ("Summit Chemicals", "FlaskConical", "#7C3AED", "Energy & Industry", "Ludwigshafen", 3, 49, "mix", ["Atlas Warehouse", "Sentinel Data Security"], ("Prozessdaten-Archiv", "process data archive"), ["Daniel", "Leon"]),
    ("Elbtal Stadtwerke", "Droplets", "#0284C7", "Energy & Industry", "Dresden", 3, 17, "de", ["Brook Event Bus", "Currents Streaming"], ("Netzleitstelle", "grid control centre"), ["Riley", "Tobias"]),
    # --- Financial Services
    ("Evergreen Bank", "Landmark", "#059669", "Financial Services", "Frankfurt", 11, 3, "mix", ["Sentinel Data Security", "Lumen Governance", "Atlas Warehouse"], ("Risikoreporting", "risk reporting"), ["Jonas", "Jordan", "Casey", "Viktor", "Leon"]),
    ("Harbor Insurance", "Umbrella", "#7C3AED", "Financial Services", "Hamburg", 10, 0, "mix", ["Lumen AI Studio", "Ember Analytics Engine"], ("Schadenanalytik", "claims analytics"), ["Jonas", "Sam", "Morgan", "Elif"]),
    ("Cobalt Capital", "TrendingUp", "#1D4ED8", "Financial Services", "Frankfurt", 5, 14, "en", ["Currents Streaming", "Atlas Warehouse"], ("Quant-Plattform", "quant platform"), ["Viktor", "Felix"]),
    ("Lakeside Savings Bank", "PiggyBank", "#0EA5E9", "Financial Services", "Konstanz", 5, 26, "de", ["Sentinel Data Security", "Keel Container Platform"], ("Datenschutz und Zugriffe", "data protection and access"), ["Jonas", "Amara", "Petra"]),
    ("Meridian Payments", "CreditCard", "#ORBIT2777", "Financial Services", "Berlin", 4, 6, "en", ["Brook Event Bus", "Beacon Observability"], ("Zahlungsströme in Echtzeit", "real-time payment streams"), ["Viktor", "Ines"]),
    ("Pinecrest Re", "ShieldCheck", "#0D9488", "Financial Services", "München", 2, 90, "en", ["Lumen Governance"], ("Modellrisiko", "model risk"), ["Jonas", "Philipp"]),
    # --- Public & Health
    ("Cedar Health", "Heart", "#DC2626", "Public & Health", "Bremen", 8, 2, "de", ["Atlas Warehouse", "Sentinel Data Security", "Nimbus Data Platform"], ("Patientendatenplattform", "patient data platform"), ["Katrin", "Avery", "Jamie", "Amara"]),
    ("Riverside City Council", "Landmark", "#475569", "Public & Health", "Leipzig", 6, 5, "en", ["Relay Automation", "Keel Container Platform"], ("Bürgerservice-Plattform", "citizen service platform"), ["Katrin", "Nina", "Mateo"]),
    ("Westmark University", "GraduationCap", "#7C3AED", "Public & Health", "Münster", 4, 33, "mix", ["Ember Analytics Engine", "Lumen AI Studio"], ("Forschungsdaten", "research data"), ["Katrin", "Mira"]),
    ("Alpine Regional Hospital", "Stethoscope", "#EF4444", "Public & Health", "Innsbruck", 4, 11, "de", ["Atlas Warehouse", "Swift Transfer"], ("Bilddatenaustausch", "medical image exchange"), ["Katrin", "Mateo", "Amara"]),
    # --- Logistics & Mobility
    ("Northwind Logistics", "Truck", "#0EA5E9", "Logistics & Mobility", "Bremerhaven", 10, 1, "mix", ["Currents Streaming", "Tempo Resource Optimizer", "Beacon Observability"], ("Transparenz in der Lieferkette", "supply chain visibility"), ["Alex", "Lena", "Robin", "Oskar"]),
    ("Delta Freight", "Container", "#2563EB", "Logistics & Mobility", "Rostock", 5, 8, "mix", ["Ember Analytics Engine", "Brook Event Bus"], ("Routenoptimierung", "route optimisation"), ["Riley", "Sam", "Morgan"]),
    ("Fjord Marine", "Ship", "#0284C7", "Logistics & Mobility", "Kiel", 3, 52, "en", ["Brook Event Bus", "Beacon Observability"], ("Schiffstelemetrie", "vessel telemetry"), ["Riley", "Avery"]),
    ("Skyline Airways", "Plane", "#6366F1", "Logistics & Mobility", "Frankfurt", 6, 7, "en", ["Nimbus Data Platform", "Conduit Integration"], ("Flugbetriebsdaten", "flight operations data"), ["Alex", "Felix", "Hanna"]),
    ("Velo Mobility", "Bike", "#16A34A", "Logistics & Mobility", "Berlin", 2, 120, "en", ["Currents Streaming"], ("Flottendaten", "fleet data"), ["Paul", "Julia"]),
    ("Crossroads Rail", "TrainFront", "#9333EA", "Logistics & Mobility", "Nürnberg", 2, 30, "de", ["Forge Asset Manager", "Relay Automation"], ("Instandhaltungsplanung", "maintenance planning"), ["Daniel", "Nina"]),
]

# archived accounts: they sit in the archived cluster
ARCHIVED_ACCOUNTS = [
    ("Quartz Telecom", "Radio", "#64748B", "Legacy Pilots 2024", "Essen", 2, 380, "en", ["Brook Event Bus"], ("Netzanalyse-Pilot", "network analytics pilot"), ["Riley", "Robin"]),
    ("Pelican Travel", "Palmtree", "#F97316", "Legacy Pilots 2024", "Lübeck", 2, 330, "mix", ["Ember Analytics Engine"], ("Buchungsdaten-Pilot", "booking data pilot"), ["Marta", "Sara"]),
]

# private space: personal notes, hidden from cross-account views
PERSONAL_ACCOUNTS = [
    ("Learning & Enablement", "GraduationCap", "#8B5CF6", None, None, 3, 6, "mix", [], ("Lernen und Zertifikate", "learning and certifications"), []),
    ("Career & 1:1s", "Briefcase", "#14B8A6", None, None, 3, 9, "mix", [], ("Eins-zu-eins-Gespräche", "one-to-ones"), []),
]
