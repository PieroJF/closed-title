import { describe, expect, mock, test } from 'claude-code/testing'
import type { CommandRunInput, CommandRunResult, On } from 'claude-code'

import { RENAME_DELAY_MS, TOOL_NAME } from './register'

const DIR = '/home/t/.claude/projects/-home-t'
const TRANSCRIPT = `${DIR}/sid-1.jsonl`
const TITLE_FILE = `${DIR}/sid-1/custom-title.json`
const START = { cwd: '/home/t', surface: 'terminal', isInteractive: true } as const
const LABELLED = [
  { role: 'user' as const, text: 'cambiando de tema', toolUses: [] },
  { role: 'assistant' as const, text: '📁 CLENV · claude-env — Mod /closed\n\nListo.', toolUses: [] },
]

function closed(args = ''): CommandRunInput {
  return { command: 'closed', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 200 } }
}

// What the interactive /rename answers to a name asked for: only the note naming it.
function named(title: string): CommandRunResult {
  return { context: [`<system-reminder>\nThe user named this session "${title}". This may indicate the session's focus or intent.\n</system-reminder>`] }
}

type WorldOptions = {
  files?: Record<string, string>
  messages?: typeof LABELLED
  rename?: 'echo' | 'yield' | 'supersede' | 'silent' | 'throw'
  exit?: 'ok' | 'throw'
  messagesError?: string
}

// The engine beneath the mod: every noun it calls is answered here.
function world(on: On, opts: WorldOptions = {}) {
  const w = {
    commands: [] as string[],
    tools: [] as string[],
    renames: [] as string[],
    /** Every /exit the mod ran, with the commands it ran in order (`order`). */
    exits: 0,
    order: [] as string[],
    toasts: [] as string[],
    logs: [] as string[],
    /** The id `session.id` answers: a test moves it, as /clear or /resume do. */
    sid: 'sid-1',
    clock: mock.clock(on, { now: 1_000_000 }),
  }
  on('command.register', ($, e) => {
    w.commands.push(e.name)
    return { value: { command: e.name } }
  })
  on('tool.register', ($, e) => {
    w.tools.push(e.name)
    return { value: { tool: `mcp__closed-title__${e.name}` } }
  })
  on('session.id', () => ({ value: w.sid }))
  on('session.info', () => ({ value: { transcriptPath: TRANSCRIPT } }))
  on('session.messages', () => (opts.messagesError === undefined ? { value: opts.messages ?? LABELLED } : { deny: opts.messagesError }))
  on('fs.read', ($, e) => {
    const text = opts.files?.[e.path]
    return text === undefined ? { deny: `ENOENT: ${e.path}` } : { value: text }
  })
  on('ui.toast', ($, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', ($, e) => {
    w.logs.push(e.text)
    return { value: undefined }
  })
  on('command.run', { command: 'exit' }, (): CommandRunResult => {
    if (opts.exit === 'throw') throw new Error('exit unavailable')
    w.exits += 1
    w.order.push('exit')
    return {}
  })
  on('command.run', { command: 'rename' }, ($, e): CommandRunResult => {
    if (opts.rename === 'throw') throw new Error('rename unavailable')
    w.renames.push(e.args)
    w.order.push('rename')
    if (opts.rename === 'silent') return {}
    if (opts.rename === 'supersede') return { text: 'Session is named: otra (a newer rename landed first)' }
    if (opts.rename === 'yield') {
      return { context: [`<system-reminder>\nThe user asked to name this session "${e.args}"; another live session on this machine already holds that name, so this session is "${e.args}-azul-gato". The requested name may indicate the session's focus or intent.\n</system-reminder>`] }
    }
    return named(e.args)
  })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.end', ($, e) => ({ sessionId: e.sessionId }))
  return w
}

describe('session.start', () => {
  test('registers /closed and the close tool', async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    expect(w.commands).toEqual(['closed'])
    expect(w.tools).toEqual(['close'])
  })
})

describe('close tool', () => {
  test('answers at once and renames from the timer, like /closed', async ($, on) => {
    const w = world(on, { files: { [TITLE_FILE]: '{"customTitle":"CXENV · Prueba vieja","by":"hook"}' } })
    await $.session.start(START)
    const ran = await $.tool.call({ tool: TOOL_NAME })
    expect(ran.result).toBe('Renombrando la sesión a [closed] CLENV · Mod /closed y saliendo con /exit')
    expect(w.renames).toEqual([])
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] CLENV · Mod /closed'])
    expect(w.toasts).toEqual(['sesión renombrada a [closed] CLENV · Mod /closed'])
    expect(w.order).toEqual(['rename', 'exit'])
  })

  test('session_name wins over the label', async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    await $.tool.call({ tool: TOOL_NAME, session_name: 'mod de cierre' })
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] CLENV · mod de cierre'])
  })

  test('a session_name that is not a string is ignored', async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    await $.tool.call({ tool: TOOL_NAME, session_name: 42 })
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] CLENV · Mod /closed'])
  })

  test('nothing names the session: says so and renames nothing', async ($, on) => {
    const w = world(on, { messages: [] })
    await $.session.start(START)
    const ran = await $.tool.call({ tool: TOOL_NAME })
    expect(ran.result).toContain('No encuentro')
    await w.clock.advance(RENAME_DELAY_MS * 4)
    expect(w.renames).toEqual([])
  })

  test('a tool call after /closed replaces its pending rename', async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    await $.command.run(closed('primero'))
    await $.tool.call({ tool: TOOL_NAME, session_name: 'segundo' })
    await w.clock.advance(RENAME_DELAY_MS * 4)
    expect(w.renames).toEqual(['[closed] CLENV · segundo'])
  })
})

describe('/closed', () => {
  test('answers at once and renames from the timer, with the label over a lagging hook title', async ($, on) => {
    const w = world(on, { files: { [TITLE_FILE]: '{"customTitle":"CXENV · Prueba vieja","by":"hook"}' } })
    await $.session.start(START)
    const ran = await $.command.run(closed())
    expect(ran.text).toBe('Renombrando la sesión a [closed] CLENV · Mod /closed y saliendo con /exit')
    expect(w.renames).toEqual([])
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] CLENV · Mod /closed'])
    expect(w.toasts).toEqual(['sesión renombrada a [closed] CLENV · Mod /closed'])
    expect(w.order).toEqual(['rename', 'exit'])
  })

  test('keeps a name the person chose and puts the project in front', async ($, on) => {
    const w = world(on, { files: { [TITLE_FILE]: '{"customTitle":"debug lag rdp","by":"command"}' } })
    await $.session.start(START)
    await $.command.run(closed())
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] CLENV · debug lag rdp'])
  })

  test('a name typed after the command wins', async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    await $.command.run(closed('mod de cierre'))
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] CLENV · mod de cierre'])
  })

  test('no custom-title.json: the label alone', async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    await $.command.run(closed())
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] CLENV · Mod /closed'])
  })

  test('unreadable messages: the current title alone, the failure in the debug log', async ($, on) => {
    const w = world(on, { files: { [TITLE_FILE]: '{"customTitle":"ACME · Pedido 815","by":"hook"}' }, messagesError: 'nope' })
    await $.session.start(START)
    await $.command.run(closed())
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] ACME · Pedido 815'])
  })

  test('nothing names the session: says so and renames nothing', async ($, on) => {
    const w = world(on, { messages: [] })
    await $.session.start(START)
    const ran = await $.command.run(closed())
    expect(ran.text).toContain('No encuentro')
    await w.clock.advance(RENAME_DELAY_MS * 4)
    expect(w.renames).toEqual([])
  })

  test('already closed with that title: renames nothing and only exits', async ($, on) => {
    const w = world(on, { files: { [TITLE_FILE]: '{"customTitle":"[closed] CLENV · Mod /closed","by":"command"}' } })
    await $.session.start(START)
    const ran = await $.command.run(closed())
    expect(ran.text).toBe('La sesión ya se llama [closed] CLENV · Mod /closed: saliendo con /exit.')
    await w.clock.advance(RENAME_DELAY_MS * 4)
    expect(w.renames).toEqual([])
    expect(w.exits).toBe(1)
  })

  test('a second /closed before the timer fires replaces the first', async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    await $.command.run(closed())
    await $.command.run(closed('otro'))
    await w.clock.advance(RENAME_DELAY_MS * 4)
    expect(w.renames).toEqual(['[closed] CLENV · otro'])
    // once settled, /closed runs again
    await $.command.run(closed('tercero'))
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] CLENV · otro', '[closed] CLENV · tercero'])
  })

  for (const reason of ['clear', 'resume'] as const) {
    test(`a /${reason} before the timer fires cancels the rename`, async ($, on) => {
      const w = world(on)
      await $.session.start(START)
      await $.command.run(closed())
      await $.session.end({ reason, sessionId: 'sid-1', resume: { id: '' } })
      w.sid = 'sid-2'
      await w.clock.advance(RENAME_DELAY_MS * 4)
      expect(w.renames).toEqual([])
      expect(w.toasts.length).toBe(1)
      expect(w.toasts[0]).toContain('cancelado')
      expect(w.exits).toBe(0)
    })
  }

  test('another session when the timer fires: renames nothing', async ($, on) => {
    const w = world(on)
    await $.session.start(START)
    await $.command.run(closed())
    w.sid = 'sid-2'
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual([])
    expect(w.toasts[0]).toContain('cancelado')
    expect(w.exits).toBe(0)
  })

  test('a superseded rename is reported as such', async ($, on) => {
    const w = world(on, { rename: 'supersede' })
    await $.session.start(START)
    await $.command.run(closed())
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.toasts).toEqual(['otro /rename llegó antes: la sesión se queda como otra'])
    expect(w.exits).toBe(0)
  })

  test('a yielded name is reported', async ($, on) => {
    const w = world(on, { rename: 'yield' })
    await $.session.start(START)
    await $.command.run(closed())
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.toasts).toEqual(['sesión renombrada a [closed] CLENV · Mod /closed-azul-gato: otra sesión abierta ya tenía [closed] CLENV · Mod /closed'])
    expect(w.exits).toBe(1)
  })

  test('an unconfirmed rename is reported and frees the command', async ($, on) => {
    const w = world(on, { rename: 'silent' })
    await $.session.start(START)
    await $.command.run(closed())
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.toasts.length).toBe(1)
    expect(w.toasts[0]).toContain('no confirmó')
    expect(w.exits).toBe(0)
    const again = await $.command.run(closed())
    expect(again.text).toContain('Renombrando')
  })

  test('a failing rename is reported and frees the command', async ($, on) => {
    const w = world(on, { rename: 'throw' })
    await $.session.start(START)
    await $.command.run(closed())
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.toasts.length).toBe(1)
    expect(w.toasts[0]).toContain('/rename falló')
    expect(w.exits).toBe(0)
    const again = await $.command.run(closed())
    expect(again.text).toContain('Renombrando')
  })
})

describe('/exit after the close', () => {
  const HEADLESS = { ...START, isInteractive: false } as const

  test('a -p session is renamed and left to end by itself', async ($, on) => {
    const w = world(on)
    await $.session.start(HEADLESS)
    const ran = await $.command.run(closed())
    expect(ran.text).toBe('Renombrando la sesión a [closed] CLENV · Mod /closed')
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] CLENV · Mod /closed'])
    expect(w.exits).toBe(0)
  })

  test('a -p session that already holds the title: says so and runs nothing', async ($, on) => {
    const w = world(on, { files: { [TITLE_FILE]: '{"customTitle":"[closed] CLENV · Mod /closed","by":"command"}' } })
    await $.session.start(HEADLESS)
    const ran = await $.command.run(closed())
    expect(ran.text).toBe('La sesión ya se llama [closed] CLENV · Mod /closed.')
    await w.clock.advance(RENAME_DELAY_MS * 4)
    expect(w.order).toEqual([])
  })

  test('a failing /exit is reported and the session stays open', async ($, on) => {
    const w = world(on, { exit: 'throw' })
    await $.session.start(START)
    await $.tool.call({ tool: TOOL_NAME })
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.renames).toEqual(['[closed] CLENV · Mod /closed'])
    expect(w.toasts.length).toBe(2)
    expect(w.toasts[1]).toContain('/exit falló')
  })

  test('another session when the timer fires on an already closed one: nothing exits', async ($, on) => {
    const w = world(on, { files: { [TITLE_FILE]: '{"customTitle":"[closed] CLENV · Mod /closed","by":"command"}' } })
    await $.session.start(START)
    await $.command.run(closed())
    w.sid = 'sid-2'
    await w.clock.advance(RENAME_DELAY_MS)
    expect(w.exits).toBe(0)
    expect(w.toasts[0]).toContain('cancelado')
  })
})
