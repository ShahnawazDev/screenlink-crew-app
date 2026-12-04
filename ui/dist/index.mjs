import { useAppApi, useChatLauncher, useNotify } from "@kirocrew/app-sdk";
import { Badge, Btn, Card, CardTitle, EmptyState, ErrorNotice, Input, PageHeader, SegmentedControl, StatCard } from "@kirocrew/app-sdk/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
var API_BASE = `/apps/screenlink-chaos-harness/api`;
/** The agent this app ships (agents/screenlink-chaos.json). */
var AGENT_NAME = "screenlink-chaos";
/** A refusal with the backend's own sentence, the one a person can act on. */
var HarnessApiError = class extends Error {
	status;
	code;
	constructor(status, message, code) {
		super(message);
		this.name = "HarnessApiError";
		this.status = status;
		this.code = code;
	}
};
function toHarnessError(e) {
	if (typeof e === "object" && e !== null && typeof e.status === "number") {
		const status = e.status;
		const body = String(e.body ?? "");
		try {
			const parsed = JSON.parse(body);
			if (typeof parsed.error === "string" && parsed.error) return new HarnessApiError(status, parsed.error, typeof parsed.code === "string" ? parsed.code : void 0);
		} catch {}
		if (status === 404) return new HarnessApiError(status, "The chaos harness backend is not running. Turn the app off and on in Kiro Crew.");
		if (status === 502 || status === 503) return new HarnessApiError(status, "The chaos harness backend is starting or has stopped. Try again in a moment.");
		return new HarnessApiError(status, `The backend answered HTTP ${status}.`);
	}
	return e instanceof Error ? e : new Error(String(e));
}
async function call(fn) {
	try {
		return await fn();
	} catch (e) {
		throw toHarnessError(e);
	}
}
function harnessApi(api) {
	return {
		status: () => call(() => api.get(`${API_BASE}/status`)),
		report: (id) => call(() => api.get(`${API_BASE}/runs/${encodeURIComponent(id)}`)),
		start: (req) => call(() => api.post(`${API_BASE}/runs`, req)),
		stop: (id) => call(() => api.post(`${API_BASE}/runs/${encodeURIComponent(id)}/stop`))
	};
}
// ui/src/format.ts
var LIVE_PHASES = /* @__PURE__ */ new Set([
	"connecting",
	"chaos",
	"settling"
]);
var isLive = (r) => !!r && LIVE_PHASES.has(r.phase);
var CHECK_BADGE = {
	pass: {
		variant: "ok",
		label: "Pass"
	},
	fail: {
		variant: "err",
		label: "Fail"
	},
	skip: {
		variant: "muted",
		label: "Skipped"
	},
	pending: {
		variant: "aim",
		label: "Watching"
	}
};
var VERDICT_BADGE = {
	running: {
		variant: "aim",
		label: "Running"
	},
	pass: {
		variant: "ok",
		label: "Pass"
	},
	fail: {
		variant: "err",
		label: "Fail"
	},
	stopped: {
		variant: "warn",
		label: "Stopped"
	},
	error: {
		variant: "err",
		label: "Could not run"
	}
};
var PHASE_WORDS = {
	connecting: "Connecting phones",
	chaos: "Injecting chaos",
	settling: "Settling and probing",
	finished: "Finished",
	stopped: "Stopped",
	error: "Could not run",
	abandoned: "Abandoned"
};
var phaseWords = (p) => PHASE_WORDS[p] ?? p;
/** "1 phone", "3 phones". */
var plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "12 ms", "1.4 s", or "-" when there is no sample. */
function ms(v) {
	if (v === null || v === void 0 || !Number.isFinite(v)) return "-";
	if (v >= 1e3) return `${(v / 1e3).toFixed(1)} s`;
	return `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`;
}
/** "+12.3s" from the start of the run. */
var offset = (t) => t === null ? "" : `+${(t / 1e3).toFixed(1)}s`;
function secondsLeft(r, now = Date.now()) {
	if (r.phase !== "chaos" || !r.chaosEndsAt) return null;
	return Math.max(0, Math.round((r.chaosEndsAt - now) / 1e3));
}
function whenText(epochMs, now = Date.now()) {
	const s = Math.round((now - epochMs) / 1e3);
	if (s < 60) return "just now";
	const m = Math.round(s / 60);
	if (m < 60) return `${m} min ago`;
	const h = Math.round(m / 60);
	if (h < 24) return `${h} h ago`;
	return new Date(epochMs).toLocaleDateString();
}
/** The one-line headline over a report. */
function headline(r, now = Date.now()) {
	if (r.verdict === "error") return r.error ?? "The run could not start.";
	if (isLive(r)) {
		const failing = r.counts.fail === 0 ? "No check has failed so far." : `${plural(r.counts.fail, "check")} failing so far.`;
		if (r.phase === "connecting") return `Phones are joining room ${r.room}.`;
		if (r.phase === "settling") return `Chaos over: every phone reconnects and must show the latest controller. ${failing}`;
		const left = secondsLeft(r, now);
		return `${left !== null ? `${left}s of chaos left. ` : ""}${failing}`;
	}
	const { pass, fail, skip } = r.counts;
	if (r.verdict === "stopped") return `Stopped early: ${pass} passed, ${fail} failed, ${skip + r.counts.pending} not reached.`;
	if (fail > 0) return `${fail} of ${r.checks.length} checks failed. The evidence under each one says what the host did.`;
	return `All ${pass} checks passed${skip ? `, ${skip} skipped` : ""}. The room stayed consistent under chaos.`;
}
var STATUS_DOT = {
	live: "ok",
	connecting: "aim",
	reconnecting: "warn",
	stalled: "warn",
	full: "muted",
	failed: "err",
	left: "muted",
	idle: "muted"
};
var EVENT_LEVEL_CLASS = {
	info: "is-info",
	chaos: "is-chaos",
	warn: "is-warn",
	fail: "is-fail"
};
/** A typed room code, upper-cased and stripped to the alphabet the apps use. A pasted phone link is kept as is. */
function cleanRoom(input) {
	if (input.includes("?")) return input.trim();
	return input.toUpperCase().replace(/[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]/g, "").slice(0, 8);
}
var roomLooksValid = (room) => room.includes("?") || /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4,8}$/.test(room);
// ui/src/Report.tsx
function VerdictCard({ report, now, onStop, stopping }) {
	const live = isLive(report);
	const word = live ? phaseWords(report.phase) : VERDICT_BADGE[report.verdict].label;
	const total = report.chaosStartedAt && report.chaosEndsAt ? report.chaosEndsAt - report.chaosStartedAt : 0;
	const done = report.phase === "chaos" && total > 0 && report.chaosStartedAt ? Math.min(100, Math.max(0, (now - report.chaosStartedAt) / total * 100)) : report.phase === "settling" ? 100 : 0;
	const o = report.options;
	return /* @__PURE__ */ jsx(Card, {
		"aria-live": "polite",
		children: /* @__PURE__ */ jsxs("div", {
			className: "slch-verdict",
			children: [/* @__PURE__ */ jsxs("div", {
				className: "slch-verdict-main",
				children: [
					/* @__PURE__ */ jsx("div", {
						className: `slch-verdict-word is-${report.verdict}`,
						children: word
					}),
					/* @__PURE__ */ jsx("div", { children: headline(report, now) }),
					/* @__PURE__ */ jsxs("div", {
						className: "slch-meta",
						children: [
							/* @__PURE__ */ jsxs("span", { children: [
								/* @__PURE__ */ jsx("strong", { children: report.appLabel }),
								" room ",
								/* @__PURE__ */ jsx("strong", { children: report.room })
							] }),
							/* @__PURE__ */ jsxs("span", { children: [
								o.phones,
								" phones",
								o.presenter ? " + presenter" : ""
							] }),
							/* @__PURE__ */ jsxs("span", { children: [
								o.durationSec,
								"s ",
								o.intensity
							] }),
							/* @__PURE__ */ jsxs("span", { children: ["seed ", o.seed] }),
							/* @__PURE__ */ jsx("span", { children: report.source === "cli" ? "started by the agent or CLI" : "started here" }),
							/* @__PURE__ */ jsx("span", { children: whenText(report.startedAt, now) })
						]
					}),
					live ? /* @__PURE__ */ jsx("div", {
						className: "slch-progress",
						role: "progressbar",
						"aria-label": "Chaos window",
						"aria-valuenow": Math.round(done),
						"aria-valuemin": 0,
						"aria-valuemax": 100,
						children: /* @__PURE__ */ jsx("span", { style: { width: `${done}%` } })
					}) : null
				]
			}), live ? /* @__PURE__ */ jsx(Btn, {
				danger: true,
				onClick: onStop,
				busy: stopping,
				children: "Stop run"
			}) : null]
		})
	});
}
function CheckRow({ check }) {
	const badge = CHECK_BADGE[check.status];
	const showExplain = check.status === "fail" || check.status === "skip";
	return /* @__PURE__ */ jsxs("li", {
		className: `slch-check is-${check.status}`,
		children: [/* @__PURE__ */ jsx("div", { children: /* @__PURE__ */ jsx(Badge, {
			variant: badge.variant,
			children: badge.label
		}) }), /* @__PURE__ */ jsxs("div", { children: [
			/* @__PURE__ */ jsx("div", {
				className: "slch-check-title",
				title: check.explain,
				children: check.title
			}),
			/* @__PURE__ */ jsx("div", {
				className: "slch-check-summary",
				children: check.summary
			}),
			showExplain ? /* @__PURE__ */ jsx("div", {
				className: "slch-explain",
				children: check.explain
			}) : null,
			check.evidence.length > 0 ? /* @__PURE__ */ jsx("div", {
				className: "slch-evidence",
				children: check.evidence.slice(0, 4).map((e, i) => /* @__PURE__ */ jsxs("div", { children: [
					offset(e.t),
					" ",
					e.phone ? `${e.phone}: ` : "",
					e.text
				] }, i))
			}) : null,
			check.status !== "fail" && check.notes.length > 0 ? /* @__PURE__ */ jsx("div", {
				className: "slch-evidence is-note",
				children: check.notes.slice(0, 2).map((e, i) => /* @__PURE__ */ jsxs("div", { children: [e.phone ? `${e.phone}: ` : "", e.text] }, i))
			}) : null
		] })]
	});
}
function ChecksCard({ report }) {
	const live = isLive(report);
	return /* @__PURE__ */ jsxs(Card, { children: [/* @__PURE__ */ jsxs("div", {
		className: "slch-cardhead",
		children: [/* @__PURE__ */ jsx(CardTitle, { children: "Protocol health" }), /* @__PURE__ */ jsx("span", {
			className: "slch-muted",
			children: live ? "Live: a check fails the moment the host breaks it" : `${report.checks.length} checks`
		})]
	}), /* @__PURE__ */ jsx("ul", {
		className: "slch-checks",
		children: report.checks.map((c) => /* @__PURE__ */ jsx(CheckRow, { check: c }, c.id))
	})] });
}
function MetricsCard({ report }) {
	const m = report.metrics;
	const k = m.counters;
	const b = report.options.bounds;
	return /* @__PURE__ */ jsxs(Card, { children: [
		/* @__PURE__ */ jsx(CardTitle, { children: "Latency and chaos" }),
		/* @__PURE__ */ jsxs("div", {
			className: "slch-stats",
			children: [
				/* @__PURE__ */ jsx(StatCard, {
					label: "Heartbeat p95",
					value: ms(m.rtt.p95),
					accent: true,
					title: `Over ${plural(m.rtt.count, "heartbeat")}`
				}),
				/* @__PURE__ */ jsx(StatCard, {
					label: "Heartbeat max",
					value: ms(m.rtt.max)
				}),
				/* @__PURE__ */ jsx(StatCard, {
					label: "Rejoin p95",
					value: ms(m.rejoin.p95),
					title: `Over ${plural(m.rejoin.count, "rejoin")}`
				}),
				/* @__PURE__ */ jsx(StatCard, {
					label: "Links dropped",
					value: k.drops ?? 0,
					title: `${plural(k.bursts ?? 0, "burst")}, ${plural(k.blips ?? 0, "room-wide blip")}`
				}),
				/* @__PURE__ */ jsx(StatCard, {
					label: "Duplicate votes",
					value: k.duplicatePackets ?? 0,
					title: `Repeated vote packets, over ${plural(m.votes.judged, "ballot")}`
				}),
				/* @__PURE__ */ jsx(StatCard, {
					label: "Packets out / in",
					value: `${k.packetsOut ?? 0} / ${k.packetsIn ?? 0}`
				})
			]
		}),
		/* @__PURE__ */ jsxs("p", {
			className: "slch-hint",
			style: { marginTop: 10 },
			children: [
				"Bounds: heartbeat p95 ",
				ms(b.rttP95Ms),
				", max ",
				ms(b.rttMaxMs),
				"; rejoin p95 ",
				ms(b.rejoinP95Ms),
				".",
				" ",
				plural(k.stalls ?? 0, "stall"),
				", ",
				plural(k.takeovers ?? 0, "seat takeover"),
				", ",
				plural(k.rejoins ?? 0, "rejoin"),
				",",
				" ",
				plural(k.questions ?? 0, "Q&A question"),
				".",
				" ",
				m.seats.full > 0 ? `${plural(m.seats.full, "phone was", "phones were")} told the room is full. ` : "",
				m.seats.failed > 0 ? `${plural(m.seats.failed, "phone")} could not connect. ` : ""
			]
		})
	] });
}
function PhonesCard({ report }) {
	return /* @__PURE__ */ jsxs(Card, { children: [/* @__PURE__ */ jsx(CardTitle, { children: "Simulated phones" }), /* @__PURE__ */ jsx("div", {
		className: "slch-phones",
		children: report.phones.map((p) => /* @__PURE__ */ jsxs("div", {
			className: "slch-phone",
			title: `${plural(p.links, "connection")} opened`,
			children: [
				/* @__PURE__ */ jsxs("div", {
					className: "slch-phone-name",
					children: [/* @__PURE__ */ jsx("span", {
						className: `slch-dot is-${STATUS_DOT[p.status] ?? "muted"}`,
						"aria-hidden": "true"
					}), p.name]
				}),
				/* @__PURE__ */ jsxs("div", {
					className: "slch-phone-line",
					children: [p.status, p.mode ? ` · ${p.mode} r${p.revision}` : ""]
				}),
				/* @__PURE__ */ jsxs("div", {
					className: "slch-phone-line",
					children: [plural(p.drops, "drop"), p.rttMs !== null ? ` · ${ms(p.rttMs)}` : ""]
				})
			]
		}, p.name))
	})] });
}
function EventsCard({ report }) {
	const events = [...report.events].reverse().slice(0, 150);
	return /* @__PURE__ */ jsxs(Card, { children: [/* @__PURE__ */ jsxs("div", {
		className: "slch-cardhead",
		children: [/* @__PURE__ */ jsx(CardTitle, { children: "Event log" }), /* @__PURE__ */ jsx("span", {
			className: "slch-muted",
			children: "newest first"
		})]
	}), /* @__PURE__ */ jsx("ul", {
		className: "slch-log",
		"aria-label": "Event log",
		children: events.map((e, i) => /* @__PURE__ */ jsxs("li", {
			className: EVENT_LEVEL_CLASS[e.level],
			children: [
				/* @__PURE__ */ jsx("span", {
					className: "t",
					children: offset(e.t)
				}),
				/* @__PURE__ */ jsx("span", {
					className: "who",
					children: e.phone ?? "run"
				}),
				/* @__PURE__ */ jsx("span", {
					className: "what",
					children: e.text
				})
			]
		}, `${e.t}-${i}`))
	})] });
}
function HistoryCard({ runs, selectedId, now, onSelect }) {
	return /* @__PURE__ */ jsxs(Card, { children: [/* @__PURE__ */ jsx(CardTitle, { children: "Recent runs" }), /* @__PURE__ */ jsx("ul", {
		className: "slch-history",
		children: runs.map((r) => {
			const badge = VERDICT_BADGE[r.verdict] ?? VERDICT_BADGE.error;
			return /* @__PURE__ */ jsx("li", { children: /* @__PURE__ */ jsxs("button", {
				type: "button",
				"aria-current": r.id === selectedId,
				onClick: () => onSelect(r.id),
				children: [
					/* @__PURE__ */ jsx("span", { children: /* @__PURE__ */ jsx(Badge, {
						variant: badge.variant,
						children: badge.label
					}) }),
					/* @__PURE__ */ jsxs("span", {
						className: "what",
						children: [
							r.appLabel,
							" · ",
							r.room,
							" · ",
							r.phones ?? "?",
							" phones · ",
							r.intensity ?? "",
							r.source === "cli" ? " · agent" : ""
						]
					}),
					/* @__PURE__ */ jsx("span", {
						className: "when",
						children: whenText(r.startedAt, now)
					})
				]
			}) }, r.id);
		})
	})] });
}
// ui/src/RunForm.tsx
var FORM_KEY = "slch:form:v1";
var OTHER = "other";
function loadSaved() {
	try {
		return JSON.parse(localStorage.getItem(FORM_KEY) ?? "{}");
	} catch {
		return {};
	}
}
var INTENSITY_LABEL = {
	gentle: {
		label: "Gentle",
		tooltip: "About 2 drops per phone per minute"
	},
	rowdy: {
		label: "Rowdy",
		tooltip: "About 4 drops and 1.5 bursts per phone per minute"
	},
	brutal: {
		label: "Brutal",
		tooltip: "About 8 drops and 3 bursts per phone per minute"
	}
};
function RunForm({ defaults, busy, onStart, compact = false }) {
	const saved = loadSaved();
	const appKeys = Object.keys(defaults.apps);
	const [app, setApp] = useState(saved.app && (appKeys.includes(saved.app) || saved.app === OTHER) ? saved.app : appKeys[0] ?? OTHER);
	const [customApp, setCustomApp] = useState(saved.customApp ?? "");
	const [room, setRoom] = useState(saved.room ?? "");
	const [phones, setPhones] = useState(saved.phones ?? "");
	const [duration, setDuration] = useState(saved.duration ?? "60");
	const [intensity, setIntensity] = useState(saved.intensity ?? "rowdy");
	const [presenterLink, setPresenterLink] = useState("");
	const [seed, setSeed] = useState("");
	const [takeover, setTakeover] = useState(true);
	const [stalls, setStalls] = useState(true);
	const [rttP95, setRttP95] = useState("");
	const [rejoinP95, setRejoinP95] = useState("");
	const slug = app === OTHER ? customApp.trim().toLowerCase() : app;
	const known = defaults.apps[slug];
	const phonesValue = phones === "" ? known?.defaultPhones ?? 6 : Number(phones);
	const [minPhones, maxPhones] = defaults.limits.phones;
	const [minDuration, maxDuration] = defaults.limits.durationSec;
	const durationValue = Number(duration);
	const problems = [];
	if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)) problems.push("Name the ScreenLink app (its slug, such as stage-pulse).");
	if (!roomLooksValid(room)) problems.push("Type the room code shown on the big screen.");
	if (!Number.isInteger(phonesValue) || phonesValue < minPhones || phonesValue > maxPhones) problems.push(`Phones must be ${minPhones} to ${maxPhones}.`);
	if (!Number.isInteger(durationValue) || durationValue < minDuration || durationValue > maxDuration) problems.push(`Duration must be ${minDuration} to ${maxDuration} seconds.`);
	function submit() {
		if (problems.length > 0 || busy) return;
		try {
			localStorage.setItem(FORM_KEY, JSON.stringify({
				app,
				customApp,
				room,
				phones,
				duration,
				intensity
			}));
		} catch {}
		const bounds = {
			...rttP95 ? { rttP95Ms: Number(rttP95) } : {},
			...rejoinP95 ? { rejoinP95Ms: Number(rejoinP95) } : {}
		};
		onStart({
			app: slug,
			room,
			phones: phonesValue,
			durationSec: durationValue,
			intensity,
			...presenterLink.trim() && slug === "stage-pulse" ? { presenterLink: presenterLink.trim() } : {},
			...seed.trim() ? { seed: Number(seed) } : {},
			...takeover ? {} : { takeover: false },
			...stalls ? {} : { stalls: false },
			...Object.keys(bounds).length ? { bounds } : {}
		});
	}
	const segments = [...appKeys.map((key) => ({
		key,
		label: defaults.apps[key].label
	})), {
		key: OTHER,
		label: "Other app"
	}];
	return /* @__PURE__ */ jsxs(Card, { children: [/* @__PURE__ */ jsx(CardTitle, { children: "New chaos run" }), /* @__PURE__ */ jsxs("form", {
		className: "slch-form",
		onSubmit: (e) => {
			e.preventDefault();
			submit();
		},
		children: [
			/* @__PURE__ */ jsxs("div", {
				className: "slch-field is-wide",
				children: [
					/* @__PURE__ */ jsx("span", {
						className: "slch-label",
						id: "slch-app-label",
						children: "ScreenLink app"
					}),
					/* @__PURE__ */ jsx(SegmentedControl, {
						segments,
						value: app,
						onChange: setApp,
						ariaLabel: "ScreenLink app",
						collapse: false
					}),
					app === OTHER ? /* @__PURE__ */ jsx(Input, {
						"aria-label": "App slug",
						placeholder: "app slug, e.g. my-quiz",
						value: customApp,
						onChange: (e) => setCustomApp(e.target.value)
					}) : null
				]
			}),
			/* @__PURE__ */ jsxs("label", {
				className: "slch-field",
				children: [/* @__PURE__ */ jsx("span", {
					className: "slch-label",
					children: "Room code"
				}), /* @__PURE__ */ jsx(Input, {
					value: room,
					onChange: (e) => setRoom(cleanRoom(e.target.value)),
					placeholder: "e.g. CDKRX",
					autoComplete: "off",
					spellCheck: false,
					"aria-describedby": compact ? void 0 : "slch-room-hint"
				})]
			}),
			/* @__PURE__ */ jsxs("label", {
				className: "slch-field",
				children: [/* @__PURE__ */ jsx("span", {
					className: "slch-label",
					children: "Phones"
				}), /* @__PURE__ */ jsx(Input, {
					type: "number",
					min: minPhones,
					max: maxPhones,
					value: phones,
					placeholder: String(known?.defaultPhones ?? 6),
					onChange: (e) => setPhones(e.target.value)
				})]
			}),
			/* @__PURE__ */ jsxs("label", {
				className: "slch-field",
				children: [/* @__PURE__ */ jsx("span", {
					className: "slch-label",
					children: "Chaos for (seconds)"
				}), /* @__PURE__ */ jsx(Input, {
					type: "number",
					min: minDuration,
					max: maxDuration,
					value: duration,
					onChange: (e) => setDuration(e.target.value)
				})]
			}),
			/* @__PURE__ */ jsxs("div", {
				className: "slch-field",
				children: [/* @__PURE__ */ jsx("span", {
					className: "slch-label",
					children: "Chaos level"
				}), /* @__PURE__ */ jsx(SegmentedControl, {
					segments: defaults.intensities.map((key) => ({
						key,
						...INTENSITY_LABEL[key]
					})),
					value: intensity,
					onChange: setIntensity,
					ariaLabel: "Chaos level",
					collapse: false
				})]
			}),
			compact ? null : /* @__PURE__ */ jsxs("p", {
				className: "slch-hint slch-field is-wide",
				id: "slch-room-hint",
				children: [known ? `${known.label} holds ${known.seats} seats; phones past that get ROOM_FULL, which the run expects. ` : "", "Keep the host screen visible in its own window: browsers slow down timers in hidden tabs."]
			}),
			slug === "stage-pulse" ? /* @__PURE__ */ jsxs("label", {
				className: "slch-field is-wide",
				children: [
					/* @__PURE__ */ jsx("span", {
						className: "slch-label",
						children: "Presenter link (optional)"
					}),
					/* @__PURE__ */ jsx(Input, {
						value: presenterLink,
						onChange: (e) => setPresenterLink(e.target.value),
						placeholder: "lets the harness open a poll and Q&A itself",
						autoComplete: "off",
						spellCheck: false
					}),
					compact ? null : /* @__PURE__ */ jsx("span", {
						className: "slch-hint",
						children: "On the Stage Pulse screen, choose Open Presenter Phone and copy the address of the window it opens. Without it, press P (poll) and Q (Q&A) on the big screen during the run so the duplicate-vote check has ballots to test."
					})
				]
			}) : null,
			slug === "couch-arena" && !compact ? /* @__PURE__ */ jsx("p", {
				className: "slch-hint slch-field is-wide",
				children: "Couch Arena opens its vote after each 45-second race. The phones pick colors and ready up on their own, so run for at least 75 seconds to reach a vote."
			}) : null,
			/* @__PURE__ */ jsxs("details", {
				className: "slch-details",
				children: [/* @__PURE__ */ jsx("summary", { children: "Advanced" }), /* @__PURE__ */ jsxs("div", {
					className: "slch-form",
					children: [
						/* @__PURE__ */ jsxs("label", {
							className: "slch-field",
							children: [/* @__PURE__ */ jsx("span", {
								className: "slch-label",
								children: "Seed (replays a plan)"
							}), /* @__PURE__ */ jsx(Input, {
								type: "number",
								min: 0,
								value: seed,
								placeholder: "random",
								onChange: (e) => setSeed(e.target.value)
							})]
						}),
						/* @__PURE__ */ jsxs("label", {
							className: "slch-field",
							children: [/* @__PURE__ */ jsx("span", {
								className: "slch-label",
								children: "Heartbeat p95 bound (ms)"
							}), /* @__PURE__ */ jsx(Input, {
								type: "number",
								min: 1,
								value: rttP95,
								placeholder: String(defaults.bounds.rttP95Ms),
								onChange: (e) => setRttP95(e.target.value)
							})]
						}),
						/* @__PURE__ */ jsxs("label", {
							className: "slch-field",
							children: [/* @__PURE__ */ jsx("span", {
								className: "slch-label",
								children: "Rejoin p95 bound (ms)"
							}), /* @__PURE__ */ jsx(Input, {
								type: "number",
								min: 1,
								value: rejoinP95,
								placeholder: String(defaults.bounds.rejoinP95Ms),
								onChange: (e) => setRejoinP95(e.target.value)
							})]
						}),
						/* @__PURE__ */ jsxs("label", {
							className: "slch-checkbox",
							children: [/* @__PURE__ */ jsx("input", {
								type: "checkbox",
								checked: takeover,
								onChange: (e) => setTakeover(e.target.checked)
							}), "Seat takeovers (second connection)"]
						}),
						/* @__PURE__ */ jsxs("label", {
							className: "slch-checkbox",
							children: [/* @__PURE__ */ jsx("input", {
								type: "checkbox",
								checked: stalls,
								onChange: (e) => setStalls(e.target.checked)
							}), "Silent stalls"]
						})
					]
				})]
			}),
			/* @__PURE__ */ jsxs("div", {
				className: "slch-actions",
				children: [/* @__PURE__ */ jsx(Btn, {
					primary: true,
					type: "submit",
					disabled: problems.length > 0,
					busy,
					children: "Start chaos run"
				}), /* @__PURE__ */ jsx("span", {
					className: "slch-hint",
					children: problems[0] ?? `Phones connect through ${defaults.broker}, the pairing server ScreenLink apps use.`
				})]
			})
		]
	})] });
}
// ui/src/styles.ts
var CSS = `
.slch-root { display:flex; flex-direction:column; gap:16px; padding:0 24px 32px; min-height:0; flex:1; overflow-y:auto; color:var(--text); font-family:var(--font-body, -apple-system, BlinkMacSystemFont, sans-serif); }
.slch-grid { display:grid; gap:16px; grid-template-columns:minmax(0, 1fr); }
@media (min-width: 1100px) { .slch-grid.is-split { grid-template-columns:minmax(0, 3fr) minmax(0, 2fr); } }
.slch-stack { display:flex; flex-direction:column; gap:16px; min-width:0; }
.slch-form { display:grid; gap:14px; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); align-items:end; }
.slch-field { display:flex; flex-direction:column; gap:6px; min-width:0; }
.slch-field.is-wide { grid-column:1 / -1; }
.slch-label { font-size:12px; font-weight:600; color:var(--muted); }
.slch-hint { font-size:12px; color:var(--muted); line-height:1.4; }
.slch-actions { display:flex; gap:10px; align-items:center; flex-wrap:wrap; grid-column:1 / -1; }
.slch-details { grid-column:1 / -1; border-top:1px solid var(--border); padding-top:10px; }
.slch-details > summary { cursor:pointer; font-size:12px; font-weight:600; color:var(--muted); }
.slch-details[open] > .slch-form { margin-top:12px; }
.slch-verdict { display:flex; gap:16px; align-items:flex-start; justify-content:space-between; flex-wrap:wrap; }
.slch-verdict-main { display:flex; flex-direction:column; gap:6px; min-width:0; }
.slch-verdict-word { font-size:28px; font-weight:800; letter-spacing:-.02em; line-height:1.1; }
.slch-verdict-word.is-pass { color:var(--ok); }
.slch-verdict-word.is-fail, .slch-verdict-word.is-error { color:var(--danger); }
.slch-verdict-word.is-running { color:var(--accent); }
.slch-verdict-word.is-stopped { color:var(--warn); }
.slch-meta { display:flex; flex-wrap:wrap; gap:6px 14px; font-size:12px; color:var(--muted); }
.slch-meta strong { color:var(--text); font-weight:600; }
.slch-progress { height:6px; border-radius:3px; background:color-mix(in srgb, var(--text) 10%, transparent); overflow:hidden; margin-top:4px; width:100%; }
.slch-progress > span { display:block; height:100%; background:var(--accent); transition:width .9s linear; }
.slch-checks { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; }
.slch-check { display:grid; grid-template-columns:84px minmax(0, 1fr); gap:10px; padding:10px 0; border-top:1px solid var(--border); }
.slch-check:first-child { border-top:none; }
.slch-check-title { font-weight:600; font-size:14px; }
.slch-check-summary { font-size:13px; color:var(--muted); margin-top:2px; overflow-wrap:anywhere; }
.slch-check.is-fail .slch-check-summary { color:var(--text); }
.slch-evidence { margin:6px 0 0; padding:6px 10px; border-left:2px solid var(--danger); font-family:var(--mono, ui-monospace, monospace); font-size:12px; color:var(--text); background:color-mix(in srgb, var(--danger) 8%, transparent); border-radius:0 4px 4px 0; }
.slch-evidence.is-note { border-left-color:var(--warn); background:color-mix(in srgb, var(--warn) 8%, transparent); }
.slch-evidence div { overflow-wrap:anywhere; }
.slch-explain { font-size:12px; color:var(--muted); margin-top:4px; }
.slch-stats { display:grid; gap:12px; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); }
.slch-phones { display:grid; gap:8px; grid-template-columns:repeat(auto-fill, minmax(150px, 1fr)); }
.slch-phone { border:1px solid var(--border); border-radius:8px; padding:8px 10px; background:var(--bg); display:flex; flex-direction:column; gap:2px; min-width:0; }
.slch-phone-name { display:flex; align-items:center; gap:6px; font-weight:600; font-size:13px; }
.slch-phone-line { font-size:12px; color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.slch-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; background:var(--muted); }
.slch-dot.is-ok { background:var(--ok); }
.slch-dot.is-warn { background:var(--warn); }
.slch-dot.is-err { background:var(--danger); }
.slch-dot.is-aim { background:var(--accent); }
.slch-log { font-family:var(--mono, ui-monospace, monospace); font-size:12px; line-height:1.5; max-height:340px; overflow-y:auto; margin:0; padding:0; list-style:none; }
.slch-log li { display:grid; grid-template-columns:64px 78px minmax(0, 1fr); gap:8px; padding:1px 0; }
.slch-log .t { color:var(--muted); }
.slch-log .who { color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.slch-log .what { overflow-wrap:anywhere; }
.slch-log li.is-chaos .what { color:var(--accent); }
.slch-log li.is-warn .what { color:var(--warn); }
.slch-log li.is-fail .what { color:var(--danger); font-weight:600; }
.slch-history { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; }
.slch-history button { all:unset; box-sizing:border-box; display:grid; grid-template-columns:96px minmax(0, 1fr) auto; gap:10px; align-items:center; width:100%; padding:8px 6px; border-top:1px solid var(--border); cursor:pointer; border-radius:4px; }
.slch-history li:first-child button { border-top:none; }
.slch-history button:hover { background:color-mix(in srgb, var(--text) 6%, transparent); }
.slch-history button:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
.slch-history button[aria-current="true"] { background:color-mix(in srgb, var(--accent) 14%, transparent); }
.slch-history .what { font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.slch-history .when { font-size:12px; color:var(--muted); white-space:nowrap; }
.slch-select { width:100%; box-sizing:border-box; background:var(--card); color:var(--text); border:1px solid var(--border); border-radius:6px; padding:6px 8px; font-size:13px; }
.slch-checkbox { display:flex; gap:8px; align-items:center; font-size:13px; }
.slch-cardhead { display:flex; justify-content:space-between; align-items:baseline; gap:8px; flex-wrap:wrap; }
.slch-muted { color:var(--muted); font-size:12px; }
`;
// ui/src/ChaosHarnessPage.tsx
var LIVE_POLL_MS = 1e3;
var IDLE_POLL_MS = 4e3;
var message = (e) => e instanceof Error ? e.message : String(e);
function ChaosHarnessPage() {
	const sdkApi = useAppApi();
	const api = useMemo(() => harnessApi(sdkApi), [sdkApi]);
	const { openChat } = useChatLauncher();
	const notify = useNotify();
	const [status, setStatus] = useState(null);
	const [loadError, setLoadError] = useState(null);
	const [actionError, setActionError] = useState(null);
	const [starting, setStarting] = useState(false);
	const [stopping, setStopping] = useState(false);
	const [selectedId, setSelectedId] = useState(null);
	const [selected, setSelected] = useState(null);
	const [now, setNow] = useState(() => Date.now());
	const liveRef = useRef(false);
	const lastLiveId = useRef(null);
	const refresh = useCallback(async () => {
		try {
			const s = await api.status();
			setStatus(s);
			setLoadError(null);
			return s;
		} catch (e) {
			setLoadError(message(e));
			return null;
		}
	}, [api]);
	useEffect(() => {
		let alive = true;
		let timer;
		const tick = async () => {
			const s = await refresh();
			if (!alive) return;
			liveRef.current = !!s?.current;
			setNow(Date.now());
			timer = setTimeout(tick, liveRef.current ? LIVE_POLL_MS : IDLE_POLL_MS);
		};
		tick();
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	}, [refresh]);
	const current = status?.current ?? null;
	useEffect(() => {
		if (current) {
			lastLiveId.current = current.id;
			return;
		}
		const ended = lastLiveId.current;
		if (!ended) return;
		lastLiveId.current = null;
		setSelectedId(ended);
		const summary = status?.runs.find((r) => r.id === ended);
		if (summary?.verdict === "pass") notify("Chaos run passed: the room stayed consistent.", { type: "success" });
		else if (summary?.verdict === "fail") notify("Chaos run failed: see the checks for what the host did.", { type: "error" });
	}, [
		current,
		status,
		notify
	]);
	const shownId = current ? current.id : selectedId ?? status?.runs[0]?.id ?? null;
	const shownUpdatedAt = status?.runs.find((r) => r.id === shownId)?.updatedAt;
	useEffect(() => {
		if (current || !shownId) {
			setSelected(null);
			return;
		}
		let alive = true;
		api.report(shownId).then((r) => alive && setSelected(r)).catch((e) => alive && setActionError(message(e)));
		return () => {
			alive = false;
		};
	}, [
		api,
		current,
		shownId,
		shownUpdatedAt
	]);
	const report = current ?? (selected && selected.id === shownId ? selected : null);
	async function start(req) {
		setStarting(true);
		setActionError(null);
		try {
			await api.start(req);
			setSelectedId(null);
			await refresh();
		} catch (e) {
			setActionError(message(e));
		} finally {
			setStarting(false);
		}
	}
	async function stop() {
		if (!current) return;
		setStopping(true);
		try {
			await api.stop(current.id);
			await refresh();
		} catch (e) {
			setActionError(message(e));
		} finally {
			setStopping(false);
		}
	}
	const askAgent = () => openChat({
		agent: AGENT_NAME,
		message: report ? `Chaos-test my ScreenLink room again: ${report.app}, room ${report.room}. Explain any failing check.` : "Chaos-test my ScreenLink room. Ask me for the app and the room code shown on the big screen.",
		autoSend: false
	});
	return /* @__PURE__ */ jsxs(Fragment, { children: [
		/* @__PURE__ */ jsx("style", { children: CSS }),
		/* @__PURE__ */ jsx(PageHeader, {
			title: "Chaos Harness",
			subtitle: "Throw simulated phones at a live ScreenLink room and watch its protocol health.",
			actions: /* @__PURE__ */ jsx(Btn, {
				onClick: askAgent,
				children: "Ask the chaos agent"
			})
		}),
		/* @__PURE__ */ jsxs("div", {
			className: "slch-root",
			children: [
				loadError ? /* @__PURE__ */ jsx(ErrorNotice, {
					title: "Cannot reach the harness backend",
					message: loadError
				}) : null,
				actionError ? /* @__PURE__ */ jsx(ErrorNotice, {
					message: actionError,
					onDismiss: () => setActionError(null)
				}) : null,
				!status ? loadError ? null : /* @__PURE__ */ jsx("p", {
					className: "slch-muted",
					children: "Loading…"
				}) : /* @__PURE__ */ jsxs("div", {
					className: `slch-grid${report ? " is-split" : ""}`,
					children: [/* @__PURE__ */ jsx("div", {
						className: "slch-stack",
						children: report ? /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(VerdictCard, {
							report,
							now,
							onStop: stop,
							stopping
						}), /* @__PURE__ */ jsx(ChecksCard, { report })] }) : /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(RunForm, {
							defaults: status.defaults,
							busy: starting,
							onStart: start
						}), /* @__PURE__ */ jsx(EmptyState, {
							icon: /* @__PURE__ */ jsx("span", {
								"aria-hidden": "true",
								children: "👻"
							}),
							title: "No chaos runs yet",
							subtitle: "Open Couch Arena or Stage Pulse, read the room code off the big screen, and start a run above."
						})] })
					}), report ? /* @__PURE__ */ jsxs("div", {
						className: "slch-stack",
						children: [
							current ? null : /* @__PURE__ */ jsx(RunForm, {
								defaults: status.defaults,
								busy: starting,
								onStart: start,
								compact: true
							}),
							/* @__PURE__ */ jsx(MetricsCard, { report }),
							/* @__PURE__ */ jsx(PhonesCard, { report }),
							/* @__PURE__ */ jsx(EventsCard, { report }),
							status.runs.length > 0 ? /* @__PURE__ */ jsx(HistoryCard, {
								runs: status.runs,
								selectedId: shownId,
								now,
								onSelect: (id) => {
									if (!isLive(current)) setSelectedId(id);
								}
							}) : null
						]
					}) : null]
				})
			]
		})
	] });
}
export { ChaosHarnessPage as default };
