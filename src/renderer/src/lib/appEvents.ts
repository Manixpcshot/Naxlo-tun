/**
 * Window events the command palette dispatches and the pages answer.
 *
 * The palette deliberately does not re-implement page behaviour: a group
 * latency test, the profile capture dialog and the update check all own their
 * progress UI, so the palette navigates to the page and asks it to run what it
 * already runs. These names are the contract between the two.
 *
 * Navigating and dispatching in the same tick would lose the request: the shell
 * animates the old page out before the new one mounts (`AnimatePresence
 * mode="wait"`), so at dispatch time there is nobody listening. A request is
 * therefore *parked* here as well as broadcast, and the page claims it on mount
 * — whichever of the two happens first, it runs exactly once.
 */

/** Servers: start the group latency test (with the page's own progress). */
export const EVENT_TEST_ALL_SERVERS = 'naxlo:test-all-servers'

/** Settings: open the "save the current setup" dialog. */
export const EVENT_OPEN_PROFILE_CAPTURE = 'naxlo:open-profile-capture'

/** About: check for an app update and show the result card. */
export const EVENT_CHECK_UPDATE = 'naxlo:check-update'

/** A request older than a page transition and a mount is a leftover, not a wish. */
export const PAGE_ACTION_TTL_MS = 4000

const parked = new Map<string, number>()

/** Ask a page to run one of its own actions, whether or not it is mounted yet. */
export function requestPageAction(name: string): void {
  parked.set(name, Date.now())
  window.dispatchEvent(new CustomEvent(name))
}

/**
 * Claim a parked request. Only the first caller gets it, so a page that hears
 * the broadcast does not run it again when it mounts later — and a request that
 * was never claimed expires instead of firing on an unrelated visit.
 */
export function takePageAction(name: string, now = Date.now()): boolean {
  const at = parked.get(name)
  if (at === undefined) return false
  parked.delete(name)
  return now - at <= PAGE_ACTION_TTL_MS
}
