import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Building2,
  Plus,
  Pencil,
  Trash2,
  Save,
  X,
  Check,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import { Almari, BookGroup } from '../../types/library';
import { AlmariService } from '../../services/almariService';
import { LibraryStorage } from '../../services/storage';
import { DeleteAlmariModal } from '../modals/DeleteAlmariModal';
import { notifyGlassToast } from '../ui/LiquidGlassToast';
import { Button } from '../ui/cnippet-button';

interface AlmarisSettingsTabProps {
  onAlmarisChanged?: () => void;
}

export const AlmarisSettingsTab: React.FC<AlmarisSettingsTabProps> = ({ onAlmarisChanged }) => {
  const [almaris, setAlmaris] = useState<Almari[]>(() => AlmariService.getAlmaris());
  const [groups, setGroups] = useState<BookGroup[]>(() => AlmariService.getGroups());
  const [editingAlmariId, setEditingAlmariId] = useState<string | null>(null);

  // Edit fields
  const [editCode, setEditCode] = useState('');
  const [editNameEn, setEditNameEn] = useState('');
  const [editNameUr, setEditNameUr] = useState('');
  const [editShelves, setEditShelves] = useState(5);
  const [editBooksPerShelf, setEditBooksPerShelf] = useState(30);
  const [editNotes, setEditNotes] = useState('');
  const [editNameLocked, setEditNameLocked] = useState(false);
  const [editGroupIds, setEditGroupIds] = useState<string[]>([]);

  // Add modal state
  const [isAdding, setIsAdding] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [newNameUr, setNewNameUr] = useState('');
  const [newShelves, setNewShelves] = useState(5);
  const [newBooksPerShelf, setNewBooksPerShelf] = useState(30);
  const [newNotes, setNewNotes] = useState('');
  const [newGroupIds, setNewGroupIds] = useState<string[]>([]);
  const [showUnassignedGroups, setShowUnassignedGroups] = useState(false);

  useEffect(() => {
    const syncState = () => {
      setAlmaris(AlmariService.getAlmaris());
      setGroups(AlmariService.getGroups());
    };
    window.addEventListener('ulm-library-sync', syncState);
    window.addEventListener('ulm-library-data-changed', syncState);
    return () => {
      window.removeEventListener('ulm-library-sync', syncState);
      window.removeEventListener('ulm-library-data-changed', syncState);
    };
  }, []);

  // Warning checks: groups with no almari or split groups
  const almariGroups = AlmariService.getAlmariGroups();
  const allBooks = LibraryStorage.getBooks().filter(b => b.is_active);

  // 1. Group with no almari
  const assignedGroupIds = new Set(almariGroups.map(ag => ag.group_id));
  const groupsWithNoAlmari = groups.filter(g => g.is_active && !assignedGroupIds.has(g.id));

  // 2. Capacity alerts
  const shelfLoadByAlmari: Record<string, number> = {};
  for (const b of allBooks) {
    if (b.almari_id) {
      shelfLoadByAlmari[b.almari_id] = (shelfLoadByAlmari[b.almari_id] || 0) + 1;
    }
  }

  const handleStartEdit = (alm: Almari) => {
    setEditingAlmariId(alm.id);
    setEditCode(alm.code);
    setEditNameEn(alm.name_en);
    setEditNameUr(alm.name_ur);
    setEditShelves(alm.shelf_count);
    setEditBooksPerShelf(alm.books_per_shelf);
    setEditNotes(alm.notes || '');
    setEditNameLocked(!!alm.name_locked);
    const grps = AlmariService.getGroupsForAlmari(alm.id);
    setEditGroupIds(grps.map(g => g.id));
  };

  const handleSaveEdit = () => {
    if (!editingAlmariId || !editCode.trim() || !editNameEn.trim()) return;
    AlmariService.updateAlmari(
      editingAlmariId,
      {
        code: editCode.trim().toUpperCase(),
        name_en: editNameEn.trim(),
        name_ur: editNameUr.trim() || editNameEn.trim(),
        shelf_count: Number(editShelves) || 5,
        books_per_shelf: Number(editBooksPerShelf) || 30,
        notes: editNotes.trim() || undefined,
        name_locked: editNameLocked,
      },
      editGroupIds
    );
    setAlmaris(AlmariService.getAlmaris());
    setEditingAlmariId(null);
    onAlmarisChanged?.();
    notifyGlassToast({
      type: 'success',
      title: 'Almari Updated',
      message: `Updated ${editCode.trim().toUpperCase()} (${editNameEn.trim()}).`,
      meta: editCode.trim().toUpperCase(),
    });
  };

  const handleSaveAdd = () => {
    if (!newCode.trim() || !newNameEn.trim()) return;
    const savedCode = newCode.trim().toUpperCase();
    const savedName = newNameEn.trim();
    AlmariService.addAlmari(
      {
        code: savedCode,
        name_en: savedName,
        name_ur: newNameUr.trim() || savedName,
        shelf_count: Number(newShelves) || 5,
        books_per_shelf: Number(newBooksPerShelf) || 30,
        notes: newNotes.trim() || undefined,
        is_active: true,
      },
      newGroupIds
    );
    setAlmaris(AlmariService.getAlmaris());
    setIsAdding(false);
    setNewCode('');
    setNewNameEn('');
    setNewNameUr('');
    setNewNotes('');
    setNewGroupIds([]);
    onAlmarisChanged?.();
    notifyGlassToast({
      type: 'success',
      title: 'Almari Created',
      message: `Created Almari ${savedCode} (${savedName}).`,
      meta: savedCode,
    });
  };

  const [almariToDelete, setAlmariToDelete] = useState<Almari | null>(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);

  const handleDelete = (almari: Almari) => {
    setAlmariToDelete(almari);
    setIsDeleteModalOpen(true);
  };

  const handleConfirmDeleteAlmari = (almId: string, action: 'move' | 'unassign', targetAlmId?: string) => {
    setIsDeleteModalOpen(false);
    setAlmariToDelete(null);
    const res = AlmariService.softDeleteAlmari(almId, action, targetAlmId);
    if (res.success) {
      setAlmaris(AlmariService.getAlmaris());
      onAlmarisChanged?.();
      notifyGlassToast({
        type: 'danger',
        title: 'Almari Deleted',
        message: res.message,
      });
    }
  };

  const toggleGroupCheckbox = (groupId: string, isEdit: boolean) => {
    if (isEdit) {
      setEditGroupIds(prev =>
        prev.includes(groupId) ? prev.filter(id => id !== groupId) : [...prev, groupId]
      );
    } else {
      setNewGroupIds(prev =>
        prev.includes(groupId) ? prev.filter(id => id !== groupId) : [...prev, groupId]
      );
    }
  };

  return (
    <div className="h-full flex flex-col ulm-preserve-glass rounded-[24px] p-6 bg-gradient-to-br from-white/85 via-white/70 to-white/55 dark:from-white/[0.075] dark:via-white/[0.03] dark:to-white/[0.015] backdrop-blur-xl backdrop-saturate-[180%] border border-slate-200/85 dark:border-white/[0.14] shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.85),0_8px_24px_rgba(15,23,42,0.05)] dark:shadow-[inset_1px_1px_1.5px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.22)] space-y-5">
      {/* Sub-Section A: Sleek Collapsible Unassigned Book Groups Status Bar (hidden when 0 book groups) */}
      {groups.length > 0 && groupsWithNoAlmari.length > 0 && (
        <div className="rounded-2xl px-4 py-3 bg-amber-500/[0.07] border border-amber-400/30">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="text-[12px] font-semibold text-amber-800 dark:text-amber-200 whitespace-nowrap">
                {groupsWithNoAlmari.length} Unassigned Book {groupsWithNoAlmari.length === 1 ? 'Group' : 'Groups'}
              </span>
              <span className="ulm-kpi-label text-[11px] text-slate-600 dark:text-slate-400 hidden sm:inline truncate">
                · Auto-slotted by discipline until linked to an Almari
              </span>
            </div>
            <Button
              type="button"
              variant="light-white"
              size="xs"
              onClick={() => setShowUnassignedGroups(prev => !prev)}
              className="shrink-0 whitespace-nowrap"
            >
              {showUnassignedGroups ? 'Hide' : 'Show'}
            </Button>
          </div>

          {showUnassignedGroups && (
            <div className="mt-3 pt-2.5 border-t border-amber-400/20 flex flex-wrap gap-1.5">
              {groupsWithNoAlmari.map(g => (
                <span
                  key={g.id}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/85 dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/12 ulm-kpi-label text-[11px] font-semibold text-slate-800 dark:text-slate-200"
                >
                  <span
                    className="w-1.5 h-1.5 rounded-[2px] shrink-0"
                    style={{ backgroundColor: g.color }}
                  />
                  <span>{g.name_en}</span>
                  <span className="text-slate-500 dark:text-slate-400 font-urdu text-[11px] font-normal" dir="auto">
                    ({g.name_ur})
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Header & Add Button */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200/70 dark:border-white/[0.09]">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-violet-600/10 border border-violet-600/20 text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300">
            <Building2 className="w-[18px] h-[18px] stroke-[1.9]" />
          </div>
          <div>
            <h3 className="font-['Plus_Jakarta_Sans'] text-[15px] font-bold text-slate-900 dark:text-white leading-tight">
              Almaris &amp; Cupboards (الماریاں) Management
            </h3>
            <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
              Physical cupboards, shelf capacity guidance, and assigned book groups.
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="default"
          size="sm"
          onClick={() => {
            const nextNum = almaris.length + 1;
            setNewCode(`A-${String(nextNum).padStart(2, '0')}`);
            setIsAdding(true);
          }}
          className="shrink-0 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
          <span>Add New Almari</span>
        </Button>
      </div>

      {/* Add New Almari Full-Viewport Portal Modal */}
      {isAdding && typeof document !== 'undefined' && createPortal(
        <div
          className="ulm-modal-backdrop ulm-glass-backdrop fixed inset-0 z-[99999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/20 dark:bg-[#060410]/55 backdrop-blur-md animate-in fade-in duration-150"
          onClick={() => setIsAdding(false)}
        >
          <div
            className="ulm-modal-dialog ulm-glass-modal-65 relative w-full max-w-2xl rounded-[26px] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200/80 dark:border-white/[0.10]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-violet-600/12 border border-violet-600/20 text-violet-800 dark:bg-amber-400/15 dark:border-amber-400/30 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <Plus className="w-4 h-4" strokeWidth={2} />
                </div>
                <div>
                  <h4 className="font-['Plus_Jakarta_Sans'] text-[15px] font-bold text-slate-900 dark:text-white">
                    New Physical Almari (الماری)
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Configure cupboard code, bilingual name, shelf count, and book groups.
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300 tracking-wider mb-1">
                  Almari Code *
                </label>
                <input
                  type="text"
                  value={newCode}
                  onChange={e => setNewCode(e.target.value)}
                  placeholder="e.g. A-08"
                  className="w-full h-9 px-3 bg-white/80 dark:bg-white/[0.05] border border-slate-300/90 dark:border-white/[0.14] rounded-xl text-[12px] text-slate-900 dark:text-white font-['JetBrains_Mono'] focus:outline-none focus:border-amber-500/60"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300 tracking-wider mb-1">
                  English Name *
                </label>
                <input
                  type="text"
                  value={newNameEn}
                  onChange={e => setNewNameEn(e.target.value)}
                  placeholder="e.g. Research & Journals"
                  className="w-full h-9 px-3 bg-white/80 dark:bg-white/[0.05] border border-slate-300/90 dark:border-white/[0.14] rounded-xl text-[12px] text-slate-900 dark:text-white focus:outline-none focus:border-amber-500/60"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300 tracking-wider mb-1">
                  Urdu Name (اردو) *
                </label>
                <input
                  type="text"
                  dir="auto"
                  value={newNameUr}
                  onChange={e => setNewNameUr(e.target.value)}
                  placeholder="الماری نام"
                  className="w-full h-9 px-3 bg-white/80 dark:bg-white/[0.05] border border-slate-300/90 dark:border-white/[0.14] rounded-xl text-[12px] text-slate-900 dark:text-white font-urdu focus:outline-none focus:border-amber-500/60"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300 tracking-wider mb-1">
                  Shelf Count
                </label>
                <input
                  type="number"
                  min="1"
                  max="12"
                  value={newShelves}
                  onChange={e => setNewShelves(parseInt(e.target.value, 10) || 5)}
                  className="w-full h-9 px-3 bg-white/80 dark:bg-white/[0.05] border border-slate-300/90 dark:border-white/[0.14] rounded-xl text-[12px] text-slate-900 dark:text-white focus:outline-none focus:border-amber-500/60"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300 tracking-wider mb-1">
                  Books Per Shelf
                </label>
                <input
                  type="number"
                  min="5"
                  max="100"
                  value={newBooksPerShelf}
                  onChange={e => setNewBooksPerShelf(parseInt(e.target.value, 10) || 30)}
                  className="w-full h-9 px-3 bg-white/80 dark:bg-white/[0.05] border border-slate-300/90 dark:border-white/[0.14] rounded-xl text-[12px] text-slate-900 dark:text-white focus:outline-none focus:border-amber-500/60"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300 tracking-wider mb-1">
                  Location Notes / Bay
                </label>
                <input
                  type="text"
                  value={newNotes}
                  onChange={e => setNewNotes(e.target.value)}
                  placeholder="e.g. Ground Floor, East Wing"
                  className="w-full h-9 px-3 bg-white/80 dark:bg-white/[0.05] border border-slate-300/90 dark:border-white/[0.14] rounded-xl text-[12px] text-slate-900 dark:text-white focus:outline-none focus:border-amber-500/60"
                />
              </div>
            </div>

            {/* Group assignment checkboxes */}
            <div>
              <label className="block text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300 tracking-wider mb-1.5">
                Book Groups Held in this Almari (Tick all that apply)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-3 bg-white/70 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.12] rounded-xl max-h-44 overflow-y-auto">
                {groups.map(grp => (
                  <label
                    key={grp.id}
                    className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-white/10 cursor-pointer text-[11px]"
                  >
                    <input
                      type="checkbox"
                      checked={newGroupIds.includes(grp.id)}
                      onChange={() => toggleGroupCheckbox(grp.id, false)}
                      className="accent-amber-500 rounded"
                    />
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: grp.color }}
                    />
                    <span className="truncate text-slate-900 dark:text-white font-medium">{grp.name_en}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200/80 dark:border-white/[0.10]">
              <Button
                type="button"
                variant="light-white"
                size="sm"
                onClick={() => setIsAdding(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={handleSaveAdd}
                disabled={!newCode.trim() || !newNameEn.trim()}
              >
                <Save className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Save Almari</span>
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Physical Almaris Table or Clean 0-Item Empty State */}
      <div className="flex-1 rounded-2xl bg-white/65 dark:bg-white/[0.03] border border-slate-200/85 dark:border-white/[0.10] overflow-hidden flex flex-col">
        {almaris.length === 0 ? (
          <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center p-8 text-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-violet-600/10 border border-violet-600/20 text-violet-800 dark:bg-amber-400/12 dark:border-amber-400/25 dark:text-amber-300 flex items-center justify-center">
              <Building2 className="w-5 h-5 stroke-[1.9]" />
            </div>
            <div className="space-y-1 max-w-xs">
              <p className="font-['Plus_Jakarta_Sans'] text-[13.5px] font-bold text-slate-900 dark:text-white">
                No physical Almaris configured yet.
              </p>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                Add your library&apos;s physical cupboards and shelf capacities to organize book placements.
              </p>
            </div>
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => {
                setNewCode('A-01');
                setIsAdding(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Add New Almari</span>
            </Button>
          </div>
        ) : (
        <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-[#150E26]/95 backdrop-blur-md">
              <tr className="border-b border-slate-200/80 dark:border-white/[0.10] text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <th className="py-3 px-4 w-24 text-center whitespace-nowrap">Code</th>
                <th className="py-3 px-4 whitespace-nowrap">Almari Name &amp; Location</th>
                <th className="py-3 px-4 whitespace-nowrap">Shelves &amp; Capacity</th>
                <th className="py-3 px-4 whitespace-nowrap">Assigned Book Groups</th>
                <th className="py-3 px-4 text-center whitespace-nowrap">Current Load</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-white/[0.06] text-[12px] text-slate-800 dark:text-slate-200">
              {almaris.map(alm => {
                const isEditing = editingAlmariId === alm.id;
                const almGroups = AlmariService.getGroupsForAlmari(alm.id);
                const currentBooksCount = shelfLoadByAlmari[alm.id] || 0;
                const totalCap = alm.shelf_count * alm.books_per_shelf;
                const pct = totalCap > 0 ? Math.round((currentBooksCount / totalCap) * 100) : 0;

                return (
                  <tr key={alm.id} className="hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.035] transition-colors">
                    {/* Code */}
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editCode}
                          onChange={e => setEditCode(e.target.value)}
                          className="ulm-compact-control w-16 h-7 px-1 bg-white dark:bg-white/[0.06] border border-slate-300 dark:border-white/15 rounded-lg text-[11px] text-center font-['JetBrains_Mono'] text-slate-900 dark:text-white"
                        />
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-md font-['JetBrains_Mono'] text-xs font-bold whitespace-nowrap bg-violet-600/10 text-violet-800 border border-violet-600/20 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/30">
                          {alm.code}
                        </span>
                      )}
                    </td>

                    {/* Name & Notes */}
                    <td className="py-2 px-3">
                      {isEditing ? (
                        <div className="space-y-1.5 max-w-xs">
                          <input
                            type="text"
                            value={editNameEn}
                            onChange={e => setEditNameEn(e.target.value)}
                            className="w-full h-7 px-2 bg-white dark:bg-white/[0.06] border border-slate-300 dark:border-white/15 rounded-lg text-[11px] text-slate-900 dark:text-white"
                            placeholder="English Name"
                          />
                          <input
                            type="text"
                            dir="auto"
                            value={editNameUr}
                            onChange={e => setEditNameUr(e.target.value)}
                            className="w-full h-7 px-2 bg-white dark:bg-white/[0.06] border border-slate-300 dark:border-white/15 rounded-lg text-[11px] text-slate-900 dark:text-white font-urdu"
                            placeholder="اردو نام"
                          />
                          <input
                            type="text"
                            value={editNotes}
                            onChange={e => setEditNotes(e.target.value)}
                            className="w-full h-7 px-2 bg-white dark:bg-white/[0.06] border border-slate-300 dark:border-white/15 rounded-lg text-[11px] text-slate-600 dark:text-slate-300"
                            placeholder="Notes / Bay location"
                          />
                          <label className="flex items-center gap-1.5 text-[10px] text-amber-700 dark:text-amber-300 cursor-pointer pt-0.5">
                            <input
                              type="checkbox"
                              checked={editNameLocked}
                              onChange={e => setEditNameLocked(e.target.checked)}
                              className="accent-amber-500"
                            />
                            <span>Lock name</span>
                          </label>
                        </div>
                      ) : (
                        <div>
                          <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                            <span>{alm.name_en}</span>
                            <span className="text-slate-500 dark:text-slate-400 font-urdu text-[12px]" dir="auto">
                              ({alm.name_ur})
                            </span>
                            {alm.name_locked && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md ulm-kpi-label text-[9.5px] bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-['JetBrains_Mono']" title="Name is locked">
                                <Lock className="w-2.5 h-2.5" />
                                Locked
                              </span>
                            )}
                          </div>
                          {alm.notes && (
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {alm.notes}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Shelves & capacity */}
                    <td className="py-2 px-3">
                      {isEditing ? (
                        <div className="flex gap-1.5 items-center">
                          <div>
                            <span className="text-[9px] text-slate-500 uppercase block">Shelves</span>
                            <input
                              type="number"
                              min="1"
                              max="12"
                              value={editShelves}
                              onChange={e => setEditShelves(parseInt(e.target.value, 10) || 5)}
                              className="w-12 h-7 px-1.5 bg-white dark:bg-white/[0.06] border border-slate-300 dark:border-white/15 rounded-lg text-[11px] text-slate-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <span className="text-[9px] text-slate-500 uppercase block">Per Shelf</span>
                            <input
                              type="number"
                              min="5"
                              max="100"
                              value={editBooksPerShelf}
                              onChange={e => setEditBooksPerShelf(parseInt(e.target.value, 10) || 30)}
                              className="w-14 h-7 px-1.5 bg-white dark:bg-white/[0.06] border border-slate-300 dark:border-white/15 rounded-lg text-[11px] text-slate-900 dark:text-white"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="text-[11px]">
                          <span className="font-bold text-slate-900 dark:text-white">{alm.shelf_count} Shelves</span>
                          <span className="text-slate-500 dark:text-slate-400 block text-[10px]">
                            ~{alm.books_per_shelf}/shelf (Cap: {totalCap})
                          </span>
                        </div>
                      )}
                    </td>

                    {/* Groups */}
                    <td className="py-2 px-3">
                      {isEditing ? (
                        <div className="grid grid-cols-2 gap-1 max-w-xs max-h-32 overflow-y-auto p-1.5 bg-white/80 dark:bg-white/[0.05] rounded-lg border border-slate-300 dark:border-white/15">
                          {groups.map(grp => (
                            <label
                              key={grp.id}
                              className="flex items-center gap-1.5 text-[10px] text-slate-900 dark:text-white cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={editGroupIds.includes(grp.id)}
                                onChange={() => toggleGroupCheckbox(grp.id, true)}
                                className="accent-amber-500"
                              />
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: grp.color }}
                              />
                              <span className="truncate">{grp.name_en}</span>
                            </label>
                          ))}
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {almGroups.length > 0 ? (
                            almGroups.map(grp => (
                              <span
                                key={grp.id}
                                className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold border flex items-center gap-1"
                                style={{
                                  backgroundColor: `${grp.color}15`,
                                  borderColor: `${grp.color}50`,
                                  color: grp.color,
                                }}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full"
                                  style={{ backgroundColor: grp.color }}
                                />
                                {grp.name_en}
                              </span>
                            ))
                          ) : (
                            <span className="text-[10px] text-amber-600 dark:text-amber-400 italic">No groups assigned</span>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Current load */}
                    <td className="py-2 px-3 text-center">
                      <div className="flex flex-col items-center">
                        <span className="font-['JetBrains_Mono'] text-[11px] font-bold text-slate-900 dark:text-white">
                          {currentBooksCount} / {totalCap}
                        </span>
                        <div className="w-14 h-1.5 bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden mt-1">
                          <div
                            className={`h-full rounded-full ${
                              pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                        <span className="text-[9px] text-slate-500 dark:text-slate-400 mt-0.5">{pct}% full</span>
                      </div>
                    </td>

                    {/* Actions */}
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {isEditing ? (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="default"
                            size="icon-sm"
                            onClick={handleSaveEdit}
                            title="Save Almari changes"
                            aria-label="Save Almari changes"
                          >
                            <Check className="w-4 h-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="light-white"
                            size="icon-sm"
                            onClick={() => setEditingAlmariId(null)}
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
                            onClick={() => handleStartEdit(alm)}
                            title="Edit Almari"
                            aria-label={`Edit ${alm.code}`}
                          >
                            <Pencil className="w-4 h-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => handleDelete(alm)}
                            className="hover:bg-rose-500/15 hover:text-rose-500 dark:hover:text-rose-300"
                            title="Delete Almari"
                            aria-label={`Delete ${alm.code}`}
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

      {/* Delete Almari Modal */}
      {isDeleteModalOpen && almariToDelete && (
        <DeleteAlmariModal
          isOpen={isDeleteModalOpen}
          almari={almariToDelete}
          allBooks={LibraryStorage.getBooks()}
          onClose={() => {
            setIsDeleteModalOpen(false);
            setAlmariToDelete(null);
          }}
          onConfirmDelete={handleConfirmDeleteAlmari}
        />
      )}
    </div>
  );
};

