"""
LinkedIn Outreach Models
========================

SQLAlchemy ORM models for the LinkedIn Outreach tab: AI-generated outreach
messages and the LinkedIn contacts they were sent to.

Models:
    - LinkedInContact: A person tracked on LinkedIn for an account, with the
      current status of the outreach (sent / accepted / responded / ghosted;
      no status until the first outreach is saved).
    - LinkedInOutreach: One generated (and possibly edited) outreach message.
      Linked to the contact it was sent to; a contact can have several
      outreaches (initial message + follow-ups).

LinkedInContact Fields:
    - id, account_id (CASCADE)
    - name, title (free text), linkedin_url
    - customer_id: optional link to an existing Customer contact (SET NULL)
    - status: NULL (not contacted yet) | 'sent' | 'accepted' | 'responded' | 'ghosted'.
      Set to 'sent' automatically when the first outreach is saved.
    - notes: free-text remarks
    - info, info_tldr, info_updated_at: text pasted about the person (profile,
      posts, CV, …) and its LLM summary, which feeds the outreach prompt
    - status_changed_at, created_at, updated_at

LinkedInOutreach Fields:
    - id, account_id (CASCADE)
    - contact_id: the contact this outreach was sent to (SET NULL). Set once
      when the outreach is saved; not changeable afterwards.
    - recipient_name: the contact's name at the time it was sent (kept even if
      the contact is renamed or deleted)
    - message: final message text
    - prompt_name / template_names / product_names: what it was generated with (display only)
    - llm_model_used
    - created_at, updated_at

Related Files:
    - app/api/linkedin.py: CRUD + generation endpoints
    - app/models/ai_settings.py: linkedin_outreach_prompts / linkedin_outreach_templates
    - frontend/src/components/linkedin/: LinkedIn Outreach tab
"""
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey, func
from sqlalchemy.orm import relationship

from app.database import Base


LINKEDIN_CONTACT_STATUSES = ("sent", "accepted", "responded", "ghosted")


class LinkedInContact(Base):
    """A LinkedIn contact reached out to for an account."""

    __tablename__ = "linkedin_contacts"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False)
    title = Column(String, nullable=True)
    linkedin_url = Column(String, nullable=True)
    customer_id = Column(Integer, ForeignKey("customers.id", ondelete="SET NULL"), nullable=True)
    status = Column(String, nullable=True)
    notes = Column(Text, nullable=True)
    status_changed_at = Column(DateTime(timezone=True), nullable=True)
    # Pasted info about the person; info_tldr is its LLM summary (see PUT /linkedin/contacts/{id}/info).
    info = Column(Text, nullable=True)
    info_tldr = Column(Text, nullable=True)
    info_updated_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    outreaches = relationship(
        "LinkedInOutreach",
        back_populates="contact",
        order_by="LinkedInOutreach.created_at",
    )

    def __repr__(self):
        return f"<LinkedInContact(id={self.id}, name='{self.name}', status='{self.status}')>"


class LinkedInOutreach(Base):
    """A generated LinkedIn outreach message."""

    __tablename__ = "linkedin_outreaches"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    contact_id = Column(Integer, ForeignKey("linkedin_contacts.id", ondelete="SET NULL"), nullable=True, index=True)
    recipient_name = Column(String, nullable=True)
    message = Column(Text, nullable=False)
    prompt_name = Column(String, nullable=True)
    template_names = Column(String, nullable=True)
    product_names = Column(String, nullable=True)
    llm_model_used = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    contact = relationship("LinkedInContact", back_populates="outreaches")

    def __repr__(self):
        return f"<LinkedInOutreach(id={self.id}, account_id={self.account_id}, contact_id={self.contact_id})>"
