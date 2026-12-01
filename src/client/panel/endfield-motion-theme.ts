const scope = '.ops-panel-viewport[data-orchestra-style="endfield"]'
const actions = ':is(.ops-button, .ops-review-button, .center-action, .task-quiet-button, .task-archive-toggle):not(.ops-button--link):not(.flow-monitor-focus-link)'
const records = ':is(.flow-monitor-task-main, .ops-overview-task, .task-card, .ops-overview-workflow, .ops-memory-entries > li)'

/** Motion is an optional presentation layer. Every base state is complete and
 * readable without animations, browser APIs, or JavaScript enhancement. */
export const ENDFIELD_MOTION_CSS = `
${scope} {
  --orchestra-snap: cubic-bezier(.16,1,.3,1);
  --orchestra-mech: cubic-bezier(.7,0,.2,1);
  --orchestra-ease: cubic-bezier(.2,.7,.1,1);
}
${scope} .ops-endfield-wordmark { display: inline-block; position: relative; }
${scope} .ops-wordmark-overlay { position: absolute; inset: 0; pointer-events: none; visibility: hidden; }
${scope} .ops-endfield-wordmark[data-scrambling=true] .ops-wordmark-text { color: transparent; }
${scope} .ops-endfield-wordmark[data-scrambling=true] .ops-wordmark-overlay { visibility: visible; }
/* No content is hidden until the local selection controller has measured it. */
${scope} [data-orchestra-selection=ready] { position: relative; isolation: isolate; }
${scope} [data-orchestra-selection=ready]::before {
  content: ""; position: absolute; left: 0; top: 0; z-index: -1; pointer-events: none;
  width: var(--orchestra-selection-width); height: var(--orchestra-selection-height);
  transform: translate(var(--orchestra-selection-x), var(--orchestra-selection-y));
  background: var(--orchestra-accent);
  clip-path: polygon(0 0,100% 0,100% calc(100% - 6px),calc(100% - 6px) 100%,0 100%);
}
${scope} [data-orchestra-selection=ready] :is(button[aria-current=page], button[aria-pressed=true]) {
  background: transparent; color: var(--orchestra-ink); border-color: transparent;
}
@media (prefers-reduced-motion: no-preference) {
  ${scope} [data-orchestra-selection=ready]::before { transition: transform 280ms var(--orchestra-mech); }
  ${scope} ${actions} {
    position: relative; isolation: isolate; overflow: hidden;
    transition: transform 100ms var(--orchestra-mech), color 140ms var(--orchestra-ease);
  }
  ${scope} ${actions}::before {
    content: ""; position: absolute; inset: 0; z-index: -1; pointer-events: none;
    background: var(--orchestra-accent); transform: translateX(-101%);
    transition: transform 280ms var(--orchestra-mech);
  }
  ${scope} ${actions}::after {
    content: ""; position: absolute; inset: 0;
    background: linear-gradient(90deg,transparent calc(50% - 1px),var(--orchestra-on-ink) 50%,transparent calc(50% + 1px)); pointer-events: none;
    transform: translateX(-100%); opacity: 0;
  }
  ${scope} ${actions}:is(:focus-visible,:active):not(:disabled) { background-color: var(--orchestra-chip); color: var(--orchestra-ink); }
  ${scope} ${actions}:is(:focus-visible,:active):not(:disabled)::before { transform: translateX(0); }
  ${scope} ${actions}:active:not(:disabled) { transform: translateY(1px) scale(.985); }
  ${scope} ${actions}:active:not(:disabled)::before { transition-duration: 100ms; }
  ${scope} ${actions}:disabled::before { transform: translateX(-101%); }
  ${scope} ${actions}[aria-busy=true] { background-image: repeating-linear-gradient(135deg,transparent 0 5px,#16161614 5px 7px); }
  ${scope} ${records} { transition: transform 250ms var(--orchestra-snap); }
  ${scope} :is(.ops-overview-signal,.ops-overview-shortcut) { position: relative; }
  ${scope} :is(.ops-overview-signal,.ops-overview-shortcut)::after {
    content: ""; position: absolute; top: -3px; left: 0; right: 0; height: 3px;
    background: var(--orchestra-accent); transform: scaleX(.12); transform-origin: left;
    transition: transform 400ms var(--orchestra-mech); pointer-events: none;
  }
  ${scope} :is(.ops-overview-signal,.ops-overview-shortcut):is(:focus-visible,:active)::after { transform: scaleX(1); }
  ${scope} :is(.ops-overview-signal > strong, .flow-monitor-counts strong) {
    background-image: linear-gradient(var(--orchestra-accent),var(--orchestra-accent));
    background-repeat: no-repeat; background-position: left bottom; background-size: 0 100%;
    transition: background-size 220ms var(--orchestra-mech);
  }
  ${scope} .ops-overview-signal:is(:focus-visible,:active) > strong { background-size: 100% 100%; }
  ${scope} :is(.ops-overview-progress > span,.flow-monitor-progressline > span) { transform-origin: left; }
  ${scope} .task-inspector::backdrop { animation: orchestra-backdrop-in 200ms var(--orchestra-mech); }
  ${scope} [data-orchestra-loading=true] { position: relative; padding-inline-start: 36px; }
  ${scope} [data-orchestra-loading=true]::before {
    content: ""; position: absolute; left: 0; top: .7em; width: 28px; height: 4px;
    background: var(--orchestra-ink); pointer-events: none;
  }
  ${scope} [data-orchestra-loading=true]::after {
    content: ""; position: absolute; left: 0; top: .7em; width: 8px; height: 4px;
    background: var(--orchestra-accent); pointer-events: none;
    animation: orchestra-loading 1200ms steps(24,end) infinite;
  }
  ${scope} :is(.ops-run-notes-success,[data-orchestra-result=success]) {
    background: linear-gradient(90deg,var(--orchestra-accent),var(--orchestra-accent)) left center / 0 100% no-repeat;
    animation: orchestra-receipt 600ms var(--orchestra-mech);
  }
  @keyframes orchestra-loading { from { transform: translateX(0); } to { transform: translateX(20px); } }
  @keyframes orchestra-receipt { 0% { background-size: 0 100%; } 50% { background-size: 100% 100%; } 100% { background-size: 0 100%; } }
  @keyframes orchestra-backdrop-in { from { opacity: 0; } to { opacity: 1; } }
  @keyframes orchestra-edge { 0% { transform: translateX(-100%); opacity: 0; } 12% { opacity: .8; } 100% { transform: translateX(100%); opacity: 0; } }
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  /* The yellow overlay moves underneath the real label; hover never blocks a click. */
  ${scope} ${actions}:hover:not(:disabled) { background-color: var(--orchestra-chip); color: var(--orchestra-ink); }
  ${scope} ${actions}:hover:not(:disabled)::before { transform: translateX(0); }
  ${scope} ${actions}:hover:not(:disabled)::after { animation: orchestra-edge 300ms var(--orchestra-mech); }
  ${scope} ${records}:hover { transform: translateX(3px); }
  ${scope} :is(.ops-overview-signal,.ops-overview-shortcut):hover::after { transform: scaleX(1); }
  ${scope} .ops-overview-signal:hover > strong, ${scope} .flow-monitor-counts strong:hover { background-size: 100% 100%; }
}
@media (prefers-reduced-motion: reduce), (forced-colors: active) {
  ${scope} .ops-wordmark-overlay { display: none !important; }
  ${scope} .ops-wordmark-text { color: inherit !important; }
  ${scope} [data-orchestra-selection]::before { display: none; }
  ${scope} :is(.ops-nav-button[aria-current=page],button[aria-pressed=true]) { background: var(--orchestra-accent); color: var(--orchestra-ink); }
}
@media (forced-colors: active) {
  ${scope} *, ${scope} *::before, ${scope} *::after { animation: none !important; transition: none !important; }
}
`
