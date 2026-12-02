import React from 'react';
import { Compass, Play, Sparkles, X } from 'lucide-react';

interface OnboardingWelcomeProps {
  onOpenDiscover: () => void;
  onDismiss: () => void;
}

export const OnboardingWelcome: React.FC<OnboardingWelcomeProps> = ({ onOpenDiscover, onDismiss }) => {
  return (
    <section className="rounded-3xl bg-[#111114] border border-white/15 p-5 sm:p-6 space-y-4 shadow-2xl">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
            <Sparkles className="w-3.5 h-3.5 text-white" />
            <span>Quick Start</span>
          </span>
          <h2 className="text-base sm:text-lg font-extrabold text-white">Welcome to Cloud Cinema</h2>
          <p className="text-xs text-neutral-400">
            Your personal streaming library across phone and laptop — ready in two steps.
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss welcome guide"
          className="p-1.5 rounded-full bg-white/5 hover:bg-white/10 text-neutral-400 hover:text-white transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-white">
            <span className="w-5 h-5 rounded-full bg-white text-[#09090b] font-extrabold text-[11px] flex items-center justify-center">
              1
            </span>
            <Compass className="w-3.5 h-3.5 text-neutral-300" />
            <span>Pick a movie or show in Discover</span>
          </div>
          <p className="text-xs text-neutral-400 leading-relaxed pl-7">
            Browse trending movies &amp; series or search any title, then tap Smart Download to add it cleanly.
          </p>
        </div>

        <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-white">
            <span className="w-5 h-5 rounded-full bg-white text-[#09090b] font-extrabold text-[11px] flex items-center justify-center">
              2
            </span>
            <Play className="w-3.5 h-3.5 text-neutral-300" />
            <span>Watch anywhere on Phone or Web</span>
          </div>
          <p className="text-xs text-neutral-400 leading-relaxed pl-7">
            Your progress syncs automatically — start on Android, finish in Chrome with instant resume.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenDiscover}
          className="btn-accent inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold"
        >
          <Compass className="w-3.5 h-3.5" />
          <span>Open Discover</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition"
        >
          Got it
        </button>
      </div>
    </section>
  );
};
