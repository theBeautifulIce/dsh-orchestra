import { FONT_PX } from './tokens.ts'
export const mapStyles = `
dialog.orc-map{box-sizing:border-box;padding:0 22px 16px;border:0;width:min(96vw,1420px);max-width:98vw;height:min(90dvh,900px);max-height:96dvh;margin:auto;background:#fff;color:#1d1d20;font:${FONT_PX.body}px/1.45 system-ui,sans-serif;overscroll-behavior:contain;overflow:auto}
dialog.orc-map[open]{display:flex;flex-direction:column;gap:12px}
dialog.orc-map[open][data-notice]{width:min(96vw,560px);height:fit-content}
.orc-map[data-notice] > p{margin:6px 0 12px;line-height:1.65;overflow-wrap:anywhere}
.orc-map::backdrop{background:#10101470;backdrop-filter:blur(3px)}
.orc-map *{box-sizing:border-box}
.orc-map button,.orc-map select,.orc-map input{background:white;color:#19191c;border:1px solid #d6d6d6;border-radius:0;cursor:pointer;font:inherit;min-height:32px;padding:5px 10px}
.orc-map button:disabled{opacity:.5;cursor:default}
.orc-map button:hover:not(:disabled){border-color:currentColor}
.orc-map :focus-visible{outline:3px solid #485dc1;outline-offset:1px}
.om-title,.om-tools,.om-controls,.om-route,.om-zoom{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.om-title{background:#1d1d20;color:#fff;margin:0 -22px;padding:9px 18px;position:sticky;top:0;z-index:2}
.om-title strong{border-left:6px solid #ffeb00;font-size:17px;padding-left:10px;margin-right:auto}
.om-title button{background:transparent;color:white;border-color:transparent}
.om-title button:last-child{font-size:23px;line-height:1}
.om-tools strong,.om-controls small{margin-right:auto}
.om-tools input{width:235px;max-width:100%;cursor:text;border-color:#373739}
.orc-map small{font-size:13px;color:#58585b}
.om-transfers{display:flex;gap:6px;overflow:auto;min-height:38px;white-space:nowrap}
.om-transfers button[aria-pressed=true]{background:#212124;color:#fff;border-bottom:3px solid #ffeb00}
.om-stage{min-height:235px;flex:1;overflow:auto;overscroll-behavior:contain;border:1px solid #dadadc;background:radial-gradient(#ddd 1px,transparent 1px) 0 0/18px 18px,#fafaf8;cursor:grab;user-select:none}
.om-gates{position:absolute;z-index:1;display:flex;gap:24px}
.om-gates button{background:#202022;color:#fff;border:0;width:86px;font-size:13px;padding:3px}
.om-gates button:last-child{background:#ffeb00;color:#19191b}
.om-stage:active{cursor:grabbing}
.orc-map .om-node{position:absolute;display:grid;justify-items:center;background:transparent;border:0;padding:0;width:82px;gap:3px;line-height:1.2}
.om-node b{display:grid;place-items:center;width:46px;height:27px;border:1px solid #858586;font:700 ${FONT_PX.diagram}px system-ui;color:#171719;background:#fff}
.om-node span{font-size:13px;max-width:78px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:#fafaf8e8}
.om-node em{position:absolute;top:48px;max-width:78px;font:600 ${FONT_PX.helper}px/1.25 system-ui;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:#fafaf8;color:#52525a}
.om-node[aria-pressed=true] em{color:#151516}
.om-node[data-done=true] b{background:#212124;color:white;border-color:#212124}
.orc-map .om-rework[aria-pressed=true]{background:#202023;color:white;border-bottom:3px solid #ffeb00}
.om-node[data-match=true] b{box-shadow:0 -4px #ffce00}
.om-node[data-linked=true] b{outline:2px solid #cb351c}
.om-node[aria-pressed=true] b,.om-node:hover b{color:#171719;background:#ffeb00;border-color:#171719}
.om-detail{display:grid;grid-template-columns:1fr minmax(220px,28%) 1fr;gap:18px}
.om-detail section{min-width:0;overflow-wrap:anywhere;max-height:220px;overflow:auto}
.om-detail section>div{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
.om-detail button{text-align:left;white-space:normal}
.om-detail .om-links>div{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}
.om-links>div button{display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,max-content) auto;align-items:center;gap:8px;padding:4px 8px}
.om-links button span,.om-links button strong{min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.om-links button strong{max-width:10em}
.om-links footer{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:4px}
.om-links footer button{font-size:${FONT_PX.section}px;line-height:1;padding:3px 12px}
@media(max-width:1020px){.om-links button strong{max-width:5em}}
.om-detail .om-inspect{display:grid;gap:4px;width:100%;color:white;background:#202022;border:none;border-bottom:4px solid #ffeb00;padding:10px 16px}
.om-inspect strong{font-size:16px}
.om-route{background:#f7f6f2;padding:6px 10px}
.om-route button{border-color:#222;font-weight:bold}
.om-route p{max-height:74px;overflow:auto;margin:0;overflow-wrap:anywhere;flex:1 0 100%}
@media(max-width:720px){
 dialog.orc-map[open]{width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;padding:0 10px 10px;gap:7px;font-size:13px}
 .om-title{margin:0 -10px;padding:6px 8px;gap:2px}
 .om-title strong{font-size:${FONT_PX.body}px}
 .om-tools,.om-controls{gap:4px}
 .om-tools strong{flex-basis:100%}
 .om-tools input{min-width:60px;flex:1}
 .om-controls .om-zoom{margin-left:auto;gap:2px}
 .om-controls .om-zoom button{padding:4px 5px}
 .om-controls small{order:1;flex-basis:100%;font-size:12px}
 .om-detail{grid-template-columns:1fr 1fr;gap:6px}
 .om-detail section:nth-child(2){grid-row:1;grid-column:1/-1}
 .om-detail section{max-height:184px}
 .om-links>div button{grid-template-columns:auto minmax(0,1fr) auto;gap:1px 5px}
 .om-links button strong{max-width:100%;grid-area:2/2;justify-self:start}
 .om-detail .om-inspect{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px;font-size:12px}
 .om-detail .om-inspect strong{font-size:13px}
 .orc-map button:not(.om-node){padding:5px 7px}
}
`
