import { useState } from 'react';
import { Plus, Search, Edit2, Trash2 } from 'lucide-react';
import type { Role, Person } from '../../../types';
import { SectionHeader, primaryActionClass, StatTiles, ExpandableChips, DangerZone, SheetTitle } from './SectionHeader';
import { useUnsavedForm } from '../../../hooks/useUnsavedInput';

interface RolesSectionProps {
  roles: Role[];
  rolePersons: Record<number, Person[]>;
  onCreateRole: (data: { name: string; description?: string; color?: string }) => Promise<boolean>;
  onUpdateRole: (role: Role) => Promise<boolean>;
  onDeleteRole: (role: Role) => Promise<void>;
}

const DEFAULT_ROLE_COLOR = '#6b7280';

export function RolesSection({
  roles,
  rolePersons,
  onCreateRole,
  onUpdateRole,
  onDeleteRole,
}: RolesSectionProps) {
  const [roleSearchQuery, setRoleSearchQuery] = useState('');
  const [showNewRoleForm, setShowNewRoleForm] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);

  // New role state
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDescription, setNewRoleDescription] = useState('');
  const [newRoleColor, setNewRoleColor] = useState(DEFAULT_ROLE_COLOR);
  useUnsavedForm(showNewRoleForm ? 'new' : null, [newRoleName, newRoleDescription, newRoleColor]);
  useUnsavedForm(editingRole?.id ?? null, editingRole);

  const filteredRoles = roles.filter(role =>
    role.name.toLowerCase().includes(roleSearchQuery.toLowerCase()) ||
    (role.description && role.description.toLowerCase().includes(roleSearchQuery.toLowerCase()))
  );

  const handleCreate = async () => {
    if (!(await onCreateRole({
      name: newRoleName.trim(),
      description: newRoleDescription.trim() || undefined,
      color: newRoleColor || undefined,
    }))) return;
    setShowNewRoleForm(false);
    setNewRoleName('');
    setNewRoleDescription('');
    setNewRoleColor(DEFAULT_ROLE_COLOR);
  };

  const handleUpdate = async () => {
    if (!editingRole) return;
    if (!(await onUpdateRole(editingRole))) return;
    setEditingRole(null);
  };

  const handleCancelEdit = () => {
    setEditingRole(null);
  };

  const handleCancelNew = () => {
    setShowNewRoleForm(false);
    setNewRoleName('');
    setNewRoleDescription('');
    setNewRoleColor(DEFAULT_ROLE_COLOR);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title={`Roles (${filteredRoles.length}${roleSearchQuery ? ` / ${roles.length}` : ''})`}
        description="Roles classify people on accounts and drive the role filters. Recommended setup order: Clusters → Accounts → People → Roles."
        actions={
          !showNewRoleForm && (
            <button data-opens="sc-new-role" onClick={() => setShowNewRoleForm(true)} className={primaryActionClass}>
              <Plus className="w-4 h-4" />
              New Role
            </button>
          )
        }
      />

      {/* New Role Form */}
      {showNewRoleForm && (
        <div className="bx-sheet bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 id="sc-new-role" className="text-base font-semibold text-apple-gray-900 mb-4">Create New Role</h3>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                Name <span className="text-error">*</span>
              </label>
              <input
                type="text"
                value={newRoleName}
                onChange={(e) => setNewRoleName(e.target.value)}
                placeholder="e.g. Architect" data-suggest
                className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                Description
              </label>
              <textarea
                value={newRoleDescription}
                onChange={(e) => setNewRoleDescription(e.target.value)}
                placeholder="Optional description"
                rows={3}
                className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                Color
              </label>
              <div className="flex items-center gap-3">
                <input
                  type="color"
                  value={newRoleColor}
                  onChange={(e) => setNewRoleColor(e.target.value)}
                  className="h-9 w-12 rounded border border-apple-gray-300 cursor-pointer"
                />
                <input
                  type="text"
                  value={newRoleColor}
                  onChange={(e) => setNewRoleColor(e.target.value)}
                  placeholder="#6b7280" data-suggest
                  className="w-32 px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleCreate}
                disabled={!newRoleName.trim()}
                className="px-4 py-2 text-sm font-medium bg-success text-white rounded-lg hover:bg-success-hover disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Create
              </button>
              <button
                onClick={handleCancelNew}
                className="px-4 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <StatTiles
        items={[
          { label: 'Roles', value: roles.length, tone: 'acc' },
          { label: 'People with a role', value: new Set(Object.values(rolePersons).flat().map((p) => p.id)).size, tone: 'mint' },
        ]}
      />

      {/* Search */}
      <div className="bx-ssearch bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
        <div className="relative">
          <input
            type="text"
            placeholder="Search roles..."
            value={roleSearchQuery}
            onChange={(e) => setRoleSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
          />
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
        </div>
      </div>

      {/* Roles List */}
      <div className="bx-slist bg-surface rounded-xl shadow-sm border border-apple-gray-200 divide-y divide-apple-gray-200">
        {filteredRoles.map((role) => {
          const assignedPersons = rolePersons[role.id] || [];
          return (
            <div key={role.id} className="p-4 bx-srow">
              {editingRole?.id === role.id ? (
                <div className="space-y-4">
                <SheetTitle>Edit {role.name}</SheetTitle>
                  <div>
                    <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                      Name <span className="text-error">*</span>
                    </label>
                    <input
                      type="text"
                      value={editingRole.name}
                      onChange={(e) => setEditingRole({ ...editingRole, name: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                      Description
                    </label>
                    <textarea
                      value={editingRole.description || ''}
                      onChange={(e) => setEditingRole({ ...editingRole, description: e.target.value })}
                      rows={3}
                      className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                      Color
                    </label>
                    <div className="flex items-center gap-3">
                      <input
                        type="color"
                        value={editingRole.color || DEFAULT_ROLE_COLOR}
                        onChange={(e) => setEditingRole({ ...editingRole, color: e.target.value })}
                        className="h-9 w-12 rounded border border-apple-gray-300 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={editingRole.color || ''}
                        onChange={(e) => setEditingRole({ ...editingRole, color: e.target.value })}
                        placeholder="#6b7280" data-suggest
                        className="w-32 px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={handleUpdate}
                      disabled={!editingRole.name.trim()}
                      className="px-3 py-2 text-sm font-medium bg-success text-white rounded-lg hover:bg-success-hover disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Save
                    </button>
                    <button
                      onClick={handleCancelEdit}
                      className="px-3 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg"
                    >
                      Cancel
                    </button>
                  </div>
                  <DangerZone what="role" onDelete={() => onDeleteRole(role)} />
                </div>
              ) : (
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="bx-rdot inline-block w-3 h-3 rounded-full border border-apple-gray-300"
                        style={{ backgroundColor: role.color || DEFAULT_ROLE_COLOR }}
                      />
                      <div className="font-medium text-apple-gray-900">{role.name}</div>
                    </div>
                    {role.description && (
                      <div className="text-sm text-apple-gray-500 mt-1">{role.description}</div>
                    )}
                    {assignedPersons.length > 0 ? (
                      <div className="mt-3">
                        <div className="text-xs font-medium text-apple-gray-600 mb-2">
                          People ({assignedPersons.length})
                        </div>
                        <div className="flex flex-wrap gap-1">
                          <ExpandableChips limit={8} items={assignedPersons.map((person) => (
                            <span
                              key={person.id}
                              className="inline-flex items-center px-2 py-0.5 bg-apple-gray-100 text-apple-gray-700 text-xs rounded"
                            >
                              {person.name}
                            </span>
                          ))} />
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-apple-gray-400 italic mt-2">No people assigned</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 ml-4">
                    <button
                      onClick={() => setEditingRole(role)}
                      className="bx-ib p-2 text-apple-gray-500 hover:bg-apple-gray-100 rounded-lg"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => onDeleteRole(role)}
                      className="bx-ib bx-ib--del p-2 text-error hover:bg-error-light rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {filteredRoles.length === 0 && (
          <div className="bx-empty p-8 text-center text-apple-gray-500">
            {roleSearchQuery ? `No roles found matching "${roleSearchQuery}"` : 'No roles found'}
          </div>
        )}
      </div>
    </div>
  );
}
