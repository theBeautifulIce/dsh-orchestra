import { useLayoutEffect, useRef, type ReactNode, type CSSProperties } from 'react'
import { attachRoleHolo } from './role-holo.ts'

export type RoleCardGrade = 'R' | 'SR' | 'SSR' | 'UR'
export type RoleCrop = {
  x?: number
  y?: number
  zoom?: number
  fit?: 'cover' | 'contain'
  aspect?: 'portrait' | 'square' | 'landscape'
}

type Props = {
  grade: RoleCardGrade
  name: string
  roleId?: string
  portrait?: string | null
  animated?: ReactNode
  crop?: RoleCrop
  detail?: boolean
  banner?: boolean
  colorIndex?: 0 | 1 | 2 | 3
  label?: string
  onOpen?: () => void
}

const aspects = { portrait: '4 / 5', square: '1', landscape: '4 / 3' }

export function RoleCardFace({ grade, name, roleId, portrait, animated, crop, detail, banner = false, colorIndex = 0, label, onOpen }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const interactiveFinish = grade !== 'R'
  const overframe = grade === 'SSR' || grade === 'UR'
  useLayoutEffect(() => {
    if (ref.current && interactiveFinish) return attachRoleHolo(ref.current)
  }, [grade, interactiveFinish, detail, banner, Boolean(onOpen)])
  const pos = (crop?.x ?? 50) + '% ' + (crop?.y ?? 50) + '%'
  const fit = crop?.fit ?? (banner ? 'cover' : 'contain')
  const style = { '--role-card-aspect': aspects[crop?.aspect ?? 'portrait'] } as CSSProperties
  const serial = roleId?.replaceAll('-', '').slice(-12).toUpperCase().match(/.{1,4}/gu)?.join('·')
  const face = <div ref={ref} style={banner ? undefined : style} className={'cover f' + colorIndex + (detail ? ' detail-cover' : '') + (overframe && !banner ? ' overframe' : '')}>
    <div className="role-art-paper" aria-hidden="true" />
    <div className="role-art-window">
      {animated ?? (portrait
        ? <img className="role-portrait" alt="" src={portrait} style={{ objectFit: fit, objectPosition: pos,
            transformOrigin: pos, transform: 'scale(' + (crop?.zoom ?? 1) + ')' }} />
        : <span className="geo" aria-hidden="true" />)}
    </div>
    <i className="mount" aria-hidden="true" /><i className="foil" aria-hidden="true" />
    <i className="shards" aria-hidden="true" /><i className="edge" aria-hidden="true" /><i className="glare" aria-hidden="true" />
    {overframe && <canvas className="dust" aria-hidden="true" />}
    <div className="corner"><span className="rank">{grade}</span>{banner && <span className="levelmarks" aria-hidden="true">{({ R: '✦', SR: '✦✦', SSR: '✦✦✦', UR: '✦✦✦✦' })[grade]}</span>}</div>
    {!banner && grade === 'UR' && serial && <span className="role-card-serial" title={roleId} aria-label={'角色编号 ' + roleId}>No. {serial}</span>}
    {onOpen && <span className="opencard" aria-hidden="true">{banner ? null : '↗'}</span>}
  </div>
  const title = label ?? (onOpen ? '查看' : '查看卡面，') + name + '，' + grade
  return interactiveFinish || onOpen
    ? <button type="button" className={'coverbtn ' + grade + (banner ? ' role-banner' : '')} aria-label={title} onClick={onOpen}>{face}</button>
    : <div className={'coverbtn ' + grade + (banner ? ' role-banner' : '')} role="img" aria-label={title}>{face}</div>
}
