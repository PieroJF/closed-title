// Pure title logic of /closed: no engine calls, so every case is tested without a session.
//
// The title is `[closed] <proyecto> · <nombre>`. Its parts come from two places:
// - the last `📁 <ABREV> · <nombre canónico> — <tema>` label of the main thread (a convention the author's global
//   instructions set for every reply), read the way the author's session-title hook reads it;
// - custom-title.json, the title the session holds now, with `by` saying who set it: `hook` is the session-title
//   hook, which lags one reply behind the label, so the label wins; any other value (`command`, `user`, or none in
//   files written by older engines) is a name the person chose, which is kept, with the project put in front when it
//   does not already name it.

export const TAG = '[closed]'
/** The cap handoff-sonar puts on a tagged title (its TITLE_MAX), so both mods cut alike. */
export const TITLE_MAX = 80

const LABEL_PREFIX = '📁'
const TOPIC_SEP = ' — '
const HEAD_SEP = ' · '

export type Label = {
  /** The short project name: `CLENV` of `CLENV · claude-env`, or the whole head when it has no ` · `. */
  project: string
  /** The canonical name after the short one (`claude-env`), '' when the head has none. */
  canonical: string
  /** What the session-title hook would title the session from this label: `<project> · <tema>`, else the head. */
  title: string
}

export type CurrentTitle = {
  title: string
  /** Who set it, as custom-title.json says: `hook`, `command`, `user`, or undefined in older files. */
  by: string | undefined
}

/** One line: whitespace and control characters collapse to single spaces, invisible format characters go. */
export function oneLine(text: string): string {
  return text.replace(/[\p{Cf}\p{Co}]+/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').trim()
}

/** As the session-title hook cleans a label: no `**`, `__` or backticks, then one line. */
function clean(text: string): string {
  return oneLine(text.replace(/\*\*|__|`/g, ''))
}

// Only the close tags go: `[closed]` and handoff-sonar's `[closed-pending]`, in any case, repeated. Any other
// bracket (`[WIP] foo`, `[v2] migración`) is part of the name the person chose.
const CLOSE_TAG = /^\[closed(?:-pending)?\]\s*/i

/** Drops every leading close tag. */
export function stripTags(title: string): string {
  let rest = title.trim()
  while (CLOSE_TAG.test(rest)) rest = rest.replace(CLOSE_TAG, '')
  return rest.trim()
}

/** `📁 <head> — <tema>` as a Label; undefined when the line is not a label or its head is empty. */
export function parseLabel(line: string): Label | undefined {
  const text = line.trim()
  if (!text.startsWith(LABEL_PREFIX)) return undefined
  let body = text.slice(LABEL_PREFIX.length).trim()
  if (body.endsWith(' —')) body = body.slice(0, -2)
  const cut = body.lastIndexOf(TOPIC_SEP)
  const head = clean(cut < 0 ? body : body.slice(0, cut))
  const topic = cut < 0 ? '' : clean(body.slice(cut + TOPIC_SEP.length))
  if (head === '') return undefined
  const split = head.indexOf(HEAD_SEP)
  const project = (split < 0 ? head : head.slice(0, split)).trim()
  const canonical = split < 0 ? '' : head.slice(split + HEAD_SEP.length).trim()
  return { project, canonical, title: topic === '' ? head : `${project}${HEAD_SEP}${topic}` }
}

function firstLine(text: string): string {
  return text.split('\n').find(line => line.trim() !== '')?.trim() ?? ''
}

/** The newest assistant message whose first line is a label, as a Label; undefined when none is. */
export function lastLabel(messages: readonly { role: string; text: string }[]): Label | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message === undefined || message.role !== 'assistant') continue
    const label = parseLabel(firstLine(message.text))
    if (label !== undefined) return label
  }
  return undefined
}

/** custom-title.json (`{"customTitle": "...", "by": "hook"}`); undefined when unreadable or empty. */
export function parseCustomTitle(json: string): CurrentTitle | undefined {
  try {
    const parsed = JSON.parse(json) as { customTitle?: unknown; by?: unknown } | null
    const title = parsed?.customTitle
    if (typeof title !== 'string' || title.trim() === '') return undefined
    return { title, by: typeof parsed?.by === 'string' ? parsed.by : undefined }
  } catch {
    return undefined
  }
}

/** Where the engine keeps custom-title.json: `<transcript folder>/<session id>/custom-title.json`. */
export function customTitlePath(transcriptPath: string, sessionId: string): string {
  const sep = transcriptPath.includes('\\') && !transcriptPath.includes('/') ? '\\' : '/'
  const cut = transcriptPath.lastIndexOf(sep)
  const dir = cut < 0 ? '.' : transcriptPath.slice(0, cut)
  return `${dir}${sep}${sessionId}${sep}custom-title.json`
}

// `name` already names the project when it starts with its short or canonical name, followed by its end or by
// something that is not a letter or digit (`CLENV · x`, `CLENV: x`, `claude-env x`); case does not count.
function startsWithName(name: string, project: string): boolean {
  if (project === '') return false
  const head = name.slice(0, project.length)
  if (head.toLocaleLowerCase() !== project.toLocaleLowerCase()) return false
  const next = name.charAt(project.length)
  return next === '' || !/[\p{L}\p{N}]/u.test(next)
}

// A name that already opens with a one-word head and ` · ` (`CXENV · x`, a title set before the project changed)
// names a project of its own: a second one is not put in front of it.
const PROJECT_HEAD = /^[^\s·]+ · \S/u

export function namesProject(name: string, label: Label): boolean {
  return PROJECT_HEAD.test(name) || startsWithName(name, label.project) || startsWithName(name, label.canonical)
}

/** `[closed] <body>`, cut to TITLE_MAX characters (code points) with `…`. */
export function withTag(body: string): string {
  const full = Array.from(`${TAG} ${body}`)
  return full.length <= TITLE_MAX ? full.join('') : `${full.slice(0, TITLE_MAX - 1).join('')}…`
}

function withProject(name: string, label: Label | undefined): string {
  return label === undefined || namesProject(name, label) ? name : `${label.project}${HEAD_SEP}${name}`
}

/**
 * The body after `[closed] `, or undefined when nothing names the session.
 * - `args`: the name typed after /closed wins, with the project put in front when it does not name it.
 * - A title the session-title hook set (or none): the label's `<project> · <tema>`, which is newer; without a label,
 *   the title as it is.
 * - A name the person chose: kept, with the project put in front when it does not name it.
 */
export function closedBody(args: string, current: CurrentTitle | undefined, label: Label | undefined): string | undefined {
  const typed = stripTags(oneLine(args))
  if (typed !== '') return withProject(typed, label)
  const name = current === undefined ? '' : stripTags(oneLine(current.title))
  const isHookTitle = current === undefined || current.by === 'hook'
  const body = isHookTitle || name === '' ? (label?.title ?? name) : withProject(name, label)
  return body === '' ? undefined : body
}

export function closedTitle(args: string, current: CurrentTitle | undefined, label: Label | undefined): string | undefined {
  const body = closedBody(args, current, label)
  return body === undefined ? undefined : withTag(body)
}

// What the built-in /rename answers (read by handoff-sonar from Claude Code 2.1.296, its sonar.ts):
// - interactive sessions: only `context`, a note `The user named this session "<name>". …` or, when another live
//   session holds the name, `… so this session is "<name>". …`, the name XML-escaped;
// - `-p` sessions: only `text`, `Session renamed to: <name>` (with ` ("<asked>" is held by another live session on
//   this machine)` after a yielded name) or `Session is named: <name> (a newer rename landed first)`.
const YIELDED_NOTE = /another live session on this machine already holds that name, so this session is "([\s\S]*)"\.(?:\s|$)/
const NAMED_NOTE = /The user named this session "([\s\S]*)"\.(?:\s|$)/
const NOT_REGISTERED =
  /\. Other sessions may still show the old name: the session registry could not be updated \(run with --debug for the cause\)$/
const YIELDED_TEXT = /^Session renamed to: ([\s\S]*) \("[\s\S]*?" is held by another live session on this machine\)$/
const RENAMED_TEXT = /^Session renamed to: ([\s\S]*)$/
const SUPERSEDED_TEXT = /^Session is named: ([\s\S]*) \(a newer rename landed first\)$/

function unescapeNote(name: string): string {
  return name
    .replace(/&#(\d+);/g, (entity, code: string) => (Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : entity))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function noteName(context: readonly string[] | undefined, note: RegExp): string | undefined {
  for (const entry of context ?? []) {
    const named = note.exec(entry)
    if (named !== null) return unescapeNote(named[1] ?? '')
  }
  return undefined
}

/**
 * How a /rename settled: `named` as asked; `yielded`, another live session holds the name so the engine gave a
 * variant; `superseded`, a newer rename landed first and the session keeps that one.
 */
export type Confirmation = { name: string; kind: 'named' | 'yielded' | 'superseded' }

/** The name the session holds after a /rename, as its answer says; undefined when the answer names none. */
export function confirmedName(answer: { readonly text?: string; readonly context?: readonly string[] }): Confirmation | undefined {
  const yieldedNote = noteName(answer.context, YIELDED_NOTE)
  if (yieldedNote !== undefined) return { name: oneLine(yieldedNote), kind: 'yielded' }
  const namedNote = noteName(answer.context, NAMED_NOTE)
  if (namedNote !== undefined) return { name: oneLine(namedNote), kind: 'named' }
  const text = (answer.text ?? '').replace(NOT_REGISTERED, '')
  const yielded = YIELDED_TEXT.exec(text)?.[1]
  if (yielded !== undefined) return { name: oneLine(yielded), kind: 'yielded' }
  const superseded = SUPERSEDED_TEXT.exec(text)?.[1]
  if (superseded !== undefined) return { name: oneLine(superseded), kind: 'superseded' }
  const renamed = RENAMED_TEXT.exec(text)?.[1]
  return renamed === undefined ? undefined : { name: oneLine(renamed), kind: 'named' }
}
