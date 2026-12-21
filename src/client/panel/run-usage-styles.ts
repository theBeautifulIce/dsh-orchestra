export const usageStyles = `
.run-usage .ru-summary{display:flex;gap:2px;padding:4px 14px 8px;overflow:auto}
.run-usage .ru-summary button{flex:1;min-width:24px;display:flex;position:relative;justify-content:center;align-items:end;gap:2px;height:56px;padding:1px 1px 19px;border:0;border-bottom:2px solid transparent;background:var(--ru-soft);color:var(--ru-ink)}
.run-usage .ru-summary button[aria-current],.run-usage .ru-summary button:hover{border-bottom-color:currentColor}
.ru-summary i{display:block;width:5px;background:currentColor}
.ru-summary i+i{background:var(--ru-time)}
.ru-summary small{position:absolute;bottom:1px;font-size:11px}
@container run-usage (max-width:920px){.run-usage .ru-summary{display:none}}
.ru-summary i[data-unknown=true]{border-top:2px dotted var(--ru-sub)}
.run-usage .ru-rail[data-peak=true] i{border-inline-end:6px solid #ffe100;box-sizing:border-box;box-shadow:inset -1px 0 var(--ru-ink)}
.run-usage button.ru-row[data-marked=true]{background:var(--ru-soft);box-shadow:inset 5px 0 #ffe100}
.run-usage .ru-attempts{display:grid;gap:4px;margin:8px 0}
.ru-attempts button{text-align:left;white-space:normal}
.run-usage {
  --ru-paper:var(--orchestra-surface,#fff);--ru-soft:var(--orchestra-sidebar,#f4f5f7);--ru-ink:var(--orchestra-ink,#17181b);
  --ru-line:var(--orchestra-line,#dedfe1);--ru-sub:var(--orchestra-inkMuted,#565d69);--ru-time:#375fcc;
  container:run-usage / inline-size;min-width:0;border:1px solid var(--ru-line);background:var(--ru-paper);
  color:var(--ru-ink);font-size:13px;line-height:1.45;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;
}
[data-orchestra-style=endfield] .run-usage{--ru-time:#ffd200}
.run-usage [inert]{opacity:.72;pointer-events:none}
.run-usage .ru-line{display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px}
.run-usage .ru-heading,.run-usage .ru-footer,.run-usage .ru-filter{padding:9px 14px}
.run-usage .ru-heading strong{font-size:17px;margin-inline-start:4px;letter-spacing:-.015em}
.run-usage .ru-heading>span{color:var(--ru-sub)}
.run-usage .ru-heading strong,.run-usage button.ru-toggle{color:var(--ru-ink)}
.run-usage .ru-heading .ru-options{margin-inline-start:auto;gap:10px}
.run-usage .ru-line :is(button,select,input){
  box-sizing:border-box;font:inherit;min-height:32px;max-width:100%;min-width:0;background:var(--ru-paper);
  border:1px solid var(--ru-line);border-radius:3px;color:inherit;padding:4px 10px;cursor:pointer
}
.run-usage .ru-line input{width:64px;cursor:text}
.run-usage .ru-heading button.ru-toggle{font-weight:700;border:0;font-size:15px;padding-inline:0 4px}
.run-usage .ru-heading button.ru-toggle span{display:inline-block;width:18px}
.run-usage .ru-options button[aria-pressed=true]{background:var(--ru-ink);color:#fff;border-color:var(--ru-ink)}
[data-orchestra-style=endfield] .run-usage .ru-line.ru-options button[aria-pressed=true]{
 background:#17181b!important;color:#fff!important;box-shadow:inset 0 -3px #fffa00!important}
.run-usage .ru-options button{border-radius:0;min-width:54px}
.run-usage button.ru-row{
  font:inherit;font-variant-numeric:tabular-nums;display:grid;grid-template-columns:minmax(0,1.3fr) repeat(2,minmax(0,1fr)) 14px;gap:18px;
  align-items:center;text-align:left;width:100%;min-height:42px;min-width:0;padding:7px 14px;
  border:0;border-radius:0;border-top:1px solid var(--ru-line);background:var(--ru-paper);color:var(--ru-ink);cursor:pointer
}
.run-usage button.ru-row:is(:disabled,[disabled]){cursor:default;color:var(--ru-sub);opacity:1}
.run-usage button.ru-row:is(:enabled:hover,[aria-expanded=true]){background:var(--ru-soft);box-shadow:inset 3px 0 var(--ru-ink)}
.run-usage :is(button,input,select,summary):focus-visible{outline:2px solid var(--ru-ink);outline-offset:-2px}
.run-usage button.ru-calls{grid-template-columns:minmax(0,1.3fr) repeat(3,minmax(0,1fr)) 14px}
.run-usage .ru-footer .ru-peaks{gap:4px 10px}
.run-usage .ru-footer .ru-peaks button{display:block;max-width:min(100%,18em);text-overflow:ellipsis;overflow:hidden;white-space:nowrap;padding:4px;border:0;color:var(--ru-ink);font-weight:600;text-decoration:underline;text-underline-offset:3px}
.ru-track,.ru-item{display:flex;gap:10px;align-items:center;min-width:0}
.ru-item strong,.ru-item small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ru-item strong{font-size:14px;flex:1 1 auto}
.ru-item small{max-width:45%;flex-shrink:0}
.run-usage small,.ru-unit,.ru-no,.run-usage .ru-footer,.run-usage .metric-muted{font-size:12px;color:var(--ru-sub)}
.ru-no{min-width:2.4ch}
.ru-unit{min-width:3.1em}
.ru-duration .ru-unit{min-width:2em}
.ru-rail{flex:1;min-width:18px;height:8px;background:color-mix(in srgb,var(--ru-ink) 9%,var(--ru-paper));overflow:hidden}
.ru-rail i{display:block;height:100%;background:var(--ru-ink);min-width:2px}
.ru-duration .ru-rail i{background:var(--ru-time);box-shadow:inset 0 -1px #0004}
.ru-value{font-size:13px;font-weight:600;min-width:7ch;text-align:right;max-width:57%}
.ru-duration .ru-value{min-width:10ch}
.ru-detail{background:var(--ru-soft);border-inline-start:3px solid var(--ru-ink);padding:12px 18px}
.ru-detail .role-token-grid dd{white-space:normal}
.ru-detail .role-metric-table{table-layout:fixed;width:100%}
.ru-detail .role-metric-table td:first-child{min-width:0}
.ru-detail p{margin-block:6px}
.ru-footer,.ru-filter{border-top:1px solid var(--ru-line)}
.run-usage .ru-footer{justify-content:space-between;gap:8px}
.run-usage .ru-pages{gap:6px;color:var(--ru-ink)}
.run-usage .ru-pages button{min-width:32px;padding:3px 8px}
.run-usage .ru-pages button:disabled{opacity:.52;cursor:default}
@container run-usage (max-width:1090px){
  .run-usage button.ru-calls{grid-template-columns:minmax(0,1fr) 12px;gap:5px 8px}
  .run-usage button.ru-calls .ru-item{grid-column:1}
  .run-usage button.ru-row.ru-calls>span:last-child{grid-column:2;grid-row:1/5}
}
@container run-usage (max-width:880px){
  .run-usage button.ru-row{grid-template-columns:minmax(0,1fr) minmax(0,1fr) 14px;gap:5px 12px;padding-block:9px}
  .run-usage button.ru-row.ru-calls{grid-template-columns:minmax(0,1fr) 12px}
  .ru-item{grid-column:1/3}.ru-item strong{flex:0 1 auto}
  .run-usage button.ru-row>span:last-child{grid-column:3;grid-row:1/3}
  .run-usage .ru-heading .ru-options{margin:0}
}
@container run-usage (max-width:565px){
  .run-usage button.ru-row{grid-template-columns:minmax(0,1fr) 12px;gap:5px 8px;padding-inline:10px}
  .ru-item{grid-column:1}.ru-item strong{white-space:normal;line-height:1.4}
  .run-usage button.ru-row>span:last-child{grid-column:2;grid-row:1/4}
  .ru-track,.ru-item{gap:7px}
  .ru-duration .ru-unit{min-width:3.1em}.ru-value,.ru-duration .ru-value{min-width:11ch}
  .run-usage .ru-heading,.run-usage .ru-footer,.run-usage .ru-detail{padding:9px 10px}
  .run-usage .ru-heading{gap:6px 10px}.run-usage .ru-heading strong{font-size:15px}
  .run-usage .ru-heading .ru-options{width:100%;justify-content:space-between;gap:6px}
  .run-usage .ru-line :is(button,select){padding-inline:6px;min-height:36px}
  .run-usage .ru-options button{min-width:44px}
  .run-usage .ru-pages{gap:4px}
}
@container run-usage (max-width:500px){
  .run-usage .ru-pages{display:grid;width:100%;grid-template-columns:34px minmax(45px,64px) auto minmax(40px,1fr) 34px}
  .run-usage .ru-pages>span:first-child{grid-column:1/4}
  .run-usage .ru-pages select{grid-column:4/-1;width:100%;padding-inline:4px}
  .run-usage .ru-pages button{white-space:nowrap;padding-inline:3px}
  .run-usage .ru-pages input{width:100%;padding-inline:3px}
}
`
