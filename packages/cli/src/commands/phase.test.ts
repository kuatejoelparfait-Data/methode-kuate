import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { initKuateStructure, saveSnapshot, changedUpstream } from '@methode-kuate/core'
import { phaseCommand } from './phase.js'

const answers = vi.hoisted(() => ({ select: [] as string[], text: [] as string[] }))
const messages = vi.hoisted(() => [] as string[])

vi.mock('@clack/prompts', () => ({
  select: vi.fn(async () => answers.select.shift()),
  confirm: vi.fn(async () => true),
  text: vi.fn(async () => answers.text.shift()),
  isCancel: () => false,
  cancel: vi.fn(),
  spinner: () => ({ start: vi.fn(), stop: (m: string) => { messages.push(m) } }),
  log: { warn: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

vi.mock('../utils/ai-select.js', () => ({
  resolveAiConfig: async () => ({ provider: 'anthropic', model: 'claude-haiku-4-5-20251001', anthropicKey: 'sk-ant-test' }),
}))

describe('kuate phase', () => {
  let cwd: string

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-phase-'))
    await initKuateStructure(cwd, {
      project: 'demo', lang: 'fr', method: 'agile', domains: ['dev'], version: '1.0.0', agents: ['dev-senior'],
    })
    await fs.outputFile(path.join(cwd, '.kuate', 'agents', 'dev-senior.md'), 'Tu es un développeur.')
    messages.length = 0
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await fs.remove(cwd)
  })

  it("affiche le message sans planter ni marquer la tâche terminée", async () => {
    const task = { id: 'task-01', title: 'API', agentId: 'dev-senior', description: 'Génère le code', phase: 'T' }
    const code = '```ts\n// src/a.ts\n' + 'export const a = 1\n'.repeat(10) + '```\n'
    const replies = [
      () => Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ tasks: [task] }) }] }),
      () => new Response(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: code } })}\n\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n`),
      () => Response.json({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{' }] }),
    ]
    vi.stubGlobal('fetch', vi.fn(async () => replies.shift()!()))
    answers.select = ['autonomous', 'auto']

    await phaseCommand(cwd, 'T')

    expect(messages.join('\n')).toContain("Réponse de l'IA coupée (limite de 16000 tokens)")
    expect(messages.join('\n')).toContain('fichiers déjà écrits, non revus : src/a.ts')
    expect(messages.join('\n')).not.toContain("rien n'a été écrit")
    expect(await fs.pathExists(path.join(cwd, 'src', 'a.ts'))).toBe(true)
    const memory = await fs.readFile(path.join(cwd, '.kuate', 'context', 'memory.md'), 'utf-8')
    expect(memory).not.toContain('termine')
  })

  const sse = (text: string) => new Response(
    `data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text } })}\n\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n`,
  )
  const json = (value: unknown) => Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(value) }] })

  it('la correction automatique reçoit les remarques de la revue', async () => {
    const task = { id: 'task-01', title: 'API', agentId: 'dev-senior', description: 'Génère le code', phase: 'T' }
    const code = '```ts\n// src/a.ts\n' + 'export const a = 1\n'.repeat(10) + '```\n'
    const replies = [
      () => json({ tasks: [task] }),
      () => sse(code),
      () => json({ approved: false, issues: ['REMARQUE-ZEBRA'] }),
      () => sse(code),
      () => json({ approved: true, issues: [] }),
    ]
    const sent: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      sent.push((JSON.parse(init.body) as { messages: Array<{ content: string }> }).messages.at(-1)!.content)
      return replies.shift()!()
    }))
    answers.select = ['autonomous', 'auto']

    await phaseCommand(cwd, 'T')

    expect(sent[3]).toContain('REMARQUE-ZEBRA')
  })

  it.each([
    ['complète', '`````markdown\n// docs/backlog.md\n# Backlog\n`````\n', []],
    ['incomplète', '`````markdown\n// docs/backlog.md\n# Backlog\n`````\n```ts\ncoupé', ['docs/specs.md']],
  ])('phase U, réponse %s : instantané des documents amont lus', async (_name, answer, stale) => {
    await fs.outputFile(path.join(cwd, '.kuate', 'agents', 'chef-projet.md'), 'Tu es chef de projet.')
    await fs.outputFile(path.join(cwd, 'docs', 'specs.md'), 'ancienne')
    await saveSnapshot(cwd, 'U')
    await fs.outputFile(path.join(cwd, 'docs', 'specs.md'), 'nouvelle')
    vi.stubGlobal('fetch', vi.fn(async () => sse(answer)))
    answers.select = ['chef-projet', 'quit']
    answers.text = ['rédige le backlog', '']

    await phaseCommand(cwd, 'U')

    expect((await changedUpstream(cwd, 'U'))!.map(c => c.file)).toEqual(stale)
  })
})
