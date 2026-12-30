import { useState } from 'react';
import { Activity, AlertCircle, ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';
import { useLanguage } from '../contexts/language';
import { formatAge, formatIstClock } from '../lib/freshness';
import type { LiveFeedPayload } from '../types/transit';

interface FeedHealthPillProps {
  feed: LiveFeedPayload | null;
  loading: boolean;
  error: string | null;
  nowSec: number;
  liveCounts: { live: number; aging: number; stale: number; unknown: number };
  onRetry: () => void;
}

export function FeedHealthPill({
  feed,
  loading,
  error,
  nowSec,
  liveCounts,
  onRetry,
}: FeedHealthPillProps) {
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);

  const total = liveCounts.live + liveCounts.aging + liveCounts.stale + liveCounts.unknown;
  const pct = (n: number): number => (total > 0 ? Math.round((n / total) * 100) : 0);

  const livePct = pct(liveCounts.live);
  const agingPct = pct(liveCounts.aging);
  const stalePct = pct(liveCounts.stale + liveCounts.unknown);

  const feedAgeSec =
    feed && feed.headerEpoch > 0 ? Math.max(0, Math.round(nowSec - feed.headerEpoch)) : null;

  const isUnavailable = Boolean(error && !feed);
  const isDegraded = Boolean(feed?.degraded || feed?.source === 'stale_cache' || error);

  const dotColor = isUnavailable
    ? 'bg-red-500'
    : isDegraded
      ? 'bg-amber-400'
      : liveCounts.live > 0
        ? 'bg-emerald-400'
        : 'bg-slate-400';

  return (
    <aside className="safe-bottom pointer-events-auto fixed bottom-[82px] left-2.5 z-20 max-w-[calc(100vw-4.5rem)] lg:bottom-3 lg:left-3 lg:max-w-[calc(100vw-1.5rem)] lg:pb-0">
      <div className="w-[264px] max-w-full overflow-hidden rounded-2xl border border-slate-300/90 bg-white/94 shadow-2xl backdrop-blur-md dark:border-slate-700/60 dark:bg-slate-950/90">
        <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="flex min-h-[38px] min-w-0 flex-1 items-center gap-2 text-left"
            aria-expanded={expanded}
          >
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotColor}`} aria-hidden="true" />
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <span className="truncate">
                  {isUnavailable
                    ? t('feedOffline')
                    : isDegraded
                      ? t('feedDegraded')
                      : t('feedLive')}
                </span>
                <span className="shrink-0 font-normal text-slate-500 dark:text-slate-300">
                  · {feedAgeSec !== null ? formatAge(feedAgeSec) : loading ? t('feedLoading') : '—'}
                </span>
              </div>
              <div className="truncate text-[10px] text-slate-600 dark:text-slate-300">
                {total > 0
                  ? `${livePct}% ${t('liveShort')} · ${agingPct}% ${t('agingShort')} · ${stalePct}% ${t('staleShort')} (${total})`
                  : t('noActiveBuses')}
              </div>
            </div>
            {expanded ? (
              <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-slate-500 dark:text-slate-300" />
            ) : (
              <ChevronUp className="ml-auto h-4 w-4 shrink-0 text-slate-500 dark:text-slate-300" />
            )}
          </button>

          <button
            type="button"
            onClick={onRetry}
            disabled={loading}
            aria-label={t('retry')}
            title={t('retry')}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 text-slate-700 transition hover:border-cyan-500 hover:text-cyan-700 disabled:opacity-50 dark:border-slate-700/60 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:text-cyan-300"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {total > 0 && (
          <div className="flex h-1 w-full bg-slate-200 dark:bg-slate-800" aria-hidden="true">
            <div
              className="h-full bg-emerald-500 transition-all"
              style={{ width: `${livePct}%` }}
            />
            <div className="h-full bg-amber-400 transition-all" style={{ width: `${agingPct}%` }} />
            <div
              className="h-full bg-slate-400 transition-all dark:bg-slate-500"
              style={{ width: `${stalePct}%` }}
            />
          </div>
        )}

        {expanded && (
          <div className="space-y-2.5 border-t border-slate-200 px-3 py-2.5 text-[11px] text-slate-700 dark:border-slate-800/80 dark:text-slate-200">
            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded-lg bg-emerald-500/10 p-1.5 ring-1 ring-emerald-500/25">
                <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                  {liveCounts.live}
                </div>
                <div className="text-[10px] text-emerald-800 dark:text-emerald-200">
                  {t('statusLive')} &lt;2m
                </div>
              </div>
              <div className="rounded-lg bg-amber-500/10 p-1.5 ring-1 ring-amber-500/25">
                <div className="text-sm font-bold text-amber-700 dark:text-amber-400">
                  {liveCounts.aging}
                </div>
                <div className="text-[10px] text-amber-800 dark:text-amber-200">
                  {t('statusAging')} 2–5m
                </div>
              </div>
              <div className="rounded-lg bg-slate-200/70 p-1.5 ring-1 ring-slate-300 dark:bg-slate-500/10 dark:ring-slate-500/30">
                <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                  {liveCounts.stale + liveCounts.unknown}
                </div>
                <div className="text-[10px] text-slate-600 dark:text-slate-300">
                  {t('statusStale')} &gt;5m
                </div>
              </div>
            </div>

            <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1">
                  <Activity className="h-3 w-3 text-cyan-600 dark:text-cyan-400" />
                  {t('headerIstLabel')}
                </span>
                <span className="font-mono text-slate-900 dark:text-slate-100">
                  {feed?.headerEpoch ? formatIstClock(feed.headerEpoch) : t('dataUnavailable')}
                </span>
              </div>
              {feed && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span>{t('sourceModeLabel')}</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {feed.source === 'live_proxy'
                        ? t('sourceProxy')
                        : feed.source === 'stale_cache'
                          ? t('sourceStaleCache')
                          : t('sourceUnavailable')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>{t('filteredFromCity')}</span>
                    <span className="text-slate-900 dark:text-slate-100">
                      {feed.summary.totalFiltered} / {feed.summary.totalInCity}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>{t('speedDirSource')}</span>
                    <span className="text-amber-700 dark:text-amber-300">
                      {feed.summary.missingSpeedCount === feed.summary.totalFiltered
                        ? t('speedUnavailable')
                        : 'Partial'}
                    </span>
                  </div>
                </>
              )}
            </div>

            {(error || feed?.error) && (
              <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2 text-[10px] text-amber-800 dark:text-amber-200">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error || feed?.error}</span>
              </div>
            )}

            <p className="border-t border-slate-200 pt-2 text-[10px] leading-relaxed text-slate-600 dark:border-slate-800/80 dark:text-slate-300">
              {t('attributionText')}{' '}
              <a
                href="https://maps.reclaim.city/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-700 underline-offset-2 hover:underline dark:text-cyan-400"
              >
                reclaim.city
              </a>
            </p>
          </div>
        )}

        {!expanded && (
          <div className="truncate border-t border-slate-200 px-2.5 py-1 text-[9.5px] text-slate-600 dark:border-slate-800/60 dark:text-slate-300">
            {t('attributionText')}
          </div>
        )}
      </div>
    </aside>
  );
}
