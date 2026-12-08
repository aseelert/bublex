// Left column (title, voice note, toolbar, content) of the Insights-layout note editor (moved verbatim from NoteEditor.tsx).
import { clampTitle } from '../../../../utils/editor/noteTitle';
import NoteTitleCounter from '../../../common/NoteTitleCounter';
import { RefreshCw, Sparkles, Check, X as XIcon, Eye, EyeOff, FileText, Pencil, AlertCircle } from 'lucide-react';
import RewriteDiffView from '../RewriteDiffView';
import { diffLines, summarizeDiff } from '../../../../utils/editor/textDiff';
import VoiceRecorder from '../../VoiceRecorder';
import LexicalEditor from '../../../ai/LexicalEditor';
import SmartTextarea from '../../../common/SmartTextarea';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import PromptSelector from '../../../common/PromptSelector';
import AiModelPill from '../../../common/AiModelPill';
import { formatAutoSaveTime } from '../NoteEditorTypes';
import BxSelect from '../../../common/BxSelect';
import type { EditorCtx } from './editorContext';

export function EditorMainColumn({ ctx }: { ctx: EditorCtx }) {
  const { attachNoteId, contentRef, editorKey, logic, note, notifyAttachmentsChanged, props, reloadAttachments, setShowDrawingCanvas } = ctx;
  return (
    <>
            {/* Title Input */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="note-title" className="block text-xs font-medium text-apple-gray-700">
                  Title <span className="text-error" aria-hidden="true">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <span className="flex items-center gap-2">
                  <NoteTitleCounter length={logic.title.length} />
                  <AiModelPill feature="title" />
                </span>
              </div>
              <div className="relative">
                <input
                  id="note-title"
                  type="text"
                  value={logic.title}
                  onChange={(e) => logic.setTitle(clampTitle(e.target.value))}
                  onBlur={logic.validateTitle}
                  aria-required="true"
                  aria-invalid={logic.titleError ? true : undefined}
                  aria-describedby={logic.titleError ? 'note-title-error' : undefined}
                  className={`input text-sm py-1.5 pr-24 ${
                    logic.titleError ? 'border-error focus:ring-error' : ''
                  }`}
                  placeholder="Note title"
                  required
                />
                <span className="absolute right-[84px] top-1/2 -translate-y-1/2">
                  <PromptSelector application="title" variant="icon" className="!p-1.5 !bg-transparent" />
                </span>
                <button
                  type="button"
                  onClick={logic.handleGenerateTitle}
                  disabled={!logic.content.trim() || logic.isGeneratingTitle}
                  className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-1 px-2 py-1 text-xs font-medium text-primary hover:text-primary-hover hover:bg-info-light rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Generate title from content using AI"
                >
                  <Sparkles className="w-3 h-3" />
                  {logic.isGeneratingTitle ? 'Gen...' : 'Generate'}
                </button>
              </div>
              {logic.titleError && (
                <p
                  id="note-title-error"
                  role="alert"
                  className="mt-1 flex items-center gap-1 text-xs text-error"
                >
                  <AlertCircle className="w-3 h-3 flex-shrink-0" />
                  {logic.titleError}
                </p>
              )}
            </div>

            {/* Voice note: at the top so it is easy to find; works for new notes too (text is added to the note) */}
            <VoiceRecorder
              noteId={attachNoteId ?? null}
              accountId={props.accountId}
              autoStart={!!props.startRecording && !props.note}
              onTranscribed={() => { void reloadAttachments(); notifyAttachmentsChanged(); }}
              onInsertText={(text) => { const cur = contentRef.current; logic.setContent(cur.trim() ? `${cur.replace(/\s+$/, '')}\n\n${text}` : text); }}
            />

            {/* Toolbar */}
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={logic.handleRewrite}
                  disabled={logic.isRewriting || !logic.content.trim()}
                  className={`px-2 py-1 text-xs font-semibold rounded-md border transition-colors flex items-center gap-1 ${
                    logic.isRewriting || !logic.content.trim()
                      ? 'border-apple-gray-200 text-apple-gray-400 cursor-not-allowed'
                      : 'border-apple-blue-200 text-apple-blue-700 hover:bg-apple-blue-50'
                  }`}
                  title="AI Rewrite - Improve formatting and clarity while preserving all information"
                >
                  <Sparkles className={`w-3 h-3 ${logic.isRewriting ? 'animate-pulse' : ''}`} />
                  {logic.isRewriting ? 'Rewriting...' : 'AI Rewrite'}
                </button>
                <PromptSelector application="rewrite" variant="icon" className="!p-1.5" />
                <AiModelPill feature="rewrite" />
                <BxSelect
                  value={logic.targetLanguage}
                  onChange={(e) => logic.setTargetLanguage(e.target.value as 'auto' | 'de' | 'en')}
                  className="px-2 py-1 text-xs font-medium rounded-md border border-apple-gray-300 bg-surface text-apple-gray-700 hover:bg-apple-gray-50 focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                  title="Select output language for rewrite"
                >
                  <option value="auto">Auto (same as input)</option>
                  <option value="de">German</option>
                  <option value="en">English</option>
                </BxSelect>
                {logic.rewriteModelUsed && (
                  <span
                    className="px-2 py-1 text-xs rounded-md border border-success bg-success-light text-success-dark"
                    title="Model used for rewrite"
                  >
                    {logic.rewriteModelUsed}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => logic.setAutoSaveEnabled(!logic.autoSaveEnabled)}
                  className={`px-2 py-1 text-xs font-semibold rounded-md border transition-colors flex items-center gap-1.5 ${
                    logic.autoSaveEnabled
                      ? 'border-success bg-success-light text-success-dark hover:bg-success-light'
                      : 'border-apple-gray-200 bg-apple-gray-50 text-apple-gray-600 hover:bg-apple-gray-100'
                  }`}
                  title={logic.autoSaveEnabled ? 'Auto-save enabled (click to disable)' : 'Auto-save disabled (click to enable)'}
                >
                  <div className={`relative inline-flex h-3 w-5 items-center rounded-full transition-colors ${
                    logic.autoSaveEnabled ? 'bg-success-light0' : 'bg-apple-gray-400'
                  }`}>
                    <span
                      className={`inline-block h-2 w-2 transform rounded-full bg-white transition-transform ${
                        logic.autoSaveEnabled ? 'translate-x-2.5' : 'translate-x-0.5'
                      }`}
                    />
                  </div>
                  <span>Auto-save</span>
                </button>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-apple-gray-500" aria-live="polite">
                  {logic.saveStatus === 'success' ? (
                    <span className="flex items-center gap-1 text-success-dark">
                      <Check className="w-3 h-3" /> Saved
                    </span>
                  ) : logic.saveStatus === 'error' ? (
                    <span className="flex items-center gap-1 text-error">
                      <AlertCircle className="w-3 h-3" /> Save failed
                    </span>
                  ) : (
                    logic.lastAutoSavedAt && `${logic.autoSaveEnabled ? 'Saved' : 'Last saved'} ${formatAutoSaveTime(logic.lastAutoSavedAt)}`
                  )}
                </span>
                {note?.id && (
                  <button
                    type="button"
                    onClick={logic.handleRegenerateEmbedding}
                    disabled={logic.isEmbedding}
                    className={`p-1 rounded-md transition ${
                      note.embedding_ready 
                        ? 'text-success hover:bg-success-light' 
                        : 'text-apple-gray-400 hover:bg-apple-gray-100'
                    } ${logic.isEmbedding ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                    title={logic.isEmbedding ? 'Regenerating embedding...' : 'Regenerate embedding'}
                    aria-label="Regenerate embedding"
                  >
                    <RefreshCw className={`w-3 h-3 ${logic.isEmbedding ? 'animate-spin' : ''}`} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={logic.handleSaveWithoutClose}
                  className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium bg-black text-white rounded-md hover:bg-gray-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  disabled={logic.loading || !logic.title.trim()}
                  aria-busy={logic.loading}
                >
                  {logic.loading && <RefreshCw className="w-3 h-3 animate-spin" />}
                  {logic.loading ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>

            {/* Content Editor */}
            <div>
              {logic.rewriteUndo && !logic.showRewritePreview && (
                <div className="mb-2 flex items-center justify-between gap-2 p-2 bg-apple-blue-50 border border-apple-blue-200 rounded-lg" role="status">
                  <span className="text-xs font-medium text-apple-blue-900">AI rewrite applied. Not saved yet.</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={logic.handleUndoRewrite}
                      className="px-2 py-1 text-xs font-medium bg-apple-blue-600 text-white rounded-md hover:bg-apple-blue-700 transition-colors"
                      title="Put the text back as it was before the rewrite"
                    >
                      Undo rewrite
                    </button>
                    <button
                      type="button"
                      onClick={logic.dismissRewriteUndo}
                      className="px-2 py-1 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 transition-colors"
                    >
                      Keep
                    </button>
                  </div>
                </div>
              )}
              {logic.showRewritePreview && logic.rewrittenContent ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-2 bg-apple-blue-50 border border-apple-blue-200 rounded-lg">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-apple-blue-700" />
                      <span className="text-xs font-medium text-apple-blue-900">AI Rewritten Version</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-apple-blue-900" aria-label="Summary of changes">
                        {(() => {
                          const summary = summarizeDiff(diffLines(logic.content, logic.editableRewrittenContent));
                          return summary.changed ? `+${summary.added} / -${summary.removed} lines` : 'no changes';
                        })()}
                      </span>
                      <div className="inline-flex rounded-md border border-apple-blue-200 overflow-hidden" role="group" aria-label="Compare view">
                        {(['changes', 'side'] as const).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            aria-pressed={logic.rewriteViewMode === mode}
                            onClick={() => logic.setRewriteViewMode(mode)}
                            className={`px-2 py-1 text-xs font-medium transition-colors ${
                              logic.rewriteViewMode === mode ? 'bg-apple-blue-600 text-white' : 'bg-white text-apple-blue-700 hover:bg-apple-blue-50'
                            }`}
                          >
                            {mode === 'changes' ? 'Changes' : 'Side by side'}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={logic.handleApplyRewrite}
                        className="px-2 py-1 text-xs font-medium bg-apple-blue-600 text-white rounded-md hover:bg-apple-blue-700 transition-colors flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" />
                        Apply
                      </button>
                      <button
                        type="button"
                        onClick={logic.handleCancelRewrite}
                        className="px-2 py-1 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 transition-colors flex items-center gap-1"
                      >
                        <XIcon className="w-3 h-3" />
                        Cancel
                      </button>
                    </div>
                  </div>
                  {logic.rewriteViewMode === 'changes' ? (
                    <RewriteDiffView before={logic.content} after={logic.editableRewrittenContent} />
                  ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="text-xs font-semibold text-apple-gray-500 uppercase mb-1">Original</div>
                      <div className="input min-h-[400px] max-h-[60vh] overflow-y-auto text-sm text-apple-gray-600 bg-apple-gray-50">
                        {logic.content || '*No content yet*'}
                      </div>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <div className="text-xs font-semibold text-apple-gray-500 uppercase">
                          AI Rewritten
                        </div>
                        <button
                          type="button"
                          onClick={() => logic.setShowRewriteRenderedPreview(!logic.showRewriteRenderedPreview)}
                          className="px-2 py-0.5 text-xs rounded border border-apple-gray-300 text-apple-gray-600 hover:bg-apple-gray-100"
                        >
                          {logic.showRewriteRenderedPreview ? 'Edit' : 'Preview'}
                        </button>
                      </div>
                      {logic.showRewriteRenderedPreview ? (
                        <div className="input min-h-[400px] max-h-[60vh] overflow-y-auto text-sm bg-surface">
                          <ReactMarkdown
                            components={{
                              h1: ({ children }) => <h1 className="text-xl font-bold mb-2 mt-4 first:mt-0">{children}</h1>,
                              h2: ({ children }) => <h2 className="text-lg font-bold mb-2 mt-3 first:mt-0">{children}</h2>,
                              h3: ({ children }) => <h3 className="text-base font-bold mb-1.5 mt-2 first:mt-0">{children}</h3>,
                              h4: ({ children }) => <h4 className="text-sm font-bold mb-1 mt-2 first:mt-0">{children}</h4>,
                              p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                              strong: ({ children }) => <strong className="font-bold">{children}</strong>,
                              ul: ({ children }) => <ul className="list-disc ml-4 mb-2">{children}</ul>,
                              ol: ({ children }) => <ol className="list-decimal ml-4 mb-2">{children}</ol>,
                              li: ({ children }) => <li className="mb-0.5">{children}</li>,
                              code: ({ children, ...props }) => {
                                const inline = !props.className?.includes('language-');
                                if (inline) {
                                  return <code className="bg-gray-100 px-1.5 py-0.5 rounded text-sm font-mono text-gray-800">{children}</code>;
                                }
                                const content = typeof children === 'string' ? children : 
                                              Array.isArray(children) ? children.join('') : String(children);
                                const trimmedContent = content.split('\n').map(line => line.trimStart()).join('\n');
                                return <code className="block bg-gray-100 p-2 rounded text-sm font-mono text-gray-800 overflow-x-auto whitespace-pre">{trimmedContent}</code>;
                              },
                              pre: ({ children }) => <pre className="mb-2 overflow-x-auto">{children}</pre>,
                            }}
                          >
                            {logic.editableRewrittenContent}
                          </ReactMarkdown>
                        </div>
                      ) : (
                        <SmartTextarea
                          autoGrow={false}
                          value={logic.editableRewrittenContent}
                          onChange={(e) => logic.setEditableRewrittenContent(e.target.value)}
                          className="input text-sm min-h-[400px] max-h-[60vh] resize-y overflow-y-auto"
                          placeholder="AI rewritten content (you can edit this before applying)..."
                        />
                      )}
                    </div>
                  </div>
                  )}
                </div>
              ) : (
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <button
                      type="button"
                      onClick={() => logic.setShowPreview(!logic.showPreview)}
                      className="min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 flex items-center gap-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
                      title={logic.showPreview ? 'Switch to edit mode' : 'Preview markdown'}
                      aria-label={logic.showPreview ? 'Switch to edit mode' : 'Preview markdown'}
                      aria-pressed={logic.showPreview}
                    >
                      {logic.showPreview ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      {logic.showPreview ? 'Edit' : 'Preview'}
                    </button>
                    <button
                      type="button"
                      onClick={() => logic.setShowRawText(!logic.showRawText)}
                      className={`min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-md border flex items-center gap-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500 ${
                        logic.showRawText
                          ? 'border-techsales bg-techsales-light text-techsales-dark hover:bg-techsales-light'
                          : 'border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100'
                      }`}
                      title="Toggle raw text view - See markdown formatting (**, ```, etc.)"
                      aria-label="Toggle raw markdown view"
                      aria-pressed={logic.showRawText}
                    >
                      <FileText className="w-3 h-3" />
                      {logic.showRawText ? 'Rendered' : 'Raw'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDrawingCanvas(true)}
                      className="min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 flex items-center gap-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
                      title="Open drawing canvas to create sketches"
                      aria-label="Open drawing canvas"
                    >
                      <Pencil className="w-3 h-3" />
                      Draw
                    </button>
                  </div>
                  {logic.showRawText ? (
                    <div className="mb-4 min-h-[400px]">
                      <SmartTextarea
                        value={logic.content}
                        onChange={(e) => logic.setContent(e.target.value)}
                        onSave={() => {
                          if (!logic.loading && logic.title.trim()) void logic.handleSaveWithoutClose();
                        }}
                        className="bg-gray-50 border border-gray-300 rounded-md overflow-x-auto p-4 font-mono text-xs text-gray-800 whitespace-pre-wrap min-h-[400px] max-h-[60vh] overflow-y-auto w-full resize-y"
                        placeholder="*No content yet*"
                        spellCheck={false}
                      />
                    </div>
                  ) : logic.showPreview ? (
                    <div className="input text-sm min-h-[400px] max-h-[60vh] overflow-y-auto p-3 bg-surface note-preview">
                      <style>{`
                        .note-preview ul {
                          list-style-type: disc;
                        }
                        .note-preview ul ul {
                          list-style-type: '- ';
                        }
                      `}</style>
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          h1: ({ children }) => <h1 className="text-lg font-bold mb-2 mt-3 first:mt-0">{children}</h1>,
                          h2: ({ children }) => <h2 className="text-base font-bold mb-2 mt-3 first:mt-0">{children}</h2>,
                          h3: ({ children }) => <h3 className="text-sm font-bold mb-1.5 mt-2 first:mt-0">{children}</h3>,
                          h4: ({ children }) => <h4 className="text-sm font-semibold mb-1 mt-2 first:mt-0">{children}</h4>,
                          p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                          strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                          code: ({ children, className }) => {
                            const isBlock = className?.includes('language-');
                            if (isBlock) {
                              return (
                                <code
                                  className={`${className} font-mono text-gray-900`}
                                  style={{ fontSize: '12px', lineHeight: '1.6' }}
                                >
                                  {children}
                                </code>
                              );
                            }
                            return (
                              <code
                                className="bg-gray-100 px-1.5 py-0.5 rounded font-mono text-gray-800"
                                style={{ fontSize: '12px' }}
                              >
                                {children}
                              </code>
                            );
                          },
                          pre: ({ children }) => (
                            <pre
                              className="bg-gray-100 border border-gray-300 rounded-md overflow-x-auto mb-3 p-3 font-mono"
                              style={{ fontSize: '12px', lineHeight: '1.6', backgroundColor: '#f3f4f6' }}
                            >
                              {children}
                            </pre>
                          ),
                          ul: ({ children }) => <ul className="mb-2 space-y-0.5 ml-5 pl-0">{children}</ul>,
                          ol: ({ children }) => <ol className="list-decimal mb-2 space-y-0.5 ml-5 pl-0">{children}</ol>,
                          li: ({ children }) => <li className="mb-0.5 ml-0">{children}</li>,
                          table: ({ children }) => (
                            <div className="overflow-x-auto my-3">
                              <table className="min-w-full border-collapse border border-apple-gray-300 text-sm">
                                {children}
                              </table>
                            </div>
                          ),
                          thead: ({ children }) => <thead className="bg-apple-gray-100">{children}</thead>,
                          tbody: ({ children }) => <tbody>{children}</tbody>,
                          tr: ({ children }) => <tr className="border-b border-apple-gray-200">{children}</tr>,
                          th: ({ children }) => (
                            <th className="border border-apple-gray-300 px-3 py-2 text-left font-semibold text-apple-gray-700">
                              {children}
                            </th>
                          ),
                          td: ({ children }) => (
                            <td className="border border-apple-gray-300 px-3 py-2 text-apple-gray-600">
                              {children}
                            </td>
                          ),
                        }}
                      >
                        {logic.content || '*No content yet*'}
                      </ReactMarkdown>
                    </div>
                  ) : (
                    <LexicalEditor
                      key={editorKey}
                      value={logic.content}
                      onChange={logic.setContent}
                      placeholder="Note content... (supports **bold**, `code`, ```code blocks```)"
                      className="flex flex-col"
                      noteId={note?.id ?? logic.autoSavedNoteId}
                      onImageUpload={logic.handleImageUpload}
                      onSave={() => {
                        if (!logic.loading && logic.title.trim()) void logic.handleSaveWithoutClose();
                      }}
                    />
                  )}
                </div>
              )}
            </div>

    </>
  );
}
