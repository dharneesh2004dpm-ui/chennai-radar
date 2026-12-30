import {
  ArrowRight,
  Compass,
  Map as MapIcon,
  MapPin,
  Radio,
  Route,
  TrainFront,
} from 'lucide-react';
import { useLanguage } from '../contexts/language';
import type { BootDataV3, LiveFeedPayload } from '../types/transit';

interface HomeScreenProps {
  bootData: BootDataV3;
  citySummary: LiveFeedPayload | null;
  onOpenGo: () => void;
  onOpenAround: () => void;
  onOpenMetro: () => void;
  onOpenMap: () => void;
}

export function HomeScreen({
  bootData,
  citySummary,
  onOpenGo,
  onOpenAround,
  onOpenMetro,
  onOpenMap,
}: HomeScreenProps) {
  const { t } = useLanguage();
  const counts = bootData.manifest.counts;

  return (
    <div className="safe-top safe-bottom flex h-full w-full flex-col overflow-y-auto bg-gradient-to-b from-[#060c18] via-[#091224] to-[#050a14] px-4 pt-20 pb-8">
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6">
        {/* Hero */}
        <section className="space-y-3 text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-[11px] font-semibold text-cyan-300">
            <Radio className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
            <span>
              {citySummary && citySummary.summary.totalInCity > 0
                ? `${t('cityPulseLabel')}: ${citySummary.summary.totalInCity} buses · ${citySummary.summary.liveCount} ${t('statusLive')}`
                : `${counts.mtc_routes.toLocaleString()} ${t('routesWord')} · ${counts.cmrl_stations} ${t('stationsWord')}`}
            </span>
          </div>

          <h1 className="text-3xl font-extrabold tracking-tight text-slate-50 sm:text-4xl">
            {t('appName')}
          </h1>
          <p className="mx-auto max-w-lg text-sm leading-relaxed text-slate-300">
            {t('homeTagline')}
          </p>
        </section>

        {/* 3 Clear Commuter-First Intent Cards */}
        <section aria-label="Primary actions" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <button
            type="button"
            onClick={onOpenGo}
            className="group flex min-h-[132px] flex-col items-start justify-between rounded-2xl border border-slate-700/70 bg-slate-900/75 p-4 text-left shadow-xl transition hover:border-cyan-400/60 hover:bg-slate-900"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-400/30">
              <Route className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="mt-3 w-full">
              <div className="flex items-center justify-between gap-2 text-sm font-bold text-slate-50">
                <span>{t('homeGoTitle')}</span>
                <ArrowRight className="h-4 w-4 shrink-0 text-cyan-400 transition group-hover:translate-x-0.5" />
              </div>
              <p className="mt-1 text-xs leading-snug text-slate-300">{t('homeGoDesc')}</p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenAround}
            className="group flex min-h-[132px] flex-col items-start justify-between rounded-2xl border border-slate-700/70 bg-slate-900/75 p-4 text-left shadow-xl transition hover:border-emerald-400/60 hover:bg-slate-900"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30">
              <MapPin className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="mt-3 w-full">
              <div className="flex items-center justify-between gap-2 text-sm font-bold text-slate-50">
                <span>{t('homeAroundTitle')}</span>
                <ArrowRight className="h-4 w-4 shrink-0 text-emerald-400 transition group-hover:translate-x-0.5" />
              </div>
              <p className="mt-1 text-xs leading-snug text-slate-300">{t('homeAroundDesc')}</p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenMetro}
            className="group flex min-h-[132px] flex-col items-start justify-between rounded-2xl border border-slate-700/70 bg-slate-900/75 p-4 text-left shadow-xl transition hover:border-violet-400/60 hover:bg-slate-900"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300 ring-1 ring-violet-400/30">
              <TrainFront className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="mt-3 w-full">
              <div className="flex items-center justify-between gap-2 text-sm font-bold text-slate-50">
                <span>{t('homeMetroTitle')}</span>
                <ArrowRight className="h-4 w-4 shrink-0 text-violet-400 transition group-hover:translate-x-0.5" />
              </div>
              <p className="mt-1 text-xs leading-snug text-slate-300">{t('homeMetroDesc')}</p>
            </div>
          </button>
        </section>

        {/* Secondary Live Map / Radar CTA */}
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={onOpenMap}
            className="inline-flex min-h-[46px] items-center gap-2 rounded-2xl bg-cyan-500 px-6 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-400"
          >
            <MapIcon className="h-4 w-4" aria-hidden="true" />
            <span>{t('openMapRadar')}</span>
          </button>

          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Compass className="h-3.5 w-3.5 text-cyan-400" />
              {counts.mtc_routes.toLocaleString()} {t('routesWord')}
            </span>
            <span>·</span>
            <span>
              {counts.mtc_stops.toLocaleString()} {t('stopsWord')}
            </span>
            <span>·</span>
            <span>
              {counts.cmrl_stations} {t('stationsWord')} ({counts.cmrl_feeder_links_500m} feeders)
            </span>
          </div>

          <p className="max-w-md text-center text-[10px] text-slate-400">{t('attributionText')}</p>
        </div>
      </div>
    </div>
  );
}
