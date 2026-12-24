import { readdir } from 'node:fs/promises'
import path from 'node:path'
import type { SearchHit } from '../../shared/editor'
import { git, repoRoot } from './git'

const MAX_FILES = 20_000
const MAX_HITS = 500
const SKIP = new Set(['node_modules', '__pycache__', 'target', 'venv'])

export async function findFiles(dir: string): Promise<string[]> {
  if (repoRoot(dir)) {
    const out = await git(dir, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    return [...new Set(out.split('\0').filter(Boolean))].map((f) => path.join(dir, f))
  }
  // Nearest folders first, so the limit cuts off the deepest ones.
  const found: string[] = []
  for (let level = [dir]; level.length && found.length < MAX_FILES; ) {
    const next: string[] = []
    for (const d of level) {
      if (found.length >= MAX_FILES) break
      for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
        if (e.isDirectory()) !e.name.startsWith('.') && !SKIP.has(e.name) && next.push(path.join(d, e.name))
        else if (e.isFile()) found.push(path.join(d, e.name))
      }
    }
    level = next
  }
  return found.slice(0, MAX_FILES)
}

/** Capital letters in the search make it case-sensitive. */
export async function searchText(dir: string, text: string): Promise<SearchHit[]> {
  const where = repoRoot(dir) ? ['--untracked'] : ['--no-index', '--exclude-standard']
  const skip = [...SKIP].map((s) => `:(exclude,glob)**/${s}/**`)
  const out = await git(
    dir,
    ['grep', ...where, '-z', '-n', '--column', '-I', '-F', '--max-count=50', ...(text === text.toLowerCase() ? ['-i'] : []), '-e', text, '--', '.', ...skip],
    [1] // nothing found
  )
  const hits: SearchHit[] = []
  for (const line of out.split('\n')) {
    const [file, n, column, ...rest] = line.split('\0')
    if (!column) continue
    hits.push({ path: path.join(dir, file), line: Number(n), column: Number(column), text: rest.join('').slice(0, 300) })
    if (hits.length >= MAX_HITS) break
  }
  return hits
}
