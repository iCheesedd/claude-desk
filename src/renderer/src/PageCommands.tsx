import { useState } from 'react'
import type { PageCommand } from '../../shared/settings'

/** The part of Settings that lists the commands which make pages. `onChange` receives the whole new list. */
export function PageCommands({ commands, onChange }: { commands: PageCommand[]; onChange: (commands: PageCommand[]) => void }): React.JSX.Element {
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const isTaken = commands.some((one) => one.name === name.trim())
  const isComplete = name.trim() !== '' && command.trim() !== ''

  /** Adds what was typed to the list. */
  const add = (): void => {
    onChange([...commands, { name: name.trim(), command: command.trim() }])
    setName('')
    setCommand('')
  }

  return (
    <fieldset className="page-commands">
      <legend>Pages from commands</legend>
      <p className="muted small">Each is listed under Split and in the menu of a folder. It runs in that folder, and shows the HTML page it writes to $PAGE.</p>
      {commands.length > 0 && (
        <ul>
          {commands.map((one) => (
            <li key={one.name}>
              <span>
                {one.name}
                <code className="muted small" title={one.command}>{one.command}</code>
              </span>
              <button className="icon" title="Remove" aria-label={`Remove ${one.name}`} onClick={() => onChange(commands.filter((other) => other !== one))}>×</button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (isComplete && !isTaken) add()
        }}
      >
        <input aria-label="Name of the page" placeholder="Knowledge graph" value={name} onChange={(event) => setName(event.target.value)} />
        <input aria-label="Command that makes it" placeholder='kgraph export html --out "$PAGE"' spellCheck={false} value={command} onChange={(event) => setCommand(event.target.value)} />
        <button disabled={!isComplete || isTaken}>Add</button>
      </form>
      {isTaken && <p className="small" role="status">There is already a page with this name.</p>}
    </fieldset>
  )
}
