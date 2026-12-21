import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { saveSnapshot, changedUpstream, readSpecFiles } from '@methode-kuate/core'
import { detectReported, existingTargets, saveProposed, recordSnapshots } from './save.js'

describe('detectReported', () => {
  it('signale une réponse tronquée', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(detectReported('```ts\n// a.ts\nx')).toEqual([])
    expect(log.mock.calls.join('\n')).toContain('semble tronquée')
    log.mockRestore()
  })
})

describe('saveProposed', () => {
  let root: string
  let cwd: string
  let lines: string[]

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-save-'))
    cwd = path.join(root, 'projet')
    await fs.ensureDir(cwd)
    lines = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { lines.push(args.join(' ')) })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.remove(root)
  })

  it('écrit les chemins sûrs et signale les autres', async () => {
    const saved = await saveProposed(cwd, [{ filename: 'src/a.ts', content: 'a' }, { filename: '../b.ts', content: 'b' }])
    expect(saved).toEqual(['src/a.ts'])
    expect(await fs.readFile(path.join(cwd, 'src', 'a.ts'), 'utf-8')).toBe('a')
    expect(await fs.pathExists(path.join(root, 'b.ts'))).toBe(false)
    expect(lines.join('\n')).toContain('✓')
    expect(lines.join('\n')).toContain('refusé (hors du projet ou dossier protégé) : ../b.ts')
  })

  it('existingTargets ignore les chemins refusés et les fichiers absents', async () => {
    await fs.outputFile(path.join(root, 'b.ts'), 'dehors')
    await fs.outputFile(path.join(cwd, 'a.ts'), 'a')
    await fs.outputFile(path.join(cwd, '.git', 'config'), 'x')
    const files = ['a.ts', '../b.ts', '.git/config', 'neuf.ts'].map(filename => ({ filename }))
    expect(existingTargets(cwd, files)).toEqual([{ filename: 'a.ts' }])
  })

  it("affiche l'ancienne version sauvegardée", async () => {
    await fs.outputFile(path.join(cwd, 'a.md'), 'v1')
    await saveProposed(cwd, [{ filename: 'a.md', content: 'v2' }])
    expect(lines.join('\n')).toMatch(/ancienne version : .*backups/)
  })

  it("signale une erreur d'écriture et continue avec les autres", async () => {
    await fs.ensureDir(path.join(cwd, 'dossier'))
    const saved = await saveProposed(cwd, [{ filename: 'dossier', content: 'x' }, { filename: 'b.ts', content: 'b' }])
    expect(saved).toEqual(['b.ts'])
    expect(lines.join('\n')).toContain("erreur d'écriture : dossier")
  })
})

describe('recordSnapshots', () => {
  let cwd: string
  const doc = 'docs/architecture.md'
  const answer = '`````markdown\n// docs/architecture.md\n# Archi\n`````\n'
  const changed = async () => (await changedUpstream(cwd, 'A'))!.map(c => c.file)

  /** Instantané de A pris, puis constitution modifiée ; l'agent récrit ensuite le même document. */
  const rewrite = async (regenerated?: ['A']) => {
    await saveSnapshot(cwd, 'A')
    await fs.outputFile(path.join(cwd, 'docs', 'constitution.md'), 'nouvelle règle')
    const saved = await saveProposed(cwd, [{ filename: doc, content: '# Archi' }])
    await recordSnapshots(cwd, saved, answer, await readSpecFiles(cwd), regenerated)
  }

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-snap-'))
    await fs.outputFile(path.join(cwd, doc), '# Archi')
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.remove(cwd)
  })

  it("un document récrit au passage n'absorbe pas les changements amont", async () => {
    await rewrite()
    expect(await changed()).toEqual(['docs/constitution.md'])
  })

  it('une phase régénérée volontairement redevient à jour', async () => {
    await rewrite(['A'])
    expect(await changed()).toEqual([])
  })
})

