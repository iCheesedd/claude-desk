import { useEffect, useRef, useState } from 'react'
import type { PageSource } from '../../shared/types'
import { CaughtMessage } from './Catch'
import { baseName, dirName } from './editor/tabs'
import { PaneBar, PaneTitle } from './PaneBar'
import { api, errorText, focusPane } from './store'

/** Returns the folder that the page from `source` belongs to. */
export const folderOfPage = (source: PageSource): string => ('file' in source ? dirName(source.file) : source.folder)

/** What a page may do. Without `allow-same-origin`, it can't reach the app, other pages or anything saved. */
const ALLOWED = 'allow-scripts allow-forms allow-popups'

/** How often to look whether the user clicked in the page. */
const FOCUS_CHECK_MS = 150

/** Shows an HTML page: a file, or what one of the user's commands makes. */
export function PagePane({ id, source }: { id: string; source: PageSource }): React.JSX.Element {
  const [address, setAddress] = useState<string>()
  const [error, setError] = useState<Error>()
  const [isLoading, setIsLoading] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const name = 'file' in source ? baseName(source.file) : source.command

  /** Loads the page, making it anew if a command does that. The present one stays until then. */
  const load = async (): Promise<void> => {
    setIsLoading(true)
    try {
      setAddress(await api.openPage(source))
      setError(undefined)
    } catch (reason) {
      setError(new Error(errorText(reason)))
    }
    setIsLoading(false)
  }

  // A pane keeps its source for as long as it is open.
  useEffect(() => void load(), [])

  // Clicks inside the page don't reach the window, and going from one page to another causes no event at all.
  // So this looks whether the page has just received the keyboard.
  useEffect(() => {
    let hadKeyboard = false
    const timer = setInterval(() => {
      const hasKeyboard = !!frame.current && document.activeElement === frame.current
      if (hasKeyboard && !hadKeyboard) focusPane(id)
      hadKeyboard = hasKeyboard
    }, FOCUS_CHECK_MS)

    return () => clearInterval(timer)
  }, [id])

  return (
    <>
      <PaneBar id={id} className="top">
        <PaneTitle title={name} detail={folderOfPage(source)} />
        <button className="icon" disabled={isLoading} title="Load this page again" aria-label="Reload" onClick={() => void load()}>↻</button>
      </PaneBar>
      {error ? (
        <CaughtMessage title="This page can’t be shown" error={error}>
          <button disabled={isLoading} onClick={() => void load()}>Try again</button>
        </CaughtMessage>
      ) : address ? (
        <iframe ref={frame} className="page" title={name} sandbox={ALLOWED} src={address} />
      ) : (
        <p className="muted pad">Opening…</p>
      )}
    </>
  )
}
