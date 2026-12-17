export const traceStyles = `
.task-run-steps .rt-line{display:flex;align-items:center;flex-wrap:wrap;gap:7px 10px;min-width:0;font-size:13px;line-height:1.5;overflow-wrap:anywhere}
.task-run-steps .rt-line :is(input,button){box-sizing:border-box;max-width:100%;min-width:0;border:1px solid var(--orchestra-line,#d9dade);border-radius:3px;font:inherit;color:var(--orchestra-ink,#191919);background:var(--orchestra-surface,#fff);min-height:34px;padding:5px 10px}
.task-run-steps .rt-line button{cursor:pointer;text-align:start}
.task-run-steps .rt-line button:disabled{opacity:.55;cursor:default}
.task-run-steps .rt-line button[aria-pressed=true]{background:var(--orchestra-ink,#191919);color:#fff}
.task-run-steps .rt-line button.rt-link{padding-inline:0;border:0;background:none;min-height:30px;font-weight:650;text-decoration:underline;text-underline-offset:3px}
.rt-digest{padding:10px 14px;border-bottom:1px solid var(--orchestra-line,#d9dade);font-size:13px;min-width:0;overflow-wrap:anywhere}
.rt-digest>div.rt-line{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px}
.rt-digest>div>button{grid-column:2;grid-row:1/3}
.rt-digest{container-type:inline-size}
@container(max-width:360px){
.rt-digest>div>strong{grid-column:1/-1}
.rt-digest>div>button{grid-row:2}
.rt-digest>div.rt-line>button{padding-inline:6px}
.rt-digest>div>span{font-size:12px;text-wrap:balance}
}
.rt-digest>div>span{grid-column:1}
[data-orchestra-style=endfield] .task-run-steps .rt-panel .rt-tabs button[aria-pressed=true]{background:#1b1b1d!important;color:#fff!important;box-shadow:inset 0 -3px #ffe900!important}
.rt-digest time,.rt-digest span,.rt-digest summary{color:var(--orchestra-inkMuted,#565966)}
.rt-digest summary{cursor:pointer;padding-top:5px}
.rt-digest details>.rt-line{padding:5px 0;gap:4px 10px}
.rt-digest .rt-link{flex:1 1 200px}
.rt-receipt{padding:4px 0}
.rt-receipt b{font-weight:600}
.rt-work{padding:10px 14px;border-bottom:1px solid var(--orchestra-line,#d9dade);font-size:13px;container-type:inline-size}
.rt-work .rt-work-title>strong{font-size:14px}
.task-run-steps .rt-work-title .rt-lane{display:inline-flex;align-items:center;gap:7px;border-color:transparent;background:transparent;padding:4px 6px}
.rt-work-title .rt-lane b{font-variant-numeric:tabular-nums}
.task-run-steps .rt-work-title .rt-lane[aria-pressed=true]{background:#1d1d1e;color:white}
[data-orchestra-style=endfield] .rt-work-title .rt-lane[aria-pressed=true]{box-shadow:inset 0 -3px #ffed00}
.task-run-steps .rt-work-title .rt-lane[aria-pressed=false]:hover{border-color:currentColor}
.rt-work-pager input{width:5em}
.rt-work p{margin:8px 0;line-height:1.6}
.rt-work .rt-toggle{margin-inline-start:auto}
.rt-work .rt-hint{flex:1 1 114px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;min-width:0}
.task-run-steps .rt-jobs{display:grid;grid-template-columns:minmax(0,1fr);gap:0;margin:8px 0}
.task-run-steps .rt-jobs button{width:100%;display:grid;grid-template-columns:6em minmax(0,1fr) minmax(6em,22%) 6em;align-items:center;gap:3px 10px;border-width:1px 0 0;border-radius:0;padding:9px 2px;overflow-wrap:anywhere}
.task-run-steps .rt-jobs button.rt-job{font-weight:400}
.rt-jobs button>span{font-size:12px;font-variant-numeric:tabular-nums}
.rt-jobs button>span:last-child{justify-self:end}
.rt-jobs button>strong{font-weight:600}
.task-run-steps .rt-jobs .rt-job:hover{background:var(--orchestra-chip,#f3f3f4)}
.rt-jobs button:hover b,.rt-jobs button:focus-visible b{text-decoration:underline;text-underline-offset:3px}
.rt-work :focus-visible{outline:2px solid currentColor;outline-offset:-2px}
@container(max-width:520px){
 .task-run-steps .rt-work-title{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px}
 .rt-work .rt-work-title .rt-toggle{grid-column:2;grid-row:1;justify-self:end}
 .rt-work .rt-work-title .rt-lane{justify-content:space-between}
 .task-run-steps .rt-jobs button{grid-template-columns:minmax(0,1fr) auto}
 .rt-jobs button>b{grid-column:1/-1;grid-row:2}
 .rt-jobs button>strong{grid-column:1/-1;grid-row:3}
 .rt-work .rt-hint{order:1;grid-column:1/-1}
}
.rt-nav{padding:10px 14px;border-bottom:1px solid var(--orchestra-line,#d9dade)}
.rt-nav input{flex:1 1 160px}.rt-window{margin-inline-start:auto}
.task-run-steps .rt-path,.rt-panel .rt-follow{min-width:0;overflow-wrap:anywhere;border-inline-start:3px solid var(--orchestra-ink,#18181b);padding:10px 12px;background:var(--orchestra-sidebar,#f6f6f5);font-size:13px;line-height:1.55;margin-block:8px}
.task-run-steps .rt-path .rt-chain{gap:5px 9px;margin-top:4px;font-size:14px}
.task-run-steps .rt-path b{background:#1e1e21;color:#fff;padding:2px 7px}
.task-run-steps .rt-path i{font:inherit;font-size:17px}
.task-run-steps .rt-path summary,.rt-panel .rt-follow summary{cursor:pointer;padding:6px 0;font-weight:600}
.task-run-steps .rt-path p,.rt-panel .rt-follow p{margin:3px 0}
.task-run-steps .rt-follow small{display:block;margin-block:6px;font-size:12px}
[data-orchestra-style=endfield] .task-run-steps .rt-path b{box-shadow:inset 0 -3px #fff200}
.rt-panel{border-block:1px solid var(--orchestra-line,#d9dade);padding-block:10px;overflow-wrap:anywhere;min-width:0}
.rt-panel .rt-tabs{margin:8px 0;gap:4px}.rt-panel .rt-tabs button{font-size:12px;padding:5px 7px}
.rt-panel .rt-reference{padding-block:7px;border-top:1px solid var(--orchestra-line,#d9dade)}
.rt-panel .rt-reference summary{font-size:13px;cursor:pointer}
.rt-panel .rt-reference code{white-space:normal;overflow-wrap:anywhere}
.rt-panel .rt-line span,.rt-panel p{color:var(--orchestra-inkMuted,#565966);font-size:13px}
.rt-panel .rt-line strong{font-weight:600}
.rt-panel .rt-pages{justify-content:flex-end}
@container task-run-steps (max-width:480px){
 .task-run-steps .rt-nav{display:grid;grid-template-columns:1fr 1fr;gap:6px}
 .task-run-steps .rt-nav>input,.rt-nav .rt-window,.rt-nav>[role=status]{grid-column:1/-1;width:100%}
 .task-run-steps .rt-nav button{text-align:center}
 .task-run-steps .rt-window{justify-content:space-between}
 .rt-reference .rt-link{flex-basis:100%}
 .task-run-steps .rt-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
 .task-run-steps .rt-tabs button{padding-inline:3px;text-align:center}
}
.rt-nav :focus-visible,.rt-panel :focus-visible,.task-step-head:focus-visible{outline:2px solid var(--orchestra-ink,#191919);outline-offset:-2px}
`
