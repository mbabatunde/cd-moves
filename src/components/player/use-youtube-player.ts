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

/** Going "back" within this many seconds of a track's start goes to the previous track. */
const RESTART_THRESHOLD = 3;

/**
 * Drives one YouTube player as an audio source for the playlist. The player itself
 * is mounted into `hostRef` and kept out of sight; the app draws its own controls.
 */
export function useYouTubePlayer(hostRef: RefObject<HTMLDivElement | null>, tracks: Track[]) {
  const playerRef = useRef<YT.Player | null>(null);
  const readyRef = useRef(false);
  const indexRef = useRef(0);
  const pendingStart = useRef<number | null>(null);
  const failures = useRef(0);

  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState<PlayerStatus>("idle");
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const load = useCallback(
    (i: number) => {
      const next = ((i % tracks.length) + tracks.length) % tracks.length;
      indexRef.current = next;
      setIndex(next);
      setCurrentTime(0);
      setDuration(0);
      setStatus("loading");
      const player = playerRef.current;
      if (player && readyRef.current) player.loadVideoById(tracks[next].id);
      else pendingStart.current = next;
    },
    [tracks],
  );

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
            if (pendingStart.current !== null) {
              playerRef.current?.loadVideoById(tracks[pendingStart.current].id);
              pendingStart.current = null;
            }
          },
          onStateChange: (e) => {
            const player = e.target;
            switch (e.data) {
              case api.PlayerState.PLAYING:
                failures.current = 0;
                setStatus("playing");
                setDuration(player.getDuration());
                break;
              case api.PlayerState.PAUSED:
              case api.PlayerState.CUED:
                setStatus("paused");
                break;
              case api.PlayerState.BUFFERING:
                setStatus((s) => (s === "paused" ? s : "loading"));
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
  }, [hostRef, tracks, load]);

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
  const stop = useCallback(() => {
    pendingStart.current = null;
    playerRef.current?.stopVideo();
    setStatus("idle");
    setCurrentTime(0);
  }, []);

  return {
    track: tracks[index],
    index,
    status,
    currentTime,
    duration,
    start: load,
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
