import { useEffect, useMemo, useRef, useState } from 'react';
import { Bus, MapPin, Navigation, Search, TrainFront, X } from 'lucide-react';
import { useLanguage } from '../contexts/language';
import { runGlobalSearchV3, type GlobalSearchItemV3 } from '../lib/globalSearchV3';
import { getRouteColor } from '../lib/routeColors';
import type {
  LiveVehicle,
  MetroStationV3,
  RouteIndexEntry,
  StopIndexEntry,
} from '../types/transit';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  routes: RouteIndexEntry[];
  metroStations: MetroStationV3[];
  stops: StopIndexEntry[];
  vehicles: LiveVehicle[];
  onSelect: (item: GlobalSearchItemV3) => void;
}

export function GlobalSearchModal({
  open,
  onClose,
  routes,
  metroStations,
  stops,
  vehicles,
  onSelect,
}: GlobalSearchModalProps) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const items = useMemo(
    () => runGlobalSearchV3(query, { routes, metroStations, stops, vehicles }),
    [query, routes, metroStations, stops, vehicles],
  );

  useEffect(() => {
    if (!open) return;
    setActiveIdx(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((prev) => (items.length > 0 ? (prev + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => (items.length > 0 ? (prev - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter') {
      const picked = items[activeIdx];
      if (picked) {
        e.preventDefault();
        onSelect(picked);
        setQuery('');
      }
    }
  };

  const categoryLabel = (cat: GlobalSearchItemV3['category']): string => {
    if (cat === 'route') return t('searchCatRoutes');
    if (cat === 'metro') return t('searchCatMetro');
    if (cat === 'bus') return t('searchCatLiveBuses');
    return t('searchCatStops');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('searchTitle')}
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/75 p-3 pt-14 backdrop-blur-sm sm:p-6 sm:pt-24"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-300 bg-white/98 shadow-2xl dark:border-slate-700/80 dark:bg-slate-950/98"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
          <Search
            className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            className="min-h-[36px] flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search query"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="flex h-9 items-center justify-center rounded-lg border border-slate-300 px-2.5 text-[11px] font-semibold text-slate-700 hover:border-slate-500 hover:text-slate-950 dark:border-slate-700/70 dark:text-slate-300 dark:hover:border-slate-500 dark:hover:text-white"
          >
            Esc
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('searchNoResults')}
            </p>
          ) : (
            <ul role="listbox" aria-label={t('searchTitle')} className="space-y-1">
              {items.map((item, idx) => {
                const selected = idx === activeIdx;
                return (
                  <li key={item.id} role="option" aria-selected={selected}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => {
                        onSelect(item);
                        setQuery('');
                      }}
                      className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left transition ${
                        selected
                          ? 'bg-cyan-500/15 text-slate-950 ring-1 ring-cyan-500/40 dark:text-white dark:ring-cyan-400/40'
                          : 'text-slate-800 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-900'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {item.category === 'metro' ? (
                          <TrainFront className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
                        ) : item.category === 'route' ? (
                          <Bus
                            className="h-4 w-4 shrink-0"
                            style={{
                              color: item.routeId ? getRouteColor(item.routeId) : '#0891b2',
                            }}
                          />
                        ) : item.category === 'bus' ? (
                          <Navigation className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <MapPin className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {item.title}
                          </div>
                          <div className="truncate text-[10.5px] text-slate-500 dark:text-slate-400">
                            {item.subtitle}
                          </div>
                        </div>
                      </div>
                      <span className="hidden shrink-0 rounded bg-slate-200 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-700 sm:inline dark:bg-slate-800/80 dark:text-slate-300">
                        {categoryLabel(item.category)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="border-t border-slate-200 px-3 py-2 text-[10px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
          {t('searchHint')}
        </div>
      </div>
    </div>
  );
}
