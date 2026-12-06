import { FONT_PX, ROLE_CARD_RANK_PX } from './tokens.ts'

export const ROLE_OVERVIEW_CSS = `
[data-role-overview] {
  --role-paper:#fffefa;--role-bg:#f5f5ef;--role-ink:#1c302a;--role-muted:#526259;
  --role-line:#d6dbcf;--role-outline:#b9c3b6;--role-action:#244f3d;
  color:var(--role-ink);background:var(--role-bg);box-sizing:border-box;
  font-family:Inter,"Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif;
}
[data-role-overview] .role-toolbar {gap:10px;margin-bottom:23px;align-items:center}
[data-role-overview] .role-toolbar h1 {margin:0;font-size:${FONT_PX.metric}px;line-height:1.2;font-weight:780;letter-spacing:-.045em}
[data-role-overview] .role-directory-count {color:var(--role-muted);margin:9px 0 0;font-size:${FONT_PX.body}px}
[data-role-overview] .role-directory-count b {color:var(--role-ink)}
[data-role-overview] .role-new {display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:6px 15px;border:1px solid transparent;border-radius:8px;background:var(--role-action);color:#fff;font:inherit;font-weight:700}
[data-role-overview] .role-new::before {content:'＋';font-weight:400}
[data-role-overview] .role-filters {display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:0 0 16px}
[data-role-overview] .role-visually-hidden {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
[data-role-overview] .role-search, [data-role-overview] .role-filters select {border:1px solid var(--role-outline);background:var(--role-paper);border-radius:7px;height:39px;color:var(--role-ink);font:inherit;font-size:${FONT_PX.body}px}
[data-role-overview] .role-filters select {padding:5px 9px;max-width:100%;cursor:pointer}
[data-role-overview] .role-search {min-width:150px;flex:1 1 210px;max-width:338px;display:flex;align-items:center;gap:11px;padding:0 14px}
[data-role-overview] .role-search:focus-within {outline:2px solid var(--role-action);outline-offset:1px}
[data-role-overview] .role-search i {position:relative;width:11px;height:11px;border:1.5px solid var(--role-muted);border-radius:50%;flex:none;box-sizing:border-box}
[data-role-overview] .role-search i::after {content:'';position:absolute;width:6px;height:1.5px;background:var(--role-muted);transform:rotate(45deg);top:9px;left:7px}
[data-role-overview] .role-filters input[type=search] {padding:0;border:0;outline:none;background:transparent;min-width:0;max-width:100%;width:100%;color:var(--role-ink);font:inherit}
[data-role-overview] .role-open-assistant {margin-inline-start:auto;padding:6px;border:0;background:transparent;color:var(--role-action);font:inherit;font-size:${FONT_PX.menu}px;text-decoration:underline;text-underline-offset:3px}
[data-role-overview] .role-grid {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:0 0 18px}
[data-role-overview] .role-summary {min-width:0;display:flex;flex-direction:column;padding:14px;border:1px solid var(--role-line);border-radius:16px;background:var(--role-paper);box-shadow:0 9px 25px #263e2710}
[data-role-overview] .role-summary.SSR {border:1px solid transparent;background:linear-gradient(180deg,var(--role-paper),#fcf8ff) padding-box,linear-gradient(125deg,#87cad5,#c1a1db,#a0c5ed,#998bd8) border-box;box-shadow:0 9px 24px #7456a519}
[data-role-overview] .role-summary.UR {border:2px solid transparent;padding:13px;background:linear-gradient(180deg,var(--role-paper),#fffcf2) padding-box,linear-gradient(130deg,#c5903d,#ffe8a9 30%,#d7aa69 55%,#fff7d9 72%,#c69855) border-box;box-shadow:0 9px 25px #a9803426}
[data-role-overview] .role-summary-body {padding:12px 10px 10px;display:flex;flex-direction:column;flex:1;min-width:0}
[data-role-overview] .role-summary-title {display:flex;align-items:center;justify-content:space-between;gap:9px;min-height:26px}
[data-role-overview] .role-summary-title h2 {margin:0;min-width:0;font-size:${FONT_PX.section}px;line-height:1.4}
[data-role-overview] .role-summary-title button {border:0;background:transparent;padding:0;text-align:start;overflow-wrap:anywhere;font:inherit;font-weight:760;letter-spacing:-.025em;color:var(--role-ink)}
[data-role-overview] .SSR .role-summary-title button {color:#563c73}
[data-role-overview] .UR .role-summary-title button {color:#755318}
[data-role-overview] .role-summary-title button:hover {text-decoration:underline;text-underline-offset:3px}
[data-role-overview] .role-state {display:inline-flex;align-items:center;gap:5px;color:var(--role-muted);font-size:${FONT_PX.helper}px;white-space:nowrap}
[data-role-overview] .role-state i {width:6px;height:6px;border-radius:50%;background:#56866a}
[data-role-overview] .role-state[data-state="执行中"] i {background:#bd7e39}
[data-role-overview] .role-state[data-state="已停用"] i {background:#79817a}
[data-role-overview] .role-summary-brief {margin:12px 0;color:var(--role-muted);font-size:${FONT_PX.body}px;line-height:1.55;overflow-wrap:anywhere}
[data-role-overview] .role-tags {display:flex;gap:6px;flex-wrap:wrap;list-style:none;margin:0 0 12px;padding:0}
[data-role-overview] .role-tags li {border:1px solid var(--role-line);border-radius:4px;background:var(--role-bg);color:var(--role-muted);padding:6px;font-size:${FONT_PX.helper}px;line-height:1.55;overflow-wrap:anywhere;max-width:100%}
[data-role-overview] .role-summary-stats {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:auto 0 0;padding:10px 0 0;border-top:1px solid var(--role-line)}
[data-role-overview] .role-summary-stats>div {display:flex;flex-direction:column;gap:6px;border-inline-start:1px solid var(--role-line);padding:2px 6px 4px;min-width:0}
[data-role-overview] .role-summary-stats>div:first-child {border:0;padding-inline-start:0}
[data-role-overview] .role-summary-stats dt {color:var(--role-muted);font-size:${FONT_PX.helper}px;line-height:1.4}
[data-role-overview] .role-summary-stats dd {order:-1;margin:0;color:var(--role-ink);font:700 ${FONT_PX.section}px/1.35 var(--orchestra-font-mono,"IBM Plex Mono",Consolas,monospace);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
[data-role-overview] .role-project-total {color:var(--role-muted);margin-top:8px}
[data-role-overview] .role-summary-toggle {align-self:flex-end;min-height:32px;margin-top:8px;padding:4px 10px;border:1px solid var(--role-outline);border-radius:6px;background:var(--role-paper);color:var(--role-action);font:inherit;font-size:${FONT_PX.menu}px}
[data-role-overview] .role-summary-toggle:focus-visible {outline:2px solid var(--role-action);outline-offset:2px}
[data-role-overview] .role-list-empty {padding:22px 0;color:var(--role-muted)}
[data-orchestra-role-workbench] .role-banner {padding:0;border-radius:0}
[data-orchestra-role-workbench] .role-banner .cover {aspect-ratio:2.75;height:auto;border-radius:0}
.role-banner .role-art-paper {display:none}
.role-banner .role-art-window {inset:0;z-index:0}
.role-banner .role-art-window img {filter:saturate(.98) contrast(1.025)}
.role-banner .cover::after {content:"";position:absolute;z-index:1;inset:0;background:linear-gradient(90deg,#16282065,#1428210a 55%,transparent);pointer-events:none}
.role-banner .cover .mount {inset:0;z-index:4;display:block;border:1px solid #8f9d9355;background:none;box-shadow:none}
.role-banner .cover .mount::after {content:none}
.role-banner.SR .cover .mount {inset:2px;border:2px solid transparent;border-image:repeating-linear-gradient(145deg,#637491 0 4px,#c8daf2 5px,#f2f7ff 7px,#859bc2 10px) 3}
.role-banner.SR .cover .foil {inset:0;opacity:.3;background:linear-gradient(112deg,transparent 58%,#dcebffaa 63%,#ffffffcc 65%,#7ea3d888 68%,transparent 74%);mix-blend-mode:screen}
.role-banner.SSR .cover .mount {inset:3px;border:2px solid transparent;border-image:linear-gradient(130deg,#e0f9ff,#9b8aff 20%,#ff8be6 42%,#fff 55%,#75f0e6 78%,#c58aff) 2;box-shadow:inset 0 0 18px #be78ff47}
.role-banner.SSR .cover .edge {inset:8px;border:1px solid #f2dcff6b;box-shadow:none}
.role-banner.SSR .cover .foil {opacity:.46;mix-blend-mode:screen;mask-image:none;background:radial-gradient(at var(--px) var(--py),#ffe6ff77,#bc76ff44 30%,transparent 72%),linear-gradient(115deg,transparent 20%,#7cf3ff44 38%,#ffa6f25c 50%,#a48aff40 62%,transparent 80%)}
.role-banner.UR .cover .mount {inset:2px;border:4px solid transparent;border-image:linear-gradient(140deg,#fff4b8,#b87d24 12%,#fff8d6 24%,#734812 36%,#ffd978 50%,#99641b 64%,#fff7d1 78%,#c78b2c 90%,#6e4411) 4;box-shadow:inset 0 0 0 1px #4a2c08b8,inset 0 0 0 3px #ffe89ed9,inset 0 0 26px #ffc4465c}
.role-banner.UR .cover .edge {inset:9px;border:1px solid #fff0b375;box-shadow:none}
.role-banner.UR .cover .edge::before {display:none}
.role-banner.UR .cover .foil {opacity:.52;mix-blend-mode:screen;mask-image:none;background:radial-gradient(ellipse at var(--px) var(--py),#fff8cdbb,#f6bc485c 32%,transparent 66%),linear-gradient(118deg,transparent 24%,#ffeca552 44%,#fffde88c 50%,#e4a53447 56%,transparent 76%)}
.role-banner:is(.SSR,.UR) .cover .mount::before,.role-banner:is(.SSR,.UR) .cover .mount::after {content:"";position:absolute;inset:auto;width:24%;height:24px;max-width:115px;background:var(--role-wing,linear-gradient(115deg,#8cf4ff,#d39bff,#ff94dc,#fff,#88f7e2));box-shadow:none;clip-path:polygon(0 0,100% 0,100% 100%,90% 76%,90% 24%,76% 14%,18% 14%)}
.role-banner:is(.SSR,.UR) .cover .mount::before {right:-1px;top:-1px}
.role-banner:is(.SSR,.UR) .cover .mount::after {left:-1px;bottom:-1px;transform:rotate(180deg)}
.role-banner.UR {--role-wing:repeating-linear-gradient(125deg,#ffe799 0 4px,#ae792f 5px,#eece7b 7px,#fff5cc 9px)}
.role-banner .cover .corner {top:14px;left:15px;display:flex;align-items:center;gap:6px;padding:4px 8px;border:0;background:#182a25ce}
.role-banner .rank {display:flex;align-items:center;gap:6px;font-size:${ROLE_CARD_RANK_PX}px;letter-spacing:0}
.role-banner .rank::before {content:'';width:3px;height:13px;background:var(--tier,#9ab0a5);transform:skew(-13deg)}
.role-banner .levelmarks {color:#fff1c2;font-size:${FONT_PX.helper}px;line-height:1;letter-spacing:.5px}
.role-banner.SSR .cover .corner {border:1px solid #e8b6ffbf;border-radius:7px;background:linear-gradient(125deg,#1c102edb,#341a4ec7);box-shadow:0 3px 9px #2a0e4a60}
.role-banner.UR .cover .corner {border:1px solid #ffe08ae0;border-radius:7px;background:linear-gradient(130deg,#201507e6,#422b0cd6);box-shadow:0 3px 10px #24160473}
.role-banner.SSR .rank::before {background:linear-gradient(#7ef9ff,#e68aff)}
.role-banner.UR .rank::before {background:linear-gradient(#fff9d6,#e69d24)}
.role-banner.SSR .levelmarks {color:#f3d7ff}
.role-banner .opencard {bottom:9px;right:10px;width:26px;height:26px}
.role-banner .opencard::before,.role-banner .opencard::after {content:"";position:absolute;box-sizing:border-box}
.role-banner .opencard::before {width:11px;height:1.5px;left:50%;top:50%;background:currentColor;transform:translate(-50%,-50%) rotate(-45deg)}
.role-banner .opencard::after {width:7px;height:7px;left:calc(50% - 2px);top:calc(50% - 5px);border-top:1.5px solid currentColor;border-right:1.5px solid currentColor}
.role-banner.SSR .opencard {background:#221236b8;border-color:#e8baffc7}
.role-banner.UR .opencard {background:#2a1b08c2;border-color:#ffe08cd9}
[data-orchestra-style=endfield] [data-role-overview] {--role-ink:var(--orchestra-ink);--role-bg:var(--orchestra-canvas);--role-paper:var(--orchestra-surface);--role-line:var(--orchestra-line);--role-muted:var(--orchestra-inkMuted);--role-action:var(--orchestra-ink)}
[data-orchestra-style=endfield] [data-role-overview] :is(.role-summary,.role-new,.role-search,.role-filters select) {border-radius:2px}
@container(min-width:1000px){[data-orchestra-role-workbench] .role-banner .cover{aspect-ratio:3.15}}
@container(max-width:590px){[data-role-overview] .role-grid{grid-template-columns:1fr}[data-role-overview] .role-open-assistant{margin-inline-start:0}}
@container(max-width:435px){[data-role-overview] .role-search{flex-basis:100%;max-width:none}[data-role-overview] .role-new{padding-inline:10px}[data-role-overview] .role-grid .role-summary{padding:12px}[data-role-overview] .role-summary-body{padding:11px 6px 7px}[data-role-overview] .role-banner .cover{aspect-ratio:2.65}}
`
