import React, { useState, useRef, useEffect, useId, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check, Plus, Search, X } from 'lucide-react';

export interface SelectOption {
  value: string | number;
  label: string;
  sublabel?: string;
  badge?: string;
  disabled?: boolean;
}

interface CustomSelectProps {
  value: string | number;
  onChange: (value: any) => void;
  options: (SelectOption | string | number)[];
  placeholder?: string;
  label?: string;
  className?: string;
  triggerClassName?: string;
  panelClassName?: string;
  disabled?: boolean;
  searchable?: boolean;
  allowAdd?: boolean;
  onAddNew?: (newValue: string) => void;
  addNewPlaceholder?: string;
  id?: string;
  name?: string;
  compact?: boolean;
  variant?: 'dark' | 'cream';
}

export const CustomSelect: React.FC<CustomSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Select an option...',
  label,
  className = '',
  triggerClassName = '',
  panelClassName = '',
  disabled = false,
  searchable,
  allowAdd = false,
  onAddNew,
  addNewPlaceholder = 'Add new...',
  id,
  name,
  compact = false,
  variant = 'dark',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [newInputValue, setNewInputValue] = useState('');
  const [isAddingNew, setIsAddingNew] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLUListElement>(null);

  const [coords, setCoords] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    placement: 'bottom' | 'top';
    maxHeight: number;
  }>({
    top: 0,
    left: 0,
    width: 200,
    placement: 'bottom',
    maxHeight: 320,
  });

  const generatedId = useId();
  const selectId = id || generatedId;

  // Normalize options to SelectOption[]
  const normalizedOptions: SelectOption[] = React.useMemo(() => {
    return options.map((opt) => {
      if (typeof opt === 'string' || typeof opt === 'number') {
        return { value: opt, label: String(opt) };
      }
      return opt;
    });
  }, [options]);

  // Filtered options based on search query
  const filteredOptions = React.useMemo(() => {
    if (!searchQuery.trim()) return normalizedOptions;
    const q = searchQuery.toLowerCase().trim();
    return normalizedOptions.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.sublabel && opt.sublabel.toLowerCase().includes(q))
    );
  }, [normalizedOptions, searchQuery]);

  // Determine currently selected option
  const selectedOption = normalizedOptions.find((opt) => String(opt.value) === String(value));

  const isSearchable = searchable ?? normalizedOptions.length > 7;

  // Calculate coordinates and flip orientation
  const updateCoords = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;
    const spaceBelow = viewportHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;

    const flipTop = spaceBelow < 220 && spaceAbove > spaceBelow;
    const availableSpace = flipTop ? spaceAbove : spaceBelow;
    const maxHeight = Math.min(300, Math.max(140, availableSpace));

    const panelWidth = Math.max(rect.width, 210);
    let left = rect.left;
    if (left + panelWidth > viewportWidth - 12) {
      left = Math.max(12, viewportWidth - panelWidth - 12);
    }

    setCoords({
      top: flipTop ? undefined : rect.bottom + 6,
      bottom: flipTop ? viewportHeight - rect.top + 6 : undefined,
      left: Math.max(8, left),
      width: panelWidth,
      placement: flipTop ? 'top' : 'bottom',
      maxHeight,
    });
  }, []);

  // Update coordinates on open, resize, or scroll
  useEffect(() => {
    if (!isOpen) return;
    updateCoords();

    const handleScrollOrResize = () => {
      updateCoords();
    };

    window.addEventListener('resize', handleScrollOrResize, { passive: true });
    window.addEventListener('scroll', handleScrollOrResize, { passive: true, capture: true });

    return () => {
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, { capture: true });
    };
  }, [isOpen, updateCoords]);

  // Close on outside click (accounts for portal)
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current && !containerRef.current.contains(target) &&
        panelRef.current && !panelRef.current.contains(target)
      ) {
        setIsOpen(false);
        setIsAddingNew(false);
        setSearchQuery('');
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [isOpen]);

  // Focus search when opened
  useEffect(() => {
    if (isOpen) {
      // Find index of current selected option in filtered list
      const idx = filteredOptions.findIndex((opt) => String(opt.value) === String(value));
      setActiveIndex(idx >= 0 ? idx : 0);

      if (isSearchable && searchInputRef.current) {
        setTimeout(() => searchInputRef.current?.focus(), 50);
      }
    } else {
      setSearchQuery('');
      setIsAddingNew(false);
    }
  }, [isOpen, value, filteredOptions, isSearchable]);

  // Scroll active item into view
  useEffect(() => {
    if (isOpen && activeIndex >= 0 && listboxRef.current) {
      const activeEl = listboxRef.current.children[activeIndex] as HTMLElement;
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [activeIndex, isOpen]);

  // Handle keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;

    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIndex((prev) => {
          let next = prev + 1;
          while (next < filteredOptions.length && filteredOptions[next].disabled) {
            next++;
          }
          return next < filteredOptions.length ? next : prev;
        });
        break;

      case 'ArrowUp':
        e.preventDefault();
        setActiveIndex((prev) => {
          let next = prev - 1;
          while (next >= 0 && filteredOptions[next].disabled) {
            next--;
          }
          return next >= 0 ? next : prev;
        });
        break;

      case 'Home':
        e.preventDefault();
        setActiveIndex(0);
        break;

      case 'End':
        e.preventDefault();
        setActiveIndex(filteredOptions.length - 1);
        break;

      case 'Enter':
        e.preventDefault();
        e.stopPropagation();
        if (activeIndex >= 0 && activeIndex < filteredOptions.length) {
          const item = filteredOptions[activeIndex];
          if (!item.disabled) {
            setIsOpen(false);
            triggerRef.current?.focus();
            if (item.value !== value) {
              onChange(item.value);
            }
          }
        }
        break;

      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
        triggerRef.current?.focus();
        break;

      default:
        break;
    }
  };

  const handleSelect = (opt: SelectOption) => {
    if (opt.disabled) return;
    setIsOpen(false);
    triggerRef.current?.focus();
    if (opt.value !== value) {
      onChange(opt.value);
    }
  };

  const handleCreateNew = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newInputValue.trim();
    if (!trimmed) return;
    if (onAddNew) {
      onAddNew(trimmed);
    } else {
      onChange(trimmed);
    }
    setNewInputValue('');
    setIsAddingNew(false);
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div ref={containerRef} className={`relative select-none text-left ${className}`} onKeyDown={handleKeyDown}>
      {label && (
        <label
          htmlFor={selectId}
          className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 leading-normal"
        >
          {label}
        </label>
      )}

      {/* Trigger Button */}
      <button
        ref={triggerRef}
        type="button"
        id={selectId}
        name={name}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-disabled={disabled}
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        style={{ minWidth: 0 }}
        className={`ulm-compact-control w-full max-w-full min-w-0 overflow-hidden flex items-center justify-between gap-2 rounded-xl! border text-left transition-all cursor-pointer ${
          compact ? 'h-9 px-3 text-xs' : 'h-10 px-3.5 text-[13px]'
        } ${
          disabled
            ? 'bg-slate-100/80 dark:bg-white/[0.04] border-slate-200 dark:border-white/[0.08] text-slate-400 dark:text-slate-400 cursor-not-allowed pointer-events-none'
            : isOpen
            ? 'bg-white border-violet-600 ring-4 ring-violet-500/15 text-slate-900 dark:bg-violet-950/75 dark:border-amber-400/80 dark:ring-4 dark:ring-amber-400/15 dark:text-white'
            : 'bg-white/88 hover:bg-white border-slate-300/90 hover:border-violet-500/55 text-slate-900 dark:bg-violet-950/45 dark:hover:bg-violet-950/65 dark:border-white/15 dark:hover:border-amber-400/50 dark:text-white'
        } ${triggerClassName}`}
      >
        <span className="truncate block font-medium min-w-0 flex-1">
          {selectedOption ? (
            <span className="flex items-center gap-1.5 min-w-0">
              <span className="truncate">{selectedOption.label}</span>
              {selectedOption.badge && (
                <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-violet-600/12 dark:bg-amber-400/15 text-violet-800 dark:text-amber-300 font-mono border border-violet-600/20 dark:border-amber-400/30 shrink-0">
                  {selectedOption.badge}
                </span>
              )}
            </span>
          ) : (
            <span className="text-slate-400 dark:text-slate-400 truncate">{placeholder}</span>
          )}
        </span>
        <ChevronDown
          className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
            isOpen
              ? 'rotate-180 text-violet-700 dark:text-amber-300'
              : 'text-slate-500 dark:text-slate-400'
          }`}
          strokeWidth={2}
        />
      </button>

      {/* Styled Popup Panel rendered via Portal at document.body */}
      {isOpen && typeof document !== 'undefined' && createPortal(
        <div
          ref={panelRef}
          role="listbox"
          id={`${selectId}-listbox`}
          tabIndex={-1}
          style={{
            position: 'fixed',
            ...(coords.placement === 'top'
              ? { bottom: `${coords.bottom ?? 8}px` }
              : { top: `${coords.top ?? 8}px` }),
            left: `${coords.left}px`,
            width: `${coords.width}px`,
            maxHeight: `${coords.maxHeight}px`,
            zIndex: 10050,
          }}
          className={`ulm-preserve-glass rounded-2xl border border-slate-300/85 dark:border-white/15 bg-white/95 dark:bg-[#171127]/95 backdrop-blur-2xl text-slate-900 dark:text-white shadow-[0_20px_50px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.82)] overflow-hidden flex flex-col animate-in fade-in-0 zoom-in-95 duration-100 ${panelClassName}`}
        >
          {/* Optional Search Input */}
          {isSearchable && (
            <div className="p-2 border-b border-slate-200/80 dark:border-white/10 bg-slate-50/85 dark:bg-white/[0.03] flex items-center gap-1.5 shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 shrink-0 ml-1" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Search..."
                className="ulm-compact-control w-full h-8! text-xs! px-2.5 rounded-lg border border-slate-300/90 dark:border-white/15 bg-white dark:bg-violet-950/60 text-slate-900 dark:text-white outline-none placeholder:text-slate-400 focus:border-violet-600 focus:ring-2 focus:ring-violet-500/20 dark:focus:border-amber-400/80 dark:focus:ring-amber-400/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="w-6 h-6 min-h-0! rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 dark:text-slate-400 dark:hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* List Options */}
          <ul
            ref={listboxRef}
            className="flex-1 overflow-y-auto p-1.5 space-y-0.5 custom-scrollbar"
          >
            {filteredOptions.length === 0 ? (
              <li className="px-3 py-3 text-xs text-center text-slate-500 dark:text-slate-400 italic">
                No matching options found
              </li>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = String(opt.value) === String(value);
                const isActive = idx === activeIndex;

                return (
                  <li
                    key={String(opt.value)}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={opt.disabled}
                    onClick={() => handleSelect(opt)}
                    onMouseEnter={() => !opt.disabled && setActiveIndex(idx)}
                    className={`relative flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-[13px] cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-violet-600/12 text-violet-900 font-bold dark:bg-amber-400/18 dark:text-amber-200'
                        : isActive
                        ? 'bg-slate-100/90 dark:bg-white/[0.08] text-slate-900 dark:text-white font-medium'
                        : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100/90 dark:hover:bg-white/[0.08] font-medium'
                    } ${opt.disabled ? 'opacity-40 cursor-not-allowed pointer-events-none' : ''}`}
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="truncate">{opt.label}</span>
                      {opt.sublabel && (
                        <span className="text-xs truncate font-normal text-slate-500 dark:text-slate-400">
                          {opt.sublabel}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {opt.badge && (
                        <span
                          className={`text-xs px-1.5 py-0.5 rounded-md font-mono font-bold ${
                            isSelected
                              ? 'bg-violet-600/15 text-violet-900 dark:bg-amber-400/20 dark:text-amber-200'
                              : 'bg-slate-200/70 text-slate-700 dark:bg-white/10 dark:text-slate-300'
                          }`}
                        >
                          {opt.badge}
                        </span>
                      )}
                      {isSelected && (
                        <Check className="w-4 h-4 text-violet-700 dark:text-amber-300 shrink-0" strokeWidth={2.5} />
                      )}
                    </div>
                  </li>
                );
              })
            )}
          </ul>

          {/* Optional "Add New" footer */}
          {allowAdd && (
            <div className="p-2 border-t border-slate-200/80 dark:border-white/10 bg-slate-50/85 dark:bg-white/[0.03] shrink-0">
              {!isAddingNew ? (
                <button
                  type="button"
                  onClick={() => {
                    setIsAddingNew(true);
                    setTimeout(() => addInputRef.current?.focus(), 50);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg hover:bg-slate-200/60 dark:hover:bg-white/[0.06] text-violet-800 dark:text-amber-300 text-xs font-bold transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>+ Add custom entry...</span>
                </button>
              ) : (
                <form onSubmit={handleCreateNew} className="flex items-center gap-1.5">
                  <input
                    ref={addInputRef}
                    type="text"
                    value={newInputValue}
                    onChange={(e) => setNewInputValue(e.target.value)}
                    placeholder={addNewPlaceholder}
                    className="ulm-compact-control flex-1 h-8! text-xs! px-2.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-violet-950/60 text-slate-900 dark:text-white outline-none placeholder:text-slate-400 focus:border-violet-600 dark:focus:border-amber-400"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-[#4c1d95] text-white dark:bg-amber-400 dark:text-slate-950 font-bold text-xs shadow-xs cursor-pointer"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingNew(false);
                      setNewInputValue('');
                    }}
                    className="w-7 h-7 min-h-0! rounded-md flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              )}
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
};

export default CustomSelect;
