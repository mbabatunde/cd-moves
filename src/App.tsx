import { Disc3, FlipVertical2, Pause, Play, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type CameraControlsHandle, CdScene } from "@/components/cd/cd-scene";
import { MusicPlayer } from "@/components/player/music-player";
import { VideoFrame } from "@/components/player/video-frame";
import { useYouTubePlayer } from "@/components/player/use-youtube-player";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { PLAYLIST } from "@/lib/playlist";
import { cn } from "@/lib/utils";

const ZOOM_STEP = 0.6;
/** Camera easing (seconds to settle, roughly) for a reset, and for dragging and zooming. */
const RESET_SMOOTH_TIME = 0.45;
const DRAG_SMOOTH_TIME = 0.2;

/** Where the disc is: on the table, going into its sleeve, put away and playing, or coming back. */
type DiscPhase = "idle" | "inserting" | "playing" | "ejecting";

function IconButton({
  label,
  onClick,
  children,
  primary,
  className,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  primary?: boolean;
  className?: string;
}) {
  return (
    <Button
      variant={primary ? "default" : "ghost"}
      size="icon"
      className={cn(
        "size-9 touch-manipulation min-[360px]:size-10 sm:size-9",
        primary && "rounded-full",
        className,
      )}
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

export default function App() {
  const controlsRef = useRef<CameraControlsHandle>(null);
  const youtubeHostRef = useRef<HTMLDivElement>(null);
  /** Each press of flip bumps this, and the disc turns over. */
  const [flips, setFlips] = useState(0);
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

  const { start, stop } = player;
  const insert = useCallback(() => {
    if (phase !== "idle") return;
    // Start the music inside this tap/click, so the browser allows sound.
    start(0);
    setShowVideo(true);
    setPhase("inserting");
  }, [phase, start]);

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
      if (e.target instanceof HTMLElement && e.target.closest("[role=slider], button")) return;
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
            eject();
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
  }, [phase, player, insert, eject, reset]);

  const discIn = phase === "inserting" || phase === "playing";
  // The video only ever appears when asked for, and only while the player is out.
  const videoVisible = showVideo && phase === "playing";

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[radial-gradient(ellipse_at_center,#ffffff_0%,#eaf3ff_40%,#cfe1fb_100%)]">
      {/*
        YouTube's player is the audio source, and the app draws its own controls. It stays
        mounted (moving it would reload it); the video option only restyles it into view.
      */}
      <VideoFrame visible={videoVisible} hostRef={youtubeHostRef} onClose={toggleVideo} />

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
          />
        </div>
      </div>

      <div
        inert={phase !== "idle"}
        className={cn(
          "absolute inset-x-0 bottom-[max(1.25rem,env(safe-area-inset-bottom))] flex justify-center px-3 transition-all duration-500",
          phase === "idle" ? "opacity-100" : "pointer-events-none translate-y-4 opacity-0",
        )}
      >
        <div className="liquid-glass flex items-center gap-0.5 rounded-2xl p-1.5 min-[360px]:gap-1 min-[360px]:p-2">
          <IconButton
            label={spinning ? "Stop spinning" : "Spin disc"}
            onClick={() => setSpinning((s) => !s)}
          >
            {spinning ? <Pause /> : <Play />}
          </IconButton>
          <Slider
            aria-label="Spin speed in rpm"
            className="mx-1.5 w-16 touch-manipulation min-[360px]:mx-2 min-[360px]:w-20 min-[380px]:w-28 sm:mx-3 sm:w-40"
            min={0}
            max={500}
            step={10}
            value={[rpm]}
            onValueChange={([v]) => setRpm(v)}
          />
          <Separator orientation="vertical" className="mx-0.5 h-6! min-[360px]:mx-1" />
          {/* Phones zoom with a pinch, so these make way for flip on small screens. */}
          <IconButton label="Zoom out" className="max-sm:hidden" onClick={() => zoom(-ZOOM_STEP)}>
            <ZoomOut />
          </IconButton>
          <IconButton label="Zoom in" className="max-sm:hidden" onClick={() => zoom(ZOOM_STEP)}>
            <ZoomIn />
          </IconButton>
          <IconButton label="Flip disc" onClick={() => setFlips((n) => n + 1)}>
            <FlipVertical2 />
          </IconButton>
          <IconButton label="Reset view" onClick={reset}>
            <RotateCcw />
          </IconButton>
          <Separator orientation="vertical" className="mx-0.5 h-6! min-[360px]:mx-1" />
          <IconButton label="Insert disc and play" onClick={insert} primary>
            <Disc3 />
          </IconButton>
        </div>
      </div>
    </main>
  );
}
