import { THEMED_COLOR as c } from './tokens.ts'

export const ROLE_OVERVIEW_CSS = `
[data-orchestra-role-workbench] {
  --role-text:${c.ink};--role-subtle:${c.inkMuted};--role-panel:${c.surface};--role-well:${c.sidebar};
  --role-border:${c.line};--role-accent:${c.link};--role-selected:${c.selected};--role-radius:14px;
  --role-primary:${c.link};--role-on-primary:white;--role-control:8px;
  box-sizing:border-box;container:roles / inline-size;max-width:1180px;margin:auto;padding:clamp(14px,2.3vw,32px);
  color:var(--role-text);font-family:Inter,"Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif;font-size:14px;line-height:1.55
}
[data-orchestra-style=endfield] [data-orchestra-role-workbench] { --role-radius:4px;--role-control:3px;--role-primary:#fffa00;--role-on-primary:#171717 }
[data-orchestra-role-workbench] * { box-sizing:border-box;min-width:0 }
[data-orchestra-role-workbench] :is(h1,h2,h3,p,dl,dd) { margin:0;overflow-wrap:anywhere }
[data-orchestra-role-workbench] :is(button,input,select,textarea,summary) { font:inherit;letter-spacing:normal }
[data-orchestra-role-workbench] button,
[data-orchestra-role-workbench] :is(input:not([type=checkbox]),select,textarea) {
  color:var(--role-text);background-color:var(--role-panel);border:1px solid color-mix(in srgb,var(--role-text) 15%,var(--role-panel));
  min-height:36px;border-radius:var(--role-control);padding:7px 11px;max-width:100%;transition:border-color .18s,background-color .18s
}
[data-orchestra-role-workbench] button { display:inline-flex;justify-content:center;align-items:center;gap:6px;font-weight:600;cursor:pointer;overflow-wrap:anywhere;clip-path:none }
[data-orchestra-role-workbench] :is(button,summary):focus-visible,
[data-orchestra-role-workbench] :is(input,select,textarea):focus { outline:2px solid var(--role-accent);outline-offset:2px }
[data-orchestra-role-workbench] button:disabled { cursor:default;opacity:.52 }
[data-orchestra-role-workbench] button:hover:enabled { border-color:var(--role-accent);color:var(--role-accent) }
[data-orchestra-role-workbench] button.role-primary { color:var(--role-on-primary);background:var(--role-primary);border-color:transparent;padding-inline:16px }
[data-orchestra-role-workbench] button.role-primary:hover:enabled { color:var(--role-on-primary);border-color:transparent;filter:brightness(.94) }
[data-orchestra-role-workbench] :is(input,select,textarea) { accent-color:var(--role-accent) }
[data-orchestra-role-workbench] svg { flex:none }
.role-toolbar,.role-actions,.role-pagination,.role-detail-actions { display:flex;gap:8px;align-items:center;flex-wrap:wrap }
.role-toolbar { justify-content:space-between;gap:14px 24px;margin-bottom:22px }
[data-orchestra-role-workbench] h1 { font-size:27px;line-height:1.3;font-weight:750;letter-spacing:-.035em }
.role-toolbar .role-directory-count { margin-top:5px;color:var(--role-subtle);font-size:13px }
.role-directory-count b { color:var(--role-text);font-variant-numeric:tabular-nums }
.role-visually-hidden { position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%) }
.role-filters { display:grid;grid-template-columns:minmax(192px,1fr) minmax(130px,20%) 122px 132px;gap:9px;margin:0 0 20px }
.role-search { position:relative }
.role-search svg { position:absolute;top:50%;transform:translateY(-50%);left:12px;color:var(--role-subtle);pointer-events:none }
[data-role-overview] .role-filters :is(input,select) { width:100%;height:40px;font-size:14px }
[data-role-overview] .role-search input[type=search] { padding-left:38px }
.role-grid { display:grid;gap:0;grid-template-columns:minmax(0,1fr);border-block:1px solid var(--role-border);background:var(--role-panel) }
.role-summary { display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr) minmax(135px,.85fr) auto;align-items:center;gap:16px;padding:18px 14px;overflow-wrap:anywhere }
.role-summary+.role-summary {border-top:1px solid var(--role-border)}
.role-summary:focus-within,.role-summary:hover{box-shadow:inset 3px 0 var(--role-text);background:var(--role-well)}
.role-summary header{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.role-summary h2{font-size:17px;line-height:1.3}
[data-role-overview] .role-summary .role-open {font:inherit;min-height:28px;padding:0;border:0;background:transparent;text-align:left}
.role-state,.role-status-pill{background:var(--role-well);color:var(--role-text);font-size:12px;padding:2px 7px}
.role-state[data-state="执行中"]{color:white;background:#303039}
.role-state[data-state="待修复"]{color:#9f341e;background:#ffece7}
.role-summary small{display:block;color:var(--role-subtle);font-size:13px}
.role-links summary{cursor:pointer;font-weight:600}.role-links p{margin:6px 0;font-size:13px}
.role-summary-brief{line-height:1.55;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.role-summary .role-actions{gap:5px}
[data-role-overview] .role-summary .role-actions button {padding:6px 10px;font-size:13px}
@container roles (max-width:930px) {
  .role-summary{grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) minmax(130px,1fr);gap:10px}
  .role-summary .role-actions{grid-column:1/-1;justify-content:start}
}
@container roles (max-width:640px) {
  .role-summary{grid-template-columns:minmax(0,1fr);padding:16px 12px}
  .role-summary .role-actions{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}
  [data-role-overview] .role-summary .role-actions button{padding-inline:2px}
}
.role-summary-stats>div{display:flex;justify-content:space-between;align-items:baseline;gap:6px;font-size:13px}
.role-summary-stats dd{font-weight:650;font-variant-numeric:tabular-nums}
.role-summary-stats dt{color:var(--role-subtle)}
.role-summary-stats{max-width:160px}
@container roles (max-width:640px){.role-summary-stats{display:flex;gap:10px;flex-wrap:wrap;max-width:none}}
.role-pagination { margin-top:18px;justify-content:flex-end;color:var(--role-subtle) }
.role-list-empty { display:grid;justify-items:center;gap:12px;padding:50px 12px;color:var(--role-subtle);text-align:center;background:var(--role-well);border:1px dashed var(--role-border);border-radius:var(--role-radius) }
.role-list-empty h2 { font-size:18px;color:var(--role-text) }
.role-list-empty svg { width:34px;height:34px }
@container roles (max-width:680px) {
 .role-filters { grid-template-columns:minmax(0,1fr) minmax(0,.9fr) minmax(0,1fr) }
 .role-filters .role-search { grid-column:1/-1 }
}
@container roles (max-width:470px) {
 .role-toolbar .role-actions { gap:5px }
 [data-role-overview] .role-toolbar button { font-size:13px;padding:7px }
 [data-role-overview] .role-filters select { padding:5px;font-size:13px }
}
@container roles (max-width:335px) { .role-filters { grid-template-columns:1fr 1fr } .role-filters label:nth-child(2) { grid-column:1/-1 } }
@media (prefers-reduced-motion:reduce) { [data-orchestra-role-workbench] * { animation:none!important;transition:none!important } }
`
