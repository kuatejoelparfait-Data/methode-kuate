import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import {
  initKuateStructure,
  completeFiles,
  computeCycleStatus,
  changedUpstream,
  SPEC_PATHS,
} from '@methode-kuate/core'
import type { AiConfig } from '@methode-kuate/core'
import { runSpecPhase } from './spec-flow.js'
import { specRunCommand } from '../commands/spec.js'

const config: AiConfig = { provider: 'anthropic', model: 'claude-haiku-4-5-20251001', anthropicKey: 'sk-ant-test' }
const messages = vi.hoisted(() => [] as string[])

vi.mock('@clack/prompts', () => ({
  select: vi.fn(),
  confirm: vi.fn(),
  text: vi.fn(),
  isCancel: () => false,
  cancel: vi.fn(),
  spinner: () => ({ start: vi.fn(), stop: (m: string) => { messages.push(m) } }),
  log: { warn: (m: string) => { messages.push(m) }, success: vi.fn(), info: vi.fn() },
}))

vi.mock('./ai-select.js', () => ({ resolveAiConfig: async () => config }))

interface Call { stream: boolean; prompt: string }

describe('spec : propagation des changements amont', () => {
  let cwd: string
  let calls: Call[]
  let lead: () => Response | Promise<Response>
  let review: () => Response

  const stream = (text: string, stopReason = 'end_turn') => new Response(
    `data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text } })}\n\n`
    + `data: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: stopReason } })}\n\n`,
  )
  const json = (text: string, stopReason = 'end_turn') =>
    Response.json({ stop_reason: stopReason, content: [{ type: 'text', text }] })

  const draft = () => stream(`\`\`\`\`\`markdown\n// docs/backlog.md\n${completeFiles().backlog}\n\`\`\`\`\`\n`)
  const abs = (rel: string) => path.join(cwd, rel)
  const edit = async (rel: string, from: string, to: string) => {
    const text = await fs.readFile(abs(rel), 'utf-8')
    await fs.writeFile(abs(rel), text.replace(from, to))
  }
  const statusOf = async (phase: string) =>
    (await computeCycleStatus(cwd)).phases.find(p => p.phase === phase)!
  const output = () => messages.join('\n')

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-spec-'))
    await initKuateStructure(cwd, {
      project: 'demo', lang: 'fr', method: 'agile', domains: ['dev'], version: '1.0.0', agents: ['chef-projet', 'tech-lead'],
    })
    await fs.outputFile(abs('.kuate/agents/chef-projet.md'), 'Tu es chef de projet.')
    await fs.outputFile(abs('.kuate/agents/tech-lead.md'), 'Tu es tech lead.')
    const files = completeFiles()
    await fs.outputFile(abs(SPEC_PATHS.constitution), files.constitution!)
    await fs.outputFile(abs(SPEC_PATHS.specs), files.specs!)
    await fs.outputFile(abs(SPEC_PATHS.backlog), files.backlog!)
    calls = []
    messages.length = 0
    lead = () => stream('Rien à modifier.')
    review = () => json('{"issues": []}')
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { stream?: boolean; messages: Array<{ content: string }> }
      calls.push({ stream: !!body.stream, prompt: body.messages.at(-1)!.content })
      return body.stream ? lead() : review()
    }))
    const log = (...args: unknown[]) => { messages.push(args.join(' ')) }
    vi.spyOn(console, 'log').mockImplementation(log)
    vi.spyOn(console, 'error').mockImplementation(log)
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  })

  afterEach(async () => {
    process.exitCode = 0
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await fs.remove(cwd)
  })

  it("un texte changé en amont atteint l'agent principal et le relecteur, puis la phase n'est plus périmée", async () => {
    await runSpecPhase(cwd, 'U', config)
    await edit(SPEC_PATHS.specs, 'tableau de bord', 'écran ZEBRA')
    expect((await statusOf('U')).status).toBe('stale')
    calls.length = 0

    const { gatePassed } = await runSpecPhase(cwd, 'U', config)

    expect(gatePassed).toBe(true)
    const revision = calls.find(c => c.stream)!.prompt
    expect(revision).toContain('écran ZEBRA')
    expect(revision).toContain('tableau de bord')
    expect(revision).toContain('## Documents amont actuels')
    expect(revision).toContain('## Ce qui a changé (avant)')
    expect(calls.find(c => !c.stream)!.prompt).toContain('écran ZEBRA')
    expect(output()).not.toContain('Aucun fichier attendu')
    expect((await statusOf('U')).status).toBe('done')
    expect(process.exitCode).toBeFalsy()
  })

  it('kuate spec choisit la phase périmée', async () => {
    await runSpecPhase(cwd, 'U', config)
    await edit(SPEC_PATHS.specs, 'tableau de bord', 'écran ZEBRA')
    const files = completeFiles()
    await fs.outputFile(abs(SPEC_PATHS.architecture), files.architecture!)
    await fs.outputFile(abs(SPEC_PATHS.dataModel), files.dataModel!)
    await fs.outputFile(abs('docs/contracts/invoices.md'), files.contracts['docs/contracts/invoices.md'])
    calls.length = 0

    await specRunCommand(cwd)

    expect(output()).toContain('Phase U — spécification')
    expect(calls.find(c => c.stream)!.prompt).toContain('écran ZEBRA')
  })

  it('les documents amont ne sont plus coupés à 12 000 caractères, avertissement au-delà de 100 000', async () => {
    await fs.appendFile(abs(SPEC_PATHS.constitution), `\n${'règle détaillée. '.repeat(7000)}\nFIN-CONSTITUTION\n`)

    await runSpecPhase(cwd, 'U', config)

    expect(calls[0].prompt).toContain('FIN-CONSTITUTION')
    expect(output()).toContain('Documents volumineux')
  })

  it.each([
    ['révision coupée', () => { lead = () => stream('```', 'max_tokens') }],
    ['relecture coupée', () => { review = () => json('{', 'max_tokens') }],
  ])('%s : la phase reste périmée', async (_name, cut) => {
    await runSpecPhase(cwd, 'U', config)
    await edit(SPEC_PATHS.specs, 'tableau de bord', 'écran ZEBRA')
    cut()

    await runSpecPhase(cwd, 'U', config)

    expect(await changedUpstream(cwd, 'U')).toHaveLength(1)
    expect((await statusOf('U')).status).toBe('stale')
  })

  it('un document amont modifié pendant la phase reste à répercuter', async () => {
    await runSpecPhase(cwd, 'U', config)
    await edit(SPEC_PATHS.specs, 'tableau de bord', 'écran ZEBRA')
    lead = async () => {
      await edit(SPEC_PATHS.specs, 'écran ZEBRA', 'écran OKAPI')
      return stream('Rien à modifier.')
    }

    await runSpecPhase(cwd, 'U', config)

    expect((await statusOf('U')).status).toBe('stale')
    expect(output()).toContain('relancez kuate spec')
  })

  it.each([
    ['relecture', () => { review = () => json('{', 'max_tokens') }],
    ['révision', () => {
      review = () => json('{"issues": [{"severity": "major", "problem": "p", "suggestion": "s"}]}')
      let n = 0
      const first = lead
      lead = () => (n++ === 0 ? first() : stream('```', 'max_tokens'))
    }],
  ])("%s coupée après le brouillon : ne dit pas « rien n'a été écrit »", async (_name, cut) => {
    await fs.remove(abs(SPEC_PATHS.backlog))
    lead = draft
    cut()

    await runSpecPhase(cwd, 'U', config)

    expect(await fs.pathExists(abs(SPEC_PATHS.backlog))).toBe(true)
    expect(output()).toContain("Réponse de l'IA coupée")
    expect(output()).toContain('fichiers déjà écrits')
    expect(output()).toContain('docs/backlog.md')
    expect(output()).not.toContain("rien n'a été écrit")
  })
})
