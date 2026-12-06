import { FONT_PX, THEMED_COLOR as color } from './tokens.ts'

export const ROLE_SETTINGS_CSS = `
[data-role-detail] {
  --role-panel:${color.surface}; --role-page:${color.canvas}; --role-well:${color.sidebar};
  --role-border:${color.line}; --role-text:${color.ink}; --role-subtle:${color.inkMuted};
  --role-selected:${color.selected}; --role-accent:${color.link}; --role-radius:12px;
  color:var(--role-text); font-size:${FONT_PX.body}px; line-height:1.55;
  box-sizing:border-box; padding:clamp(12px,3vw,30px);
}
[data-orchestra-style=endfield] [data-role-detail] { --role-radius:3px; }
[data-role-detail] :is(h1,h2,h3,p,dl) { margin:0; }
[data-role-detail] :is(button,input,select,textarea,summary) { font:inherit; }
[data-role-detail] :is(button,summary):focus-visible { outline:2px solid var(--role-accent); outline-offset:2px; }
[data-role-detail] button { min-height:34px; overflow-wrap:anywhere; }
[data-role-detail] button:disabled { cursor:default; }
.role-detail-back { margin-block-end:12px; }
.role-detail-header {
  display:flex; align-items:flex-start; justify-content:space-between; gap:14px 24px; flex-wrap:wrap;
  padding:clamp(14px,2.4vw,24px); border:1px solid var(--role-border); border-radius:var(--role-radius);
  background:var(--role-panel);
}
.role-detail-title { min-width:0; flex:1 1 280px; overflow-wrap:anywhere; }
.role-detail-title h1 { margin:6px 0 4px; font-size:clamp(22px,3vw,32px); line-height:1.18; font-weight:750; }
.role-detail-title p { color:var(--role-subtle); max-width:65ch; }
.role-detail-caption { display:flex; align-items:center; gap:8px; color:var(--role-subtle); font-size:${FONT_PX.menu}px; }
.role-status-pill { width:max-content; display:inline-flex; gap:6px; align-items:center; background:var(--role-well); border:1px solid var(--role-border); border-radius:100px; padding:2px 8px; }
.role-status-pill i { inline-size:7px; block-size:7px; border-radius:50%; background:${color.inkMuted}; }
.role-status-pill[data-enabled=true] i { background:#34805b; }
.role-detail-actions { display:flex; align-items:center; gap:8px; max-width:100%; flex-wrap:wrap; }
[data-role-detail] .role-danger { color:#9b2431; background:var(--role-panel); border:1px solid #b4575c66; }
[data-role-detail] .role-danger:hover { background:#f9eaeb; }
.role-delete-confirm { display:grid; gap:8px; margin-block-start:12px; padding:14px; border:1px solid #b4575c85; border-radius:var(--role-radius); background:var(--role-panel); }
.role-detail-nav { display:flex; gap:6px; flex-wrap:wrap; margin:16px 0; padding-block-end:8px; border-bottom:1px solid var(--role-border); }
[data-role-detail] .role-detail-nav button { background:transparent; color:var(--role-subtle); border:1px solid transparent; border-radius:6px; padding:4px 12px; }
[data-role-detail] .role-detail-nav button[aria-pressed=true] { background:var(--role-selected); color:var(--role-text); border-color:var(--role-border); font-weight:700; }
.role-settings-form { display:grid; gap:14px; min-width:0; }
.role-settings-fields { margin:0; padding:0; border:0; min-inline-size:0; }
.role-settings-grid,.role-capabilities-grid { display:grid; gap:12px; grid-template-columns:repeat(2,minmax(0,1fr)); min-width:0; align-items:start; }
.role-settings-grid { column-gap:clamp(12px,2vw,22px); }
.role-section-column { display:grid; gap:14px; min-width:0; }
.role-settings-grid.role-delivery-grid { grid-template-columns:minmax(0,1fr) minmax(0,2fr); }
.role-section { display:grid; gap:11px; align-content:start; min-width:0; padding:clamp(12px,2vw,20px); border:1px solid var(--role-border); border-radius:var(--role-radius); background:var(--role-panel); }
.role-section :is(h2,.role-section-head h2) { font-size:${FONT_PX.section}px; line-height:1.35; }
.role-section-head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
.role-section label,.role-section .role-field { display:grid; gap:5px; min-width:0; }
.role-section :is(input:not([type=checkbox]),select,textarea) { width:100%; min-width:0; min-height:36px; }
.role-section textarea { resize:vertical; line-height:1.65; }
[data-role-detail] .role-instructions textarea { min-height:clamp(230px,34vh,380px); padding:12px; }
.role-section .role-checkbox { display:flex; align-items:center; gap:7px; }
.role-section :is(small,.role-help),.role-savebar small,.role-tab-page>small { color:var(--role-subtle); font-size:${FONT_PX.menu}px; overflow-wrap:anywhere; }
.role-help { padding:8px 10px; border-inline-start:2px solid var(--role-border); background:var(--role-well); border-radius:4px; }
.role-options-error { color:#9b2431; overflow-wrap:anywhere; }
.role-pairing { min-width:0; overflow-wrap:anywhere; }
.role-capability { display:grid; align-content:start; gap:7px; min-width:0; padding:11px; border:1px solid var(--role-border); border-radius:calc(var(--role-radius) * .75); background:var(--role-well); }
.role-section .role-restore { margin-inline-end:auto; min-height:30px; font-size:${FONT_PX.helper}px; }
.role-picker { display:grid; gap:7px; min-width:0; }
.role-picker-title { display:flex; align-items:baseline; justify-content:space-between; gap:8px; }
.role-picker-title span { color:var(--role-subtle); font-size:${FONT_PX.helper}px; }
.role-choice-group { display:grid; gap:4px; }
.role-choice-source { display:block; color:var(--role-subtle); font-size:${FONT_PX.helper}px; font-weight:650; margin:4px 0; }
.role-choice-chips { list-style:none; display:flex; flex-wrap:wrap; gap:5px; margin:0; padding:0; }
.role-choice-chips li { display:inline-flex; align-items:center; flex-wrap:wrap; gap:4px; padding:2px 3px 2px 7px; min-width:0; max-width:100%; overflow-wrap:anywhere; border:1px solid var(--role-border); border-radius:6px; background:var(--role-panel); }
.role-choice-chips li[data-unavailable] { border-style:dashed; }
[data-role-detail] .role-choice-chips button { min-width:24px; min-height:26px; padding:0; border:0; background:transparent; font-size:16px; line-height:1; }
.role-picker summary { width:fit-content; color:var(--role-accent); cursor:pointer; padding:4px 0; font-weight:650; }
.role-picker-menu { display:grid; gap:5px; padding:8px; margin-block-start:4px; border:1px solid var(--role-border); border-radius:6px; background:var(--role-panel); }
.role-picker-options { max-height:210px; overflow:auto; overscroll-behavior:contain; }
.role-section .role-picker-option { display:flex; align-items:flex-start; gap:8px; padding:7px 5px; border-radius:5px; cursor:pointer; }
.role-picker-option:focus-within,.role-picker-option:hover { background:var(--role-well); }
.role-picker-option span { display:grid; gap:1px; min-width:0; overflow-wrap:anywhere; }
.role-picker-option input { margin-block-start:4px; flex:none; }
.role-picker-menu p:not(.role-choice-source) { color:var(--role-subtle); }
.role-tool-difference { list-style:none; padding:0; margin:0; display:grid; gap:6px; }
.role-tool-difference li { display:grid; gap:2px; }
.role-tool-difference li>span { display:flex; flex-wrap:wrap; gap:4px; }
.role-tool-difference li>span>span { padding:2px 6px; border:1px solid currentColor; border-radius:4px; font-size:.92em; }
.role-savebar { position:sticky; bottom:0; z-index:2; padding:10px 12px; border:1px solid var(--role-border); border-radius:var(--role-radius); background:var(--role-panel); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }
.role-savebar button { margin-inline-start:auto; }
.role-tab-page { display:grid; gap:14px; min-width:0; padding-block-end:8px; }
.role-tab-page .role-preview { max-width:100%; margin:0; }
.role-tab-page button:not(.role-card-open) { overflow-wrap:anywhere; }
.role-history-list { list-style:none; display:grid; gap:0; margin:0; padding:0; }
.role-history-list li { display:flex; justify-content:space-between; align-items:center; gap:8px; padding-block:6px; border-bottom:1px solid var(--role-border); }
.role-history-list li:last-child { border-bottom:0; }
.role-history-list span { color:var(--role-subtle); flex:none; }
.role-proposals { display:grid; gap:8px; min-width:0; }
.role-proposal { min-width:0; border:1px solid ${color.line}; border-radius:var(--role-radius,8px); background:${color.surface}; }
.role-proposal summary {
  display:grid; align-items:center; grid-template-columns:14px minmax(0,1fr) auto; gap:4px 12px;
  list-style:none; cursor:pointer; padding:12px 16px; border-radius:inherit; min-height:44px;
}
.role-proposal summary::-webkit-details-marker { display:none; }
.role-proposal summary::before {
  content:""; grid-area:1 / 1 / 3 / 2; width:7px; height:7px; margin-inline-start:2px;
  color:${color.inkMuted}; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(-45deg);
}
.role-proposal[open] summary::before { transform:rotate(45deg); }
.role-proposal summary:hover,.role-proposal[open] summary { background:${color.sidebar}; }
.role-proposal summary:focus-visible { outline:2px solid ${color.link}; outline-offset:2px; }
.role-proposal-title { grid-area:1 / 2; display:flex; align-items:baseline; gap:4px 10px; flex-wrap:wrap; }
.role-proposal-title time,.role-proposal-source { color:${color.inkMuted}; font-size:${FONT_PX.menu}px; }
.role-proposal-source { grid-area:2 / 2; overflow-wrap:anywhere; }
.role-proposal summary .role-proposal-status { grid-area:1 / 3 / 3 / 4; justify-content:flex-end; }
.role-proposal-status { display:flex; flex-wrap:wrap; gap:4px; }
.role-proposal-status span { padding:2px 8px; border:1px solid ${color.line}; border-radius:20px; color:${color.inkMuted}; background:${color.surface}; font-size:${FONT_PX.helper}px; }
.role-proposal-status span[data-state=pending] { background:${color.selected}; color:${color.ink}; border-color:transparent; }
.role-proposal-status span[data-state=accepted] { color:${color.success}; }
.role-proposal-body { display:grid; gap:0; border-top:1px solid ${color.line}; padding:0 16px 10px; }
.role-proposal-body > :is(p,.role-proposal-actions) { padding-block:12px; }
.role-proposal-change { display:grid; gap:8px; min-width:0; padding-block:14px; }
.role-proposal-change + .role-proposal-change { border-top:1px solid ${color.line}; }
.role-proposal-change-head,.role-proposal-actions { display:flex; justify-content:space-between; align-items:center; gap:6px 12px; flex-wrap:wrap; }
.role-proposal-actions { justify-content:flex-end; }
.role-proposal-comparison { display:grid; gap:8px; grid-template-columns:repeat(2,minmax(0,1fr)); }
.role-proposal-comparison > div { padding:9px 11px; border-radius:4px; background:color-mix(in srgb,${color.danger} 6%,${color.surface}); }
.role-proposal-comparison > div + div { background:color-mix(in srgb,${color.success} 8%,${color.surface}); }
.role-proposal-comparison small,.role-proposal-change > p { color:${color.inkMuted}; }
.role-proposal-change > p { margin:0; }
.role-proposal-comparison > div > div,.role-proposal-change .role-help { white-space:pre-wrap; overflow-wrap:anywhere; }
.role-proposal-change .role-help { background:${color.sidebar}; border-color:${color.line}; }

@container(max-width:650px) {
 .role-settings-grid,.role-settings-grid.role-delivery-grid,.role-capabilities-grid { grid-template-columns:1fr; }
 .role-detail-nav { gap:3px; }
 [data-role-detail] .role-detail-nav button { padding-inline:8px; }
 .role-proposal summary { grid-template-columns:12px minmax(0,1fr); padding:10px 12px; gap:3px 8px; }
 .role-proposal summary .role-proposal-status { grid-area:3 / 2; justify-content:flex-start; }
 .role-proposal-comparison { grid-template-columns:1fr; }
}
`
