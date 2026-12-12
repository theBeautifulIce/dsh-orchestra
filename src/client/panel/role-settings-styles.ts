import { FONT_PX, THEMED_COLOR as color } from './tokens.ts'

export const ROLE_SETTINGS_CSS = `
[data-role-detail] button.role-detail-back { padding:2px 0;margin:0 0 10px;background:transparent;border:none;color:var(--role-subtle);font-size:13px;min-height:28px }
.role-detail-header { display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:15px 18px;margin-bottom:8px }
.role-detail-header .role-monogram { font-size:21px;width:46px }
.role-detail-title { flex:1 1 160px }
.role-detail-title h1 { font-size:21px;line-height:1.35;letter-spacing:-.02em }
.role-detail-caption { display:flex;align-items:center;gap:10px;margin-top:4px;font-size:12px;color:var(--role-subtle) }
.role-detail-caption span+span { padding-inline-start:10px;border-inline-start:1px solid var(--role-border) }
[data-role-detail] .role-detail-actions button { font-size:13px;min-height:34px }
[data-role-detail] button.role-danger { color:#aa3440;border-color:transparent;background:transparent }
[data-role-detail] button.role-danger:hover:enabled { color:#ac303c;background:#fff4f5;border-color:#eac8cd }
.role-delete-confirm { display:grid;gap:10px;padding:14px;margin-bottom:14px;background:#fff7f3;color:#8c3435;border-radius:var(--role-control) }
.role-detail-nav { display:flex;align-items:end;gap:24px;border-bottom:1px solid var(--role-border);margin:0 0 16px;flex-wrap:wrap }
[data-role-detail] .role-detail-nav button { display:inline-block;background:none;color:var(--role-subtle);border:0;border-radius:0;padding:11px 3px;position:relative }
[data-role-detail] .role-detail-nav button[aria-pressed=true] { color:var(--role-accent);font-weight:700 }
[data-role-detail] .role-detail-nav button[aria-pressed=true]::after { content:"";position:absolute;inset:auto 0 -1px;height:3px;background:var(--role-primary);border-radius:3px }
[data-orchestra-style=endfield] [data-role-detail] .role-detail-nav button[aria-pressed=true]::after { height:5px }
.role-settings-form { min-inline-size:0;padding:0;margin:0;border:0 }
[data-role-detail] .role-settings-form [hidden] { display:none }
form.role-settings-form { border:1px solid var(--role-border);border-radius:var(--role-radius);background:var(--role-panel);box-shadow:0 4px 16px #20396305 }
.role-editor { display:grid;grid-template-columns:clamp(168px,21cqw,204px) minmax(0,1fr) }
.role-editor[data-expanded] { grid-template-columns:minmax(0,1fr) }
.role-section-nav { display:grid;align-content:start;gap:5px;padding:12px 10px;background:var(--role-well);border-inline-end:1px solid var(--role-border);border-start-start-radius:var(--role-radius) }
[data-role-detail] .role-jump {
  display:grid;grid-template-columns:18px 1fr;grid-template-rows:auto auto;gap:2px 10px;padding:10px 12px;
  text-align:start;background:transparent;border:1px solid transparent;font-size:14px;font-weight:550;color:var(--role-text)
}
[data-role-detail] .role-jump svg { grid-column:1;grid-row:1;color:var(--role-subtle) }
[data-role-detail] .role-jump::after { content:attr(data-info);grid-column:2;font-size:12px;font-weight:400;color:var(--role-subtle);text-overflow:ellipsis;white-space:nowrap;overflow:hidden }
[data-role-detail] .role-jump:is(:hover:enabled,:focus-visible) { background:var(--role-panel);border-color:var(--role-border) }
[data-role-detail] .role-jump[aria-pressed=true] { color:var(--role-accent);background:var(--role-selected);border-color:color-mix(in srgb,var(--role-accent) 18%,transparent);font-weight:700 }
[data-role-detail] .role-jump[aria-pressed=true] svg { color:inherit }
[data-orchestra-style=endfield] [data-role-detail] .role-jump[aria-pressed=true] { color:#181818;background:#fffa00;border-color:transparent }
[data-orchestra-style=endfield] [data-role-detail] .role-jump[aria-pressed=true]::after {color:#484822}
.role-sections { padding:0 clamp(16px,2.6cqw,28px);container:rolepane / inline-size;scroll-margin-block:16px }
.role-pane-title,.role-section-head,.role-editor-meta { display:flex;align-items:center;justify-content:space-between;gap:8px 14px;flex-wrap:wrap }
.role-pane-title { padding-block:16px;border-bottom:1px solid var(--role-border);min-height:68px }
.role-pane-title h2 { display:flex;align-items:center;gap:9px;font-weight:700;font-size:18px }
.role-pane-title svg { color:var(--role-accent);width:20px;height:20px }
.role-scope-picker { display:flex;align-items:center;gap:9px;color:var(--role-subtle);font-size:13px;white-space:nowrap }
[data-role-detail] .role-scope-picker select { min-height:34px;max-width:clamp(150px,37cqw,310px);padding:5px 32px 5px 10px;font-size:13px;text-overflow:ellipsis }
.role-section { display:grid;align-content:start;gap:17px;padding:20px 0 24px;scroll-margin-block:12px 86px }
.role-section:focus { outline:none }
.role-section :is(input,textarea,select,summary,button) { scroll-margin-block:12px 94px }
.role-pane-title small,.role-section :is(small,.role-help),.role-savebar small,.role-tab-page>small { color:var(--role-subtle);font-size:13px;font-weight:400;line-height:1.55;overflow-wrap:anywhere }
.role-section-head>small { flex:1 1 180px }
[data-role-detail] .role-section-head button,[data-role-detail] .role-restore,[data-role-detail] .role-fix-scope { color:var(--role-accent);font-size:13px;background:transparent;border:none;padding:4px 0;min-height:28px }
.role-section .role-restore { justify-self:start }
.role-settings-grid { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;align-items:start }
.role-settings-grid.role-delivery-grid { grid-template-columns:1fr }
.role-delivery-grid .role-section-column { display:flex;align-items:end;flex-wrap:wrap;gap:12px 20px }
.role-delivery-grid .role-section-column label:first-child { flex:1 1 140px }
.role-delivery-grid .role-checkbox { min-height:40px }
.role-delivery-grid textarea { min-height:155px }
.role-section-column,.role-assistant .role-field { display:grid;gap:16px }
.role-section label,.role-section .role-field { display:grid;gap:7px;align-content:start }
.role-section label { color:var(--role-text);font-size:14px;font-weight:600 }
[data-role-detail] .role-section :is(input:not([type=checkbox]),select,textarea) { width:100%;font-size:14px;line-height:1.6;font-weight:400;padding:9px 11px;background-color:var(--role-panel) }
[data-role-detail] .role-section [aria-invalid=true] { border-color:#b63645 }
[data-role-detail] .role-section select { padding-inline-end:34px;text-overflow:ellipsis }
[data-role-detail] .role-section textarea,.role-assistant textarea { resize:vertical;line-height:1.75 }
.role-instructions { gap:10px;padding-block:12px 14px }
[data-role-detail] .role-instructions textarea { min-height:clamp(274px,35vh,460px);resize:vertical;line-height:1.9;padding:16px 18px;font-size:15px;caret-color:var(--role-accent);scroll-padding:16px }
[data-role-detail] [data-expanded] .role-instructions textarea { min-height:clamp(400px,61vh,900px) }
.role-editor-meta { justify-content:flex-end }
.role-editor-meta .role-restore { margin-right:auto }
.role-editor-meta small { font-variant-numeric:tabular-nums }
.role-section .role-checkbox { display:flex;align-items:center;gap:8px }
.role-help,[data-role-detail] .role-project-hint { padding:10px 13px;background:var(--role-well);border-radius:var(--role-control) }
[data-role-detail] .role-project-hint { margin-top:12px;color:var(--role-accent);font-size:13px }
.role-options-error,[data-orchestra-role-workbench] [role=alert] { color:#a33336;overflow-wrap:anywhere }
.role-pairing { overflow-wrap:anywhere }
.role-savebar { display:flex;align-items:center;gap:8px 16px;position:sticky;bottom:0;z-index:2;padding:13px clamp(16px,2.6cqw,28px);background:var(--role-panel);border-top:1px solid var(--role-border);border-radius:0 0 var(--role-radius) var(--role-radius);flex-wrap:wrap }
.role-save-scope { display:flex;align-items:center;gap:7px;color:var(--role-subtle);font-size:13px;overflow-wrap:anywhere }
.role-savebar .role-primary { margin-inline-start:auto }
[data-role-detail] .role-savebar [role=status] { color:var(--role-accent) }
[data-role-detail] .role-savebar .role-fix-scope { text-decoration:underline }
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
.role-kind-switch { display:flex;gap:4px;padding:4px;align-items:stretch;background:var(--role-well);border-radius:var(--role-control) }
[data-role-detail] .role-kind-switch button { flex:1 1 0;gap:6px;padding:7px 4px;background:none;color:var(--role-subtle);font-size:13px;border-color:transparent;line-height:1.45 }
[data-role-detail] .role-kind-switch button[aria-pressed=true] { color:var(--role-accent);background:var(--role-panel);border-color:var(--role-border);box-shadow:0 1px 4px #19264108 }
[data-orchestra-style=endfield] [data-role-detail] .role-kind-switch button[aria-pressed=true] { color:#181818;background:#fffa00;border-color:transparent }
.role-kind-switch span { font-size:12px;font-variant-numeric:tabular-nums;font-weight:550 }
.role-capabilities-grid,.role-picker-selected { display:grid;align-content:start;gap:10px }
.role-picker-selected:empty { display:none }
.role-picker[data-inline] { grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:12px;align-items:start }
.role-picker[data-inline] .role-picker-title { position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden }
.role-picker[data-inline] .role-picker-menu { margin:0;border:0;padding:0 }
.role-picker[data-inline] .role-picker-options { min-height:120px;max-height:clamp(220px,35vh,420px) }
.role-picker[data-inline] .role-picker-selected { padding:13px;background:var(--role-well);border-radius:var(--role-control);max-height:clamp(220px,40vh,460px);overflow:auto }
.role-picker[data-inline] .role-choice-chips { display:grid;grid-template-columns:minmax(0,1fr) }
.role-picker[data-inline] .role-choice-chips li { display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 6px;padding:5px 5px 5px 9px }
.role-picker[data-inline] .role-choice-chips small { grid-area:2/1;color:var(--role-subtle);font-size:12px }
[data-role-detail] .role-picker[data-inline] .role-choice-chips button { grid-area:1/2;align-self:center;min-width:26px;min-height:26px;padding:0;font-size:16px }
.role-picker[data-inline] .role-choice-chips li[data-unavailable] button { grid-row:1/3 }
[data-orchestra-style=endfield] [data-role-detail] .role-section-head button { padding-inline:10px }
.role-picker[data-inline] .role-picker-options .role-choice-source { margin:0;padding:8px 6px;position:sticky;top:0;z-index:1;background:var(--role-panel);border-bottom:1px solid var(--role-border) }
.role-picker[data-inline] :is(.role-choice-chips,.role-picker-options) input { scroll-margin-top:40px }
.role-picker[data-inline] .role-picker-option input { width:16px;height:16px;margin:3px 0 0 }
.role-picker[data-inline] .role-picker-option:has(input:checked) { background:var(--role-selected) }
@container roles (max-width:719px) {
 .role-editor { grid-template-columns:minmax(0,1fr) }
 .role-section-nav { display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:7px;gap:4px;border-end-start-radius:0;border-start-end-radius:var(--role-radius);border:0;border-bottom:1px solid var(--role-border) }
 [data-role-detail] .role-section-nav button { display:flex;justify-content:center;gap:6px;font-size:13px;min-height:34px;padding:6px 3px;text-align:center }
 [data-role-detail] .role-jump::after { content:none }
 .role-detail-header { gap:10px;padding:14px }
 .role-detail-actions { gap:6px }
 [data-role-detail] .role-detail-actions button { font-size:13px;padding-inline:8px }
 .role-detail-nav { gap:14px;margin-bottom:12px }
 [data-role-detail] .role-detail-nav button { padding-inline:0 }
 .role-savebar { gap:6px }
 .role-save-scope { max-width:42% }
}
@container roles (max-width:508px) {
 .role-detail-actions { flex:1 1 100% }
 .role-detail-header .role-monogram { width:40px }
 .role-savebar small,.role-savebar .role-fix-scope { order:-1;flex-basis:100% }
 .role-detail-nav { justify-content:space-between;gap:2px }
 [data-role-detail] .role-detail-nav button { font-size:13px }
 .role-detail-title h1 { font-size:19px }
 .role-section-nav svg { display:none }
}
@container roles (max-width:328px) {
 .role-section-nav {grid-template-columns:repeat(2,minmax(0,1fr))}
 .role-save-scope {max-width:100%}
}
@container rolepane (max-width:530px) {
 .role-settings-grid { grid-template-columns:minmax(0,1fr);gap:14px }
 .role-picker[data-inline] { grid-template-columns:minmax(0,1fr) }
 .role-picker[data-inline] .role-picker-selected { max-height:190px }
 .role-section {padding-block:14px;gap:12px}
 [data-role-detail] .role-instructions textarea {padding:12px}
 .role-kind-switch {display:grid;grid-template-columns:1fr 1fr}
}
@container rolepane (max-width:360px) {
 .role-scope-picker {width:100%}
 [data-role-detail] .role-scope-picker select {max-width:none;flex:1}
 .role-pane-title {padding-block:12px}
}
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
 .role-proposal summary { grid-template-columns:12px minmax(0,1fr); padding:10px 12px; gap:3px 8px; }
 .role-proposal summary .role-proposal-status { grid-area:3 / 2; justify-content:flex-start; }
 .role-proposal-comparison { grid-template-columns:1fr; }
}
`
