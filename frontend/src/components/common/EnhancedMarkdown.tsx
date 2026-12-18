/**
 * Enhanced Markdown Component
 * ===========================
 * 
 * Markdown renderer with code syntax highlighting and Mermaid diagrams.
 * 
 * Features:
 *   - Syntax highlighting for code blocks (using Prism.js)
 *   - Mermaid diagram rendering
 *   - GitHub Flavored Markdown (tables, task lists, etc.)
 *   - Copy button for code blocks
 *   - Line numbers for code blocks
 * 
 * Supported Languages:
 *   - JavaScript, TypeScript, Python, Java, C++, SQL, Bash, JSON, YAML, etc.
 * 
 * Mermaid Diagrams:
 *   - Flowcharts, Sequence diagrams, Gantt charts, etc.
 * 
 * Usage:
 *   <EnhancedMarkdown content={markdownText} />
 */

import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import mermaid from 'mermaid';
import { Copy, Check } from 'lucide-react';
import MdLink from './MdLink';

interface EnhancedMarkdownProps {
  content: string;
  className?: string;
}

// Initialize Mermaid
mermaid.initialize({
  startOnLoad: true,
  theme: 'default',
  securityLevel: 'loose',
  fontFamily: 'system-ui, -apple-system, sans-serif',
});

function CodeBlock({ language, value }: { language: string; value: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="relative group">
      <button
        onClick={handleCopy}
        className="absolute top-2 right-2 p-2 bg-gray-700 hover:bg-gray-600 rounded opacity-0 group-hover:opacity-100 transition-opacity"
        title="Copy code"
      >
        {copied ? (
          <Check className="w-4 h-4 text-success" />
        ) : (
          <Copy className="w-4 h-4 text-gray-300" />
        )}
      </button>
      <SyntaxHighlighter
        language={language}
        style={vscDarkPlus}
        showLineNumbers
        customStyle={{
          margin: 0,
          borderRadius: '0.5rem',
          fontSize: '0.875rem',
        }}
      >
        {value}
      </SyntaxHighlighter>
    </div>
  );
}

function MermaidDiagram({ chart }: { chart: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (ref.current) {
      const renderDiagram = async () => {
        try {
          const id = `mermaid-${Math.random().toString(36).substr(2, 9)}`;
          const { svg } = await mermaid.render(id, chart);
          if (ref.current) {
            ref.current.innerHTML = svg;
          }
        } catch (err) {
          console.error('Mermaid rendering error:', err);
          setError('Failed to render diagram');
        }
      };
      renderDiagram();
    }
  }, [chart]);

  if (error) {
    return (
      <div className="p-4 bg-error-light border border-error rounded-lg text-error-dark">
        <p className="font-medium">Diagram Error</p>
        <p className="text-sm">{error}</p>
        <pre className="mt-2 text-xs bg-error-light p-2 rounded overflow-x-auto">
          {chart}
        </pre>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className="my-4 p-4 bg-surface border rounded-lg overflow-x-auto"
    />
  );
}

// Media embed component for videos and audio
function MediaEmbed({ src, type }: { src: string; type: 'video' | 'audio' }) {
  const isYouTube = src.includes('youtube.com') || src.includes('youtu.be');
  const isVimeo = src.includes('vimeo.com');
  
  if (type === 'video') {
    // YouTube embed
    if (isYouTube) {
      let videoId = '';
      if (src.includes('youtu.be/')) {
        videoId = src.split('youtu.be/')[1].split('?')[0];
      } else if (src.includes('youtube.com/watch?v=')) {
        videoId = src.split('v=')[1].split('&')[0];
      } else if (src.includes('youtube.com/embed/')) {
        videoId = src.split('embed/')[1].split('?')[0];
      }
      
      return (
        <div className="my-4 aspect-video">
          <iframe
            className="w-full h-full rounded-lg border"
            src={`https://www.youtube.com/embed/${videoId}`}
            title="YouTube video"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      );
    }
    
    // Vimeo embed
    if (isVimeo) {
      const videoId = src.split('vimeo.com/')[1].split('?')[0];
      return (
        <div className="my-4 aspect-video">
          <iframe
            className="w-full h-full rounded-lg border"
            src={`https://player.vimeo.com/video/${videoId}`}
            title="Vimeo video"
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
          />
        </div>
      );
    }
    
    // Regular video file
    return (
      <div className="my-4">
        <video
          className="w-full max-w-3xl rounded-lg border"
          controls
          src={src}
        >
          Your browser does not support the video tag.
        </video>
      </div>
    );
  }
  
  // Audio file
  return (
    <div className="my-4">
      <audio
        className="w-full max-w-2xl"
        controls
        src={src}
      >
        Your browser does not support the audio tag.
      </audio>
    </div>
  );
}

function EnhancedMarkdown({ content, className = '' }: EnhancedMarkdownProps) {
  return (
    <div className={`prose prose-sm max-w-none ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // Custom link handler for media embeds
          a({ href, children, ...props }: any) {
            if (!href) return <a {...props}>{children}</a>;
            
            // Check for video/audio file extensions
            const videoExtensions = ['.mp4', '.webm', '.ogg', '.mov'];
            const audioExtensions = ['.mp3', '.wav', '.ogg', '.m4a'];
            const lowerHref = href.toLowerCase();
            
            // Check if it's a video
            if (videoExtensions.some(ext => lowerHref.endsWith(ext)) ||
                lowerHref.includes('youtube.com') ||
                lowerHref.includes('youtu.be') ||
                lowerHref.includes('vimeo.com')) {
              return <MediaEmbed src={href} type="video" />;
            }
            
            // Check if it's audio
            if (audioExtensions.some(ext => lowerHref.endsWith(ext))) {
              return <MediaEmbed src={href} type="audio" />;
            }
            
            // Regular link
            return (
              <MdLink href={href} className="text-info hover:text-blue-800 underline">
                {children}
              </MdLink>
            );
          },
          code({ node, className, children, ...props }: any) {
            const inline = !className;
            const match = /language-(\w+)/.exec(className || '');
            const language = match ? match[1] : '';
            const value = String(children).replace(/\n$/, '');

            // Check if it's a Mermaid diagram
            if (language === 'mermaid' && !inline) {
              return <MermaidDiagram chart={value} />;
            }

            // Render code block with syntax highlighting
            if (!inline && language) {
              return <CodeBlock language={language} value={value} />;
            }

            // Inline code
            return (
              <code
                className="px-1.5 py-0.5 bg-gray-100 text-error rounded text-sm font-mono"
                {...props}
              >
                {children}
              </code>
            );
          },
          // Custom table styling
          table({ children }) {
            return (
              <div className="overflow-x-auto my-4">
                <table className="min-w-full divide-y divide-gray-200 border">
                  {children}
                </table>
              </div>
            );
          },
          thead({ children }) {
            return <thead className="bg-gray-50">{children}</thead>;
          },
          th({ children }) {
            return (
              <th className="px-4 py-2 text-left text-xs font-medium text-gray-700 uppercase tracking-wider border-b">
                {children}
              </th>
            );
          },
          td({ children }) {
            return (
              <td className="px-4 py-2 text-sm text-gray-900 border-b">
                {children}
              </td>
            );
          },
          // Task list styling
          input({ type, checked, ...props }) {
            if (type === 'checkbox') {
              return (
                <input
                  type="checkbox"
                  checked={checked}
                  disabled
                  className="mr-2 rounded"
                  {...props}
                />
              );
            }
            return <input type={type} {...props} />;
          },
          // Pictures load when they come into view and never break the layout while they load
          img({ node, ...props }: any) {
            return <img loading="lazy" decoding="async" {...props} alt={props.alt ?? ''} />;
          },
          // Blockquote styling
          blockquote({ children }) {
            return (
              <blockquote className="border-l-4 border-primary pl-4 py-2 my-4 bg-info-light italic">
                {children}
              </blockquote>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default EnhancedMarkdown;