import { useMemo, useState } from 'react';
import { Building2, Trash2, RefreshCw, Search, X, FileText } from 'lucide-react';
import type { ImageInfo } from '../../../services/api';
import { SectionHeader } from './SectionHeader';
import { FoldAllButtons, FoldGroup, ShowMore, useFoldState } from './LongList';
import { compareNames, matchesQuery, pageInfo } from '../../../utils/settings/longLists';
import { ACCOUNT_NAME_CLASS } from '../../../utils/account/accountMask';

interface ImagesSectionProps {
  images: ImageInfo[];
  deletingImageId: string | null;
  onDeleteImage: (image: ImageInfo) => Promise<void>;
  formatBytes: (bytes: number) => string;
}

const ORPHANED = 'Orphaned (no account)';
/** Pictures per account before "Show more". */
const PER_GROUP = 12;
/** Accounts listed before "Show more accounts". */
const GROUPS_STEP = 12;
/** Accounts open when nobody folded or opened one yet. */
const OPEN_FIRST = 3;

/**
 * Images and files of notes as a thumbnail grid, one foldable group per account (the first three open,
 * the state is remembered), the orphaned ones last. A search over account, file and note names opens
 * every group with a hit. Long groups and long account lists show a first page with "Show more".
 */
export function ImagesSection({
  images,
  deletingImageId,
  onDeleteImage,
  formatBytes,
}: ImagesSectionProps) {
  const [filter, setFilter] = useState<'all' | 'linked' | 'orphaned'>('all');
  const [query, setQuery] = useState('');
  const [shownPerGroup, setShownPerGroup] = useState<Record<string, number>>({});
  const [shownGroups, setShownGroups] = useState(GROUPS_STEP);
  const searching = query.trim() !== '';
  const fold = useFoldState('images', { openFirst: OPEN_FIRST, forceOpen: searching });

  const orphanedCount = images.filter((img) => !img.account_name).length;
  const totalBytes = images.reduce((sum, img) => sum + img.size_bytes, 0);

  const sortedGroups = useMemo(() => {
    const visible = images.filter(
      (img) =>
        (filter === 'all' || (filter === 'orphaned') === !img.account_name) &&
        matchesQuery(query, [img.account_name ?? ORPHANED, img.original_filename, img.filename, img.note_title]),
    );
    const groups = new Map<string, ImageInfo[]>();
    for (const img of visible) {
      const key = img.account_name || ORPHANED;
      const list = groups.get(key);
      if (list) list.push(img);
      else groups.set(key, [img]);
    }
    // accounts A–Z, orphaned last
    return [...groups.entries()].sort(([a], [b]) => (a === ORPHANED ? 1 : b === ORPHANED ? -1 : compareNames(a, b)));
  }, [images, filter, query]);

  const groupNames = sortedGroups.map(([name]) => name);
  const groupsPage = pageInfo(sortedGroups.length, shownGroups, GROUPS_STEP);
  const nameOf = (image: ImageInfo) => image.original_filename || image.filename;

  const renderTile = (image: ImageInfo) => {
    const isImage = image.kind !== 'file' && image.mime_type.startsWith('image/');
    const ext = (nameOf(image).split('.').pop() || image.mime_type.split('/').pop() || '').slice(0, 5).toUpperCase();
    const deleting = deletingImageId === image.id;
    return (
      <figure key={image.id} className={`bx-img-tile bx-ll-hoverrow${deleting ? ' is-busy' : ''}`} data-testid="image-tile">
        <div className="bx-img-thumb">
          {isImage ? (
            <img src={image.url} alt={nameOf(image)} loading="lazy" />
          ) : (
            <span className="bx-img-file" aria-hidden="true">
              <FileText className="w-6 h-6" />
              <small>{ext}</small>
            </span>
          )}
          <span className="bx-ll-acts bx-img-acts">
            <button
              type="button"
              onClick={() => onDeleteImage(image)}
              disabled={deleting}
              className="bx-ll-ib is-del"
              aria-label={`Delete ${nameOf(image)}`}
              title="Delete"
            >
              {deleting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            </button>
          </span>
        </div>
        <figcaption>
          <b title={nameOf(image)}>{nameOf(image)}</b>
          <small>
            {formatBytes(image.size_bytes)} • {image.mime_type}
          </small>
          {image.note_title ? (
            <small className="bx-img-note" title={`Note: ${image.note_title}`}>Note: {image.note_title}</small>
          ) : (
            !image.note_id && <small className="bx-img-note is-warn">Not linked to any note</small>
          )}
        </figcaption>
      </figure>
    );
  };

  return (
    <div className="space-y-6 bx-imgs">
      <SectionHeader
        title={`Images (${images.length})`}
        description={`Images and files uploaded to notes, grouped by account. Total size: ${formatBytes(totalBytes)}`}
      />

      {images.length > 0 && (
        <>
          <div className="bx-cs-tiles bx-cs-tiles3">
            <div className="bx-cs-tile is-sky"><b>{images.length}</b><span>images and files</span></div>
            <div className="bx-cs-tile is-mint"><b>{formatBytes(totalBytes)}</b><span>total size</span></div>
            <div className="bx-cs-tile is-peach"><b>{orphanedCount}</b><span>without account</span></div>
          </div>
          <div className="bx-ll-toolbar">
            <div className="relative bx-cs-search bx-ll-search">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search accounts, files or notes..."
                aria-label="Search accounts, files or notes"
                className="w-full pl-10 pr-9 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              />
              {query && (
                <button type="button" aria-label="Clear the search" onClick={() => setQuery('')} className="bx-ll-clear">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="bx-cs-seg" role="group" aria-label="Filter images">
              {([['all', 'All'], ['linked', 'With account'], ['orphaned', 'Orphaned']] as const).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={filter === key} className={filter === key ? 'is-active' : ''} onClick={() => setFilter(key)}>
                  {label}
                </button>
              ))}
            </div>
            {sortedGroups.length > 1 && !searching && (
              <FoldAllButtons label="Fold the accounts" onOpenAll={() => fold.setAll(groupNames, true)} onFoldAll={() => fold.setAll(groupNames, false)} />
            )}
          </div>
        </>
      )}

      <div className="bx-ll-groups">
        {sortedGroups.slice(0, groupsPage.visible).map(([accountName, accountImages], index) => {
          const orphaned = accountName === ORPHANED;
          const open = fold.isOpen(accountName, index);
          const page = pageInfo(accountImages.length, shownPerGroup[accountName] ?? PER_GROUP, PER_GROUP);
          return (
            <FoldGroup
              key={accountName}
              id={`img-g-${index}`}
              testId="image-group"
              open={open}
              onToggle={(o) => fold.setOpen(accountName, o)}
              tone={orphaned ? 'warn' : undefined}
              icon={<Building2 className="bx-ll-hicon w-4 h-4" aria-hidden="true" />}
              title={<span className={orphaned ? undefined : ACCOUNT_NAME_CLASS}>{accountName}</span>}
              count={accountImages.length}
              meta={formatBytes(accountImages.reduce((sum, img) => sum + img.size_bytes, 0))}
            >
              <div className="bx-img-grid">{accountImages.slice(0, page.visible).map(renderTile)}</div>
              <ShowMore
                rest={page.rest}
                next={page.next}
                noun={page.next === 1 ? 'picture' : 'pictures'}
                onMore={() => setShownPerGroup((s) => ({ ...s, [accountName]: page.visible + PER_GROUP }))}
                onAll={() => setShownPerGroup((s) => ({ ...s, [accountName]: accountImages.length }))}
              />
            </FoldGroup>
          );
        })}
        <ShowMore
          rest={groupsPage.rest}
          next={groupsPage.next}
          noun={groupsPage.next === 1 ? 'account' : 'accounts'}
          onMore={() => setShownGroups(groupsPage.visible + GROUPS_STEP)}
          onAll={() => setShownGroups(sortedGroups.length)}
          testId="image-groups-more"
        />
      </div>

      {images.length > 0 && sortedGroups.length === 0 && (
        <div className="bx-cs-empty bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-8 text-center text-apple-gray-500">
          {searching ? `No images match "${query}"` : 'No images in this filter'}
        </div>
      )}

      {images.length === 0 && (
        <div className="bx-cs-empty bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-8 text-center text-apple-gray-500">
          No images found
        </div>
      )}
    </div>
  );
}
