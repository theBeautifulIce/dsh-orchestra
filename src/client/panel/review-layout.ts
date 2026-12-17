import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'

/** Approval and memory layouts stay inside their own panel pages, including standalone embeds. */
export const REVIEW_LAYOUT_CSS = `
.ops-decisions-page, .ops-memory-page { min-width: 0; }
.ops-decisions-page { container: orchestra-decisions / inline-size; }
.ops-memory-page { container: orchestra-memory / inline-size; }
.ops-decisions-page .ops-decision-grid {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; gap: 20px;
}
.ops-decisions-page .ops-decision-grid[data-focused="true"] { grid-template-columns: minmax(0, 1fr); }
.ops-decisions-page .ops-decision-card {
  min-width: 0; padding: 22px; border: 1px solid ${COLOR.line}; border-radius: 12px;
  background: ${COLOR.surface}; overflow-wrap: anywhere; container: decision-card / inline-size;
}
.ops-decisions-page .ops-decision-header {
  display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px 16px;
}
.ops-decisions-page .ops-decision-header h2 { margin: 0; font-size: ${FONT_PX.section}px; line-height: 1.5; }
.ops-decisions-page .ops-decision-state {
  flex: none; display: inline-flex; align-items: center; padding: 3px 8px; border: 1px solid ${COLOR.line};
  border-radius: 5px; color: ${COLOR.inkMuted}; background: ${COLOR.sidebar};
  font-size: ${FONT_PX.helper}px; font-weight: 600; line-height: 1.5; max-width: 100%;
}
.ops-decisions-page .ops-decision-state[data-tone="warning"] { color: ${COLOR.warning}; background: #fff8e9; border-color: #eadbbc; }
.ops-decisions-page .ops-decision-state[data-tone="resolved"] { color: ${COLOR.inkMuted}; background: #f1f4f7; }
.ops-decisions-page .ops-decision-priority { margin: 10px 0 0; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; line-height: 1.7; }
.ops-decisions-page .ops-decision-priority strong { color: ${COLOR.ink}; font-weight: 550; }
.ops-decisions-page .ops-decision-subject {
  padding: 14px 16px; margin: 18px 0; background: ${COLOR.sidebar}; border-left: 3px solid #b7c7df; border-radius: 6px;
}
.ops-decisions-page .ops-decision-subject-label { color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.ops-decisions-page .ops-decision-summary { margin: 5px 0 0; color: ${COLOR.ink}; font-size: ${FONT_PX.body}px; line-height: 1.8; white-space: pre-wrap; }
.ops-decisions-page .ops-decision-details {
  display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 12px 16px;
  margin: 0; font-size: ${FONT_PX.body}px; line-height: 1.75;
}
.ops-decisions-page .ops-decision-details dt { color: ${COLOR.inkMuted}; }
.ops-decisions-page .ops-decision-details dd { margin: 0; min-width: 0; white-space: pre-wrap; }
.ops-decisions-page .ops-decision-evidence { display: block; margin-top: 6px; }
.ops-decisions-page .ops-decision-guidance { margin-top: 16px; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.body}px; }
.ops-decisions-page .ops-decision-guidance summary { cursor: pointer; padding-block: 6px; color: ${COLOR.link}; }
.ops-decisions-page .ops-decision-guidance p { margin: 8px 0 0; line-height: 1.75; }
.ops-decisions-page .ops-decision-handling { display: grid; gap: 16px; margin-top: 22px; padding-top: 18px; border-top: 1px solid ${COLOR.line}; }
.ops-decisions-page .ops-decision-handling-title { margin: 0; font-size: ${FONT_PX.body}px; font-weight: 650; }
.ops-decisions-page .ops-decision-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.ops-decisions-page .ops-decision-option {
  display: grid; align-content: start; justify-items: start; gap: 9px; min-width: 0;
  padding: 14px; border: 1px solid ${COLOR.line}; border-radius: 8px; background: ${COLOR.surface};
}
.ops-decisions-page .ops-decision-option p { margin: 0; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.menu}px; line-height: 1.7; }
.ops-decisions-page .ops-decision-option > button { max-width: 100%; white-space: normal; text-align: left; }
.ops-decisions-page .ops-decision-confirmation {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 18px;
  padding: 14px; border: 1px solid #eadbbc; border-radius: 8px; background: #fff8e9;
}
.ops-decisions-page .ops-review-technical, .ops-memory-page .ops-review-technical {
  display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 10px 16px;
  min-width: 0; margin: 18px 0 0; padding: 16px; border: 1px solid ${COLOR.line}; border-radius: 8px;
  background: ${COLOR.sidebar}; font-size: ${FONT_PX.menu}px; line-height: 1.7; overflow-wrap: anywhere;
}
.ops-decisions-page .ops-review-technical dt, .ops-memory-page .ops-review-technical dt { color: ${COLOR.inkMuted}; }
.ops-decisions-page .ops-review-technical dd, .ops-memory-page .ops-review-technical dd { margin: 0; min-width: 0; }
.ops-decisions-page .ops-memory-proposals, .ops-memory-page .ops-memory-entries { list-style: none; padding: 0; margin: 0; }
.ops-decisions-page .ops-decision-details + .ops-memory-proposals { margin-top: 18px; }
.ops-decisions-page .ops-memory-proposals > li { padding: 15px 0; border-bottom: 1px solid ${COLOR.line}; }
.ops-decisions-page .ops-memory-proposals > li:first-child { padding-top: 4px; }
.ops-decisions-page .ops-memory-item-title { display: flex; flex-wrap: wrap; gap: 4px; align-items: baseline; margin: 0; font-size: ${FONT_PX.body}px; }
.ops-decisions-page .ops-memory-layer, .ops-memory-page .ops-memory-layer { color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; font-weight: 400; }
.ops-decisions-page .ops-memory-proposal-reason { margin: 10px 0 0; padding: 10px 12px; background: ${COLOR.sidebar}; border-radius: 5px; font-size: ${FONT_PX.body}px; line-height: 1.75; white-space: pre-wrap; }
.ops-decisions-page .ops-memory-proposal-reason > span { display: block; margin-bottom: 3px; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.helper}px; }
.ops-decisions-page .ops-review-button, .ops-memory-page .ops-review-button {
  min-height: 44px; max-width: 100%; justify-self: start; padding: 8px 14px; border: 1px solid ${COLOR.line}; border-radius: 8px;
  background: ${COLOR.surface}; color: ${COLOR.ink}; font: inherit; font-size: ${FONT_PX.body}px; line-height: 1.5;
  cursor: pointer; white-space: normal; overflow-wrap: anywhere;
}
.ops-decisions-page .ops-review-button:disabled, .ops-memory-page .ops-review-button:disabled { cursor: not-allowed; color: ${COLOR.inkMuted}; background: ${COLOR.sidebar}; }
.ops-decisions-page .ops-review-button:focus-visible, .ops-memory-page .ops-review-button:focus-visible { outline: 2px solid ${COLOR.link}; outline-offset: 3px; }
.ops-memory-page .ops-memory-grid { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 20px; align-items: start; }
.ops-memory-page .ops-memory-side { display: grid; gap: 20px; align-content: start; min-width: 0; }
.ops-memory-page .ops-memory-section { min-width: 0; padding: 22px; border: 1px solid ${COLOR.line}; border-radius: 12px; background: ${COLOR.surface}; overflow-wrap: anywhere; }
.ops-memory-page .ops-memory-section h2 { margin: 0 0 16px; font-size: ${FONT_PX.section}px; }
.ops-memory-page .ops-memory-entries > li { display: grid; gap: 8px; padding: 18px 0; border-bottom: 1px solid ${COLOR.line}; min-width: 0; }
.ops-memory-page .ops-memory-entries > li:first-child { padding-top: 0; }
.ops-memory-page .ops-memory-entries > li:last-child { padding-bottom: 0; border-bottom: 0; }
.ops-memory-page .ops-memory-entry-header { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px 14px; }
.ops-memory-page .ops-memory-entry-title { margin: 0; font-size: ${FONT_PX.body}px; font-weight: 600; }
.ops-memory-page .ops-memory-entry-content { margin: 0; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.body}px; line-height: 1.8; white-space: pre-wrap; }
.ops-decisions-page .ops-memory-detail, .ops-memory-page .ops-memory-detail { margin: 4px 0 0; padding: 14px 16px; border-left: 2px solid #b7c7df; background: ${COLOR.sidebar}; border-radius: 5px; }
.ops-decisions-page .ops-memory-detail p, .ops-memory-page .ops-memory-detail p { margin: 6px 0 0; color: ${COLOR.inkMuted}; font-size: ${FONT_PX.body}px; white-space: pre-wrap; overflow-wrap: anywhere; }
.ops-memory-page .ops-memory-batch { display: grid; gap: 10px; min-width: 0; margin-top: 16px; padding-top: 16px; border-top: 1px solid ${COLOR.line}; }
.ops-memory-page .ops-memory-section > .ops-memory-batch:first-of-type { margin-top: 0; padding-top: 0; border-top: 0; }
.ops-memory-page .ops-memory-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.ops-memory-page .ops-memory-section > .ops-review-button { margin-top: 12px; }
@container orchestra-decisions (max-width: 960px) {
  .ops-decisions-page .ops-decision-grid { grid-template-columns: minmax(0, 1fr); }
}
@container decision-card (max-width: 400px) {
  .ops-decisions-page .ops-decision-details, .ops-decisions-page .ops-review-technical { grid-template-columns: minmax(0, 1fr); gap: 3px; }
  .ops-decisions-page .ops-decision-details dd, .ops-decisions-page .ops-review-technical dd { margin-bottom: 10px; }
  .ops-decisions-page .ops-decision-options { grid-template-columns: minmax(0, 1fr); }
}
@container orchestra-memory (max-width: 800px) {
  .ops-memory-page .ops-memory-grid { grid-template-columns: minmax(0, 1fr); }
}
@container orchestra-memory (max-width: 480px) {
  .ops-memory-page .ops-review-technical { grid-template-columns: minmax(0, 1fr); gap: 3px; }
  .ops-memory-page .ops-review-technical dd { margin-bottom: 10px; }
}
@container orchestra-decisions (max-width: 480px) {
  .ops-decisions-page .ops-decision-card { padding: 16px; }
}
`
