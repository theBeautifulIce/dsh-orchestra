import type { StreamStatus } from '../api/sse.ts'
import { THEMED_COLOR as COLOR } from './tokens.ts'

declare const __ORCHESTRA_VERSION__: string
const bundledVersion = typeof __ORCHESTRA_VERSION__ === 'string' ? __ORCHESTRA_VERSION__ : undefined

export type SettingsScreenProps = {
  /** 服务是否可达：由宿主探测 /health 得到；没探到就显示未知。 */
  serviceConnected?: boolean
  connectionPending?: boolean
  /** 服务与面板协议版本是否一致：宿主探测得到；没探到就显示未知。 */
  protocolMismatch?: boolean
  /** 数据快照是否可能已过期：宿主从事件流状态推得。 */
  snapshotStale?: boolean
  /** 实时事件流状态：宿主从事件流回调拿到的真实状态。 */
  streamStatus?: StreamStatus
  /** 服务当前阶段：由 /health 返回的 phase 原样带出。 */
  phase?: string
  /** 宿主提供版本优先，其次使用构建时写入的面板版本。 */
  panelVersion?: string
  /** 重新探测真实状态；宿主没提供就不显示这个入口。 */
  onRefresh?: () => void
}

type Tone = 'plain' | 'ok' | 'warn' | 'bad'

type SettingRow = { key: string; label: string; value: string; tone: Tone }

const UNKNOWN = '未知'

/** 设置屏只显示真实状态：拿不到的项一律写「未知」，不填猜测值。 */
export function SettingsScreen(props: SettingsScreenProps) {
  const rows = buildRows(props)
  return <section aria-labelledby="settings-title" className="ops-surface">
    <header className="ops-surface-head">
      <h2 id="settings-title" className="ops-settings-anchor" tabIndex={-1}>服务状态</h2>
      {props.onRefresh && <button type="button" onClick={props.onRefresh} className="ops-button">重新检测</button>}
    </header>
    <dl className="ops-settings-status-list">
      {rows.map((row) => (
        <div key={row.key} className="ops-settings-status-row">
          <dt>{row.label}</dt>
          <dd style={{ color: toneColor(row.tone) }}>{row.value}</dd>
        </div>
      ))}
    </dl>
  </section>
}

export function buildRows(props: SettingsScreenProps): SettingRow[] {
  const pending = props.connectionPending && props.serviceConnected === undefined
  const unconfirmed = pending || props.serviceConnected === false || props.protocolMismatch === true
  const stale = unconfirmed || props.snapshotStale === true || props.streamStatus === 'stale'
  return [
    {
      key: 'service',
      label: '服务连接',
      value: pending ? '正在连接' : props.serviceConnected === undefined ? UNKNOWN : props.serviceConnected ? '已连接' : '未连接',
      tone: props.serviceConnected === undefined ? 'plain' : props.serviceConnected ? 'ok' : 'bad',
    },
    {
      key: 'protocol',
      label: '协议版本',
      value: props.protocolMismatch === undefined ? UNKNOWN : props.protocolMismatch ? '与服务不一致' : '与服务一致',
      tone: props.protocolMismatch === undefined ? 'plain' : props.protocolMismatch ? 'bad' : 'ok',
    },
    {
      key: 'snapshot',
      label: '数据快照',
      value: pending ? '待确认' : stale ? '可能已过期' : snapshotValue(props),
      tone: pending ? 'plain' : stale || props.streamStatus === 'polling' ? 'warn' : props.streamStatus === undefined ? 'plain' : 'ok',
    },
    {
      key: 'stream',
      label: '实时事件流',
      value: unconfirmed ? '连接待核实' : streamValue(props.streamStatus),
      tone: pending ? 'plain' : unconfirmed ? 'warn' : props.streamStatus === undefined ? 'plain' : props.streamStatus === 'live' ? 'ok' : 'warn',
    },
    {
      key: 'phase',
      label: '当前阶段',
      value: unconfirmed ? UNKNOWN : props.phase ?? UNKNOWN,
      tone: 'plain',
    },
    {
      key: 'version',
      label: '面板版本',
      value: props.panelVersion ?? bundledVersion ?? UNKNOWN,
      tone: 'plain',
    },
  ]
}

function snapshotValue(props: SettingsScreenProps): string {
  if (props.streamStatus === undefined) return UNKNOWN
  if (props.streamStatus === 'polling') return '可能滞后'
  return '最新'
}

function streamValue(status: StreamStatus | undefined): string {
  if (status === undefined) return UNKNOWN
  if (status === 'live') return '实时更新'
  if (status === 'polling') return '轮询更新'
  return '数据可能已过期'
}

function toneColor(tone: Tone): string {
  if (tone === 'ok') return COLOR.success
  if (tone === 'warn') return COLOR.warning
  if (tone === 'bad') return COLOR.danger
  return COLOR.ink
}
