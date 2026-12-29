# MMM-GestureZone

An invisible MagicMirror² gesture zone. Replaces simple refresh buttons with
configurable ordered contact sequences, while staying invisible at rest.

## Requirements

MagicMirror². No `node_helper`, no external requests.

## Contacts

- `tap`
- `longPress`
- `swipeLeft`
- `swipeRight`
- `swipeUp`
- `swipeDown`
- `unknown` (breaks sequences)

## Configuration

```js
{
  module: "MMM-GestureZone",
  position: "top_right",
  config: {
    windowMs: 800,
    longPressMs: 600,
    swipeMinDistancePx: 40,
    moveCancelPx: 12,
    zoneHeightPx: 44,
    reloadDelay: 0,
    bindings: [
      { id: "refresh", gesture: ["tap", "swipeLeft"], action: "reload" },
      { id: "parentModeOn", gesture: ["tap", "tap", "longPress"], notification: "PARENT_MODE_ON" }
    ]
  }
}
```

### Bindings

`{ id?, gesture: [contact, ...], notification?, payload?, action? }`

- `notification`: MagicMirror notification to send when `gesture` completes.
- `payload`: notification payload (defaults to `null`).
- `action: "reload"` (alias `"refresh"`, or `reload: true`): call
  `location.reload()` after `reloadDelay` (`reloadDelay` on a binding overrides
  module-level `reloadDelay`). `reloadDelay` defaults to `0`.
- `action: "reset"`: clear matcher history.

Matching is ordered and contiguous. `windowMs` is the maximum gap between
contacts; an individual binding may override it with its own `windowMs`
(e.g. a five-tap gesture at human pace), which also widens how long a
shorter prefix match is held for that binding. Longest match wins. Conditional matching holds a shorter match
briefly when a longer binding shares it as a prefix; any further contact
cancels it. In particular `[tap]` + `[tap,swipeLeft]` disambiguates single
tap from tap-then-swipe-left.

### Runtime reconfiguration

```js
this.sendNotification("MMM_GESTURE_ZONE_SET_BINDINGS", { bindings, reset: true });
this.sendNotification("MMM_GESTURE_ZONE_SET_BINDINGS", bindings); // shorthand
this.sendNotification("MMM_GESTURE_ZONE_RESET");
```

### Indicator

```js
this.sendNotification("MMM_GESTURE_ZONE_SET_INDICATOR", { visible: true, icon: "unlocked" });
this.sendNotification("MMM_GESTURE_ZONE_SET_INDICATOR", { visible: true, icon: "locked" });
this.sendNotification("MMM_GESTURE_ZONE_SET_INDICATOR", { visible: false });
```

Icons `unlocked` / `locked`, rendered with `lock_open.svg` / `lock_closed.svg`.
Visibility transitions by opacity. The zone remains invisible at rest; only the
indicator inside it can appear.

## MMM-pages

Keep `MMM-GestureZone` in `fixed`. It renders in the bottom `top_right` dock
slot (`margin-top: auto`); registered after `MMM-updates-icon`, give anything
rendered below it `margin-top: 0`.

## Files

- `MMM-GestureZone.js`
- `MMM-GestureZone.css`
- `GestureMatcher.js` (pure matcher + contact classifier)
- `lock_open.svg`, `lock_closed.svg`
