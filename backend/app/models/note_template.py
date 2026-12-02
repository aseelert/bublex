"""
Note Template Models
====================

SQLAlchemy ORM models for reusable note templates.

Models:
    - NoteTemplate: Template for common meeting types

NoteTemplate Fields:
    - id: Primary key
    - name: Template name (e.g., "Kickoff Meeting", "Status Update")
    - description: Template description
    - content_template: Markdown template with placeholders
    - meeting_type: Default meeting type
    - default_tags: JSON array of default tags
    - is_system: Whether this is a system template (cannot be deleted)
    - created_at, updated_at: Timestamps

Template Placeholders:
    - {{account_name}}: Account name
    - {{date}}: Current date
    - {{attendees}}: List of attendees
    - {{previous_notes}}: Link to previous notes

Related Files:
    - app/api/note_templates.py: CRUD operations
    - frontend/src/components/notes/NoteTemplateSelector.tsx: UI component
"""
from sqlalchemy import Column, Integer, String, Text, Boolean, DateTime, JSON, func
from sqlalchemy.orm import relationship

from app.database import Base


class NoteTemplate(Base):
    """Note template model for reusable note structures."""

    __tablename__ = "note_templates"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, unique=True)
    description = Column(Text, nullable=True)
    content_template = Column(Text, nullable=False)
    meeting_type = Column(String, default="internal", nullable=False)
    default_tags = Column(JSON, default=list)  # List of default tags
    is_system = Column(Boolean, default=False)  # System templates cannot be deleted
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def __repr__(self):
        return f"<NoteTemplate(id={self.id}, name='{self.name}')>"


# System templates to be created on initialization
SYSTEM_TEMPLATES = [
    {
        "name": "Kickoff Meeting",
        "description": "Initial project or engagement kickoff meeting",
        "meeting_type": "onsite",
        "default_tags": ["kickoff"],
        "content_template": """# Kickoff Meeting - {{account_name}}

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
"""
    },
    {
        "name": "Status Update",
        "description": "Regular project status update meeting",
        "meeting_type": "online",
        "default_tags": ["status-update"],
        "content_template": """# Status Update - {{account_name}}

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
"""
    },
    {
        "name": "Technical Review",
        "description": "Technical architecture or solution review",
        "meeting_type": "online",
        "default_tags": ["technical-review", "architecture"],
        "content_template": """# Technical Review - {{account_name}}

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
"""
    },
    {
        "name": "Customer Demo",
        "description": "Product demonstration or proof of concept",
        "meeting_type": "online",
        "default_tags": ["demo", "poc"],
        "content_template": """# Customer Demo - {{account_name}}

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
"""
    },
    {
        "name": "Requirements Gathering",
        "description": "Gathering and documenting customer requirements",
        "meeting_type": "online",
        "default_tags": ["requirements"],
        "content_template": """# Requirements Gathering - {{account_name}}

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
"""
    },
    {
        "name": "Internal Planning",
        "description": "Internal team planning and strategy session",
        "meeting_type": "internal",
        "default_tags": ["planning", "internal"],
        "content_template": """# Internal Planning - {{account_name}}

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
"""
    },
    {
        "name": "Partner Meeting",
        "description": "Meeting with business partners or consultants",
        "meeting_type": "partner",
        "default_tags": ["partner"],
        "content_template": """# Partner Meeting - {{account_name}}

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
"""
    }
]