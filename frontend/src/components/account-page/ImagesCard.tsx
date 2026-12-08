import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, ExternalLink, File as FileIcon, FileArchive, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo, Image as ImageIcon, MessageSquareText, LayoutGrid, List as ListIcon, Mail, Plus, Presentation, Trash2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { showToast } from '../common/Toast';
import { KIND_GROUP_LABEL, dateTimeDE, displayName, fileKind, fileStatus, kindLabel, type FileKind } from '../../utils/files/fileKind';
import { deleteImage, getDownloadUrl, getImageUrl, uploadFile, type ImageInfo } from '../../services/api';
import { Card, EmptyState, SearchField, Segmented, ShowMore, buttonPrimary, isBubbleLayout, usePaged } from './ui';
import { appStorage } from '../../utils/storage';

interface ImagesCardProps {
  images: ImageInfo[];
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
  /**
   * Bubble account panel: add pictures here and preview them in a lightbox instead of a new tab.
   * Files belong to an account through a note, so new ones are attached to this note.
   */
  upload?: { noteId: number; noteTitle?: string };
}

const formatBytes = (bytes: number) => {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
};

const isImage = (img: ImageInfo) => !!img.mime_type?.startsWith('image/');

/** Colour and icon per kind, so an Excel, a PDF or a deck is recognisable at a glance. */
const KIND_STYLE: Record<FileKind, { bg: string; fg: string; icon: ReactNode }> = {
  transcript: { bg: '#E0F2F1', fg: '#0F766E', icon: <MessageSquareText className="w-full h-full" /> },
  image: { bg: '#E7E3FB', fg: '#5B4BC4', icon: <FileImage className="w-full h-full" /> },
  pdf: { bg: '#FDE2E0', fg: '#C2372D', icon: <FileText className="w-full h-full" /> },
  sheet: { bg: '#DDF3E4', fg: '#1E7A45', icon: <FileSpreadsheet className="w-full h-full" /> },
  doc: { bg: '#DDEBFB', fg: '#2459B3', icon: <FileText className="w-full h-full" /> },
  slides: { bg: '#FDEBD9', fg: '#B5561B', icon: <Presentation className="w-full h-full" /> },
  text: { bg: '#ECECF2', fg: '#4B4A5E', icon: <FileText className="w-full h-full" /> },
  mail: { bg: '#E3F1F8', fg: '#1F6B8C', icon: <Mail className="w-full h-full" /> },
  audio: { bg: '#F6E3F4', fg: '#9A3591', icon: <FileAudio className="w-full h-full" /> },
  video: { bg: '#F6E3F4', fg: '#9A3591', icon: <FileVideo className="w-full h-full" /> },
  archive: { bg: '#F3EEDC', fg: '#7A6420', icon: <FileArchive className="w-full h-full" /> },
  other: { bg: '#ECECF2', fg: '#4B4A5E', icon: <FileIcon className="w-full h-full" /> },
};

/** German short date, as in the note text: DD.MM.YYYY. */
const shortDate = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
};

const VIEW_KEY = 'bxFilesView';
type View = 'grid' | 'list';

function KindBadge({ image, size = 'md' }: { image: ImageInfo; size?: 'sm' | 'md' }) {
  const k = KIND_STYLE[fileKind(image)];
  return (
    <span className={`bxf-badge inline-flex items-center justify-center rounded-md font-bold tracking-wide ${size === 'sm' ? 'text-[9px] px-1.5 h-4' : 'text-[10px] px-2 h-5'}`} style={{ background: k.fg, color: '#fff' }}>
      {kindLabel(image)}
    </span>
  );
}

export default function ImagesCard({ images, onChanged, onError, upload }: ImagesCardProps) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | 'images' | 'files'>('all');
  const [sub, setSub] = useState<FileKind | null>(null);
  const [view, setView] = useState<View>(() => {
    try { return appStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
  });
  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const fileInput = useRef<HTMLInputElement>(null);

  const changeView = (v: View) => {
    setView(v);
    try { appStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ }
  };

  const counts = {
    all: images.length,
    images: images.filter(isImage).length,
    files: images.filter((i) => !isImage(i)).length,
  };

  // File kinds present among the non-pictures (Spreadsheets 2, PDF 1, ...): a second filter row
  const fileKinds = useMemo(() => {
    const m = new Map<FileKind, number>();
    images.filter((i) => !isImage(i)).forEach((i) => { const k = fileKind(i); m.set(k, (m.get(k) ?? 0) + 1); });
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [images]);

  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return images
      .filter((i) => (kind === 'all' ? true : kind === 'images' ? isImage(i) : !isImage(i)))
      .filter((i) => !sub || kind === 'images' || fileKind(i) === sub)
      .filter((i) => !q || `${displayName(i)} ${i.note_title ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));
  }, [images, query, kind, sub]);
  const paged = usePaged(matching, isBubbleLayout() ? (view === 'list' ? 12 : 8) : 12, 24, `${kind}|${sub}|${query}|${view}`);
  const totalBytes = images.reduce((sum, img) => sum + (img.size_bytes || 0), 0);

  const lightboxItems = useMemo(() => matching.filter(isImage), [matching]);
  const lightboxIndex = lightboxItems.findIndex((i) => i.id === lightboxId);
  const stepLightbox = (delta: number) => {
    if (lightboxIndex < 0 || lightboxItems.length === 0) return;
    setLightboxId(lightboxItems[(lightboxIndex + delta + lightboxItems.length) % lightboxItems.length].id);
  };
  useEffect(() => {
    if (!lightboxId && !confirmId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setLightboxId(null); setConfirmId(null); }
      else if (lightboxId && e.key === 'ArrowRight') stepLightbox(1);
      else if (lightboxId && e.key === 'ArrowLeft') stepLightbox(-1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const onFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !upload) return;
    setUploading(true);
    const added: string[] = [];
    const names: string[] = [];
    try {
      for (const file of Array.from(files)) {
        const res = await uploadFile(file, upload.noteId);
        added.push(res.id);
        names.push(file.name);
      }
      await onChanged();
      // Show the new ones first, whatever filter was on, and mark them for a moment
      setKind('all'); setSub(null); setQuery('');
      setFresh(new Set(added));
      window.setTimeout(() => setFresh(new Set()), 6000);
      showToast(
        names.length === 1
          ? `Added “${names[0]}” to the note “${upload.noteTitle ?? 'this note'}”`
          : `Added ${names.length} files to the note “${upload.noteTitle ?? 'this note'}”`,
        'success',
      );
    } catch (error) {
      console.error('Failed to upload', error);
      const detail = (error as { response?: { data?: { detail?: string } } }).response?.data?.detail;
      onError(detail ? `Could not add the file: ${detail}` : 'Could not add the file');
      if (added.length) await onChanged();
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const remove = async (image: ImageInfo) => {
    setBusyId(image.id);
    try {
      await deleteImage(image.id);
      await onChanged();
      showToast(`Deleted “${displayName(image)}”`, 'success');
    } catch (error) {
      console.error('Failed to delete image', error);
      onError(`Could not delete “${displayName(image)}”`);
    } finally {
      setBusyId(null);
      setConfirmId(null);
    }
  };

  const open = (image: ImageInfo, e: React.MouseEvent) => {
    if (upload && isImage(image)) { e.preventDefault(); setLightboxId(image.id); }
  };

  const meta = (image: ImageInfo) => [kindLabel(image), formatBytes(image.size_bytes), image.created_at ? `added ${shortDate(image.created_at)}` : ''].filter(Boolean).join(' · ');
  /** Everything known about a file, for the hover card. */
  const details = (image: ImageInfo) => [
    displayName(image),
    `${KIND_GROUP_LABEL[fileKind(image)]} · ${kindLabel(image)} · ${formatBytes(image.size_bytes) || 'size unknown'}`,
    image.created_at ? `Added ${dateTimeDE(image.created_at)}` : '',
    image.note_title ? `Note: ${image.note_title}` : 'Not linked to a note',
    image.ai_context?.reason ?? '',
  ].filter(Boolean).join('\n');
  const chips = (image: ImageInfo) => {
    const list = fileStatus(image);
    return list.length === 0 ? null : (
      <span className="bxf-chips">{list.map((c) => <span key={c.label} className={`bxf-chip tone-${c.tone}`} title={c.title}>{c.label}</span>)}</span>
    );
  };

  /** Asks before deleting, in place, with the file's name and what it is attached to. */
  const confirmBox = (image: ImageInfo, compact: boolean) => (
    <div className={`bxf-confirm ${compact ? 'is-tile' : ''}`} role="alertdialog" aria-label={`Delete ${displayName(image)}?`} onClick={(e) => e.stopPropagation()}>
      <p><b>Delete “{displayName(image)}”?</b><span>{image.note_title ? `It is removed from the note “${image.note_title}”. ` : ''}This cannot be undone.</span></p>
      <div>
        <button type="button" className="bxf-keep" onClick={() => setConfirmId(null)} autoFocus>Keep</button>
        <button type="button" className="bxf-del" disabled={busyId === image.id} onClick={() => void remove(image)}>
          <Trash2 className="w-3.5 h-3.5" /> {busyId === image.id ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </div>
  );

  const deleteButton = (image: ImageInfo) => (
    <button type="button" onClick={(e) => { e.stopPropagation(); setConfirmId(image.id); }} title={`Delete ${displayName(image)}`} aria-label={`Delete ${displayName(image)}`} className="bxf-act bxf-act-del">
      <Trash2 className="w-3.5 h-3.5" />
    </button>
  );

  return (
    <Card
      id="images"
      title="Images & files"
      icon={<ImageIcon className="w-4 h-4" />}
      count={images.length}
      action={
        <>
          {totalBytes > 0 && <span className="text-xs text-apple-gray-500">{formatBytes(totalBytes)}</span>}
          {upload && (
            <>
              <input ref={fileInput} type="file" multiple hidden onChange={(e) => onFiles(e.target.files)} />
              <button onClick={() => fileInput.current?.click()} disabled={uploading} className={buttonPrimary} title={`Pictures and files are added to the note “${upload.noteTitle ?? 'this note'}”`}>
                <Plus className="w-4 h-4" /> {uploading ? 'Adding…' : 'Add file'}
              </button>
            </>
          )}
        </>
      }
    >
      {images.length === 0 ? (
        <EmptyState
          icon={<ImageIcon className="w-8 h-8" />}
          text="No images or files yet"
          hint={upload ? 'Add one here: it is attached to the open note.' : 'They appear here once you add them to a note of this account.'}
        />
      ) : (
        <>
          <div className="bxf-bar flex flex-wrap items-center gap-2 mb-3">
            <Segmented
              value={kind}
              onChange={(v) => { setKind(v); setSub(null); }}
              options={[
                { value: 'all', label: 'All', count: counts.all },
                { value: 'images', label: 'Images', count: counts.images },
                { value: 'files', label: 'Files', count: counts.files },
              ]}
            />
            <div className="bxf-view ml-auto inline-flex items-center gap-1 rounded-lg bg-apple-gray-100 p-1" role="group" aria-label="View">
              <button type="button" aria-pressed={view === 'grid'} title="Grid" onClick={() => changeView('grid')} className={view === 'grid' ? 'is-on' : ''}><LayoutGrid className="w-3.5 h-3.5" /></button>
              <button type="button" aria-pressed={view === 'list'} title="List: name, type, size and date" onClick={() => changeView('list')} className={view === 'list' ? 'is-on' : ''}><ListIcon className="w-3.5 h-3.5" /></button>
            </div>
            {images.length > 8 && <SearchField value={query} onChange={setQuery} placeholder={`Search ${images.length} files…`} className="w-full" />}
          </div>
          {kind !== 'images' && fileKinds.length > 1 && (
            <div className="bxf-kinds flex flex-wrap gap-1.5 mb-3" role="group" aria-label="File type">
              {fileKinds.map(([k, n]) => (
                <button key={k} type="button" aria-pressed={sub === k} onClick={() => { setSub(sub === k ? null : k); if (kind === 'all') setKind('files'); }}
                  className={`bxf-kind ${sub === k ? 'is-on' : ''}`} style={{ ['--k' as string]: KIND_STYLE[k].fg, ['--kb' as string]: KIND_STYLE[k].bg }}>
                  {KIND_GROUP_LABEL[k]} <span>{n}</span>
                </button>
              ))}
            </div>
          )}

          {matching.length === 0 ? (
            <p className="py-6 text-center text-sm text-apple-gray-500">Nothing matches.</p>
          ) : view === 'list' ? (
            <ul className="bxf-list divide-y divide-apple-gray-100 rounded-lg border border-apple-gray-200 overflow-hidden">
              {paged.visible.map((image) => {
                const k = KIND_STYLE[fileKind(image)];
                return (
                  <li key={image.id} className={`bxf-row group relative ${fresh.has(image.id) ? 'is-fresh' : ''}`}>
                    <a href={getImageUrl(image.id)} target="_blank" rel="noreferrer" onClick={(e) => open(image, e)} className="bxf-row-main" title={details(image)}>
                      {isImage(image) ? (
                        <img src={getImageUrl(image.id)} alt="" loading="lazy" decoding="async" className="bxf-thumb object-cover" />
                      ) : (
                        <span className="bxf-thumb bxf-ico" style={{ background: k.bg, color: k.fg }}>{k.icon}</span>
                      )}
                      <span className="min-w-0 flex-1">
                        <b className="block truncate" title={displayName(image)}>{displayName(image)}</b>
                        <small className="block truncate">{meta(image)}{image.note_title ? ` · ${image.note_title}` : ''}</small>
                        {chips(image)}
                      </span>
                    </a>
                    <span className="bxf-acts">
                      <a href={getDownloadUrl(image.id)} download className="bxf-act" title="Download" aria-label={`Download ${displayName(image)}`} onClick={(e) => e.stopPropagation()}><Download className="w-3.5 h-3.5" /></a>
                      {deleteButton(image)}
                    </span>
                    {confirmId === image.id && confirmBox(image, false)}
                  </li>
                );
              })}
            </ul>
          ) : (
            <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {paged.visible.map((image) => {
                const k = KIND_STYLE[fileKind(image)];
                return (
                  <li key={image.id} className={`bxf-tile group relative rounded-lg border border-apple-gray-200 overflow-hidden bg-apple-gray-50 ${fresh.has(image.id) ? 'is-fresh' : ''}`}>
                    <a href={getImageUrl(image.id)} target="_blank" rel="noreferrer" className="block aspect-[4/3] bg-apple-gray-100 relative" onClick={(e) => open(image, e)}
                      title={details(image)}>
                      {isImage(image) ? (
                        <img src={getImageUrl(image.id)} alt={displayName(image)} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                      ) : (
                        <span className="bxf-fileface w-full h-full flex flex-col items-center justify-center gap-2" style={{ background: k.bg, color: k.fg }}>
                          <span className="w-9 h-9">{k.icon}</span>
                          <KindBadge image={image} />
                        </span>
                      )}
                      {!isImage(image) && <ExternalLink className="bxf-open w-3.5 h-3.5" aria-hidden="true" />}
                    </a>
                    <div className="px-2.5 py-2">
                      <div className="bxf-name text-xs font-medium text-apple-gray-800" title={displayName(image)}>{displayName(image)}</div>
                      <div className="text-[11px] text-apple-gray-500 truncate">{meta(image)}</div>
                      {chips(image)}
                      <div className="text-[11px] text-apple-gray-500 truncate" title={image.note_title ?? ''}>
                        {image.note_title ? `Note: ${image.note_title}` : 'Not linked to a note'}
                      </div>
                    </div>
                    <span className="bxf-acts bxf-acts-tile">
                      <a href={getDownloadUrl(image.id)} download className="bxf-act" title="Download" aria-label={`Download ${displayName(image)}`} onClick={(e) => e.stopPropagation()}><Download className="w-3.5 h-3.5" /></a>
                      {deleteButton(image)}
                    </span>
                    {confirmId === image.id && confirmBox(image, true)}
                  </li>
                );
              })}
            </ul>
          )}
          <ShowMore paged={paged} noun="more" />
        </>
      )}

      {lightboxIndex >= 0 && createPortal(
        <div className="bxp-lightbox fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-6" onClick={() => setLightboxId(null)} role="dialog" aria-label="Picture preview">
          <img role="presentation" src={getImageUrl(lightboxItems[lightboxIndex].id)} alt={displayName(lightboxItems[lightboxIndex])} className="max-w-full max-h-full rounded-xl shadow-2xl object-contain" onClick={(e) => e.stopPropagation()} />
          <div role="presentation" className="absolute top-4 right-4 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <a href={getDownloadUrl(lightboxItems[lightboxIndex].id)} download title="Download" className="w-9 h-9 rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25"><Download className="w-4 h-4" /></a>
            <button onClick={() => setLightboxId(null)} title="Close (Esc)" aria-label="Close" className="w-9 h-9 rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25"><X className="w-4 h-4" /></button>
          </div>
          <div role="presentation" className="absolute bottom-4 left-1/2 -translate-x-1/2 text-xs text-white/80 bg-black/40 rounded-full px-3 py-1" onClick={(e) => e.stopPropagation()}>
            {displayName(lightboxItems[lightboxIndex])} · {formatBytes(lightboxItems[lightboxIndex].size_bytes)} · added {dateTimeDE(lightboxItems[lightboxIndex].created_at)} · {lightboxIndex + 1} / {lightboxItems.length}
          </div>
        </div>,
        document.body,
      )}
    </Card>
  );
}
