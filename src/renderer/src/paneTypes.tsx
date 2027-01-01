import { lazy, Suspense, type ComponentType } from 'react'
import { Chat } from './Chat'
import { dirName, mayCloseEditors } from './editor/tabs'
import { PagePane } from './PagePane'
import { api, getState, openPage, openTerminal, startNew, useStore, type Pane, type PaneContent } from './store'
import { TerminalPane } from './TerminalPane'

// What is special about each type of pane. Moving, resizing, splitting, closing and saving are the same for all of them.
//
// This file and the store import each other, so the store may not be ready yet when this file is read. Wrap what comes
// from other files in a function, as in `open: (folder) => openTerminal(folder)`. A bare `open: openTerminal` would be undefined.

type Kind = PaneContent['kind']
type PaneOf<SomeKind extends Kind> = Extract<Pane, { kind: SomeKind }>

/** How to open a new pane of a type, next to the one in use. */
export interface PaneStart {
  /** The entry in the Split menu. */
  besideLabel: string
  /** The entry in the menu of a folder. */
  folderLabel: string
  /** The shortcut to show in the Split menu. `Sidebar.tsx` handles the shortcuts. */
  keys?: string
  /** Opens it in `folder`. Without an `agent`, a new chat gets the one that new chats use. */
  open: (folder: string, agent?: string) => void
}

/** Everything the app needs to know about one type of pane. */
export interface PaneType<SomeKind extends Kind> {
  /** What the pane is called for people who use a screen reader. */
  name: string
  /** Draws the pane. It should begin with a `PaneBar`, which brings moving, Split and the close button. */
  Content: ComponentType<{ pane: PaneOf<SomeKind>; focused: boolean }>
  /** Returns the folder that things opened next to `pane` start in. `chatFolder` is that of the chat in use. */
  folder: (pane: PaneOf<SomeKind>, chatFolder?: string) => string | undefined
  /** Returns what `pane` shows. When that changes after an error, the pane is drawn anew. */
  contents?: (pane: PaneOf<SomeKind>) => string
  /** Asks about what would be lost by closing `panes`. Returns false if the user wants to keep them. */
  mayClose?: (panes: PaneOf<SomeKind>[]) => Promise<boolean>
  /** Ends what runs behind `pane`, once it may close. */
  end?: (pane: PaneOf<SomeKind>) => Promise<void>
  /** Added to the explanation of the close button. */
  closeNote?: string
  /** Returns the ways to start a pane of this type in a folder. Missing if it needs more than a folder. */
  starts?: () => PaneStart[]
}

// Loaded the first time you open a file.
const EditorPane = lazy(() =>
  import('./editor/EditorPane').catch((error) => {
    console.error(error)
    throw new Error('The editor could not be loaded. Claude Desk was probably updated while it was open. Quit and reopen it, and files will open again.')
  })
)

/** Draws the chat of `pane`, once it is known. */
function ChatContent({ pane, focused }: { pane: PaneOf<'chat'>; focused: boolean }): React.JSX.Element | undefined {
  const { convs } = useStore()

  return convs[pane.conv] && <Chat conv={convs[pane.conv]} pane={pane.id} focused={focused} />
}

/** Returns the folder of `file`, or of the chat in use if the file is inside that. */
function folderOfFile(file?: string, chatFolder?: string): string | undefined {
  const isInChatFolder = chatFolder && file?.startsWith(`${chatFolder}/`)

  // A file outside the current chat's folder is about something else.
  return file && !isInChatFolder ? dirName(file) : chatFolder
}

/**
 * The definition of every type of pane. Adding a type starts here.
 *
 * When several panes close at once, their questions are asked in this order. Editors come last, because once their
 * files are answered for, unsaved edits are let go.
 */
const PANE_TYPES: { [SomeKind in Kind]: PaneType<SomeKind> } = {
  chat: {
    name: 'Conversation',
    Content: ChatContent,
    folder: (pane) => getState().convs[pane.conv]?.cwd,
    contents: (pane) => pane.conv,
    closeNote: 'The conversation is kept.',
    starts: () => [
      {
        besideLabel: 'New conversation beside',
        folderLabel: 'New chat beside',
        keys: 'Ctrl+\\',
        open: (folder, agent) => startNew(folder, '', true, [], agent)
      }
    ]
  },
  terminal: {
    name: 'Terminal',
    Content: ({ pane, focused }) => <TerminalPane id={pane.id} cwd={pane.cwd} focused={focused} />,
    folder: (pane) => pane.cwd,
    mayClose: (panes) => api.termMayClose(panes.map((pane) => pane.id)),
    end: (pane) => api.termClose(pane.id),
    starts: () => [{ besideLabel: 'Terminal beside', folderLabel: 'Open terminal here', keys: 'Ctrl+`', open: (folder) => openTerminal(folder) }]
  },
  page: {
    name: 'Page',
    Content: ({ pane }) => <PagePane id={pane.id} source={pane.source} />,
    folder: ({ source }, chatFolder) => ('file' in source ? folderOfFile(source.file, chatFolder) : source.folder),
    starts: () =>
      getState().pageCommands.map(({ name }) => ({
        besideLabel: `${name} beside`,
        folderLabel: `Open ${name} here`,
        open: (folder) => openPage({ command: name, folder })
      }))
  },
  editor: {
    name: 'Editor',
    Content: ({ pane, focused }) => <Suspense fallback={<p className="muted pad">Opening…</p>}><EditorPane pane={pane} focused={focused} /></Suspense>,
    folder: (pane, chatFolder) => folderOfFile(pane.tabs.find((tab) => tab.id === pane.active)?.path, chatFolder),
    contents: (pane) => pane.active,
    mayClose: (panes) => mayCloseEditors(panes)
  }
}

/** Returns the definition for `pane`, or nothing if another version of the app saved a type that this one doesn't have. */
export const typeOf = (pane: Pane): PaneType<Kind> | undefined => PANE_TYPES[pane.kind] as PaneType<Kind> | undefined

/** Returns every way to start a pane that only needs a folder. */
export const paneStarts = (): PaneStart[] => Object.values(PANE_TYPES).flatMap(({ starts }) => starts?.() ?? [])

/** Asks about what would be lost by closing `panes`, one type at a time. Returns false if the user wants to keep them. */
export async function mayClosePanes(panes: Pane[]): Promise<boolean> {
  for (const kind of Object.keys(PANE_TYPES)) {
    const ofThisKind = panes.filter((pane) => pane.kind === kind)
    if (!ofThisKind.length) continue

    const { mayClose } = typeOf(ofThisKind[0])!
    if (mayClose && !(await mayClose(ofThisKind))) return false
  }

  return true
}
