import type { CommandRunResult, EngineInterface, HookFailure, Register, Timer } from 'claude-code'

import { closedTitle, confirmedName, customTitlePath, lastLabel, parseCustomTitle, type CurrentTitle, type Label } from './title'

type Engine = EngineInterface

/** The command's name, without its slash. */
export const COMMAND = 'closed'
/** The tool Claude calls when the person asks it to close the session; the model sees it as TOOL_NAME. */
export const TOOL = 'close'
export const TOOL_NAME = 'mcp__closed-title__close'
const TOOL_DESCRIPTION =
  'Close this Claude Code session the way the person\'s /closed command does: rename it to "[closed] <project> · <name>", ' +
  'taking project and topic from the newest 📁 label of an earlier, finished reply (the reply that calls the tool is not ' +
  'read yet) or from the session\'s own title; pass session_name to set the topic. Call it ONLY when the person explicitly ' +
  'asks in this conversation to close the session or mark it [closed] (e.g. "ciérrala", "cierra la sesión", "/closed"); ' +
  'never on your own initiative, and never as a substitute for /handoff. Once the session is idle the rename lands and, ' +
  'in an interactive session, the session then exits with /exit: call it last, after everything else in your final reply.'
// A /rename asked for inside the command's own hook would wait on that hook: the engine queues commands until the
// session is idle. So the hook answers at once and the rename starts from a timer, as handoff-sonar does it.
export const RENAME_DELAY_MS = 250
// The label sits in the first assistant message of the newest reply. The first read looks this far back; a reply
// with a longer tool run than that gets a second read of as much as the engine hands over.
export const MESSAGES_FIRST_READ = 200
export const MESSAGES_MAX_READ = 4096

/**
 * `timer`: the rename of the latest /closed, not fired yet; a newer /closed cancels and replaces it, so nothing is
 * left to wait on when a hook refuses the timer. `epoch`: bumped when /clear or a resume moves the process to
 * another session, so a rename armed or queued before then is known to be the old session's. `isInteractive`: from
 * `session.start`; only an interactive session is left with /exit once it is renamed (a `-p` run ends by itself).
 */
type State = { timer: Timer | null; epoch: number; isInteractive: boolean }

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// The engine leads every toast and debug line with the plugin's name: the texts here go without it.
function debug($: Engine, text: string): void {
  $.ui.log(text, { to: 'debug' })
}

function notify($: Engine, text: string): void {
  debug($, text)
  $.ui.toast(text)
}

// Every read is best-effort: a failure leaves that source out, says why in the debug log, and the title is built
// from what is left.
async function readCurrent($: Engine, sessionId: string): Promise<CurrentTitle | undefined> {
  try {
    const { transcriptPath } = await $.session.info()
    if (transcriptPath === '') return undefined
    return parseCustomTitle(await $.fs.read(customTitlePath(transcriptPath, sessionId)))
  } catch (err) {
    debug($, `custom-title.json no leído: ${describe(err)}`)
    return undefined
  }
}

async function labelIn($: Engine, last: number): Promise<Label | undefined> {
  const found = await $.session.messages({ last })
  if ('deny' in found) {
    debug($, `mensajes no leídos: ${found.deny}`)
    return undefined
  }
  return lastLabel(found)
}

async function readLabel($: Engine): Promise<Label | undefined> {
  try {
    return (await labelIn($, MESSAGES_FIRST_READ)) ?? (await labelIn($, MESSAGES_MAX_READ))
  } catch (err) {
    debug($, `mensajes no leídos: ${describe(err)}`)
    return undefined
  }
}

async function sessionId($: Engine): Promise<string | undefined> {
  try {
    return await $.session.id()
  } catch (err) {
    debug($, `session.id: ${describe(err)}`)
    return undefined
  }
}

function report(title: string, ran: CommandRunResult): string {
  const confirmed = confirmedName(ran)
  if (confirmed === undefined) return `/rename no confirmó el título ${title}: ${JSON.stringify(ran).slice(0, 160)}`
  if (confirmed.kind === 'superseded') return `otro /rename llegó antes: la sesión se queda como ${confirmed.name}`
  if (confirmed.kind === 'yielded' || confirmed.name !== title) {
    return `sesión renombrada a ${confirmed.name}: otra sesión abierta ya tenía ${title}`
  }
  return `sesión renombrada a ${title}`
}

// The last step of a close: an interactive session is left with /exit, queued like the /rename until the session
// is idle. A -p run ends by itself. A failed /exit leaves the session open and says so.
async function exitSession($: Engine, state: State): Promise<void> {
  if (!state.isInteractive) return
  try {
    await $.command.run({ command: 'exit', args: '' })
  } catch (err) {
    notify($, `/exit falló: ${describe(err)}; la sesión sigue abierta`)
  }
}

// A command runs in whatever session the process is in when the engine runs it, so the session is compared first:
// one that changed since /closed asks nothing.
async function isSameSession($: Engine, state: State, title: string, ownId: string, epoch: number): Promise<boolean> {
  const nowId = await sessionId($)
  if (state.epoch === epoch && nowId === ownId) return true
  notify($, `/closed cancelado: la sesión cambió antes del /rename (${title})`)
  return false
}

// The timer's work. A /clear or resume that comes while the /rename is still queued cannot be undone here; the
// answer then says the name may have landed on the new session, and nothing exits. Only a rename that landed on the
// title asked for (or the variant the engine gave when another session holds it) is followed by /exit.
async function rename($: Engine, state: State, title: string, ownId: string, epoch: number): Promise<void> {
  if (!(await isSameSession($, state, title, ownId, epoch))) return
  try {
    const ran = await $.command.run({ command: 'rename', args: title })
    const text = report(title, ran)
    if (state.epoch !== epoch) {
      notify($, `${text}. Ojo: hubo un /clear o un resume mientras esperaba; revisa el nombre de la sesión nueva`)
      return
    }
    const confirmed = confirmedName(ran)
    if (confirmed === undefined) {
      notify($, text)
      return
    }
    $.ui.toast(text)
    if (confirmed.kind !== 'superseded') await exitSession($, state)
  } catch (err) {
    notify($, `/rename falló: ${describe(err)}`)
  }
}

// The timer's work when the session already holds the closed title: nothing to rename, only the exit.
async function leave($: Engine, state: State, title: string, ownId: string, epoch: number): Promise<void> {
  if (await isSameSession($, state, title, ownId, epoch)) await exitSession($, state)
}

function reply(text: string): CommandRunResult {
  return { text, isTextDisplayOnly: true }
}

function cancelTimer(state: State): void {
  state.timer?.cancel()
  state.timer = null
}

// Why a hook failed, as its `.catch` reads it on `next.error`.
function failureText(failure: HookFailure): string {
  return failure.message === undefined ? failure.kind : `${failure.kind}: ${failure.message}`
}

// Shared by /closed and the tool: builds the title, arms the rename and answers what will happen. `args` is the
// name typed after /closed (or the tool's `session_name`), '' when none.
async function armClose($: Engine, state: State, args: string): Promise<string> {
  const ownId = await sessionId($)
  if (ownId === undefined) return 'No pude leer el id de la sesión: usa /rename [closed] <proyecto> · <nombre>.'
  const [current, label] = await Promise.all([readCurrent($, ownId), readLabel($)])
  const title = closedTitle(args, current, label)
  if (title === undefined) {
    return 'No encuentro ni el título de la sesión ni una etiqueta 📁: usa /closed <nombre> o /rename [closed] <proyecto> · <nombre>.'
  }
  const isNamed = current?.title === title
  if (isNamed && !state.isInteractive) return `La sesión ya se llama ${title}.`
  cancelTimer(state)
  const epoch = state.epoch
  try {
    state.timer = $.clock.after(RENAME_DELAY_MS, () => {
      state.timer = null
      if (isNamed) void leave($, state, title, ownId, epoch)
      else void rename($, state, title, ownId, epoch)
    })
  } catch (err) {
    debug($, `timer: ${describe(err)}`)
    if (isNamed) return `La sesión ya se llama ${title}, pero no pude programar el /exit: ${describe(err)}.`
    return `No pude programar el /rename: ${describe(err)}. Usa /rename ${title}`
  }
  if (isNamed) return `La sesión ya se llama ${title}: saliendo con /exit.`
  return state.isInteractive ? `Renombrando la sesión a ${title} y saliendo con /exit` : `Renombrando la sesión a ${title}`
}

export const register: Register = on => {
  const state: State = { timer: null, epoch: 0, isInteractive: true }

  on('session.start', async ($, e, next) => {
    state.isInteractive = e.isInteractive
    try {
      await $.command.register({
        name: COMMAND,
        description: 'Renombra la sesión a [closed] <proyecto> · <nombre> (proyecto y tema de la última etiqueta 📁) y sale con /exit',
        argumentHint: '[nombre]',
      })
    } catch (err) {
      debug($, `register: ${describe(err)}`)
    }
    try {
      await $.tool.register({
        name: TOOL,
        description: TOOL_DESCRIPTION,
        inputSchema: {
          type: 'object',
          properties: {
            session_name: {
              type: 'string',
              description: 'Optional: replaces the topic in the title, like /closed <name>. Leave it out to use the 📁 label.',
            },
          },
        },
        isDeferred: false,
      })
    } catch (err) {
      debug($, `tool.register: ${describe(err)}`)
    }
    return next(e)
  })

  // A programmatic run may leave `args` out.
  on('command.run', { command: COMMAND }, async ($, e) => reply(await armClose($, state, e.args ?? '')))

  // Served at tool.run, behind PreToolUse and the permission check, so the person's rules hold over the tool.
  on('tool.run', { tool: TOOL_NAME }, async ($, e) => {
    const given = (e as Record<string, unknown>).session_name
    return { result: await armClose($, state, typeof given === 'string' ? given : '') }
  }).catch(($, e, next) => ({ deny: `fallo interno de closed-title: ${failureText(next.error)}` }))

  // /clear and an in-process resume move the process to another session: a rename armed for the old one is
  // cancelled, and one already queued is marked as the old session's (`epoch`).
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear' || e.reason === 'resume') {
      if (state.timer !== null) {
        cancelTimer(state)
        notify($, `/closed cancelado: la sesión terminó por /${e.reason} antes del /rename`)
      }
      state.epoch += 1
    }
    return next(e)
  })
}
