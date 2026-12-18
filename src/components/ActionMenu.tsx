import React, { useEffect, useRef, useState } from 'react';
import { MoreVertical } from 'lucide-react';

export interface ActionMenuItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  testId?: string;
}

interface ActionMenuProps {
  items: ActionMenuItem[];
  ariaLabel: string;
  triggerTestId?: string;
  size?: 'sm' | 'md';
  variant?: 'ghost' | 'bordered';
}

/**
 * Reusable compact overflow menu (`⋮`) with RTL-aware, viewport-clamped
 * positioning so headers and cards stay clean on mobile and desktop without
 * clipping inside scroll containers.
 */
export const ActionMenu: React.FC<ActionMenuProps> = ({
  items,
  ariaLabel,
  triggerTestId,
  size = 'md',
  variant = 'bordered',
}) => {
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const visibleItems = items.filter(Boolean);

  useEffect(() => {
    if (!coords) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      setCoords(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCoords(null);
    };
    const handleScrollOrResize = () => setCoords(null);

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [coords]);

  if (visibleItems.length === 0) return null;

  const handleToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (coords) {
      setCoords(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 204;
    const estimatedHeight = Math.min(340, visibleItems.length * 38 + 20);
    const margin = 8;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const isRtl = document.documentElement.dir === 'rtl';

    let left = isRtl ? rect.left : rect.right - menuWidth;
    left = Math.max(margin, Math.min(left, viewportW - menuWidth - margin));

    let top = rect.bottom + 6;
    if (top + estimatedHeight > viewportH - margin) {
      top = Math.max(margin, rect.top - estimatedHeight - 6);
    }

    setCoords({ top, left });
  };

  const sizeClass =
    size === 'sm' ? 'h-8 w-8 min-h-[32px] min-w-[32px]' : 'h-9 w-9 min-h-[36px] min-w-[36px]';

  const variantClass =
    variant === 'bordered'
      ? 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={triggerTestId}
        onClick={handleToggle}
        aria-label={ariaLabel}
        title={ariaLabel}
        aria-expanded={Boolean(coords)}
        aria-haspopup="menu"
        className={`${sizeClass} rounded-lg inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
          coords
            ? 'border border-blue-500/60 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
            : variantClass
        }`}
      >
        <MoreVertical className="w-4 h-4 shrink-0" />
      </button>

      {coords && (
        <div
          ref={menuRef}
          role="menu"
          style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
          className="fixed z-50 w-52 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl text-xs"
        >
          {visibleItems.map((item) => (
            <React.Fragment key={item.id}>
              {item.dividerBefore && (
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              )}
              <button
                type="button"
                role="menuitem"
                data-testid={item.testId}
                disabled={item.disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  setCoords(null);
                  item.onClick();
                }}
                className={`w-full px-3 py-2 flex items-center gap-2.5 text-start transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer ${
                  item.danger
                    ? 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span className="shrink-0 flex items-center justify-center">{item.icon}</span>
                <span className="truncate font-medium">{item.label}</span>
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </>
  );
};
