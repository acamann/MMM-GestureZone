/* MMM-GestureZone
 * MagicMirror² module — an invisible touch/click gesture zone.
 *
 * Occupies one dock-bottom slot (like a hidden button) and recognises
 * ordered sequences of contacts. Each contact is `tap`, `longPress`,
 * `swipeLeft`, `swipeRight`, `swipeUp`, `swipeDown`, or `unknown`. When a
 * configured binding's full `gesture` sequence completes, its action runs:
 *
 *   { gesture: ["tap","swipeLeft"], action: "reload" }        — reload page
 *   { gesture: ["tap","tap","longPress"], notification: "X", payload: {...} }
 *
 * Bindings are replaceable at runtime:
 *   this.sendNotification("MMM_GESTURE_ZONE_SET_BINDINGS", { bindings: [...] })
 *   this.sendNotification("MMM_GESTURE_ZONE_SET_BINDINGS", [...])   // shorthand
 *   this.sendNotification("MMM_GESTURE_ZONE_RESET")
 *
 * Indicator overlay (rendered inside the zone, no layout impact):
 *   this.sendNotification("MMM_GESTURE_ZONE_SET_INDICATOR", {
 *     visible: true, icon: "unlocked"   // or "locked"; anything else falls back
 *   })
 *
 * No node_helper. No notifications are invented unless a binding names one.
 */

Module.register("MMM-GestureZone", {
	defaults: {
		// Ordered sequence matching
		windowMs: 800, // max gap between contacts inside a sequence
		longPressMs: 600, // press-and-hold duration for `longPress`
		swipeMinDistancePx: 40, // travel needed to count as a swipe
		moveCancelPx: 12, // small wobble still counts as tap/longPress

		// Zone geometry inside the nav dock. Invisible either way.
		zoneHeightPx: 44,

		// Bindings: [{ id?, gesture: [...], notification?, payload?, action? }]
		bindings: [],

		// Reload action value for `action`. `reloadDelay` gives the user a
		// moment before the page reloads (0 reloads immediately).
		reloadDelay: 0,

		// What to send as `payload` when a binding has none.
		defaultPayload: null
	},

	getStyles () {
		return ["MMM-GestureZone.css"];
	},

	getScripts () {
		return [this.file("GestureMatcher.js")];
	},

	start () {
		const matcherLib = (typeof window !== "undefined" && window.MMMGestureZoneMatcher) ? window.MMMGestureZoneMatcher : null;
		if (!matcherLib) {
			Log.error("[MMM-GestureZone] GestureMatcher.js failed to load.");
		}
		this.matcher = matcherLib
			? matcherLib.createMatcher({
				windowMs: this.config.windowMs,
				bindings: this.config.bindings
			})
			: null;

		this._pendingTimer = null; // scheduled shorter match waiting to see if a longer match completes
		this._indicatorTimer = null;
		this._indicator = null;
		this._press = null; // active pointer contact
	},

	stop () {
		this._clearPending();
		this._clearIndicatorTimer();
		if (this._reloadTimer) {
			clearTimeout(this._reloadTimer);
			this._reloadTimer = null;
		}
	},

	// ---------------------------------------------------------------
	// Notifications
	// ---------------------------------------------------------------
	notificationReceived (notification, payload) {
		if (notification === "MMM_GESTURE_ZONE_SET_BINDINGS") {
			const bindings = Array.isArray(payload) ? payload : (payload?.bindings ?? []);
			this._setBindings(bindings, payload?.reset !== false);
			return;
		}
		if (notification === "MMM_GESTURE_ZONE_RESET") {
			this._setBindings(null, true, true); // keep current bindings, reset history
			return;
		}
		if (notification === "MMM_GESTURE_ZONE_SET_INDICATOR") {
			this._setIndicator(payload ?? {});
		}
	},

	_setBindings (bindings, reset, keepExisting) {
		if (!this.matcher) return;
		this._clearPending();
		if (keepExisting) {
			this.matcher.reset();
		} else {
			this.matcher.setBindings(bindings ?? [], { reset: reset !== false });
		}
	},

	_clearPending () {
		if (this._pendingTimer) {
			clearTimeout(this._pendingTimer);
			this._pendingTimer = null;
		}
	},

	_clearIndicatorTimer () {
		if (this._indicatorTimer) {
			clearTimeout(this._indicatorTimer);
			this._indicatorTimer = null;
		}
	},

	_setIndicator (options) {
		const visible = options.visible !== false;
		const icon = (options.icon === "locked") ? "locked" : "unlocked";
		this._applyIndicator(visible, icon);
	},

	_applyIndicator (visible, icon) {
		const el = this._indicator;
		if (!el) return;
		el.classList.toggle("is-visible", visible);
		el.classList.toggle("icon-unlocked", icon === "unlocked");
		el.classList.toggle("icon-locked", icon === "locked");
	},

	// ---------------------------------------------------------------
	// Dispatch
	// ---------------------------------------------------------------
	_dispatch (binding) {
		if (!binding) return;

		// Built-in actions
		if (binding.action === "reload" || binding.action === "refresh" || binding.reload === true) {
			const delay = Number(binding.reloadDelay ?? this.config.reloadDelay) || 0;
			if (this._reloadTimer) clearTimeout(this._reloadTimer);
			this._reloadTimer = setTimeout(() => {
				window.location.reload();
			}, Math.max(0, delay));
			return;
		}
		if (binding.action === "reset") {
			if (this.matcher) this.matcher.reset();
			this._clearPending();
			return;
		}

		if (binding.notification) {
			const payload = (binding.payload === undefined) ? this.config.defaultPayload : binding.payload;
			this.sendNotification(binding.notification, payload);
		}
	},

	// ---------------------------------------------------------------
	// Contact handling
	// ---------------------------------------------------------------
	_handleContact (type, startedAt, endedAt) {
		// `type` was classified by the caller; `startedAt`/`endedAt` are
		// event timestamps in ms. Keep this method separate for testing.
		if (!this.matcher) return;
		this._clearPending();

		const triggered = this.matcher.matchContact(type, startedAt);
		if (triggered) {
			this._dispatch(triggered);
			return;
		}

		const check = this.matcher.checkPendingTail(endedAt);
		if (check.scheduleTimer && check.binding) {
			const binding = check.binding;
			this._pendingTimer = setTimeout(() => {
				this._pendingTimer = null;
				if (this.matcher) this.matcher.commit(binding);
				this._dispatch(binding);
			}, check.waitMs ?? this.config.windowMs);
		}
	},

	// ---------------------------------------------------------------
	// DOM
	// ---------------------------------------------------------------
	getDom () {
		const zone = document.createElement("div");
		zone.className = "gesture-zone";
		zone.style.setProperty("--gesture-zone-height", `${Number(this.config.zoneHeightPx) || 44}px`);
		zone.setAttribute("aria-label", "Mirror gesture zone");
		zone.setAttribute("role", "button");

		const indicator = document.createElement("span");
		indicator.className = "gesture-zone-indicator icon-unlocked";
		indicator.setAttribute("aria-hidden", "true");
		zone.append(indicator);
		this._indicator = indicator;

		const matcherLib = (typeof window !== "undefined") ? window.MMMGestureZoneMatcher : null;
		const classify = matcherLib ? matcherLib.classifyContact : null;
		const classifyOptions = {
			longPressMs: this.config.longPressMs,
			swipeMinDistancePx: this.config.swipeMinDistancePx,
			moveCancelPx: this.config.moveCancelPx
		};

		const onPointerDown = (event) => {
			if (event.isPrimary === false) return;
			if (event.pointerType === "mouse" && event.button !== 0) return;
			// A new contact cancels any shorter match waiting to fire.
			this._clearPending();
			this._press = {
				id: event.pointerId,
				startedAt: event.timeStamp,
				startX: event.clientX,
				startY: event.clientY,
				endX: event.clientX,
				endY: event.clientY
			};
			try { zone.setPointerCapture(event.pointerId); } catch { /* capture optional */ }
		};

		const onPointerMove = (event) => {
			if (!this._press || event.pointerId !== this._press.id) return;
			this._press.endX = event.clientX;
			this._press.endY = event.clientY;
		};

		const onPointerUp = (event) => {
			if (!this._press || event.pointerId !== this._press.id) return;
			const press = this._press;
			this._press = null;
			try { zone.releasePointerCapture(event.pointerId); } catch { /* capture optional */ }

			const endedAt = event.timeStamp;
			const endX = event.clientX ?? press.endX;
			const endY = event.clientY ?? press.endY;
			const type = classify
				? classify({
					startX: press.startX,
					startY: press.startY,
					endX,
					endY,
					duration: Math.max(0, endedAt - press.startedAt)
				}, classifyOptions)
				: "unknown";

			this._handleContact(type, press.startedAt, endedAt);
		};

		const onPointerCancel = (event) => {
			if (!this._press || event.pointerId !== this._press.id) return;
			this._press = null;
			this._clearPending();
			if (this.matcher) this.matcher.reset();
		};

		zone.addEventListener("pointerdown", onPointerDown);
		zone.addEventListener("pointermove", onPointerMove);
		zone.addEventListener("pointerup", onPointerUp);
		zone.addEventListener("pointercancel", onPointerCancel);

		return zone;
	}
});
