import { useEffect, useRef, useState } from 'react'
import { NORMAL_COLOURS, type Colours, type Settings, type Style } from '../../shared/settings'
import { isDark, showColours } from './appearance'
import { api, attempt, newChatAgent, setNewChatAgent, useStore } from './store'

const STYLE_CHOICES: { value: Style; label: string; note?: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System', note: 'Follows your computer' },
  { value: 'custom', label: 'Custom', note: 'Your own colours' }
]

const COLOUR_CHOICES: { name: keyof Colours; label: string; note: string }[] = [
  { name: 'borders', label: 'Borders', note: 'Lines and outlines' },
  { name: 'background', label: 'Background', note: 'Behind chats and files' },
  { name: 'text', label: 'Text', note: 'All writing' },
  { name: 'foreground', label: 'Foreground', note: 'Sidebar, boxes and buttons' }
]

/** The colour pickers of the custom style. `onPick` receives all four colours, `onReset` puts back the first ones. */
function ColourPickers({ colours, onPick, onReset }: { colours: Colours; onPick: (colours: Colours) => void; onReset: () => void }): React.JSX.Element {
  return (
    <div className="colours" role="group" aria-label="Custom colours">
      {COLOUR_CHOICES.map(({ name, label, note }) => (
        <label key={name}>
          <input type="color" value={colours[name]} onChange={(event) => onPick({ ...colours, [name]: event.target.value })} />
          <span>{label}</span>
          <span className="muted small">{note}</span>
        </label>
      ))}
      <button onClick={onReset}>Reset colours</button>
    </div>
  )
}

/** The Settings window. Every choice takes effect and is saved at once. `close` is called when it closes. */
export function SettingsWindow({ close }: { close: () => void }): React.JSX.Element | null {
  const { agents } = useStore()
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

  if (!isLoaded) return null

  /** Shows `changes` straight away, so that the app keeps up while a colour is dragged, and saves them. */
  const change = (changes: Partial<Settings>): void => {
    const changed = { ...settings, ...changes }
    setSettings(changed)
    showColours(changed)
    void attempt(() => api.saveSettings(changed))
  }

  /** Switches to `style`. The first custom style starts from the colours in use, so that nothing jumps. */
  const chooseStyle = (style: Style): void => {
    if (style !== 'custom' || settings.colours) return change({ style })

    const startedFrom = isDark() ? 'dark' : 'light'
    change({ style, startedFrom, colours: NORMAL_COLOURS[startedFrom] })
  }

  /** Makes new chats use `agent`. */
  const chooseAgent = (agent: string): void => {
    setNewChatAgent(agent)
    change({ newChatAgent: agent })
  }

  return (
    <dialog ref={dialog} className="usage settings" aria-label="Settings" onClose={close} onClick={(event) => event.target === dialog.current && close()}>
      <header>
        <h2>Settings</h2>
        <button className="icon" aria-label="Close" onClick={close}>×</button>
      </header>
      <fieldset>
        <legend>Style</legend>
        {STYLE_CHOICES.map(({ value, label, note }) => (
          <label key={value}>
            <input type="radio" name="style" checked={settings.style === value} onChange={() => chooseStyle(value)} />
            <span>{label}</span>
            {note && <span className="muted small">{note}</span>}
          </label>
        ))}
        {settings.style === 'custom' && settings.colours && (
          <ColourPickers
            colours={settings.colours}
            onPick={(colours) => change({ colours })}
            onReset={() => change({ colours: NORMAL_COLOURS[settings.startedFrom ?? (isDark() ? 'dark' : 'light')] })}
          />
        )}
      </fieldset>
      {agents.length > 1 && (
        <fieldset>
          <legend>New chats use</legend>
          {agents.map(({ id, name }) => (
            <label key={id}>
              <input type="radio" name="agent" checked={newChatAgent() === id} onChange={() => chooseAgent(id)} />
              <span>{name}</span>
            </label>
          ))}
        </fieldset>
      )}
    </dialog>
  )
}
