import { Compass, Loader2, LocateFixed, Route, TrainFront } from 'lucide-react';
import { useLanguage } from '../contexts/language';

interface MapDockProps {
  locating: boolean;
  hasUserLocation: boolean;
  hasCollapsedGo: boolean;
  onOpenGo: () => void;
  onOpenAround: () => void;
  onOpenMetro: () => void;
  onLocateMe: () => void;
}

/**
 * Persistent bottom launcher bar shown in Map mode whenever no drawer is covering the map,
 * so closing a panel with X never strands the commuter without search or navigation controls.
 */
export function MapDock({
  locating,
  hasUserLocation,
  hasCollapsedGo,
  onOpenGo,
  onOpenAround,
  onOpenMetro,
  onLocateMe,
}: MapDockProps) {
  const { t } = useLanguage();

  return (
    <nav
      aria-label="Map quick actions"
      className="safe-bottom pointer-events-auto fixed inset-x-2.5 bottom-0 z-[26] flex justify-center sm:inset-x-auto sm:bottom-3 sm:left-1/2 sm:-translate-x-1/2 sm:pb-0"
    >
      <div className="grid w-full max-w-[400px] grid-cols-4 gap-1 rounded-2xl border border-slate-300/90 bg-white/95 p-1.5 shadow-2xl backdrop-blur-xl sm:flex sm:w-auto sm:max-w-none sm:gap-1.5 dark:border-slate-700/80 dark:bg-slate-950/94">
        <button
          type="button"
          onClick={onOpenGo}
          className={`inline-flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[10.5px] font-semibold transition sm:flex-row sm:gap-1.5 sm:px-3 sm:text-xs ${
            hasCollapsedGo
              ? 'bg-cyan-500/15 text-cyan-800 ring-1 ring-cyan-500/50 dark:bg-cyan-500/20 dark:text-cyan-200 dark:ring-cyan-400/50'
              : 'text-slate-800 hover:bg-slate-100 hover:text-cyan-700 dark:text-slate-100 dark:hover:bg-slate-800/80 dark:hover:text-cyan-300'
          }`}
        >
          <Route className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
          <span className="max-w-full truncate">{t('dockGo')}</span>
        </button>

        <button
          type="button"
          onClick={onOpenAround}
          className="inline-flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[10.5px] font-semibold text-slate-800 transition hover:bg-slate-100 hover:text-emerald-700 sm:flex-row sm:gap-1.5 sm:px-3 sm:text-xs dark:text-slate-100 dark:hover:bg-slate-800/80 dark:hover:text-emerald-300"
        >
          <Compass
            className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
          <span className="max-w-full truncate">{t('dockAround')}</span>
        </button>

        <button
          type="button"
          onClick={onOpenMetro}
          className="inline-flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[10.5px] font-semibold text-slate-800 transition hover:bg-slate-100 hover:text-violet-700 sm:flex-row sm:gap-1.5 sm:px-3 sm:text-xs dark:text-slate-100 dark:hover:bg-slate-800/80 dark:hover:text-violet-300"
        >
          <TrainFront
            className="h-4 w-4 shrink-0 text-violet-600 dark:text-violet-400"
            aria-hidden="true"
          />
          <span className="max-w-full truncate">{t('dockMetro')}</span>
        </button>

        <button
          type="button"
          onClick={onLocateMe}
          disabled={locating}
          className={`inline-flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[10.5px] font-semibold transition disabled:opacity-60 sm:flex-row sm:gap-1.5 sm:px-3 sm:text-xs ${
            hasUserLocation
              ? 'bg-sky-500/15 text-sky-800 ring-1 ring-sky-500/50 dark:bg-sky-500/20 dark:text-sky-200 dark:ring-sky-400/50'
              : 'text-slate-800 hover:bg-slate-100 hover:text-sky-700 dark:text-slate-100 dark:hover:bg-slate-800/80 dark:hover:text-sky-300'
          }`}
        >
          {locating ? (
            <Loader2
              className="h-4 w-4 shrink-0 animate-spin text-sky-600 dark:text-sky-400"
              aria-hidden="true"
            />
          ) : (
            <LocateFixed
              className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400"
              aria-hidden="true"
            />
          )}
          <span className="max-w-full truncate">{t('dockLocate')}</span>
        </button>
      </div>
    </nav>
  );
}
