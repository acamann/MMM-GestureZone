"use strict";

const test = require("node:test");
const assert = require("node:assert");
const M = require("../GestureMatcher.js");

const TAP = "tap";
const LONG_PRESS = "longPress";
const SWIPE_LEFT = "swipeLeft";
const SWIPE_RIGHT = "swipeRight";
const SWIPE_UP = "swipeUp";
const SWIPE_DOWN = "swipeDown";

function matcher (bindings, windowMs = 800) {
	return M.createMatcher({ bindings, windowMs });
}

function play (m, contacts) {
	let triggered = [];
	let i = 0;
	for (const contact of contacts) {
		const type = typeof contact === "string" ? contact : contact.type;
		const at = typeof contact === "string" ? i * 100 : contact.at;
		const result = m.matchContact(type, at);
		if (result) triggered.push(result);
		i++;
	}
	return triggered;
}

// ---------------------------------------------------------------- classify

test("classifyContact: tap", () => {
	assert.strictEqual(M.classifyContact({ startX: 0, startY: 0, endX: 3, endY: 4, duration: 120 }), TAP);
});

test("classifyContact: longPress", () => {
	assert.strictEqual(M.classifyContact({ startX: 0, startY: 0, endX: 0, endY: 0, duration: 600 }, { longPressMs: 600 }), LONG_PRESS);
});

test("classifyContact: swipeLeft", () => {
	assert.strictEqual(M.classifyContact({ startX: 100, startY: 50, endX: 40, endY: 55, duration: 150 }), SWIPE_LEFT);
});

test("classifyContact: swipeLeft dominant axis", () => {
	assert.strictEqual(M.classifyContact({ startX: 100, startY: 50, endX: 30, endY: 110, duration: 150 }), SWIPE_LEFT);
});

test("classifyContact: swipeRight/swipeUp/swipeDown", () => {
	assert.strictEqual(M.classifyContact({ startX: 0, startY: 0, endX: 60, endY: 5, duration: 100 }), SWIPE_RIGHT);
	assert.strictEqual(M.classifyContact({ startX: 0, startY: 0, endX: 5, endY: -60, duration: 100 }), SWIPE_UP);
	assert.strictEqual(M.classifyContact({ startX: 0, startY: 0, endX: 5, endY: 60, duration: 100 }), SWIPE_DOWN);
});

test("classifyContact: unknown when movement between wobble and swipe", () => {
	assert.strictEqual(M.classifyContact({ startX: 0, startY: 0, endX: 30, endY: 0, duration: 100 }), "unknown");
});

// ---------------------------------------------------------------- matching

test("ordered contiguous matching; longest match wins", () => {
	const m = matcher([
		{ id: "a", gesture: [TAP] },
		{ id: "ab", gesture: [TAP, SWIPE_LEFT] }
	]);
	// [tap] would match but defers because [tap,swipeLeft] shares prefix
	assert.strictEqual(m.matchContact(TAP, 0), null);
	const triggered = m.matchContact(SWIPE_LEFT, 400);
	assert.strictEqual(triggered.id, "ab");
});

test("when shorter and longer both match at tail, only longest fires", () => {
	// construct shorter match scenario with shorter first; conditional matching
	// would normally defer shorter; verify longest wins when both are matching
	const m = matcher([{ id: "short", gesture: [TAP, TAP] }, { id: "long", gesture: [TAP, TAP, LONG_PRESS] }]);
	m.matchContact(TAP, 0);
	m.matchContact(TAP, 200);
	// at contact2 [tap,tap] would match but defers (longer shares prefix); not yet fired
	const triggered = m.matchContact(LONG_PRESS, 400);
	assert.strictEqual(triggered.id, "long");
});

test("suffix retention inside conditional matching", () => {
	const m = matcher([
		{ id: "ts", gesture: [TAP, SWIPE_LEFT] },
		{ id: "tlts", gesture: [TAP, SWIPE_LEFT, TAP, SWIPE_LEFT] }
	]);
	m.matchContact(TAP, 0);
	// contact2 swipeLeft would match [tap,swipeLeft]; defers for longer [tap,swipeLeft,tap,swipeLeft]
	assert.strictEqual(m.matchContact(SWIPE_LEFT, 200), null);
	m.matchContact(TAP, 400);
	const triggered = m.matchContact(SWIPE_LEFT, 600);
	assert.strictEqual(triggered.id, "tlts");
});

test("suffix retention real check", () => {
	const m = matcher([{ id: "t", gesture: [TAP] }, { id: "ttl", gesture: [TAP, TAP, LONG_PRESS] }]);
	m.matchContact(TAP, 0);
	// contact1 would match [tap]; defers. contact2 tap would match [tap]; contact1 consumed? 
	// history [tap1,tap2]; matching [tap] at contact2 tail + longer [tap,tap,longPress] shares [tap]; defer
	assert.strictEqual(m.matchContact(TAP, 200), null);
	const triggered = m.matchContact(LONG_PRESS, 400);
	assert.strictEqual(triggered.id, "ttl");
});

test("windowMs bounds gaps BETWEEN contacts, not total match duration", () => {
	const m = matcher([{ id: "x", gesture: [TAP, TAP, LONG_PRESS] }], 800);
	m.matchContact(TAP, 0);
	m.matchContact(TAP, 400); // contact1→contact2 ok
	const triggered = m.matchContact(LONG_PRESS, 1000); // contact2→contact3 ok; contact1→contact3 total beyond window
	assert.strictEqual(triggered.id, "x");
});

test("windowMs: consecutive gap reset", () => {
	const m = matcher([{ id: "x", gesture: [TAP, TAP, LONG_PRESS] }], 800);
	m.matchContact(TAP, 0);
	m.matchContact(TAP, 900); // contact1 too old
	m.matchContact(LONG_PRESS, 1000);
	assert.strictEqual(m.snapshot().history.length, 2); // contact1 dropped; no match
	// full match possible in a fresh window
	m.reset();
	m.matchContact(TAP, 2000);
	m.matchContact(TAP, 2200);
	assert.ok(m.matchContact(LONG_PRESS, 2400));
});

test("unknown contact breaks sequence", () => {
	const m = matcher([{ id: "x", gesture: [TAP, TAP, LONG_PRESS] }]);
	m.matchContact(TAP, 0);
	m.matchContact(TAP, 200);
	m.matchContact("unknown", 300);
	m.matchContact(LONG_PRESS, 400);
	assert.ok(true); // no throw
	m.reset();
	m.matchContact(TAP, 1000);
	m.matchContact("unknown", 1200);
	m.matchContact(TAP, 1400);
	assert.strictEqual(m.matchContact(LONG_PRESS, 1600), null);
});

test("resetMatcher clears pending + history", () => {
	const m = matcher([{ id: "x", gesture: [TAP] }]);
	m.matchContact(TAP, 0);   // hmm [tap] would match immediately... 
	m.reset();
	assert.strictEqual(m.snapshot().history.length, 0);
});

// ---------------------------------------------------------------- conditional matching

test("`[tap]` + `[tap,swipeLeft]`: single tap schedules after window if no contact2", () => {
	const m = matcher([{ id: "t" }, { id: "ts" }]); // ids only
	m.bindings = [];
	const mm = matcher([{ id: "t", gesture: [TAP] }, { id: "ts", gesture: [TAP, SWIPE_LEFT] }]);
	assert.strictEqual(mm.matchContact(TAP, 0), null);   // deferred
	const check = mm.checkPendingTail(80);               // contact1 completed at 80
	assert.strictEqual(check.scheduleTimer, true);
	assert.strictEqual(check.binding.id, "t");
	assert.ok(check.waitMs > 0 && check.waitMs <= 800);
	assert.strictEqual(check.waitMs, 800 - 80);
	// no contact2; caller would fire check.binding after check.waitMs
	mm.commit(check.binding);
	assert.strictEqual(mm.snapshot().history.length, 0);
});

test("`[tap]` + `[tap,swipeLeft]`: swipeLeft cancels scheduled tap; longer match wins", () => {
	const mm = matcher([{ id: "t", gesture: [TAP] }, { id: "ts", gesture: [TAP, SWIPE_LEFT] }]);
	assert.strictEqual(mm.matchContact(TAP, 0), null);
	const check1 = mm.checkPendingTail(80);
	assert.strictEqual(check1.scheduleTimer, true);
	// caller clears timer when contact2 arrives; contact2 evaluates first
	const triggered = mm.matchContact(SWIPE_LEFT, 400);
	assert.strictEqual(triggered.id, "ts");
	const check2 = mm.checkPendingTail(550);
	assert.strictEqual(check2.scheduleTimer, false);
});

test("`[tap,tap,longPress]` in bindings: contact2 doesn't schedule anything wrong", () => {
	const mm = matcher([{ id: "ttl", gesture: [TAP, TAP, LONG_PRESS] }]);
	mm.matchContact(TAP, 0);
	assert.strictEqual(mm.checkPendingTail(80).scheduleTimer, false);
	mm.matchContact(TAP, 200);
	// [tap,tap,longPress] not complete; no shorter match in bindings
	assert.strictEqual(mm.checkPendingTail(280).scheduleTimer, false);
	const triggered = mm.matchContact(LONG_PRESS, 400);
	assert.strictEqual(triggered.id, "ttl");
});

test("conditional matching test `[tap]`, `[tap,swipeLeft]`, `[tap,tap,longPress]` all active", () => {
	const mm = matcher([
		{ id: "t", gesture: [TAP] },
		{ id: "ts", gesture: [TAP, SWIPE_LEFT] },
		{ id: "ttl", gesture: [TAP, TAP, LONG_PRESS] }
	]);
	// contact1 tap; contact1 scheduled [tap]; contact2...
	assert.strictEqual(mm.matchContact(TAP, 0), null);
	assert.strictEqual(mm.checkPendingTail(80).scheduleTimer, true);   // [tap] pending
	// contact2 swipeLeft path on a reset
	mm.reset();
	mm.matchContact(TAP, 0);
	mm.matchContact(SWIPE_LEFT, 400);   // which triggered id?
});

test("conditional matching all-active dispatch checks", () => {
	const results = [];
	const mm = matcher([
		{ id: "t", gesture: [TAP] },
		{ id: "ts", gesture: [TAP, SWIPE_LEFT] },
		{ id: "ttl", gesture: [TAP, TAP, LONG_PRESS] }
	]);
	let r;
	r = mm.matchContact(TAP, 0); if (r) results.push(r);
	r = mm.matchContact(SWIPE_LEFT, 400); if (r) results.push(r);   // [tap,swipeLeft]
	assert.ok(results.some((x) => x.id === "ts"));
	assert.ok(!results.some((x) => x.id === "t"));   // shorter never fired

	mm.reset(); results.length = 0;
	r = mm.matchContact(TAP, 0); if (r) results.push(r);
	r = mm.matchContact(TAP, 200); if (r) results.push(r);   // contact1 [tap] would pend; contact2... 
	r = mm.matchContact(LONG_PRESS, 400); if (r) results.push(r);
	assert.ok(results.some((x) => x.id === "ttl"));
	assert.ok(!results.some((x) => x.id === "t"));
});

test("checkPendingTail returns nothing when a longer match already completed", () => {
	const mm = matcher([{ id: "t", gesture: [TAP] }, { id: "ts", gesture: [TAP, SWIPE_LEFT] }]);
	mm.matchContact(TAP, 0);
	mm.matchContact(SWIPE_LEFT, 400);   // consumes; returns longer
	assert.strictEqual(mm.checkPendingTail(550).scheduleTimer, false);
});

test("checkPendingTail returns nothing when no shorter match in bindings", () => {
	const mm = matcher([{ id: "ts", gesture: [TAP, SWIPE_LEFT] }]);
	mm.matchContact(TAP, 0);   // matchContact returned null because longer match shares prefix; checkPendingTail...
	assert.strictEqual(mm.checkPendingTail(80).scheduleTimer, false);   // [tap] itself not in bindings
});

test("setBindings replaces bindings + resets; setBindings {reset:false} keeps history", () => {
	const mm = matcher([{ id: "t", gesture: [TAP, TAP] }]);
	mm.matchContact(TAP, 0);
	mm.setBindings([{ id: "x", gesture: [TAP, TAP, LONG_PRESS] }], { reset: false });
	// history kept; contact2... 
	// history has contact1; contact2 tap; contact3 longPress would match [tap,tap,longPress]; 
	mm.matchContact(TAP, 200);
	const triggered = mm.matchContact(LONG_PRESS, 400);
	assert.strictEqual(triggered.id, "x");
});

test("windowMs option honored; contacts separated by exactly windowMs still match", () => {
	const mm = matcher([{ id: "x", gesture: [TAP, TAP] }], 800);
	mm.matchContact(TAP, 0);
	const triggered = mm.matchContact(TAP, 800);   // gap == windowMs ok; match
	assert.strictEqual(triggered.id, "x");   // hmm contact1 [tap] not in bindings; matching [tap,tap]; ok
});

test("empty bindings never match", () => {
	const mm = matcher([]);
	mm.matchContact(TAP, 0);
	assert.strictEqual(mm.matchContact(TAP, 200), null);
});

test("malformed bindings are dropped", () => {
	const mm = matcher([{ id: "x", gesture: [] }, { id: "y" }, null].filter(Boolean));
	mm.matchContact(TAP, 0);
	assert.strictEqual(mm.matchContact(TAP, 200), null);
});

test("per-binding windowMs widens only that binding's gaps", () => {
	const mm = matcher([
		{ id: "saver", gesture: [TAP, TAP, TAP, TAP, TAP], windowMs: 2000 },
		{ id: "pair", gesture: [TAP, TAP] }
	], 800);
	// 900ms gaps: too slow for the global 800ms pair, fine for saver.
	// History retention must follow the widest binding window or the
	// early contacts would be trimmed away before the fifth tap.
	assert.strictEqual(mm.matchContact(TAP, 0), null);
	assert.strictEqual(mm.matchContact(TAP, 900), null);
	assert.strictEqual(mm.matchContact(TAP, 1800), null);
	assert.strictEqual(mm.matchContact(TAP, 2700), null);
	const triggered = mm.matchContact(TAP, 3600);
	assert.strictEqual(triggered.id, "saver");
});

test("pending shorter match waits for the longer binding's window", () => {
	const mm = matcher([
		{ id: "off", gesture: [TAP] },
		{ id: "saver", gesture: [TAP, TAP, TAP], windowMs: 2000 }
	], 800);

	assert.strictEqual(mm.matchContact(TAP, 0), null); // deferred: saver shares the prefix
	const pending = mm.checkPendingTail(0);
	assert.strictEqual(pending.scheduleTimer, true);
	assert.strictEqual(pending.binding.id, "off");
	assert.strictEqual(pending.waitMs, 2000); // the longer binding's window, not the global 800

	// A contact 1500ms later (beyond the global window) still extends the
	// sequence instead of letting the deferred [tap] fire first.
	assert.strictEqual(mm.matchContact(TAP, 1500), null);
	const triggered = mm.matchContact(TAP, 3000);
	assert.strictEqual(triggered.id, "saver");
});

test("commit consumes a deferred match under per-binding windows", () => {
	const mm = matcher([
		{ id: "off", gesture: [TAP] },
		{ id: "saver", gesture: [TAP, TAP], windowMs: 2000 }
	], 800);

	mm.matchContact(TAP, 0);
	const pending = mm.checkPendingTail(0);
	mm.commit(pending.binding);

	// Consumed: the next tap starts a fresh prefix rather than completing saver.
	assert.strictEqual(mm.matchContact(TAP, 1500), null);
	const triggered = mm.matchContact(TAP, 3000);
	assert.strictEqual(triggered.id, "saver");
});
