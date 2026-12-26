import { useState, type DragEvent, type HTMLAttributes } from 'react'
import type { SessionRow } from '../../shared/types'
import { attempt, moveChat } from './store'
import { setOpen } from './tree'

// Dragging a chat from the sidebar onto a folder in it.

/** Our own type, so that text boxes and editors don't accept a chat as if it were text. */
const CHAT_TYPE = 'application/x-claude-desk-chat'

// While something is dragged, the browser hides what it holds. Folders need to know which chat it is.
let dragged: SessionRow | undefined

/** Returns the attributes that let the user pick up the chat `row`. */
export const draggableChat = (row: SessionRow): HTMLAttributes<HTMLElement> => ({
  draggable: true,
  onDragStart: (event) => {
    dragged = row
    event.dataTransfer.setData(CHAT_TYPE, row.id)
    event.dataTransfer.effectAllowed = 'move'
  },
  onDragEnd: () => {
    dragged = undefined
  }
})

/** Moves the chat `id` to `folder`, and expands that folder in the sidebar so the chat can be seen. */
export async function moveChatAndShow(id: string, folder: string): Promise<void> {
  const movedTo = await moveChat(id, folder)
  if (movedTo) setOpen(movedTo, true)
}

/** Lets chats be dropped on `folder`. Returns whether one is over it, and the attributes for its row. */
export function useChatDrop(folder: string): { isOver: boolean; target: HTMLAttributes<HTMLElement> } {
  const [isOver, setIsOver] = useState(false)
  /** Returns the chat being dragged, unless it is in this folder already. */
  const chatFor = (event: DragEvent): SessionRow | undefined =>
    event.dataTransfer.types.includes(CHAT_TYPE) && dragged?.cwd !== folder ? dragged : undefined

  return {
    isOver,
    target: {
      onDragOver: (event) => {
        if (!chatFor(event)) return

        event.preventDefault() // allows dropping here
        event.dataTransfer.dropEffect = 'move'
        setIsOver(true)
      },
      onDragLeave: (event) => {
        // Also fires when going from the row to something inside it.
        if (!event.currentTarget.contains(event.relatedTarget as Element | null)) setIsOver(false)
      },
      onDrop: (event) => {
        setIsOver(false)
        const chat = chatFor(event)
        if (!chat) return

        event.preventDefault()
        void attempt(() => moveChatAndShow(chat.id, folder))
      }
    }
  }
}
