export const assignmentStyles = `
.plan-assign{container:plan-assign/inline-size;min-width:0;--pa-line:var(--orchestra-line,#dcdcdc);--pa-ink:var(--orchestra-ink,#18181b);--pa-paper:var(--orchestra-surface,#fff);--pa-low:var(--orchestra-inkMuted,#56565b);background:var(--pa-paper);color:var(--pa-ink);border:1px solid var(--pa-line);border-inline-start:4px solid var(--pa-ink);padding:15px 18px;font-size:14px;line-height:1.6;overflow-wrap:anywhere}
.plan-assign .pa-advice{margin:12px 0;padding:12px;background:var(--orchestra-sidebar,#f4f4f3);border-block:1px solid var(--pa-line)}
.plan-assign .pa-advice textarea{box-sizing:border-box;display:block;margin:6px 0;width:100%;resize:vertical;min-height:62px;background:var(--pa-paper);color:var(--pa-ink);font:inherit;border:1px solid var(--pa-line);padding:7px 10px}
.plan-assign .pa-advice small{font-size:13px;flex:1 1 190px}
.plan-assign .pa-advice [role=status]{padding-top:10px;font-weight:600}
.plan-assign fieldset{min-inline-size:0;border:0;padding:0;margin:0}
.plan-assign h3{font-size:17px;margin:0}
.plan-assign .pa-line{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px}
.plan-assign .pa-line>*{min-width:0;max-width:100%}
.plan-assign button,.plan-assign select,.plan-assign input[type=search]{min-width:0;max-width:100%;min-height:36px;font:inherit;padding:6px 11px;color:var(--pa-ink);border:1px solid var(--pa-line);border-radius:3px;background:var(--pa-paper);box-sizing:border-box}
.plan-assign :is(button,select){cursor:pointer}
.plan-assign :is(button,input,select):disabled{opacity:.55;cursor:default}
.plan-assign button.pa-primary{background:var(--pa-ink);color:#fff;font-weight:650;border-color:transparent}
[data-orchestra-style=endfield] .plan-assign button.pa-primary{background:#fff200;color:#121212}
.plan-assign p,.plan-assign small{display:block;color:var(--pa-low);margin:3px 0;font-size:13px}
.plan-assign p[role=alert]{color:#9a3226;margin-bottom:10px}
.plan-assign .pa-tools{margin-block:12px}
.plan-assign .pa-tools label{flex:1 1 192px}
.plan-assign .pa-tools :is(input,select){display:block;width:100%;margin-top:3px}
.plan-assign .pa-members{background:var(--orchestra-sidebar,#f4f4f3);display:grid;gap:3px;max-height:135px;overflow:auto;padding:10px 12px;font-size:13px}
.plan-assign ol{list-style:none;margin:10px 0;padding:0;border-bottom:1px solid var(--pa-line)}
.plan-assign li{margin:0;list-style:none;padding-block:12px;border-top:1px solid var(--pa-line)}
.plan-assign .pa-steps li{display:grid;grid-template-columns:minmax(0,1fr) minmax(150px,38%);align-items:center;gap:4px 14px}
.plan-assign .pa-steps [data-changed=true]{box-shadow:inset 3px 0 var(--pa-ink);padding-left:10px;background:var(--orchestra-sidebar,#f4f4f3)}
[data-orchestra-style=endfield] .plan-assign .pa-steps [data-changed=true]{box-shadow:inset 4px 0 #ffe700}
.plan-assign input[type=checkbox]{accent-color:var(--pa-ink)}
.plan-assign .pa-material{grid-column:1/-1;font-size:13px}
.plan-assign .pa-diff{max-height:min(48vh,460px);overflow:auto}
.plan-assign .pa-diff .pa-line{justify-content:flex-start;margin-top:5px}
.plan-assign .pa-diff .pa-line b{border-bottom:2px solid currentColor}
.plan-assign footer{margin-top:8px;position:sticky;bottom:0;padding-block:10px;background:var(--pa-paper);border-top:1px solid var(--pa-line)}
.plan-assign :focus-visible{outline:2px solid currentColor;outline-offset:2px}
@container plan-assign (max-width:900px){.plan-assign footer{position:static}}
@media(max-height:650px){.plan-assign footer{position:static}}
@container plan-assign (max-width:470px){.plan-assign .pa-steps li{grid-template-columns:minmax(0,1fr)}.plan-assign .pa-primary{width:100%}}
`
