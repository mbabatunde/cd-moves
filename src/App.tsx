import {
  Disc3,
  FlipVertical2,
  Keyboard,
  Pause,
  Play,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type CameraControlsHandle, CdScene } from "@/components/cd/cd-scene";
import { MusicPlayer } from "@/components/player/music-player";
import { VideoFrame, type VideoFrameHandle } from "@/components/player/video-frame";
import { useYouTubePlayer } from "@/components/player/use-youtube-player";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Kbd, ShortcutsDialog } from "@/components/shortcuts";
import { PLAYLIST } from "@/lib/playlist";
import { cn } from "@/lib/utils";

const ZOOM_STEP = 0.6;
/** The year in the copyright line (the year the page was opened). */
const COPYRIGHT_YEAR = new Date().getFullYear();
/** How long YouTube's title overlay stays up after a video starts playing, in ms. */
const OVERLAY_TIME = 3500;
const LETTER_KEYS_KEY = "cd:letter-keys";
function readLetterKeys() {
  try {
    return localStorage.getItem(LETTER_KEYS_KEY) !== "off";
  } catch {
    return true;
  }
}
/** Wait after the disc comes back before setting up the next track (ms). */
const PREPARE_DELAY = 1500;
/** Camera easing (seconds to settle, roughly) for a reset, and for dragging and zooming. */
const RESET_SMOOTH_TIME = 0.45;
const DRAG_SMOOTH_TIME = 0.2;

/** Where the disc is: on the table, going into its sleeve, put away and playing, or coming back. */
type DiscPhase = "idle" | "inserting" | "playing" | "ejecting";

/** A key-cap hint in a tooltip. */
function TipKeys({ keys }: { keys: string[] }) {
  return (
    <span className="flex items-center gap-1">
      {keys.map((k) => (
        <Kbd key={k} className="border-neutral-400/50 bg-white/40 text-neutral-700">
          {k}
        </Kbd>
      ))}
    </span>
  );
}

function IconButton({
  label,
  keys,
  onClick,
  children,
  primary,
  className,
  focusTarget,
}: {
  label: string;
  /** Keyboard shortcut(s), shown in the hover text. */
  keys?: string[];
  onClick: () => void;
  children: ReactNode;
  primary?: boolean;
  className?: string;
  /** Marks the button focus moves to when the disc comes back (see App). */
  focusTarget?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={primary ? "default" : "ghost"}
          size="icon"
          className={cn(
            "size-9 touch-manipulation min-[360px]:size-10 sm:size-9",
            primary && "rounded-full",
            className,
          )}
          aria-label={label}
          data-focus={focusTarget}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">
        {label}
        {keys && <TipKeys keys={keys} />}
      </TooltipContent>
    </Tooltip>
  );
}

export default function App() {
  const controlsRef = useRef<CameraControlsHandle>(null);
  const youtubeHostRef = useRef<HTMLDivElement>(null);
  const videoFrameRef = useRef<VideoFrameHandle>(null);
  /** Each press of flip bumps this, and the disc turns over. */
  const [flips, setFlips] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  /**
   * Single-key shortcuts (letters and ?) can be turned off in the shortcuts panel, so speech
   * input and stray key presses cannot set them off (WCAG 2.1.4). Remembered between visits.
   */
  const [letterKeys, setLetterKeys] = useState(() => readLetterKeys());
  const changeLetterKeys = useCallback((on: boolean) => {
    setLetterKeys(on);
    try {
      localStorage.setItem(LETTER_KEYS_KEY, on ? "on" : "off");
    } catch {
      // Storage blocked: the setting still holds for this visit.
    }
  }, []);
  /** The player's track list is open. */
  const [listOpen, setListOpen] = useState(false);
  const toggleList = useCallback(() => setListOpen((v) => !v), []);
  /** Each reset bumps this, and the disc settles to its starting angle. */
  const [orients, setOrients] = useState(0);
  /** The video shows with every insert; the player's video button hides it until the next. */
  const [showVideo, setShowVideo] = useState(true);
  // The disc starts still, with the Compact Disc logo upright at the bottom.
  const [spinning, setSpinning] = useState(false);
  const [rpm, setRpm] = useState(90);
  const [recalibrate, setRecalibrate] = useState(0);
  const [phase, setPhase] = useState<DiscPhase>("idle");
  const player = useYouTubePlayer(youtubeHostRef, PLAYLIST);

  const zoom = (amount: number) => void controlsRef.current?.dolly(amount, true);
  /** Back to the starting view: still, printed side towards you, logo upright at the bottom. */
  const reset = useCallback(() => {
    const controls = controlsRef.current;
    if (controls) {
      // Glide home at the same unhurried pace the disc settles at, then hand back the
      // snappier feel for dragging.
      controls.smoothTime = RESET_SMOOTH_TIME;
      // Drags pile up whole turns; take the short way home, not every lap back.
      controls.normalizeRotations();
      void controls.reset(true).then(() => {
        controls.smoothTime = DRAG_SMOOTH_TIME;
      });
    }
    setRecalibrate((n) => n + 1);
    setSpinning(false);
    setOrients((n) => n + 1);
  }, []);

  const { startHeld, release, stop, prepare } = player;
  const insert = useCallback(() => {
    if (phase !== "idle") return;
    // Get the track going inside this tap/click, so the browser allows sound, but keep it
    // silent until the player has come into view. It carries on from the last eject.
    startHeld();
    setShowVideo(true);
    // The player always comes back with the track list closed.
    setListOpen(false);
    setPhase("inserting");
  }, [phase, startHeld]);

  /*
   * YouTube lays its title, "More videos" and logo over the picture for the first few
   * seconds each time a video starts or resumes. Rather than cover its player, keep the
   * picture hidden through those moments: black while a track loads or starts, then fade it
   * in once the overlay has gone. A paused video shows no overlay, so it is shown as is.
   */
  const { status: playerStatus, playId } = player;
  // Hide the picture from each fresh start until YouTube's title overlay has gone. A held
  // start begins while the disc goes in, so most of the wait is over when the video shows.
  const [clearedPlay, setClearedPlay] = useState(0);
  useEffect(() => {
    if (playId === 0) return;
    const timer = window.setTimeout(() => setClearedPlay(playId), OVERLAY_TIME);
    return () => window.clearTimeout(timer);
  }, [playId]);
  const veiled = playerStatus !== "paused" && clearedPlay !== playId;

  // The music starts once the player is showing.
  useEffect(() => {
    if (phase === "playing") release();
  }, [phase, release]);
  // Back on the table: get the next insert's track ready, once the camera has settled from
  // the eject (setting up the video is heavy enough to stutter motion on a phone).
  useEffect(() => {
    if (phase !== "idle") return;
    const timer = window.setTimeout(prepare, PREPARE_DELAY);
    return () => window.clearTimeout(timer);
  }, [phase, prepare]);

  const eject = useCallback(() => {
    if (phase !== "playing") return;
    stop();
    setPhase("ejecting");
  }, [phase, stop]);

  const toggleVideo = useCallback(() => {
    setShowVideo((on) => !on);
  }, []);

  // A swipe on the disc takes over from orbiting until it is let go.
  const onSwipeStart = useCallback(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    controls.cancel();
    controls.enabled = false;
  }, []);
  const onSwipeCancel = useCallback(() => {
    if (controlsRef.current) controlsRef.current.enabled = true;
  }, []);

  const onTravelEnd = useCallback((inserted: boolean) => {
    setPhase((p) => {
      if (inserted && p === "inserting") return "playing";
      if (!inserted && p === "ejecting") return "idle";
      return p;
    });
  }, []);

  // The camera is only steerable while the disc is out on the table.
  useEffect(() => {
    if (controlsRef.current) controlsRef.current.enabled = phase === "idle";
  }, [phase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // The shortcuts panel handles its own keys (Esc closes it, rather than ejecting).
      if (shortcutsOpen) return;
      if (!letterKeys && e.key.length === 1 && e.key !== " ") return;
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      // A focused button or slider keeps the keys it uses itself; letter shortcuts still work.
      const ownKey = e.key === " " || e.key === "Enter" || e.key.startsWith("Arrow");
      if (ownKey && e.target instanceof HTMLElement && e.target.closest("[role=slider], button")) {
        return;
      }
      if (phase === "playing") {
        switch (e.key) {
          case " ":
            e.preventDefault();
            player.toggle();
            break;
          case "ArrowRight":
            player.next();
            break;
          case "ArrowLeft":
            player.previous();
            break;
          case "e":
          case "Escape":
            eject();
            break;
          case "l":
            toggleList();
            break;
          case "v":
            toggleVideo();
            break;
          case "c":
            videoFrameRef.current?.restore();
            break;
        }
        return;
      }
      if (phase !== "idle") return;
      switch (e.key) {
        case " ":
          e.preventDefault();
          setSpinning((s) => !s);
          break;
        case "Enter":
        case "i":
          insert();
          break;
        case "+":
        case "=":
          void controlsRef.current?.dolly(ZOOM_STEP, true);
          break;
        case "-":
        case "_":
          void controlsRef.current?.dolly(-ZOOM_STEP, true);
          break;
        case "r":
          reset();
          break;
        case "f":
          setFlips((n) => n + 1);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, player, insert, eject, reset, shortcutsOpen, toggleList, toggleVideo, letterKeys]);

  // The toolbar and the player each go inert while out of sight. When the one holding focus
  // goes, focus would fall back to the page: hand it to the one that has just appeared.
  const lastPhase = useRef(phase);
  /** Whether the last input was the keyboard: only then is focus handed on. */
  const usingKeyboard = useRef(false);
  useEffect(() => {
    const onKeyDown = () => (usingKeyboard.current = true);
    const onPointerDown = () => (usingKeyboard.current = false);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);
  useEffect(() => {
    const from = lastPhase.current;
    lastPhase.current = phase;
    // Only on arrival from a move, not on load: a fresh page starts with nothing focused.
    const arrived =
      (phase === "playing" && from === "inserting") || (phase === "idle" && from === "ejecting");
    if (!arrived || !usingKeyboard.current) return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("[inert]")) return;
    document
      .querySelector<HTMLElement>(`[data-focus="${phase === "playing" ? "player" : "table"}"]`)
      ?.focus();
  }, [phase]);

  const discIn = phase === "inserting" || phase === "playing";
  // Said aloud by screen readers: what the disc is doing, and each new track.
  const announcement =
    phase === "inserting"
      ? "Inserting the disc"
      : phase === "playing"
        ? `Now playing ${player.track.title} by ${player.track.artist}`
        : phase === "ejecting"
          ? "Ejecting the disc"
          : "";
  // The video only ever appears when asked for, and only while the player is out.
  const videoVisible = showVideo && phase === "playing";

  return (
    <TooltipProvider>
      <main className="relative h-dvh w-full overflow-hidden bg-[radial-gradient(ellipse_at_center,#ffffff_0%,#eaf3ff_40%,#cfe1fb_100%)]">
        <h1 className="sr-only">CD Moves, a compact disc player</h1>
        <p role="status" className="sr-only">
          {announcement}
        </p>
        {/*
        YouTube's player is the audio source, and the app draws its own controls. It stays
        mounted (moving it would reload it); the video option only restyles it into view.
      */}
        <VideoFrame
          visible={videoVisible}
          veiled={veiled}
          hostRef={youtubeHostRef}
          onClose={toggleVideo}
          ref={videoFrameRef}
        />

        <div className="absolute inset-0 touch-none">
          <CdScene
            controlsRef={controlsRef}
            recalibrate={recalibrate}
            spinning={spinning}
            rpm={rpm}
            flips={flips}
            orients={orients}
            inserted={discIn}
            onTravelEnd={onTravelEnd}
            onInsert={insert}
            onSwipeStart={onSwipeStart}
            onSwipeCancel={onSwipeCancel}
          />
        </div>

        {/* The player drops in near the top once the disc has gone into its sleeve. */}
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-20 flex justify-center px-3",
            videoVisible && "short:justify-start short:pl-[max(0.75rem,env(safe-area-inset-left))]",
          )}
        >
          <div className="pointer-events-auto">
            <MusicPlayer
              open={phase === "playing"}
              player={player}
              tracks={PLAYLIST}
              onEject={eject}
              videoOn={showVideo}
              onToggleVideo={toggleVideo}
              listOpen={listOpen}
              onToggleList={toggleList}
            />
          </div>
        </div>

        <div
          inert={phase !== "idle"}
          className={cn(
            "absolute inset-x-0 bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+2.5rem)] flex justify-center px-3 transition-all duration-500",
            phase === "idle" ? "opacity-100" : "pointer-events-none translate-y-4 opacity-0",
          )}
        >
          <div className="liquid-glass flex items-center gap-0.5 rounded-2xl p-1.5 min-[360px]:gap-1 min-[360px]:p-2">
            <IconButton
              label={spinning ? "Stop spinning" : "Spin disc"}
              keys={["Space"]}
              onClick={() => setSpinning((s) => !s)}
            >
              {spinning ? <Pause /> : <Play />}
            </IconButton>
            <Tooltip>
              <TooltipTrigger asChild>
                <Slider
                  aria-label="Spin speed"
                  valueText={`${rpm} rpm`}
                  className="mx-1.5 w-16 touch-manipulation min-[360px]:mx-2 min-[360px]:w-20 min-[380px]:w-28 sm:mx-3 sm:w-40"
                  min={0}
                  max={500}
                  step={10}
                  value={[rpm]}
                  onValueChange={([v]) => setRpm(v)}
                />
              </TooltipTrigger>
              <TooltipContent side="top">Spin speed · {rpm} rpm</TooltipContent>
            </Tooltip>
            <Separator orientation="vertical" className="mx-0.5 h-6! min-[360px]:mx-1" />
            {/* Phones zoom with a pinch, so these make way for flip on small screens. */}
            <IconButton
              label="Zoom out"
              keys={["−"]}
              className="max-sm:hidden"
              onClick={() => zoom(-ZOOM_STEP)}
            >
              <ZoomOut />
            </IconButton>
            <IconButton
              label="Zoom in"
              keys={["+"]}
              className="max-sm:hidden"
              onClick={() => zoom(ZOOM_STEP)}
            >
              <ZoomIn />
            </IconButton>
            <IconButton label="Flip disc" keys={["F"]} onClick={() => setFlips((n) => n + 1)}>
              <FlipVertical2 />
            </IconButton>
            <IconButton label="Reset view" keys={["R"]} onClick={reset}>
              <RotateCcw />
            </IconButton>
            {/* Keyboards are for bigger screens; phones skip this one. */}
            <IconButton
              label="Keyboard shortcuts"
              keys={["?"]}
              className="max-sm:hidden"
              onClick={() => setShortcutsOpen(true)}
            >
              <Keyboard />
            </IconButton>
            <Separator orientation="vertical" className="mx-0.5 h-6! min-[360px]:mx-1" />
            <IconButton
              label="Insert disc and play"
              keys={["Enter"]}
              onClick={insert}
              primary
              focusTarget="table"
              className="silver-button text-neutral-700 hover:bg-transparent hover:text-neutral-900"
            >
              <Disc3 />
            </IconButton>
          </div>
        </div>

        <footer className="pointer-events-none absolute inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-[11px] tracking-wide text-slate-500/80 select-none">
          © {COPYRIGHT_YEAR}{" "}
          <a
            href="https://markbabatunde.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="pointer-events-auto rounded-sm underline-offset-2 transition-colors hover:text-slate-800 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            Mark Babatunde
          </a>
        </footer>
        <ShortcutsDialog
          open={shortcutsOpen}
          onOpenChange={setShortcutsOpen}
          letterKeys={letterKeys}
          onLetterKeysChange={changeLetterKeys}
        />
      </main>
    </TooltipProvider>
  );
}
