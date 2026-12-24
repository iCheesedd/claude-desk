import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import path from 'node:path'

export interface LanguageServer {
  name: string
  /** Editor language ids this server handles. */
  languages: string[]
  /** The nearest folder containing one of these is the project. */
  projectFiles: string[]
  /** Returns undefined if it isn't installed. */
  command(): { file: string; args: string[]; env?: Record<string, string> } | undefined
  installHint: string
  settings?(root: string): Record<string, unknown>
}

const packages = createRequire(import.meta.url)
const packageDir = (name: string): string => path.dirname(packages.resolve(`${name}/package.json`))

function onPath(name: string): string | undefined {
  const dirs = [...(process.env.PATH ?? '').split(':'), path.join(homedir(), '.cargo/bin')]
  return dirs.map((d) => path.join(d, name)).find((f) => existsSync(f))
}

/** To support another language, add its server here. */
export const servers: LanguageServer[] = [
  {
    name: 'Pyright',
    languages: ['python'],
    projectFiles: ['pyrightconfig.json', 'pyproject.toml', 'setup.py', 'requirements.txt', '.venv', '.git'],
    command: () => ({
      file: process.execPath,
      args: [path.join(packageDir('pyright'), 'langserver.index.js'), '--stdio'],
      env: { ELECTRON_RUN_AS_NODE: '1' }
    }),
    installHint: 'Run npm install in the Claude Desk folder.',
    settings: (root) => {
      const own = ['.venv/bin/python', 'venv/bin/python'].map((p) => path.join(root, p)).find((p) => existsSync(p))
      return { python: { pythonPath: own ?? onPath('python3') } }
    }
  },
  {
    name: 'TypeScript',
    languages: ['typescript', 'javascript'],
    projectFiles: ['tsconfig.json', 'jsconfig.json', 'package.json', '.git'],
    command: () => ({
      file: path.join(packageDir(`@typescript/typescript-${process.platform}-${process.arch}`), 'lib/tsc'),
      args: ['--lsp', '--stdio']
    }),
    installHint: 'Run npm install in the Claude Desk folder.'
  },
  {
    name: 'rust-analyzer',
    languages: ['rust'],
    projectFiles: ['Cargo.toml', '.git'],
    command: () => {
      const file = onPath('rust-analyzer')
      return file ? { file, args: [] } : undefined
    },
    installHint: 'For Rust help, install Rust from rustup.rs, then run: rustup component add rust-analyzer'
  }
]
