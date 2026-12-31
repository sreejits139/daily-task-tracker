import { renameIds, type ListChange } from './list-changes'

export type SendResult =
  /** Saved. `applied` is false when the server kept something else, so only a reload shows the truth. */
  | { status: 'saved'; applied: boolean; renamed?: Record<string, string> }
  /** No connection or a passing problem: keep the change and try again. */
  | { status: 'retry'; serverError?: boolean }
  /** Will never work, e.g. the list was deleted. */
  | { status: 'rejected' }

interface OutboxOptions {
  userId: string
  send: (change: ListChange) => Promise<SendResult>
  /** The waiting changes or the connection state changed. */
  onUpdate: () => void
  /** Runs before `onUpdate`, in the same step that takes the change off the queue. */
  onSettled: (change: ListChange, result: SendResult) => void
}

const RETRY_MS = [2000, 5000, 10000, 20000]
const MAX_SERVER_ERRORS = 5

/**
 * Unsaved list changes, sent one at a time in the order they were made. They
 * are kept in this browser too, so closing the app without a signal loses
 * nothing: the next visit sends them.
 *
 * Each open tab has its own copy, protected by a browser lock that disappears
 * with the tab. A copy without a lock was left behind, so another tab takes it.
 */
export class ListOutbox {
  changes: ListChange[] = []
  /** The last try failed; changes are waiting for a connection. */
  waiting = false

  private readonly prefix: string
  private readonly key: string
  private active = false
  private sending = false
  private failures = 0
  private serverErrors = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private releaseLock: (() => void) | null = null

  constructor(private readonly options: OutboxOptions) {
    this.prefix = `listChanges:${options.userId}:`
    this.key = `${this.prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
  }

  start() {
    this.active = true
    // Without locks (plain http) changes are only kept while the page is open
    if (navigator.locks) {
      void navigator.locks.request(this.key, () => {
        if (!this.active) return
        return new Promise<void>((resolve) => {
          this.releaseLock = resolve
          this.store()
          void this.retryNow() // also takes over changes left behind earlier
        })
      })
    }
  }

  stop() {
    this.active = false
    if (this.timer) clearTimeout(this.timer)
    this.releaseLock?.()
    this.releaseLock = null
  }

  add(change: ListChange) {
    this.changes = [...this.changes, change]
    this.store()
    this.options.onUpdate()
    // While waiting for a connection, the timer decides when to try again
    if (!this.waiting) void this.send()
  }

  /** Try straight away, e.g. when the signal is back. */
  async retryNow() {
    await this.adoptLeftovers()
    await this.send()
  }

  private async send() {
    if (this.sending || !this.active) return
    this.sending = true
    if (this.timer) clearTimeout(this.timer)
    while (this.active && this.changes.length > 0) {
      const change = this.changes[0]
      let result = await this.options.send(change)
      // Stopped meanwhile: the stored copy still has this change, and sending twice is fine
      if (!this.active) break

      if (result.status === 'retry') {
        // One change the server keeps failing on must not hold up the rest forever
        if (result.serverError && ++this.serverErrors >= MAX_SERVER_ERRORS) {
          result = { status: 'rejected' }
        } else {
          const delay = RETRY_MS[Math.min(this.failures++, RETRY_MS.length - 1)]
          this.timer = setTimeout(() => void this.send(), delay)
          this.waiting = true
          this.options.onUpdate()
          break
        }
      }

      this.failures = 0
      this.serverErrors = 0
      this.waiting = false
      const renamed = result.status === 'saved' ? result.renamed : undefined
      this.changes = this.changes.filter((c) => c !== change)
      if (renamed && Object.keys(renamed).length > 0) this.changes = this.changes.map((c) => renameIds(c, renamed))
      this.store()
      this.options.onSettled(change, result)
      this.options.onUpdate()
    }
    this.sending = false
  }

  private store() {
    if (!this.releaseLock) return // not protected by the lock yet
    try {
      if (this.changes.length > 0) localStorage.setItem(this.key, JSON.stringify(this.changes))
      else localStorage.removeItem(this.key)
    } catch {
      /* storage blocked or full: still kept while the page is open */
    }
  }

  private async adoptLeftovers() {
    if (!navigator.locks) return
    let keys: string[] = []
    try {
      keys = Object.keys(localStorage).filter((k) => k.startsWith(this.prefix) && k !== this.key)
    } catch {
      return
    }
    for (const key of keys) {
      await navigator.locks.request(key, { ifAvailable: true }, (lock) => {
        if (!lock || !this.active || !this.releaseLock) return
        try {
          const left = JSON.parse(localStorage.getItem(key) ?? '[]') as ListChange[]
          const known = new Set(this.changes.map((c) => c.changeId))
          const older = left.filter((c) => !known.has(c.changeId))
          // Behind the change being sent right now, ahead of the rest
          const head = this.sending ? this.changes.slice(0, 1) : []
          this.changes = [...head, ...older, ...this.changes.slice(head.length)]
          this.store()
          localStorage.removeItem(key)
        } catch {
          /* unreadable copy: leave it alone */
        }
      })
    }
    if (keys.length > 0) this.options.onUpdate()
  }
}
