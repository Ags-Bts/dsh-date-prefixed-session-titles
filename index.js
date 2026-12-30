/**
 * Date-prefixed English keyword titles.
 *
 * Registers a first-prompt session-title provider that asks the auxiliary title
 * model for one English keyword, then writes `MMDD | Keyword` using the
 * session's own creation date. A small event listener repairs automatic titles
 * that bypass the provider (for example the deterministic fallback) and keeps
 * the sidebar-width budget. The provider uses the shared title executor, so it
 * follows the auxiliary-model route and logging rules of the running DSH.
 */

import {
  bindSessionTitleModel,
  executeSessionTitleLlm,
  resolveSessionTitleLlmConfig,
} from '@deepseek-ai/dsh-session-title-llm'
import { keywordFromText, renderTitle } from './title.js'

/** Registered provider id recorded on accepted titles and auxiliary requests. */
const PROVIDER_ID = 'date-prefix-english-keyword'

/** Input/output/time bounds for the single auxiliary title request. */
const EXECUTION = resolveSessionTitleLlmConfig({
  maxInputBytes: 4096,
  maxOutputTokens: 4096,
  timeoutMs: 60000,
})

/** Instruction that makes the model return a short English category label. */
const SYSTEM_PROMPT = [
  'Name an AI coding-assistant session with exactly one concise English keyword.',
  'The keyword must be English even when the supplied human messages are written in another language.',
  'Prefer a single word. Use a two-word proper noun or product name only when it is the clearest name, for example "Kimi Code" or "Ghost Downloader".',
  'Use Title Case and keep initialisms uppercase, for example PDF, API, or GPU.',
  'Return only the keyword on one line.',
  'Do not include quotes, labels, punctuation, explanations, Markdown, code, or terminal control characters.',
  'If the messages are too vague, return "General".',
].join('\n')

/**
 * Frame the first human message as JSON so user text cannot break delimiters.
 * @param {import('@deepseek-ai/dsh-session-title').SessionTitleUserMessage} message - first eligible message.
 * @returns {string} prepared model input.
 */
function frameMessage(message) {
  return `Choose one English keyword for the session described by this JSON array of human messages:\n${JSON.stringify([message])}`
}

/**
 * Interpret the shared executor response as an English keyword.
 * @param {import('@deepseek-ai/dsh-session-title-llm').SessionTitleLlmResponse} response - assembled title response.
 * @returns {string} normalized English keyword.
 */
function keywordFromResponse(response) {
  if (response.finish.kind === 'tool-calls') {
    throw new Error('keyword title output must contain text only')
  }
  if (response.finish.kind === 'max-tokens') {
    throw new Error('keyword title output reached maxOutputTokens')
  }
  if (response.blocks.some(block => block.type === 'tool-call')) {
    throw new Error('keyword title output must contain text only')
  }
  const text = response.blocks
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join(' ')
  return keywordFromText(text)
}

/** Latest title event per live session, so the hot path never rescans the log. */
const latestTitle = new WeakMap()

/**
 * Find the latest committed `session/title` event, using the event cache when possible.
 * @param {import('@deepseek-ai/dsh-session').Session} session - session to inspect.
 * @returns {import('@deepseek-ai/dsh-session').SessionEvent | undefined} latest title event.
 */
function latestTitleEvent(session) {
  const cached = latestTitle.get(session)
  if (cached !== undefined) return cached
  const events = session.snapshotEvents()
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.type === 'session/title') {
      latestTitle.set(session, event)
      return event
    }
  }
  return undefined
}

/**
 * Append a corrected title when the latest automatic title needs one.
 * This covers the deterministic fallback, old automatic titles on already-live
 * sessions, and any provider that bypasses the keyword provider.
 * @param {import('@deepseek-ai/cordis').Context} ctx - owning plugin context.
 * @param {import('@deepseek-ai/dsh-session').Session} session - session to update.
 * @returns {void}
 */
function fixTitle(ctx, session) {
  if (ctx.sessions.get(session.id) !== session) return
  const event = latestTitleEvent(session)
  if (event === undefined || event.data.source.kind === 'user') return
  const title = renderTitle(session.header.createdAt, event.data.title)
  if (title === event.data.title) return
  session.append('session/title', {
    title,
    messageSeqs: [...event.data.messageSeqs],
    source: event.data.source,
  })
}

/**
 * Register the English-keyword title provider.
 * @param {import('@deepseek-ai/cordis').Context} ctx - context exposing sessionTitle, llm, and session store.
 * @param {import('@deepseek-ai/dsh-auxiliary-model').AuxiliarySlot} slot - shared session-title model slot.
 * @returns {void}
 */
function registerProvider(ctx, slot) {
  ctx.sessionTitle.register({
    id: PROVIDER_ID,
    automatic: 'first-prompt',
    async generate(request) {
      const first = request.messages[0]
      if (first === undefined) throw new Error('keyword title provider requires one human message')
      const response = await executeSessionTitleLlm(ctx, EXECUTION, request, PROVIDER_ID, {
        slot,
        system: SYSTEM_PROMPT,
        input: frameMessage(first),
        messageSeqs: [first.seq],
      })
      return {
        title: renderTitle(request.session.header.createdAt, keywordFromResponse(response)),
        messageSeqs: [first.seq],
        model: response.model,
      }
    },
  })
}

/**
 * Apply the plugin to the Host.
 * @param {import('@deepseek-ai/cordis').Context} root - plugin context.
 * @returns {void}
 */
export function apply(root) {
  const titleSlot = bindSessionTitleModel(root)
  root.inject(['sessions', 'sessionTitle', 'llm'], (ctx) => {
    registerProvider(ctx, titleSlot)

    /** Sessions with one correction already queued for the next microtask. */
    const queued = new WeakSet()
    let active = true
    ctx.effect(() => () => {
      active = false
    }, 'date-prefixed-session-titles lifecycle')

    /**
     * Queue one correction after the current append/publication boundary closes.
     * @param {import('@deepseek-ai/dsh-session').Session} session - session to inspect.
     * @returns {void}
     */
    const schedule = (session) => {
      if (!active || queued.has(session)) return
      queued.add(session)
      queueMicrotask(() => {
        queued.delete(session)
        if (!active) return
        try {
          fixTitle(ctx, session)
        } catch (error) {
          ctx.logger.warn(`date-prefixed-session-titles: failed to update session "${session.id}": ${String(error)}`)
        }
      })
    }

    ctx.on('session/created', (session) => {
      schedule(session)
    })
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'session/title') return
      latestTitle.set(session, event)
      schedule(session)
    })

    // Pick up titles on sessions that were already live when this plugin loaded.
    for (const session of ctx.sessions.list()) schedule(session)
  })
}
