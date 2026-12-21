import {
  EVENT_PAGE_SIZES, PANEL_STYLES, TASK_VIEWS, resetDisplayPreferences,
  updateDisplayPreferences, useDisplayPreferences,
} from './display-preferences.ts'

export function DisplayPreferenceSettings() {
  const { preferences, persistent } = useDisplayPreferences()

  return <section className="ops-surface" data-orchestra-motion="block" aria-label="显示偏好">
    <header className="ops-surface-head">
      <h2 id="display-preferences-title" tabIndex={-1} className="ops-settings-anchor">显示偏好</h2>
      <button type="button" className="ops-button" onClick={resetDisplayPreferences}>恢复显示默认值</button>
    </header>
    <div className="ops-inset">
      <p>偏好保存在当前浏览器，同一地址下的面板共用。界面样式立即生效；任务默认视图和事件每页条数在下次打开相应页面时生效。</p>
      {!persistent && <p role="status">浏览器存储不可用，本次更改仅保留在当前页面。</p>}
      <div style={fieldsStyle}>
        <div style={fieldStyle}>
          <span>桌面面板启动页</span>
          <div className="ops-tabs" role="group" aria-label="桌面面板启动页">
            {([['mind','主脑'],['tasks','任务'],['overview','总览']] as const).map(([id,label])=>
              <button key={id} type="button" aria-pressed={(preferences.landing??'mind')===id}
                onClick={()=>updateDisplayPreferences({landing:id==='mind'?undefined:id})}>{label}</button>)}
          </div>
          <small>下次打开生效。通知优先定位原任务。</small>
        </div>
        <label style={fieldStyle}>任务默认视图
          <select className="ops-field" value={preferences.taskView} onChange={(event) => {
            const view = TASK_VIEWS.find(({ id }) => id === event.target.value)
            if (view) updateDisplayPreferences({ taskView: view.id })
          }}>
            {TASK_VIEWS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label style={fieldStyle}>任务与运行事件每页条数
          <select className="ops-field" value={preferences.eventPageSize} onChange={(event) => {
            const size = EVENT_PAGE_SIZES.find((size) => String(size) === event.target.value)
            if (size !== undefined) updateDisplayPreferences({ eventPageSize: size })
          }}>
            {EVENT_PAGE_SIZES.map((size) => <option key={size} value={size}>{size} 条</option>)}
          </select>
        </label>
        <div style={fieldStyle}>
          <span>交接与成果列表间距</span>
          <div className="ops-tabs" role="group" aria-label="列表间距">
            <button type="button" aria-pressed={preferences.density==='regular'} onClick={()=>updateDisplayPreferences({density:'regular'})}>标准</button>
            <button type="button" aria-pressed={preferences.density==='compact'} onClick={()=>updateDisplayPreferences({density:'compact'})}>紧凑</button>
          </div>
        </div>
        <label style={fieldStyle}>界面样式
          <select className="ops-field" value={preferences.panelStyle} onChange={(event) => {
            const style = PANEL_STYLES.find(({ id }) => id === event.target.value)
            if (style) updateDisplayPreferences({ panelStyle: style.id })
          }}>
            {PANEL_STYLES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </div>
    </div>
  </section>
}

const fieldsStyle = { display: 'flex', flexWrap: 'wrap', gap: 16 } as const
const fieldStyle = { display: 'grid', gap: 4 } as const
