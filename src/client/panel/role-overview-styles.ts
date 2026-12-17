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
.role-grid { display:grid;align-items:stretch;gap:16px;grid-template-columns:repeat(auto-fill,minmax(min(100%,312px),1fr)) }
.role-frame { --edge:linear-gradient(115deg,#b3c3d7,#e5ebf3 45%,#abbbcf);position:relative;isolation:isolate;border-radius:var(--role-radius);background:var(--role-panel) }
.role-frame.SR { --edge:linear-gradient(120deg,#7694ec,#d7eaff 32%,#63cad5 60%,#acbefc) }
.role-frame.SSR { --edge:linear-gradient(120deg,#b57926,#fff0ad 25%,#f1b964 55%,#fff1bf 75%,#c38727) }
.role-frame.UR { --edge:linear-gradient(115deg,#8665ef,#87d7ff 19%,#ffcee3 35%,#f8ae61 49%,#ea80bc 65%,#a897ff 84%,#7fa4dc) }
.role-frame::before { content:"";position:absolute;inset:0;pointer-events:none;padding:1px;border-radius:inherit;background:var(--edge);background-size:160% 100%;mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);mask-composite:exclude }
.role-frame:is(.SSR,.UR)::before { padding:2px }
.role-frame.UR::before { animation:role-spectrum 7s ease-in-out infinite alternate }
@keyframes role-spectrum { to {background-position:100% 0} }
.role-summary { padding:20px 20px 13px;box-shadow:0 2px 6px #17294407;display:flex;flex-direction:column;gap:12px;transition:box-shadow .18s }
.role-summary:is(:focus-within,:hover) { box-shadow:0 6px 19px #19294712 }
.role-summary:is(:hover,:focus-within):not(.UR)::before { background-position:100% 0;transition:background-position .45s }
.role-summary header { display:flex;gap:11px;align-items:center }
.role-monogram { display:grid;place-items:center;aspect-ratio:1;width:40px;flex:none;color:var(--role-accent);background:var(--role-selected);font-size:18px;font-weight:750;border-radius:var(--role-control) }
.role-summary[data-enabled=false] .role-monogram { color:var(--role-subtle);background:var(--role-well) }
.role-summary h2 { flex:1 }
[data-role-overview] .role-summary h2 button { display:block;min-height:0;background:none;border:none;text-align:left;padding:0;font-size:18px;font-weight:700;line-height:1.4 }
.role-summary h2 button::after { content:"";position:absolute;inset:0;border-radius:var(--role-radius) }
.role-state,.role-status-pill { display:inline-flex;gap:6px;align-items:center;font-size:12px;flex:none;color:var(--role-subtle) }
:is(.role-state,.role-status-pill) i { width:7px;height:7px;border-radius:50%;background:#98a2b3 }
.role-status-pill[data-enabled=true] i,.role-state[data-state="就绪"] i { background:${c.success} }
.role-state[data-state="执行中"] i { background:#3379ed;box-shadow:0 0 0 3px #398be022 }
.role-state:is([data-state="排队中"],[data-state="等待中"]) i { background:#ce8115 }
.role-summary-brief { color:var(--role-subtle);line-height:1.65;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden }
.role-tags { display:flex;gap:6px;list-style:none;padding:0;margin:0 }
.role-tags li { font-size:12px;font-weight:500;background:var(--role-well);color:var(--role-subtle);border:1px solid var(--role-border);padding:2px 8px;border-radius:5px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis }
.role-summary .role-summary-stats { display:grid;grid-template-columns:1fr .9fr 1.15fr;margin-top:auto;padding-block:4px 12px;border-bottom:1px solid var(--role-border) }
.role-summary-stats>div+div { border-inline-start:1px solid var(--role-border);padding-inline-start:clamp(10px,2cqw,20px) }
.role-summary-stats dt { color:var(--role-subtle);font-size:12px }
.role-summary-stats dd { font-size:20px;font-weight:650;line-height:1.45;font-variant-numeric:tabular-nums }
.role-summary-stats dd span { font-weight:400;color:var(--role-subtle);font-size:14px }
.role-summary footer,.role-summary footer>span { display:flex;align-items:center;gap:7px;font-size:13px;color:var(--role-subtle) }
.role-summary footer { justify-content:space-between }
.role-summary footer>span span { overflow:hidden;white-space:nowrap;text-overflow:ellipsis }
[data-role-overview] .role-summary .role-summary-toggle { position:relative;flex:none;min-height:30px;padding:3px 0 3px 8px;gap:7px;color:var(--role-subtle);font-weight:500;background:transparent;border:0 }
.role-summary-toggle i { padding:3px;width:30px;border-radius:14px;background:#94a0ae }
.role-summary-toggle i::before { content:"";display:block;height:12px;width:12px;background:white;border-radius:50%;transition:transform .2s }
.role-summary-toggle[aria-checked=true] i { background:var(--role-accent) }
.role-summary-toggle[aria-checked=true] i::before { transform:translateX(12px) }
.role-pagination { margin-top:18px;justify-content:flex-end;color:var(--role-subtle) }
.role-list-empty { display:grid;justify-items:center;gap:12px;padding:50px 12px;color:var(--role-subtle);text-align:center;background:var(--role-well);border:1px dashed var(--role-border);border-radius:var(--role-radius) }
.role-list-empty h2 { font-size:18px;color:var(--role-text) }
.role-list-empty svg { width:34px;height:34px }
@container roles (max-width:680px) {
 .role-filters { grid-template-columns:minmax(0,1fr) minmax(0,.9fr) minmax(0,1fr) }
 .role-filters .role-search { grid-column:1/-1 }
 .role-grid { gap:12px }
}
@container roles (max-width:470px) {
 .role-toolbar .role-actions { gap:5px }
 [data-role-overview] .role-toolbar button { font-size:13px;padding:7px }
 [data-role-overview] .role-filters select { padding:5px;font-size:13px }
 .role-summary { padding:16px 16px 10px }
}
@container roles (max-width:335px) { .role-filters { grid-template-columns:1fr 1fr } .role-filters label:nth-child(2) { grid-column:1/-1 } }
@media (prefers-reduced-motion:reduce) { [data-orchestra-role-workbench] *,.role-frame::before,.role-summary-toggle i::before { animation:none!important;transition:none!important } }
`
