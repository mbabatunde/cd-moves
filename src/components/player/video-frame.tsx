import { GripHorizontal, Loader2, LocateFixed, X } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Smallest the video can be made, in CSS pixels across. */
const MIN_WIDTH = 176;
/** Largest, matching the frame's default size on a big screen (52rem). */
const MAX_WIDTH = 832;
/** Space kept between the frame and the edges of the screen. */
const EDGE = 8;
/** How far one arrow-key press moves or resizes the frame. */
const KEY_STEP = 24;

/** How long the frame takes to glide back to its default place and size (ms). */
const RESTORE_TIME = 560;
/** A long, soft settle: quick to leave, slow to arrive. */
const RESTORE_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";

type Drag = "move" | "resize";

/** Lets the page put the frame back (the `C` shortcut). */
export type VideoFrameHandle = { restore: () => void };

/**
 * The glass frame the video shows in. It can be dragged by its grip and made smaller (or back
 * up to full size) from its corner, and stays on screen. Double-click the grip to put it back.
 * The host element inside is YouTube's player: it is never remounted, only restyled.
 */
export function VideoFrame({
  visible,
  veiled,
  hostRef,
  onClose,
  ref,
}: {
  visible: boolean;
  /** Keep the picture hidden (black, with a spinner), e.g. while YouTube's overlay shows. */
  veiled: boolean;
  hostRef: Ref<HTMLDivElement>;
  onClose: () => void;
  ref?: Ref<VideoFrameHandle>;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  /** Offset from the frame's default, centred place. */
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  /** Chosen width, or null for the default size. */
  const [width, setWidth] = useState<number | null>(null);
  const [dragging, setDragging] = useState<Drag | null>(null);
  const glideRef = useRef<Animation | null>(null);
  const moved = offset.x !== 0 || offset.y !== 0 || width !== null;

  /** Moves the frame by (dx, dy) from `from`, but no further than the edges of the screen. */
  const clampedOffset = useCallback(
    (from: { x: number; y: number }, rect: DOMRect, dx: number, dy: number) => {
      const left = Math.min(Math.max(rect.left + dx, EDGE), window.innerWidth - rect.width - EDGE);
      const top = Math.min(Math.max(rect.top + dy, EDGE), window.innerHeight - rect.height - EDGE);
      return { x: from.x + (left - rect.left), y: from.y + (top - rect.top) };
    },
    [],
  );

  /**
   * Resizes to `next` px wide, keeping the top-left corner where it is. The frame is centred in
   * its layer, so growing by dw shifts it left by dw/2 (and up by half the height change): the
   * offset takes that back. It never grows past the right or bottom edge of the screen.
   */
  const resizeTo = useCallback((from: { x: number; y: number }, rect: DOMRect, next: number) => {
    const max = Math.min(
      MAX_WIDTH,
      window.innerWidth - rect.left - EDGE,
      ((window.innerHeight - rect.top - EDGE) * 16) / 9,
    );
    const w = Math.min(Math.max(next, Math.min(MIN_WIDTH, max)), max);
    const dw = w - rect.width;
    setWidth(w);
    setOffset({ x: from.x + dw / 2, y: from.y + (dw * 9) / 16 / 2 });
  }, []);

  const startDrag = (kind: Drag) => (e: ReactPointerEvent) => {
    const frame = frameRef.current;
    if (!frame || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = frame.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, offset };
    setDragging(kind);

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (kind === "move") setOffset(clampedOffset(start.offset, rect, dx, dy));
      // Dragging the corner out or down makes it bigger; whichever goes further wins.
      else resizeTo(start.offset, rect, rect.width + Math.max(dx, (dy * 16) / 9));
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      setDragging(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  const onGripKey = (e: KeyboardEvent) => {
    const frame = frameRef.current;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      e.key
    ];
    if (!frame || !step) return;
    e.preventDefault();
    e.stopPropagation();
    setOffset(
      clampedOffset(offset, frame.getBoundingClientRect(), step[0] * KEY_STEP, step[1] * KEY_STEP),
    );
  };

  const onResizeKey = (e: KeyboardEvent) => {
    const frame = frameRef.current;
    const grow = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!frame || !grow) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = frame.getBoundingClientRect();
    resizeTo(offset, rect, rect.width + grow * KEY_STEP * 2);
  };

  /**
   * Back to the middle of the screen at the default size, gliding there. The frame jumps to
   * its new place and size at once, then a transform carries it there from where it was:
   * only the compositor moves it, so the video inside is not resized frame by frame.
   */
  const restore = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    // Pick up from wherever an unfinished glide had got to.
    const from = frame.getBoundingClientRect();
    glideRef.current?.cancel();
    flushSync(() => {
      setOffset({ x: 0, y: 0 });
      setWidth(null);
    });
    const to = frame.getBoundingClientRect();
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const scale = from.width / to.width;
    const still = Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(scale - 1) < 0.002;
    if (still || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    glideRef.current = frame.animate(
      [
        { transformOrigin: "0 0", transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
        { transformOrigin: "0 0", transform: "none" },
      ],
      { duration: RESTORE_TIME, easing: RESTORE_EASING },
    );
  }, []);
  useImperativeHandle(ref, () => ({ restore }), [restore]);

  // Keep it on screen when the window shrinks or the phone turns.
  useEffect(() => {
    const onResize = () => {
      const frame = frameRef.current;
      if (!frame) return;
      const rect = frame.getBoundingClientRect();
      if (width !== null && width > window.innerWidth - EDGE * 2) {
        setWidth(Math.max(MIN_WIDTH, window.innerWidth - EDGE * 2));
      }
      setOffset((o) => clampedOffset(o, rect, 0, 0));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clampedOffset, width]);

  const handle =
    "absolute z-10 grid touch-none place-items-center rounded-full bg-black/35 text-white/90 backdrop-blur-md transition-[background-color,opacity] hover:bg-black/50 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none";

  return (
    <div
      aria-hidden={!visible}
      inert={!visible}
      className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center p-4 pt-48 short:pt-3 short:pr-[max(0.75rem,env(safe-area-inset-right))] short:pb-3 short:pl-[calc(20rem+1.5rem+env(safe-area-inset-left))]"
    >
      {/* Moved here, so the show/hide animation on the frame inside is left alone. */}
      <div
        className="flex w-full justify-center"
        style={{ translate: `${offset.x}px ${offset.y}px` }}
      >
        {/*
          The frame keeps its size and place whether shown or not, so showing it is a pure
          fade, rise and settle, and hiding it is the same in reverse, a little quicker.
        */}
        <div
          ref={frameRef}
          data-visible={visible}
          style={width === null ? undefined : { width }}
          className={cn(
            "@container liquid-glass-deep relative aspect-video w-[min(92vw,52rem,calc((100dvh-16rem)*16/9))] origin-top overflow-hidden rounded-[28px] p-1.5 short:w-[min(100%,calc((100dvh-1.5rem)*16/9))]",
            "transition-[opacity,scale,translate] will-change-[opacity,scale,translate] motion-reduce:transition-opacity",
            "-translate-y-3 scale-[0.94] opacity-0 duration-300 ease-[cubic-bezier(0.4,0,1,1)] motion-reduce:translate-y-0 motion-reduce:scale-100",
            "data-[visible=true]:pointer-events-auto data-[visible=true]:translate-y-0 data-[visible=true]:scale-100 data-[visible=true]:opacity-100 data-[visible=true]:duration-700 data-[visible=true]:ease-[cubic-bezier(0.22,1,0.36,1)]",
            // The video is for watching only: the player's own controls run it. Keeping the
            // pointer off it also keeps YouTube's hover overlays (title, buttons) from showing,
            // and stops it swallowing the pointer mid-drag.
            "[&_iframe]:pointer-events-none",
            dragging === "move" && "cursor-grabbing",
            dragging === "resize" && "cursor-nwse-resize",
          )}
        >
          <div className="relative size-full overflow-hidden rounded-[22px] bg-black">
            <div
              ref={hostRef}
              className={cn(
                "size-full [&_iframe]:size-full",
                // Out quickly so the overlay is barely seen; back in gently.
                "transition-opacity duration-150 ease-out",
                veiled ? "opacity-0" : "opacity-100 duration-500",
              )}
            />
            <Loader2
              aria-hidden
              className={cn(
                "absolute inset-0 m-auto size-6 animate-spin text-white/50 transition-opacity duration-300",
                veiled ? "opacity-100" : "opacity-0",
              )}
            />
          </div>
          <button
            type="button"
            aria-label="Move video (double-click to reset)"
            title="Drag to move · double-click to reset"
            className={cn(
              handle,
              "top-2.5 left-1/2 h-7 w-14 -translate-x-1/2 cursor-grab @max-[16rem]:top-2 @max-[16rem]:h-6 @max-[16rem]:w-10",
            )}
            onPointerDown={startDrag("move")}
            onDoubleClick={restore}
            onKeyDown={onGripKey}
          >
            <GripHorizontal className="size-4" />
          </button>
          <button
            type="button"
            aria-label="Reset video size and position"
            title="Back to the middle, full size (C)"
            tabIndex={moved ? 0 : -1}
            aria-hidden={!moved}
            className={cn(
              handle,
              "top-2.5 left-2.5 size-8 @max-[16rem]:top-2 @max-[16rem]:left-2 @max-[16rem]:size-6",
              !moved && "pointer-events-none opacity-0",
            )}
            onClick={restore}
          >
            <LocateFixed className="size-4 @max-[16rem]:size-3.5" />
          </button>
          <Button
            variant="ghost"
            size="icon"
            className="absolute top-2.5 right-2.5 z-10 size-8 rounded-full @max-[16rem]:top-2 @max-[16rem]:right-2 @max-[16rem]:size-6 @max-[16rem]:[&_svg]:size-3.5 bg-black/35 text-white backdrop-blur-md hover:bg-black/50 hover:text-white"
            aria-label="Hide video"
            onClick={onClose}
          >
            <X />
          </Button>
          <button
            type="button"
            aria-label="Resize video"
            title="Drag to resize"
            className={cn(
              handle,
              "right-2 bottom-2 size-7 cursor-nwse-resize @max-[16rem]:right-1.5 @max-[16rem]:bottom-1.5 @max-[16rem]:size-6",
            )}
            onPointerDown={startDrag("resize")}
            onDoubleClick={restore}
            onKeyDown={onResizeKey}
          >
            <svg viewBox="0 0 16 16" className="size-3.5" fill="none" aria-hidden>
              <path
                d="M14 6 6 14M14 10.5 10.5 14"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
