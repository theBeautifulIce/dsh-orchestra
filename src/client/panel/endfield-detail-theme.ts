/** Component treatments for the optional Endfield style. The classic styles and
 * graph geometry stay in their existing modules; every selector is local to an
 * opted-in Orchestra viewport, including dialogs in the browser's top layer. */
const scope = '.ops-panel-viewport[data-orchestra-style="endfield"]'

export const ENDFIELD_DETAIL_CSS = `
/* Real task counts provide the visual hierarchy; the workflow remains the diagram. */
${scope} .flow-monitor-head { border-top: 2px solid var(--orchestra-ink, #161616); padding-top: 16px; }
${scope} .flow-monitor-head h2 { font-weight: 750; }
${scope} .flow-monitor-counts { gap: 12px 32px; padding-block: 12px 18px; }
${scope} .flow-monitor-counts > span { display: inline-flex; align-items: baseline; gap: 8px; }
${scope} .flow-monitor-counts strong { font-size: 28px; font-weight: 800; line-height: 1.15; font-stretch: 112%; }
${scope} .flow-monitor-columns { background: var(--orchestra-chip, #E4E4E0); border-top-color: var(--orchestra-ink, #161616); color: var(--orchestra-ink, #161616); font-weight: 650; }
${scope} .flow-monitor-task { background: var(--orchestra-surface, #fff); }
${scope} .flow-monitor-title { font-weight: 700; }
${scope} :is(.flow-monitor-edges, .flow-monitor-arrow) { color: var(--orchestra-inkMuted, #5c5c5c); }
${scope} .flow-monitor-task-info progress { accent-color: var(--orchestra-ink, #161616); }
${scope} .flow-monitor-task-info progress::-webkit-progress-bar { background: var(--orchestra-chip, #E4E4E0); }
${scope} .flow-monitor-task-info progress::-webkit-progress-value { background: var(--orchestra-ink, #161616); }
${scope} .flow-monitor-task-info progress::-moz-progress-bar { background: var(--orchestra-ink, #161616); }
${scope} .flow-monitor-detail-link { text-decoration: underline; text-underline-offset: 3px; }
${scope} .flow-monitor-gap { background: var(--orchestra-chip, #E4E4E0); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-inkMuted, #5c5c5c); }

/* No size, padding or type-size overrides here: each monitor node remains 168 × 36. */
${scope} .flow-monitor-node { background: var(--orchestra-surface, #fff); border-color: var(--orchestra-ink, #161616); color: var(--orchestra-ink, #161616); clip-path: polygon(0 0, 100% 0, 100% calc(100% - 5px), calc(100% - 5px) 100%, 0 100%); }
${scope} .flow-monitor-node[data-tone="done"] { background: var(--orchestra-ink, #161616); color: var(--orchestra-on-ink, #fff); border-color: var(--orchestra-ink, #161616); }
${scope} .flow-monitor-node[data-tone="done"] :is(.flow-monitor-node-main small, .flow-monitor-node-fact) { color: var(--orchestra-on-ink, #fff); }
${scope} .flow-monitor-node[data-tone="active"] { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }
${scope} .flow-monitor-node[data-tone="blocked"] { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); border-style: dashed; }
${scope} .flow-monitor-node[data-tone="failed"] { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }
${scope} .flow-monitor-node[data-tone="failed"] .flow-monitor-node-fact { text-decoration: underline; text-underline-offset: 2px; font-weight: 700; }
${scope} .flow-monitor-node[data-tone="waiting"] { background: var(--orchestra-chip, #E4E4E0); color: var(--orchestra-inkMuted, #5c5c5c); border-color: var(--orchestra-inkMuted, #5c5c5c); border-style: dashed; }
${scope} .flow-monitor-node:is(:hover, :focus-visible) { outline: 2px solid currentColor; outline-offset: -3px; }
${scope} :is(.flow-monitor-note, .flow-monitor-note[data-tone="blocked"], .flow-monitor-note[data-tone="failed"]) { background: var(--orchestra-canvas, #F4F4F2); color: var(--orchestra-ink, #161616); border-left-color: var(--orchestra-ink, #161616); }
${scope} .flow-monitor-detail { background: var(--orchestra-canvas, #F4F4F2); }
${scope} .flow-inline { border-color: var(--orchestra-line, #D9D9D6); border-top: 2px solid var(--orchestra-ink, #161616); }
${scope} .flow-inline-tabs { border-color: var(--orchestra-ink, #161616); }
${scope} .flow-inline-tabs button { clip-path: none; }
${scope} .flow-inline-tabs button[aria-pressed="true"] { background: var(--orchestra-ink, #161616); color: var(--orchestra-on-ink, #fff); border-bottom-color: var(--orchestra-ink, #161616); font-weight: 700; }
${scope} .flow-inline-tabs button:focus-visible { outline-color: currentColor; outline-offset: -4px; }
${scope} .flow-inline-table th { background: var(--orchestra-canvas, #F4F4F2); color: var(--orchestra-inkMuted, #5c5c5c); font-weight: 650; }
${scope} .flow-inline-step-status > span { background: var(--orchestra-chip, #E4E4E0); color: var(--orchestra-ink, #161616); border: 1px solid var(--orchestra-line, #D9D9D6); }
${scope} .flow-inline-step-status > [data-tone="done"] { background: var(--orchestra-ink, #161616); color: var(--orchestra-on-ink, #fff); border-color: var(--orchestra-ink, #161616); }
${scope} .flow-inline-step-status > :is([data-tone="active"], [data-tone="blocked"], [data-tone="failed"]) { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }
${scope} .flow-inline-step-status > [data-tone="blocked"], ${scope} .flow-inline-step-status > [data-tone="waiting"] { border-style: dashed; }
${scope} .flow-inline-manage { background: var(--orchestra-accent, #FFFA00) !important; color: var(--orchestra-ink, #161616) !important; border-color: var(--orchestra-ink, #161616) !important; }
${scope} .flow-inline-manage:disabled { background: var(--orchestra-chip, #E4E4E0) !important; color: var(--orchestra-inkMuted, #5c5c5c) !important; border-color: var(--orchestra-line, #D9D9D6) !important; }

/* The global index and the task workspace share the same neutral work surfaces. */
${scope} :is(.local-center-tools, .task-toolbar, .task-launch-form) { background: var(--orchestra-surface, #fff); border-inline: 0; border-top-color: var(--orchestra-ink, #161616); border-bottom-color: var(--orchestra-line, #D9D9D6); }
${scope} .local-center-source-summary { font-variant-numeric: tabular-nums; }
${scope} .local-center-approval { border-inline: 0; border-top: 2px solid var(--orchestra-ink, #161616); border-bottom-color: var(--orchestra-line, #D9D9D6); }
${scope} .local-center-approval:is([data-priority="high"], [data-priority="urgent"], [data-priority="critical"]) { border-inline-start: 0; }
${scope} .local-center-approval .approval-type { color: var(--orchestra-ink, #161616); background: var(--orchestra-chip, #E4E4E0); }
${scope} .local-center-approval:is([data-priority="high"], [data-priority="urgent"], [data-priority="critical"]) .approval-type { background: var(--orchestra-accent, #FFFA00); }
${scope} .local-center .local-center-empty { border-color: var(--orchestra-inkMuted, #5c5c5c); background: var(--orchestra-surface, #fff); }
${scope} .task-column { background: var(--orchestra-canvas, #F4F4F2); border-inline: 0; border-top: 2px solid var(--orchestra-ink, #161616); border-bottom: 0; }
${scope} .task-column-title { color: var(--orchestra-ink, #161616); font-weight: 700; }
${scope} .task-column-title span { background: var(--orchestra-chip, #E4E4E0); color: var(--orchestra-ink, #161616); border: 0; }
${scope} .task-card { border-color: var(--orchestra-line, #D9D9D6); }
${scope} .task-card:hover { border-color: var(--orchestra-ink, #161616); }
${scope} .task-card[data-selected] { background: var(--orchestra-surface, #fff); border-color: var(--orchestra-ink, #161616); }
${scope} .task-card[data-selected] .task-card-status > :first-child { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); }
${scope} :is(.task-card-status > :first-child, .task-type-badge) { background: var(--orchestra-chip, #E4E4E0); color: var(--orchestra-ink, #161616); }
${scope} .task-card-attention { background: var(--orchestra-canvas, #F4F4F2); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }
${scope} .task-primary-button { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }
${scope} .task-primary-button:disabled { background: var(--orchestra-chip, #E4E4E0); color: var(--orchestra-inkMuted, #5c5c5c); border-color: var(--orchestra-line, #D9D9D6); }
${scope} .task-view-group button[aria-pressed="true"] { background: var(--orchestra-ink, #161616); color: var(--orchestra-on-ink, #fff); border-color: var(--orchestra-ink, #161616); }
${scope} .task-view-group button:focus-visible { outline-color: currentColor; outline-offset: -4px; }
${scope} .task-flow-picker [aria-pressed="true"] { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }
${scope} .task-flow-pick[aria-pressed="true"] > span:last-child { color: var(--orchestra-ink, #161616); }
${scope} .task-table th { background: var(--orchestra-canvas, #F4F4F2); }
${scope} .task-table tr[data-selected] { background: var(--orchestra-chip, #E4E4E0); }
${scope} .task-flow-steps .task-flow-step[aria-pressed="true"] { background: var(--orchestra-accent, #FFFA00); }
${scope} .task-flow-step[aria-pressed="true"] :is(.task-flow-step-number, .task-flow-step-result) { color: var(--orchestra-ink, #161616); }
${scope} .task-flow-step[data-tone="done"] .task-flow-step-number { background: var(--orchestra-ink, #161616); color: var(--orchestra-on-ink, #fff); }
${scope} .task-step-head [data-tone="done"] { padding-inline: 5px; background: var(--orchestra-ink, #161616); color: var(--orchestra-on-ink, #fff); }
${scope} .task-step-attention { background: var(--orchestra-canvas, #F4F4F2); color: var(--orchestra-ink, #161616); }
${scope} .task-step-attention:is([data-tone="blocked"], [data-tone="failed"]) { background: var(--orchestra-canvas, #F4F4F2); color: var(--orchestra-ink, #161616); border-inline-start: 2px solid var(--orchestra-ink, #161616); }

/* The inspector stays in its current DOM position and retains native dialog behavior. */
${scope} .task-inspector { border-color: var(--orchestra-ink, #161616); }
${scope} .task-inspector::backdrop { background: #16161680; }
${scope} :is(.task-inspector-top, .task-schedule-card) { background: var(--orchestra-canvas, #F4F4F2); }
${scope} .task-inspector-tabs button[aria-pressed="true"] { background: var(--orchestra-ink, #161616); color: var(--orchestra-on-ink, #fff); border-color: var(--orchestra-ink, #161616); }
${scope} .task-inspector-tabs button { clip-path: none; }
${scope} .task-inspector-tabs button:focus-visible { outline-color: currentColor; outline-offset: -4px; }
${scope} .task-run-history button:hover { background: var(--orchestra-chip, #E4E4E0); }
${scope} .task-run-history button[aria-current="true"] { background: var(--orchestra-accent, #FFFA00); }
${scope} .task-run-history button[aria-current="true"] small { color: var(--orchestra-ink, #161616); }

/* Overview: large real counts, quiet white areas and one compact attention fill. */
${scope} .ops-overview-signal { border: 0; border-top: 3px solid var(--orchestra-ink, #161616); border-bottom: 1px solid var(--orchestra-line, #D9D9D6); background: var(--orchestra-surface, #fff); }
${scope} .ops-overview-signal[data-tone] { border-color: var(--orchestra-ink, #161616); background: var(--orchestra-surface, #fff); }
${scope} .ops-overview-signal strong { justify-self: start; font-size: 44px; line-height: 1.15; font-weight: 800; font-stretch: 112%; color: var(--orchestra-ink, #161616); }
${scope} .ops-overview-signal:is([data-tone="warning"], [data-tone="blue"]) strong { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); padding-inline: 5px; }
${scope} .ops-overview-signal:is(:hover, :focus-visible) { background: var(--orchestra-canvas, #F4F4F2); }
${scope} .ops-overview-shortcut { border-inline: 0; border-top-color: var(--orchestra-ink, #161616); border-bottom-color: var(--orchestra-line, #D9D9D6); background: var(--orchestra-surface, #fff); }
${scope} .ops-overview-shortcut:hover { background: var(--orchestra-chip, #E4E4E0); border-color: var(--orchestra-ink, #161616); }
${scope} :is(.ops-overview-signal, .ops-overview-shortcut):focus-visible { outline-color: var(--orchestra-ink, #161616); outline-offset: -4px; }
${scope} .ops-overview .ops-surface { border-inline: 0; border-top: 2px solid var(--orchestra-ink, #161616); }
${scope} .ops-overview [data-overview-lane="finished"] .ops-surface-head > .ops-status { background: var(--orchestra-ink, #161616); color: var(--orchestra-on-ink, #fff); border-color: var(--orchestra-ink, #161616); }
${scope} .ops-overview [data-overview-lane="running"] .ops-surface-head > .ops-status { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }
${scope} .ops-overview-task-action { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }
${scope} .ops-overview-progress { background: var(--orchestra-chip, #E4E4E0); }
${scope} .ops-overview-progress > span { background: var(--orchestra-ink, #161616); }
${scope} .ops-overview-notice { background: var(--orchestra-surface, #fff); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }

/* Approvals and memory: preserve the full subject, evidence and action explanations. */
${scope} :is(.ops-decisions-page .ops-decision-card, .ops-memory-page .ops-memory-section) { border-inline: 0; border-top: 3px solid var(--orchestra-ink, #161616); border-bottom-color: var(--orchestra-line, #D9D9D6); background: var(--orchestra-surface, #fff); }
${scope} :is(.ops-decision-header h2, .ops-memory-section h2) { font-weight: 750; }
${scope} .ops-decision-state { background: var(--orchestra-chip, #E4E4E0); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }
${scope} .ops-decision-state[data-tone="warning"] { background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); border-color: var(--orchestra-ink, #161616); }
${scope} .ops-decision-state[data-tone="resolved"] { background: var(--orchestra-ink, #161616); color: var(--orchestra-on-ink, #fff); border-color: var(--orchestra-ink, #161616); }
${scope} :is(.ops-decision-subject, .ops-memory-detail) { background: var(--orchestra-canvas, #F4F4F2); border-left-color: var(--orchestra-ink, #161616); }
${scope} .ops-decision-subject-label { display: inline-block; padding: 1px 5px; background: var(--orchestra-accent, #FFFA00); color: var(--orchestra-ink, #161616); font-weight: 650; }
${scope} .ops-decision-option { background: var(--orchestra-canvas, #F4F4F2); border-inline: 0; border-top-color: var(--orchestra-line, #D9D9D6); border-bottom: 0; }
${scope} .ops-decision-confirmation { background: var(--orchestra-surface, #fff); border-color: var(--orchestra-ink, #161616); border-inline-start-width: 3px; }
${scope} :is(.ops-review-technical, .ops-memory-proposal-reason) { background: var(--orchestra-canvas, #F4F4F2); }
${scope} .ops-memory-entry-title { font-weight: 700; }
${scope} .ops-memory-layer { font-variant-numeric: tabular-nums; }
${scope} .ops-decision-card > p[style*="background"] { background: var(--orchestra-canvas, #F4F4F2) !important; color: var(--orchestra-ink, #161616) !important; border-inline-start: 2px solid var(--orchestra-ink, #161616); }
${scope} :is(.ops-decisions-page, .ops-memory-page, [aria-labelledby="workflow-editor-title"], [aria-labelledby="workflow-list-title"]) [role="alert"] { background: var(--orchestra-surface, #fff) !important; color: var(--orchestra-ink, #161616) !important; border: 1px solid var(--orchestra-ink, #161616); padding: 12px; }

/* Workflow canvases keep their existing dimensions, ports, hit targets and coordinates. */
${scope} [data-canvas-root] [data-canvas-surface] { background: var(--orchestra-canvas, #F4F4F2) !important; background-image: none !important; }
${scope} [data-canvas-root] div:has(> [data-canvas-surface]) { background: var(--orchestra-canvas, #F4F4F2) !important; }
${scope} [data-canvas-root] [data-node-id] { background: var(--orchestra-surface, #fff) !important; border-color: var(--orchestra-inkMuted, #5c5c5c) !important; color: var(--orchestra-ink, #161616); }
${scope} [data-canvas-root] [data-node-id]:has(> button[aria-pressed="true"]) { background: var(--orchestra-accent, #FFFA00) !important; border-color: var(--orchestra-ink, #161616) !important; }
${scope} [data-canvas-root] [data-node-id] > button[aria-pressed] { background: transparent !important; color: var(--orchestra-ink, #161616) !important; clip-path: none; }
${scope} [data-canvas-root] [data-edge-from] { stroke: var(--orchestra-inkMuted, #5c5c5c); }
${scope} [data-canvas-root] [data-runtime-edge="true"] { stroke: var(--orchestra-ink, #161616); }
${scope} [data-canvas-root] [data-node-handle] { border-color: var(--orchestra-ink, #161616) !important; background: var(--orchestra-surface, #fff) !important; }
${scope} [data-canvas-alert="true"] { background: var(--orchestra-surface, #fff) !important; color: var(--orchestra-ink, #161616) !important; border: 1px solid var(--orchestra-ink, #161616); }
${scope} .ops-workflow-controls > section { background: var(--orchestra-canvas, #F4F4F2); border-inline: 0; border-top-color: var(--orchestra-ink, #161616); }

@container orchestra-panel (max-width: 700px) {
  ${scope} .ops-overview-signal strong { justify-self: end; font-size: 36px; }
  ${scope} .flow-monitor-counts { gap: 10px 20px; }
  ${scope} .flow-monitor-counts strong { font-size: 24px; }
}
`
