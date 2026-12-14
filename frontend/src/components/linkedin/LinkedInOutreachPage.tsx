/**
 * LinkedInOutreachPage
 * ====================
 *
 * LinkedIn outreach for one account: choose one of the outreach prompts from
 * Settings → LinkedIn, attach templates, product tags and account information
 * (details + notes) and let the local LLM draft a message. Saving an outreach
 * links it to a LinkedIn contact, whose status (sent / accepted / responded /
 * ghosted) is tracked in the right rail.
 *
 * URL: /accounts/:id/linkedin
 */
import LinkedInOutreachBubble from './LinkedInOutreachBubble';

function LinkedInOutreachPage() {
  return <LinkedInOutreachBubble />;
}

export default LinkedInOutreachPage;
