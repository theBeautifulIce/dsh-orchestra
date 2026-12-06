import { FONT_PX, ROLE_CARD_RANK_PX } from './tokens.ts'

export const ROLE_HOLO_CSS = `
:where([data-orchestra-role-workbench]) .card {
  --tier:#94aa9f;position:relative;border:1px solid var(--orchestra-line,#d5ddd7);border-radius:15px;
  background:var(--orchestra-surface,#fff);box-shadow:0 6px 22px #172d2410;
  transition:transform .22s ease,border-color .22s ease,box-shadow .22s ease;
}
:where([data-orchestra-role-workbench]) .card:hover {transform:translateY(-3px);border-color:var(--tier);box-shadow:0 12px 28px #142a231c}
:where([data-orchestra-role-workbench]) .SR {--tier:#8ba4be}
:where([data-orchestra-role-workbench]) .SSR {--tier:#a6a1ce}
:where([data-orchestra-role-workbench]) .UR {--tier:#bcaa7e}
:where([data-orchestra-role-workbench]) .coverbtn {
  display:block;position:relative;width:100%;border:0;padding:9px;background:transparent;text-align:left;
  border-radius:14px 14px 0 0;perspective:1100px;touch-action:manipulation;box-sizing:border-box;
}
:where([data-orchestra-role-workbench]) .coverbtn:focus-visible {outline:2px solid var(--orchestra-accent,#2a6d55);outline-offset:3px}
:where([data-orchestra-role-workbench]) .cover {
  --px:50%;--py:40%;--rotX:0deg;--rotY:0deg;--shiftX:0px;--shiftY:0px;--angle:122deg;
  position:relative;aspect-ratio:var(--role-card-aspect,4 / 5);height:auto;isolation:isolate;overflow:hidden;
  border-radius:8px;background:#e1e8e3;transform-origin:center;
  transition:transform .2s ease-out;contain:layout paint;
}
:where([data-orchestra-role-workbench]) .f0 {background:linear-gradient(145deg,#e6ece4,#bacbc3 58%,#eff3eb)}
:where([data-orchestra-role-workbench]) .f1 {background:linear-gradient(145deg,#efe9dc,#d5c6a4 58%,#f7f0df)}
:where([data-orchestra-role-workbench]) .f2 {background:linear-gradient(145deg,#eae6f1,#bdb9d2 58%,#eeedf4)}
:where([data-orchestra-role-workbench]) .f3 {background:linear-gradient(145deg,#e3ebef,#b5c9d5 58%,#eff4f5)}
:where([data-orchestra-role-workbench]) .role-art-paper {
  position:absolute;inset:10% 7% 11%;z-index:0;border:1px solid #ffffff8c;
  background:radial-gradient(ellipse at 30% 16%,#f7ffffbe,transparent 60%),linear-gradient(155deg,#b7c8c366,#506d6855);
  box-shadow:0 8px 28px #183b3626,inset 0 0 0 4px #ffffff26;
}
:where([data-orchestra-role-workbench]) .role-art-window {position:absolute;inset:10% 7% 11%;z-index:2;overflow:hidden}
:where([data-orchestra-role-workbench]) .role-art-window > .role-portrait {display:block;width:100%;height:100%;transition:filter .2s ease;filter:saturate(.99);}
:where([data-orchestra-role-workbench]) .overframe .role-art-window {inset:0 0 3%;overflow:visible}
:where([data-orchestra-role-workbench]) .overframe .role-art-window > .role-portrait {translate:var(--shiftX) var(--shiftY);filter:drop-shadow(0 9px 9px #102c3438)}
:where([data-orchestra-role-workbench]) .geo {display:block;width:100%;height:100%;background:radial-gradient(ellipse at 52% 31%,#fbfffc88 0 13%,transparent 14%),linear-gradient(130deg,transparent 42%,#284c4933 43% 58%,transparent 59%),linear-gradient(160deg,#526b61,#a7bdb0)}
:where([data-orchestra-role-workbench]) .cover .corner {position:absolute;z-index:8;top:13px;left:14px;display:flex;align-items:center;padding:5px 8px;background:#162b29d9;border:1px solid #f1f6ed6b;border-radius:3px;backdrop-filter:blur(8px)}
:where([data-orchestra-role-workbench]) .rank {font:700 ${ROLE_CARD_RANK_PX}px/1 var(--orchestra-font-mono,"IBM Plex Mono",Consolas,monospace);letter-spacing:1.5px;color:#f1f7f1}
:where([data-orchestra-role-workbench]) .opencard {position:absolute;z-index:8;bottom:12px;right:12px;width:28px;height:28px;display:grid;place-items:center;color:#eef8f4;background:#183832b3;border:1px solid #f2fffb77;border-radius:50%;font-size:17px}
:where([data-orchestra-role-workbench]) .role-card-serial {position:absolute;z-index:8;bottom:12px;left:13px;max-width:calc(100% - 58px);padding:5px 7px;color:#f8edcd;background:#24362de8;border:1px solid #d3c498a8;border-radius:2px;font:600 ${FONT_PX.helper}px/1.2 var(--orchestra-font-mono,"IBM Plex Mono",Consolas,monospace);letter-spacing:.9px}
:where([data-orchestra-role-workbench]) .cover :is(.mount,.foil,.shards,.edge,.glare,.dust) {position:absolute;pointer-events:none;inset:0;display:none}
:where([data-orchestra-role-workbench]) .cover .mount {display:block;z-index:1;inset:10% 7% 11%;border:1px solid #dce7de;box-shadow:inset 0 0 0 2px #385b4e26}
:where([data-orchestra-role-workbench]) .SR .cover .mount {border-color:#eaf3ff;box-shadow:0 0 0 1px #a6b6c7,inset 0 0 0 3px #cbd8e56b}
:where([data-orchestra-role-workbench]) .SR .cover .foil {
  display:block;z-index:3;inset:10% 7% 11%;mix-blend-mode:soft-light;opacity:.48;
  background:linear-gradient(var(--angle),transparent 12%,#95c1dc 30%,#fdf7e5 43%,#d8c0e1 51%,#abe1d2 62%,transparent 80%);
  background-size:210% 210%;background-position:var(--px) var(--py);
}
:where([data-orchestra-role-workbench]) :is(.SSR,.UR) .cover .mount {
  z-index:1;border:1px solid #ffffffba;
  background:linear-gradient(135deg,#e5fbf6,#b2b1d4 27%,#f5e1f2 50%,#a7d1d5 76%,#f1f3d3) border-box;
  box-shadow:0 0 0 1px #6f898c6b,inset 0 0 0 3px #ffffff40;
}
:where([data-orchestra-role-workbench]) :is(.SSR,.UR) .cover .mount:after {content:"";position:absolute;inset:3px;background:linear-gradient(155deg,#d8e9e8,#718f8b 55%,#b3c0d1);box-shadow:inset 0 0 32px #f9fff66b}
:where([data-orchestra-role-workbench]) :is(.SSR,.UR) .cover .foil {
  display:block;z-index:4;mix-blend-mode:soft-light;opacity:.7;
  background:linear-gradient(var(--angle),transparent 9%,#9befdb 26%,#f5e1a6 37%,#e8a5e4 46%,#afc8ff 54%,#b5fff0 63%,transparent 79%);
  background-size:240% 240%;background-position:var(--px) var(--py);
  mask-image:linear-gradient(90deg,#000b,transparent 44%,#0009 75%);
}
:where([data-orchestra-role-workbench]) .SSR .cover .shards {
  display:block;z-index:4;opacity:.22;mix-blend-mode:color-dodge;
  background:repeating-linear-gradient(126deg,#fff6 0 .5px,transparent .8px 4px),repeating-linear-gradient(36deg,#c6f5ee44 0 .5px,transparent .8px 8px);
  mask-image:radial-gradient(ellipse at var(--px) var(--py),black,transparent 72%);
}
:where([data-orchestra-role-workbench]) :is(.SSR,.UR) .cover .edge {display:block;inset:6px;z-index:5;border:1px solid #e7f2f17a;border-radius:3px;box-shadow:inset 0 0 0 2px #c1d1d329;}
:where([data-orchestra-role-workbench]) .SSR .cover .corner {background:linear-gradient(120deg,#223b3af2,#42415be6);border-color:#d4dbed}
:where([data-orchestra-role-workbench]) .SSR .rank {color:#f2edff}
:where([data-orchestra-role-workbench]) .UR .cover {background:linear-gradient(145deg,#e6ddc1,#aebca8 40%,#d2d0b4 71%,#eee7cd)}
:where([data-orchestra-role-workbench]) .UR .cover .mount {border-color:#f5edcf;background:linear-gradient(124deg,#8a754c,#ece1b0 23%,#a38e62 39%,#fff7d9 52%,#b0bbad 71%,#c8ae76) border-box;box-shadow:0 0 0 1px #95825699,inset 0 0 0 3px #d2c298}
:where([data-orchestra-role-workbench]) .UR .cover .mount:after {background:radial-gradient(ellipse at 43% 10%,#e8f5cd,#789382 58%,#345b58);}
:where([data-orchestra-role-workbench]) .UR .cover .edge {border:1px solid #fbefc2b3;box-shadow:0 0 0 2px #7b805c69,inset 0 0 0 2px #f7ebc154}
:where([data-orchestra-role-workbench]) .UR .cover .edge:before {content:"";position:absolute;inset:3px;border:1px solid transparent;background:repeating-linear-gradient(0deg,#faedc7a6 0 2px,transparent 2px 9px,#8f82496b 9px 11px,transparent 11px 17px);mask-image:linear-gradient(90deg,#000 0 5px,transparent 5px calc(100% - 5px),#000 calc(100% - 5px));}
:where([data-orchestra-role-workbench]) .UR .cover .shards {
  display:block;z-index:4;opacity:.21;mix-blend-mode:screen;
  background:repeating-linear-gradient(136deg,#f5ffdbaa 0 .6px,transparent 1px 5px),repeating-linear-gradient(46deg,#c9edff70 0 .6px,transparent 1px 5px);
  mask-image:radial-gradient(ellipse at var(--px) var(--py),black,transparent 70%);
}
:where([data-orchestra-role-workbench]) .UR .cover .foil {opacity:.86;mix-blend-mode:soft-light;mask-image:linear-gradient(90deg,#000d,transparent 47%,#000a 77%)}
:where([data-orchestra-role-workbench]) .UR .cover .corner {background:linear-gradient(130deg,#25372ce8,#5e5639e6);border-color:#d8c694}
:where([data-orchestra-role-workbench]) .UR .rank {color:#f6e7b6}
:where([data-orchestra-role-workbench]) :is(.SSR,.UR) .cover .dust {display:block;z-index:6;width:100%;height:100%;opacity:.75;}
:where([data-orchestra-role-workbench]) :is(.SR,.SSR,.UR) .cover .glare {display:block;z-index:7;opacity:0;mix-blend-mode:soft-light;background:radial-gradient(ellipse at var(--px) var(--py),#fff 0%,#ffffff6b 22%,transparent 58%);transition:opacity .22s ease}
:where([data-orchestra-role-workbench]) .cover.activeHolo {transform:rotateX(var(--rotX)) rotateY(var(--rotY))}
:where([data-orchestra-role-workbench]) .cover.activeHolo .glare {opacity:.7}
:where([data-orchestra-role-workbench]) .cover.activeHolo .foil {filter:saturate(1.25) brightness(1.08)}
:where([data-orchestra-role-workbench]) .role-hero {border-radius:14px;box-shadow:0 12px 32px #223e2f24;background:var(--orchestra-surface,#fff)}
[data-orchestra-style="endfield"] :where([data-orchestra-role-workbench]) :is(.card,.coverbtn,.cover,.role-hero) {border-radius:2px}
@media(prefers-reduced-motion:reduce){
  :where([data-orchestra-role-workbench]) .card,:where([data-orchestra-role-workbench]) .cover {transition:none;transform:none!important}
  :where([data-orchestra-role-workbench]) .role-portrait {translate:none!important}
}
`
