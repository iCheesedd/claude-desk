# Claude Desk

A desktop UI for Claude Code (Electron + TypeScript, on the Claude Agent SDK). It uses your existing
Claude Code login, settings and conversations in `~/.claude`.

## Run

    sudo sh scripts/setup-sandbox.sh   # once, on Ubuntu; read it first, it's short
    npm start

To start it from your app menu or dock instead, run `npm run install-launcher` once. The launcher opens
the last build, so after changing the code run `npm run build`.

`npm run dev` reloads the interface as you edit it. `npm run typecheck` checks types.

## Folders

The sidebar shows the folders you have used Claude in. Expand one to see its subfolders and conversations.
Press **+** on any folder to start a conversation there, or use **⋯** (or right-click) for the full menu.
Hidden folders and `node_modules` are left out unless they hold a conversation.

## Split view, terminals and activity

- **Split ▾** on a conversation opens a new conversation, a terminal or a fork next to it. In the sidebar, use ◫ or
  Ctrl+click. Drag the line between panes to resize them. The layout comes back when you restart; terminals start fresh.
- **Activity** shows, for each open conversation, what Claude is doing now, its sub-agents, background commands with
  live output, processes, hooks and how full its context is. Background work can be stopped one item at a time.
- **Stop** ends the current reply but not background work. Quitting ends both, except processes that detached themselves.

## Forking and resuming

- Click any conversation in the sidebar to resume it. Forks are nested under their parent.
- **Fork from here** (under a reply) continues from that point in a new conversation.
- **Edit as fork** (on a prompt) tries a different version of that prompt.
- Where a conversation split, a row of branches lets you switch between them.
- A conversation open in a terminal is read-only here, so two processes never write to it at once. Fork it to continue.
- **Copy resume command** takes a conversation back to the terminal.

Forking copies the conversation, not your files: every branch works in the same folder.

## Running commands

Start a message with `!` to run it in your own shell, in the conversation's folder: `!git status`,
or with single or triple backticks around the command. Claude doesn't reply, but sees the command and its
output with your next message. Each command starts fresh, so `cd` doesn't carry over, and there is no
keyboard input, so `sudo` prompts and editors won't work. Esc stops a running command.

## Keys

Enter send · Shift+Enter new line · Esc stop · Ctrl+N new conversation · Ctrl+K search · Ctrl+\ split · Ctrl+` terminal · Ctrl+J activity · Ctrl+Shift+W close pane · Tab complete a /command

## Good to know

- Opening a folder applies its Claude Code settings, hooks and MCP servers without the terminal's trust prompt. Only open folders you trust.
- The terminal's `/resume` list hides conversations started here. `claude --resume <id>` still opens them.
- Messages sent while Claude is working wait until it finishes.

## Layout

- `src/main/activity.ts`, `src/main/processes.ts`: what Claude is doing, and the processes behind it
- `src/main/terminals.ts`: terminal panes
- `src/main/sessions.ts`: reads conversations and where forks came from
- `src/main/runner.ts`: runs live conversations through the SDK
- `src/renderer/src/store.ts`: interface state
- `src/renderer/src/turns.ts`: groups messages into turns and finds branch points
