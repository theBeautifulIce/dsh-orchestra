import { ENDFIELD_COLOR, THEMED_COLOR as COLOR } from './tokens.ts'
import { SAIRA_FONT_CSS } from './fonts/saira.ts'
import { ENDFIELD_DETAIL_CSS } from './endfield-detail-theme.ts'
import { ENDFIELD_MOTION_CSS } from './endfield-motion-theme.ts'

const endfield = '.ops-panel-viewport[data-orchestra-style="endfield"]'
const focus = '.local-center-focus[data-orchestra-style="endfield"]'
const variables = Object.entries(ENDFIELD_COLOR).map(([name, value]) => `--orchestra-${name}: ${value};`).join('\n')

/** Only the plugin boundary owns these variables; the host document is never themed. */
export const PANEL_THEME_CSS = `
${SAIRA_FONT_CSS}
.ops-panel-viewport .ops-shell-header { flex-wrap: wrap; }
.ops-panel-viewport .ops-shell-header-actions { display: flex; align-items: center; justify-content: flex-end; gap: 12px; flex-wrap: wrap; min-width: 0; }
.ops-panel-viewport .ops-style-control { display: grid; gap: 4px; min-width: 0; }
.ops-panel-viewport .ops-style-switch { display: inline-flex; align-items: stretch; padding: 3px; gap: 3px; border: 1px solid ${COLOR.line}; border-radius: 8px; background: ${COLOR.sidebar}; }
.ops-panel-viewport .ops-style-choice { min-height: 36px; padding: 7px 11px; border: 1px solid transparent; border-radius: 5px; background: transparent; color: ${COLOR.inkMuted}; font: inherit; font-size: 12px; font-weight: 550; white-space: nowrap; cursor: pointer; }
.ops-panel-viewport .ops-style-choice[aria-pressed=true] { background: ${COLOR.surface}; color: ${COLOR.link}; border-color: ${COLOR.line}; font-weight: 700; }
.ops-panel-viewport .ops-style-choice:focus-visible { outline-offset: -2px; }
.ops-panel-viewport .ops-style-storage-note { max-width: 26em; font-size: 12px; color: ${COLOR.inkMuted}; }
${endfield}, ${focus} {
  ${variables}
  --orchestra-ui-font: "Orchestra Saira", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  --orchestra-cut: 8px;
  background: var(--orchestra-canvas) !important; color: var(--orchestra-ink) !important;
  font-family: var(--orchestra-ui-font) !important; font-size: 15px !important;
  font-variant-numeric: tabular-nums; color-scheme: light;
}
/* A light paper surface and a single dark command bar are sufficient framing. */
${endfield} *, ${endfield} *::before, ${endfield} *::after { border-radius: 0 !important; box-shadow: none !important; }
${endfield} :is(button, input, select, textarea) { font-family: var(--orchestra-ui-font); }
${endfield} :is(h1, h2, h3, strong) { font-weight: 700; }
${endfield} :is(.ops-page h1, .local-center-header h1) { font-size: clamp(28px, 3cqi, 36px); letter-spacing: 0; font-weight: 800; line-height: 1.35; }
${endfield} .ops-shell-header { background: var(--orchestra-ink); border-color: var(--orchestra-ink); color: var(--orchestra-on-ink); min-height: 68px; }
${endfield} .ops-breadcrumb { color: #c7c7c4; }
${endfield} .ops-breadcrumb strong { color: var(--orchestra-on-ink); font-weight: 700; }
${endfield} .ops-connection-state { border: 1px solid #626260; background: transparent; color: var(--orchestra-on-ink); }
${endfield} .ops-connection-state[data-tone=warning] { background: var(--orchestra-accent); border-color: var(--orchestra-accent); color: var(--orchestra-ink); }
${endfield} .ops-connection-state[data-tone=info] { border-style: dashed; }
${endfield} .ops-style-switch { background: transparent; border-color: #626260; }
${endfield} .ops-style-choice { color: #e4e4e0; min-height: 36px; }
${endfield} .ops-style-choice[aria-pressed=true] { background: var(--orchestra-accent); color: var(--orchestra-ink); border-color: var(--orchestra-accent); }
${endfield} .ops-style-choice:hover:not([aria-pressed=true]) { background: #3a3a38; color: var(--orchestra-on-ink); }
${endfield} .ops-style-storage-note { color: #e4e4e0; }
${endfield} .ops-shell-sidebar { border-color: var(--orchestra-line); }
${endfield} .ops-shell-identity { border-bottom: 1px solid var(--orchestra-line); margin-bottom: 22px; }
${endfield} .ops-shell-brand { font-size: 19px; font-weight: 800; font-stretch: 125%; letter-spacing: .02em; text-transform: uppercase; gap: 8px; }
${endfield} .ops-brand-mark { color: var(--orchestra-ink); }
${endfield} .ops-brand-mark rect { rx: 0; }
${endfield} .ops-brand-mark path { stroke-linecap: butt; }
${endfield} .ops-shell-caption { margin-top: 8px; }
${endfield} .ops-nav-group-label { color: var(--orchestra-inkMuted); }
${endfield} .ops-nav-button { color: var(--orchestra-ink); font-weight: 550; padding-inline-end: 20px; }
${endfield} .ops-nav-button:hover, ${endfield} .ops-settings-menu button:hover { background: var(--orchestra-chip); color: var(--orchestra-ink); }
${endfield} .ops-nav-button[aria-current=page], ${endfield} .ops-settings-menu button[aria-current=location] { background: var(--orchestra-accent); color: var(--orchestra-ink); font-weight: 750; }
${endfield} .ops-nav-button[aria-current=page] { clip-path: polygon(0 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%); }
${endfield} .ops-panel-content-inner { padding-block-start: 34px; }
${endfield} :is(.ops-page-header, .local-center-header) { padding-bottom: 22px; border-bottom: 1px solid var(--orchestra-ink); }
${endfield} .local-center-eyebrow, ${endfield} .ops-overview-eyebrow { display: none; }
${endfield} :is(.ops-page-header h1, .local-center-header h1)::before {
  content: var(--orchestra-page-label, "// ORCHESTRA"); display: block; margin-bottom: 9px;
  font-size: 12px; line-height: 1.5; font-stretch: 125%; letter-spacing: .14em; font-weight: 650; color: var(--orchestra-inkMuted);
}
${endfield} [data-panel-route=overview] { --orchestra-page-label: "// OVERVIEW"; }
${endfield} [data-panel-route=tasks] { --orchestra-page-label: "// TASKS"; }
${endfield} [data-panel-route=decisions] { --orchestra-page-label: "// APPROVALS"; }
${endfield} [data-panel-route=effects] { --orchestra-page-label: "// VERIFICATION"; }
${endfield} [data-panel-route=workflows] { --orchestra-page-label: "// WORKFLOWS"; }
${endfield} [data-panel-route=activity] { --orchestra-page-label: "// ACTIVITY"; }
${endfield} [data-panel-route=collaboration] { --orchestra-page-label: "// COLLABORATION"; }
${endfield} [data-panel-route=memory] { --orchestra-page-label: "// MEMORY"; }
${endfield} [data-panel-route=settings] { --orchestra-page-label: "// SETTINGS"; }
/* Keep the small contour in empty paper, away from text and operational data. */
${endfield} .ops-shell-sidebar {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='340' viewBox='0 0 240 340' fill='none' stroke='%23161616' stroke-opacity='.065'%3E%3Cpath d='M-40 340C90 280-50 230 95 170S180 35 270 0M-25 340C115 280-25 230 120 170S205 35 295 0M0 340C140 280 0 230 145 170S230 35 320 0M25 340C165 280 25 230 170 170S255 35 345 0M50 340C190 280 50 230 195 170S280 35 370 0'/%3E%3C/svg%3E");
  background-position: left bottom; background-size: 214px 300px; background-repeat: no-repeat;
}
${endfield} .ops-surface { border-inline: 0; border-top: 2px solid var(--orchestra-ink); border-bottom: 1px solid var(--orchestra-line); }
${endfield} .ops-surface-head { background: var(--orchestra-surface); }
${endfield} .ops-settings-section > .ops-surface > .ops-surface-head { background: var(--orchestra-surface); }
${endfield} :is(.ops-surface-head h2, .flow-monitor-head h2) { font-weight: 750; }
${endfield} :is(.ops-button, .ops-review-button, .center-action, .task-quiet-button, button:not([class]):not([style]):not(:where(.orc-map *, .run-usage *))) {
  background-color: var(--orchestra-chip); border-color: transparent; color: var(--orchestra-ink);
  padding-inline-end: calc(12px + var(--orchestra-cut)); font-weight: 650;
  clip-path: polygon(0 0,100% 0,100% calc(100% - var(--orchestra-cut)),calc(100% - var(--orchestra-cut)) 100%,0 100%);
}
${endfield} :is(.ops-button, .ops-review-button, .center-action, .task-quiet-button, button:not([class]):not([style]):not(:where(.orc-map *, .run-usage *))):hover:not(:disabled) {
  background-color: var(--orchestra-accent); border-color: transparent; color: var(--orchestra-ink);
}
${endfield} .ops-button--primary { background: var(--orchestra-ink); color: var(--orchestra-on-ink); border-color: var(--orchestra-ink); }
${endfield} .ops-button--primary:hover:not(:disabled) { background: var(--orchestra-accent); color: var(--orchestra-ink); border-color: transparent; }
${endfield} .ops-button--link { background: transparent; text-decoration: underline; text-underline-offset: 4px; }
${endfield} :is(.ops-button, .ops-review-button, .center-action, .task-quiet-button):disabled { color: var(--orchestra-inkMuted); background: var(--orchestra-chip); opacity: .6; }
${endfield} :is(.ops-field, .local-center-tools input:not([type=checkbox]), .local-center-tools select) { border-color: #91918c; background-color: var(--orchestra-surface); }
${endfield} :is(input, select, textarea):focus-visible { outline: 2px solid var(--orchestra-ink); outline-offset: 2px; }
${endfield} :is(button, a, summary):focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
${endfield} .ops-skip-link:focus-visible { outline-offset: -4px; }
${endfield} .ops-shell-header :is(button, a):focus-visible { outline-color: currentColor; }
${endfield} .ops-tabs button[aria-pressed=true] { background: var(--orchestra-ink); color: var(--orchestra-on-ink); border-color: var(--orchestra-ink); }
${endfield} .ops-table th { background: var(--orchestra-chip); color: var(--orchestra-inkMuted); }
${endfield} .ops-table tbody tr:hover { background: var(--orchestra-canvas); }
${endfield} .ops-status { background: var(--orchestra-chip); color: var(--orchestra-ink); border-color: var(--orchestra-line); }
${endfield} .ops-status[data-tone=on] { background: var(--orchestra-ink); color: var(--orchestra-on-ink); border-color: var(--orchestra-ink); }
${endfield} .ops-status[data-tone=off] { background: transparent; color: var(--orchestra-inkMuted); border-style: dashed; }
${endfield} .ops-status[data-tone=info] { background: var(--orchestra-accent); color: var(--orchestra-ink); border-color: var(--orchestra-ink); }
${endfield} .ops-connection-notice { background: var(--orchestra-accent); color: var(--orchestra-ink); border-color: var(--orchestra-ink); }
${endfield} .local-center-tools { background: var(--orchestra-chip); border: 0; padding: 12px; }
${endfield} .local-center-source-summary { font-stretch: 112%; }
${endfield} .local-center-approval { border-inline: 0; border-top: 2px solid var(--orchestra-ink); }
${endfield} .local-center-approval .approval-type { background: var(--orchestra-accent); color: var(--orchestra-ink); }
${endfield} .local-center-empty { border: 1px dashed var(--orchestra-inkMuted); background: var(--orchestra-surface); }
${focus} .local-center-back { background: var(--orchestra-ink); color: var(--orchestra-on-ink); border-color: var(--orchestra-line); font-family: var(--orchestra-ui-font); }
${focus} .local-center-back button { color: var(--orchestra-on-ink); padding-inline: 12px; border-radius: 0; }
${focus} .local-center-back button:hover { background: var(--orchestra-accent); color: var(--orchestra-ink); }
${focus} .local-center-back button:focus-visible { outline-color: currentColor; outline-offset: -2px; }
@media (forced-colors: none) {
  ${endfield} input[type=checkbox]:not([role=switch]):is(:checked,:indeterminate) { background: var(--orchestra-ink); border-color: var(--orchestra-ink); color: var(--orchestra-on-ink); }
  ${endfield} input[type=checkbox][role=switch] { background: linear-gradient(var(--orchestra-surface),var(--orchestra-surface)) 3px center/12px 12px no-repeat var(--orchestra-inkMuted); }
  ${endfield} input[type=checkbox][role=switch]:checked { background: linear-gradient(var(--orchestra-ink),var(--orchestra-ink)) calc(100% - 3px) center/12px 12px no-repeat var(--orchestra-accent); border-color: var(--orchestra-ink); }
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  ${endfield} :is(.ops-button, .ops-nav-button, .ops-style-choice, .center-action) { transition: background-color 140ms cubic-bezier(.7,0,.2,1), color 140ms cubic-bezier(.7,0,.2,1); }
}
@media (hover: none) {
  ${endfield} .ops-button--primary { background: var(--orchestra-accent); color: var(--orchestra-ink); }
  .ops-panel-viewport .ops-style-choice { min-height: 44px; }
}
@media (prefers-reduced-motion: reduce) {
  ${endfield} *, ${endfield} *::before, ${endfield} *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
}
@media (forced-colors: active) {
  ${endfield} :is(button, a) { clip-path: none !important; }
  ${endfield} .ops-shell-sidebar { background-image: none; }
  ${endfield} :is(.ops-nav-button[aria-current=page], .ops-style-choice[aria-pressed=true]) { outline: 2px solid Highlight; outline-offset: -3px; }
}
@container orchestra-panel (max-width: 700px) {
  .ops-panel-viewport .ops-shell-header-actions { gap: 8px; }
  ${endfield} .ops-shell-sidebar { background-image: none; }
  ${endfield} .ops-shell-identity { border: 0; margin-bottom: 0; }
  ${endfield} .ops-shell-header { min-height: 64px; }
  ${endfield} .ops-panel-content-inner { padding-block-start: 24px; }
  ${endfield} :is(.ops-page-header, .local-center-header) { padding-bottom: 18px; }
}
@container orchestra-panel (max-width: 420px) {
  .ops-panel-viewport .ops-shell-header { align-items: flex-start; }
  .ops-panel-viewport .ops-shell-header-actions { flex: 1 1 180px; }
  .ops-panel-viewport .ops-style-choice { padding-inline: 9px; }
}
${ENDFIELD_DETAIL_CSS}
${ENDFIELD_MOTION_CSS}
`
