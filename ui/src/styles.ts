// The page's own CSS, injected with the page. The dashboard's Tailwind only generates the classes
// its own pages use, so layout here relies on these rules and the host's theme variables.
export const CSS = `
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
`
