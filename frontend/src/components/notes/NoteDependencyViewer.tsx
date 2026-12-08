/**
 * Note Dependency Viewer Component
 * =================================
 * 
 * Comprehensive visualization of all note relationships and dependencies.
 * Shows a complete picture of everything connected to a note.
 * 
 * Two views (tabs in the header, the last choice is remembered):
 *   - Lineage (default): linked notes laid out left to right with activity timelines
 *     (see LineageView.tsx and utils/lineage.ts)
 *   - Connections: the original circular graph below
 *
 * Features of the Connections view:
 *   - Related notes (bi-directional links)
 *   - Related images
 *   - Related action items
 *   - Related note versions
 *   - Related opportunities/links
 *   - Related persons
 *   - Interactive graph with zoom/pan
 *   - Click to navigate
 * 
 * Node Types:
 *   - Note (center): The current note
 *   - Notes: Linked notes
 *   - Images: Embedded images
 *   - Activities: Action items
 *   - Versions: Note history
 *   - Opportunities: External links
 *   - Persons: Assigned people
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import {
  X, ZoomIn, ZoomOut, Maximize2, FileText, Image as ImageIcon,
  CheckSquare, Clock, Link as LinkIcon, User, Network, Contact, Paperclip
} from 'lucide-react';
import { getNoteLinks } from '../../services/api/note-links.api';
import { getActionItems } from '../../services/api';
import { getNoteImages } from '../../services/api/images.api';
import { maskAccountNamesInText } from '../../utils/account/accountMask';
import LineageView from './LineageView';
import type { Note, ActionItem, Person, SalesforceOpportunity, Customer } from '../../types';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { appStorage } from '../../utils/storage';

interface NoteDependencyViewerProps {
  note: Note;
  opportunities?: SalesforceOpportunity[];
  onClose: () => void;
  onNavigateToNote?: (noteId: number) => void;
  onNavigateToActivity?: (activityId: number) => void;
}

type ViewMode = 'lineage' | 'connections';
const VIEW_STORAGE_KEY = 'bublex.dependencyViewer.view';

function loadViewMode(): ViewMode {
  try {
    return appStorage.getItem(VIEW_STORAGE_KEY) === 'connections' ? 'connections' : 'lineage';
  } catch {
    return 'lineage';
  }
}

interface GraphNode {
  id: string;
  type: 'note' | 'current-note' | 'image' | 'activity' | 'version' | 'opportunity' | 'person' | 'customer' | 'file';
  label: string;
  data: any;
  x: number;
  y: number;
}

interface GraphEdge {
  source: string;
  target: string;
  type: string;
  label?: string;
}

// Node type colors and icons
const NODE_STYLES = {
  'current-note': { color: '#3B82F6', icon: FileText, size: 40 },
  'note': { color: '#8B5CF6', icon: FileText, size: 30 },
  'image': { color: '#10B981', icon: ImageIcon, size: 25 },
  'activity': { color: '#F59E0B', icon: CheckSquare, size: 25 },
  'version': { color: '#6B7280', icon: Clock, size: 25 },
  'opportunity': { color: '#EF4444', icon: LinkIcon, size: 25 },
  'person': { color: '#EC4899', icon: User, size: 25 },
  'customer': { color: '#06B6D4', icon: Contact, size: 25 },
  'file': { color: '#0EA5E9', icon: Paperclip, size: 24 },
};

function NoteDependencyViewer({ 
  note, 
  opportunities = [], 
  onClose, 
  onNavigateToNote,
  onNavigateToActivity 
}: NoteDependencyViewerProps) {
  useEscapeClose(onClose);
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>(loadViewMode);

  const chooseView = (mode: ViewMode) => {
    setViewMode(mode);
    try {
      appStorage.setItem(VIEW_STORAGE_KEY, mode);
    } catch {
      // Remembering the tab is a convenience only.
    }
  };

  const loadDependencies = useCallback(async () => {
    try {
      setLoading(true);
      
      // Load all related data
      const [noteLinks, actionItems, attachments] = await Promise.all([
        getNoteLinks(note.id).catch(() => []),
        getActionItems({ note_id: note.id }).catch(() => []),
        getNoteImages(note.id).catch(() => []),
      ]);

      const newNodes: GraphNode[] = [];
      const newEdges: GraphEdge[] = [];

      // Center node - current note
      newNodes.push({
        id: `note-${note.id}`,
        type: 'current-note',
        label: note.title,
        data: note,
        x: 0,
        y: 0,
      });

      // Extract images from content
      const imageMatches = note.content?.match(/!\[([^\]]*)\]\(\/api\/images\/([a-f0-9-]{36})\)/g) || [];
      const imageIds = imageMatches.map((match, idx) => {
        const idMatch = match.match(/\/api\/images\/([a-f0-9-]{36})/);
        return idMatch ? idMatch[1] : `img-${idx}`;
      });

      // Add image nodes
      imageIds.forEach((imageId, idx) => {
        const nodeId = `image-${imageId}`;
        newNodes.push({
          id: nodeId,
          type: 'image',
          label: `Image ${idx + 1}`,
          data: { imageId, url: `/api/images/${imageId}` },
          x: 0,
          y: 0,
        });
        newEdges.push({
          source: `note-${note.id}`,
          target: nodeId,
          type: 'contains',
          label: 'contains',
        });
      });

      // Add linked notes
      noteLinks.forEach((link) => {
        const isOutgoing = link.source_note_id === note.id;
        const otherNoteId = isOutgoing ? link.target_note_id : link.source_note_id;
        const otherNoteTitle = isOutgoing ? link.target_note_title : link.source_note_title;
        const nodeId = `note-${otherNoteId}`;
        
        if (!newNodes.find(n => n.id === nodeId)) {
          newNodes.push({
            id: nodeId,
            type: 'note',
            label: otherNoteTitle || `Note ${otherNoteId}`,
            data: { id: otherNoteId, title: otherNoteTitle },
            x: 0,
            y: 0,
          });
        }
        
        newEdges.push({
          source: isOutgoing ? `note-${note.id}` : nodeId,
          target: isOutgoing ? nodeId : `note-${note.id}`,
          type: link.link_type,
          label: link.link_type,
        });
      });

      // Add action items
      actionItems.forEach((item: ActionItem) => {
        const nodeId = `activity-${item.id}`;
        newNodes.push({
          id: nodeId,
          type: 'activity',
          label: item.title,
          data: item,
          x: 0,
          y: 0,
        });
        newEdges.push({
          source: `note-${note.id}`,
          target: nodeId,
          type: 'has-activity',
          label: item.status,
        });
      });

      // Add note versions (placeholder - would need API)
      // noteVersions.forEach((version, idx) => { ... });

      // Add opportunities
      const noteOpportunities = opportunities.filter(opp =>
        opp.note_ids && opp.note_ids.includes(note.id)
      );
      noteOpportunities.forEach((opp, idx) => {
        const nodeId = `opportunity-${idx}`;
        newNodes.push({
          id: nodeId,
          type: 'opportunity',
          label: opp.title,
          data: opp,
          x: 0,
          y: 0,
        });
        newEdges.push({
          source: `note-${note.id}`,
          target: nodeId,
          type: 'linked-to',
          label: 'linked',
        });
      });

      // Add assigned persons (internal team)
      note.assigned_persons?.forEach((person: Person) => {
        const nodeId = `person-${person.id}`;
        newNodes.push({
          id: nodeId,
          type: 'person',
          label: person.name,
          data: person,
          x: 0,
          y: 0,
        });
        newEdges.push({
          source: `note-${note.id}`,
          target: nodeId,
          type: 'assigned-to',
          label: person.role?.name || person.role_type,
        });
      });

      // Add customer / business-partner contacts
      note.assigned_customers?.forEach((customer: Customer) => {
        const nodeId = `customer-${customer.id}`;
        newNodes.push({
          id: nodeId,
          type: 'customer',
          label: customer.name,
          data: customer,
          x: 0,
          y: 0,
        });
        newEdges.push({
          source: `note-${note.id}`,
          target: nodeId,
          type: 'customer',
          label: 'customer',
        });
      });

      // Add file attachments (documents / transcripts — not inline images)
      attachments.filter((a) => a.kind === 'file').forEach((file) => {
        const nodeId = `file-${file.id}`;
        newNodes.push({
          id: nodeId,
          type: 'file',
          label: file.original_filename || file.filename,
          data: file,
          x: 0,
          y: 0,
        });
        newEdges.push({
          source: `note-${note.id}`,
          target: nodeId,
          type: 'attached',
          label: file.vectorize ? 'vectorized' : 'attached',
        });
      });

      // Calculate positions using circular layout
      calculateLayout(newNodes, newEdges);
      
      setNodes(newNodes);
      setEdges(newEdges);
    } catch (error) {
      console.error('Failed to load dependencies:', error);
    } finally {
      setLoading(false);
    }
  }, [note, opportunities]);

  const calculateLayout = (nodes: GraphNode[], _edges: GraphEdge[]) => {
    // Center node at origin
    const centerNode = nodes.find(n => n.type === 'current-note');
    if (centerNode) {
      centerNode.x = 0;
      centerNode.y = 0;
    }

    // Group nodes by type
    const nodesByType: Record<string, GraphNode[]> = {};
    nodes.forEach(node => {
      if (node.type !== 'current-note') {
        if (!nodesByType[node.type]) {
          nodesByType[node.type] = [];
        }
        nodesByType[node.type].push(node);
      }
    });

    // Position each type in a ring around center
    const types = Object.keys(nodesByType);
    const typeAngleStep = (2 * Math.PI) / types.length;
    
    types.forEach((type, typeIdx) => {
      const typeNodes = nodesByType[type];
      const typeAngle = typeIdx * typeAngleStep;
      const radius = 250; // Distance from center
      
      // Position nodes of this type in an arc
      const arcAngleSpan = Math.PI / 3; // 60 degrees
      const nodeAngleStep = typeNodes.length > 1 ? arcAngleSpan / (typeNodes.length - 1) : 0;
      
      typeNodes.forEach((node, nodeIdx) => {
        const nodeAngle = typeAngle - arcAngleSpan / 2 + nodeIdx * nodeAngleStep;
        node.x = radius * Math.cos(nodeAngle);
        node.y = radius * Math.sin(nodeAngle);
      });
    });
  };

  // The Connections view loads its own data, only when it is shown.
  useEffect(() => {
    if (viewMode === 'connections') loadDependencies();
  }, [viewMode, loadDependencies]);

  const handleZoomIn = () => setScale(s => Math.min(s * 1.2, 3));
  const handleZoomOut = () => setScale(s => Math.max(s / 1.2, 0.3));
  const handleResetView = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleNodeClick = (node: GraphNode) => {
    setSelectedNode(node);
    
    // Navigate based on node type
    if (node.type === 'note' && onNavigateToNote) {
      onNavigateToNote(node.data.id);
    } else if (node.type === 'activity' && onNavigateToActivity) {
      onNavigateToActivity(node.data.id);
    } else if (node.type === 'opportunity') {
      window.open(node.data.link, '_blank');
    } else if (node.type === 'image') {
      window.open(node.data.url, '_blank');
    }
  };

  // Canvas rendering
  useEffect(() => {
    if (viewMode !== 'connections' || loading || !canvasRef.current || nodes.length === 0) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Set canvas size
    canvas.width = canvas.offsetWidth;
    canvas.height = canvas.offsetHeight;

    // Clear canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();

    // Apply transformations
    ctx.translate(canvas.width / 2 + offset.x, canvas.height / 2 + offset.y);
    ctx.scale(scale, scale);

    // Draw edges
    edges.forEach(edge => {
      const sourceNode = nodes.find(n => n.id === edge.source);
      const targetNode = nodes.find(n => n.id === edge.target);
      if (!sourceNode || !targetNode) return;

      ctx.strokeStyle = '#D1D5DB';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(sourceNode.x, sourceNode.y);
      ctx.lineTo(targetNode.x, targetNode.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw edge label
      const midX = (sourceNode.x + targetNode.x) / 2;
      const midY = (sourceNode.y + targetNode.y) / 2;
      ctx.fillStyle = '#6B7280';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(maskAccountNamesInText(edge.label || ''), midX, midY - 10); // canvas: no CSS masking
    });

    // Draw nodes
    nodes.forEach(node => {
      const style = NODE_STYLES[node.type];
      const isHovered = hoveredNode === node.id;
      const isSelected = selectedNode?.id === node.id;
      const nodeSize = style.size * (isHovered ? 1.2 : 1);

      // Draw node circle
      ctx.fillStyle = style.color;
      ctx.strokeStyle = isSelected ? '#000' : '#fff';
      ctx.lineWidth = isSelected ? 4 : 2;
      ctx.beginPath();
      ctx.arc(node.x, node.y, nodeSize / 2, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();

      // Draw node icon (simplified - just a circle for now)
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(node.x, node.y, nodeSize / 4, 0, 2 * Math.PI);
      ctx.fill();

      // Draw node label
      ctx.fillStyle = '#000';
      ctx.font = node.type === 'current-note' ? 'bold 14px sans-serif' : '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const maxWidth = 120;
      const label = maskAccountNamesInText(node.label); // canvas text cannot be blurred by CSS
      const text = label.length > 25 ? label.substring(0, 25) + '...' : label;
      ctx.fillText(text, node.x, node.y + nodeSize / 2 + 8, maxWidth);
    });

    ctx.restore();
  }, [nodes, edges, scale, offset, hoveredNode, selectedNode, viewMode, loading]);

  // Mouse interaction
  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const mouseX = (e.clientX - rect.left - canvas.width / 2 - offset.x) / scale;
    const mouseY = (e.clientY - rect.top - canvas.height / 2 - offset.y) / scale;

    // Check if hovering over any node
    let foundNode: string | null = null;
    for (const node of nodes) {
      const style = NODE_STYLES[node.type];
      const distance = Math.sqrt(Math.pow(mouseX - node.x, 2) + Math.pow(mouseY - node.y, 2));
      if (distance < style.size / 2) {
        foundNode = node.id;
        break;
      }
    }
    setHoveredNode(foundNode);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const mouseX = (e.clientX - rect.left - canvas.width / 2 - offset.x) / scale;
    const mouseY = (e.clientY - rect.top - canvas.height / 2 - offset.y) / scale;

    // Check if clicking on any node
    for (const node of nodes) {
      const style = NODE_STYLES[node.type];
      const distance = Math.sqrt(Math.pow(mouseX - node.x, 2) + Math.pow(mouseY - node.y, 2));
      if (distance < style.size / 2) {
        handleNodeClick(node);
        return;
      }
    }
  };

  if (viewMode === 'connections' && loading) {
    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center">
        <div className="bg-surface rounded-lg p-8">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading dependencies...</p>
        </div>
      </div>
    );
  }

  const stats = {
    notes: nodes.filter(n => n.type === 'note').length,
    images: nodes.filter(n => n.type === 'image').length,
    activities: nodes.filter(n => n.type === 'activity').length,
    versions: nodes.filter(n => n.type === 'version').length,
    opportunities: nodes.filter(n => n.type === 'opportunity').length,
    persons: nodes.filter(n => n.type === 'person').length,
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-surface rounded-lg shadow-2xl w-full max-w-7xl h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b">
          <div className="flex items-center gap-3">
            <Network className="w-6 h-6 text-info" />
            <div>
              <h2 className="text-xl font-semibold">Note Dependencies</h2>
              <p className="text-sm text-gray-600">{note.title}</p>
            </div>
          </div>
          <div className="flex items-center gap-1 rounded-lg p-1 bg-surface-sunken" role="tablist" aria-label="View">
            {([['lineage', 'Lineage'], ['connections', 'Connections']] as const).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={viewMode === mode}
                onClick={() => chooseView(mode)}
                className={`px-3 py-1 rounded-md text-sm transition-colors ${
                  viewMode === mode ? 'bg-surface shadow font-semibold' : 'text-gray-600 hover:bg-surface-raised'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {viewMode === 'lineage' && (
          <LineageView
            noteId={note.id}
            onNavigateToNote={onNavigateToNote}
            onNavigateToActivity={onNavigateToActivity}
          />
        )}

        {/* Main content (Connections view) */}
        {viewMode === 'connections' && (
        <div className="flex-1 flex overflow-hidden">
          {/* Graph canvas */}
          <div className="flex-1 relative bg-gray-50">
            <canvas
              ref={canvasRef}
              className="w-full h-full cursor-move"
              onMouseMove={handleCanvasMouseMove}
              onClick={handleCanvasClick}
              onMouseDown={(e) => {
                const startX = e.clientX;
                const startY = e.clientY;
                const startOffset = { ...offset };

                const handleMouseMove = (e: MouseEvent) => {
                  setOffset({
                    x: startOffset.x + (e.clientX - startX),
                    y: startOffset.y + (e.clientY - startY)
                  });
                };

                const handleMouseUp = () => {
                  document.removeEventListener('mousemove', handleMouseMove);
                  document.removeEventListener('mouseup', handleMouseUp);
                };

                document.addEventListener('mousemove', handleMouseMove);
                document.addEventListener('mouseup', handleMouseUp);
              }}
            />

            {/* Controls */}
            <div className="absolute top-4 right-4 flex flex-col gap-2">
              <button
                onClick={handleZoomIn}
                className="p-2 bg-surface rounded-lg shadow hover:bg-gray-50"
                title="Zoom in"
              >
                <ZoomIn className="w-5 h-5" />
              </button>
              <button
                onClick={handleZoomOut}
                className="p-2 bg-surface rounded-lg shadow hover:bg-gray-50"
                title="Zoom out"
              >
                <ZoomOut className="w-5 h-5" />
              </button>
              <button
                onClick={handleResetView}
                className="p-2 bg-surface rounded-lg shadow hover:bg-gray-50"
                title="Reset view"
              >
                <Maximize2 className="w-5 h-5" />
              </button>
            </div>

            {/* Stats overlay */}
            <div className="absolute bottom-4 left-4 bg-surface rounded-lg shadow p-4">
              <h3 className="text-sm font-semibold text-gray-700 mb-2">Dependencies</h3>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                {stats.notes > 0 && (
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full" style={{ backgroundColor: NODE_STYLES.note.color }} />
                    <span>{stats.notes} Notes</span>
                  </div>
                )}
                {stats.images > 0 && (
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full" style={{ backgroundColor: NODE_STYLES.image.color }} />
                    <span>{stats.images} Images</span>
                  </div>
                )}
                {stats.activities > 0 && (
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full" style={{ backgroundColor: NODE_STYLES.activity.color }} />
                    <span>{stats.activities} Activities</span>
                  </div>
                )}
                {stats.opportunities > 0 && (
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full" style={{ backgroundColor: NODE_STYLES.opportunity.color }} />
                    <span>{stats.opportunities} Links</span>
                  </div>
                )}
                {stats.persons > 0 && (
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full" style={{ backgroundColor: NODE_STYLES.person.color }} />
                    <span>{stats.persons} Persons</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Sidebar */}
          <div className="w-80 border-l bg-surface overflow-y-auto">
            <div className="p-4 space-y-4">
              {/* Selected node details */}
              {selectedNode && (
                <div className="p-3 bg-info-light rounded-lg border border-info">
                  <div className="flex items-center gap-2 mb-2">
                    <div 
                      className="w-4 h-4 rounded-full" 
                      style={{ backgroundColor: NODE_STYLES[selectedNode.type].color }}
                    />
                    <span className="text-sm font-semibold capitalize">{selectedNode.type.replace('-', ' ')}</span>
                  </div>
                  <p className="text-sm font-medium text-gray-900">{selectedNode.label}</p>
                  {selectedNode.type === 'activity' && (
                    <div className="mt-2 text-xs text-gray-600">
                      <div>Status: {selectedNode.data.status}</div>
                      {selectedNode.data.due_date && (
                        <div>Due: {new Date(selectedNode.data.due_date).toLocaleDateString()}</div>
                      )}
                    </div>
                  )}
                  {selectedNode.type === 'person' && (
                    <div className="mt-2 text-xs text-gray-600">
                      Role: {selectedNode.data.role?.name || selectedNode.data.role_type || '—'}
                    </div>
                  )}
                  {selectedNode.type === 'customer' && (
                    <div className="mt-2 text-xs text-gray-600 space-y-0.5">
                      <div className="font-medium text-cyan-700">Customer / Business Partner</div>
                      {selectedNode.data.title && <div>{selectedNode.data.title}</div>}
                      {selectedNode.data.email && <div>{selectedNode.data.email}</div>}
                    </div>
                  )}
                  {selectedNode.type === 'file' && (
                    <div className="mt-2 text-xs text-gray-600 space-y-0.5">
                      <div>{selectedNode.data.vectorize ? 'Vectorized (in AI search)' : 'Attached'}</div>
                      {selectedNode.data.extraction_status && (
                        <div>Text: {selectedNode.data.extraction_status}</div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Legend */}
              <div>
                <h3 className="text-sm font-semibold text-gray-700 mb-2">Legend</h3>
                <div className="space-y-2 text-xs">
                  {Object.entries(NODE_STYLES).map(([type, style]) => (
                    <div key={type} className="flex items-center gap-2">
                      <div
                        className="w-4 h-4 rounded-full"
                        style={{ backgroundColor: style.color }}
                      />
                      <span className="capitalize">{type.replace('-', ' ')}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Instructions */}
              <div className="text-xs text-gray-600 space-y-1">
                <p className="font-medium">Interactions:</p>
                <ul className="list-disc list-inside space-y-0.5">
                  <li>Click nodes to view details</li>
                  <li>Drag to pan the view</li>
                  <li>Use zoom controls</li>
                  <li>Hover to highlight</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}

export default NoteDependencyViewer;