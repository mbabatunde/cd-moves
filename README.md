# Compact Disc

A single, true-to-scale compact disc spinning in the middle of the screen, with a mirror finish and the
rainbow diffraction you see on a real CD.

## Stack

React 19 · Vite · TypeScript · three.js · @react-three/fiber · @react-three/drei · Tailwind CSS v4 ·
shadcn/ui (Radix primitives) · oxlint · oxfmt

## Scripts

| Command                | What it does                         |
| ---------------------- | ------------------------------------ |
| `npm run dev`          | Start the dev server                 |
| `npm run build`        | Type-check and build for production  |
| `npm run lint`         | Lint with oxlint                     |
| `npm run format`       | Format with oxfmt                    |
| `npm run format:check` | Check formatting without writing     |
| `npm run check`        | Formatting, lint and types in one go |

## Controls

The page has no text: only icon controls (play/pause, speed, zoom out, zoom in, flip, reset). On
phones the zoom buttons are left out, since pinching zooms.

| Input                         | Action                                             |
| ----------------------------- | -------------------------------------------------- |
| Drag                          | Orbit around the disc                              |
| Scroll / pinch / `+` `-`      | Zoom (towards the cursor)                          |
| Right-drag / two-finger drag  | Pan                                                |
| `Space`                       | Start / stop spinning                              |
| Speed slider                  | 0–500 rpm (CD drives run at about 200–500)         |
| `F`                           | Flip the disc over                                 |
| `R`                           | Reset: stop, logo side out, logo at the bottom     |
| Tilt phone / tablet           | Turns the reflected studio (gyroscope)             |
| Move pointer / browser window | Turns the reflected studio on laptops and desktops |

On iOS the gyroscope needs permission, which Safari asks for on the first tap.

## Playing music

Tap the disc, swipe it up (touch screens), or press the disc button at the end of the toolbar to
put it away. A paper sleeve comes down, the disc slides into it, and the sleeve carries it off the
top of the screen. A swiped disc follows your finger and keeps its speed when let go; a short,
slow swipe springs back. Then a glass player drops in near the top with the title, artist,
elapsed time and runtime. The music starts once the player is in view. Eject reverses the
sequence and remembers the track and time (between visits too), so the next insert carries on
where it left off.

The disc loads with its printed Compact Disc side towards you. It goes into the sleeve with
whichever side you are looking at, without turning round, and comes back out with that same side
facing you.

The list button on the player shows every track; tap one to play it. YouTube puts its title and
links over the picture for a few seconds whenever a video starts or resumes; the frame stays black
(with a spinner) through that and fades the picture in after. On insert the track starts muted
and at quarter speed while the disc goes in, so most of that wait is over by the time the video
appears; the sound comes on once the player shows. The video shows in the middle of
the screen each time the disc goes in; the screen button hides it or brings it back. Drag its grip
to move it, drag its corner to make it smaller, and tap the target button in its top-left corner (or press `C`, or double-click the grip) to put it back in the middle at full size. The playlist
lives in `src/lib/playlist.ts`; titles and artists were taken from the YouTube listings.

| Input (while playing) | Action                                                   |
| --------------------- | -------------------------------------------------------- |
| Play / pause, `Space` | Toggle playback                                          |
| Next, `→`             | Skip to the next track (the last one wraps to the first) |
| Previous, `←`         | Restart the track, or go back one if under 3 s in        |
| Seek bar              | Jump within the track                                    |
| Eject, `E`, `Esc`     | Stop the music and bring the disc back out               |
| List button, `L`      | Show or hide the track list                              |
| Video button, `V`     | Show or hide the video                                   |
| Target button, `C`    | Put the video back in the middle, full size              |
| `?`                   | Show all keyboard shortcuts                              |

The shortcuts panel has a switch to turn off the single-key shortcuts (letters and `?`), for
people using speech input; Space, Enter, the arrows and Esc keep working, and the keyboard button
on the toolbar still opens the panel. Screen readers hear when the disc goes in or comes out and
which track is playing, and focus moves to the player when it appears and back to the insert
button when the disc returns.

Audio comes from a hidden YouTube IFrame player (`use-youtube-player.ts`), so the page needs a
network connection. Tracks that YouTube refuses to embed are skipped. Mobile browsers only allow
sound after a tap, which is why playback starts inside the insert tap.

## How it works

- `src/components/cd/compact-disc.tsx`: the disc, built procedurally (no Blender model needed): a lathed
  clear polycarbonate body with moulded stacking rings, a frosted clamping area, the warm metallised mirror
  band (dark), the clear hub's moulded rings, a thin dark rim, and the data layer seen from both faces.
- `src/components/cd/logo-decal.ts`: the Compact Disc logo (`src/assets/compact-disc-logo.png`), printed in
  white ink with a soft dark edge, on the back (label) side only. The PNG is turned into a crisp, upscaled ink mask at load time and
  shares the spin motion blur.
  Spin speed eases up and down like a drive motor.
- `src/components/cd/diffraction-material.ts`: extends `MeshPhysicalMaterial` with diffraction from the
  environment map. For each wavelength, the 1.6 µm track pitch reflects light towards the viewer from a
  direction shifted radially by n·λ/d, so the rainbows come from what the disc actually reflects. A dark
  base mirror and a saturation boost give the deep, full-face rainbow of a photographed disc. On top, a
  "key light" term gives the classic product-shot pattern (white top and bottom, colour fans on the
  diagonals, dark sides): it evaluates the grating equation for one broad light, seen as if through a long
  lens so the pattern is symmetric. The light lives in the environment, so device tilt and orbiting move
  it. Both ends of the spectrum are trimmed (`uDiffViolet` and a red fade) to keep purple down.
- Note: in three r187, `material.envMapIntensity` is ignored when lighting comes from `scene.environment`;
  tune the base colour or the rainbow's `uDiffIntensity` instead.
- `src/components/cd/reflection-tilt.tsx`: rotates the scene environment from the device gyroscope, or from
  the pointer and browser-window position when there is no gyroscope.
- `src/components/cd/cd-scene.tsx`: the canvas, a white photo studio made from `Lightformer`s (no HDRI
  download) and `CameraControls`.
- `src/components/cd/textures.ts`: colour, roughness and glint maps sharing one layout of wear: two
  fingerprints, scratches and dust. They are what makes the spin visible: the mirror itself is symmetric and
  its rainbows come from the room, so they stay put while the disc turns.
- Spin motion blur: the data layer's textures are averaged over the arc the disc turns in one frame
  (jittered per pixel), so fast spins smear like a real disc instead of strobing.
- `src/lib/device.ts`: phones and tablets get fewer shader samples and a smaller environment map. The
  camera distance is fitted to the viewport (portrait or landscape, clear of the toolbar) and becomes
  what "reset view" returns to.
