import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  FolderPlus,
  Layers,
  Pencil,
  Trash2,
  X,
  ArrowUp,
  ArrowDown,
  Check,
  Sparkles,
} from 'lucide-react';
import { BookGroup } from '../../types/library';
import { AlmariService } from '../../services/almariService';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { Button } from '../ui/cnippet-button';
import { useSystemSettings } from '../../utils/themeTransition';

interface GroupsSettingsTabProps {
  onGroupsChanged?: () => void;
}

const PRESET_COLORS = [
  '#3B82F6', // Blue
  '#8B5CF6', // Purple
  '#10B981', // Emerald
  '#F59E0B', // Amber
  '#06B6D4', // Cyan
  '#6366F1', // Indigo
  '#EC4899', // Pink
  '#059669', // Forest
  '#D97706', // Ochre
  '#14B8A6', // Teal
  '#EF4444', // Red
  '#84CC16', // Lime
  '#A855F7', // Violet
  '#64748B', // Slate
  '#BC881B', // Gold
];

export const GroupsSettingsTab: React.FC<GroupsSettingsTabProps> = ({ onGroupsChanged }) => {
  const sysSettings = useSystemSettings();
  const showRtlField = sysSettings.enable_rtl_secondary_fields !== false;
  const secondaryScriptLabel = (sysSettings.secondary_script_label || 'Urdu').trim() || 'Urdu';

  const [groups, setGroups] = useState<BookGroup[]>(() => AlmariService.getGroups());
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editNameEn, setEditNameEn] = useState('');
  const [editNameUr, setEditNameUr] = useState('');
  const [editColor, setEditColor] = useState('#3B82F6');
  const [editMatchCat, setEditMatchCat] = useState('');
  const [editMatchLang, setEditMatchLang] = useState('');

  // Add form state
  const [isAdding, setIsAdding] = useState(false);
  const [newNameEn, setNewNameEn] = useState('');
  const [newNameUr, setNewNameUr] = useState('');
  const [newColor, setNewColor] = useState('#3B82F6');
  const [newMatchCat, setNewMatchCat] = useState('');
  const [newMatchLang, setNewMatchLang] = useState('');

  useEffect(() => {
    const syncGroups = () => {
      setGroups(AlmariService.getGroups());
    };
    window.addEventListener('ulm-library-sync', syncGroups);
    window.addEventListener('ulm-library-data-changed', syncGroups);
    return () => {
      window.removeEventListener('ulm-library-sync', syncGroups);
      window.removeEventListener('ulm-library-data-changed', syncGroups);
    };
  }, []);

  const handleLoadDefaultGroups = () => {
    const loaded = AlmariService.loadDefaultGroups();
    setGroups(loaded);
    onGroupsChanged?.();
    notifyGlassToast({
      type: 'success',
      title: 'Default Groups Loaded',
      message: `Loaded ${loaded.length} default book classification groups.`,
    });
  };

  const handleStartEdit = (grp: BookGroup) => {
    setEditingGroupId(grp.id);
    setEditNameEn(grp.name_en);
    setEditNameUr(grp.name_ur);
    setEditColor(grp.color);
    setEditMatchCat(grp.match_category || '');
    setEditMatchLang(grp.match_language || '');
  };

  const handleSaveEdit = () => {
    if (!editingGroupId || !editNameEn.trim()) return;
    AlmariService.updateGroup(editingGroupId, {
      name_en: editNameEn.trim(),
      name_ur: editNameUr.trim() || editNameEn.trim(),
      color: editColor,
      match_category: editMatchCat.trim() || undefined,
      match_language: editMatchLang.trim() || undefined,
    });
    const refreshed = AlmariService.getGroups();
    setGroups(refreshed);
    setEditingGroupId(null);
    onGroupsChanged?.();
    notifyGlassToast({
      type: 'success',
      title: 'Book Group Updated',
      message: `Updated group "${editNameEn.trim()}".`,
    });
  };

  const handleSaveAdd = () => {
    if (!newNameEn.trim()) return;
    const addedName = newNameEn.trim();
    AlmariService.addGroup({
      name_en: addedName,
      name_ur: newNameUr.trim() || addedName,
      color: newColor,
      sort_order: groups.length + 1,
      is_active: true,
      match_category: newMatchCat.trim() || undefined,
      match_language: newMatchLang.trim() || undefined,
    });
    const refreshed = AlmariService.getGroups();
    setGroups(refreshed);
    setIsAdding(false);
    setNewNameEn('');
    setNewNameUr('');
    setNewMatchCat('');
    setNewMatchLang('');
    onGroupsChanged?.();
    notifyGlassToast({
      type: 'success',
      title: 'Book Group Added',
      message: `Added new group "${addedName}".`,
    });
  };

  const [groupToDelete, setGroupToDelete] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (!isAdding && !groupToDelete) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (groupToDelete) setGroupToDelete(null);
      else if (isAdding) setIsAdding(false);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isAdding, groupToDelete]);

  const handleDelete = (id: string, name: string) => {
    setGroupToDelete({ id, name });
  };

  const handleConfirmDeleteGroup = () => {
    if (!groupToDelete) return;
    AlmariService.deleteGroup(groupToDelete.id);
    const refreshed = AlmariService.getGroups();
    setGroups(refreshed);
    onGroupsChanged?.();
    notifyGlassToast({
      type: 'danger',
      title: 'Book Group Deleted',
      message: `Deleted group "${groupToDelete.name}".`,
    });
    setGroupToDelete(null);
  };

  const handleMoveOrder = (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= groups.length) return;
    const reordered = [...groups];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    const updated = reordered.map((g, idx) => ({ ...g, sort_order: idx + 1 }));
    AlmariService.saveGroups(updated);
    setGroups(updated);
    onGroupsChanged?.();
  };

  const handleToggleActive = (id: string, current: boolean) => {
    AlmariService.updateGroup(id, { is_active: !current });
    const refreshed = AlmariService.getGroups();
    setGroups(refreshed);
    onGroupsChanged?.();
  };

  return (
    <div className="h-full flex flex-col ulm-preserve-glass rounded-[24px] p-6 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_8px_24px_rgba(15,23,42,0.05)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.22)] space-y-5">
      {/* Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200/70 dark:border-white/[0.09]">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-violet-600/10 border border-violet-600/20 text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300">
            <Layers className="w-[18px] h-[18px] stroke-[1.9]" />
          </div>
          <div>
            <h3 className="font-['Plus_Jakarta_Sans'] text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
              Book Groups (گروپس) Configuration
            </h3>
            <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
              Classification groups, color badges, and auto-suggestion matching rules.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Button
            type="button"
            variant="light-white"
            size="sm"
            onClick={handleLoadDefaultGroups}
            className="shrink-0 whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300" strokeWidth={2} />
            <span>Load Default Groups</span>
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => setIsAdding(true)}
            className="shrink-0 whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" strokeWidth={2} />
            <span>Add New Group</span>
          </Button>
        </div>
      </div>

      {/* Delete Group Full-Viewport Portal Confirmation Modal */}
      {groupToDelete && typeof document !== 'undefined' && createPortal(
        <div
          className="ulm-modal-backdrop ulm-glass-backdrop fixed inset-0 z-[99999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md animate-in fade-in duration-150"
          onClick={() => setGroupToDelete(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ulm-modal-dialog ulm-glass-modal-65 w-full max-w-sm rounded-[26px] p-5 space-y-4 text-slate-900 dark:text-white"
          >
            <div className="flex items-center justify-between border-b border-slate-200/80 dark:border-white/10 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-600/12 border border-rose-600/25 text-rose-700 dark:bg-rose-500/20 dark:border-rose-400/35 dark:text-rose-300 flex items-center justify-center shrink-0">
                  <Trash2 className="w-4 h-4" strokeWidth={2} />
                </div>
                <h4 className="text-sm font-extrabold text-rose-700 dark:text-rose-300">
                  Delete Book Group?
                </h4>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setGroupToDelete(null)}
                aria-label="Close modal"
              >
                <X className="w-4 h-4" strokeWidth={2} />
              </Button>
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              Are you sure you want to delete book group <strong>&quot;{groupToDelete.name}&quot;</strong>? Existing books will remain intact in the catalog.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setGroupToDelete(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={handleConfirmDeleteGroup}
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Delete Group</span>
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Add Form Full-Viewport Portal Modal */}
      {isAdding && typeof document !== 'undefined' && createPortal(
        <div
          className="ulm-modal-backdrop ulm-glass-backdrop fixed inset-0 z-[99999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md animate-in fade-in duration-150"
          onClick={() => setIsAdding(false)}
        >
          <form
            className="ulm-modal-dialog ulm-glass-modal-65 relative w-full max-w-[520px] rounded-[26px] p-6 space-y-4 text-slate-900 dark:text-white"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveAdd();
            }}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200/80 dark:border-white/[0.10]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <FolderPlus className="w-4 h-4" strokeWidth={2} />
                </div>
                <div>
                  <h4 className="font-['Plus_Jakarta_Sans'] text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
                    {showRtlField ? 'New Book Group (نیا گروپ)' : 'New Book Group'}
                  </h4>
                  <p className="text-[11.5px] text-slate-600 dark:text-slate-400 mt-0.5">
                    {showRtlField
                      ? `Define English & ${secondaryScriptLabel} titles, badge color, and auto-matching rules.`
                      : 'Define group title, badge color, and auto-matching rules.'}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setIsAdding(false)}
                aria-label="Close modal"
              >
                <X className="w-4 h-4" strokeWidth={2} />
              </Button>
            </div>

            <div className={showRtlField ? 'grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end' : 'grid grid-cols-1 gap-3.5'}>
              <div>
                <label className="block whitespace-nowrap text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200 mb-1.5">
                  Group Name (English) *
                </label>
                <input
                  type="text"
                  value={newNameEn}
                  onChange={e => setNewNameEn(e.target.value)}
                  placeholder="e.g. Computer Science"
                  className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white/88 border border-slate-300/90 text-[13px] text-slate-900 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white focus:outline-none focus:border-violet-600 dark:focus:border-amber-400/80"
                />
              </div>
              {showRtlField && (
                <div>
                  <label className="block whitespace-nowrap text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200 mb-1.5">
                    Group Name ({secondaryScriptLabel}) *
                  </label>
                  <input
                    type="text"
                    dir="auto"
                    value={newNameUr}
                    onChange={e => setNewNameUr(e.target.value)}
                    placeholder="مثلاً: کمپیوٹر سائنس"
                    className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white/88 border border-slate-300/90 text-[13px] text-slate-900 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white font-urdu focus:outline-none focus:border-violet-600 dark:focus:border-amber-400/80"
                  />
                </div>
              )}
            </div>

            {/* Badge Color Picker — Clean 2-Row Layout */}
            <div className="space-y-2.5">
              <label className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200">
                Badge Color
              </label>

              {/* Row 1: All 10 preset color swatches neatly in one horizontal row */}
              <div className="flex flex-wrap items-center gap-2 py-0.5">
                {PRESET_COLORS.slice(0, 10).map((hex) => {
                  const selected = newColor.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setNewColor(hex)}
                      aria-label={`Select color ${hex}`}
                      className={`!p-0 !min-h-0 w-7 h-7 rounded-lg shrink-0 transition-transform cursor-pointer ${
                        selected
                          ? 'ring-2 ring-offset-2 ring-violet-600 dark:ring-amber-400 dark:ring-offset-[#16102c] scale-110'
                          : 'hover:scale-105 opacity-90 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  );
                })}
              </div>

              {/* Row 2: Compact custom color swatch + hex readout + live badge preview */}
              <div className="flex items-center justify-between gap-3 rounded-xl px-3 py-2 bg-white/85 dark:bg-[#0b071b]/80 border border-slate-300/90 dark:border-white/15">
                <div className="flex items-center gap-2.5">
                  <input
                    type="color"
                    value={newColor}
                    onChange={(e) => setNewColor(e.target.value)}
                    aria-label="Custom badge color"
                    className="ulm-compact-control w-8 h-7 rounded-md border-0 bg-transparent cursor-pointer shrink-0 p-0"
                  />
                  <span className="font-['JetBrains_Mono'] text-xs font-bold uppercase text-slate-700 dark:text-slate-200">
                    {newColor}
                  </span>
                </div>
                <span
                  className="ulm-dark-plaque ulm-kpi-label inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold text-white shadow-xs max-w-[210px] truncate"
                  style={{ backgroundColor: newColor }}
                >
                  {newNameEn.trim() || 'Group Preview'}
                </span>
              </div>
            </div>

            {/* Auto-Matching Rules */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end">
              <div>
                <label className="block whitespace-nowrap text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200 mb-1.5">
                  Match Language (Optional)
                </label>
                <input
                  type="text"
                  value={newMatchLang}
                  onChange={e => setNewMatchLang(e.target.value)}
                  placeholder="e.g. Urdu, Pashto, English"
                  className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white/88 border border-slate-300/90 text-[13px] text-slate-900 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white focus:outline-none focus:border-violet-600 dark:focus:border-amber-400/80"
                />
              </div>

              <div>
                <label className="block whitespace-nowrap text-[10.5px] font-bold uppercase tracking-[0.06em] text-slate-700 dark:text-slate-200 mb-1.5">
                  Match Category (Optional)
                </label>
                <input
                  type="text"
                  value={newMatchCat}
                  onChange={e => setNewMatchCat(e.target.value)}
                  placeholder="e.g. Computer Science, Physics"
                  className="ulm-compact-control w-full h-10 px-3.5 rounded-xl bg-white/88 border border-slate-300/90 text-[13px] text-slate-900 dark:bg-[#0b071b]/80 dark:border-white/15 dark:text-white focus:outline-none focus:border-violet-600 dark:focus:border-amber-400/80"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-300/70 dark:border-white/12 flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="light-white"
                size="sm"
                onClick={() => setIsAdding(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="default"
                size="sm"
                disabled={!newNameEn.trim()}
              >
                <FolderPlus className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Create Group</span>
              </Button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* Groups List Scrollable Compact Table or Clean 0-Item Empty State */}
      <div className="flex-1 rounded-2xl bg-white/65 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/[0.10] overflow-hidden flex flex-col">
        {groups.length === 0 ? (
          <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center p-8 text-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-violet-600/10 border border-violet-600/20 text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300 flex items-center justify-center">
              <Layers className="w-5 h-5 stroke-[1.9]" />
            </div>
            <div className="space-y-1 max-w-xs">
              <p className="font-['Plus_Jakarta_Sans'] text-[13.5px] font-bold text-slate-900 dark:text-white">
                No book groups configured yet.
              </p>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                Create custom subject groups for your catalog or load the standard university discipline groups.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => setIsAdding(true)}
              >
                <FolderPlus className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Add New Group</span>
              </Button>
              <Button
                type="button"
                variant="light-white"
                size="sm"
                onClick={handleLoadDefaultGroups}
              >
                <Sparkles className="w-3.5 h-3.5 text-violet-700 dark:text-amber-300" strokeWidth={2} />
                <span>Load Default Groups</span>
              </Button>
            </div>
          </div>
        ) : (
        <div className="max-h-[560px] overflow-y-auto overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-[#150E26]/95 backdrop-blur-md">
              <tr className="border-b border-slate-200/80 dark:border-white/[0.10]">
                <th className="!py-3 !px-3 w-12 text-center whitespace-nowrap ulm-kpi-label !text-[10px] font-bold uppercase tracking-[0.12em] !text-slate-500 dark:!text-slate-400">#</th>
                <th className="!py-3 !px-4 whitespace-nowrap ulm-kpi-label !text-[10px] font-bold uppercase tracking-[0.12em] !text-slate-500 dark:!text-slate-400">GROUP</th>
                <th className="!py-3 !px-4 whitespace-nowrap ulm-kpi-label !text-[10px] font-bold uppercase tracking-[0.12em] !text-slate-500 dark:!text-slate-400">COLOR</th>
                <th className="!py-3 !px-4 whitespace-nowrap ulm-kpi-label !text-[10px] font-bold uppercase tracking-[0.12em] !text-slate-500 dark:!text-slate-400">AUTO-RULE</th>
                <th className="!py-3 !px-4 text-center whitespace-nowrap ulm-kpi-label !text-[10px] font-bold uppercase tracking-[0.12em] !text-slate-500 dark:!text-slate-400">STATUS</th>
                <th className="!py-3 !px-4 text-right whitespace-nowrap ulm-kpi-label !text-[10px] font-bold uppercase tracking-[0.12em] !text-slate-500 dark:!text-slate-400">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="text-[12px] text-slate-800 dark:text-slate-200">
              {groups.map((grp, idx) => {
                const isEditing = editingGroupId === grp.id;
                return (
                  <tr
                    key={grp.id}
                    className="!h-auto border-b border-slate-200/60 dark:border-white/[0.06] hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.035] transition-colors"
                  >
                    {/* Reorder arrows */}
                    <td className="!h-auto !py-2.5 !px-2 text-center align-middle">
                      <div className="flex flex-col items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => handleMoveOrder(idx, 'up')}
                          disabled={idx === 0}
                          className="!min-h-0 !p-0.5 text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-20 cursor-pointer"
                          title="Move up"
                        >
                          <ArrowUp className="w-2.5 h-2.5" />
                        </button>
                        <span className="ulm-kpi-label text-[10px] font-['JetBrains_Mono'] text-slate-500 dark:text-slate-400 leading-none">{idx + 1}</span>
                        <button
                          type="button"
                          onClick={() => handleMoveOrder(idx, 'down')}
                          disabled={idx === groups.length - 1}
                          className="!min-h-0 !p-0.5 text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-20 cursor-pointer"
                          title="Move down"
                        >
                          <ArrowDown className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    </td>

                    {/* Group names */}
                    <td className="!h-auto !py-2.5 !px-3 align-middle">
                      {isEditing ? (
                        <div className="space-y-1.5 max-w-xs">
                          <input
                            type="text"
                            value={editNameEn}
                            onChange={e => setEditNameEn(e.target.value)}
                            className="ulm-compact-control w-full h-7 px-2 bg-white dark:bg-white/[0.06] border border-slate-300 dark:border-white/15 rounded-lg text-[11px] text-slate-900 dark:text-white"
                            placeholder="English name"
                          />
                          <input
                            type="text"
                            dir="auto"
                            value={editNameUr}
                            onChange={e => setEditNameUr(e.target.value)}
                            className="ulm-compact-control w-full h-7 px-2 bg-white dark:bg-white/[0.06] border border-slate-300 dark:border-white/15 rounded-lg text-[11px] text-slate-900 dark:text-white font-urdu"
                            placeholder="اردو نام"
                          />
                        </div>
                      ) : (
                        <div className="flex flex-col gap-0.5 min-w-[120px]">
                          <span className="font-semibold text-[12.5px] text-slate-900 dark:text-white leading-tight whitespace-nowrap">
                            {grp.name_en}
                          </span>
                          <span className="ulm-kpi-label text-[11px] text-slate-500 dark:text-slate-400 font-urdu leading-tight" dir="auto">
                            {grp.name_ur}
                          </span>
                        </div>
                      )}
                    </td>

                    {/* Color */}
                    <td className="!h-auto !py-2.5 !px-3 align-middle whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="color"
                          value={editColor}
                          onChange={e => setEditColor(e.target.value)}
                          className="w-7 h-7 rounded-lg border border-slate-300 dark:border-white/15 cursor-pointer bg-transparent"
                        />
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <div
                            className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10 dark:ring-white/20"
                            style={{ backgroundColor: grp.color }}
                          />
                          <span className="font-['JetBrains_Mono'] ulm-kpi-label text-[11px] text-slate-500 dark:text-slate-300">
                            {grp.color}
                          </span>
                        </div>
                      )}
                    </td>

                    {/* Auto-Rule */}
                    <td className="!h-auto !py-2.5 !px-3 align-middle">
                      {isEditing ? (
                        <div className="space-y-1 max-w-xs">
                          <input
                            type="text"
                            value={editMatchLang}
                            onChange={e => setEditMatchLang(e.target.value)}
                            placeholder="match_language (e.g. Urdu)"
                            className="ulm-compact-control w-full h-7 px-2 bg-white dark:bg-white/[0.06] border border-slate-300 dark:border-white/15 rounded-lg text-[11px] text-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            value={editMatchCat}
                            onChange={e => setEditMatchCat(e.target.value)}
                            placeholder="match_category"
                            className="ulm-compact-control w-full h-7 px-2 bg-white dark:bg-white/[0.06] border border-slate-300 dark:border-white/15 rounded-lg text-[11px] text-slate-900 dark:text-white"
                          />
                        </div>
                      ) : (
                        <div className="flex items-center gap-1 flex-nowrap">
                          {grp.match_language && (
                            <span className="inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-md bg-purple-500/10 dark:bg-white/[0.05] border border-purple-400/25 dark:border-white/[0.10] font-['JetBrains_Mono'] ulm-kpi-label text-[10.5px] text-purple-700 dark:text-purple-200">
                              Lang: {grp.match_language}
                            </span>
                          )}
                          {grp.match_category && (
                            <span className="inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-md bg-purple-500/10 dark:bg-white/[0.05] border border-purple-400/25 dark:border-white/[0.10] font-['JetBrains_Mono'] ulm-kpi-label text-[10.5px] text-purple-700 dark:text-purple-200">
                              Cat: {grp.match_category}
                            </span>
                          )}
                          {!grp.match_language && !grp.match_category && (
                            <span className="ulm-kpi-label text-[10.5px] text-slate-400 italic whitespace-nowrap">Manual</span>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Architectural Status Micro-Tag */}
                    <td className="!h-auto !py-2.5 !px-3 text-center align-middle whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleToggleActive(grp.id, grp.is_active)}
                        className={`!min-h-0 !h-auto inline-flex items-center gap-1.5 px-2 py-0.5 !rounded-md bg-slate-900/[0.04] dark:bg-white/[0.04] border border-slate-300/70 dark:border-white/[0.10] font-['JetBrains_Mono'] ulm-kpi-label text-[10px] font-semibold uppercase tracking-wider cursor-pointer transition-colors ${
                          grp.is_active
                            ? 'text-emerald-600 dark:text-emerald-400 hover:border-emerald-400/45'
                            : 'text-slate-500 dark:text-slate-400 hover:border-slate-400/50'
                        }`}
                      >
                        <span
                          className={`w-[5px] h-[5px] rounded-[1px] shrink-0 ${
                            grp.is_active
                              ? 'bg-emerald-400 shadow-[0_0_4px_rgba(52,211,153,0.75)]'
                              : 'bg-slate-400'
                          }`}
                        />
                        <span>{grp.is_active ? 'ACTIVE' : 'HIDDEN'}</span>
                      </button>
                    </td>

                    {/* Actions */}
                    <td className="!h-auto !py-2.5 !px-3 text-right align-middle whitespace-nowrap">
                      {isEditing ? (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="default"
                            size="icon-sm"
                            onClick={handleSaveEdit}
                            title="Save changes"
                            aria-label="Save changes"
                          >
                            <Check className="w-4 h-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="light-white"
                            size="icon-sm"
                            onClick={() => setEditingGroupId(null)}
                            title="Cancel"
                            aria-label="Cancel"
                          >
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center justify-end gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => handleStartEdit(grp)}
                            title="Edit group"
                            aria-label={`Edit ${grp.name_en}`}
                          >
                            <Pencil className="w-4 h-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => handleDelete(grp.id, grp.name_en)}
                            className="hover:bg-rose-500/15 hover:text-rose-500 dark:hover:text-rose-300"
                            title="Delete group"
                            aria-label={`Delete ${grp.name_en}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}
      </div>
    </div>
  );
};

