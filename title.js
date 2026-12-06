/**
 * Pure title formatting for date-prefixed English keyword session titles.
 *
 * No Host imports live here, so the formatting and width budget can be tested
 * in isolation from the running DSH title service.
 */

/** Prefix shape owned by this plugin: four date digits plus a separator. */
const DATE_PREFIX = /^\d{4}\s*\|\s*/u

/** Width budget for the title after `MMDD | ` in the default 280px sidebar. */
export const TITLE_COLUMNS = 16

/** Separator between the date prefix and the keyword. */
export const SEPARATOR = ' | '

/** Maximum number of words in the keyword; two only for proper nouns or product names. */
export const KEYWORD_MAX_WORDS = 2

/** Words a model may add around the requested label; they never become the keyword. */
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'our', 'your',
  'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'session', 'keyword', 'title', 'name', 'answer', 'topic', 'label',
  'about', 'for', 'of', 'to', 'in', 'on', 'with', 'and', 'or', 'as', 'best', 'main',
])

/** Grapheme segmentation keeps emoji and combining marks intact while truncating. */
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' })

/**
 * Pad one date component to two digits.
 * @param {number} value - month or day component.
 * @returns {string} two-digit text.
 */
function pad2(value) {
  return String(value).padStart(2, '0')
}

/**
 * Build the `MMDD | ` prefix from the session creation timestamp.
 * @param {number} createdAt - session header creation time in epoch milliseconds.
 * @returns {string} the date prefix.
 */
export function datePrefix(createdAt) {
  const created = new Date(createdAt)
  return `${pad2(created.getMonth() + 1)}${pad2(created.getDate())}${SEPARATOR}`
}

/**
 * Whether one grapheme occupies two terminal-style columns.
 * Covers CJK, Hangul, fullwidth forms, and emoji; everything else is one column.
 * @param {number} codePoint - leading code point of the grapheme.
 * @returns {boolean} whether the grapheme is wide.
 */
function isWide(codePoint) {
  return (codePoint >= 0x1100 && codePoint <= 0x115f)
    || (codePoint >= 0x2e80 && codePoint <= 0xa4cf)
    || (codePoint >= 0xac00 && codePoint <= 0xd7a3)
    || (codePoint >= 0xf900 && codePoint <= 0xfaff)
    || (codePoint >= 0xfe10 && codePoint <= 0xfe19)
    || (codePoint >= 0xfe30 && codePoint <= 0xfe6f)
    || (codePoint >= 0xff00 && codePoint <= 0xff60)
    || (codePoint >= 0xffe0 && codePoint <= 0xffe6)
    || (codePoint >= 0x1f300 && codePoint <= 0x1faff)
    || (codePoint >= 0x20000 && codePoint <= 0x3fffd)
}

/**
 * Count the display columns of one grapheme.
 * @param {string} grapheme - one user-perceived character.
 * @returns {number} zero for combining marks, two for wide characters, otherwise one.
 */
function columnsOf(grapheme) {
  const codePoint = grapheme.codePointAt(0)
  if (codePoint === undefined) return 0
  if ((codePoint >= 0x0300 && codePoint <= 0x036f)
    || (codePoint >= 0x1ab0 && codePoint <= 0x1aff)
    || (codePoint >= 0x1dc0 && codePoint <= 0x1dff)
    || (codePoint >= 0x20d0 && codePoint <= 0x20ff)
    || (codePoint >= 0xfe20 && codePoint <= 0xfe2f)) return 0
  return isWide(codePoint) ? 2 : 1
}

/**
 * Truncate text to a display-column budget without splitting a grapheme.
 * @param {string} text - title body to shorten.
 * @param {number} maxColumns - maximum display columns.
 * @returns {string} the longest prefix that fits, with trailing whitespace removed.
 */
export function truncateToColumns(text, maxColumns) {
  let used = 0
  let result = ''
  for (const part of graphemes.segment(text)) {
    const width = columnsOf(part.segment)
    if (used + width > maxColumns) break
    result += part.segment
    used += width
  }
  return result.trimEnd()
}

/**
 * Render one title with the session's date prefix and the sidebar width budget.
 * An existing four-digit date prefix is replaced so forks and resumed sessions
 * show their own creation date rather than inheriting a stale prefix.
 * @param {number} createdAt - session header creation time in epoch milliseconds.
 * @param {string} rawTitle - latest accepted title text.
 * @returns {string} the displayed title.
 */
export function renderTitle(createdAt, rawTitle) {
  const body = rawTitle.replace(DATE_PREFIX, '').trim()
  if (body.length === 0) return rawTitle
  return `${datePrefix(createdAt)}${truncateToColumns(body, TITLE_COLUMNS)}`
}

/**
 * Apply Title Case while preserving words that already contain capitals.
 * @param {string} value - lowercase or mixed-case keyword.
 * @returns {string} display-cased keyword.
 */
function titleCaseKeyword(value) {
  return value.split(/\s+/u).map((word) => {
    if (word !== word.toLowerCase()) return word
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  }).join(' ')
}

/**
 * Extract one English keyword from model output, ignoring labels and filler.
 * @param {string} text - model text response.
 * @returns {string} the normalized keyword.
 * @throws {Error} when no English word survives.
 */
export function keywordFromText(text) {
  const line = text.split(/\r?\n/u).map(item => item.trim()).find(item => item.length > 0) ?? ''
  const cleaned = line
    .replace(/```[A-Za-z0-9_-]*/gu, ' ')
    .replace(/[`*_]+/gu, ' ')
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/gu, '')
    .replace(/^(?:keyword|title|name|answer)\s*[:：-]\s*/iu, '')
  const words = Array.from(cleaned.matchAll(/[A-Za-z][A-Za-z0-9+#.-]*/gu), match => match[0])
    .map(word => word.replace(/[.,;:!?]+$/u, ''))
    .filter(word => word.length > 0 && !STOP_WORDS.has(word.toLowerCase()))
  if (words.length === 0) throw new Error('keyword title model produced no English word')
  return titleCaseKeyword(words.slice(0, KEYWORD_MAX_WORDS).join(' '))
}
