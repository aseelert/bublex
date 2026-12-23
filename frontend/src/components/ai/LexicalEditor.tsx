/**
 * LexicalEditor Component
 * ========================
 * 
 * Rich text editor using Lexical (Meta's editor framework).
 * 
 * Features:
 *   - Bold, code, bullet lists, sub-bullet lists
 *   - Markdown import/export
 *   - WYSIWYG editing experience
 *   - Keyboard: Tab/Shift+Tab indent text (nest list items, 2 spaces in code blocks), Esc then
 *     Tab leaves the editor, Cmd/Ctrl+Enter saves, paste a URL over selected text
 *     to link it (Enter in lists, Cmd/Ctrl+B/I and Undo are Lexical built-ins)
 * 
 * Props:
 *   - value: Initial markdown content
 *   - onChange: Callback with updated markdown content
 *   - placeholder: Placeholder text
 *   - onSave: Optional Cmd/Ctrl+Enter handler
 *   - className: Additional CSS classes
 */
import { useEffect, useCallback, useRef, useState } from 'react';
import {
  Bold, Italic, Underline, Strikethrough, Code, FileCode,
  List, ListOrdered, IndentIncrease, IndentDecrease, Table,
  Heading1, Heading2, Heading3, Quote, Minus, ListChecks, Link2, Image as ImageIcon, PenTool, Ellipsis,
} from 'lucide-react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $getRoot, EditorState, COMMAND_PRIORITY_LOW, COMMAND_PRIORITY_HIGH, PASTE_COMMAND,
  KEY_TAB_COMMAND, KEY_ESCAPE_COMMAND, KEY_ENTER_COMMAND, KEY_DOWN_COMMAND, BLUR_COMMAND, FOCUS_COMMAND,
} from 'lexical';
import { HeadingNode, QuoteNode, $createHeadingNode, $createQuoteNode, $isHeadingNode, $isQuoteNode } from '@lexical/rich-text';
import { $setBlocksType } from '@lexical/selection';
import type { HeadingTagType } from '@lexical/rich-text';
import { ListItemNode, ListNode, INSERT_UNORDERED_LIST_COMMAND, INSERT_ORDERED_LIST_COMMAND, INSERT_CHECK_LIST_COMMAND, $isListItemNode } from '@lexical/list';
import { CheckListPlugin } from '@lexical/react/LexicalCheckListPlugin';
import { TablePlugin } from '@lexical/react/LexicalTablePlugin';
import {
  TableNode, TableRowNode, TableCellNode, $createTableNodeWithDimensions,
} from '@lexical/table';
import { CodeNode, CodeHighlightNode, $createCodeNode, $isCodeNode } from '@lexical/code';
import { MarkNode } from '@lexical/mark';
import { LinkNode, TOGGLE_LINK_COMMAND } from '@lexical/link';
import { $convertFromMarkdownString } from '@lexical/markdown';
import { ListPlugin } from '@lexical/react/LexicalListPlugin';
import { LinkPlugin } from '@lexical/react/LexicalLinkPlugin';
import { $findMatchingParent, mergeRegister } from '@lexical/utils';
import { MarkdownShortcutPlugin } from '@lexical/react/LexicalMarkdownShortcutPlugin';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { FORMAT_TEXT_COMMAND, $getSelection, $isRangeSelection, INDENT_CONTENT_COMMAND, OUTDENT_CONTENT_COMMAND, $createParagraphNode, $createTextNode } from 'lexical';
import { uploadImage, getImageUrl } from '../../services/api';
import { EditorHint } from '../common/SmartTextarea';
import { $exportMarkdown, $importMarkdown, EDITOR_TRANSFORMERS } from './editorMarkdown';
import { $indentSelection, $outdentSelection } from './lexicalTabIndent';
import { isOutside } from '../../utils/floatingLayer';
import { showToast } from '../common/Toast';

// Toolbar component for formatting buttons
function ToolbarPlugin({
  onBold,
  onItalic,
  onUnderline,
  onStrikethrough,
  onCode,
  onCodeBlock,
  onHeading1,
  onHeading2,
  onHeading3,
  onQuote,
  onBulletList,
  onNumberedList,
  onIndent,
  onOutdent,
  onHorizontalRule,
  onTable
}: {
  onBold: () => void;
  onItalic: () => void;
  onUnderline: () => void;
  onStrikethrough: () => void;
  onCode: () => void;
  onCodeBlock: () => void;
  onHeading1: () => void;
  onHeading2: () => void;
  onHeading3: () => void;
  onQuote: () => void;
  onBulletList: () => void;
  onNumberedList: () => void;
  onIndent: () => void;
  onOutdent: () => void;
  onHorizontalRule: () => void;
  onTable: () => void;
}) {
  return (
    <div className="flex items-center gap-1 mb-2 pb-2 border-b border-apple-gray-200 flex-wrap">
      {/* Text Formatting */}
      <button
        type="button"
        onClick={onBold}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Bold (Ctrl+B)"
        aria-label="Bold"
      >
        <Bold className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onItalic}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Italic (Ctrl+I)"
        aria-label="Italic"
      >
        <Italic className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onUnderline}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Underline (Ctrl+U)"
        aria-label="Underline"
      >
        <Underline className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onStrikethrough}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Strikethrough"
        aria-label="Strikethrough"
      >
        <Strikethrough className="w-4 h-4" />
      </button>
      
      <div className="w-px h-6 bg-apple-gray-200 mx-1" />
      
      {/* Headings */}
      <button
        type="button"
        onClick={onHeading1}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Heading 1 (# )"
        aria-label="Heading 1"
      >
        <Heading1 className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onHeading2}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Heading 2 (## )"
        aria-label="Heading 2"
      >
        <Heading2 className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onHeading3}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Heading 3 (### )"
        aria-label="Heading 3"
      >
        <Heading3 className="w-4 h-4" />
      </button>
      
      <div className="w-px h-6 bg-apple-gray-200 mx-1" />
      
      {/* Code */}
      <button
        type="button"
        onClick={onCode}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Inline Code (`)"
        aria-label="Inline code"
      >
        <Code className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onCodeBlock}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Code Block (```)"
        aria-label="Code block"
      >
        <FileCode className="w-4 h-4" />
      </button>
      
      <div className="w-px h-6 bg-apple-gray-200 mx-1" />
      
      {/* Lists */}
      <button
        type="button"
        onClick={onBulletList}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Bullet List (- )"
        aria-label="Bullet list"
      >
        <List className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onNumberedList}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Numbered List (1. )"
        aria-label="Numbered list"
      >
        <ListOrdered className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onOutdent}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Decrease Indent (Shift+Tab)"
        aria-label="Decrease indent"
      >
        <IndentDecrease className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onIndent}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Increase Indent (Tab)"
        aria-label="Increase indent"
      >
        <IndentIncrease className="w-4 h-4" />
      </button>
      
      <div className="w-px h-6 bg-apple-gray-200 mx-1" />
      
      {/* Block Elements */}
      <button
        type="button"
        onClick={onQuote}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Quote (> )"
        aria-label="Quote"
      >
        <Quote className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onHorizontalRule}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Horizontal Rule (---)"
        aria-label="Horizontal rule"
      >
        <Minus className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onTable}
        className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] p-2 rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 hover:border-apple-gray-300 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
        title="Insert Table"
        aria-label="Insert table"
      >
        <Table className="w-4 h-4" />
      </button>
    </div>
  );
}

/**
 * Bubble layout formatting bar: three soft groups (text | blocks | insert) for the editor's top bar.
 * It drives the editor through window.__lexicalHandlers, so it can sit outside the editor component.
 * Less common commands (H1/H3, code block, indent, rule) are in the "more" menu.
 */
export function LexicalFormatBar({ disabled = false, onDraw }: { disabled?: boolean; onDraw?: () => void }) {
  const [more, setMore] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const run = (name: string) => () => {
    (window as any).__lexicalHandlers?.[name]?.();
    setMore(false);
  };
  useEffect(() => {
    if (!more) return;
    const close = (e: MouseEvent) => { if (isOutside(moreRef.current, e.target)) setMore(false); };
    // Before the text field and the editor window see it: Esc closes the menu only
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      setMore(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [more]);
  const Btn = ({ icon, title, onClick }: { icon: React.ReactNode; title: string; onClick: () => void }) => (
    <button type="button" className="bxe-fb" title={title} aria-label={title} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {icon}
    </button>
  );
  const MORE: ReadonlyArray<[string, string]> = [
    ['heading1', 'Heading 1'], ['heading3', 'Heading 3'], ['codeBlock', 'Code block'],
    ['outdent', 'Decrease indent'], ['indent', 'Increase indent'], ['horizontalRule', 'Horizontal rule'],
  ];
  return (
    <div className="bxe-fmt" data-testid="bubble-format-bar">
      <div className="bxe-fmt-grp">
        <Btn icon={<Bold />} title="Bold (Ctrl+B)" onClick={run('bold')} />
        <Btn icon={<Italic />} title="Italic (Ctrl+I)" onClick={run('italic')} />
        <Btn icon={<Underline />} title="Underline (Ctrl+U)" onClick={run('underline')} />
        <Btn icon={<Strikethrough />} title="Strikethrough" onClick={run('strikethrough')} />
      </div>
      <div className="bxe-fmt-grp">
        <Btn icon={<Heading2 />} title="Heading 2 (## )" onClick={run('heading2')} />
        <Btn icon={<List />} title="Bullet list (- )" onClick={run('bulletList')} />
        <Btn icon={<ListOrdered />} title="Numbered list (1. )" onClick={run('numberedList')} />
        <Btn icon={<ListChecks />} title="Checklist" onClick={run('checklist')} />
        <Btn icon={<Quote />} title="Quote (> )" onClick={run('quote')} />
      </div>
      <div className="bxe-fmt-grp">
        <Btn icon={<Code />} title="Inline code (`)" onClick={run('code')} />
        <Btn icon={<Link2 />} title="Link" onClick={run('link')} />
        <Btn icon={<Table />} title="Insert table" onClick={run('table')} />
        <Btn icon={<ImageIcon />} title="Insert image" onClick={() => fileRef.current?.click()} />
        {onDraw && <Btn icon={<PenTool />} title="Draw a sketch" onClick={onDraw} />}
        <div className="bxe-fmt-more" ref={moreRef}>
          <Btn icon={<Ellipsis />} title="More formatting" onClick={() => setMore((v) => !v)} />
          {more && (
            <div className="bxe-fmt-menu" role="menu">
              {MORE.map(([name, label]) => (
                <button key={name} type="button" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={run(name)}>{label}</button>
              ))}
            </div>
          )}
        </div>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) (window as any).__lexicalInsertImage?.(file);
        }}
      />
    </div>
  );
}

// Plugin to handle formatting commands
function FormattingPlugin(): null {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    const handleBold = () => {
      editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'bold');
    };
    
    const handleItalic = () => {
      editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'italic');
    };
    
    const handleUnderline = () => {
      editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'underline');
    };
    
    const handleStrikethrough = () => {
      editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'strikethrough');
    };
    
    const handleCode = () => {
      editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'code');
    };
    
    const handleCodeBlock = () => {
      // Toggle code block using Lexical's CodeNode
      editor.update(() => {
        const selection = $getSelection();
        if ($isRangeSelection(selection)) {
          const anchor = selection.anchor;
          const anchorNode = anchor.getNode();
          
          // Check if the anchor node or its parent is a CodeNode
          let codeNode = null;
          if ($isCodeNode(anchorNode)) {
            codeNode = anchorNode;
          } else {
            const parent = anchorNode.getParent();
            if (parent && $isCodeNode(parent)) {
              codeNode = parent;
            }
          }
          
          if (codeNode) {
            // We're in a code block - convert it back to paragraph
            const textContent = codeNode.getTextContent();
            const paragraph = $createParagraphNode();
            // Trim the text content to remove leading/trailing whitespace from code block
            const textNode = $createTextNode(textContent.trim());
            paragraph.append(textNode);
            codeNode.replace(paragraph);
            
            // Move selection to the new paragraph
            paragraph.select();
          } else {
            // Not in a code block - create one
            const selectedText = selection.getTextContent();
            const newCodeNode = $createCodeNode();
            
            if (selectedText) {
              // Trim the selected text to avoid extra whitespace
              newCodeNode.append($createTextNode(selectedText.trim()));
            }
            
            selection.insertNodes([newCodeNode]);
            
            // Move cursor into the code block
            if (!selectedText) {
              newCodeNode.select();
            }
          }
        }
      });
    };
    
    // Apply a heading level as a block transform that PRESERVES inline children
    // (bold, links, code, etc.) instead of flattening to plain text. Toggling
    // the same level again reverts the block back to a paragraph.
    const applyHeading = (tag: HeadingTagType) => {
      editor.update(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return;

        const anchorTop = selection.anchor.getNode().getTopLevelElement();
        const alreadyThisLevel =
          anchorTop !== null && $isHeadingNode(anchorTop) && anchorTop.getTag() === tag;

        if (alreadyThisLevel) {
          $setBlocksType(selection, () => $createParagraphNode());
        } else {
          $setBlocksType(selection, () => $createHeadingNode(tag));
        }
      });
    };

    const handleHeading1 = () => applyHeading('h1');
    const handleHeading2 = () => applyHeading('h2');
    const handleHeading3 = () => applyHeading('h3');

    const handleQuote = () => {
      editor.update(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return;

        const anchorTop = selection.anchor.getNode().getTopLevelElement();
        const alreadyQuote = anchorTop !== null && $isQuoteNode(anchorTop);

        if (alreadyQuote) {
          $setBlocksType(selection, () => $createParagraphNode());
        } else {
          // Block transform preserves inline children instead of flattening text.
          $setBlocksType(selection, () => $createQuoteNode());
        }
      });
    };
    
    const handleBulletList = () => {
      editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined);
    };
    
    const handleNumberedList = () => {
      editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined);
    };
    
    const handleIndent = () => {
      editor.dispatchCommand(INDENT_CONTENT_COMMAND, undefined);
    };
    
    const handleOutdent = () => {
      editor.dispatchCommand(OUTDENT_CONTENT_COMMAND, undefined);
    };
    
    const handleHorizontalRule = () => {
      editor.update(() => {
        const selection = $getSelection();
        if ($isRangeSelection(selection)) {
          selection.insertText('\n\n---\n\n');
        }
      });
    };
    
    const handleTable = () => {
      // Insert a real 3x3 table (header row on top); it is saved as a markdown pipe table
      editor.update(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return;
        const table = $createTableNodeWithDimensions(3, 3, { rows: true, columns: false });
        const block = selection.anchor.getNode().getTopLevelElement();
        if (block) block.insertAfter(table);
        else $getRoot().append(table);
        // keep a paragraph after the table so the cursor can leave it
        if (!table.getNextSibling()) table.insertAfter($createParagraphNode());
      });
    };

    const handleChecklist = () => {
      editor.dispatchCommand(INSERT_CHECK_LIST_COMMAND, undefined);
    };

    const handleLink = () => {
      const url = window.prompt('Link address (https://...)', 'https://');
      if (url === null) return;
      editor.dispatchCommand(TOGGLE_LINK_COMMAND, url.trim() === '' || url.trim() === 'https://' ? null : url.trim());
    };

    // Store handlers for toolbar
    (window as any).__lexicalHandlers = {
      bold: handleBold,
      italic: handleItalic,
      underline: handleUnderline,
      strikethrough: handleStrikethrough,
      code: handleCode,
      codeBlock: handleCodeBlock,
      heading1: handleHeading1,
      heading2: handleHeading2,
      heading3: handleHeading3,
      quote: handleQuote,
      bulletList: handleBulletList,
      numberedList: handleNumberedList,
      indent: handleIndent,
      outdent: handleOutdent,
      horizontalRule: handleHorizontalRule,
      table: handleTable,
      checklist: handleChecklist,
      link: handleLink,
    };
  }, [editor]);

  return null;
}

// Plugin to sync markdown content between external state and Lexical
function MarkdownSyncPlugin({ 
  value, 
  onChange 
}: { 
  value: string; 
  onChange: (markdown: string) => void 
}) {
  const [editor] = useLexicalComposerContext();
  const lastExternalValue = useRef<string>('');
  const lastInternalValue = useRef<string>('');
  const isImporting = useRef<boolean>(false);
  const importResetTimer = useRef<number | null>(null);
  // True if an onChange fired while importing was in progress, so we know to
  // re-run an export once the import settles (otherwise it would be swallowed).
  const pendingExport = useRef<boolean>(false);

  // Export: Convert editor content to markdown and notify parent.
  // The export right after an import is only the editor's own spelling of the same text (for example
  // "| --- |" tables or list markers). Remember it so opening a note does not count as an edit.
  const baseline = useRef<{ original: string; normalized: string } | null>(null);
  const exportMarkdown = useCallback((importSettled = false) => {
    editor.getEditorState().read(() => {
      const markdown = $exportMarkdown();
      if (importSettled === true) baseline.current = { original: lastInternalValue.current, normalized: markdown };
      const base = baseline.current;
      if (base && markdown === base.normalized && lastInternalValue.current === base.original) return;

      // Only call onChange if content actually changed
      if (markdown !== lastInternalValue.current) {
        console.log('MarkdownSyncPlugin: Exporting markdown, length:', markdown.length);
        lastInternalValue.current = markdown;
        lastExternalValue.current = markdown; // Sync external tracking to prevent re-import
        onChange(markdown);
      }
    });
  }, [editor, onChange]);

  // Import: Load external value into editor on mount or when value changes
  useEffect(() => {
    // Skip if we're currently importing or if value hasn't changed
    if (isImporting.current || value === lastExternalValue.current) {
      return;
    }

    console.log('MarkdownSyncPlugin: Importing value, length:', value?.length);
    lastExternalValue.current = value;
    lastInternalValue.current = value; // Sync internal tracking
    isImporting.current = true;
    pendingExport.current = false;
    baseline.current = null;

    editor.update(() => {
      const root = $getRoot();
      root.clear();
      if (value) {
        try {
          $importMarkdown(value);
          console.log('MarkdownSyncPlugin: Import successful');
        } catch (error) {
          console.error('MarkdownSyncPlugin: Import failed:', error);
        }
      }
    });

    // Allow the update + any selection/normalization onChange events to settle
    // before re-enabling exports. 50ms was too short and could swallow a real
    // user edit that landed right after the import.
    if (importResetTimer.current !== null) {
      window.clearTimeout(importResetTimer.current);
    }
    importResetTimer.current = window.setTimeout(() => {
      isImporting.current = false;
      importResetTimer.current = null;
      // If a user edit arrived during the import window, export it now so it
      // is not lost.
      if (pendingExport.current) {
        pendingExport.current = false;
        exportMarkdown(true);
      }
    }, 200);
  }, [editor, value, exportMarkdown]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (importResetTimer.current !== null) {
        window.clearTimeout(importResetTimer.current);
      }
    };
  }, []);

  // Export handler wired to Lexical onChange
  const handleChange = useCallback((_editorState: EditorState) => {
    // If a change fires during import, don't export now (it would just echo the
    // imported content), but remember to re-run an export once import settles
    // so a genuine concurrent user edit is not lost.
    if (isImporting.current) {
      pendingExport.current = true;
      return;
    }

    exportMarkdown();
  }, [exportMarkdown]);

  return <OnChangePlugin onChange={handleChange} ignoreSelectionChange />;
}

// Plugin for keyboard writing behaviour. Tab nests list items, indents code blocks by two
// spaces and indents other text with four non-breaking spaces (see lexicalTabIndent.ts).
// Esc frees Tab for one keypress so keyboard
// users are never trapped (the first Esc is consumed, a second one reaches the
// surrounding modal as before). Cmd/Ctrl+Enter calls onSave.
function KeybindingsPlugin({
  onSave,
  onReleasedChange,
  onFocusChange,
}: {
  onSave?: () => void;
  onReleasedChange: (released: boolean) => void;
  onFocusChange: (focused: boolean) => void;
}): null {
  const [editor] = useLexicalComposerContext();
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    let released = false;
    const setReleased = (value: boolean) => {
      released = value;
      onReleasedChange(value);
    };
    return mergeRegister(
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        (event) => {
          if (!released) {
            event.stopPropagation();
            setReleased(true);
          }
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_TAB_COMMAND,
        (event) => {
          if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return false;
          if (released) {
            setReleased(false);
            return false; // let focus move
          }
          const selection = $getSelection();
          if (!$isRangeSelection(selection)) return false;
          const inList = selection
            .getNodes()
            .some((node) => $findMatchingParent(node, $isListItemNode) !== null);
          if (inList) {
            event.preventDefault();
            return editor.dispatchCommand(
              event.shiftKey ? OUTDENT_CONTENT_COMMAND : INDENT_CONTENT_COMMAND,
              undefined,
            );
          }
          if (!event.shiftKey && $findMatchingParent(selection.anchor.getNode(), $isCodeNode)) {
            event.preventDefault();
            selection.insertText('  ');
            return true;
          }
          // Ordinary text: Tab indents instead of jumping to the next field (Esc then Tab still leaves).
          event.preventDefault();
          if (event.shiftKey) $outdentSelection(selection);
          else $indentSelection(selection);
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          if (released && !['Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
            setReleased(false);
          }
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          if (!event || !(event.metaKey || event.ctrlKey) || !onSaveRef.current) return false;
          event.preventDefault();
          onSaveRef.current();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        FOCUS_COMMAND,
        () => {
          onFocusChange(true);
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        BLUR_COMMAND,
        () => {
          setReleased(false);
          onFocusChange(false);
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
  }, [editor, onReleasedChange, onFocusChange]);

  return null;
}

// Plugin to handle image paste from clipboard
function ImagePastePlugin({
  noteId,
  onImageUpload
}: {
  noteId: number | null;
  onImageUpload?: (imageId: string) => void;
}) {
  const [editor] = useLexicalComposerContext();

  // The toolbar's Image button hands a picked file over through window.__lexicalInsertImage.
  useEffect(() => {
    const insertFile = (file: File) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        const base64 = e.target?.result as string;
        if (!base64) return;
        try {
          const imageResponse = await uploadImage(noteId, base64);
          onImageUpload?.(imageResponse.id);
          const imageMarkdown = `![Image](${getImageUrl(imageResponse.id)})`;
          editor.update(() => {
            const selection = $getSelection();
            const anchorBlock = $isRangeSelection(selection) ? selection.anchor.getNode().getTopLevelElement() : null;
            const container = $createParagraphNode();
            $convertFromMarkdownString(imageMarkdown, EDITOR_TRANSFORMERS, container);
            const imageBlock = $createParagraphNode();
            container.getChildren().forEach((n) => imageBlock.append(n));
            if (anchorBlock) anchorBlock.insertAfter(imageBlock);
            else $getRoot().append(imageBlock);
            imageBlock.selectEnd();
          });
        } catch (error) {
          console.error('Failed to upload image:', error);
          showToast('Failed to upload image. Please try again.', 'error');
        }
      };
      reader.readAsDataURL(file);
    };
    (window as any).__lexicalInsertImage = insertFile;
    return () => { if ((window as any).__lexicalInsertImage === insertFile) delete (window as any).__lexicalInsertImage; };
  }, [editor, noteId, onImageUpload]);

  useEffect(() => {
    return editor.registerCommand(
      PASTE_COMMAND,
      (event: ClipboardEvent) => {
        const items = event.clipboardData?.items;
        if (!items) return false;

        // Check if any item is an image
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.type.indexOf('image') !== -1) {
            event.preventDefault();
            const blob = item.getAsFile();
            if (blob) {
              // Convert blob to base64
              const reader = new FileReader();
              reader.onload = async (e) => {
                const base64 = e.target?.result as string;
                if (base64) {
                  try {
                    console.log('ImagePastePlugin: Uploading image...');
                    // Upload image to server
                    const imageResponse = await uploadImage(noteId, base64);
                    console.log('ImagePastePlugin: Image uploaded:', imageResponse.id);
                    
                    // Notify parent if callback provided
                    if (onImageUpload) {
                      onImageUpload(imageResponse.id);
                    }
                    
                    // Insert image as proper Lexical nodes (not literal text)
                    // by parsing the markdown the same way the editor imports it.
                    const imageUrl = getImageUrl(imageResponse.id);
                    const imageMarkdown = `![Pasted image](${imageUrl})`;

                    editor.update(() => {
                      // Capture the current cursor block BEFORE parsing, because
                      // $convertFromMarkdownString mutates the active selection.
                      const selection = $getSelection();
                      let anchorBlock = null;
                      if ($isRangeSelection(selection)) {
                        anchorBlock = selection.anchor.getNode().getTopLevelElement();
                      }

                      // Parse the image markdown into a detached container so the
                      // rest of the document content is preserved, then move the
                      // resulting nodes into the document as proper nodes.
                      const container = $createParagraphNode();
                      $convertFromMarkdownString(imageMarkdown, EDITOR_TRANSFORMERS, container);
                      const imageBlock = $createParagraphNode();
                      container.getChildren().forEach((n) => imageBlock.append(n));

                      if (anchorBlock) {
                        anchorBlock.insertAfter(imageBlock);
                      } else {
                        $getRoot().append(imageBlock);
                      }
                      imageBlock.selectEnd();
                    });

                    console.log('ImagePastePlugin: Image nodes inserted');
                  } catch (error) {
                    console.error('ImagePastePlugin: Failed to upload image:', error);
                    showToast('Failed to upload image. Please try again.', 'error');
                  }
                }
              };
              reader.readAsDataURL(blob);
            }
            return true; // Prevent default paste behavior
          }
        }
        
        return false; // Allow default paste for non-images
      },
      COMMAND_PRIORITY_LOW
    );
  }, [editor, noteId, onImageUpload]);

  return null;
}

interface LexicalEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  placeholder?: string;
  className?: string;
  noteId?: number | null;
  onImageUpload?: (imageId: string) => void;
  /** Cmd/Ctrl+Enter handler; omit if there is no save action. */
  onSave?: () => void;
  /** Bubble layout: the formatting bar lives in the editor's top bar (see LexicalFormatBar), so hide the built-in one. */
  hideToolbar?: boolean;
}

const URL_RE = /^(https?:\/\/|mailto:)\S+$/i;
const validateUrl = (url: string) => URL_RE.test(url);

const theme = {
  text: {
    bold: 'font-bold',
    italic: 'italic',
    code: 'bg-gray-100 px-1.5 py-0.5 rounded text-xs font-mono text-gray-800',
  },
  list: {
    nested: {
      listitem: 'ml-6',
    },
    ol: 'list-decimal ml-4',
    ul: 'ml-4',
    listitem: 'mb-0.5',
  },
  code: 'bg-gray-100 p-2 rounded text-xs font-mono text-gray-800 block overflow-x-auto',
  paragraph: 'mb-2 last:mb-0',
  table: 'bxe-ed-table border-collapse border border-apple-gray-300 my-2',
  tableRow: 'bxe-ed-tr',
  tableCell: 'bxe-ed-td border border-apple-gray-300 px-2 py-1 align-top',
  tableCellHeader: 'bxe-ed-th bg-apple-gray-100 font-semibold',
};

const initialConfig = {
  namespace: 'NoteEditor',
  theme,
  onError: (error: Error) => {
    console.error('Lexical error:', error);
  },
  nodes: [
    HeadingNode,
    ListNode,
    ListItemNode,
    QuoteNode,
    CodeNode,
    CodeHighlightNode,
    MarkNode,
    LinkNode,
    TableNode,
    TableRowNode,
    TableCellNode,
  ],
};

export default function LexicalEditor({
  value,
  onChange,
  placeholder,
  className,
  noteId,
  onImageUpload,
  onSave,
  hideToolbar = false,
}: LexicalEditorProps) {
  const [released, setReleased] = useState(false);
  const [focused, setFocused] = useState(false);
  const handleBold = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.bold) handlers.bold();
  };
  
  const handleItalic = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.italic) handlers.italic();
  };
  
  const handleUnderline = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.underline) handlers.underline();
  };
  
  const handleStrikethrough = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.strikethrough) handlers.strikethrough();
  };
  
  const handleCode = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.code) handlers.code();
  };
  
  const handleCodeBlock = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.codeBlock) handlers.codeBlock();
  };
  
  const handleHeading1 = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.heading1) handlers.heading1();
  };
  
  const handleHeading2 = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.heading2) handlers.heading2();
  };
  
  const handleHeading3 = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.heading3) handlers.heading3();
  };
  
  const handleQuote = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.quote) handlers.quote();
  };
  
  const handleBulletList = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.bulletList) handlers.bulletList();
  };
  
  const handleNumberedList = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.numberedList) handlers.numberedList();
  };
  
  const handleIndent = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.indent) handlers.indent();
  };
  
  const handleOutdent = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.outdent) handlers.outdent();
  };
  
  const handleHorizontalRule = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.horizontalRule) handlers.horizontalRule();
  };
  
  const handleTable = () => {
    const handlers = (window as any).__lexicalHandlers;
    if (handlers?.table) handlers.table();
  };

  return (
    <LexicalComposer initialConfig={initialConfig}>
      <div className={className}>
        <style>{`
          /* First level list uses disc bullets */
          .input ul {
            list-style-type: disc;
          }
          /* Nested lists use circle/dash style */
          .input ul ul {
            list-style-type: circle;
          }
          /* Third level and beyond use square */
          .input ul ul ul {
            list-style-type: square;
          }
        `}</style>
        {!hideToolbar && <ToolbarPlugin
          onBold={handleBold}
          onItalic={handleItalic}
          onUnderline={handleUnderline}
          onStrikethrough={handleStrikethrough}
          onCode={handleCode}
          onCodeBlock={handleCodeBlock}
          onHeading1={handleHeading1}
          onHeading2={handleHeading2}
          onHeading3={handleHeading3}
          onQuote={handleQuote}
          onBulletList={handleBulletList}
          onNumberedList={handleNumberedList}
          onIndent={handleIndent}
          onOutdent={handleOutdent}
          onHorizontalRule={handleHorizontalRule}
          onTable={handleTable}
        />}
        <div className="relative">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                className="input text-sm min-h-[400px] max-h-[60vh] resize-y overflow-y-auto outline-none p-3 bg-surface"
                style={{ minHeight: '400px' }}
              />
            }
            placeholder={
              <div className="bxe-ed-ph absolute top-3 left-3 text-apple-gray-400 pointer-events-none text-sm">
                {placeholder || 'Start typing...'}
              </div>
            }
            ErrorBoundary={LexicalErrorBoundary as any}
          />
          <HistoryPlugin />
          <ListPlugin />
          <CheckListPlugin />
          <TablePlugin />
          <LinkPlugin validateUrl={validateUrl} />
          <MarkdownShortcutPlugin transformers={EDITOR_TRANSFORMERS} />
          <FormattingPlugin />
          <MarkdownSyncPlugin value={value} onChange={onChange} />
          <ImagePastePlugin noteId={noteId || null} onImageUpload={onImageUpload} />
          <KeybindingsPlugin onSave={onSave} onReleasedChange={setReleased} onFocusChange={setFocused} />
        </div>
        {focused && (
          <EditorHint
            released={released}
            text="Tab indents · Esc then Tab leaves the editor · Cmd/Ctrl+B bold, I italic · paste a URL over text to link it"
          />
        )}
      </div>
    </LexicalComposer>
  );
}
