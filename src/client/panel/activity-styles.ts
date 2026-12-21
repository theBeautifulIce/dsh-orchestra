export const activityStyles = `
.activity-explorer{container:activity/inline-size;--al-line:var(--orchestra-line,#dedee0);--al-ink:var(--orchestra-ink,#15161a);--al-paper:var(--orchestra-surface,#fff);--al-sub:var(--orchestra-inkMuted,#5c6069);--al-soft:var(--orchestra-sidebar,#f6f7f9);min-width:0;font-size:14px;color:var(--al-ink);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.activity-explorer .ae-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.activity-explorer :is(input,button){color:inherit;font:inherit;line-height:1.4;box-sizing:border-box;max-width:100%;padding:7px 12px;border:1px solid var(--al-line);background:var(--al-paper);min-height:36px;min-width:0;border-radius:3px}
.activity-explorer button{cursor:pointer}.activity-explorer button:disabled{cursor:default;opacity:.5}
.activity-explorer .ae-tools input{flex:1 1 250px}.activity-explorer input[type=number]{width:75px}
.activity-explorer .ae-filters{margin:12px 0;gap:4px}
.activity-explorer .ae-filters button{border-color:transparent;background:transparent;padding:6px 10px;font-size:13px}
.activity-explorer .ae-filters b{margin-left:5px}
.activity-explorer button.ae-primary,.activity-explorer .ae-filters button[aria-pressed=true]{background:var(--al-ink);color:white}
[data-orchestra-style=endfield] .activity-explorer button.ae-primary{background:#fffa00;color:#151515;border-color:transparent;font-weight:650}
.activity-explorer .ae-head{justify-content:space-between;margin:14px 0;font-size:13px;color:var(--al-sub)}
.activity-explorer .ae-status strong{font-size:20px;color:var(--al-ink)}
.activity-explorer ol{list-style:none;margin:0;padding:0;border:1px solid var(--al-line);background:var(--al-paper)}
.activity-explorer li+li{border-top:1px solid var(--al-line)}
.activity-explorer button.ae-entry{display:grid;width:100%;border:none;border-radius:0;grid-template-columns:minmax(7ch,.36fr) minmax(0,1fr) minmax(0,1.4fr) max-content 15px;align-items:center;gap:12px;text-align:left;min-height:51px;padding:10px 14px}
.activity-explorer button.ae-entry:is(:hover,[aria-expanded=true]){background:var(--al-soft);box-shadow:inset 3px 0 var(--al-ink)}
.activity-explorer button.ae-entry[aria-expanded=true] .ae-id{padding:1px 4px;justify-self:start;background:#fff200;color:#171717;font-weight:700}
.ae-entry :is(.ae-id,time,small){font-size:12px;color:var(--al-sub)}
.ae-entry small{margin-inline-start:8px;color:#a23526}.ae-subject{color:var(--al-sub);font-size:13px}
.ae-entry[aria-expanded=false] :is(.ae-subject,strong){display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.activity-explorer .ae-detail{background:var(--al-soft);box-shadow:inset 3px 0 var(--al-ink);padding:4px 16px 14px;max-height:min(48vh,430px);overflow:auto}
.activity-explorer .ae-detail .ae-actions{margin-bottom:10px}
.activity-explorer :is(input,button,summary,.ae-status):focus-visible{outline:2px solid var(--al-ink);outline-offset:-2px}
.ae-mode,.ae-extra,.ae-filters span{color:var(--al-sub);font-size:13px}
.ae-mode{margin:14px 0}.ae-mode button[aria-pressed=true]{border-color:var(--al-ink);font-weight:700;color:var(--al-ink);box-shadow:inset 0 -2px}
.ae-extra{margin-top:12px}.ae-extra summary{cursor:pointer;width:fit-content}
.ae-extra form{margin-top:10px}.ae-extra label{display:grid;gap:4px;max-width:100%;min-width:0}.ae-extra input{width:14em}.ae-extra [inputmode]{width:7em}.ae-extra button{align-self:end}
.ae-pair{display:grid;grid-template-columns:minmax(260px,2fr) minmax(0,3fr);gap:14px;align-items:start}
.ae-pair button.ae-choice{width:100%;display:grid;grid-template-columns:minmax(0,1fr) auto;text-align:left;padding:13px 16px;gap:5px 10px;border:0;border-radius:0;align-items:center}
.ae-choice :is(strong,span){text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
.ae-choice :is(span,small,b),.ae-reader :is(time,p,.ae-actions>span){font-size:13px;color:var(--al-sub)}
.ae-choice :is(small,b){text-align:right}.ae-choice:hover{background:var(--al-soft)}
.ae-pair .ae-choice[aria-pressed=true]{background:#202126;box-shadow:inset 4px 0 #fff000}
.ae-choice[aria-pressed=true] :is(span,small,strong,b){color:white}.ae-choice[aria-pressed=true] b{color:#fff000}
.ae-pair .ae-choice[aria-pressed=true]:focus-visible{outline:2px solid #fff000;outline-offset:-3px}
.ae-reader{background:var(--al-paper);padding:18px 22px;border:1px solid var(--al-line);min-width:0;max-height:min(65vh,600px);overflow:auto;box-sizing:border-box}
.ae-reader h2{font-size:21px;margin:20px 0 4px}.ae-reader p{margin:6px 0}.ae-reader p:first-of-type{font-size:16px;color:var(--al-ink)}
.ae-reader .ae-actions>span{margin-right:auto}.ae-reader .ae-actions{font-size:13px}.ae-reader>div[aria-live]+div{margin:18px 0}
.activity-explorer :is(.ae-mode,.ae-filters) button[aria-pressed=true]{background:#202126!important;color:#fff!important;box-shadow:inset 0 -3px #ffdf00!important}
.activity-explorer .ae-reader:focus-visible{outline:2px solid var(--al-ink);outline-offset:-2px}
.activity-explorer :is(.ae-reader,.ae-choice,.ae-entry){scroll-margin-block:170px 12px}
@container activity (max-width:730px){
 .ae-pair{grid-template-columns:minmax(0,1fr)}.ae-reader{grid-row:1;padding:12px;max-height:58vh}
 .ae-pair button.ae-choice{padding:10px}.ae-extra input{max-width:100%}

 .activity-explorer button.ae-entry{grid-template-columns:minmax(0,1fr) auto 14px;gap:5px 8px;padding:10px}
 .ae-entry .ae-id{grid-row:1}.ae-entry strong{grid-row:2;grid-column:1/3}.ae-subject{grid-row:3;grid-column:1/3}
 .ae-entry time{grid-row:1;grid-column:2}.ae-entry>span:last-child{grid-row:1/4;grid-column:3}
 .activity-explorer .ae-tools input{flex-basis:100%}.activity-explorer .ae-actions{gap:5px}
 .activity-explorer .ae-actions :is(input,button){padding-inline:7px}.activity-explorer .ae-filters{gap:2px}
 .activity-explorer input[type=number]{width:56px}
}
`
