/**
 * Answer a page-action request for the lifetime of a page.
 *
 * Two things make this more than `window.addEventListener`:
 *
 * - The handler is kept in a ref and refreshed after every render, so the
 *   listener is attached exactly once while the callback still sees current
 *   props and state. Re-subscribing on every render (what a plain
 *   `useEffect(…, [handler])` does, since handlers are re-created each time) is
 *   wasteful and drops events that arrive between the two.
 * - A request made while the page was not mounted is parked by `appEvents` and
 *   claimed here on mount, because the shell animates pages out before the next
 *   one mounts — at dispatch time there is no listener yet.
 */
import { useEffect, useRef } from 'react'
import { takePageAction } from './appEvents'

export function usePageAction(name: string, handler: () => void): void {
  const latest = useRef(handler)

  useEffect(() => {
    latest.current = handler
  })

  useEffect(() => {
    // Claim first, so a page that hears the broadcast does not run the same
    // request a second time when it remounts.
    const call = (): void => {
      takePageAction(name)
      latest.current()
    }
    window.addEventListener(name, call)
    if (takePageAction(name)) latest.current()
    return () => window.removeEventListener(name, call)
  }, [name])
}
