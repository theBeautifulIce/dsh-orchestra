import { FONT_PX } from './tokens.ts'

export const supervisionStyles=`
dialog.hs-dialog{box-sizing:border-box;width:min(96vw,780px);max-width:98vw;max-height:90dvh;overflow:auto;
 overscroll-behavior:contain;overflow-wrap:anywhere;border:0;background:#fff;color:#1b1b20;
 margin:auto;padding:0 22px 22px;font:${FONT_PX.body}px/1.55 system-ui,sans-serif;text-align:left}
.hs-dialog::backdrop{background:#10101478;backdrop-filter:blur(3px)}
.hs-dialog .hs-line,.hs-dialog .hs-top{display:flex;flex-wrap:wrap;gap:7px;align-items:center}
.hs-dialog .hs-top{position:sticky;top:0;background:#1b1b20;color:#fff;padding:12px 22px;margin:0 -22px 14px;z-index:2;justify-content:space-between}
.hs-dialog .hs-top strong{border-left:5px solid #ffe500;padding-left:10px}
.hs-dialog strong{font-size:${FONT_PX.reading}px;flex:1 1 180px;min-width:0}
.hs-dialog button,.hs-dialog select{box-sizing:border-box;max-width:100%;font:inherit;letter-spacing:normal;cursor:pointer;
 padding:7px 12px;color:#17171a;background:white;border:1px solid #aaa;white-space:normal;height:auto}
dialog.hs-dialog .hs-top button[type=button]{background:#fff!important;color:#17171a!important;border-color:#fff}
.hs-dialog button[disabled]{opacity:.58}
dialog.hs-dialog button[type=button][aria-pressed=true]{background:#1b1b20!important;color:white!important;border-color:#1b1b20!important}
dialog.hs-dialog button.hs-primary[type=button]{background:#ffeb05!important;color:#151518!important}
.hs-dialog [role=status]{padding-left:9px;border-left:4px solid #ffdb00}
.hs-dialog button.hs-primary,.hs-dialog button:enabled:hover{background:#ffeb05;color:#151518;border-color:#e3cd00}
.hs-dialog :focus{scroll-margin-block:90px 18px;outline-offset:2px}
.hs-dialog p{margin:7px 0 11px;color:#4b4b53;font:inherit}
.hs-dialog small{font-size:${FONT_PX.menu}px;color:#52525b}
.hs-dialog article,.hs-dialog details{margin:10px 0;padding:12px 0;border-top:1px solid #d4d4db}
.hs-dialog .hs-rule,.hs-dialog .hs-proof{padding:14px;background:#f5f5f3;border-left:4px solid #242428;margin:12px 0}
.hs-dialog .hs-proof{border-color:#ffdb00}
.hs-dialog .hs-reader{display:flex;align-items:baseline;justify-content:space-between;gap:4px 16px;flex-wrap:wrap;padding:6px 0}
.hs-dialog .hs-reader+.hs-reader{border-top:1px solid #d6d6d8}
.hs-dialog .hs-reader>b{white-space:nowrap}
.hs-dialog summary{cursor:pointer}
@media(max-width:520px){dialog.hs-dialog{padding-inline:12px}.hs-dialog .hs-top{margin-inline:-12px;padding-inline:12px}
.hs-dialog button,.hs-dialog select{padding:7px 9px}}
`
