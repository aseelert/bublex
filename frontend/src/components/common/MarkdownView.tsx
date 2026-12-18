/**
 * MarkdownView
 * ============
 *
 * The one place that renders note, activity and AI text with embedded HTML
 * (product pills, date/e-mail/link highlights, account-name blur spans).
 *
 * Plugins: remark-gfm (tables, task lists), rehype-raw (so those highlight spans work), then
 * rehype-sanitize with an allowlist. Anything not on the list is dropped, so text coming from
 * notes, e-mails or AI output cannot inject <script>, <iframe>, <style>, event handlers or
 * `javascript:` links, and cannot escape the sensitive-note blur.
 *
 * Callers pass only their own `components` map (styling per screen).
 */

import type { ComponentProps } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import type { Options as SanitizeSchema } from 'rehype-sanitize';

/** Classes the highlight helpers and the blur mask put on spans. */
export const ALLOWED_CLASSES = [
  'blur-sm',
  'select-none',
  'product-highlight',
  'product-highlight-competitor',
  'has-wiki',
  'date-highlight',
  'email-highlight',
  'link-highlight',
];

const attrs = defaultSchema.attributes ?? {};

export const markdownSanitizeSchema: SanitizeSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'mark', 'u'],
  attributes: {
    ...attrs,
    span: [...(attrs.span ?? []), ['className', ...ALLOWED_CLASSES]],
    a: [
      ...(attrs.a ?? []).filter((d) => (Array.isArray(d) ? d[0] : d) !== 'className'),
      ['className', 'link-highlight', 'email-highlight', 'data-footnote-backref'],
      ['target', '_blank'],
      ['rel', 'noopener', 'noreferrer'],
    ],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ['http', 'https', 'mailto', 'tel'],
    src: ['http', 'https', 'data'],
  },
};

const remarkPlugins = [remarkGfm];
const rehypePlugins: ComponentProps<typeof ReactMarkdown>['rehypePlugins'] = [
  rehypeRaw,
  [rehypeSanitize, markdownSanitizeSchema],
];

type MarkdownViewProps = Pick<ComponentProps<typeof ReactMarkdown>, 'components' | 'children'>;

export default function MarkdownView({ components, children }: MarkdownViewProps) {
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
      {children}
    </ReactMarkdown>
  );
}
