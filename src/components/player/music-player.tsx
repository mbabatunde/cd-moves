import {
  AudioLines,
  Eject,
  ListMusic,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Tv,
  TvMinimal,
} from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Slider } from "@/components/ui/slider";
import type { Track } from "@/lib/playlist";
import { cn } from "@/lib/utils";
import type { YouTubePlayerControls } from "./use-youtube-player";

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

type MusicPlayerProps = {
  open: boolean;
  player: YouTubePlayerControls;
  tracks: Track[];
  onEject: () => void;
  /** Whether the video is shown in the middle of the screen. */
  videoOn: boolean;
  onToggleVideo: () => void;
  /** The track list is open (it sits over the video, frosted so it stays readable). */
  listOpen: boolean;
  onToggleList: () => void;
};

/**
 * Flat controls: no button shape, just the outlined icon. Hover brightens and grows it, a
 * press squishes it, and a toggled-on control turns blue.
 */
const flatButton =
  "grid shrink-0 touch-manipulation place-items-center rounded-full text-neutral-800 [&_svg]:[stroke-width:1.75] [&_svg]:drop-shadow-[0_1px_0_rgb(255_255_255/0.75)] not-aria-pressed:[&_svg]:stroke-[url(#icon-gloss)] transition-[color,scale] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:scale-110 active:scale-90 active:duration-100 aria-pressed:text-sky-600 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&_svg]:size-[19px]";

/**
 * The glass's specular highlight follows the pointer, so the card catches the light like a
 * real pane as you move around it.
 */
function useSpecular() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * 100;
        const y = ((e.clientY - rect.top) / rect.height) * 100;
        el.style.setProperty("--glass-x", `${Math.min(110, Math.max(-10, x))}%`);
        el.style.setProperty("--glass-y", `${Math.min(110, Math.max(-10, y))}%`);
      });
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
    };
  }, []);
  return ref;
}

/** Now-playing card that drops in near the top of the screen once the disc is put away. */
export function MusicPlayer({
  open,
  player,
  tracks,
  onEject,
  videoOn,
  onToggleVideo,
  listOpen,
  onToggleList,
}: MusicPlayerProps) {
  const { track, index, status, currentTime, duration } = player;
  const busy = status === "loading";
  const listId = useId();
  const glassRef = useSpecular();

  return (
    <section
      ref={glassRef}
      aria-label="Music player"
      inert={!open}
      className={cn(
        // A soft light halo keeps the text legible when a dark video sits behind the glass.
        "liquid-glass-deep isolate w-[min(92vw,26rem)] rounded-[30px] short:w-80 p-3 transition-all duration-500 ease-out [text-shadow:0_0_10px_rgb(255_255_255/0.75)] sm:p-4",
        open
          ? "translate-y-0 scale-100 opacity-100"
          : "pointer-events-none -translate-y-6 scale-95 opacity-0",
      )}
    >
      {/*
        A bright sweep across the glass when the player appears (the disc going in). It mounts
        with the player, so it plays once per insert, not on every song change.
      */}
      {open && <span aria-hidden className="player-shine" />}

      {/* Live activity: a beam runs round the outline while music is playing. */}
      {/*
        Glossy black ink for the control icons: lighter at the top, a crisp turn to black just
        above the middle, and a faint lift at the bottom, like lacquer catching a light above.
        In the icons' own 24-unit space, so thin straight strokes get it too.
      */}
      <svg aria-hidden className="pointer-events-none absolute size-0">
        <defs>
          <linearGradient
            id="icon-gloss"
            gradientUnits="userSpaceOnUse"
            x1="0"
            y1="2"
            x2="0"
            y2="22"
          >
            <stop offset="0" stopColor="#5b616b" />
            <stop offset="0.44" stopColor="#2c3038" />
            <stop offset="0.5" stopColor="#15181d" />
            <stop offset="0.85" stopColor="#1d2026" />
            <stop offset="1" stopColor="#3d424b" />
          </linearGradient>
        </defs>
      </svg>
      {/* Frosting behind the content while the list is open, so it reads clearly over video. */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-0 -z-10 rounded-[inherit] bg-[#f3f7fe]/85 transition-opacity duration-300",
          listOpen ? "opacity-100" : "opacity-0",
        )}
      />
      <span aria-hidden data-live={open && status === "playing"} className="live-border">
        <span className="live-glow" />
      </span>

      <button
        type="button"
        className={cn("absolute top-2.5 right-2.5 size-9", flatButton)}
        aria-label="Eject disc"
        onClick={onEject}
      >
        <Eject />
      </button>

      <div className="px-11 pt-1 text-center">
        <p className="truncate text-[15px] font-semibold tracking-tight" title={track.title}>
          {track.title}
        </p>
        <p className="truncate text-xs text-foreground/65">{track.artist}</p>
      </div>

      <div className="mt-3 flex items-center gap-2 text-[11px] text-foreground/60 tabular-nums">
        <span className="w-10 text-right">{formatTime(currentTime)}</span>
        <Slider
          aria-label="Seek"
          valueText={`${formatTime(currentTime)} of ${formatTime(duration)}`}
          className="flex-1 touch-manipulation **:data-[slot=slider-range]:bg-foreground/75 **:data-[slot=slider-thumb]:border-white **:data-[slot=slider-thumb]:shadow-[0_1px_6px_rgb(20_50_110/0.35)] **:data-[slot=slider-track]:bg-foreground/10 **:data-[slot=slider-track]:shadow-[inset_0_1px_1px_rgb(0_0_0/0.08)]"
          min={0}
          max={Math.max(duration, 1)}
          step={1}
          value={[Math.min(currentTime, duration || 0)]}
          disabled={!duration}
          onValueChange={([v]) => player.seek(v)}
        />
        <span className="w-10">{formatTime(duration)}</span>
      </div>

      <div className="mt-2 flex items-center justify-between">
        <button
          type="button"
          className={cn("size-10", flatButton)}
          aria-label="Show video"
          aria-pressed={videoOn}
          onClick={onToggleVideo}
        >
          {videoOn ? <Tv /> : <TvMinimal />}
        </button>
        <div className="flex items-center gap-3">
          <button
            type="button"
            className={cn("size-11", flatButton)}
            aria-label="Previous track, or back to the start"
            onClick={player.previous}
          >
            <SkipBack className="size-6!" strokeWidth={1.5} />
          </button>
          {/* No motion on this one: the icon simply swaps. */}
          <button
            type="button"
            className="grid size-13 shrink-0 touch-manipulation place-items-center rounded-full text-neutral-800 [&_svg]:drop-shadow-[0_1px_0_rgb(255_255_255/0.75)] not-aria-pressed:[&_svg]:stroke-[url(#icon-gloss)] focus-visible:outline-none focus-visible:[&_svg]:drop-shadow-[0_0_6px_rgb(56_140_255/0.85)]"
            aria-label={status === "playing" ? "Pause" : "Play"}
            data-focus="player"
            onClick={player.toggle}
          >
            {busy ? (
              <Loader2 aria-hidden className="size-8 animate-spin" strokeWidth={1.5} />
            ) : status === "playing" ? (
              <Pause aria-hidden className="size-9" strokeWidth={1.5} />
            ) : (
              <Play aria-hidden className="size-9 translate-x-px" strokeWidth={1.5} />
            )}
          </button>
          <button
            type="button"
            className={cn("size-11", flatButton)}
            aria-label="Next track"
            onClick={player.next}
          >
            <SkipForward className="size-6!" strokeWidth={1.5} />
          </button>
        </div>
        <button
          type="button"
          className={cn("size-10", flatButton)}
          aria-label="Track list"
          aria-expanded={listOpen}
          aria-controls={listId}
          onClick={onToggleList}
        >
          <ListMusic />
        </button>
      </div>

      {/* Expands smoothly via a grid row that grows from 0fr to 1fr. */}
      <div
        id={listId}
        inert={!listOpen}
        className={cn(
          "grid transition-[grid-template-rows,opacity,margin] duration-300 ease-out",
          listOpen ? "mt-3 grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <ol className="max-h-[min(18rem,45dvh)] overflow-y-auto overscroll-contain rounded-2xl border border-white/45 bg-white/[0.06] p-1 shadow-[inset_0_1px_2px_rgb(20_50_110/0.08)]">
            {tracks.map((t, i) => {
              const current = i === index;
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    aria-current={current ? "true" : undefined}
                    onClick={() => player.start(i)}
                    className={cn(
                      "flex w-full touch-manipulation items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/45 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                      current && "bg-white/35 shadow-[inset_0_1px_0_white]",
                    )}
                  >
                    <span className="flex w-5 shrink-0 justify-center text-[11px] text-foreground/50 tabular-nums">
                      {current ? (
                        <AudioLines
                          className={cn(
                            "size-4 text-foreground",
                            status === "playing" && "animate-pulse",
                          )}
                          aria-label={status === "playing" ? "Playing" : "Selected"}
                        />
                      ) : (
                        i + 1
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn("block truncate text-sm", current && "font-semibold")}
                        title={t.title}
                      >
                        {t.title}
                      </span>
                      <span className="block truncate text-xs text-foreground/60">{t.artist}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </section>
  );
}
