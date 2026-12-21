import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { COPY } from './copy.ts'
import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'
import type { StreamStatus } from '../api/sse.ts'
import { PANEL_LAYOUT_CSS } from './panel-layout.ts'
import { PANEL_THEME_CSS } from './panel-theme.ts'
import { RouteIcon } from './route-icons.tsx'
import { useDisplayPreferences } from './display-preferences.ts'
import { PanelStyleSwitch } from './panel-style-switch.tsx'
import { useEndfieldMotion } from './endfield-motion.ts'
import { useEndfieldSelectionMotion } from './endfield-selection-motion.ts'
import { EndfieldWordmark } from './endfield-wordmark.tsx'

export const PANEL_ROUTES = [
  { id: 'overview', label: '总览' },
  { id: 'mind', label: '主脑' },
  { id: 'tasks', label: '任务' },
  { id: 'results', label: '结果管理' },
  { id: 'decisions', label: '审批中心' },
  { id: 'effects', label: '操作核验' },
  { id: 'roles', label: '角色管理' },
  { id: 'workflows', label: 'Workflow 管理' },
  { id: 'activity', label: '事件日志' },
  { id: 'collaboration', label: '协作核验' },
  { id: 'memory', label: '记忆' },
  { id: 'settings', label: '设置' },
] as const

export type PanelRoute = (typeof PANEL_ROUTES)[number]['id']
const NAV_GROUPS: readonly { label: string; routes: readonly PanelRoute[] }[] = [
  { label: '工作空间', routes: ['overview', 'mind', 'tasks', 'results'] },
  { label: '处理与核验', routes: ['decisions', 'effects'] },
  { label: '资源与记录', routes: ['roles','workflows', 'activity', 'collaboration', 'memory'] },
  { label: '偏好与服务', routes: ['settings'] },
]
type SettingsSection = { id: string; label: string }
export type PanelShellProps = {
  activeRoute: PanelRoute
  navigationHidden?: boolean
  embeddedResource?: boolean
  onNavigate: (route: PanelRoute) => void
  serviceConnected: boolean
  /** Independent directories and resource pickers report their own reads. This only changes visible status. */
  sectionConnectionStatus?: boolean
  connectionPending?: boolean
  protocolMismatch?: boolean
  snapshotStale?: boolean
  streamStatus?: StreamStatus
  rolesEnabled?: boolean
  collaborationEnabled?: boolean
  settingsSections?: readonly SettingsSection[]
  children?: ReactNode
}

type CommandsAvailability = { enabled: boolean; reason: string }
const CommandsEnabledContext = createContext<CommandsAvailability | null>(null)

/** Write controls default to disabled outside a connected panel shell. */
export function usePanelCommandsEnabled(standalone = false): boolean {
  return useContext(CommandsEnabledContext)?.enabled ?? standalone
}

export function PanelCommandButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  const { enabled, reason } = useContext(CommandsEnabledContext) ?? { enabled: false, reason: COPY.serviceDown }
  const { disabled, title, type, className, ...rest } = props
  return <button
    {...rest}
    className={['ops-button', className].filter(Boolean).join(' ')}
    type={type ?? 'button'}
    disabled={disabled || !enabled}
    title={!enabled ? reason : title}
  />
}

export function UnknownState(_props: { value: string }) {
  return <span role="status" style={{ color: COLOR.warning }}>
    {COPY.oldPanel}
  </span>
}

export function PanelShell(props: PanelShellProps) {
  const { preferences, persistent } = useDisplayPreferences()
  const viewport = useRef<HTMLDivElement>(null)
  useEndfieldMotion(viewport, preferences.panelStyle, props.protocolMismatch ? 'protocol-error' : props.activeRoute)
  useEndfieldSelectionMotion(viewport, preferences.panelStyle, Boolean(props.protocolMismatch))
  const content = useRef<HTMLElement>(null)
  const [showMore,setShowMore]=useState(false)
  const settingsMenuId = useId()
  const [activeSettingsSection, setActiveSettingsSection] = useState<string>()
  const settingsOpen = props.activeRoute === 'settings' && !!props.settingsSections?.length
  useLayoutEffect(() => {
    if (content.current) {
      content.current.scrollTop = 0
      content.current.scrollLeft = 0
    }
    setActiveSettingsSection(undefined)
  }, [props.activeRoute])

  useLayoutEffect(() => {
    if (activeSettingsSection && !props.settingsSections?.some(({ id }) => id === activeSettingsSection)) {
      setActiveSettingsSection(undefined)
    }
  }, [activeSettingsSection, props.settingsSections])

  function openSettingsSection(id: string) {
    const scroller = content.current
    const heading = scroller?.querySelector<HTMLElement>(`#${id}`)
    if (!scroller || !heading) return

    const offset = heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    scroller.scrollTop += offset - 12
    heading.focus({ preventScroll: true })
    setActiveSettingsSection(id)
  }

  if (props.protocolMismatch) {
    return <div ref={viewport} className="ops-panel-viewport" data-orchestra-style={preferences.panelStyle} data-density={preferences.density} style={appStyle}>
      <style>{PANEL_LAYOUT_CSS}</style>
      <style>{PANEL_THEME_CSS}</style>
      <main role="alert" className="ops-panel-protocol-error">
        <h1 data-orchestra-motion="notice" style={{ fontSize: FONT_PX.title }}>{COPY.protocolMismatch}</h1>
      </main>
    </div>
  }

  const isStale = props.snapshotStale || props.streamStatus === 'stale'
  const pending = props.connectionPending
  const stateLabel = pending ? '正在连接' : !props.serviceConnected ? COPY.serviceDown
    : isStale ? '数据可能已过期' : props.streamStatus === 'polling' ? '轮询更新' : props.streamStatus === 'live' ? '实时更新' : '服务已连接'
  const commandsEnabled = props.serviceConnected && !isStale && !pending
  const commandsUnavailableReason = pending || !props.serviceConnected ? stateLabel : COPY.staleNotice
  if (props.embeddedResource) {
    return <CommandsEnabledContext.Provider value={{ enabled: commandsEnabled, reason: commandsUnavailableReason }}>
      <div ref={viewport} data-panel-route={props.activeRoute}>
        <p role="status" className="ops-meta">来源会话 · {stateLabel}{!pending && !commandsEnabled && ' · '+COPY.staleNotice}</p>
        {props.children}
      </div>
    </CommandsEnabledContext.Provider>
  }
  return <CommandsEnabledContext.Provider value={{ enabled: commandsEnabled, reason: commandsUnavailableReason }}>
    <div ref={viewport} className="ops-panel-viewport" data-orchestra-style={preferences.panelStyle} data-density={preferences.density} style={appStyle}>
      <style>{PANEL_LAYOUT_CSS}</style>
      <style>{PANEL_THEME_CSS}</style>
      <button type="button" className="ops-skip-link" aria-controls="panel-content"
        onClick={() => content.current?.focus({ preventScroll: true })}>跳到主要内容</button>
      <div className="ops-shell" data-panel-route={props.activeRoute} data-focus-only={props.navigationHidden?"true":undefined}>
        <aside hidden={props.navigationHidden} aria-label="主导航" className="ops-shell-sidebar">
          <div className="ops-shell-identity">
            <div className="ops-shell-brand">
              <svg className="ops-brand-mark" viewBox="0 0 28 28" width="28" height="28" aria-hidden="true" focusable="false">
                <rect width="28" height="28" rx="8" fill="currentColor" />
                <path d="M8 9v10m6-14v14m6-7v7" stroke="white" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <EndfieldWordmark enabled={preferences.panelStyle === 'endfield'} />
            </div>
            <p className="ops-shell-caption">任务与协作工作台</p>
          </div>
          <nav aria-label="主菜单" className="ops-main-menu" data-expanded={showMore} onKeyDown={e=>{if(e.key==='Escape'&&showMore){setShowMore(false);e.currentTarget.querySelector<HTMLButtonElement>('.ops-nav-more')?.focus()}}}>
            <button type="button" className="ops-nav-button ops-nav-more" aria-expanded={showMore} onClick={()=>setShowMore(!showMore)}>{showMore?'收起':'更多'}</button>
            {NAV_GROUPS.map((group) => <div key={group.label} className="ops-nav-group" role="group" aria-label={group.label}>
              <div className="ops-nav-group-label" aria-hidden="true">{group.label}</div>
              {PANEL_ROUTES.filter((route) => group.routes.includes(route.id) && ((route.id!=='roles' && route.id!=='mind')||props.rolesEnabled) && (route.id !== 'collaboration' || props.collaborationEnabled)).map((route) => <button
                key={route.id}
                type="button"
                className="ops-nav-button" data-primary={route.id==='mind'||route.id==='tasks'||route.id==='decisions'}
                aria-current={props.activeRoute === route.id ? 'page' : undefined}
                aria-expanded={route.id === 'settings' && props.settingsSections?.length ? settingsOpen : undefined}
                aria-controls={route.id === 'settings' && settingsOpen ? settingsMenuId : undefined}
                onClick={() => {setShowMore(false);props.onNavigate(route.id)}}
              ><RouteIcon route={route.id} /><span>{route.label}</span></button>)}
            </div>)}
          </nav>
          {settingsOpen && <nav id={settingsMenuId} aria-label="设置子菜单" className="ops-settings-menu">
            {props.settingsSections?.map(({ id, label }) => <button key={id} type="button"
              aria-current={activeSettingsSection === id ? 'location' : undefined}
              aria-controls={id}
              onClick={() => openSettingsSection(id)}
            >{label}</button>)}
          </nav>}
        </aside>
        <div className="ops-shell-main" data-panel-route={props.activeRoute}>
          <header className="ops-shell-header">
            <div className="ops-breadcrumb" aria-label="当前位置">
              <span>{NAV_GROUPS.find((group) => group.routes.includes(props.activeRoute))?.label}</span><span aria-hidden="true">/</span>
              <strong>{PANEL_ROUTES.find((route) => route.id === props.activeRoute)?.label}</strong>
            </div>
            <div className="ops-shell-header-actions">
              <PanelStyleSwitch value={preferences.panelStyle} persistent={persistent} />
              {!props.sectionConnectionStatus && <span role="status" className="ops-connection-state"
                data-tone={pending ? 'info' : !props.serviceConnected || isStale ? 'warning' : props.streamStatus === 'polling' ? 'info' : 'success'}>
                <span className="ops-state-dot" aria-hidden="true" />{stateLabel}
              </span>}
            </div>
          </header>
          {!props.sectionConnectionStatus && !pending && (!props.serviceConnected || isStale) && <div role="status" className="ops-connection-notice" data-orchestra-motion="notice">
            {COPY.staleNotice}。刷新成功后可继续写入。
          </div>}
          <main id="panel-content" ref={content} tabIndex={0}>
            <div className="ops-panel-content-inner">{props.children}</div>
          </main>
        </div>
      </div>
    </div>
  </CommandsEnabledContext.Provider>
}

const appStyle = { background: COLOR.canvas, color: COLOR.ink, fontSize: FONT_PX.body, lineHeight: 1.6,
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif' } as const
