/**
 * Running an OS helper without the user ever seeing it.
 *
 * Naxlo is a GUI app, so on Windows every console utility it starts
 * (`netstat`, `tasklist`, `taskkill`, `net`) would otherwise get a console
 * window of its own: a black box that flashes on screen and closes again.
 * Nothing makes an app look broken faster — and it landed exactly on the
 * moment the port-conflict dialog was trying to ask a question.
 *
 * Every rule for that lives here, in one place:
 *
 *   • `windowsHide: true` — CreateProcess gets CREATE_NO_WINDOW, so no console
 *     is allocated at all (not "shown then hidden", never allocated).
 *   • never a shell — `exec`/`execSync` with a command *string* go through
 *     `cmd.exe /c`, and cmd.exe is itself a console app; the executable is
 *     always spawned directly with an argument array.
 *   • stdin ignored, stdout/stderr piped — a child that inherits our (absent)
 *     stdio can end up attached to a console of its own.
 *   • never throws — a helper we could not run is an empty answer, and the
 *     caller decides what "we don't know" means.
 */
import { execFile, execFileSync } from 'node:child_process'

/** Options shared by every hidden call. */
const HIDDEN = {
  windowsHide: true,
  shell: false,
  windowsVerbatimArguments: false,
  stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe']
}

export interface RunHiddenOptions {
  /** Kill the child after this many milliseconds. Default 4000. */
  timeoutMs?: number
  /** Output cap before the child is killed. Default 4 MB. */
  maxBuffer?: number
}

/**
 * Run a console utility invisibly and resolve with its stdout, or null when it
 * could not be run, timed out or exited non-zero. Never throws, never uses a
 * shell.
 */
export function runHidden(command: string, args: string[], options: RunHiddenOptions = {}): Promise<string | null> {
  const { timeoutMs = 4000, maxBuffer = 4 * 1024 * 1024 } = options
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { ...HIDDEN, timeout: timeoutMs, maxBuffer },
      (error, stdout) => {
        if (error) resolve(null)
        else resolve(typeof stdout === 'string' ? stdout : '')
      }
    )
  })
}

/**
 * The synchronous form, for the one question that has to be answered inside a
 * synchronous call: "does this process have administrator rights?". Resolves
 * nothing — it reports whether the command exited zero. Callers should cache
 * the answer; see `elevate.ts`.
 */
export function runHiddenOkSync(command: string, args: string[], timeoutMs = 5000): boolean {
  try {
    execFileSync(command, args, { ...HIDDEN, stdio: 'ignore', timeout: timeoutMs })
    return true
  } catch {
    return false
  }
}
