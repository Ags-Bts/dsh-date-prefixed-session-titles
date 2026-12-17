/**
 * Date-prefixed English keyword titles.
 *
 * Registers a first-prompt session-title provider that asks the auxiliary title
 * model for one English keyword, then writes `MMDD | Keyword` using the
 * session's own creation date. A small event listener repairs automatic titles
 * that bypass the provider (for example the deterministic fallback) and keeps
 * the sidebar-width budget. The provider uses the session-title service's one
 * auxiliary request; it adds no second model call.
 */

import { randomUUID } from 'node:crypto'
import { keywordFromText, renderTitle } from './title.js'

/** Registered provider id recorded on accepted titles and auxiliary requests. */
const PROVIDER_ID = 'date-prefix-english-keyword'

/** Input/output/time bounds for the single auxiliary title request. */
const MAX_INPUT_BYTES = 4096
const MAX_OUTPUT_TOKENS = 4096
const REQUEST_TIMEOUT_MS = 60000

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
 * Ask the current session route for one English keyword.
 *
 * The request mirrors the shipped title execution policy: preparation keeps
 * the route captured for the session, the request is logged as a title request,
 * and cancellation or timeout aborts the stream. Only text blocks are accepted;
 * tool calls and truncated output are rejected so the fallback title remains.
 * @param {import('@deepseek-ai/cordis').Context} ctx - context exposing the LLM service.
 * @param {import('@deepseek-ai/dsh-session-title').SessionTitleProviderRequest} request - title provider input.
 * @param {import('@deepseek-ai/dsh-session-title').SessionTitleUserMessage} first - first eligible human message.
 * @returns {Promise<string>} normalized English keyword.
 */
async function requestKeyword(ctx, request, first) {
  const route = request.route
  if (route === undefined) throw new Error('keyword title request requires a logged model route')
  const input = frameMessage(first)
  const inputBytes = Buffer.byteLength(input, 'utf8')
  if (inputBytes > MAX_INPUT_BYTES) {
    throw new Error(`keyword title input is ${inputBytes} bytes, exceeding ${MAX_INPUT_BYTES}`)
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('keyword title request timed out')), REQUEST_TIMEOUT_MS)
  const signal = AbortSignal.any([request.signal, controller.signal])
  try {
    const call = await ctx.llm.prepareCall({
      provider: route.provider,
      model: route.model,
      maxTokens: MAX_OUTPUT_TOKENS,
    }, signal, (controls, model) => {
      const effort = model.reasoning?.efforts[0]?.id
      return effort === undefined ? controls : { ...controls, reasoningEffort: effort }
    })
    const message = {
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: input }],
      // The session format v4 relationship check requires this title-request
      // message to have the session-title-llm source kind.
      source: { kind: 'dsh-session-title-llm' },
    }
    const options = {
      ...call.config,
      messages: [message],
      system: SYSTEM_PROMPT,
      sessionId: request.session.id,
      purpose: 'session-title',
      signal,
    }
    request.session.append('session/title-llm-request', {
      titleProvider: PROVIDER_ID,
      messageSeqs: [first.seq],
      route,
      system: SYSTEM_PROMPT,
      messages: [message],
      maxTokens: MAX_OUTPUT_TOKENS,
      ...call.config.reasoningEffort === undefined ? {} : { reasoningEffort: call.config.reasoningEffort },
    })

    const textBlocks = new Map()
    let finish
    let sawToolCall = false
    for await (const chunk of call.stream(options)) {
      signal.throwIfAborted()
      switch (chunk.type) {
        case 'text-delta':
          textBlocks.set(chunk.index, (textBlocks.get(chunk.index) ?? '') + chunk.text)
          break
        case 'reasoning-delta':
        case 'usage':
          break
        case 'block-start':
          if (chunk.blockType === 'tool-call') sawToolCall = true
          break
        case 'block-end':
          if (chunk.block.type === 'text') textBlocks.set(chunk.index, chunk.block.text)
          else if (chunk.block.type === 'tool-call') sawToolCall = true
          break
        case 'tool-call-delta':
          sawToolCall = true
          break
        case 'finish':
          finish = chunk.reason
          break
        default:
          break
      }
    }
    signal.throwIfAborted()
    if (sawToolCall || finish?.kind === 'tool-calls') {
      throw new Error('keyword title output must contain text only')
    }
    if (finish?.kind === 'max-tokens') throw new Error('keyword title output reached maxOutputTokens')
    if (finish?.kind === 'error' || finish?.kind === 'aborted') {
      throw new Error(finish.failure.message)
    }
    return keywordFromText(Array.from(textBlocks.values()).join(' '))
  } finally {
    clearTimeout(timer)
  }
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
 * @returns {void}
 */
function registerProvider(ctx) {
  ctx.sessionTitle.register({
    id: PROVIDER_ID,
    automatic: 'first-prompt',
    async generate(request) {
      const first = request.messages[0]
      if (first === undefined) throw new Error('keyword title provider requires one human message')
      const keyword = await requestKeyword(ctx, request, first)
      return {
        title: renderTitle(request.session.header.createdAt, keyword),
        messageSeqs: [first.seq],
        ...request.route === undefined ? {} : { model: request.route },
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
  root.inject(['sessions', 'sessionTitle', 'llm'], (ctx) => {
    registerProvider(ctx)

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
