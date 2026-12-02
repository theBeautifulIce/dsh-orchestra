import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'

/** The global center shares the panel's visual language without styling the DSH host. */
export const TASK_CENTER_CSS = `
.local-center { display: grid; align-content: start; gap: 20px; min-width: 0; }
.local-center-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.local-center-header > div { min-width: 0; flex: 1 1 280px; }
.local-center-header h1 { margin: 0; color: ${COLOR.ink}; font-size: ${FONT_PX.title}px; line-height: 1.35; letter-spacing: -.025em; }
.local-center-header p { margin: 8px 0 0; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.body}px; line-height: 1.7; overflow-wrap: anywhere; }
.local-center .local-center-eyebrow { margin: 0 0 8px; color: ${COLOR.link}; font-size: ${FONT_PX.helper}px; font-weight: 650; }
.local-center-tools { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 14px; border: 1px solid ${COLOR.line}; border-radius: 12px; background: ${COLOR.sidebar}; }
.local-center-tools form { display: flex; align-items: center; gap: 8px; flex: 1 1 260px; min-width: 0; }
.local-center-tools input:not([type=checkbox]), .local-center-tools select, .local-center button.center-action {
  box-sizing: border-box; min-width: 0; min-height: 44px; max-width: 100%; padding: 9px 12px;
  border: 1px solid ${COLOR.line}; border-radius: 8px; background: ${COLOR.surface}; color: ${COLOR.ink}; font: inherit; font-size: ${FONT_PX.body}px;
}
.local-center-tools input:not([type=checkbox]) { flex: 1; width: 100%; }
.local-center-tools select { flex: 0 1 200px; padding-inline-end: 32px; }
.local-center-tools label { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.menu}px; }
.local-center-tools input[type=checkbox] { width: 16px; height: 16px; flex: none; accent-color: ${COLOR.link}; margin: 0; }
.local-center button.center-action { cursor: pointer; font-weight: 550; white-space: normal; }
.local-center button.center-action:hover:not(:disabled) { background: ${COLOR.selected}; border-color: #c4d5f5; }
.local-center button.center-action:disabled { cursor: not-allowed; color: ${COLOR.inkMuted}; background: ${COLOR.sidebar}; }
.local-center-tools form .center-action { flex: none; }
.local-center .local-center-source-summary { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 18px; margin: -10px 0 0; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.local-center-source-summary time { font-variant-numeric: tabular-nums; }
.local-center-approvals { display: grid; gap: 12px; min-width: 0; }
.local-center-approval { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; padding: 20px; border: 1px solid ${COLOR.line}; border-radius: 12px; background: ${COLOR.surface}; }
.local-center-approval[data-priority=high], .local-center-approval[data-priority=urgent], .local-center-approval[data-priority=critical] { border-inline-start: 3px solid #c39449; }
.local-center-approval > div { min-width: 0; flex: 1; }
.local-center-approval > .local-center-approval-actions { display: flex; flex: 0 1 auto; flex-wrap: wrap; gap: 8px; }
.local-center-approval strong, .local-center-approval small { display: block; overflow-wrap: anywhere; }
.local-center-approval strong { color: ${COLOR.ink}; font-size: ${FONT_PX.body}px; font-weight: 650; }
.local-center-approval p { margin: 10px 0; line-height: 1.7; overflow-wrap: anywhere; }
.local-center-approval small { margin-top: 6px; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; line-height: 1.65; }
.local-center-approval .approval-type { display: inline-flex; padding: 3px 8px; border-radius: 5px; background: ${COLOR.sidebar}; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.local-center-approval button { flex: none; align-self: center; }
.local-center .local-center-empty { margin: 0; padding: 36px 20px; border: 1px dashed ${COLOR.line}; border-radius: 12px; color: ${COLOR.inkMuted}; text-align: center; line-height: 1.7; }
.local-center-paging { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
.local-center-paging:empty { display: none; }
.local-center-focus { display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; overflow: auto; }
.local-center-back { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; flex: none; padding: 10px 18px; border-bottom: 1px solid ${COLOR.line}; background: ${COLOR.surface}; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.menu}px; }
.local-center-back button { min-height: 36px; padding: 6px 0; border: 0; background: transparent; color: ${COLOR.link}; cursor: pointer; font: inherit; font-weight: 550; }
.local-center-back button:focus-visible { outline: 2px solid ${COLOR.link}; outline-offset: 3px; }
.local-center-origin { color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
@container orchestra-panel (max-width: 700px) {
  .local-center { gap: 16px; }
  .local-center-header h1 { font-size: ${FONT_PX.titleMobile}px; }
  .local-center-header > div { flex-basis: 100%; }
  .local-center-tools { gap: 10px; padding: 12px; }
  .local-center-tools form { flex-basis: 100%; }
  .local-center-tools select { flex: 1 1 160px; }
  .local-center-approval { flex-wrap: wrap; gap: 14px; padding: 16px; }
  .local-center-approval > div { flex-basis: 100%; }
  .local-center-approval button { width: 100%; }
  .local-center .local-center-source-summary { margin-top: -6px; }
}
`
