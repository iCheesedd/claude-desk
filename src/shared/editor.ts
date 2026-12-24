export type GitMark = 'new' | 'changed'

export interface Entry {
  path: string
  folder: boolean
  /** For a folder: something inside it is new or changed. */
  mark?: GitMark
}

/** `version` identifies the exact contents, to notice when someone else changes the file. */
export interface FileContent {
  text: string
  version: string
}

export interface SearchHit {
  path: string
  line: number
  column: number
  text: string
}

export type ServerStart =
  | { id: string; name: string; root: string; settings: Record<string, unknown> }
  /** There is a server for this language, but it isn't installed. */
  | { missing: string }

export type EditorEvent =
  | { kind: 'file-changed'; path: string }
  | { kind: 'lsp-message'; id: string; message: string }
  | { kind: 'lsp-exit'; id: string }

export interface EditorApi {
  listFolder(dir: string, hidden: boolean): Promise<Entry[]>
  readFile(path: string): Promise<FileContent>
  /** Fails with `conflict` if the file no longer matches `base`; a null base means it shouldn't exist. */
  writeFile(path: string, text: string, base: string | null): Promise<{ version: string } | { conflict: FileContent | null }>
  createFile(path: string): Promise<void>
  createFolder(path: string): Promise<void>
  renamePath(from: string, to: string): Promise<void>
  trash(path: string): Promise<void>
  /** Report changes to exactly these files from now on. */
  watchFiles(paths: string[]): Promise<void>
  /** The file as of the last commit: empty if it's new, null outside a repository. */
  gitHead(path: string): Promise<string | null>
  /** New and changed files under a folder. */
  gitChanges(dir: string): Promise<string[]>
  /** Before and after of one edit Claude made. */
  editDetails(sessionId: string, toolUseId: string): Promise<{ before: string; after: string }>
  findFiles(dir: string): Promise<string[]>
  searchText(dir: string, text: string): Promise<SearchHit[]>
  askSave(name: string): Promise<'save' | 'discard' | 'cancel'>
  /** Files to mention if the window is closed. */
  setUnsaved(paths: string[]): Promise<void>
  serverFor(language: string, path: string): Promise<ServerStart | null>
  lspSend(id: string, message: string): Promise<void>
}
