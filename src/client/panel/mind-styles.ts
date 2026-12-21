export const mindStyles=`
.mdesk{margin:20px 0 12px;background:var(--paper);border:1px solid var(--edge);border-radius:var(--radius);
 padding:var(--pad);font-variant-numeric:tabular-nums;display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
.mdesk-bar,.mdesk-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:18px}
.mdesk-bar h2,.mdesk-row h3{letter-spacing:-.015em}
.mdesk-bar p,.mdesk-row p{margin-top:4px;font-size:14px}
.md-consult{padding:12px 16px;background:var(--well);overflow-wrap:anywhere;border-inline-start:4px solid var(--ink)}
.md-scope{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.md-scope label{font-weight:750}
.md-scope select{min-width:0;flex:1 1 270px;width:100%;text-overflow:ellipsis}
.md-consult form{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin-top:12px;font-size:14px}
.md-consult .md-progress{grid-template-columns:minmax(0,1fr) auto;flex:2 1 360px;min-width:0;margin:0;gap:8px}
.md-progress input{min-width:0;width:100%}
.md-answer{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.md-answer span{flex:1 1 220px;line-height:1.65}
.md-consult textarea{width:100%;resize:vertical}
.md-consult details{border-top:1px solid var(--edge);padding-block:8px}
.md-consult summary{cursor:pointer;font-weight:700}
.md-consult details p{margin:7px 0;white-space:pre-wrap}
.md-consult .tm-row small{flex:1 1 290px}
.md-consult .tm-actions{min-width:0}
.md-consult button{max-width:100%;white-space:normal}
.mdesk-nav{display:flex;gap:6px 20px;flex-wrap:wrap;border-bottom:1px solid var(--edge)}
.tm-page .mdesk-nav button{display:inline-flex;align-items:center;gap:7px;border:0;border-radius:0;
 padding:8px 0 10px;font-size:14px;color:var(--muted);background:transparent}
.tm-page .mdesk-nav b{font-size:16px}
.tm-page .mdesk-nav button[aria-pressed=true]{box-shadow:inset 0 -3px var(--ink);color:var(--ink);font-weight:700}
[data-orchestra-style=endfield] .tm-page .mdesk .mdesk-nav button{
 padding-inline:0!important;background:none!important;clip-path:none!important;min-height:38px}
[data-orchestra-style=endfield] .tm-page .mdesk .mdesk-nav button[aria-pressed=true]{
 box-shadow:inset 0 -4px #161616!important}
[data-orchestra-style=endfield] .tm-page .mdesk .mdesk-nav button[aria-pressed=true] b{
 background:#fffa00;color:#161616;padding-inline:5px;line-height:1.3}
.md-usage,.md-usage-bar{display:flex;align-items:center;flex-wrap:wrap;gap:4px 14px}
.md-usage{font-size:14px;font-variant-numeric:tabular-nums;line-height:1.8}
.md-usage-bar>div{flex:1 1 350px}
.md-usage-bar:has([aria-expanded=true]){background:var(--well);padding:10px 14px}
.mdesk-search{display:flex;gap:8px;flex-wrap:wrap}
.mdesk-search input{flex:1 1 110px}
.mdesk-row{padding-bottom:14px;border-bottom:1px solid var(--edge)}
.mdesk-row small{display:block;margin-bottom:3px}
.mdesk-row .tm-actions{max-width:380px;justify-content:end}
.mdesk-row .tm-actions>button{font-size:14px}
.mdesk-empty{padding:18px 0}
@container team (max-width:750px) {
 .mdesk-bar,.mdesk-row{grid-template-columns:minmax(0,1fr);gap:10px}
 .mdesk-row .tm-actions{max-width:none;justify-content:start}
 .mdesk-nav{gap:0 16px}
}
@container team (max-width:410px) {
 .mdesk{padding:12px}
 .md-consult{padding:10px;margin-inline:-8px}
 .md-consult .tm-actions,.md-consult .tm-actions button{width:100%}
 .mdesk-nav{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 12px}
 .tm-page .mdesk-nav button{font-size:13px}
 .tm-page .mdesk :is(button,input):not(:where(.orc-map *, .run-usage *)){font-size:13px;padding-inline:7px}
 .tm-page .mdesk-nav button{padding-inline:0}
}
.ds-scope{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;overflow-wrap:anywhere}
.ds-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));background:var(--ink);color:var(--paper);gap:14px;padding:16px 20px;font-size:13px}
.ds-stats b{display:block;font-size:24px;line-height:1.25;letter-spacing:-.02em;margin-top:5px}
.ds-stats span:last-child b{color:#ffed39}
.ds-scope .tm-row select{max-width:100%;min-width:0}
.ds-scope h3,.ds-scope .mdesk-row,.ds-scope button{scroll-margin-block:165px 12px}
.ds-scope > div[hidden]{display:none!important}
@media(max-width:600px){.ds-stats{gap:6px;padding:12px}.ds-stats span{display:flex;align-items:center;justify-content:space-between;gap:5px}.ds-stats b{font-size:17px;margin:0}}
`
