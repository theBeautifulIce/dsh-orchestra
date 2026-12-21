import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'

const TASK_DETAIL_CONTROLS_CSS = `
.task-type-badge { display: inline-flex; padding: 1px 6px; align-items: center; background: #eef2f7; color: #34465f; border-radius: 5px; }
.task-run-facts { display: flex; flex-wrap: wrap; gap: 7px 16px; margin: 0; padding: 7px 0; }
.task-run-facts dd { margin: 0; font-weight: 600; }
.task-flow-empty { margin: 0; padding: 9px 12px; overflow-wrap: anywhere; color: ${COLOR.inkMuted}; }
.task-quiet-button { min-height: 44px; padding: 8px 14px; border-radius: 8px; border: 1px solid ${COLOR.line}; background: ${COLOR.surface}; color: ${COLOR.ink}; font: inherit; cursor: pointer; }
.task-quiet-button:hover { border-color: #91a5be; }
.task-run-facts dt { color: ${COLOR.inkMuted}; font-size: ${FONT_PX.menu}px; }
`

export const TASK_WORKSPACE_CSS = `
${TASK_DETAIL_CONTROLS_CSS}
.task-workspace { min-width: 0; }
.task-list { container-type: inline-size; container-name: task-list; display: grid; grid-template-columns: minmax(0,1fr); gap: 20px; min-width: 0; }
.task-scope { margin: 0 0 5px; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.menu}px; }
.task-page-header { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 8px; }
.task-launch-form { display: flex; align-items: end; flex-wrap: wrap; gap: 12px; border: 1px solid ${COLOR.line}; border-radius: 12px; padding: 20px; }
.task-launch-form label { display: grid; gap: 3px; font-size: ${FONT_PX.menu}px; }
.task-launch-form input, .task-launch-form select, .task-launch-form button { max-width: 100%; min-height: 44px; padding: 8px 12px; font: inherit; background: ${COLOR.surface}; border: 1px solid ${COLOR.line}; border-radius: 5px; }
.task-launch-form p { margin: 0; flex-basis: 100%; color: ${COLOR.inkMuted}; }
.task-toolbar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 12px 16px; border: 1px solid ${COLOR.line}; border-radius: 12px; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.menu}px; }
.task-toolbar > span { margin-right: auto; }
.task-toolbar label, .task-date-range { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.task-toolbar select, .task-toolbar input[type=date], .task-view-group button, .task-flow-view button { min-height: 44px; padding: 8px 12px; background: ${COLOR.surface}; border: 1px solid ${COLOR.line}; border-radius: 6px; color: ${COLOR.ink}; font: inherit; }
.task-quick-actions { display:flex; flex-wrap:wrap; align-items:center; gap:4px; margin-block:5px; }
.task-quick-actions button { min-height:30px; padding:3px 9px; border:1px solid ${COLOR.line}; border-radius:6px; background:${COLOR.surface}; color:${COLOR.ink}; font:inherit; font-size:13px; cursor:pointer; }
.task-quick-actions button:disabled { opacity:.5; cursor:default; }
.task-quick-actions button[data-task-danger]:not(:disabled),.task-quick-actions [role=alert] { color:${COLOR.danger}; }
.task-quick-actions button:focus-visible { outline:2px solid ${COLOR.link}; outline-offset:2px; }
.task-trash-confirm { display:flex; flex-wrap:wrap; gap:5px; align-items:center; flex-basis:100%; padding:6px 0; }
.task-trash-confirm span,.task-quick-actions [role=alert] { flex-basis:100%; overflow-wrap:anywhere; }
.task-archive-toggle { margin-left: auto; }
.task-view-group { display: flex; flex-wrap: wrap; gap: 4px; }
.task-view-group button, .task-flow-view button { cursor: pointer; }
.task-view-group [aria-pressed=true], .task-flow-picker [aria-pressed=true] { background: #edf3ff; border-color: #a5bdec; color: ${COLOR.link}; font-weight: 650; }
.task-search { display: flex; gap: 6px; min-width: 0; max-width: 100%; }
.task-search input { box-sizing: border-box; max-width: 100%; }
.task-board-scroll { container-type: inline-size; overflow-x: auto; min-width: 0; padding: 1px 1px 5px; }
.task-board > .task-column:only-child { grid-column: 1 / -1; }
.task-board { display: grid; grid-template-columns: repeat(4, minmax(140px, 1fr)); gap: 14px; align-items: stretch; }
.task-column { min-width: 0; min-height: 258px; display: flex; flex-direction: column; gap: 12px; padding: 12px; background: #f8fafc; border: 1px solid ${COLOR.line}; border-radius: 12px; }
.task-column-title { display: flex; align-items: center; justify-content: space-between; gap: 5px; min-height: 27px; margin: 0 0 1px; padding-bottom: 7px; border-bottom: 1px solid ${COLOR.line}; font-size: ${FONT_PX.body}px; }
.task-column-title span { min-width: 20px; text-align: center; padding: 0 3px; border: 1px solid ${COLOR.line}; border-radius: 5px; color: ${COLOR.inkMuted}; background: ${COLOR.surface}; font-size: ${FONT_PX.helper}px; font-variant-numeric: tabular-nums; }
.task-column-empty { margin: 12px 0; text-align: center; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.task-card { position: relative; min-width: 0; border: 1px solid ${COLOR.line}; border-radius: 12px; padding: 16px; background: ${COLOR.surface}; overflow-wrap: anywhere; }
.task-card:hover { border-color: #a5bdec; box-shadow: 0 3px 12px #11182708; }
.task-card[data-selected] { background: #edf3ff; border-color: ${COLOR.link}; }
.task-card-title { margin: 7px 0 5px; }
.task-card-title button::after { content: ''; position: absolute; inset: 0; border-radius: 12px; }
.task-card-title button:focus-visible::after { outline: 2px solid ${COLOR.link}; outline-offset: 1px; }
.task-card-status, .task-card-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 9px; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.task-card-status { justify-content: space-between; }
.task-card-status > :first-child { padding: 1px 5px; border-radius: 4px; background: #f2f4f6; font-weight: 650; }
.task-card-reason { margin: 5px 0 0; font-size: ${FONT_PX.menu}px; color: ${COLOR.inkMuted}; }
.task-card-type { margin: 3px 0; font-size: ${FONT_PX.helper}px; color: ${COLOR.inkMuted}; }
.task-card-attention { display: grid; gap: 2px; margin-top: 8px; padding: 5px 6px; border: 1px solid #eee2cc; border-radius: 5px; background: #fff9ee; color: ${COLOR.warning}; font-size: ${FONT_PX.helper}px; }
.task-card-meta { margin-top: 8px; padding-top: 7px; border-top: 1px solid ${COLOR.line}; }
.task-card-primary { position: relative; z-index: 1; margin-top: 10px; }
.ops-panel-viewport .task-primary-button { width: 100%; max-width: 100%; white-space: normal; text-align: left; color: ${COLOR.link}; border-color: #cbd9ee; background: ${COLOR.selected}; }
.task-primary-button:focus-visible { outline: 2px solid ${COLOR.link}; outline-offset: 2px; }
.task-card-steps { position: relative; z-index: 1; margin-top: 8px; }
.task-card-steps button:focus-visible { outline: 2px solid ${COLOR.link}; outline-offset: 2px; }
.task-board-step-groups details { border-top: 1px solid ${COLOR.line}; }
.task-board-step-groups summary { padding: 6px 0; cursor: pointer; overflow-wrap: anywhere; }
.task-board-step-groups summary:focus-visible { outline: 2px solid ${COLOR.link}; outline-offset: 2px; }
.task-board-step-groups summary small { display: block; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.task-board-step-groups details ul { margin-inline-start: 10px; }
.task-step-overview { display: grid; gap: 0; list-style: none; margin: 0; padding: 0; }
.task-step-overview li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 7px; min-width: 0; padding: 6px 0; border-top: 1px solid ${COLOR.line}; overflow-wrap: anywhere; }
.task-step-overview li > * { min-width: 0; max-width: 100%; }
.task-step-overview-status, .task-step-overview small { color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.task-step-overview [data-tone=active] .task-step-overview-status { color: ${COLOR.link}; }
.task-step-overview [data-tone=blocked] .task-step-overview-status { color: ${COLOR.warning}; }
.task-step-overview [data-tone=failed] .task-step-overview-status { color: ${COLOR.danger}; }
.task-step-waiting { flex-basis: 100%; }
.task-card-steps > div { margin-top: 6px; }
.task-queue-groups { display: grid; gap: 10px; }
.task-queue-groups h3 { margin: 0; font-size: ${FONT_PX.body}px; }
.task-queue-groups .task-step-overview li { padding: 7px 12px; }
@container (max-width: 720px) { .task-board { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container (max-width: 420px) { .task-board { grid-template-columns: minmax(0, 1fr); } .task-column { min-height: 0; } }
.task-table-scroll { overflow-x: auto; border: 1px solid ${COLOR.line}; border-radius: 12px; }
.task-table { width: 100%; min-width: 530px; border-collapse: collapse; font-size: ${FONT_PX.menu}px; text-align: left; }
.task-table th, .task-table td { padding: 14px 16px; border-bottom: 1px solid ${COLOR.line}; overflow-wrap: anywhere; }
.task-table th { background: #f8fafc; }
.task-table tr[data-selected] { background: #f1f6fd; }
.task-table small { display: block; font-size: ${FONT_PX.helper}px; color: ${COLOR.inkMuted}; }
.task-link { border: 0; padding: 0; color: ${COLOR.link}; background: transparent; font: inherit; font-weight: 650; cursor: pointer; text-align: left; }
.task-page-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.task-plan-entry { display: grid; grid-template-columns: minmax(0,1fr); justify-items: start; min-width: 0; }
.task-plan-entry > details[open] { min-width:0; width: min(100%, 720px); box-sizing: border-box; }
.task-plan-entry summary { cursor: pointer; }
/* Quiet, dense monitor. Technical identifiers live in the expanded view. */
.flow-monitor { display:grid; min-width:0; gap:0; }
.flow-monitor-head { display:flex; align-items:baseline; justify-content:space-between; gap:10px; flex-wrap:wrap; padding-block-end:8px; }
.flow-monitor-head > div { display:flex; align-items:baseline; flex-wrap:wrap; gap:8px; }
.flow-monitor-head h2 { margin:0; font-size:${FONT_PX.section}px; }
.flow-monitor-head p,.flow-monitor-head > span,.flow-monitor-muted { margin:0; color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; }
.flow-monitor-counts { display:flex; gap:18px; flex-wrap:wrap; padding:7px 0 11px; }
.flow-monitor-counts > span { color:${COLOR.inkMuted}; font-size:${FONT_PX.menu}px; }
.flow-monitor-counts strong { color:${COLOR.ink}; margin-inline-start:5px; font-variant-numeric:tabular-nums; }
.flow-monitor-columns,.flow-monitor-task-main { display:grid; grid-template-columns:minmax(168px,26%) minmax(0,1fr); align-items:center; }
.flow-monitor-columns { font-size:${FONT_PX.helper}px; color:${COLOR.inkMuted}; background:#f5f7fa; border-block:1px solid ${COLOR.line}; }
.flow-monitor-columns > span { padding:7px 12px; }
.flow-monitor-task { border-block-end:1px solid ${COLOR.line}; background:${COLOR.surface}; min-width:0; }
.flow-monitor-task-main { min-height:84px; }
.flow-monitor-task-info { min-width:0; padding:12px; display:grid; align-content:center; justify-items:start; gap:6px; }
.flow-monitor-task-titleline { display:flex; align-items:baseline; gap:5px; min-width:0; width:100%; }
.flow-monitor-title { margin:0; flex:1; min-width:0; font-size:${FONT_PX.body}px; font-weight:600; color:${COLOR.ink}; max-width:100%; overflow:hidden; overflow-wrap:anywhere; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; line-height:1.35; }
.flow-monitor-task-state { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:2px 6px; width:100%; color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; }
.flow-monitor-fraction { white-space:nowrap; font-variant-numeric:tabular-nums; }
.flow-monitor-progressline { display:flex; align-items:center; gap:8px; width:100%; min-height:20px; }
.flow-monitor-task-info progress { display:block; flex:1; width:0; min-width:28px; height:3px; accent-color:${COLOR.link}; }
.flow-monitor-detail-link { font:inherit; font-size:${FONT_PX.helper}px; background:transparent; border:0; color:${COLOR.link}; padding:2px 0; min-height:28px; white-space:nowrap; flex:none; cursor:pointer; }
.flow-monitor-detail-link:hover { text-decoration:underline; }
.flow-monitor .task-quiet-button { min-height:30px; padding:3px 8px; font-size:${FONT_PX.helper}px; }
.flow-monitor-task-body { padding:10px 12px; display:grid; grid-template-columns:minmax(0,1fr); gap:6px; min-width:0; }
.flow-monitor-flow-head { display:flex; align-items:center; justify-content:space-between; gap:8px; min-width:0; }
.flow-monitor-flow-head:empty { display:none; }
.flow-monitor-meta { flex:none; white-space:nowrap; font-size:${FONT_PX.helper}px; color:${COLOR.inkMuted}; }
.flow-monitor-run { min-width:0; }
.flow-monitor-run header { font-size:${FONT_PX.helper}px; color:${COLOR.inkMuted}; display:flex; gap:6px; }
.flow-monitor-strip { overflow:auto; min-width:0; max-width:100%; max-height:200px; }
.flow-monitor-graph { position:relative; flex:none; }
.flow-monitor-edges { position:absolute; inset:0; color:#a5afbf; pointer-events:none; }
.flow-monitor-node { box-sizing:border-box; position:absolute; display:flex; flex-direction:column; justify-content:center; align-items:flex-start; gap:1px; text-align:left; padding:2px 6px; border:1px solid ${COLOR.line}; border-radius:6px; background:${COLOR.surface}; color:${COLOR.ink}; font:inherit; cursor:pointer; overflow:hidden; }
.flow-monitor-node-main { display:flex; align-items:center; gap:4px; width:100%; min-width:0; line-height:14px; }
.flow-monitor-node-main i { font:inherit; flex:none; font-size:12px; }
.flow-monitor-node-main strong { flex:1; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-weight:600; font-size:${FONT_PX.helper}px; }
.flow-monitor-node-main small { flex:none; color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; font-variant-numeric:tabular-nums; }
.flow-monitor-node-fact { width:100%; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; line-height:14px; font-size:${FONT_PX.helper}px; }
.flow-monitor-note { margin:0; padding:6px 8px; border-left:2px solid ${COLOR.line}; background:#f8fafc; border-radius:0 4px 4px 0; font-size:${FONT_PX.helper}px; line-height:1.65; color:${COLOR.inkMuted}; overflow-wrap:anywhere; white-space:pre-wrap; }
.flow-monitor-note[data-tone=blocked] { color:${COLOR.warning}; border-color:#d5b67c; background:#fffbf2; }
.flow-monitor-note[data-tone=failed] { color:${COLOR.danger}; border-color:#dca7ab; background:#fff7f7; }
.flow-monitor-linear { display:flex; align-items:center; width:max-content; padding:3px; }
.flow-monitor-linear-item { display:flex; align-items:center; flex:none; }
.flow-monitor-linear .flow-monitor-node { position:static; width:168px; height:36px; }
.flow-monitor-arrow { color:#a5afbf; padding:0 5px; }
.flow-monitor-gap { font:inherit; font-size:${FONT_PX.helper}px; color:${COLOR.inkMuted}; background:#f8fafc; border:1px dashed ${COLOR.line}; padding:5px; cursor:pointer; border-radius:4px; }
.flow-monitor-strip-actions { display:flex; flex-wrap:wrap; align-items:center; gap:6px; color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; padding:4px 3px; }
.flow-monitor-node[data-tone=done] { background:#fafafa; border-color:#d7d9df; color:${COLOR.ink}; }
.flow-monitor-node[data-tone=active] { background:#f1f5ff; border-color:#7599e0; color:${COLOR.link}; box-shadow:inset 3px 0 ${COLOR.link}; }
.flow-monitor-node[data-tone=blocked] { background:#fffbf2; border-color:#e9d1a3; color:${COLOR.warning}; }
.flow-monitor-node[data-tone=failed] { background:#fff6f6; border-color:#e7b0b0; color:${COLOR.danger}; }
.flow-monitor-node[data-tone=waiting] { background:#fafbfc; color:${COLOR.inkMuted}; }
.flow-monitor button:focus-visible,.flow-monitor-strip:focus-visible { outline:2px solid ${COLOR.link}; outline-offset:1px; }
.flow-monitor-warning { color:${COLOR.warning}; font-size:${FONT_PX.helper}px; margin:4px 0; }
.flow-monitor-detail { padding:12px; border-block-start:1px solid ${COLOR.line}; min-width:0; background:#f8fafc; }
/* Expanded row: one flat information surface, no nested picker or repeated diagram. */
.flow-inline { container:flow-detail / inline-size; display:grid; gap:14px; min-width:0; background:${COLOR.surface}; padding:16px; border:1px solid ${COLOR.line}; border-radius:8px; }
.flow-inline-bar { display:grid; gap:10px; min-width:0; }
.flow-inline-tabs,.flow-inline-actions { display:flex; flex-wrap:wrap; gap:6px; align-items:center; min-width:0; }
.flow-inline-tabs { border-bottom:1px solid ${COLOR.line}; }
.flow-inline-actions { justify-content:flex-end; }
.flow-inline button,.flow-inline select { box-sizing:border-box; max-width:100%; min-height:36px; font:inherit; color:${COLOR.ink}; background:${COLOR.surface}; border:1px solid ${COLOR.line}; border-radius:6px; padding:6px 10px; cursor:pointer; font-size:${FONT_PX.menu}px; }
.flow-inline button:disabled { color:${COLOR.inkMuted}; cursor:not-allowed; }
.flow-inline-tabs button { min-height:40px; border:0; border-radius:0; border-bottom:2px solid transparent; padding:8px 12px; color:${COLOR.inkMuted}; }
.flow-inline-tabs button[aria-pressed=true] { color:${COLOR.link}; border-bottom-color:${COLOR.link}; font-weight:600; }
.flow-inline select { max-width:260px; min-width:0; }
.flow-inline-actions label { display:flex; align-items:center; gap:8px; min-width:0; max-width:100%; }
.flow-inline-actions label,.flow-inline-facts,.flow-monitor-origin { color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; overflow-wrap:anywhere; }
.flow-inline-facts { display:flex; gap:6px 16px; flex-wrap:wrap; padding-bottom:2px; }
.flow-inline-table { overflow:auto; max-width:100%; border:1px solid ${COLOR.line}; border-radius:6px; }
.flow-inline-table table { width:100%; table-layout:fixed; border-collapse:collapse; text-align:left; font-size:${FONT_PX.body}px; line-height:1.65; }
.flow-inline-table th { color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; font-weight:550; background:#f8fafc; }
.flow-inline-table th:nth-child(1) { width:24%; }
.flow-inline-table th:nth-child(2) { width:17%; }
.flow-inline-table th:nth-child(4) { width:18%; }
.flow-inline-table td,.flow-inline-table th { padding:12px; border-bottom:1px solid ${COLOR.line}; overflow-wrap:anywhere; vertical-align:top; }
.flow-inline-table tbody tr:last-child td { border-bottom:0; }
.flow-inline-table td small { display:block; color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; }
.flow-inline-step-name strong { font-weight:600; }
.flow-inline-step-description { white-space:pre-wrap; }
.flow-inline-step-started { color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; font-variant-numeric:tabular-nums; }
.flow-inline-step-status > span { display:inline-block; font-size:${FONT_PX.helper}px; font-weight:550; padding:2px 6px; border-radius:4px; background:#f3f5f8; }
.flow-inline-step-status > [data-tone=active] { color:${COLOR.link}; background:${COLOR.selected}; }
.flow-inline-step-status > [data-tone=done] { color:${COLOR.ink}; background:#f0f1f4; }
.flow-inline-step-status > [data-tone=blocked] { color:${COLOR.warning}; background:#fff8e9; }
.flow-inline-step-status > [data-tone=failed] { color:${COLOR.danger}; background:#fff1f0; }
.flow-inline-results { display:grid; gap:0; }
.flow-inline-check,.flow-inline-artifact { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:baseline; gap:6px 16px; border-bottom:1px solid ${COLOR.line}; padding:12px 0; font-size:${FONT_PX.body}px; line-height:1.65; min-width:0; }
.flow-inline-check span,.flow-inline-artifact button { overflow-wrap:anywhere; min-width:0; }
.flow-inline-result-status { color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; font-weight:550; }
.flow-inline-result-note { grid-column:1 / -1; color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; white-space:pre-wrap; overflow-wrap:anywhere; }
.flow-inline-artifact > small { color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; }
.flow-inline-artifact > button { border:0; padding:0; min-height:30px; color:${COLOR.link}; text-align:left; font-size:${FONT_PX.body}px; }
.flow-inline-artifact-content { grid-column:1 / -1; min-width:0; }
.flow-inline-more { justify-self:start; }
.flow-inline-manage { color:${COLOR.link} !important; background:${COLOR.selected} !important; border-color:#cbd9ee !important; }
.flow-monitor-technical { margin:0 0 12px; display:grid; gap:4px 16px; grid-template-columns:repeat(2,minmax(0,1fr)); font-size:${FONT_PX.helper}px; color:${COLOR.inkMuted}; }
.flow-monitor-technical div { min-width:0; overflow-wrap:anywhere; }
.flow-monitor-technical dt { font-weight:600; }
.flow-monitor-technical dd { margin:0; }
@container flow-detail (max-width:640px) {
  .flow-inline-actions { justify-content:flex-start; }
  .flow-inline-table table,.flow-inline-table tbody { display:block; }
  .flow-inline-table thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
  .flow-inline-table tbody tr { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px 12px; padding:12px; border-bottom:1px solid ${COLOR.line}; }
  .flow-inline-table tbody tr:last-child { border-bottom:0; }
  .flow-inline-table td { display:block; min-width:0; padding:0; border:0; }
  .flow-inline-step-name { grid-column:1 / -1; }
  .flow-inline-step-status { grid-column:1; grid-row:2; }
  .flow-inline-step-started { grid-column:2; grid-row:2; text-align:right; }
  .flow-inline-table .flow-inline-step-description { grid-column:1 / -1; border-top:1px solid ${COLOR.line}; padding-top:8px; }
  .flow-inline-step-description::before,.flow-inline-step-started::before { content:attr(data-label); display:block; margin-bottom:2px; color:${COLOR.inkMuted}; font-size:${FONT_PX.helper}px; font-weight:500; }
  .flow-inline-check { grid-template-columns:minmax(0,1fr); gap:4px; }
  .flow-inline-result-status { justify-self:start; }
}
@container task-list (max-width:700px) {
  .flow-monitor-columns,.flow-monitor-task-main { grid-template-columns:minmax(148px,26%) minmax(0,1fr); }
  .flow-monitor-task-info,.flow-monitor-task-body { padding-inline:8px; }
}
@container task-list (max-width:480px) {
  .flow-monitor-columns { display:none; }
  .flow-monitor-task-main { grid-template-columns:minmax(0,1fr); }
  .flow-monitor-task-body { padding-block-start:0; }
  .flow-monitor-technical { grid-template-columns:minmax(0,1fr); }
}
.task-flow-view { display: grid; grid-template-columns: minmax(156px, 22%) minmax(0, 1fr); gap: 14px; align-items: start; container-type: inline-size; }
.task-flow-main { min-width: 0; display: grid; gap: 12px; }
.task-flow-picker, .task-flow-run-head, .task-flow-graph { min-width: 0; border: 1px solid ${COLOR.line}; border-radius: 10px; background: ${COLOR.surface}; }
.task-flow-picker { display: grid; overflow: auto; max-height: calc(100dvh - 40px); }
.task-flow-picker button.task-flow-pick { min-width: 0; display: grid; gap: 4px; text-align: left; overflow-wrap: anywhere; padding: 10px 12px; border: 0; border-top: 1px solid ${COLOR.line}; border-radius: 0; }
.task-flow-pick > span:last-child, .task-flow-pick-meta, .task-flow-section-head span { color: ${COLOR.inkMuted}; font-size: ${FONT_PX.menu}px; }
.task-flow-pick-meta { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 5px 8px; }
.task-flow-section-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; padding: 10px 12px; }
.task-flow-run-head { display: grid; justify-items: start; gap: 6px; padding: 15px 17px; }
.task-flow-run-head h2 { margin: 0; font-size: ${FONT_PX.title}px; line-height: 1.3; }
.task-flow-run-head p { margin: 0; color: ${COLOR.inkMuted}; }
.task-flow-empty button { margin-inline-start: 7px; }
.task-flow-pick:focus-visible { outline: 2px solid ${COLOR.link}; outline-offset: -2px; }
.task-flow-graph { overflow: hidden; }
.task-flow-graph > [data-canvas-root] { min-width: 0; max-width: 100%; grid-template-columns: minmax(0, 1fr); }
.task-flow-graph summary { padding: 10px 12px; cursor: pointer; font-weight: 600; }
.task-flow-graph[open] { padding-bottom: 8px; }
@container task-list (max-width: 900px) {
  .task-flow-view { grid-template-columns: minmax(0, 1fr); }
  .task-flow-picker { display: flex; max-height: none; }
  .task-flow-picker > header { display: none; }
  .task-flow-picker button.task-flow-pick { min-width: 174px; border-top: 0; border-right: 1px solid ${COLOR.line}; }
}
`


export const TASK_RUN_STEPS_CSS = `
.task-run-steps {
  container: task-run-steps / inline-size; min-width: 0; align-self: start;
  border: 1px solid ${COLOR.line}; border-radius: 9px; background: ${COLOR.surface};
}
.task-run-steps-head {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px;
  padding: 9px 12px; border-bottom: 1px solid ${COLOR.line};
}
.task-run-steps-head h3, .task-run-steps-head p { margin: 0; }
.task-run-steps-head h3 { font-size: ${FONT_PX.section}px; }
.task-run-steps-head p, .task-run-steps-head > span { color: ${COLOR.inkMuted}; font-size: ${FONT_PX.menu}px; }
.task-run-steps-head > span { margin-inline-start: auto; }
.task-step-totals { display: flex; flex-wrap: wrap; gap: 4px 10px; margin: 0; padding: 6px 12px; list-style: none; border-bottom: 1px solid ${COLOR.line}; }
.task-step-totals li { font-size: ${FONT_PX.menu}px; color: ${COLOR.inkMuted}; }
.task-step-totals [data-tone=blocked], .task-step-head [data-tone=blocked], .task-flow-step[data-tone=blocked] .task-flow-step-result { color: ${COLOR.warning}; }
.task-step-totals [data-tone=active], .task-step-head [data-tone=active], .task-flow-step[data-tone=active] .task-flow-step-result { color: ${COLOR.link}; }
.task-step-head [data-tone=failed], .task-flow-step[data-tone=failed] .task-flow-step-result { color: ${COLOR.danger}; }
.task-step-head [data-tone=done] { color: ${COLOR.ink}; }
.task-run-grid { min-width: 0; display: grid; grid-template-columns: minmax(170px, 30%) minmax(0, 1fr); align-items: start; }
.task-run-grid[data-single=true] { grid-template-columns: minmax(0, 1fr); }
.task-flow-steps {
  margin: 0; padding: 0; list-style: none; min-width: 0; max-block-size: min(35vh, 350px);
  overflow: auto; scrollbar-gutter: stable; border-inline-end: 1px solid ${COLOR.line};
}
.task-flow-trigger-record { margin: 0; padding: 6px 12px; border-bottom: 1px solid ${COLOR.line}; color: ${COLOR.inkMuted}; }
.task-flow-steps .task-flow-step {
  display: grid; grid-template-columns: 25px minmax(0, 1fr) fit-content(40%); align-items: center;
  min-block-size: 34px; gap: 6px; width: 100%; text-align: left; color: ${COLOR.ink};
  background: ${COLOR.surface}; cursor: pointer; overflow-wrap: anywhere; padding: 5px 8px;
  border: 0; border-bottom: 1px solid ${COLOR.line}; border-radius: 0; font: inherit;
}
.task-flow-steps .task-flow-step[aria-pressed=true] { background: #edf3ff; box-shadow: inset 3px 0 ${COLOR.link}; }
.task-flow-step:focus-visible, .task-step-more summary:focus-visible { outline: 2px solid ${COLOR.link}; outline-offset: -2px; }
.task-flow-step-number { text-align: center; color: ${COLOR.inkMuted}; font-variant-numeric: tabular-nums; }
.task-flow-step-number, .task-flow-step-result, .task-step-meta, .task-step-model span { color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.task-step-inspector { min-width: 0; }
.task-step-inspect-body { display: grid; justify-items: stretch; gap: 7px; padding: 9px 12px; overflow-wrap: anywhere; }
.task-step-inspect-body p, .task-step-inspect-body h4, .task-step-inspect-body h5 { margin: 0; }
.task-step-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.task-step-head h4 { font-size: ${FONT_PX.section}px; }
.task-step-head span { color: ${COLOR.inkMuted}; font-weight: 600; }
.task-step-attention { padding: 5px 8px; border-radius: 5px; background: #f3f6fa; }
.task-step-attention[data-tone=blocked] { background: #fff7e8; color: ${COLOR.warning}; }
.task-step-attention[data-tone=failed] { background: #fff1f1; color: ${COLOR.danger}; }
.task-step-dependencies { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 2px 8px; margin: 0; }
.task-step-dependencies dt { color: ${COLOR.inkMuted}; }
.task-step-dependencies dd { margin: 0; }
.task-step-model { display: grid; gap: 5px; min-width: 0; }
.task-step-model summary { width: fit-content; color: ${COLOR.link}; cursor: pointer; padding-block: 4px; }
.task-step-metering { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(120px, 100%), 1fr)); gap: 6px 14px; margin: 6px 0; }
.task-step-metering dt { color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.task-step-metering dd { margin: 0; font-variant-numeric: tabular-nums; }
.task-step-more { border-top: 1px solid ${COLOR.line}; }
.task-step-more summary { padding: 6px 0; cursor: pointer; color: ${COLOR.link}; }
.task-step-more-body { display: grid; gap: 8px; padding: 3px 0 6px; }
.task-step-more-body h5 { font-size: ${FONT_PX.menu}px; }
.task-step-inspect-body > button { justify-self: start; }
.task-step-progress { display:flex; align-items:center; gap:8px; font-variant-numeric:tabular-nums; }
.task-step-progress progress { width:58px; height:5px; appearance:none; border:0; border-radius:4px; background:${COLOR.line}; }
.task-step-progress progress::-webkit-progress-bar { background:${COLOR.line}; border-radius:inherit; }
.task-step-progress progress::-webkit-progress-value { background:${COLOR.ink}; border-radius:inherit; }
.task-step-map { min-width:0; align-self:stretch; max-height:min(68vh,720px); overflow:auto; overscroll-behavior:contain; border-inline-end:1px solid ${COLOR.line}; background:${COLOR.sidebar}; }
.task-step-map-heading { margin:0; padding:14px 14px 5px; font-size:${FONT_PX.menu}px; font-weight:650; color:${COLOR.inkMuted}; }
.task-step-map-body { position:relative; margin:3px 10px 12px 3px; }
.task-step-map .task-flow-steps { max-block-size:none; overflow:visible; border:0; padding-inline-start:32px; scrollbar-gutter:auto; }
.task-step-edges { position:absolute; inset:0 auto auto 0; fill:none; color:${COLOR.inkMuted}; opacity:.85; pointer-events:none; }
.task-step-edges g { stroke:currentColor; stroke-width:1.2; stroke-linecap:round; stroke-linejoin:round; }
.task-step-edges g[data-selected=true] { stroke:${COLOR.link}; stroke-width:1.8; }
.task-step-map li { height:var(--step-pitch); padding-block:4px; box-sizing:border-box; }
.task-step-map .task-flow-step { height:100%; min-block-size:0; border:1px solid ${COLOR.line}; border-radius:8px;
  grid-template-columns:minmax(25px,max-content) minmax(0,1fr); grid-template-rows:auto auto; column-gap:8px; row-gap:1px; align-content:center; padding:5px 9px; }
.task-step-map .task-flow-step:hover { border-color:${COLOR.inkMuted}; }
.task-step-map .task-flow-step[aria-pressed=true] { border-color:${COLOR.link}; background:${COLOR.selected}; box-shadow:inset 3px 0 ${COLOR.link}; }
.task-step-map .task-flow-step-number { grid-row:1/3; width:auto; padding-inline:3px; font-variant-numeric:tabular-nums; display:grid; place-content:center; height:24px; border:1px solid ${COLOR.line}; border-radius:6px; font-weight:650; }
.task-step-map .task-flow-step[aria-pressed=true] .task-flow-step-number { border-color:currentColor; color:${COLOR.link}; }
.task-step-map .task-flow-step strong { min-width:0; font-size:${FONT_PX.body}px; line-height:1.35; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
.task-step-map .task-flow-step-result { grid-column:2; display:block; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.task-step-map .task-flow-step-result i { display:inline-block; width:6px; height:6px; border-radius:50%; margin-inline-end:5px; background:currentColor; }
.task-step-map [data-tone=done] .task-flow-step-result { color:${COLOR.ink}; }
.task-attempt-choice { display:block; padding:8px 16px; }
.task-step-inspect-body { padding:14px 16px; gap:9px; }
.task-step-head { justify-content:space-between; gap:5px 12px; }
.task-step-head span { padding:2px 8px; border:1px solid currentColor; border-radius:12px; font-size:${FONT_PX.helper}px; }
.task-step-model { padding:8px 11px; border:1px solid ${COLOR.line}; border-radius:7px; background:${COLOR.sidebar}; }
.task-step-assignee { display:flex; align-items:baseline; flex-wrap:wrap; gap:4px 9px; padding:8px 11px; border-inline-start:3px solid ${COLOR.link}; border-radius:4px; background:${COLOR.sidebar}; min-width:0; overflow-wrap:anywhere; }
.task-step-assignee :is(span,small) { font-size:${FONT_PX.helper}px; color:${COLOR.inkMuted}; }
.task-step-model summary { font-size:${FONT_PX.menu}px; padding-block:2px; }
.task-run-grid:has(.execution-chain li:nth-child(6)) .task-step-inspector { max-block-size:min(68vh,720px); overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; }
@container task-run-steps (max-width: 640px) {
  .task-run-grid { grid-template-columns: minmax(0, 1fr); }
  .task-step-map { max-block-size:min(32vh,205px); border:0; border-block-end:1px solid ${COLOR.line}; }
  .task-run-grid:has(.execution-chain li:nth-child(6)) .task-step-inspector { max-block-size:none; overflow:visible; scrollbar-gutter:auto; }
  .task-step-inspect-body { padding:12px; }
  .task-flow-steps { max-block-size: min(32vh, 176px); border-inline-end: 0; border-block-end: 1px solid ${COLOR.line}; }
}
`

export const TASK_INSPECTOR_CSS = `
${TASK_DETAIL_CONTROLS_CSS}
.task-inspector { box-sizing: border-box; position: fixed; inset: 0; margin: auto; width: min(1160px, calc(100vw - 48px)); height: min(880px, calc(100dvh - 48px)); padding: 0; overflow: hidden; background: ${COLOR.surface}; color: ${COLOR.ink}; border: 1px solid #d8dee8; border-radius: 14px; box-shadow: 0 24px 72px #172c4933; overflow-wrap: anywhere; }
.task-inspector[open] { display: flex; flex-direction: column; }
.task-inspector:has(.task-run-grid[data-single=true]) { height: fit-content; max-height: min(880px, calc(100dvh - 48px)); }
.task-inspector::backdrop { background: #111c36a0; }
.task-inspector-top { flex: none; background: #f8fafc; border-bottom: 1px solid ${COLOR.line}; padding: 22px 24px 0; }
.task-inspector-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.task-stop-action { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-block: 8px; }
.task-inspector-content { min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; padding: 22px 24px; display: grid; gap: 16px; align-content: start; }
.task-inspector-kicker { color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; margin: 0 0 5px; }
.task-inspector-badges { display: flex; flex-wrap: wrap; gap: 4px 7px; align-items: center; margin-top: 7px; font-size: ${FONT_PX.menu}px; }
.task-inspector-tabs { display: flex; flex-wrap: wrap; gap: 2px; margin-top: 10px; }
.task-inspector-tabs button { min-height: 44px; padding: 0 9px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.body}px; cursor: pointer; }
.task-inspector-tabs [aria-pressed=true] { color: ${COLOR.ink}; border-bottom-color: ${COLOR.link}; font-weight: 650; }
.task-inspector-select { display: grid; gap: 4px; margin-top: 9px; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.task-inspector-select select { min-width: 0; max-width: 100%; background: ${COLOR.surface}; border: 1px solid ${COLOR.line}; border-radius: 6px; padding: 5px; font: inherit; color: ${COLOR.ink}; }
.task-archive-actions { margin-top: 8px; display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.task-archive-actions p { flex-basis: 100%; margin: 3px 0; color: ${COLOR.inkMuted}; }
.task-drawer-section { min-width: 0; display: grid; gap: 7px; }
.task-drawer-section > header { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.task-drawer-section h3 { margin: 0; font-size: ${FONT_PX.section}px; }
.task-drawer-card { min-width: 0; padding: 18px; border: 1px solid ${COLOR.line}; border-radius: 12px; background: ${COLOR.surface}; }
.task-schedule-card { background: #f4f7fb; }
.task-drawer-card .task-run-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(130px, 100%), 1fr)); gap: 8px 16px; padding: 0; }
.task-run-facts + details { margin-top: 8px; }
.task-schedule-card .task-run-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.task-run-history { min-width: 0; display: grid; overflow: hidden; border: 1px solid ${COLOR.line}; border-radius: 12px; }
.task-run-history button { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) auto; gap: 7px; align-items: center; min-width: 0; padding: 8px 10px; min-height: 43px; text-align: left; overflow-wrap: anywhere; border: 0; border-bottom: 1px solid ${COLOR.line}; background: ${COLOR.surface}; color: ${COLOR.ink}; font: inherit; cursor: pointer; }
.task-run-history button:last-child { border-bottom: 0; }
.task-run-history button:hover, .task-run-history button[aria-current=true] { background: #eef4fc; }
.task-run-history button small { display: block; color: ${COLOR.inkMuted}; }
.task-inspector-status { padding: 4px 0; color: ${COLOR.inkMuted}; }
@media (max-width: 660px) {
  .task-inspector { width: calc(100vw - 18px); height: calc(100dvh - 18px); }
  .task-inspector:has(.task-run-grid[data-single=true]) { max-height: calc(100dvh - 18px); }
  .task-inspector-top, .task-inspector-content { padding-inline: 12px; }
}
`

// 窄屏：看板单列、任务名可折两行、页头不挤压（T14）。
export const TASK_META_CSS = `
.task-card-tech { position: relative; z-index: 1; }
.task-card-tech summary { cursor: pointer; color: inherit; }
.task-card-tech summary:focus-visible { outline: 2px solid ${COLOR.link}; outline-offset: 2px; }
.task-card-tech span { margin-right: 8px; }
`
export const NARROW_TASK_CSS = `
@container task-list (max-width: 680px) {
  .task-table-scroll { overflow: visible; }
  .task-table { display: block; min-width: 0; width: 100%; }
  .task-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .task-table tbody { display: grid; gap: 10px; }
  .task-table tr { display: grid; min-width: 0; border: 1px solid ${COLOR.line}; border-radius: 8px; padding: 9px; }
  .task-table td { min-width: 0; width: auto; border: 0; padding: 5px 0; white-space: normal; overflow-wrap: anywhere; }
  .task-table td::before { content: attr(data-label); display: block; margin-bottom: 2px; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
}
@container task-list (max-width: 520px) {
  .task-board { grid-template-columns: minmax(0, 1fr); }
  .task-page-header { flex-direction: column; }
  .task-card-title button { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .task-card-meta { flex-wrap: wrap; }
  .task-card-progress { margin: 0 0 4px; }
}
`
