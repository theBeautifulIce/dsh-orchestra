import { FONT_PX } from './tokens.ts'

export const fileReviewStyles=`
.orc-signing>summary{font-size:${FONT_PX.reading}px;font-weight:700;padding:8px 0;cursor:pointer}
.orc-signing fieldset{min-width:0;margin:0}
.orc-signing .sign-files{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:0 14px}
.sign-files label,.sign-files select{min-width:0;width:100%;max-width:100%;box-sizing:border-box}
.orc-signing .sign-summary{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;background:var(--orchestra-surface,#fff);
  color:var(--orchestra-ink,#19191c);padding:12px 14px;margin-block:6px 14px;overflow-wrap:anywhere;
  border:1px solid var(--orchestra-line,#ddd);border-left:5px solid currentColor}
.orc-signing .sign-summary[data-ready=true]{border-left-color:#f5d300}
.sign-summary>div{min-width:0;flex:1 1 290px}
.sign-summary p{margin:3px 0;color:var(--orchestra-inkMuted,#55555c)}
.sign-summary strong{font-size:${FONT_PX.section}px}
.sign-summary button{overflow-wrap:anywhere;white-space:normal;max-width:100%;height:auto}
.orc-signing .sign-summary .ops-button[type=button]:enabled{background:#ffeb00!important;color:#17171a!important;border:0}
.orc-signing .sign-summary .ops-button[type=button]:focus-visible{outline:2px solid #202023;outline-offset:2px}
.orc-signing .sign-actions{margin:12px 0;padding-top:10px;border-top:1px solid var(--orchestra-line,#ddd)}
`
