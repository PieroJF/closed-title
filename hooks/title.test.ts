import { describe, expect, test } from 'claude-code/testing'

import { TITLE_MAX, closedTitle, confirmedName, customTitlePath, lastLabel, parseCustomTitle, parseLabel } from './title'

const CLENV = parseLabel('📁 CLENV · claude-env — Mod /closed')

describe('parseLabel', () => {
  test('short name, canonical name and topic', async () => {
    expect(CLENV).toEqual({ project: 'CLENV', canonical: 'claude-env', title: 'CLENV · Mod /closed' })
  })
  test('a label without topic titles as its whole head', async () => {
    expect(parseLabel('📁 DOCS · docs-site')).toEqual({ project: 'DOCS', canonical: 'docs-site', title: 'DOCS · docs-site' })
    expect(parseLabel('📁 general')).toEqual({ project: 'general', canonical: '', title: 'general' })
  })
  test('a repo name without abbreviation is the project', async () => {
    expect(parseLabel('📁 claude-env — Arquitectura')).toEqual({ project: 'claude-env', canonical: '', title: 'claude-env · Arquitectura' })
  })
  test('markdown and a trailing dash are dropped', async () => {
    expect(parseLabel('📁 **ACME · Acme Shop** — Pedido 815 —')).toEqual({ project: 'ACME', canonical: 'Acme Shop', title: 'ACME · Pedido 815' })
  })
  test('the last — splits the topic, as the session-title hook splits it', async () => {
    expect(parseLabel('📁 ACME · Acme Shop — Pedido — 815')?.title).toBe('ACME · 815')
  })
  test('not a label', async () => {
    expect(parseLabel('hola')).toBeUndefined()
    expect(parseLabel('📁   ')).toBeUndefined()
  })
})

describe('lastLabel', () => {
  test('the newest assistant message that opens with a label', async () => {
    const found = lastLabel([
      { role: 'assistant', text: '📁 CXENV · codex-env — Prueba vieja' },
      { role: 'user', text: '📁 USER · no cuenta — x' },
      { role: 'assistant', text: '\n📁 CLENV · claude-env — Mod /closed\n\n⚠ Contexto 46 %' },
      { role: 'assistant', text: 'Sigo leyendo.\n📁 FAKE · no es la primera línea — x' },
      { role: 'user', text: '/closed' },
    ])
    expect(found?.title).toBe('CLENV · Mod /closed')
  })
  test('none', async () => {
    expect(lastLabel([{ role: 'assistant', text: 'sin etiqueta' }])).toBeUndefined()
  })
})

describe('parseCustomTitle', () => {
  test('title and who set it', async () => {
    expect(parseCustomTitle('{"customTitle":"CXENV · x","by":"hook","at":"2026"}')).toEqual({ title: 'CXENV · x', by: 'hook' })
    expect(parseCustomTitle('{"customTitle":"mio"}')).toEqual({ title: 'mio', by: undefined })
  })
  test('empty, wrong shape or broken JSON', async () => {
    expect(parseCustomTitle('{"customTitle":"  "}')).toBeUndefined()
    expect(parseCustomTitle('{"customTitle":3}')).toBeUndefined()
    expect(parseCustomTitle('null')).toBeUndefined()
    expect(parseCustomTitle('{')).toBeUndefined()
  })
  test('path beside the transcript', async () => {
    expect(customTitlePath('/h/.claude/projects/-h/sid-1.jsonl', 'sid-1')).toBe('/h/.claude/projects/-h/sid-1/custom-title.json')
  })
})

describe('closedTitle', () => {
  test('a hook title gives way to the newer label', async () => {
    expect(closedTitle('', { title: 'CXENV · Prueba vieja', by: 'hook' }, CLENV)).toBe('[closed] CLENV · Mod /closed')
  })
  test('no current title: the label', async () => {
    expect(closedTitle('', undefined, CLENV)).toBe('[closed] CLENV · Mod /closed')
  })
  test('a hook title without a label stays as it is', async () => {
    expect(closedTitle('', { title: 'CXENV · Prueba vieja', by: 'hook' }, undefined)).toBe('[closed] CXENV · Prueba vieja')
  })
  test('a name the person chose is kept, with the project in front', async () => {
    expect(closedTitle('', { title: 'debug lag rdp', by: 'command' }, CLENV)).toBe('[closed] CLENV · debug lag rdp')
    expect(closedTitle('', { title: 'ORGANIZADORA V51', by: 'user' }, CLENV)).toBe('[closed] CLENV · ORGANIZADORA V51')
    expect(closedTitle('', { title: 'nombre viejo', by: undefined }, CLENV)).toBe('[closed] CLENV · nombre viejo')
  })
  test('a chosen name that already names the project is kept whole', async () => {
    expect(closedTitle('', { title: 'CLENV · refactor', by: 'command' }, CLENV)).toBe('[closed] CLENV · refactor')
    expect(closedTitle('', { title: 'clenv: refactor', by: 'user' }, CLENV)).toBe('[closed] clenv: refactor')
    expect(closedTitle('', { title: 'claude-env refactor', by: 'user' }, CLENV)).toBe('[closed] claude-env refactor')
  })
  test('a chosen name that already has another project head is not prefixed twice', async () => {
    expect(closedTitle('', { title: '[closed-pending] CXENV · Prueba vieja', by: 'command' }, CLENV)).toBe('[closed] CXENV · Prueba vieja')
    expect(closedTitle('ACME · Pedido 815', undefined, CLENV)).toBe('[closed] ACME · Pedido 815')
  })
  test('a name that only starts like the project still gets it', async () => {
    expect(closedTitle('', { title: 'CLENVX pruebas', by: 'user' }, CLENV)).toBe('[closed] CLENV · CLENVX pruebas')
  })
  test('only [closed] and [closed-pending] tags are dropped; brackets the person wrote stay', async () => {
    expect(closedTitle('[WIP] foo', undefined, CLENV)).toBe('[closed] CLENV · [WIP] foo')
    expect(closedTitle('', { title: '[v2] migración', by: 'user' }, CLENV)).toBe('[closed] CLENV · [v2] migración')
    expect(closedTitle('', { title: '[CLOSED] [closed-pending] CLENV · x', by: 'user' }, CLENV)).toBe('[closed] CLENV · x')
  })
  test('tags are dropped first', async () => {
    expect(closedTitle('', { title: '[closed-pending] ACME · Pedido 815', by: 'command' }, undefined)).toBe('[closed] ACME · Pedido 815')
    expect(closedTitle('', { title: '[closed-pending] CLENV · cierre', by: 'command' }, CLENV)).toBe('[closed] CLENV · cierre')
  })
  test('a bare [closed] title falls back to the label', async () => {
    expect(closedTitle('', { title: '[closed]', by: 'user' }, CLENV)).toBe('[closed] CLENV · Mod /closed')
  })
  test('a name typed after /closed wins, with the project in front', async () => {
    expect(closedTitle('  mod de cierre ', { title: 'CXENV · x', by: 'hook' }, CLENV)).toBe('[closed] CLENV · mod de cierre')
    expect(closedTitle('CLENV · otro', undefined, CLENV)).toBe('[closed] CLENV · otro')
    expect(closedTitle('sin etiqueta', undefined, undefined)).toBe('[closed] sin etiqueta')
  })
  test('nothing names the session', async () => {
    expect(closedTitle('', undefined, undefined)).toBeUndefined()
    expect(closedTitle('  ', { title: '[closed]', by: 'user' }, undefined)).toBeUndefined()
  })
  test('cut to the cap with an ellipsis', async () => {
    const long = closedTitle('x'.repeat(200), undefined, undefined) ?? ''
    expect(Array.from(long).length).toBe(TITLE_MAX)
    expect(long.endsWith('…')).toBe(true)
  })
})

describe('confirmedName', () => {
  test('interactive note, XML-escaped', async () => {
    const note = '<system-reminder>\nThe user named this session "[closed] A &amp; B". This may indicate the session\'s focus or intent.\n</system-reminder>'
    expect(confirmedName({ context: [note] })).toEqual({ name: '[closed] A & B', kind: 'named' })
  })
  test('interactive note of a yielded name', async () => {
    const note = '<system-reminder>\nThe user asked to name this session "[closed] x"; another live session on this machine already holds that name, so this session is "[closed] x-azul-gato". The requested name may indicate the session\'s focus or intent.\n</system-reminder>'
    expect(confirmedName({ context: [note] })).toEqual({ name: '[closed] x-azul-gato', kind: 'yielded' })
  })
  test('-p text answers', async () => {
    expect(confirmedName({ text: 'Session renamed to: [closed] x' })).toEqual({ name: '[closed] x', kind: 'named' })
    expect(confirmedName({ text: 'Session renamed to: [closed] x-a-b ("[closed] x" is held by another live session on this machine)' })).toEqual({ name: '[closed] x-a-b', kind: 'yielded' })
    expect(confirmedName({ text: 'Session is named: otra (a newer rename landed first)' })).toEqual({ name: 'otra', kind: 'superseded' })
  })
  test('an answer that names nothing', async () => {
    expect(confirmedName({})).toBeUndefined()
    expect(confirmedName({ text: 'rename unavailable' })).toBeUndefined()
  })
})
