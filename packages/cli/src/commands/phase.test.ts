import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { initKuateStructure } from '@methode-kuate/core'
import { phaseCommand } from './phase.js'

const answers = vi.hoisted(() => ({ select: [] as string[] }))
const messages = vi.hoisted(() => [] as string[])

vi.mock('@clack/prompts', () => ({
  select: vi.fn(async () => answers.select.shift()),
  confirm: vi.fn(async () => true),
  isCancel: () => false,
  cancel: vi.fn(),
  spinner: () => ({ start: vi.fn(), stop: (m: string) => { messages.push(m) } }),
  log: { warn: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

vi.mock('../utils/ai-select.js', () => ({
  resolveAiConfig: async () => ({ provider: 'anthropic', model: 'claude-haiku-4-5-20251001', anthropicKey: 'sk-ant-test' }),
}))

describe('phase T autonome : revue coupée', () => {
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
})
