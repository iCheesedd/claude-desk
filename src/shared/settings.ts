/** The styles that can be chosen. `system` follows the computer. */
export const STYLES = ['light', 'dark', 'system'] as const

export type Style = (typeof STYLES)[number]

/** Everything the user can change in the Settings window. */
export interface Settings {
  style: Style
}

export const NORMAL_SETTINGS: Settings = { style: 'system' }
