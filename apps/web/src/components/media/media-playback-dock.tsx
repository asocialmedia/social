"use client";

import { Slider } from "@asm/ui/shadui/slider";
import {
  Maximize,
  Pause,
  Play,
  Speech,
  Subtitles,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { ReactNode } from "react";

import type { VideoPlaybackState } from "@/components/home/feedview/custom-video-player";
import { cn } from "@/lib/utils";

function clock(seconds: number) {
  const time = Math.max(0, Math.floor(seconds));
  return `${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")}`;
}

function DockButton({
  active,
  children,
  label,
  onClick,
}: {
  active?: boolean;
  children: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      className="group grid h-11 w-12 min-w-0 place-items-center rounded-xl focus-visible:outline-orange-400"
    >
      <span
        className={cn(
          "grid size-10 max-w-full place-items-center rounded-xl text-sm font-semibold tabular-nums transition-colors motion-reduce:transition-none [&_svg]:size-5",
          active
            ? "pill-nav-active"
            : "text-white/85 group-hover:bg-white/10 group-active:bg-white/20"
        )}
      >
        {children}
      </span>
    </button>
  );
}

export function MediaPlaybackDock({
  captions,
  external,
  onCaptions,
  onFullscreen,
  onMute,
  onPlay,
  onSeek,
  onSpeed,
  onTranscript,
  state,
  transcript,
}: {
  captions: boolean;
  external: boolean;
  onCaptions: () => void;
  onFullscreen: () => void;
  onMute: () => void;
  onPlay: () => void;
  onSeek: (value: number[]) => void;
  onSpeed: () => void;
  onTranscript: () => void;
  state: VideoPlaybackState;
  transcript: boolean;
}) {
  const duration = Number.isFinite(state.duration)
    ? Math.max(0, state.duration)
    : 0;
  const current = Number.isFinite(state.currentTime)
    ? Math.max(0, Math.min(state.currentTime, duration))
    : 0;
  const muted = state.isMuted || state.volume === 0;
  return (
    <div className="pointer-events-auto mx-auto w-full max-w-130 text-white">
      <div className="flex h-10 items-center gap-2.5 px-1 text-xs font-medium tabular-nums">
        <span>{clock(current)}</span>
        <Slider
          className="h-10 min-w-0 flex-1 cursor-pointer [&_.premium-slider-thumb]:size-3.5 [&_.premium-slider-thumb]:bg-orange-500 [&_.premium-slider-track]:h-1 [&_.premium-slider-track]:bg-white/25"
          disabled={!duration}
          max={duration || 1}
          min={0}
          onValueChange={onSeek}
          step={0.1}
          thumbLabel="Seek video"
          thumbValueText={`${clock(current)} of ${clock(duration)}`}
          value={[current]}
        />
        <span>{duration ? clock(duration) : "–:––"}</span>
      </div>
      <div className="flex items-center justify-between gap-2.5">
        <button
          aria-label={state.isPlaying ? "Pause video" : "Play video"}
          type="button"
          className="media-play-3d grid size-13 shrink-0 place-items-center rounded-full motion-safe:transition-transform"
          onClick={onPlay}
        >
          {state.isPlaying ? (
            <Pause className="size-5.5 fill-current" />
          ) : (
            <Play className="ml-0.5 size-5.5 fill-current" />
          )}
        </button>
        <div className="dark min-w-0">
          <div className="panel-3d flex rounded-2xl px-1 py-0.75">
            <DockButton
              label={muted ? "Unmute video" : "Mute video"}
              active={!muted}
              onClick={onMute}
            >
              {muted ? <VolumeX /> : <Volume2 />}
            </DockButton>
            <DockButton
              label={`Playback speed, ${state.playbackRate}×`}
              active={state.playbackRate !== 1}
              onClick={onSpeed}
            >
              {state.playbackRate}×
            </DockButton>
            {external ? null : (
              <>
                <DockButton
                  label={captions ? "Disable captions" : "Enable captions"}
                  active={captions}
                  onClick={onCaptions}
                >
                  <Subtitles />
                </DockButton>
                <DockButton
                  label="Transcript"
                  active={transcript}
                  onClick={onTranscript}
                >
                  <Speech />
                </DockButton>
              </>
            )}
            <DockButton label="Fullscreen" onClick={onFullscreen}>
              <Maximize />
            </DockButton>
          </div>
        </div>
      </div>
    </div>
  );
}
