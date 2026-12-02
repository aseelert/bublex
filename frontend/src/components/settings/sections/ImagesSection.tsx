import { useState } from 'react';
import { Building2, Trash2, RefreshCw } from 'lucide-react';
import type { ImageInfo } from '../../../services/api';
import { SectionHeader } from './SectionHeader';

interface ImagesSectionProps {
  images: ImageInfo[];
  deletingImageId: string | null;
  onDeleteImage: (image: ImageInfo) => Promise<void>;
  formatBytes: (bytes: number) => string;
}

export function ImagesSection({
  images,
  deletingImageId,
  onDeleteImage,
  formatBytes,
}: ImagesSectionProps) {
  const [filter, setFilter] = useState<'all' | 'linked' | 'orphaned'>('all');
  const orphanedCount = images.filter(img => !img.account_name).length;
  const visible = images.filter(img => filter === 'all' || (filter === 'orphaned') === !img.account_name);
  // Group images by account
  const groupedImages = visible.reduce((groups, img) => {
    const key = img.account_name || 'Orphaned (no account)';
    if (!groups[key]) groups[key] = [];
    groups[key].push(img);
    return groups;
  }, {} as Record<string, ImageInfo[]>);
  
  // Sort groups: accounts first (alphabetically), orphaned last
  const sortedGroups = Object.entries(groupedImages).sort(([a], [b]) => {
    if (a === 'Orphaned (no account)') return 1;
    if (b === 'Orphaned (no account)') return -1;
    return a.localeCompare(b);
  });

  return (
    <div className="space-y-6">
      <SectionHeader
        title={`Images (${images.length})`}
        description={`Images uploaded to notes, grouped by account. Total size: ${formatBytes(images.reduce((sum, img) => sum + img.size_bytes, 0))}`}
      />

      {images.length > 0 && (
        <div className="bx-cs-toolbar">
          <div className="bx-cs-tiles bx-cs-tiles3 flex-1">
            <div className="bx-cs-tile is-sky"><b>{images.length}</b><span>images</span></div>
            <div className="bx-cs-tile is-mint"><b>{formatBytes(images.reduce((sum, img) => sum + img.size_bytes, 0))}</b><span>total size</span></div>
            <div className="bx-cs-tile is-peach"><b>{orphanedCount}</b><span>without account</span></div>
          </div>
          <div className="bx-cs-seg" role="group" aria-label="Filter images">
            {([['all', 'All'], ['linked', 'With account'], ['orphaned', 'Orphaned']] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={filter === key} className={filter === key ? 'is-active' : ''} onClick={() => setFilter(key)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {sortedGroups.map(([accountName, accountImages]) => (
        <div key={accountName} className="bx-cs-imggroup bg-surface rounded-xl shadow-sm border border-apple-gray-200 overflow-hidden">
          <div className={`px-4 py-3 border-b border-apple-gray-200 flex items-center justify-between ${
            accountName === 'Orphaned (no account)' ? 'bg-warning-light' : 'bg-apple-gray-50'
          }`}>
            <div className="flex items-center gap-2">
              <Building2 className={`w-4 h-4 ${accountName === 'Orphaned (no account)' ? 'text-warning' : 'text-apple-gray-600'}`} />
              <span className={`font-medium ${accountName === 'Orphaned (no account)' ? 'text-warning-dark' : 'text-apple-gray-900'}`}>
                {accountName}
              </span>
            </div>
            <span className="text-xs text-apple-gray-500">
              {accountImages.length} image{accountImages.length !== 1 ? 's' : ''} • {formatBytes(accountImages.reduce((sum, img) => sum + img.size_bytes, 0))}
            </span>
          </div>
          <div className="bx-cs-imggrid divide-y divide-apple-gray-100">
            {accountImages.map((image) => (
              <div key={image.id} className="bx-cs-img p-4 flex items-center gap-4">
                <img 
                  src={image.url} 
                  alt={image.filename} 
                  className="w-16 h-16 object-cover rounded-lg border border-apple-gray-200 flex-shrink-0" 
                />
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-apple-gray-900 text-sm truncate">{image.filename}</div>
                  <div className="text-xs text-apple-gray-500">
                    {formatBytes(image.size_bytes)} • {image.mime_type}
                  </div>
                  {image.note_title && (
                    <div className="text-xs text-apple-gray-600 mt-1 truncate">
                      Note: {image.note_title}
                    </div>
                  )}
                  {!image.note_id && (
                    <div className="text-xs text-warning mt-1">Not linked to any note</div>
                  )}
                </div>
                <button 
                  onClick={() => onDeleteImage(image)} 
                  disabled={deletingImageId === image.id}
                  className="p-2 text-error hover:bg-error-light rounded-lg disabled:opacity-50 flex-shrink-0"
                >
                  {deletingImageId === image.id ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Trash2 className="w-4 h-4" />
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}

      {images.length === 0 && (
        <div className="bx-cs-empty bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-8 text-center text-apple-gray-500">
          No images found
        </div>
      )}
    </div>
  );
}