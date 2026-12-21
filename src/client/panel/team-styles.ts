import { FONT_PX as font, THEMED_COLOR as c } from './tokens.ts'

export const TEAM_CSS = `
.tm-page {
  --paper:${c.surface};--edge:${c.line};--ink:${c.ink};--muted:${c.inkMuted};--well:${c.sidebar};
  --primary:${c.link};--on-primary:#fff;--radius:9px;--pad:clamp(14px,2vw,26px);
  box-sizing:border-box;container:team/inline-size;max-width:1180px;margin:auto;padding:var(--pad);
  font:${font.body}px/1.55 Inter,"Segoe UI","Microsoft YaHei UI",sans-serif;color:var(--ink);overflow-wrap:anywhere
}
[data-orchestra-style=endfield] .tm-page { --primary:#fffa00;--on-primary:#161616;--radius:2px }
.tm-page * { box-sizing:border-box;min-width:0 }
.tm-page :is(h1,h2,h3,p,ol,fieldset):not(:where(.orc-map *, .run-usage *)) { margin:0 }
.tm-page h1:not(:where(.orc-map *, .run-usage *)) { font-size:clamp(${font.titleMobile}px,3.2vw,${font.metric}px);line-height:1.2;letter-spacing:-.025em }
.tm-page h2:not(:where(.orc-map *, .run-usage *)) { font-size:${font.section}px;line-height:1.4 }
.tm-page h3:not(:where(.orc-map *, .run-usage *)) { font-size:${font.reading}px }
.tm-page p:not(:where(.orc-map *, .run-usage *)),.tm-page small:not(:where(.orc-map *, .run-usage *)) { color:var(--muted) }
.tm-page small:not(:where(.orc-map *, .run-usage *)) { font-size:${font.menu}px;font-weight:500 }
.tm-page header small { display:block;margin-top:6px;letter-spacing:.045em }
.tm-page :is(input:not([type=checkbox]),button,select,textarea):not(:where(.orc-map *, .run-usage *)) {
  max-width:100%;font:inherit;color:inherit;padding:8px 12px;line-height:1.5;
  border:1px solid var(--edge);background:var(--paper);border-radius:var(--radius)
}
.tm-page :is(button,summary):not(:where(.orc-map *, .run-usage *)) { font-weight:600;cursor:pointer }
.tm-page button:not(:where(.orc-map *, .run-usage *)) { flex-shrink:0 }
.tm-page button:not(:where(.orc-map *, .run-usage *)):hover:enabled { border-color:var(--ink);box-shadow:inset 0 -2px var(--ink) }
.tm-page :is(button,select,input,textarea,summary):not(:where(.orc-map *, .run-usage *)):focus-visible { outline:2px solid var(--ink);outline-offset:3px }
.tm-page button:not(:where(.orc-map *, .run-usage *)):disabled { cursor:default;opacity:.52 }
.tm-page button.tm-primary { background:var(--primary);color:var(--on-primary);border-color:transparent;font-weight:700;padding-inline:18px }
.tm-page button.tm-danger { background:#a92f29;color:#fff }
.tm-page button.tm-link { border-color:transparent;background:none;padding-inline:5px }
.tm-page :is(.tm-body,.tm-block,.tm-compose,.tm-form) { display:grid;grid-template-columns:minmax(0,1fr);gap:16px }
.tm-page .tm-body { border:0;padding:0;margin-top:22px }
.tm-row,.tm-actions,.tm-add,.tm-entry { display:flex;align-items:center;flex-wrap:wrap;gap:9px }
.tm-row,.tm-entry { justify-content:space-between;gap:14px }
.tm-block,.tm-compose,.tm-alert { padding:var(--pad);background:var(--paper);border:1px solid var(--edge);border-radius:var(--radius) }
.tm-compose { border-top:4px solid var(--ink) }
.tm-compose textarea { width:100%;min-height:92px;resize:vertical;padding:16px;background:var(--well);font-size:${font.reading}px }
.tm-page .tm-follow { grid-template-columns:minmax(0,1fr) auto;align-items:center;padding:12px;gap:10px }
.tm-page .tm-follow textarea { min-height:42px;font-size:${font.body}px;padding:9px 12px }
.tm-delta { display:flex;gap:6px 18px;flex-wrap:wrap;background:var(--well);border-left:4px solid var(--ink);padding:12px 14px }
.tm-records .tm-delta { margin-top:12px }
.tm-alert { margin-top:14px;border-left:5px solid var(--ink);padding-block:12px }
.tm-alert[role=alert] { border-left-color:#b73c2d }
.tm-entry { align-items:flex-start;padding-top:17px;border-top:1px solid var(--edge) }
.tm-entry>div:first-child { flex:1 1 280px;display:grid;gap:5px }
.tm-assignment { margin-top:10px }
.tm-assignment textarea { width:100%;margin-top:8px }
.tm-runs { flex:1 0 100%;width:100%;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;
  padding:14px 18px;background:var(--well);border-inline-start:4px solid var(--ink);scroll-margin-top:170px }
.tm-runs>.tm-row+.tm-row { border-top:1px solid var(--edge);padding-top:10px }
.tm-runs>.tm-row>div {flex:1 1 240px}
.tm-run-state {display:inline-block;color:var(--muted);font-size:14px}
.tm-runs>.tm-actions {justify-content:end}
@container team (max-width:450px) {
.tm-page .tm-role-pages{display:grid;grid-template-columns:1fr auto 1fr;width:100%;gap:4px}
.tm-page .tm-role-pages button{min-width:0;padding-inline:4px}
 .tm-runs {padding:12px 9px}
 .tm-runs>.tm-actions {justify-content:space-between;gap:4px;font-size:13px}
 .tm-page .tm-runs>.tm-actions button {padding-inline:5px!important;min-width:0!important;font-size:13px}
}
.tm-entry summary { font-size:${font.menu}px;padding:4px 0 }
.tm-entry .tm-warning { color:#bb472c;font-weight:600 }
.tm-block>.tm-link { justify-self:start }
.tm-page ol:not(.tm-members) { padding-inline-start:20px }
.tm-page li { padding-block:6px }
.tm-page em { background:var(--well);font-size:${font.helper}px;font-style:normal;padding:2px 6px;margin-left:6px }
.tm-presets,.tm-match { display:flex;gap:8px 14px;align-items:center;flex-wrap:wrap;justify-content:space-between }
.tm-presets { padding:14px;background:var(--well);border-inline-start:4px solid var(--ink) }
.tm-presets p { font-size:${font.menu}px }
.tm-match { grid-column:2/-1;align-items:center }
.tm-match small { flex:1 1 160px }
.tm-page .tm-match button { max-width:100%;overflow-wrap:anywhere }
.tm-identity,.tm-versions { display:grid;grid-template-columns:1fr 2fr;gap:14px }
.tm-page label:not(.tm-check) { display:grid;gap:6px;font-size:${font.menu}px;font-weight:600 }
.tm-page label :is(input:not([type=checkbox]),select) { width:100%;font-size:${font.body}px;font-weight:400 }
.tm-page .tm-check { display:flex;align-items:center;gap:4px }
.tm-page input[type=checkbox] { accent-color:var(--ink);width:16px;height:16px }
.tm-members { list-style:none;padding:0 }
.tm-page .tm-members li {
  display:grid;align-items:end;grid-template-columns:28px minmax(140px,1fr) minmax(185px,2fr) auto;
  gap:10px;border-top:1px solid var(--edge);padding:14px 0
}
.tm-number { align-self:center;font:600 ${font.body}px/1.5 monospace;color:var(--muted) }
.tm-add select { flex:1 1 180px }
.tm-foot { position:sticky;bottom:0;background:var(--paper);border-top:1px solid var(--edge);padding:12px 0 }
.tm-versions { grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr)) }
.tm-version { border:1px solid var(--edge);border-top:3px solid var(--ink);padding:16px }
.tm-version h3 { margin-top:8px }
.tm-version li { border-top:1px solid var(--edge);margin-top:10px }
.tm-records details { border-top:1px solid var(--edge);padding:14px 0 }
.tm-records summary { line-height:2 }
.tm-records summary>* { display:inline-block;vertical-align:top;margin-right:16px }
.tm-records summary :is(span,time) { font-size:${font.menu}px;color:var(--muted);font-weight:500 }
.tm-records .tm-versions { margin-top:14px }
@container team (min-width:821px) {
  .tm-page .tm-members li { padding:8px 0 }
  .tm-page .tm-form { gap:10px }
  .tm-page .tm-form label:not(.tm-check) { gap:3px }
  .tm-page .tm-block:has(.tm-form) { padding-block:16px }
}
@container team (max-width:820px) {
  .tm-page .tm-members li { grid-template-columns:28px 1fr 1.6fr }
  .tm-members .tm-actions { grid-column:2/-1 }
}
@container team (max-width:540px) {
  .tm-page .tm-follow { grid-template-columns:minmax(0,1fr) }
  .tm-page .tm-follow textarea { min-height:66px }
  .tm-page .tm-body { margin-top:12px }
  .tm-page .tm-members li { grid-template-columns:22px minmax(0,1fr) }
  .tm-members li label,.tm-members .tm-actions { grid-column:2 }
  .tm-identity { grid-template-columns:minmax(0,1fr) }
  .tm-row,.tm-actions { gap:8px }
  .tm-page button { padding:8px 9px }
  .tm-foot { position:static }
  .tm-records summary>* { display:block }
  .tm-entry>div:first-child { display:block }
}
`
