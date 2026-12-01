import { PANEL_STYLES, updateDisplayPreferences, type PanelStyle } from './display-preferences.ts'

export function PanelStyleSwitch({ value, persistent }: { value: PanelStyle; persistent: boolean }) {
  return <div className="ops-style-control">
    <div role="group" aria-label="界面样式" className="ops-style-switch">
      {PANEL_STYLES.map(({ id, label }) => <button
        key={id}
        type="button"
        className="ops-style-choice"
        aria-pressed={value === id}
        onClick={() => updateDisplayPreferences({ panelStyle: id })}
      >{label}</button>)}
    </div>
    {!persistent && <span role="status" className="ops-style-storage-note">样式仅保留在当前页面</span>}
  </div>
}
