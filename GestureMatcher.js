/* GestureMatcher
 *
 * Pure sequence matcher for MMM-GestureZone. No DOM, no MagicMirror.
 *
 * Contacts are short tokens emitted one per completed press-and-release:
 *
 *   tap        quick press + release, no significant movement
 *   longPress  press held at least `longPressMs`, released, no significant movement
 *   swipeLeft  press released after moving left past the swipe threshold
 *   swipeRight press released after moving right past the swipe threshold
 *   swipeUp    press released after moving up past the swipe threshold
 *   swipeDown  press released after moving down past the swipe threshold
 *   unknown    press released in a way that matches nothing (breaks a sequence)
 *
 * Bindings are `{ id?, gesture: [token, token, ...], ...rest }`. `gesture`
 * (alias `sequence`) lists contacts in order. A binding matches when its full
 * sequence appears contiguously at the end of recent contact history, with
 * no gap longer than `windowMs` between consecutive contacts. Contacts older
 * than `windowMs` relative to the latest contact are discarded.
 *
 * Conditional (prefix) matching: when a shorter match at the tail could
 * still grow into a longer binding whose `gesture` has the shorter one as a
 * prefix, the shorter match is NOT reported immediately. `checkPendingTail`
 * then reports `scheduleTimer`, so the caller can fire the shorter match
 * after `waitMs` if no further contact arrives. Any further contact cancels
 * it; `matchContact` re-evaluates, and the longer match wins if it
 * completed. When both match, only the longest match fires. `reset()`
 * cancels everything.
 */
(function (root, factory) {
	if (typeof module === "object" && module.exports) {
		module.exports = factory();
	} else {
		root.MMMGestureZoneMatcher = factory();
	}
}(typeof self !== "undefined" ? self : this, () => {

	const TAP = "tap";
	const LONG_PRESS = "longPress";
	const SWIPE_LEFT = "swipeLeft";
	const SWIPE_RIGHT = "swipeRight";
	const SWIPE_UP = "swipeUp";
	const SWIPE_DOWN = "swipeDown";
	const UNKNOWN = "unknown";

	const CONTACTS = [TAP, LONG_PRESS, SWIPE_LEFT, SWIPE_RIGHT, SWIPE_UP, SWIPE_DOWN, UNKNOWN];

	/**
	 * Classify one completed press-and-release.
	 * @param {object} contact
	 * @param {number} contact.startX press-down x
	 * @param {number} contact.startY press-down y
	 * @param {number} contact.endX release x
	 * @param {number} contact.endY release y
	 * @param {number} contact.duration press duration in ms
	 * @param {object} [options]
	 * @param {number} [options.longPressMs=600]
	 * @param {number} [options.swipeMinDistancePx=40]
	 * @param {number} [options.moveCancelPx=12]
	 * @returns {string} contact token
	 */
	function classifyContact (contact, options = {}) {
		const longPressMs = options.longPressMs ?? 600;
		const swipeMinDistancePx = options.swipeMinDistancePx ?? 40;
		const moveCancelPx = options.moveCancelPx ?? 12;

		const startX = Number(contact.startX) || 0;
		const startY = Number(contact.startY) || 0;
		const endX = Number(contact.endX) || 0;
		const endY = Number(contact.endY) || 0;
		const duration = Math.max(0, Number(contact.duration) || 0);

		const dx = endX - startX;
		const dy = endY - startY;
		const absDx = Math.abs(dx);
		const absDy = Math.abs(dy);
		const displacement = Math.hypot(dx, dy);

		// A press released past the swipe threshold is a swipe, not a tap
		// or long press. The dominant axis wins.
		if (absDx >= swipeMinDistancePx || absDy >= swipeMinDistancePx) {
			if (absDx >= absDy) return dx < 0 ? SWIPE_LEFT : SWIPE_RIGHT;
			return dy < 0 ? SWIPE_UP : SWIPE_DOWN;
		}

		// Small wobble doesn't stop a tap or long press; anything bigger
		// that wasn't a swipe breaks the sequence.
		if (displacement > moveCancelPx) return UNKNOWN;

		if (duration >= longPressMs) return LONG_PRESS;
		return TAP;
	}

	/**
	 * Ordered matcher over a rolling contact history.
	 * @param {object} [options]
	 * @param {number} [options.windowMs=800] max gap between consecutive contacts
	 * @param {Array} [options.bindings=[]]
	 */
	function createMatcher (options = {}) {
		let windowMs = Number(options.windowMs ?? 800);
		if (!Number.isFinite(windowMs) || windowMs <= 0) windowMs = 800;

		let bindings = [];
		let history = []; // [{ type, at }] contact-start timestamps, oldest first

		function normalizeBinding (binding, index) {
			const rawGesture = Array.isArray(binding.gesture) ? binding.gesture : (Array.isArray(binding.sequence) ? binding.sequence : []);
			const gesture = rawGesture.map((token) => String(token));
			const id = binding.id ?? `binding-${index}`;
			const rest = { ...binding };
			delete rest.gesture;
			delete rest.sequence;
			delete rest.id;
			return { id, ...rest, gesture };
		}

		function setBindings (newBindings = [], { reset = true } = {}) {
			bindings = (Array.isArray(newBindings) ? newBindings : [])
				.map((binding, index) => normalizeBinding(binding, index))
				.filter((binding) => binding.gesture.length > 0);
			if (reset) history = [];
		}

		if (options.bindings) setBindings(options.bindings, { reset: false });

		function reset () {
			history = [];
		}

		function setWindowMs (value) {
			const parsed = Number(value);
			if (Number.isFinite(parsed) && parsed > 0) windowMs = parsed;
		}

		/** A binding's own windowMs when valid, else the matcher-wide one. */
		function effectiveWindow (binding) {
			const parsed = Number(binding?.windowMs);
			return Number.isFinite(parsed) && parsed > 0 ? parsed : windowMs;
		}

		/** Widest window any binding needs; history must retain that much. */
		function maxWindowMs () {
			return bindings.reduce((max, binding) => Math.max(max, effectiveWindow(binding)), windowMs);
		}

		/** Does `longer` start with every token of `shorter` (and outlength it)? */
		function sharesPrefix (longer, shorter) {
			if (longer.length <= shorter.length) return false;
			for (let i = 0; i < shorter.length; i++) {
				if (longer[i] !== shorter[i]) return false;
			}
			return true;
		}

		/** Check consecutive-gap timing inside entries[start..end]. */
		function timingOk (entries, start, end, win = windowMs) {
			for (let i = start + 1; i <= end; i++) {
				const gap = entries[i].at - entries[i - 1].at;
				if (gap < 0 || gap > win) return false;
			}
			return true;
		}

		/**
		 * Full match of `sequence` at the tail.
		 * @returns {{matchStart:number}|null}
		 */
		function lastKMatch (sequence, entries, win = windowMs) {
			const k = sequence.length;
			if (k === 0 || entries.length < k) return null;
			const matchStart = entries.length - k;
			for (let i = 0; i < k; i++) {
				if (entries[matchStart + i].type !== sequence[i]) return null;
			}
			if (!timingOk(entries, matchStart, matchStart + k - 1, win)) return null;
			return { matchStart };
		}

		/** Does any strictly longer binding have `sequence` as a prefix? */
		function hasLongerMatchSharingPrefix (sequence) {
			return bindings.some((binding) => sharesPrefix(binding.gesture, sequence));
		}

		/** Every full match at the current tail. */
		function matchingAtTail () {
			const matching = [];
			for (const binding of bindings) {
				const match = lastKMatch(binding.gesture, history, effectiveWindow(binding));
				if (match) matching.push({ binding, matchStart: match.matchStart });
			}
			return matching;
		}

		/**
		 * Feed one contact.
		 * @param {string} type contact token
		 * @param {number} at contact start timestamp in ms
		 * @returns {object|null} triggered binding or null
		 */
		function matchContact (type, at) {
			const contactType = CONTACTS.includes(type) ? type : UNKNOWN;
			const contactAt = Number(at) || 0;

			history.push({ type: contactType, at: contactAt });
			history.sort((a, b) => a.at - b.at);

			// Trim only contacts before a broken consecutive gap in the
			// contiguous run ending at this contact. The window bounds gaps
			// BETWEEN contacts, not total match duration; retention uses the
			// widest per-binding window so slow sequences stay matchable.
			const trimWindow = maxWindowMs();
			let keepFrom = history.length - 1;
			for (let i = history.length - 2; i >= 0; i--) {
				const gap = history[i + 1].at - history[i].at;
				if (gap < 0 || gap > trimWindow) break;
				keepFrom = i;
			}
			history = history.slice(keepFrom);

			if (contactType === UNKNOWN) {
				history = []; // an unknown contact breaks any sequence in progress
				return null;
			}

			const matching = matchingAtTail();
			if (matching.length === 0) return null;

			// Longest match at the tail wins.
			let best = matching[0];
			for (const candidate of matching) {
				if (candidate.binding.gesture.length > best.binding.gesture.length) best = candidate;
			}

			const hasLongerMatch = matching.some((candidate) => candidate.binding.gesture.length > best.binding.gesture.length);
			if (!hasLongerMatch && hasLongerMatchSharingPrefix(best.binding.gesture)) {
				return null; // defer shorter match; checkPendingTail schedules it
			}

			// Conditional matching above can only see longer matches that
			// already completed at this tail; pick the longest completed.
			history = history.slice(0, best.matchStart); // consumed contacts removed
			return { ...best.binding };
		}

		/**
		 * After `matchContact` returned no triggered binding, check whether a
		 * shorter match at the tail is worth scheduling on a timer.
		 * @param {number} [completedAt] timestamp when the contact completed (for `waitMs`)
		 * @returns {{scheduleTimer:boolean, waitMs:number|null, binding:object|null}}
		 */
		function checkPendingTail (completedAt = (history[history.length - 1]?.at ?? 0)) {
			const none = { scheduleTimer: false, waitMs: null, binding: null };
			if (history.length === 0) return none;

			const matching = matchingAtTail();
			if (matching.length === 0) return none;

			const pending = [];
			for (const candidate of matching) {
				if (hasLongerMatchSharingPrefix(candidate.binding.gesture)) pending.push(candidate);
			}
			if (pending.length === 0) return none;

			// schedule the longest shorter match
			let best = pending[0];
			for (const candidate of pending) {
				if (candidate.binding.gesture.length > best.binding.gesture.length) best = candidate;
			}

			const lastContact = history[history.length - 1];
			const elapsedSinceContactStart = Math.max(0, completedAt - lastContact.at);
			// Hold for as long as the widest longer candidate sharing the
			// prefix could still arrive (a per-binding windowMs widens this).
			let waitWindow = windowMs;
			for (const binding of bindings) {
				if (sharesPrefix(binding.gesture, best.binding.gesture)) {
					waitWindow = Math.max(waitWindow, effectiveWindow(binding));
				}
			}
			const waitMs = Math.max(1, waitWindow - elapsedSinceContactStart);

			return { scheduleTimer: true, waitMs, binding: { ...best.binding } };
		}

		/**
		 * Fire a pending shorter match scheduled by `checkPendingTail` when
		 * `waitMs` elapsed with no further contact. Consumes the match.
		 */
		function commit (bindingToFire = null) {
			if (!bindingToFire) return;
			const match = lastKMatch(bindingToFire.gesture, history, effectiveWindow(bindingToFire));
			if (match) history = history.slice(0, match.matchStart);
		}

		function snapshot () {
			return { history: history.map((entry) => ({ ...entry })), bindings: bindings.map((b) => ({ ...b, gesture: [...b.gesture] })), windowMs };
		}

		return { matchContact, checkPendingTail, commit, setBindings, reset, setWindowMs, snapshot };
	}

	return {
		TAP, LONG_PRESS, SWIPE_LEFT, SWIPE_RIGHT, SWIPE_UP, SWIPE_DOWN, UNKNOWN, CONTACTS,
		classifyContact, createMatcher
	};
}));
