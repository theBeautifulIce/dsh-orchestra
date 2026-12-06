import normal from './assets/zhuang-normal.webp.txt?raw'
import ultimate from './assets/zhuang-ultimate.webp.txt?raw'

// Keep the shipped card independent of external asset servers and local profile paths.
export const zhuangPortrait = 'data:image/webp;base64,' + normal.trim()
export const zhuangUltimate = 'data:image/webp;base64,' + ultimate.trim()
export const zhuangTextures = [zhuangPortrait, zhuangUltimate] as const
