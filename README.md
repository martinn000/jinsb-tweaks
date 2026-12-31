# martinn000's jinsb tweaks

A [jinsb](https://github.com/34306/jinsb) source with two tweaks ported from Theos/Cydia tweaks:

| tweak | id | what it does | original |
| --- | --- | --- | --- |
| **FreePIP** | `com.martinn000.freepip` | Un-snaps and scales the Picture-in-Picture window freely: drag it anywhere, pinch to resize without limit, long-press it to lock/unlock. | [sohsatoh/FreePIP](https://github.com/sohsatoh/FreePIP) (GPL-3.0) |
| **CameraTorch** | `com.martinn000.cameratorch` | Camera Control (the hardware button) toggles the native flashlight immediately, locked or unlocked. No delay, no activation step. | [elixss/CameraTorch](https://github.com/elixss/CameraTorch) (GPL-3.0) |

Both are GPL-3.0; see `LICENSE`. The tweak sources are in `src/tweaks/` and the generated source that jinsb reads is at the repository root.

## Use it in jinsb

1. Create a GitHub repository (for example `jinsb-tweaks`), push this folder to it, and turn on **Settings → Pages → Deploy from a branch → `main` / `(root)`**.
2. The source URL is `https://<user>.github.io/<repo>/` — with the example names, `https://martinn000.github.io/jinsb-tweaks/`. (The shorter `raw.githubusercontent.com/.../main/repo.json` also works if you do not want Pages.)
3. In jinsb open **Sources**, add that URL, then install **FreePIP** and/or **CameraTorch** from the source. Both are SpringBoard tweaks; they can be switched on/off in jinsb's Tweaks tab.

`repo.json` lists the packages; `packages/<id>-<version>.json` holds each script and its SHA-256 in `repo.json`; `icons/` and `icon.png` hold the PNGs.

### Pushing

This folder is already a git repository with one commit on `main`:

```sh
cd jinsb-tweaks
gh repo create martinn000/jinsb-tweaks --public --source . --push
```

or with plain git after creating an empty repository on GitHub:

```sh
git remote add origin https://github.com/martinn000/jinsb-tweaks.git
git push -u origin main
```

## What the ports do

### FreePIP

The original tweak hooks SpringBoard's `SBPIPContainerViewController` and `SBPIPInteractionController`. The script does the same through jinsb's `hook()`:

- `-[SBPIPContainerViewController loadView]` adds a `UILongPressGestureRecognizer` to the PiP content view (and draws the 1.5 pt border).
- `-[SBPIPContainerViewController setContentViewPadding:]` passes zero insets while unlocked; `setContentViewPadding:animationDuration:animationOptions:` drops SpringBoard's padding updates while unlocked.
- `-[SBPIPInteractionController handlePanGesture:]` / `handlePinchGesture:` apply `CGAffineTransform` translation/scaling to `targetView` while unlocked, and call the original while locked. `handleRotationGesture:` passes through while locked and does nothing while unlocked.
- A jinsb script cannot add the original's `%new -handleLongPressGesture:` method to a SpringBoard class, so the recognizer is its own target and sends itself the existing `UIGestureRecognizer -setEnabled:` action on every gesture state change. A hook on `-[UIGestureRecognizer setEnabled:]` recognises the FreePIP recognizers by identity, toggles the lock/border only when the recognizer's state is `Began` (as the original did), and lets every other gesture recognizer's `-setEnabled:` call through. This only touches UIKit's main-thread gesture machinery; no shared Foundation class is hooked.

The iOS 13 `SBPIPContainerViewController` gesture handlers are intentionally not hooked; they are gone on iOS 27, where `SBPIPInteractionController` handles the gestures.

### CameraTorch

The original app uses Terminus (kernel read/write + a SpringBoard RemoteCall) to add an observer for `SBCaptureHardwareButtonPressNotification` and an `NSTimer` chain. SpringBoard posts that notification from `-[SBCaptureHardwareButton _handleButtonDownAtTimestamp:isAccessibilityEvent:]` on every physical Camera Control press. jinsb already injects into SpringBoard on the main thread, so the port uses one direct hook:

- `-[SBCaptureHardwareButton _handleButtonDownAtTimestamp:isAccessibilityEvent:]` runs the original button handling, then toggles the native flashlight synchronously through `-[SBFlashlightActivityManager flashlightActivityElementRequestsTogglingFlashlight:]`.
- The manager is resolved through `UIApplication.appIntentsCoordinator` (`_flashlightActivityManager`), as in the original; if the coordinator is not present yet, unlocking once after a restart and pressing again resolves it.
- There is **no timer and no 0.45 s click wait**: every Camera Control press toggles immediately. No click-counter KVC or `NSProgress`/notification-center trick is involved.

No kernel exploit, RemoteCall, boot marker or activation step is needed in jinsb.

### Fixes in 1.1.0

- Removed the `NSProgress` hooks used in 1.0.0 by both tweaks. Hooking Foundation methods that SpringBoard can call from background threads could crash SpringBoard (reported as a respring when taking a screenshot). CameraTorch now hooks only the Camera Control button method and FreePIP only SpringBoard's PiP controllers and `UIGestureRecognizer`.
- CameraTorch now toggles the flashlight with no delay instead of waiting 0.45 s for a possible second click.

## Rebuilding the JSON

Edit `src/tweaks/<Tweak>/package.json`, `tweak.js` or `icon.png`, then regenerate the root files from the editable source:

```sh
python3 tools/make_source.py src -o .
```

`tools/make_source.py` is copied from [34306/jinsb](https://github.com/34306/jinsb) (`tools/make_source.py`) and does not need to be modified. Commit the regenerated `repo.json`, `packages/` and `icons/` after changing a script or version.

## Testing notes

The scripts' logic was exercised with a local mock of jinsb's script prelude (hooks, timers, SpringBoard objects) covering FreePIP's lock/unlock, pan, pinch, rotation and padding hooks, and CameraTorch's immediate-toggle press case. They have **not** been run on a device here. If a private SpringBoard selector has a different name on your iOS build, jinsb's Log tab shows the hook-installation message (`hook: ... does not exist`) or the tweak's own `FreePIP:` / `CameraTorch:` log line.

## Credits and licenses

- FreePIP by Soh Satoh — <https://github.com/sohsatoh/FreePIP>, GPL-3.0.
- CameraTorch by elixss — <https://github.com/elixss/CameraTorch>, GPL-3.0.
- jinsb by 34306 — <https://github.com/34306/jinsb> (`tools/make_source.py` and the script API).
- Ports and icons by martinn000.
