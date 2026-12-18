import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { Track } from "@/lib/playlist";

declare global {
  interface Window {
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<typeof YT> | null = null;

/** Loads the YouTube IFrame Player API once. */
function loadYouTubeApi(): Promise<typeof YT> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiPromise ??= new Promise((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    document.head.appendChild(script);
  });
  return apiPromise;
}

export type PlayerStatus = "idle" | "loading" | "playing" | "paused";

type ResumePoint = { index: number; time: number };
const RESUME_KEY = "cd:resume";

/** The track and time of the last eject, kept between visits. */
function readResumePoint(count: number): ResumePoint {
  try {
    const saved = JSON.parse(localStorage.getItem(RESUME_KEY) ?? "null") as ResumePoint | null;
    if (
      saved &&
      Number.isInteger(saved.index) &&
      saved.index >= 0 &&
      saved.index < count &&
      Number.isFinite(saved.time) &&
      saved.time >= 0
    ) {
      return saved;
    }
  } catch {
    // Unreadable: start from the top.
  }
  return { index: 0, time: 0 };
}

function saveResumePoint(point: ResumePoint) {
  try {
    localStorage.setItem(RESUME_KEY, JSON.stringify(point));
  } catch {
    // Storage full or blocked: the resume point still holds for this visit.
  }
}

/**
 * While held, the track creeps along muted at this rate, so YouTube's start-up overlay times
 * out during the insert without much of the song going by, and starts this many seconds
 * early so it is about where it should be on release. No seek is needed then: a seek would
 * bring the overlay back.
 */
const HELD_RATE = 0.25;
const HELD_LEAD = 0.5;
/** Going "back" within this many seconds of a track's start goes to the previous track. */
const RESTART_THRESHOLD = 3;

/**
 * Drives one YouTube player as an audio source for the playlist. The player itself
 * is mounted into `hostRef` and kept out of sight; the app draws its own controls.
 */
export function useYouTubePlayer(hostRef: RefObject<HTMLDivElement | null>, tracks: Track[]) {
  const playerRef = useRef<YT.Player | null>(null);
  const readyRef = useRef(false);
  /** Where the disc was last ejected (read once): the first insert carries on from here. */
  const [initial] = useState(() => readResumePoint(tracks.length));
  const indexRef = useRef(initial.index);
  const pendingStart = useRef<{ index: number; at: number } | null>(null);
  const failures = useRef(0);
  /**
   * Held: the track is started (muted) inside the user's tap, so the browser allows sound,
   * then paused at 0:00 until `release` lets it play for real.
   */
  const holdRef = useRef(false);
  /** Whether the video is under way, so a seek's buffering is not taken for a fresh start. */
  const underway = useRef(false);
  /** Where the disc was ejected: the next insert carries on from here. */
  const resumeRef = useRef<ResumePoint>(initial);

  const [index, setIndex] = useState(initial.index);
  const [status, setStatus] = useState<PlayerStatus>("idle");
  const [currentTime, setCurrentTime] = useState(initial.time);
  /** Counts each time a video actually starts (or resumes) playing. */
  const [playId, setPlayId] = useState(0);
  const [duration, setDuration] = useState(0);

  /** The track and time already loaded, ready for the next insert to just press play. */
  const cued = useRef<{ index: number; at: number } | null>(null);
  /** Starting the cued track silently, to pause it as soon as it plays (see `prepare`). */
  const priming = useRef(false);

  const load = useCallback(
    (i: number, at = 0) => {
      cued.current = null;
      priming.current = false;
      const next = ((i % tracks.length) + tracks.length) % tracks.length;
      indexRef.current = next;
      setIndex(next);
      setCurrentTime(at);
      setDuration(0);
      setStatus("loading");
      const player = playerRef.current;
      if (player && readyRef.current) {
        player.loadVideoById({ videoId: tracks[next].id, startSeconds: at });
      } else {
        pendingStart.current = { index: next, at };
      }
    },
    [tracks],
  );

  /**
   * Gets the track the next insert starts from ready while the disc sits on the table.
   * Loading and starting a video is heavy work for YouTube's script, which shares the page's
   * main thread on phones: done in the tap, it stutters the insert animation. So it is
   * loaded now, started silently and paused the moment it plays, leaving the stream set up;
   * the tap only has to resume it.
   */
  const prepare = useCallback(() => {
    const player = playerRef.current;
    if (!player || !readyRef.current || holdRef.current) return;
    const { index: i, time } = resumeRef.current;
    const at = Math.max(0, time - HELD_LEAD);
    if (cued.current?.index === i && cued.current.at === at) return;
    player.mute();
    priming.current = true;
    player.loadVideoById({ videoId: tracks[i].id, startSeconds: at });
    cued.current = { index: i, at };
  }, [tracks]);

  useEffect(() => {
    let cancelled = false;
    const host = hostRef.current;
    if (!host) return;
    const mount = document.createElement("div");
    host.appendChild(mount);

    void loadYouTubeApi().then((api) => {
      if (cancelled) return;
      playerRef.current = new api.Player(mount, {
        width: 200,
        height: 200,
        playerVars: {
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          playsinline: 1,
          rel: 0,
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            readyRef.current = true;
            const pending = pendingStart.current;
            if (pending !== null) {
              if (holdRef.current) playerRef.current?.mute();
              playerRef.current?.loadVideoById({
                videoId: tracks[pending.index].id,
                startSeconds: pending.at,
              });
              pendingStart.current = null;
            } else {
              prepare();
            }
          },
          onStateChange: (e) => {
            const player = e.target;
            const fresh = e.data === api.PlayerState.PLAYING && !underway.current;
            if (e.data === api.PlayerState.PLAYING) underway.current = true;
            else if (e.data !== api.PlayerState.BUFFERING) underway.current = false;
            switch (e.data) {
              case api.PlayerState.PLAYING:
                if (priming.current) {
                  // Set up for the next insert: wait here, silent, for the tap.
                  priming.current = false;
                  player.pauseVideo();
                  break;
                }
                // A fresh start (not a recovery from buffering or a seek) brings up YouTube's
                // title overlay for a few seconds: `playId` lets the page time it.
                if (fresh) setPlayId((n) => n + 1);
                failures.current = 0;
                setDuration(player.getDuration());
                if (holdRef.current) {
                  player.mute();
                  player.setPlaybackRate(HELD_RATE);
                } else setStatus("playing");
                break;
              case api.PlayerState.PAUSED:
              case api.PlayerState.CUED:
                // Cued ahead for the next insert: still idle until then.
                if (!holdRef.current) setStatus((s) => (s === "idle" ? s : "paused"));
                break;
              case api.PlayerState.BUFFERING:
                setStatus((s) => (s === "paused" || s === "idle" ? s : "loading"));
                break;
              case api.PlayerState.ENDED:
                load(indexRef.current + 1);
                break;
            }
          },
          // Some videos refuse to be embedded: skip them, but stop if nothing will play.
          onError: () => {
            failures.current += 1;
            if (failures.current < tracks.length) load(indexRef.current + 1);
            else setStatus("paused");
          },
        },
      });
    });

    return () => {
      cancelled = true;
      readyRef.current = false;
      playerRef.current?.destroy();
      playerRef.current = null;
      mount.remove();
    };
  }, [hostRef, tracks, load, prepare]);

  // Track the playhead while playing.
  useEffect(() => {
    if (status !== "playing") return;
    const timer = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;
      setCurrentTime(player.getCurrentTime());
      setDuration(player.getDuration());
    }, 250);
    return () => window.clearInterval(timer);
  }, [status]);

  const play = useCallback(() => {
    playerRef.current?.playVideo();
    setStatus("playing");
  }, []);
  const pause = useCallback(() => {
    playerRef.current?.pauseVideo();
    setStatus("paused");
  }, []);
  const toggle = useCallback(() => {
    if (status === "playing" || status === "loading") pause();
    else play();
  }, [status, play, pause]);
  const next = useCallback(() => load(indexRef.current + 1), [load]);
  /** Back to the start of this track, or to the previous track if already near the start. */
  const previous = useCallback(() => {
    const player = playerRef.current;
    if (player && player.getCurrentTime() > RESTART_THRESHOLD) {
      player.seekTo(0, true);
      setCurrentTime(0);
    } else {
      load(indexRef.current - 1);
    }
  }, [load]);
  const seek = useCallback((seconds: number) => {
    playerRef.current?.seekTo(seconds, true);
    setCurrentTime(seconds);
  }, []);
  /**
   * Starts the track the disc was ejected on, at the point it was ejected (the first track
   * the first time), without letting it be heard: call inside the user's tap, then
   * `release` when the music should begin.
   */
  const startHeld = useCallback(() => {
    const { index: i, time } = resumeRef.current;
    const at = Math.max(0, time - HELD_LEAD);
    holdRef.current = true;
    const player = playerRef.current;
    if (player && readyRef.current && cued.current?.index === i && cued.current.at === at) {
      // Already set up: just press play, which is all the tap needs to allow sound later.
      cued.current = null;
      priming.current = false;
      indexRef.current = i;
      setIndex(i);
      setCurrentTime(at);
      setDuration(0);
      setStatus("loading");
      player.mute();
      player.setPlaybackRate(HELD_RATE);
      player.playVideo();
      return;
    }
    setStatus("loading");
    if (readyRef.current) player?.mute();
    load(i, at);
  }, [load]);
  /** Lets a held track play, from where it is waiting. */
  const release = useCallback(() => {
    if (!holdRef.current) return;
    holdRef.current = false;
    const player = playerRef.current;
    if (!player || !readyRef.current) return;
    player.setPlaybackRate(1);
    player.unMute();
    player.playVideo();
    // Already playing silently, so no new state will be reported.
    if (underway.current) setStatus("playing");
  }, []);
  /** Stops for an eject, remembering the track and time so the next insert carries on. */
  const stop = useCallback(() => {
    const player = playerRef.current;
    // Still waiting to start: keep the old resume point rather than the 0:00 it waits at.
    if (!holdRef.current && player && readyRef.current) {
      const point = { index: indexRef.current, time: Math.max(0, player.getCurrentTime() || 0) };
      resumeRef.current = point;
      saveResumePoint(point);
    }
    holdRef.current = false;
    priming.current = false;
    pendingStart.current = null;
    if (player && readyRef.current) {
      player.pauseVideo();
      player.setPlaybackRate(1);
      player.unMute();
    }
    setStatus("idle");
  }, []);

  return {
    track: tracks[index],
    index,
    status,
    playId,
    currentTime,
    duration,
    start: load,
    startHeld,
    prepare,
    release,
    play,
    pause,
    toggle,
    next,
    previous,
    seek,
    stop,
  };
}

export type YouTubePlayerControls = ReturnType<typeof useYouTubePlayer>;
