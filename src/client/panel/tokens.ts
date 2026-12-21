export const COLOR = {
  canvas: '#ffffff',
  surface: '#ffffff',
  sidebar: '#f8fafc',
  line: '#e5e9ef',
  ink: '#111827',
  inkMuted: '#626d7c',
  success: '#324d71',
  successTint: '#edf1f7',
  warning: '#8a5c17',
  danger: '#a83239',
  link: '#245bd8',
  selected: '#edf3ff',
} as const

/** Exact classic values stay public for contrast checks and existing consumers. */
export const THEMED_COLOR = Object.fromEntries(
  Object.entries(COLOR).map(([name, fallback]) => [name, `var(--orchestra-${name}, ${fallback})`]),
) as Readonly<Record<keyof typeof COLOR, string>>

/** Endfield standard: yellow / neutral paper / standard cut / calm motion. */
export const ENDFIELD_COLOR = {
  canvas: '#f4f4f2',
  surface: '#ffffff',
  sidebar: '#f4f4f2',
  line: '#d9d9d6',
  ink: '#161616',
  inkMuted: '#5c5c5c',
  success: '#161616',
  successTint: '#e4e4e0',
  warning: '#161616',
  danger: '#161616',
  link: '#161616',
  selected: '#fffa00',
  accent: '#fffa00',
  chip: '#e4e4e0',
  'on-ink': '#ffffff',
} as const

export const FONT_PX = { body: 14, helper: 12, menu: 13, section: 17, title: 28, titleMobile: 26, reading: 16, diagram: 15, brand: 22, metric: 32 } as const
export const FONT_FLOOR_PX = { body: 13, helper: 12, menu: 12.5 } as const
