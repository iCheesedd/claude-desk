import { useEffect, useRef, useState } from 'react'
import type { Settings, Style } from '../../shared/settings'
import { api, attempt } from './store'

interface StyleChoice {
  value: Style | 'custom'
  label: string
  note?: string
}

const STYLE_CHOICES: StyleChoice[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System', note: 'Follows your computer' },
  { value: 'custom', label: 'Custom', note: 'Coming later' }
]

/** The Settings window. Every choice takes effect and is saved at once. `close` is called when it closes. */
export function SettingsWindow({ close }: { close: () => void }): React.JSX.Element | null {
  const [settings, setSettings] = useState<Settings>()
  const dialog = useRef<HTMLDialogElement>(null)
  const isLoaded = settings !== undefined

  useEffect(() => {
    void attempt(async () => setSettings(await api.settings()))
  }, [])

  useEffect(() => {
    if (!isLoaded) return

    dialog.current!.showModal()
    dialog.current!.querySelector<HTMLInputElement>('input:checked')?.focus()
  }, [isLoaded])

  /** Saves `changes`, and shows them as chosen once that has worked. */
  const change = (changes: Partial<Settings>): Promise<void> =>
    attempt(async () => {
      const changed = { ...settings!, ...changes }
      await api.saveSettings(changed)
      setSettings(changed)
    })

  if (!isLoaded) return null

  return (
    <dialog ref={dialog} className="usage settings" aria-label="Settings" onClose={close} onClick={(event) => event.target === dialog.current && close()}>
      <header>
        <h2>Settings</h2>
        <button className="icon" aria-label="Close" onClick={close}>×</button>
      </header>
      <fieldset>
        <legend>Style</legend>
        {STYLE_CHOICES.map(({ value, label, note }) => (
          <label key={value} className={value === 'custom' ? 'unavailable' : ''}>
            <input
              type="radio"
              name="style"
              checked={settings.style === value}
              disabled={value === 'custom'}
              onChange={() => value !== 'custom' && void change({ style: value })}
            />
            <span>{label}</span>
            {note && <span className="muted small">{note}</span>}
          </label>
        ))}
      </fieldset>
    </dialog>
  )
}
