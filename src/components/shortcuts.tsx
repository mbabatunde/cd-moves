import { useId } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** A key cap, for tooltips and the shortcuts list. */
export function Kbd({ children, className }: { children: string; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-grid h-5 min-w-5 place-items-center rounded-md border px-1.5 font-sans text-[10px] font-medium",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

type Shortcut = { keys: string[]; action: string };

const GROUPS: { title: string; items: Shortcut[] }[] = [
  {
    title: "Disc on the table",
    items: [
      { keys: ["Space"], action: "Spin or stop the disc" },
      { keys: ["Enter", "I"], action: "Insert the disc and play" },
      { keys: ["F"], action: "Flip the disc over" },
      { keys: ["R"], action: "Reset the view" },
      { keys: ["+", "−"], action: "Zoom in / out" },
    ],
  },
  {
    title: "While playing",
    items: [
      { keys: ["Space"], action: "Play / pause" },
      { keys: ["→", "←"], action: "Next / previous track" },
      { keys: ["L"], action: "Show or hide the track list" },
      { keys: ["V"], action: "Show or hide the video" },
      { keys: ["C"], action: "Put the video back in the middle, full size" },
      { keys: ["E", "Esc"], action: "Eject the disc" },
    ],
  },
  {
    title: "Anytime",
    items: [{ keys: ["?"], action: "Show these shortcuts" }],
  },
];

/** The list of keyboard shortcuts, in a glass panel. */
export function ShortcutsDialog({
  open,
  onOpenChange,
  letterKeys,
  onLetterKeysChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Whether the single-key shortcuts (letters and ?) are on. */
  letterKeys: boolean;
  onLetterKeysChange: (on: boolean) => void;
}) {
  const switchId = useId();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="liquid-glass-deep rounded-[28px] bg-white/80">
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <DialogDescription className="mt-0.5">
          {letterKeys
            ? "Press ? to open this again."
            : "Single-key shortcuts are off: open this again from the keyboard button."}
        </DialogDescription>
        <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-white/60 px-3 py-2.5 text-xs text-neutral-800">
          <label htmlFor={switchId}>
            Single-key shortcuts
            <span className="block text-[11px] text-neutral-600">
              Letters and ?. Turn off if you use speech input.
            </span>
          </label>
          <Switch id={switchId} checked={letterKeys} onCheckedChange={onLetterKeysChange} />
        </div>
        <div className="mt-4 space-y-4">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="mb-1.5 text-[11px] font-medium tracking-wide text-neutral-500 uppercase">
                {group.title}
              </h3>
              <ul className="space-y-1">
                {group.items.map((item) => (
                  <li
                    key={item.action}
                    className="flex items-center justify-between gap-3 text-xs text-neutral-800"
                  >
                    <span>{item.action}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {item.keys.map((key) => (
                        <Kbd
                          key={key}
                          className="border-neutral-300 bg-white/70 text-neutral-700 shadow-[0_1px_0_rgb(0_0_0/0.08)]"
                        >
                          {key}
                        </Kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
