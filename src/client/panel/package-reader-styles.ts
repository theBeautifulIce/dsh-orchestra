import { FONT_PX } from './tokens.ts'
export const packageStyles=`
dialog.pk-reader{width:min(1120px,96vw);height:min(820px,90dvh);max-width:98vw;max-height:94dvh;box-sizing:border-box;color:#1c1d21;background:#fff;border:none;margin:auto;padding:0 18px 18px;font:${FONT_PX.body}px/1.55 system-ui,sans-serif;overflow:auto;overflow-wrap:anywhere}
.pk-reader[open]{display:flex;flex-direction:column;gap:12px}.pk-reader::backdrop{background:#10101480}
.pk-reader *{min-width:0;box-sizing:border-box}
.pk-reader :is(button,input[type=search]){padding:7px 12px;border:1px solid #d2d3d6;background:white;color:#202126;cursor:pointer;font:inherit;max-width:100%}
.pk-reader button:disabled{opacity:.55;cursor:default}
.pk-reader .pk-bar,.pk-reader .pk-nav{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.pk-reader .pk-bar{position:sticky;top:0;z-index:1;background:#202126;color:white;padding:10px 18px;margin:0 -18px}
.pk-bar strong{font-size:17px;margin-right:auto;border-left:5px solid #ffed00;padding-left:10px}
.pk-nav input[type=search]{flex:1 1 180px}
.pk-layout{display:grid;grid-template-columns:minmax(200px,30%) minmax(0,1fr);min-height:0;gap:16px;flex:1}
.pk-layout>nav,.pk-main{overflow:auto}
.pk-reader .pk-layout>nav>button{width:100%;text-align:left;display:grid;gap:4px;margin-bottom:5px}
.pk-reader .pk-layout button[aria-pressed=true]{color:#fff!important;background:#202126!important;box-shadow:inset 4px 0 #ffea00}
.pk-layout>nav>button strong{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.pk-layout>nav small{color:inherit}
.pk-reader .pk-main{padding:14px;border:1px solid #ddd}
.pk-reader .pk-main h3{margin:0;font-size:18px}
.pk-reader .pk-main p{margin:6px 0}
.pk-reader .pk-main>button{margin-top:12px}
.pk-reader .pk-show{display:none}
@media(max-width:700px){
 .pk-reader .pk-show{display:block}
 .pk-reader .pk-nav:has(input[type=search]){display:grid;grid-template-columns:1fr auto 1fr;text-align:center}
 .pk-reader .pk-nav input[type=search]{grid-column:1/-1;width:100%}
 .pk-reader .pk-nav label{grid-column:2/-1;text-align:right}
 .pk-reader .pk-bar{display:grid;grid-template-columns:1fr auto;gap:2px 6px}
 .pk-reader .pk-bar button{grid-area:1/2/3/3}
 .pk-reader .pk-layout>nav[data-visible=false]{display:none}
 .pk-reader .pk-nav button{font-size:12px!important;padding-inline:4px!important}

 .pk-reader .pk-layout{display:flex;flex-direction:column;flex:none}
 .pk-reader .pk-layout>nav{max-height:40dvh}
 .pk-reader .pk-bar{font-size:12px}.pk-reader .pk-bar strong{font-size:15px}
 .pk-reader .pk-nav{font-size:13px}
 .pk-reader .pk-nav input[type=search]{flex-basis:100%}
 .pk-reader .pk-nav button{padding:6px}
}
`
