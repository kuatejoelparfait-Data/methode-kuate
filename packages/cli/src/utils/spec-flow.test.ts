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
  setPhaseOverride,
} from '@methode-kuate/core'
import type { AiConfig } from '@methode-kuate/core'
import * as prompts from '@clack/prompts'
import { runSpecPhase, clarifyAll } from './spec-flow.js'
import { specRunCommand, specExportCommand } from '../commands/spec.js'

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

  const writeArchitecture = async () => {
    const files = completeFiles()
    await fs.outputFile(abs('.kuate/agents/architecte-solution.md'), 'Tu es architecte.')
    await fs.outputFile(abs(SPEC_PATHS.architecture), files.architecture!)
    await fs.outputFile(abs(SPEC_PATHS.dataModel), files.dataModel!)
    await fs.outputFile(abs('docs/contracts/invoices.md'), files.contracts['docs/contracts/invoices.md'])
  }
  const age = async (rel: string, seconds: number) => {
    const t = new Date(Date.now() - seconds * 1000)
    await fs.utimes(abs(rel), t, t)
  }
  /** Projet existant, sans instantané, où la date dit que U est périmée. */
  const legacyStaleU = async () => {
    await age(SPEC_PATHS.backlog, 300)
    await age(SPEC_PATHS.specs, 10)
    expect((await statusOf('U')).status).toBe('stale')
  }
  const leadCalls = () => calls.filter(c => c.stream)

  it('après U, A reçoit le changement, puis plus rien n\'est périmé', async () => {
    await writeArchitecture()
    await runSpecPhase(cwd, 'U', config)
    await runSpecPhase(cwd, 'A', config)
    await edit(SPEC_PATHS.specs, 'tableau de bord', 'écran ZEBRA')

    await specRunCommand(cwd)
    calls.length = 0
    await specRunCommand(cwd)

    expect(leadCalls()).toHaveLength(1)
    expect(leadCalls()[0].prompt).toContain('écran ZEBRA')
    expect(leadCalls()[0].prompt).toContain('tableau de bord')
    for (const ph of ['K', 'U', 'A']) expect((await statusOf(ph)).status).toBe('done')
    calls.length = 0
    await specRunCommand(cwd)
    expect(calls).toHaveLength(0)
  })

  it('projet sans instantané : kuate spec choisit la phase périmée par la date et appelle l\'agent', async () => {
    await legacyStaleU()

    await specRunCommand(cwd)

    expect(output()).toContain('Phase U — spécification')
    expect(leadCalls()).toHaveLength(1)
    expect(leadCalls()[0].prompt).toContain('## Documents amont actuels')
    expect(leadCalls()[0].prompt).toContain('tableau de bord')
    expect(leadCalls()[0].prompt).toContain('Aucune version précédente')
    expect(leadCalls()[0].prompt).toContain('ne produis aucun bloc')
    expect((await statusOf('U')).status).toBe('done')
    expect(await changedUpstream(cwd, 'U')).toEqual([])
  })

  it('projet sans instantané : --phase U appelle aussi l\'agent', async () => {
    await legacyStaleU()

    await runSpecPhase(cwd, 'U', config)

    expect(leadCalls()).toHaveLength(1)
  })

  it('avec des remarques à traiter, pas de consigne « ne produis aucun bloc »', async () => {
    await runSpecPhase(cwd, 'U', config)
    await edit(SPEC_PATHS.specs, 'tableau de bord', 'écran ZEBRA')
    review = () => json('{"issues": [{"severity": "major", "problem": "p", "suggestion": "s"}]}')
    calls.length = 0

    await runSpecPhase(cwd, 'U', config)

    expect(leadCalls()[0].prompt).not.toContain('ne produis aucun bloc')
  })

  it('révision avec un bloc non refermé : rien n\'est enregistré comme à jour', async () => {
    await runSpecPhase(cwd, 'U', config)
    await edit(SPEC_PATHS.specs, 'tableau de bord', 'écran ZEBRA')
    lead = () => stream('`````markdown\n// docs/backlog.md\n# Backlog')

    const { gatePassed } = await runSpecPhase(cwd, 'U', config)

    expect(gatePassed).toBe(false)
    expect(process.exitCode).toBe(1)
    expect(await changedUpstream(cwd, 'U')).toHaveLength(1)
    expect(output()).toContain('Réponse de révision incomplète')
    expect(output()).not.toContain("rien n'a été écrit")
  })

  it('tous les relecteurs en échec : traité comme une relecture coupée', async () => {
    await runSpecPhase(cwd, 'U', config)
    await edit(SPEC_PATHS.specs, 'tableau de bord', 'écran ZEBRA')
    review = () => new Response('panne', { status: 500 })

    const { gatePassed } = await runSpecPhase(cwd, 'U', config)

    expect(gatePassed).toBe(false)
    expect(process.exitCode).toBe(1)
    expect(await changedUpstream(cwd, 'U')).toHaveLength(1)
    expect(output()).toContain('Relecture incomplète')
  })

  it.each(['validated', 'skipped'] as const)('phase %s : jamais choisie par kuate spec, --phase reste possible', async override => {
    await runSpecPhase(cwd, 'U', config)
    await edit(SPEC_PATHS.specs, 'tableau de bord', 'écran ZEBRA')
    await setPhaseOverride(cwd, 'U', override)
    await setPhaseOverride(cwd, 'A', 'skipped')
    calls.length = 0

    await specRunCommand(cwd)
    expect(calls).toHaveLength(0)
    expect(output()).toContain('--phase U')
    expect(output()).not.toContain('porte passée pour K, U et A')

    await specRunCommand(cwd, { phase: 'U' })
    expect(leadCalls()).toHaveLength(1)
  })

  const rewrite = (rel: string, tail = '') =>
    stream(`\`\`\`\`\`markdown\n// ${rel}\n${completeFiles().backlog}\nrévisé\n\`\`\`\`\`\n${tail}`)

  it('sans instantané : une révision de A incomplète laisse A périmée', async () => {
    await writeArchitecture()
    await age(SPEC_PATHS.architecture, 300)
    await age(SPEC_PATHS.specs, 100)
    await age(SPEC_PATHS.backlog, 100)
    expect((await statusOf('A')).status).toBe('stale')
    lead = () => rewrite(SPEC_PATHS.architecture, '\`\`\`\`\`markdown\n// docs/data-model.md\ncoupé')

    await runSpecPhase(cwd, 'A', config)

    expect(await fs.readFile(abs(SPEC_PATHS.architecture), 'utf-8')).toContain('révisé')
    expect((await statusOf('A')).status).toBe('stale')
    expect(output()).toContain('relancez kuate spec pour')
  })

  it.each([
    ['tous les relecteurs en échec', () => { review = () => new Response('panne', { status: 500 }) }],
    ['instantané impossible à écrire', () => { fs.outputFileSync(abs('.kuate/snapshots'), 'pas un dossier') }],
    ['porte en échec', () => { lead = () => stream('`````markdown\n// docs/backlog.md\n# Backlog vide\n`````\n') }],
  ])('sans instantané, document réécrit, %s : U reste périmée', async (_name, fail) => {
    await legacyStaleU()
    lead = () => rewrite(SPEC_PATHS.backlog)
    fail()

    await runSpecPhase(cwd, 'U', config).catch(() => {})

    expect((await statusOf('U')).status).toBe('stale')
  })

  it('sans instantané : une phase enregistrée laisse les suivantes à revoir par la date', async () => {
    await writeArchitecture()
    await age(SPEC_PATHS.specs, 100)
    await age(SPEC_PATHS.backlog, 300)
    await age(SPEC_PATHS.architecture, 50)

    await runSpecPhase(cwd, 'U', config)

    expect((await statusOf('U')).status).toBe('done')
    expect((await statusOf('A')).status).toBe('stale')
  })

  it('porte en échec : code de sortie 1', async () => {
    await edit(SPEC_PATHS.backlog, 'US-002, AC-003', 'US-002')

    const { gatePassed } = await runSpecPhase(cwd, 'U', config)

    expect(gatePassed).toBe(false)
    expect(process.exitCode).toBe(1)
  })

  /** Met K à revoir (erreur de porte) : `kuate spec` la traiterait avant U. */
  const breakK = () => edit(SPEC_PATHS.specs, '- AC-003', '- TBD\n- AC-003')
  const breakU = () => edit(SPEC_PATHS.backlog, 'US-002, AC-003', 'US-002')

  it.each([
    ['première phase à traiter', async () => {}, 'relancez kuate spec (ou'],
    ['une phase précédente à traiter', breakK, 'relancez kuate spec --phase U (ou'],
    ['phase validée', () => setPhaseOverride(cwd, 'U', 'validated'), 'relancez kuate spec --phase U (ou'],
  ])('porte en échec, %s : la commande indiquée reprend bien U', async (_name, arrange, expected) => {
    await breakU()
    await arrange()

    await runSpecPhase(cwd, 'U', config)

    expect(output()).toContain(expected)
  })

  it.each([
    ['', async () => {}, 'relancez kuate spec pour les répercuter'],
    [' (U sautée)', () => setPhaseOverride(cwd, 'U', 'skipped'), 'relancez kuate spec --phase U pour les répercuter'],
  ])('amont modifié pendant la phase%s : commande adaptée', async (_name, arrange, expected) => {
    await arrange()
    lead = async () => {
      await edit(SPEC_PATHS.specs, 'tableau de bord', 'écran OKAPI')
      return stream('Rien à modifier.')
    }
    review = () => json('{"issues": [{"severity": "major", "problem": "p", "suggestion": "s"}]}')

    await runSpecPhase(cwd, 'U', config)

    expect(output()).toContain(expected)
  })

  it('relecteurs en échec sur une phase que kuate spec ne reprendra pas : indique --phase', async () => {
    review = () => new Response('panne', { status: 500 })

    await runSpecPhase(cwd, 'U', config)

    expect(output()).toContain('relancez kuate spec --phase U')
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
    expect(process.exitCode).toBe(1)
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
    expect(process.exitCode).toBe(1)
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

  describe('terminal interactif', () => {
    const tty = [process.stdin.isTTY, process.stdout.isTTY]
    beforeEach(() => {
      process.stdin.isTTY = true
      process.stdout.isTTY = true
      vi.mocked(prompts.text).mockResolvedValue('Node 20')
      vi.mocked(prompts.select).mockResolvedValue('revise')
    })
    afterEach(() => { [process.stdin.isTTY, process.stdout.isTTY] = tty })

    const ask = (rel: string) => fs.appendFile(abs(rel), '\n[NEEDS CLARIFICATION: quelle version ?]\n')

    it('une réponse donnée pendant la phase ne la rend pas périmée', async () => {
      await fs.outputFile(abs('.kuate/agents/business-analyst.md'), 'Tu es analyste.')
      await ask(SPEC_PATHS.constitution)

      const { gatePassed } = await runSpecPhase(cwd, 'K', config)

      expect(await fs.readFile(abs(SPEC_PATHS.constitution), 'utf-8')).toContain('Node 20')
      expect(gatePassed).toBe(true)
      expect(await changedUpstream(cwd, 'K')).toEqual([])
      expect((await statusOf('K')).status).toBe('done')
      expect(output()).not.toContain('ont changé pendant la phase')
      expect(process.exitCode).toBeFalsy()
    })

    it("sans instantané : clarifier le document d'une phase périmée par la date la laisse périmée", async () => {
      await legacyStaleU()
      await ask(SPEC_PATHS.backlog)
      await age(SPEC_PATHS.backlog, 300)

      await clarifyAll(cwd)

      expect(await fs.readFile(abs(SPEC_PATHS.backlog), 'utf-8')).toContain('Node 20')
      expect((await statusOf('U')).status).toBe('stale')
    })
  })

  it("rédaction avec un bloc non refermé : la phase n'est pas enregistrée comme à jour", async () => {
    await fs.remove(abs(SPEC_PATHS.backlog))
    lead = () => stream(`\`\`\`\`\`markdown\n// docs/backlog.md\n${completeFiles().backlog}\n\`\`\`\`\`\n\`\`\`ts\ncoupé`)

    const { gatePassed } = await runSpecPhase(cwd, 'U', config)

    expect(gatePassed).toBe(false)
    expect(process.exitCode).toBe(1)
    expect(await changedUpstream(cwd, 'U')).toBeNull()
    expect(output()).toContain('Réponse de rédaction incomplète')
  })

  it("« Étape suivante » ne nomme pas une phase déjà à jour", async () => {
    await writeArchitecture()
    await fs.outputFile(abs('.kuate/agents/business-analyst.md'), 'Tu es analyste.')

    await specRunCommand(cwd, { phase: 'K' })

    expect(output()).not.toContain('Étape suivante : kuate spec (phase U')
    expect(output()).toContain('Paquet terminé')
  })

  it('passation refusée : la commande indiquée tient compte des phases validées', async () => {
    await writeArchitecture()
    await edit(SPEC_PATHS.backlog, 'US-002, AC-003', 'US-002')
    await setPhaseOverride(cwd, 'U', 'validated')
    await setPhaseOverride(cwd, 'A', 'skipped')

    await specExportCommand(cwd, { target: 'claude' })

    expect(output()).toContain('kuate spec --phase U')
  })
})
