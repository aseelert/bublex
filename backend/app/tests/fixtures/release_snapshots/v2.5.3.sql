-- Bublex v2.5.3 (commit 9f5aec2, backend 2.5.2): a fresh database of that release with a few rows
-- of fictional example data. Built 2026-12-25 by scripts/release/build_upgrade_snapshot.py;
-- upgraded by scripts/release/check_upgrade.py. Do not edit by hand: build it again.
BEGIN TRANSACTION;
CREATE TABLE account_clusters (
	account_id INTEGER NOT NULL, 
	cluster_id INTEGER NOT NULL, 
	PRIMARY KEY (account_id, cluster_id), 
	FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE, 
	FOREIGN KEY(cluster_id) REFERENCES clusters (id) ON DELETE CASCADE
);
CREATE TABLE account_imports (
	id INTEGER NOT NULL, 
	bundle_id VARCHAR NOT NULL, 
	account_id INTEGER, 
	mode VARCHAR(10) NOT NULL, 
	imported_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	source_json TEXT, 
	counts_json TEXT, 
	audit_note_id INTEGER, 
	PRIMARY KEY (id), 
	FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE SET NULL, 
	FOREIGN KEY(audit_note_id) REFERENCES notes (id) ON DELETE SET NULL
);
CREATE TABLE accounts (
	id INTEGER NOT NULL, 
	name VARCHAR NOT NULL, 
	regional_zuordnung VARCHAR, 
	location_city VARCHAR, 
	location_address VARCHAR, 
	salesforce_opportunities_link VARCHAR, 
	salesforce_opportunities_links TEXT, 
	salesforce_opportunities TEXT, 
	icon_name VARCHAR, 
	color VARCHAR, 
	icon_color VARCHAR, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	archived_at DATETIME, 
	is_personal BOOLEAN DEFAULT '0' NOT NULL, 
	health_cadence_days INTEGER, 
	health_snooze_until DATE, 
	health_override_level VARCHAR, 
	health_override_until DATE, 
	health_note TEXT, 
	PRIMARY KEY (id)
);
INSERT INTO "accounts" VALUES(1,'Acme Retail','North',NULL,NULL,NULL,NULL,NULL,'Building2','#DCEBFF',NULL,'2026-12-25 14:30:01','2026-12-25 14:30:01',NULL,0,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "accounts" VALUES(2,'Bluefield Energy',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'#E3F6E8',NULL,'2026-12-25 14:30:01','2026-12-25 14:30:01',NULL,0,NULL,NULL,NULL,NULL,NULL);
CREATE TABLE action_item_customers (
	action_item_id INTEGER NOT NULL, 
	customer_id INTEGER NOT NULL, 
	PRIMARY KEY (action_item_id, customer_id), 
	FOREIGN KEY(action_item_id) REFERENCES action_items (id) ON DELETE CASCADE, 
	FOREIGN KEY(customer_id) REFERENCES customers (id) ON DELETE CASCADE
);
CREATE TABLE action_item_notes (
	action_item_id INTEGER NOT NULL, 
	note_id INTEGER NOT NULL, 
	PRIMARY KEY (action_item_id, note_id), 
	FOREIGN KEY(action_item_id) REFERENCES action_items (id) ON DELETE CASCADE, 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE CASCADE
);
INSERT INTO "action_item_notes" VALUES(1,1);
CREATE TABLE action_item_persons (
	action_item_id INTEGER NOT NULL, 
	person_id INTEGER NOT NULL, 
	PRIMARY KEY (action_item_id, person_id), 
	FOREIGN KEY(action_item_id) REFERENCES action_items (id) ON DELETE CASCADE, 
	FOREIGN KEY(person_id) REFERENCES persons (id) ON DELETE CASCADE
);
INSERT INTO "action_item_persons" VALUES(1,1);
CREATE TABLE action_items (
	id INTEGER NOT NULL, 
	account_id INTEGER NOT NULL, 
	title VARCHAR NOT NULL, 
	description TEXT, 
	status VARCHAR(11) NOT NULL, 
	due_date DATE, 
	due_time TIME, 
	due_end_time TIME, 
	include_in_calendar BOOLEAN DEFAULT 1 NOT NULL, 
	position INTEGER, 
	parent_recurring_id INTEGER, 
	is_archived BOOLEAN NOT NULL, 
	archived_at DATETIME, 
	archived_by VARCHAR(10), 
	completed_at DATETIME, 
	auto_archive_exempt BOOLEAN NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE, 
	FOREIGN KEY(parent_recurring_id) REFERENCES recurring_action_items (id) ON DELETE SET NULL
);
INSERT INTO "action_items" VALUES(1,1,'Send the pilot plan',NULL,'OPEN','2027-01-12',NULL,NULL,1,0,NULL,0,NULL,NULL,NULL,0,'2026-12-25 14:30:01','2026-12-25 14:30:01');
INSERT INTO "action_items" VALUES(2,2,'Book the site visit',NULL,'COMPLETED',NULL,NULL,NULL,1,0,NULL,0,NULL,NULL,NULL,0,'2026-12-25 14:30:01','2026-12-25 14:30:01');
CREATE TABLE activity_settings (
	id INTEGER NOT NULL, 
	auto_archive_enabled BOOLEAN NOT NULL, 
	auto_archive_days INTEGER NOT NULL, 
	auto_archive_include_cancelled BOOLEAN NOT NULL, 
	last_auto_archive_at DATETIME, 
	last_auto_archive_count INTEGER, 
	stale_account_days INTEGER DEFAULT '30' NOT NULL, 
	stale_opportunity_days INTEGER DEFAULT '14' NOT NULL, 
	due_soon_days INTEGER DEFAULT '7' NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id)
);
CREATE TABLE ai_settings (
	id INTEGER NOT NULL, 
	ollama_base_url VARCHAR(255) NOT NULL, 
	chat_model VARCHAR(100) NOT NULL, 
	embedding_model VARCHAR(100) NOT NULL, 
	rewrite_prompt_de TEXT NOT NULL, 
	rewrite_prompt_en TEXT NOT NULL, 
	summary_prompt TEXT NOT NULL, 
	manager_report_prompt TEXT NOT NULL, 
	action_item_summary_prompt TEXT NOT NULL, 
	title_prompt_de TEXT NOT NULL, 
	title_prompt_en TEXT NOT NULL, 
	rag_chat_prompt TEXT NOT NULL, 
	classification_prompt TEXT NOT NULL, 
	document_summary_prompt TEXT NOT NULL, 
	manager_report_quick_prompts TEXT NOT NULL, 
	linkedin_outreach_prompts TEXT NOT NULL, 
	linkedin_outreach_templates TEXT NOT NULL, 
	linkedin_outreach_products TEXT NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id)
);
CREATE TABLE attachment_marks (
            attachment_id VARCHAR(64) PRIMARY KEY,
            transcript BOOLEAN NOT NULL,
            source VARCHAR(10) NOT NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
CREATE TABLE backup_settings (
	id INTEGER NOT NULL, 
	backup_enabled BOOLEAN NOT NULL, 
	backup_directory VARCHAR(500) NOT NULL, 
	backup_time VARCHAR(5) NOT NULL, 
	retention_days INTEGER NOT NULL, 
	encrypt_backups BOOLEAN DEFAULT 0 NOT NULL, 
	attachment_storage VARCHAR, 
	attachment_folder VARCHAR, 
	last_backup_at DATETIME, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id)
);
CREATE TABLE calendar_imports (
	id INTEGER NOT NULL, 
	uid VARCHAR NOT NULL, 
	note_id INTEGER, 
	summary VARCHAR, 
	source VARCHAR(10) NOT NULL, 
	imported_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE CASCADE
);
CREATE TABLE clusters (
	id INTEGER NOT NULL, 
	name VARCHAR NOT NULL, 
	description VARCHAR, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	archived_at DATETIME, 
	PRIMARY KEY (id)
);
CREATE TABLE customer_accounts (
	customer_id INTEGER NOT NULL, 
	account_id INTEGER NOT NULL, 
	PRIMARY KEY (customer_id, account_id), 
	FOREIGN KEY(customer_id) REFERENCES customers (id) ON DELETE CASCADE, 
	FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE
);
INSERT INTO "customer_accounts" VALUES(1,1);
CREATE TABLE customers (
	id INTEGER NOT NULL, 
	name VARCHAR NOT NULL, 
	title VARCHAR, 
	email VARCHAR, 
	phone VARCHAR, 
	address VARCHAR, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	archived_at DATETIME, 
	PRIMARY KEY (id)
);
INSERT INTO "customers" VALUES(1,'Jordan Lee','Head of IT','jordan.lee@example.com',NULL,NULL,'2026-12-25 14:30:01',NULL);
CREATE TABLE email_capture_settings (
	id INTEGER NOT NULL, 
	watch_folder VARCHAR, 
	default_account_id INTEGER, 
	last_run_at DATETIME, 
	last_run_summary TEXT, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	FOREIGN KEY(default_account_id) REFERENCES accounts (id) ON DELETE SET NULL
);
CREATE TABLE email_captures (
	id INTEGER NOT NULL, 
	message_id VARCHAR NOT NULL, 
	note_id INTEGER, 
	subject VARCHAR, 
	from_address VARCHAR, 
	source VARCHAR(10) NOT NULL, 
	filename VARCHAR, 
	status VARCHAR(10) NOT NULL, 
	detail TEXT, 
	captured_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE CASCADE
);
CREATE TABLE entity_events (
	id INTEGER NOT NULL, 
	entity_type VARCHAR(20) NOT NULL, 
	entity_id INTEGER NOT NULL, 
	account_id INTEGER, 
	label VARCHAR(200), 
	action VARCHAR(10) NOT NULL, 
	changed_fields JSON, 
	source VARCHAR(10) NOT NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id)
);
CREATE TABLE feature_flags (
            key VARCHAR(100) PRIMARY KEY,
            enabled BOOLEAN NOT NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
CREATE TABLE goal_achievement_sources (
	id INTEGER NOT NULL, 
	achievement_id INTEGER NOT NULL, 
	note_id INTEGER, 
	action_item_id INTEGER, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	FOREIGN KEY(achievement_id) REFERENCES goal_achievements (id) ON DELETE CASCADE, 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE SET NULL, 
	FOREIGN KEY(action_item_id) REFERENCES action_items (id) ON DELETE SET NULL
);
CREATE TABLE goal_achievements (
	id INTEGER NOT NULL, 
	goal_id INTEGER NOT NULL, 
	title VARCHAR(500) NOT NULL, 
	description TEXT, 
	achieved_on DATE, 
	note_id INTEGER, 
	action_item_id INTEGER, 
	state VARCHAR(10) DEFAULT 'confirmed' NOT NULL, 
	source VARCHAR(10) DEFAULT 'manual' NOT NULL, 
	score FLOAT, 
	is_archived BOOLEAN DEFAULT '0' NOT NULL, 
	archived_at DATETIME, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_goal_achievement_note UNIQUE (goal_id, note_id), 
	FOREIGN KEY(goal_id) REFERENCES goals (id) ON DELETE CASCADE, 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE SET NULL, 
	FOREIGN KEY(action_item_id) REFERENCES action_items (id) ON DELETE SET NULL
);
INSERT INTO "goal_achievements" VALUES(1,1,'Pilot agreed with Acme Retail',NULL,'2026-12-01',1,NULL,'confirmed','manual',NULL,0,NULL,'2026-12-25 14:30:01','2026-12-25 14:30:01');
CREATE TABLE goal_groups (
	id INTEGER NOT NULL, 
	year INTEGER NOT NULL, 
	name VARCHAR(60) NOT NULL, 
	position INTEGER DEFAULT '0' NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_goal_group_year_name UNIQUE (year, name)
);
CREATE TABLE goal_review_runs (
	id INTEGER NOT NULL, 
	year INTEGER NOT NULL, 
	status VARCHAR(10) DEFAULT 'running' NOT NULL, 
	stage VARCHAR(12) DEFAULT 'evidence' NOT NULL, 
	progress_done INTEGER DEFAULT '0' NOT NULL, 
	progress_total INTEGER DEFAULT '0' NOT NULL, 
	scan BOOLEAN DEFAULT '0' NOT NULL, 
	model VARCHAR(120), 
	summary_md TEXT, 
	plan_json TEXT, 
	error TEXT, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	finished_at DATETIME, 
	PRIMARY KEY (id)
);
CREATE TABLE goals (
	id INTEGER NOT NULL, 
	title VARCHAR(200) NOT NULL, 
	goal_text TEXT, 
	year INTEGER NOT NULL, 
	status VARCHAR(12) DEFAULT 'active' NOT NULL, 
	group_id INTEGER, 
	position INTEGER DEFAULT '0' NOT NULL, 
	is_archived BOOLEAN DEFAULT '0' NOT NULL, 
	archived_at DATETIME, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	FOREIGN KEY(group_id) REFERENCES goal_groups (id) ON DELETE SET NULL
);
INSERT INTO "goals" VALUES(1,'Grow the retail accounts','Two new pilots in 2027.',2027,'active',NULL,0,0,NULL,'2026-12-25 14:30:01','2026-12-25 14:30:01');
CREATE TABLE linkedin_contacts (
	id INTEGER NOT NULL, 
	account_id INTEGER NOT NULL, 
	name VARCHAR NOT NULL, 
	title VARCHAR, 
	linkedin_url VARCHAR, 
	customer_id INTEGER, 
	status VARCHAR, 
	notes TEXT, 
	status_changed_at DATETIME, 
	info TEXT, 
	info_tldr TEXT, 
	info_updated_at DATETIME, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE, 
	FOREIGN KEY(customer_id) REFERENCES customers (id) ON DELETE SET NULL
);
CREATE TABLE linkedin_outreaches (
	id INTEGER NOT NULL, 
	account_id INTEGER NOT NULL, 
	contact_id INTEGER, 
	recipient_name VARCHAR, 
	message TEXT NOT NULL, 
	prompt_name VARCHAR, 
	template_names VARCHAR, 
	product_names VARCHAR, 
	llm_model_used VARCHAR, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE, 
	FOREIGN KEY(contact_id) REFERENCES linkedin_contacts (id) ON DELETE SET NULL
);
CREATE TABLE mcp_settings (
	id INTEGER NOT NULL, 
	token VARCHAR(128) NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	regenerated_at DATETIME, 
	PRIMARY KEY (id)
);
CREATE TABLE note_assignments (
	note_id INTEGER NOT NULL, 
	person_id INTEGER NOT NULL, 
	PRIMARY KEY (note_id, person_id), 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE CASCADE, 
	FOREIGN KEY(person_id) REFERENCES persons (id) ON DELETE CASCADE
);
INSERT INTO "note_assignments" VALUES(1,1);
CREATE TABLE note_customers (
	note_id INTEGER NOT NULL, 
	customer_id INTEGER NOT NULL, 
	PRIMARY KEY (note_id, customer_id), 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE CASCADE, 
	FOREIGN KEY(customer_id) REFERENCES customers (id) ON DELETE CASCADE
);
INSERT INTO "note_customers" VALUES(1,1);
CREATE TABLE note_images (
	id VARCHAR NOT NULL, 
	note_id INTEGER, 
	filename VARCHAR NOT NULL, 
	mime_type VARCHAR NOT NULL, 
	data BLOB NOT NULL, 
	storage_path VARCHAR, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL, 
	kind VARCHAR, 
	size_bytes INTEGER, 
	vectorize BOOLEAN, 
	extracted_text TEXT, 
	extraction_status VARCHAR, 
	original_filename VARCHAR, 
	PRIMARY KEY (id), 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE CASCADE
);
CREATE TABLE note_links (
	id INTEGER NOT NULL, 
	source_note_id INTEGER NOT NULL, 
	target_note_id INTEGER NOT NULL, 
	link_type VARCHAR NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	CONSTRAINT unique_note_link UNIQUE (source_note_id, target_note_id, link_type), 
	FOREIGN KEY(source_note_id) REFERENCES notes (id) ON DELETE CASCADE, 
	FOREIGN KEY(target_note_id) REFERENCES notes (id) ON DELETE CASCADE
);
CREATE TABLE note_tags (
	note_id INTEGER NOT NULL, 
	tag_name VARCHAR NOT NULL, 
	PRIMARY KEY (note_id, tag_name), 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE CASCADE
);
INSERT INTO "note_tags" VALUES(1,'pilot');
INSERT INTO "note_tags" VALUES(4,'onsite');
CREATE TABLE note_templates (
	id INTEGER NOT NULL, 
	name VARCHAR NOT NULL, 
	description TEXT, 
	content_template TEXT NOT NULL, 
	meeting_type VARCHAR NOT NULL, 
	default_tags JSON, 
	is_system BOOLEAN, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	UNIQUE (name)
);
INSERT INTO "note_templates" VALUES(1,'Kickoff Meeting','Initial project or engagement kickoff meeting','# Kickoff Meeting - {{account_name}}

**Date:** {{date}}  
**Attendees:** {{attendees}}

## Meeting Objectives
- 

## Agenda
1. Introductions
2. Project Overview
3. Goals and Success Criteria
4. Timeline and Milestones
5. Roles and Responsibilities
6. Next Steps

## Discussion Notes

### Introductions
- 

### Project Overview
- 

### Goals and Success Criteria
- 

### Timeline and Milestones
- 

### Roles and Responsibilities
- 

## Action Items
- [ ] 

## Next Meeting
- **Date:** 
- **Topics:** 

## Additional Notes
- 
','onsite','["kickoff"]',1,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "note_templates" VALUES(2,'Status Update','Regular project status update meeting','# Status Update - {{account_name}}

**Date:** {{date}}  
**Attendees:** {{attendees}}  
**Previous Notes:** {{previous_notes}}

## Status Summary
- **Overall Status:** 🟢 On Track / 🟡 At Risk / 🔴 Blocked
- **Progress:** 

## Completed Since Last Meeting
- 

## In Progress
- 

## Upcoming / Planned
- 

## Blockers / Issues
- 

## Decisions Made
- 

## Action Items
- [ ] 

## Next Steps
- 

## Next Meeting
- **Date:** 
- **Topics:** 
','online','["status-update"]',1,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "note_templates" VALUES(3,'Technical Review','Technical architecture or solution review','# Technical Review - {{account_name}}

**Date:** {{date}}  
**Attendees:** {{attendees}}

## Review Scope
- 

## Current Architecture
- 

## Proposed Changes
- 

## Technical Discussion

### Architecture
- 

### Performance Considerations
- 

### Security Considerations
- 

### Scalability
- 

### Integration Points
- 

## Decisions Made
- 

## Open Questions
- 

## Action Items
- [ ] 

## Follow-up
- 
','online','["technical-review", "architecture"]',1,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "note_templates" VALUES(4,'Customer Demo','Product demonstration or proof of concept','# Customer Demo - {{account_name}}

**Date:** {{date}}  
**Attendees:** {{attendees}}

## Demo Objectives
- 

## Demo Agenda
1. 
2. 
3. 

## Demo Notes

### Feature 1
- **Demonstrated:** 
- **Customer Feedback:** 
- **Questions:** 

### Feature 2
- **Demonstrated:** 
- **Customer Feedback:** 
- **Questions:** 

## Customer Reactions
- 

## Questions & Answers
- **Q:** 
  **A:** 

## Next Steps
- [ ] 

## Follow-up Items
- 
','online','["demo", "poc"]',1,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "note_templates" VALUES(5,'Requirements Gathering','Gathering and documenting customer requirements','# Requirements Gathering - {{account_name}}

**Date:** {{date}}  
**Attendees:** {{attendees}}

## Business Context
- 

## Current State
- **Current Solution:** 
- **Pain Points:** 
- **Limitations:** 

## Requirements

### Functional Requirements
1. 
2. 
3. 

### Non-Functional Requirements
- **Performance:** 
- **Security:** 
- **Scalability:** 
- **Availability:** 

### Integration Requirements
- 

### Data Requirements
- 

## Success Criteria
- 

## Constraints
- **Budget:** 
- **Timeline:** 
- **Technical:** 

## Assumptions
- 

## Open Questions
- 

## Action Items
- [ ] 

## Next Steps
- 
','online','["requirements"]',1,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "note_templates" VALUES(6,'Internal Planning','Internal team planning and strategy session','# Internal Planning - {{account_name}}

**Date:** {{date}}  
**Attendees:** {{attendees}}

## Meeting Purpose
- 

## Current Situation
- 

## Discussion Topics

### Topic 1
- 

### Topic 2
- 

### Topic 3
- 

## Decisions Made
- 

## Strategy
- 

## Resource Allocation
- 

## Timeline
- 

## Risks
- 

## Action Items
- [ ] 

## Next Steps
- 
','internal','["planning", "internal"]',1,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "note_templates" VALUES(7,'Partner Meeting','Meeting with business partners or consultants','# Partner Meeting - {{account_name}}

**Date:** {{date}}  
**Attendees:** {{attendees}}  
**Partner:** 

## Meeting Objectives
- 

## Discussion Topics

### Collaboration Opportunities
- 

### Current Engagement
- 

### Challenges
- 

### Solutions
- 

## Partner Feedback
- 

## Joint Action Items
- [ ] 

## Next Steps
- 

## Follow-up
- **Date:** 
- **Topics:** 
','partner','["partner"]',1,'2026-12-25 14:30:00','2026-12-25 14:30:00');
CREATE TABLE note_versions (
	id INTEGER NOT NULL, 
	note_id INTEGER NOT NULL, 
	version_number INTEGER NOT NULL, 
	title VARCHAR NOT NULL, 
	content TEXT, 
	created_by VARCHAR, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	change_summary TEXT, 
	PRIMARY KEY (id), 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE CASCADE
);
CREATE TABLE notes (
	id INTEGER NOT NULL, 
	account_id INTEGER NOT NULL, 
	title VARCHAR NOT NULL, 
	content TEXT, 
	due_date DATE, 
	position INTEGER, 
	meeting_type VARCHAR NOT NULL, 
	is_archived BOOLEAN NOT NULL, 
	is_sensitive BOOLEAN NOT NULL, 
	location_visited BOOLEAN, 
	location_city VARCHAR, 
	location_address VARCHAR, 
	embedding_status VARCHAR(10), 
	embedding_error TEXT, 
	embedding_indexed_at DATETIME, 
	embedding_model VARCHAR, 
	parent_note_id INTEGER, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	deleted_at DATETIME, 
	PRIMARY KEY (id), 
	FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE, 
	FOREIGN KEY(parent_note_id) REFERENCES notes (id) ON DELETE SET NULL
);
INSERT INTO "notes" VALUES(1,1,'Kick-off with Acme Retail','<p>Agreed on the pilot scope. Next meeting on 12.01.2027.</p>',NULL,0,'customer',0,0,0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'2026-12-25 14:30:01','2026-12-25 14:30:01',NULL);
INSERT INTO "notes" VALUES(2,1,'Pricing details','<p>Discount discussed, see the offer.</p>',NULL,1,'internal',0,1,0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'2026-12-25 14:30:01','2026-12-25 14:30:01',NULL);
INSERT INTO "notes" VALUES(3,1,'Status before the pilot','<p>Old status.</p>',NULL,2,'internal',1,0,0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'2026-12-25 14:30:01','2026-12-25 14:30:01',NULL);
INSERT INTO "notes" VALUES(4,2,'Site visit at Bluefield Energy','<p>Walked through the data centre.</p>',NULL,0,'onsite',0,0,0,'Hamburg',NULL,NULL,NULL,NULL,NULL,NULL,'2026-12-25 14:30:01','2026-12-25 14:30:01',NULL);
CREATE TABLE notification_states (
	id INTEGER NOT NULL, 
	"key" VARCHAR(200) NOT NULL, 
	dismissed_at DATETIME NOT NULL, 
	snooze_until DATETIME, 
	PRIMARY KEY (id), 
	UNIQUE ("key")
);
CREATE TABLE opportunities (
	id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, 
	account_id INTEGER NOT NULL, 
	title VARCHAR(500) NOT NULL, 
	link VARCHAR(2000) NOT NULL, 
	archived BOOLEAN DEFAULT '0' NOT NULL, 
	stage VARCHAR, 
	outcome VARCHAR, 
	amount FLOAT, 
	currency VARCHAR(3), 
	last_checked DATE, 
	sf_id VARCHAR, 
	position INTEGER DEFAULT '0' NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE
);
INSERT INTO "opportunities" VALUES(1,1,'Acme Retail pilot','https://crm.example.com/opportunity/1',0,'propose',NULL,25000.0,'EUR',NULL,NULL,0,'2026-12-25 14:30:01','2026-12-25 14:30:01');
CREATE TABLE opportunity_action_items (
	opportunity_id INTEGER NOT NULL, 
	action_item_id INTEGER NOT NULL, 
	PRIMARY KEY (opportunity_id, action_item_id), 
	FOREIGN KEY(opportunity_id) REFERENCES opportunities (id) ON DELETE CASCADE, 
	FOREIGN KEY(action_item_id) REFERENCES action_items (id) ON DELETE CASCADE
);
CREATE TABLE opportunity_notes (
	opportunity_id INTEGER NOT NULL, 
	note_id INTEGER NOT NULL, 
	PRIMARY KEY (opportunity_id, note_id), 
	FOREIGN KEY(opportunity_id) REFERENCES opportunities (id) ON DELETE CASCADE, 
	FOREIGN KEY(note_id) REFERENCES notes (id) ON DELETE CASCADE
);
INSERT INTO "opportunity_notes" VALUES(1,1);
CREATE TABLE person_accounts (
	person_id INTEGER NOT NULL, 
	account_id INTEGER NOT NULL, 
	PRIMARY KEY (person_id, account_id), 
	FOREIGN KEY(person_id) REFERENCES persons (id) ON DELETE CASCADE, 
	FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE
);
INSERT INTO "person_accounts" VALUES(1,1);
INSERT INTO "person_accounts" VALUES(2,1);
INSERT INTO "person_accounts" VALUES(2,2);
CREATE TABLE persons (
	id INTEGER NOT NULL, 
	name VARCHAR NOT NULL, 
	role_type VARCHAR, 
	role_id INTEGER, 
	show_in_main_filter BOOLEAN NOT NULL, 
	title VARCHAR, 
	email VARCHAR, 
	phone VARCHAR, 
	address VARCHAR, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	archived_at DATETIME, 
	PRIMARY KEY (id), 
	FOREIGN KEY(role_id) REFERENCES roles (id)
);
INSERT INTO "persons" VALUES(1,'Alex Morgan',NULL,NULL,1,'Solution Architect','alex.morgan@example.com',NULL,NULL,'2026-12-25 14:30:01',NULL);
INSERT INTO "persons" VALUES(2,'Priya Nair',NULL,NULL,0,'Account Manager','priya.nair@example.com',NULL,NULL,'2026-12-25 14:30:01',NULL);
CREATE TABLE product_highlights (
	id INTEGER NOT NULL, 
	product_name VARCHAR(200) NOT NULL, 
	is_competitor BOOLEAN NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id)
);
CREATE TABLE prompt_assignments (
            application VARCHAR(50) PRIMARY KEY,
            prompt_id INTEGER,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
CREATE TABLE prompts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name VARCHAR(200) NOT NULL,
            application VARCHAR(50) NOT NULL,
            language VARCHAR(10),
            model_hint VARCHAR(100),
            description VARCHAR(500),
            body TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
CREATE TABLE recent_items (
	id INTEGER NOT NULL, 
	user_id VARCHAR NOT NULL, 
	item_type VARCHAR NOT NULL, 
	item_id INTEGER NOT NULL, 
	accessed_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	CONSTRAINT unique_recent_item UNIQUE (user_id, item_type, item_id)
);
CREATE TABLE recurring_action_items (
	id INTEGER NOT NULL, 
	account_id INTEGER NOT NULL, 
	title VARCHAR NOT NULL, 
	description TEXT, 
	recurrence_pattern VARCHAR(9) NOT NULL, 
	recurrence_day INTEGER, 
	is_active BOOLEAN NOT NULL, 
	is_archived BOOLEAN NOT NULL, 
	last_generated_date DATE, 
	next_generation_date DATE NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE
);
CREATE TABLE roles (
	id INTEGER NOT NULL, 
	name VARCHAR NOT NULL, 
	description VARCHAR, 
	color VARCHAR, 
	icon_name VARCHAR, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id)
);
INSERT INTO "roles" VALUES(1,'CrossSalesManager',NULL,NULL,NULL,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "roles" VALUES(2,'SalesProfessional',NULL,NULL,NULL,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "roles" VALUES(3,'ATL',NULL,NULL,NULL,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "roles" VALUES(4,'DataPlatformSales',NULL,NULL,NULL,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "roles" VALUES(5,'AITechsales',NULL,NULL,NULL,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "roles" VALUES(6,'DataTechsales',NULL,NULL,NULL,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "roles" VALUES(7,'BusinessAutomationTechsales',NULL,NULL,NULL,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "roles" VALUES(8,'SecurityTechsales',NULL,NULL,NULL,'2026-12-25 14:30:00','2026-12-25 14:30:00');
INSERT INTO "roles" VALUES(9,'Architect',NULL,NULL,NULL,'2026-12-25 14:30:00','2026-12-25 14:30:00');
CREATE TABLE saved_views (
	id INTEGER NOT NULL, 
	scope VARCHAR(20) NOT NULL, 
	name VARCHAR(80) NOT NULL, 
	filters JSON NOT NULL, 
	position INTEGER NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_saved_views_scope_name UNIQUE (scope, name)
);
CREATE TABLE schema_migrations (
    id VARCHAR(100) PRIMARY KEY,
    description VARCHAR(500),
    status VARCHAR(20) NOT NULL,
    applied_at DATETIME,
    duration_ms INTEGER,
    backend_version VARCHAR(50),
    git_commit VARCHAR(50),
    git_branch VARCHAR(200),
    checksum VARCHAR(64),
    error TEXT
);
INSERT INTO "schema_migrations" VALUES('0001_baseline_schema','Baseline: existing idempotent schema upgrades (columns, association tables, legacy conversions)','applied','2026-12-25 14:30:00',2,'2.5.2',NULL,NULL,'436b33dc1911943c',NULL);
INSERT INTO "schema_migrations" VALUES('0002_feature_flags','Add feature_flags table for admin feature toggles (new table, no existing data touched)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'d890aa36add70831',NULL);
INSERT INTO "schema_migrations" VALUES('0003_prompt_library','Add prompts table for custom prompts and language variants (new table, built-in prompts untouched)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'ef73e280be2931b8',NULL);
INSERT INTO "schema_migrations" VALUES('0004_prompt_assignments','Add prompt_assignments table: which custom prompt each AI application uses (new table)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'bc22ea9f29465edc',NULL);
INSERT INTO "schema_migrations" VALUES('0005_attachment_marks','Add attachment_marks table: transcript marks/auto-detection per attachment (new table, note_images untouched)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'61b27cc5cba768f2',NULL);
INSERT INTO "schema_migrations" VALUES('0006_recurring_action_items_schema','Rebuild recurring_action_items to the current shape (fixes account deletion on older databases); the old table is kept as recurring_action_items_legacy','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'f150fdcdf38aba12',NULL);
INSERT INTO "schema_migrations" VALUES('0007_manager_report_quick_prompts','Upgrade unedited Manager Report quick questions to the new {accounts}/{period} defaults (customised lists untouched)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'c692e51e9401395a',NULL);
INSERT INTO "schema_migrations" VALUES('0008_seed_system_templates','Seed the built-in note templates if missing (custom templates untouched)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'3ebd06585dc015c2',NULL);
INSERT INTO "schema_migrations" VALUES('0009_archive_activities','Add is_archived/archived_at to action_items and is_archived to recurring_action_items (existing rows stay active)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'295e092d684e943f',NULL);
INSERT INTO "schema_migrations" VALUES('0010_auto_archive_activities','Add completed_at/archived_by/auto_archive_exempt to action_items (backfilled) and the activity_settings table','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'1e83e69eea826b8e',NULL);
INSERT INTO "schema_migrations" VALUES('0011_opportunities_table','Move opportunities from the accounts JSON column into opportunities / opportunity_notes / opportunity_action_items (stable ids); the JSON column is kept as a rollback copy','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'4254d2fe210202c3',NULL);
INSERT INTO "schema_migrations" VALUES('0012_orphan_cleanup','Repair rows that reference a missing parent (left by SQLite not enforcing foreign keys); counts are logged','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'94f8277ba7b31310',NULL);
INSERT INTO "schema_migrations" VALUES('0013_notes_fts','Add FTS5 index over note title/content/tags with sync triggers and backfill (additive)','applied','2026-12-25 14:30:00',1,'2.5.2',NULL,NULL,'2a8b9ec755504217',NULL);
INSERT INTO "schema_migrations" VALUES('0014_note_embedding_status','Add notes.embedding_status/error/indexed_at/model: per-note vector index state for background indexing (additive)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'097f8362b0270c0c',NULL);
INSERT INTO "schema_migrations" VALUES('0015_summary_prompt_related_notes','Upgrade the unedited AI Summary prompt to the version that covers related notes (edited prompts untouched)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'de17223bc1ab5c79',NULL);
INSERT INTO "schema_migrations" VALUES('0016_performance_indexes','Add indexes on join tables and notes (account, archived, position) so lookups stop scanning whole tables (indexes only)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'46dc18fc6d74c5d0',NULL);
INSERT INTO "schema_migrations" VALUES('0017_email_capture','Add the email_captures and email_capture_settings tables (e-mail capture, duplicate detection by Message-ID)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'41a6ff2d61301504',NULL);
INSERT INTO "schema_migrations" VALUES('0018_saved_views','Add the saved_views table (filter presets / smart lists stored on the server)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'bd859317a95a224d',NULL);
INSERT INTO "schema_migrations" VALUES('0019_backup_encryption','Add backup_settings.encrypt_backups (default off): optional encryption of new backup files (additive)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'07e215c1bc5865d6',NULL);
INSERT INTO "schema_migrations" VALUES('0020_calendar_imports','Add the calendar_imports table (duplicate detection by UID when importing .ics events)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'f80bbc6a7e9ec257',NULL);
INSERT INTO "schema_migrations" VALUES('0021_mcp_token','Add the mcp_settings table (persistent bearer token for the /mcp endpoint)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'c5e8a903911ee03e',NULL);
INSERT INTO "schema_migrations" VALUES('0022_notification_state','Add the notification_states table (dismissed/snoozed notifications) and the stale/due-soon thresholds on activity_settings','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'3230bc7d6682f35a',NULL);
INSERT INTO "schema_migrations" VALUES('0023_activity_due_time','Add the optional action_items.due_time and due_end_time columns (timed calendar entries)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'f508547eb2503a7f',NULL);
INSERT INTO "schema_migrations" VALUES('0024_account_export_import','Add the account_imports table (audit trail of imported account bundles)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'a8eb0d66d856e314',NULL);
INSERT INTO "schema_migrations" VALUES('0025_activity_include_in_calendar','Add action_items.include_in_calendar (default true: existing activities stay in the calendar)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'5ec35808457c3135',NULL);
INSERT INTO "schema_migrations" VALUES('0026_person_contact_fields','Add persons.title/email/phone/address (nullable; existing people stay empty)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'b804e74f17229867',NULL);
INSERT INTO "schema_migrations" VALUES('0027_linkedin_outreach','Add ai_settings.linkedin_outreach_prompts/templates/products with the shipped defaults','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'3aa836c8917c5c71',NULL);
INSERT INTO "schema_migrations" VALUES('0028_archive_entities','Add archived_at to accounts/persons/customers/clusters (nullable; everything stays active)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'82a06ce9b543facb',NULL);
INSERT INTO "schema_migrations" VALUES('0029_account_health_settings','Add accounts.health_cadence_days / health_snooze_until / health_override_level / health_override_until / health_note (all NULL = automatic)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'55c265bca7383118',NULL);
INSERT INTO "schema_migrations" VALUES('0030_personal_accounts','Add accounts.is_personal and user_preferences.hide_personal_accounts (both default 0)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'ebe5a170d8d3e95d',NULL);
INSERT INTO "schema_migrations" VALUES('0031_attachment_storage','Add note_images.storage_path and backup_settings.attachment_storage / attachment_folder (NULL = keep attachments in the database)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'5a57deac641d37e2',NULL);
INSERT INTO "schema_migrations" VALUES('0032_neutral_product_names','Replace vendor product examples in the shipped AI defaults (prompts, LinkedIn templates and product presets) by fictional names; only rows that still equal the old default','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'8a32b48655a6843b',NULL);
INSERT INTO "schema_migrations" VALUES('0033_perf_indexes','Indexes: opportunities(stage, archived+stage, last_checked), customers(email), action_items(status, is_archived, due_date)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'82fe146eabd088f2',NULL);
INSERT INTO "schema_migrations" VALUES('0034_entity_events','Add the entity_events table (append-only change history of accounts, activities, opportunities, people, customers and notes)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'9843d34e789a6a4a',NULL);
INSERT INTO "schema_migrations" VALUES('0035_goals','Add the goals and goal_achievements tables and user_preferences.goal_tool_url / goal_tool_label (yearly goals)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'ac04b937776b8937',NULL);
INSERT INTO "schema_migrations" VALUES('0036_goal_groups','Add goal_groups (per year) and goals.group_id (group goals: Business Outcomes, Skills, Behaviors, ...)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'7d5ede814178fdf2',NULL);
INSERT INTO "schema_migrations" VALUES('0037_goal_activities','Add goal_achievements.action_item_id (achievements found in completed activities)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'67db4ab9951f6fb9',NULL);
INSERT INTO "schema_migrations" VALUES('0038_goal_review','Add goal_review_runs and goal_achievement_sources (year review of the goals)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'f14bab2cb1807c3b',NULL);
INSERT INTO "schema_migrations" VALUES('0039_sponsor_state','Add sponsor_state and record how many notes exist now (free note limit: existing databases keep their count)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'55311164767c0659',NULL);
INSERT INTO "schema_migrations" VALUES('0040_note_deleted_at','Add deleted_at to notes for Recently deleted (nullable; every existing note stays)','applied','2026-12-25 14:30:00',0,'2.5.2',NULL,NULL,'2e364f11055f55bf',NULL);
CREATE TABLE sponsor_state (
	"key" VARCHAR(50) NOT NULL, 
	value VARCHAR(200) NOT NULL, 
	PRIMARY KEY ("key")
);
INSERT INTO "sponsor_state" VALUES('grandfathered_notes','0');
ANALYZE "sqlite_master";
INSERT INTO "sqlite_stat1" VALUES('schema_migrations','sqlite_autoindex_schema_migrations_1','40 1');
INSERT INTO "sqlite_stat1" VALUES('roles','ix_roles_id','9 1');
INSERT INTO "sqlite_stat1" VALUES('roles','ix_roles_name','9 1');
INSERT INTO "sqlite_stat1" VALUES('notes_fts_config','notes_fts_config','1 1');
INSERT INTO "sqlite_stat1" VALUES('sponsor_state','sqlite_autoindex_sponsor_state_1','1 1');
INSERT INTO "sqlite_stat1" VALUES('note_templates','ix_note_templates_id','7 1');
INSERT INTO "sqlite_stat1" VALUES('note_templates','sqlite_autoindex_note_templates_1','7 1');
CREATE TABLE user_favorites (
	id INTEGER NOT NULL, 
	user_id VARCHAR NOT NULL, 
	item_type VARCHAR NOT NULL, 
	item_id INTEGER NOT NULL, 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id), 
	CONSTRAINT unique_favorite UNIQUE (user_id, item_type, item_id)
);
CREATE TABLE user_preferences (
	id INTEGER NOT NULL, 
	mask_account_names BOOLEAN NOT NULL, 
	only_accounts_with_notes BOOLEAN NOT NULL, 
	hide_personal_accounts BOOLEAN DEFAULT '0' NOT NULL, 
	selected_chat_model VARCHAR(100), 
	goal_tool_url VARCHAR(2000), 
	goal_tool_label VARCHAR(100), 
	created_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, 
	PRIMARY KEY (id)
);
CREATE INDEX ix_accounts_regional_zuordnung ON accounts (regional_zuordnung);
CREATE INDEX ix_accounts_archived_at ON accounts (archived_at);
CREATE INDEX ix_accounts_name ON accounts (name);
CREATE INDEX ix_accounts_id ON accounts (id);
CREATE INDEX ix_user_favorites_user_id ON user_favorites (user_id);
CREATE INDEX ix_user_favorites_id ON user_favorites (id);
CREATE INDEX ix_recent_items_user_id ON recent_items (user_id);
CREATE INDEX ix_recent_items_id ON recent_items (id);
CREATE INDEX ix_customers_id ON customers (id);
CREATE INDEX ix_customers_name ON customers (name);
CREATE INDEX ix_customers_email ON customers (email);
CREATE INDEX ix_customers_archived_at ON customers (archived_at);
CREATE INDEX ix_user_preferences_id ON user_preferences (id);
CREATE INDEX ix_ai_settings_id ON ai_settings (id);
CREATE INDEX ix_clusters_archived_at ON clusters (archived_at);
CREATE UNIQUE INDEX ix_clusters_name ON clusters (name);
CREATE INDEX ix_clusters_id ON clusters (id);
CREATE UNIQUE INDEX ix_roles_name ON roles (name);
CREATE INDEX ix_roles_id ON roles (id);
CREATE INDEX ix_product_highlights_is_competitor ON product_highlights (is_competitor);
CREATE UNIQUE INDEX ix_product_highlights_product_name ON product_highlights (product_name);
CREATE INDEX ix_product_highlights_id ON product_highlights (id);
CREATE INDEX ix_backup_settings_id ON backup_settings (id);
CREATE INDEX ix_activity_settings_id ON activity_settings (id);
CREATE INDEX ix_saved_views_id ON saved_views (id);
CREATE INDEX ix_saved_views_scope ON saved_views (scope);
CREATE INDEX ix_notification_states_dismissed_at ON notification_states (dismissed_at);
CREATE INDEX ix_entity_events_account_id ON entity_events (account_id);
CREATE INDEX ix_entity_events_created_at ON entity_events (created_at);
CREATE INDEX ix_entity_events_entity ON entity_events (entity_type, entity_id);
CREATE INDEX ix_entity_events_id ON entity_events (id);
CREATE INDEX ix_goal_groups_id ON goal_groups (id);
CREATE INDEX ix_goal_groups_year ON goal_groups (year);
CREATE INDEX ix_goal_review_runs_id ON goal_review_runs (id);
CREATE INDEX ix_goal_review_runs_year ON goal_review_runs (year);
CREATE INDEX ix_note_templates_id ON note_templates (id);
CREATE INDEX ix_notes_is_sensitive ON notes (is_sensitive);
CREATE INDEX ix_notes_position ON notes (position);
CREATE INDEX ix_notes_due_date ON notes (due_date);
CREATE INDEX ix_notes_account_id ON notes (account_id);
CREATE INDEX ix_notes_id ON notes (id);
CREATE INDEX ix_notes_account_archived_position ON notes (account_id, is_archived, position);
CREATE INDEX ix_notes_embedding_status ON notes (embedding_status);
CREATE INDEX ix_notes_deleted_at ON notes (deleted_at);
CREATE INDEX ix_notes_is_archived ON notes (is_archived);
CREATE INDEX ix_persons_archived_at ON persons (archived_at);
CREATE INDEX ix_persons_role_type ON persons (role_type);
CREATE INDEX ix_persons_show_in_main_filter ON persons (show_in_main_filter);
CREATE INDEX ix_persons_role_id ON persons (role_id);
CREATE INDEX ix_persons_name ON persons (name);
CREATE INDEX ix_persons_id ON persons (id);
CREATE INDEX ix_opportunities_last_checked ON opportunities (last_checked);
CREATE INDEX ix_opportunities_sf_id ON opportunities (sf_id);
CREATE INDEX ix_opportunities_id ON opportunities (id);
CREATE INDEX ix_opportunities_stage ON opportunities (stage);
CREATE INDEX ix_opportunities_archived_stage ON opportunities (archived, stage);
CREATE INDEX ix_opportunities_account_id ON opportunities (account_id);
CREATE INDEX ix_recurring_action_items_next_generation_date ON recurring_action_items (next_generation_date);
CREATE INDEX ix_recurring_action_items_is_archived ON recurring_action_items (is_archived);
CREATE INDEX ix_recurring_action_items_is_active ON recurring_action_items (is_active);
CREATE INDEX ix_recurring_action_items_account_id ON recurring_action_items (account_id);
CREATE INDEX ix_recurring_action_items_recurrence_pattern ON recurring_action_items (recurrence_pattern);
CREATE INDEX ix_recurring_action_items_id ON recurring_action_items (id);
CREATE INDEX ix_email_capture_settings_id ON email_capture_settings (id);
CREATE INDEX ix_linkedin_contacts_id ON linkedin_contacts (id);
CREATE INDEX ix_linkedin_contacts_account_id ON linkedin_contacts (account_id);
CREATE INDEX ix_goals_year_archived ON goals (year, is_archived);
CREATE INDEX ix_goals_group_id ON goals (group_id);
CREATE INDEX ix_goals_id ON goals (id);
CREATE INDEX ix_note_assignments_person_id ON note_assignments (person_id);
CREATE INDEX ix_note_tags_tag_name ON note_tags (tag_name);
CREATE INDEX ix_note_images_id ON note_images (id);
CREATE INDEX ix_note_images_note_id ON note_images (note_id);
CREATE INDEX ix_note_versions_note_id ON note_versions (note_id);
CREATE INDEX ix_note_versions_version_number ON note_versions (version_number);
CREATE INDEX ix_note_versions_id ON note_versions (id);
CREATE INDEX ix_note_versions_created_at ON note_versions (created_at);
CREATE INDEX ix_note_customers_customer_id ON note_customers (customer_id);
CREATE INDEX ix_action_items_status ON action_items (status);
CREATE INDEX ix_action_items_parent_recurring_id ON action_items (parent_recurring_id);
CREATE INDEX ix_action_items_id ON action_items (id);
CREATE INDEX ix_action_items_due_date ON action_items (due_date);
CREATE INDEX ix_action_items_status_archived_due ON action_items (status, is_archived, due_date);
CREATE INDEX ix_action_items_is_archived ON action_items (is_archived);
CREATE INDEX ix_action_items_account_id ON action_items (account_id);
CREATE INDEX ix_action_items_position ON action_items (position);
CREATE INDEX ix_opportunity_notes_note_id ON opportunity_notes (note_id);
CREATE INDEX ix_email_captures_message_id ON email_captures (message_id);
CREATE INDEX ix_email_captures_id ON email_captures (id);
CREATE INDEX ix_email_captures_note_id ON email_captures (note_id);
CREATE INDEX ix_calendar_imports_id ON calendar_imports (id);
CREATE INDEX ix_calendar_imports_note_id ON calendar_imports (note_id);
CREATE INDEX ix_calendar_imports_uid ON calendar_imports (uid);
CREATE INDEX ix_account_imports_id ON account_imports (id);
CREATE INDEX ix_account_imports_bundle_id ON account_imports (bundle_id);
CREATE INDEX ix_account_imports_account_id ON account_imports (account_id);
CREATE INDEX ix_linkedin_outreaches_account_id ON linkedin_outreaches (account_id);
CREATE INDEX ix_linkedin_outreaches_contact_id ON linkedin_outreaches (contact_id);
CREATE INDEX ix_linkedin_outreaches_id ON linkedin_outreaches (id);
CREATE INDEX ix_note_links_id ON note_links (id);
CREATE INDEX ix_note_links_source_note_id ON note_links (source_note_id);
CREATE INDEX ix_note_links_target_note_id ON note_links (target_note_id);
CREATE INDEX ix_action_item_customers_customer_id ON action_item_customers (customer_id);
CREATE INDEX ix_action_item_notes_note_id ON action_item_notes (note_id);
CREATE INDEX ix_action_item_persons_person_id ON action_item_persons (person_id);
CREATE INDEX ix_opportunity_action_items_action_item_id ON opportunity_action_items (action_item_id);
CREATE INDEX ix_goal_achievements_id ON goal_achievements (id);
CREATE INDEX ix_goal_achievements_action_item_id ON goal_achievements (action_item_id);
CREATE INDEX ix_goal_achievements_goal_id ON goal_achievements (goal_id);
CREATE INDEX ix_goal_achievements_note_id ON goal_achievements (note_id);
CREATE UNIQUE INDEX uq_goal_achievement_activity ON goal_achievements (goal_id, action_item_id);
CREATE UNIQUE INDEX uq_goal_achievement_source_note ON goal_achievement_sources (achievement_id, note_id);
CREATE UNIQUE INDEX uq_goal_achievement_source_activity ON goal_achievement_sources (achievement_id, action_item_id);
CREATE INDEX ix_goal_achievement_sources_id ON goal_achievement_sources (id);
CREATE INDEX ix_goal_achievement_sources_note_id ON goal_achievement_sources (note_id);
CREATE INDEX ix_goal_achievement_sources_achievement_id ON goal_achievement_sources (achievement_id);
CREATE INDEX ix_goal_achievement_sources_action_item_id ON goal_achievement_sources (action_item_id);
CREATE INDEX ix_prompts_application ON prompts (application);
CREATE TRIGGER notes_fts_ai AFTER INSERT ON notes BEGIN INSERT INTO notes_fts(rowid, title, content, tags) VALUES (new.id, new.title, CASE WHEN instr(coalesce(new.content, ''), 'data:') > 0 THEN '' ELSE new.content END, ''); END;
CREATE TRIGGER notes_fts_au AFTER UPDATE OF title, content ON notes BEGIN UPDATE notes_fts SET title = new.title, content = CASE WHEN instr(coalesce(new.content, ''), 'data:') > 0 THEN '' ELSE new.content END WHERE rowid = new.id; END;
CREATE TRIGGER notes_fts_ad AFTER DELETE ON notes BEGIN DELETE FROM notes_fts WHERE rowid = old.id; END;
CREATE TRIGGER note_tags_fts_ai AFTER INSERT ON note_tags BEGIN UPDATE notes_fts SET tags = (SELECT group_concat(tag_name, ' ') FROM note_tags WHERE note_id = new.note_id) WHERE rowid = new.note_id; END;
CREATE TRIGGER note_tags_fts_ad AFTER DELETE ON note_tags BEGIN UPDATE notes_fts SET tags = (SELECT group_concat(tag_name, ' ') FROM note_tags WHERE note_id = old.note_id) WHERE rowid = old.note_id; END;
CREATE TRIGGER note_tags_fts_au AFTER UPDATE ON note_tags BEGIN UPDATE notes_fts SET tags = (SELECT group_concat(tag_name, ' ') FROM note_tags WHERE note_id = old.note_id) WHERE rowid = old.note_id; UPDATE notes_fts SET tags = (SELECT group_concat(tag_name, ' ') FROM note_tags WHERE note_id = new.note_id) WHERE rowid = new.note_id; END;
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('opportunities',1);
CREATE VIRTUAL TABLE notes_fts USING fts5(title, content, tags, tokenize = 'trigram case_sensitive 0 remove_diacritics 1');
INSERT INTO "notes_fts"(rowid, title, content, tags) VALUES(1, 'Kick-off with Acme Retail', '<p>Agreed on the pilot scope. Next meeting on 12.01.2027.</p>', 'pilot');
INSERT INTO "notes_fts"(rowid, title, content, tags) VALUES(2, 'Pricing details', '<p>Discount discussed, see the offer.</p>', '');
INSERT INTO "notes_fts"(rowid, title, content, tags) VALUES(3, 'Status before the pilot', '<p>Old status.</p>', '');
INSERT INTO "notes_fts"(rowid, title, content, tags) VALUES(4, 'Site visit at Bluefield Energy', '<p>Walked through the data centre.</p>', 'onsite');
COMMIT;
