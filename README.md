# Claude Desk

A desktop UI for AI coding agents (Electron + TypeScript). It works with Claude Code, through the Claude Agent SDK, and
with OpenAI's Codex. It uses the login, settings and conversations you already have in `~/.claude` and `~/.codex`.

## Run

    sudo sh scripts/setup-sandbox.sh   # once, on Ubuntu; read it first, it's short
    npm start

To start it from your app menu or dock instead, run `npm run install-launcher` once. The launcher opens
the last build, so after changing the code run `npm run build`.
Quit and reopen the app after that: one that was open keeps running the old code, and may not find its editor any more.

`npm run dev` reloads the interface as you edit it. `npm run typecheck` checks types.

## Choosing an agent

If Codex is installed, **New** and **+** offer a new chat with Claude or with Codex. **New chats use** in Settings decides
which one the shortcuts start. A chat started beside another one has the same agent, and a chat
never changes agent. Codex chats are marked **Codex** in the sidebar.

To add Codex, install it and log in, then restart the app:

    npm install -g @openai/codex
    codex login

The app looks for `codex` on your `PATH` and in `~/.local/bin`. If `codex` works in a terminal but the app doesn't offer it,
link it there: `ln -s "$(command -v codex)" ~/.local/bin/codex`.

### What differs with Codex

- **Modes:** *Ask before acting* asks before edits and before commands, except harmless ones that only read. *Work in this
  folder* lets Codex write in the chat's folder and in temporary folders, without network access, and asks before going
  further. *Read only* changes nothing and never asks. A new mode or model counts from your next message.
- **Moving:** Codex can't move a chat to another folder.
- **Forks:** a fork's token count includes what was used before it split off.
- **Commands:** there is no list of / commands. A new chat with only `!` commands is listed after its first real message.
- **Activity** shows steps, commands and context, but not sub-agents or background tasks as separate items.
- **Instructions** come from `AGENTS.md`, not `CLAUDE.md`. Claude's skills and hooks don't apply.
- **In a terminal:** `codex` keeps its chats open in a background program. The app joins it there, so you can use a chat in
  both. A chat that you use here is free for the terminal 30 seconds after its last reply, or at once after
  **Copy resume command**.

The app talks to `codex app-server`, which OpenAI still calls experimental. An update of Codex may need a change here.
This was made with version 0.180.0.

## Folders

Each time you open the app, it asks which folder to work in. The sidebar then shows only that **root** and what's inside it, until
you quit or pick another with the button at the top. **All folders** shows everything. Each root remembers its own open chats and
panes. Claude keeps working in chats of the root you left; a dot on the button means one needs your answer.
The root only limits what is listed, not what Claude can read.

The sidebar shows the folders you have used Claude in. Expand one to see its subfolders and conversations.
Press **+** on any folder to add a chat, file or folder there, or use **⋯** (or right-click) for the full menu.
**New** offers the same for the folder of the chat you're using, or a chat in any other folder.

The buttons under the search box expand one level, expand all and collapse all, and choose whether chats, folders and
files are listed. With **Folders** off, only folders that lead to a chat stay. Expanding stops at 500 open folders.
Hidden folders are left out unless they hold a conversation; tick **Show hidden** at the bottom to list everything except `node_modules` and `__pycache__`.

### Moving a chat

Drag a chat onto another folder in the sidebar, or right-click it and choose **Move to another folder…**. Claude works in
the new folder from the next message on, with that folder's settings and `CLAUDE.md`. Only the chat moves: your files stay
where they are, and so do its forks.

A chat can't be moved while Claude is working in it, while it has background work, or while another Claude Code has it open.
If a move fails, the chat is put back as it was.

### Telling chats apart

The message box always names the chat and folder that your message goes to. Each chat also has a colour, shown as a stripe
beside its name and around its message box. All chats in a folder share a colour, which the app chooses.

To give one chat its own colour, right-click it in the sidebar and choose **Colour…**. Its forks take that colour too,
unless you give them another. **Automatic** goes back.

## Split view, terminals and activity

- **Split ▾** on any panel opens a new conversation or a terminal next to it, in the same folder.
  In a narrow editor the button is only ▾. In the sidebar, use ◫ or Ctrl+click. The layout comes back when you restart;
  terminals start fresh.
- **Resize** any panel by dragging the line beside it: the sidebar, the panes, the activity panel, and the text and
  preview of a Markdown file. Double-click a line to go back to the normal size. The sizes are remembered.
- **Move** any panel by dragging the bar at its top. See below.
- **Activity** shows, for each open conversation, what Claude is doing now, its sub-agents, background commands with
  live output, processes, hooks and how full its context is. Background work can be stopped one item at a time.
- **Stop** ends the current reply but not background work. Quitting ends both, except processes that detached themselves.

### Moving panels

Drag a chat, terminal or editor by the bar at its top, where its name or file tabs are. Drop it to the left or right of
another panel, or above or below it. The coloured area shows where it will land, and Esc cancels. Nothing in a panel
restarts when it moves.

The sidebar and the activity panel can go on the left or right of the window. Drag the sidebar by the empty space around
the folder name at its top, and the activity panel by its title.

You can also right-click any of these bars and choose where the panel goes. The arrangement is remembered: the panels in
the middle for each root, and the sides for the whole app.

### Pages

A panel can show an HTML page, such as a report or a diagram. Choose **Open as page** in the menu of an `.html` file in the
sidebar. ↻ loads it again after it has changed.

A command can also make the page. Add it in Settings, under **Pages from commands**, with a name for the menus. It is then
listed under **Split ▾** and in the menu of every folder, runs in the folder of that chat or panel, and has a minute to
write its page to the file `$PAGE`. For example, this shows the kgraph
map of a project:

    kgraph export html --out "$PAGE"

Scripts in a page work, but it can't reach the app, your chats, or files outside its own folder. Web links open in your
browser. The app's shortcuts don't work while you are typing or clicking in a page.

## Images

Paste an image into the message box with Ctrl+V, or drag image files onto it. PNG, JPEG, GIF and WebP work, up to 10 in
one message. Large images are made smaller to fit what Claude can see. Images use tokens, like text does.

## Resuming

- Click any conversation in the sidebar to resume it. Forks are nested under their parent, if both are in the same folder.
- Where a conversation split, a row of branches lets you switch between them.
- A conversation open in a terminal is read-only here, so two processes never write to it at once. Close it there to
  continue here.
- **Copy resume command** takes a conversation back to the terminal.

The app can’t make forks for now, but it shows those made in a terminal.

## Editing files

The sidebar lists files as well as folders. Click one to open it in an editor pane; right-click for more.
The editor is Monaco, the one inside VS Code, so its shortcuts apply. F1 lists every command.

- **Markdown** files can be shown as text, as a page, or both side by side.
- **Changes** compares a file with the last git commit. The button beside each change undoes it.
  **Review changes** on a folder opens every changed file this way.
- **See change** on one of Claude's edits in a chat shows exactly what that edit did.
- **Close all** closes every file in every editor, and asks first about unsaved edits. × or Ctrl+Shift+W closes one editor.
- **Ctrl+L** puts the selected lines in the chat's message box.
- Only text files can be opened. For others, such as images and videos, the panel says that they aren't supported.
- If Claude changes a file you have open, the editor updates. If you have unsaved edits, it asks and overwrites nothing.

Python and TypeScript have completion, errors, go to definition, find references and rename through language servers.
To add a language, add an entry to `src/main/editor/languages.ts`. Rust is listed and starts working once
rust-analyzer is installed.

## Settings

**Settings** at the bottom of the sidebar has the style: light, dark, the same as your computer, or custom. With more than
one agent, it also has the one that new chats use.
**Custom** has colour pickers for the borders, background, text and foreground (the sidebar, boxes and buttons).
The icon in your dock and app menu changes with it, if you installed the launcher.

## Memory limits

Each chat can use up to 4 GB of memory, counting its agent and everything the agent runs. All chats together can use half of
your computer's memory. A command that goes over a limit is stopped by itself: the agent, the chat and the app go on. The
chat says what was stopped, and the agent is told too, so that it can look for a way that needs less memory.

Large builds may need more. **Settings** has other limits for each chat, up to 16 GB or none. A higher limit counts at once.
A lower one never stops work that is going on: a chat that uses more already gets it the next time its agent starts.

- A `!` command in a Claude chat has a limit of its own, of the same size. In a Codex chat it is part of the chat.
- Files in `/tmp` count too on computers that keep that folder in memory.
- Terminals have no limit, because you choose what runs there. Each is kept apart from the app, though: if the computer
  runs out of memory, the system ends that terminal or the command in it, and not the app.
- Language servers, and Codex chats that you also have open in a terminal, aren't limited either.
- Limits need Linux with systemd. Elsewhere, chats run without them.

## Token usage

The bottom of the sidebar shows the tokens used by all chats, and the top of each chat shows its own. Click the total for
the full list. It's counted from the conversations Claude Code saves on this computer, sub-agents included, so deleted
chats and claude.ai aren't part of it. Each reply counts once, in the chat that made it, so forks don't count their
parent's history again. For Codex chats, it's the count that Codex saves itself.

## Running commands

Start a message with `!` to run it in your own shell, in the conversation's folder: `!git status`,
or with single or triple backticks around the command. Claude doesn't reply, but sees the command and its
output with your next message. Each command starts fresh, so `cd` doesn't carry over, and there is no
keyboard input, so `sudo` prompts and editors won't work. Esc stops a running command.

## Keys

Enter send · Shift+Enter new line · Esc stop · Ctrl+N new conversation · Ctrl+K search · Ctrl+\ split · Ctrl+` terminal · Ctrl+J activity · Ctrl+, settings · Ctrl+Shift+W close pane ·
Ctrl+P open file · Ctrl+Shift+F search in files · Ctrl+S save · Ctrl+W close tab · Ctrl+L ask Claude · F12 definition · F2 rename · Tab complete a /command

## Good to know

- Opening a folder applies its Claude Code settings, hooks and MCP servers without the terminal's trust prompt. Only open folders you trust.
- The terminal's `/resume` list hides conversations started here. `claude --resume <id>` still opens them.
- Messages sent while Claude is working wait until it finishes.

## Layout

- `src/main/agents/agent.ts`: what the app needs from an AI agent
- `src/main/agents/index.ts`: joins the agents, and passes requests to the one a conversation belongs to
- `src/main/agents/claude/`: everything specific to Claude
  - `runner.ts`: runs live conversations through the SDK
  - `sessions.ts`, `usage.ts`: read saved conversations, where forks came from, and tokens used
  - `lines.ts`: reads long conversations a piece at a time, and then only what was added
  - `activity.ts`, `processes.ts`: what Claude is doing, and which processes are its own
  - `move.ts`: moves a conversation to another folder
  - `translate.ts`: turns Claude's messages into the app's own
- `src/main/agents/codex/`: everything specific to Codex
  - `server.ts`, `connection.ts`, `protocol.ts`: talk to Codex
  - `chat.ts`, `questions.ts`, `modes.ts`: run live conversations, and what Codex may do in them
  - `chats.ts`, `folder.ts`: read saved conversations, and who has them open
  - `translate.ts`, `diff.ts`: turn Codex's messages and edits into the app's own
- `src/main/editor/`: files, git, search and language servers
- `src/renderer/src/editor/`: tabs, documents, the editor views and the language server client
- `src/renderer/src/root.ts`, `StartScreen.tsx`, `RootButton.tsx`: which folder the sidebar is limited to
- `src/renderer/src/tree.ts`, `src/renderer/src/TreeBar.tsx`: which folders are open, and what the sidebar lists
- `src/renderer/src/Usage.tsx`: token counts
- `src/main/memory.ts`: the memory limits of chats, what happens when one is reached, and what keeps terminals apart
- `src/main/processes.ts`: the processes behind each conversation
- `src/main/terminals.ts`: terminal panes
- `src/main/pages.ts`, `src/renderer/src/PagePane.tsx`: HTML pages, and the commands that make them
- `src/renderer/src/chatColours.ts`, `Stripe.tsx`: the colour of each chat
- `src/renderer/src/chatDrag.ts`: dragging a conversation to another folder
- `src/renderer/src/layout.ts`: where each panel stands, and what changes when one is moved or resized
- `src/renderer/src/paneTypes.tsx`: what is special about chats, terminals, pages and editors
- `src/renderer/src/Panes.tsx`, `PaneBar.tsx`: the panels in the middle, and the bar that moves, splits and closes one
- `src/renderer/src/Catch.tsx`: keeps an error in one panel from taking the window down
- `src/renderer/src/panels.ts`: the widths and sides of the sidebar and activity panel
- `src/renderer/src/Handle.tsx`, `panelDrag.ts`: dragging a panel by its bar
- `src/renderer/src/store.ts`: interface state
- `src/renderer/src/turns.ts`: groups messages into turns and finds branch points

## Adding a panel type

Chats, terminals, pages and editors are types of panel. To add another:

1. Describe what to save for it in `PaneContent`, in `store.ts`. This is what comes back after a restart, so keep it small.
2. Write a component that draws it. Begin with a `PaneBar`, and put a `PaneTitle` or anything else inside.
3. Define it in `PANE_TYPES`, in `paneTypes.tsx`. The comments there explain each part, and `npm run typecheck` says what is missing.

Moving, resizing, Split, closing and coming back after a restart then work without more code. With `starts`, the type is
also listed in the Split menu and in the menu of each folder. Otherwise, open it with `addPane`. Shortcuts are in `Sidebar.tsx`.

## Adding an agent

Claude and Codex are included. To add another agent:

1. Make a folder for it in `src/main/agents/`, with a function that returns an `Agent`. `agent.ts` explains each part.
   Only listing and reading chats, sending, stopping and closing are needed.
2. Translate its messages into the types in `src/shared/types.ts`. The window draws only those, and knows nothing about
   any agent.
3. Add it to the list in `src/main/index.ts`. Offer it only if it is installed, as Codex does.
4. Add what else it can do, such as renaming or archiving, one function at a time. The window offers what is there, and
   leaves out the rest.

Its conversations are then listed beside the others, **New** and **+** offer it, and Settings can make it the one for new
conversations.

## License

Claude Desk is free to use, change and share under the [MIT License](LICENSE). The libraries it uses have their own terms,
among them Anthropic's Claude Agent SDK, which isn't open source.
