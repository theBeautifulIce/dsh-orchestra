import { FONT_PX, THEMED_COLOR as color } from './tokens.ts'

export const ROLE_SETTINGS_CSS = `
[data-role-detail] button.role-detail-back { padding:2px 0;margin:0 0 12px;background:transparent;border:none;color:var(--role-subtle);font-size:13px;min-height:26px }
.role-detail-header { display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:18px 20px;margin:0 0 14px }
.role-detail-header .role-monogram { font-size:23px;width:50px }
.role-detail-title { flex:1 1 180px }
.role-detail-title h1 { font-size:22px }
.role-detail-caption { display:flex;align-items:center;gap:10px;margin-top:5px;font-size:12px;color:var(--role-subtle) }
.role-detail-caption span+span { padding-inline-start:10px;border-inline-start:1px solid var(--role-border) }
[data-role-detail] .role-detail-actions button { font-size:13px }
[data-role-detail] button.role-danger { color:#ac303c;border-color:#eac8cd }
[data-role-detail] button.role-danger:hover:enabled { color:#ac303c;background:#fff4f5;border-color:#c06670 }
.role-delete-confirm { display:grid;gap:10px;padding:14px;margin-bottom:14px;background:#fff7f3;color:#8c3435;border-radius:var(--role-control) }
.role-detail-nav { display:flex;align-items:end;gap:24px;border-bottom:1px solid var(--role-border);margin:0 0 18px;flex-wrap:wrap }
[data-role-detail] .role-detail-nav button { display:inline-block;background:none;color:var(--role-subtle);border:0;border-radius:0;padding:11px 3px;position:relative }
[data-role-detail] .role-detail-nav button[aria-pressed=true] { color:var(--role-accent);font-weight:700 }
[data-role-detail] .role-detail-nav button[aria-pressed=true]::after { content:"";position:absolute;inset:auto 0 -1px;height:3px;background:var(--role-primary);border-radius:3px }
[data-orchestra-style=endfield] [data-role-detail] .role-detail-nav button[aria-pressed=true]::after { height:5px }
.role-settings-form { margin:0;padding:0;min-inline-size:0;border:0 }
.role-settings-fields { display:grid;grid-template-columns:154px minmax(0,1fr);gap:30px;align-items:start }
.role-section-nav { display:grid;align-content:start;gap:5px;position:sticky;top:12px;max-height:70vh;overflow:auto }
[data-role-detail] .role-section-nav button { justify-content:flex-start;padding:9px 12px;gap:10px;color:var(--role-subtle);background:transparent;border:0;font-weight:500 }
[data-role-detail] .role-section-nav button:hover:enabled,[data-role-detail] .role-section-nav button:focus-visible { background:var(--role-selected);color:var(--role-accent) }
.role-sections { border:1px solid var(--role-border);border-radius:var(--role-radius);padding:0 clamp(14px,2.4cqw,28px);background:var(--role-panel) }
.role-section { display:grid;align-content:start;gap:14px;padding:22px 0;scroll-margin-block-start:14px }
.role-sections .role-section+.role-section { border-top:1px solid var(--role-border) }
.role-section:focus { outline:none }
.role-section h2 { display:flex;align-items:center;gap:9px;font-weight:700;font-size:${FONT_PX.section}px;line-height:1.4 }
.role-section h2::before { content:"";height:15px;width:4px;background:var(--role-primary);border-radius:3px }
.role-section-head { display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap }
[data-role-detail] .role-section-head button { font-size:13px;padding:5px 10px;min-height:31px }
.role-settings-grid,.role-capabilities-grid { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 20px;align-items:start }
.role-settings-grid.role-delivery-grid { grid-template-columns:minmax(0,1fr) minmax(0,2fr) }
.role-capabilities-grid { align-items:stretch;gap:12px }
.role-section-column,.role-assistant .role-field { display:grid;gap:14px }
.role-section label,.role-section .role-field { display:grid;gap:6px;align-content:start }
.role-section label { color:var(--role-text);font-size:13px;font-weight:550 }
[data-role-detail] .role-section :is(input:not([type=checkbox]),select,textarea) { width:100%;font-size:14px;line-height:1.55;font-weight:400;padding:9px 11px;background-color:var(--role-panel) }
[data-role-detail] .role-section select { padding-inline-end:34px }
[data-role-detail] .role-section textarea,.role-assistant textarea { resize:vertical;line-height:1.75 }
[data-role-detail] .role-instructions textarea { min-height:clamp(260px,37vh,410px);padding:14px;font-size:15px }
.role-section .role-checkbox { display:flex;align-items:center;gap:8px }
.role-section :is(small,.role-help),.role-savebar small,.role-tab-page>small { color:var(--role-subtle);font-size:13px;font-weight:400;overflow-wrap:anywhere }
.role-help { padding:9px 12px;border-inline-start:2px solid var(--role-border);background:var(--role-well);border-radius:4px }
.role-options-error,[data-orchestra-role-workbench] [role=alert] { color:#a33336;overflow-wrap:anywhere }
.role-pairing { overflow-wrap:anywhere }
.role-savebar { display:flex;align-items:center;gap:10px;position:sticky;bottom:0;z-index:2;padding:12px 2px;background:var(--role-panel);box-shadow:0 -1px var(--role-border);flex-wrap:wrap;margin-top:18px }
.role-save-scope { display:flex;align-items:center;gap:6px;color:var(--role-subtle);font-size:13px;overflow-wrap:anywhere }
.role-savebar button { margin-inline-start:auto }
.role-tab-page { display:grid;gap:14px;padding:4px 0 16px }
.role-tab-page h2,.role-assistant h2 { font-size:18px }
.role-tab-page select { max-width:100% }
.role-actions>label { display:flex;align-items:center;gap:7px;flex-wrap:wrap }
.role-actions>label select { flex:1 }
.role-diff { padding:14px 0;border-top:1px solid var(--role-border);display:grid;gap:6px }
.role-diff :is(del,ins) { display:block;padding:7px 10px;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:4px }
.role-diff del { background:#ac3b4112 }
.role-diff ins { background:#38915e14;text-decoration:none }
.role-assistant { max-width:860px;margin:auto }
.role-assistant .role-diff button { justify-self:start }
.role-assistant textarea { width:100% }
.role-assistant form button { margin-top:10px }
.role-chat-history { display:grid;gap:10px;margin-block:18px;max-height:min(44vh,410px);overflow:auto }
.role-chat-history>* { padding:12px 15px;border-radius:var(--role-control);background:var(--role-well) }
.role-chat-history p { margin:5px 0;white-space:pre-wrap;overflow-wrap:anywhere }
@container roles (max-width:935px) {
 .role-settings-fields { grid-template-columns:minmax(0,1fr);gap:10px }
 .role-section-nav { display:flex;flex-wrap:wrap;gap:4px;position:static;max-height:none;overflow:visible }
 [data-role-detail] .role-section-nav button { font-size:13px;gap:6px;min-height:32px;padding:4px 8px }
}
@container roles (max-width:700px) {
 .role-section-nav { display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:5px;background:var(--role-well);border-radius:var(--role-control) }
 [data-role-detail] .role-section-nav button { justify-content:center;min-width:0;white-space:normal;line-height:1.35 }
 .role-detail-header { gap:12px;padding:14px }
 .role-detail-actions { flex:1 1 100%;gap:6px }
 [data-role-detail] .role-detail-actions button { font-size:13px;padding-inline:8px }
 .role-detail-nav { column-gap:14px }
 [data-role-detail] .role-detail-nav button { padding-inline:0 }
 .role-section { padding-block:16px;gap:12px }
 .role-savebar { gap:6px }
 .role-save-scope { max-width:42% }
}
@container roles (max-width:420px) {
 .role-section-nav { grid-template-columns:repeat(2,minmax(0,1fr)) }
 .role-detail-header .role-monogram { width:40px }
 .role-savebar small { order:-1;width:100% }
 .role-detail-nav { justify-content:space-between;gap:2px }
 [data-role-detail] .role-detail-nav button { font-size:13px }
 .role-detail-title h1 { font-size:19px }
 .role-settings-grid { gap:10px }
}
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

@container roles (max-width:570px) {
 .role-settings-grid,.role-settings-grid.role-delivery-grid,.role-capabilities-grid { grid-template-columns:1fr; }
 .role-proposal summary { grid-template-columns:12px minmax(0,1fr); padding:10px 12px; gap:3px 8px; }
 .role-proposal summary .role-proposal-status { grid-area:3 / 2; justify-content:flex-start; }
 .role-proposal-comparison { grid-template-columns:1fr; }
}
`
