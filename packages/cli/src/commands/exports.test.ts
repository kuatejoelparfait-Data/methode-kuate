import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { initKuateStructure } from '@methode-kuate/core'
import { buildCommand } from './build.js'
import { specExportCommand, specStoriesCommand } from './spec.js'

describe('exports', () => {
  let cwd: string
  const read = (rel: string) => fs.readFile(path.join(cwd, rel), 'utf-8')
  const write = (rel: string, text: string) => fs.outputFile(path.join(cwd, rel), text)
  const backups = async () => {
    const dir = path.join(cwd, '.kuate', 'backups')
    const names = (await fs.pathExists(dir)) ? await fs.readdir(dir) : []
    return Promise.all(names.filter(n => n !== '.gitignore').map(n => read(`.kuate/backups/${n}`)))
  }

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-export-'))
    await initKuateStructure(cwd, { project: 'demo', method: 'agile', lang: 'fr', version: '1.0.0', domains: ['dev'], agents: [] })
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.remove(cwd)
  })

  it.each([
    ['claude', 'CLAUDE.md'],
    ['cursor', '.cursorrules'],
    ['copilot', '.github/copilot-instructions.md'],
  ])('build %s garde le texte de l’utilisateur', async (target, rel) => {
    await write(rel, 'MES REGLES\n')
    await buildCommand(cwd, target)
    await buildCommand(cwd, target)
    const out = await read(rel)
    expect(out.startsWith('MES REGLES\n\n<!-- kuate:start -->\n')).toBe(true)
    expect(out.match(/<!-- kuate:start -->/g)).toHaveLength(1)
  })

  it.each([
    ['claude', 'CLAUDE.md'],
    ['copilot', '.github/copilot-instructions.md'],
    ['agents', 'AGENTS.md'],
  ] as const)('spec export %s garde le texte de l’utilisateur', async (target, rel) => {
    await write(rel, 'MES REGLES\n')
    await specExportCommand(cwd, { target, force: true })
    const out = await read(rel)
    expect(out.startsWith('MES REGLES\n\n<!-- kuate:start -->\n')).toBe(true)
  })

  it.each([
    ['build', () => buildCommand(cwd, 'claude')],
    ['spec export', () => specExportCommand(cwd, { target: 'claude', force: true })],
  ])('%s refuse un fichier non UTF-8 sans annoncer de succès', async (_name, run) => {
    const bytes = Buffer.from('Règles\n', 'latin1')
    await fs.writeFile(path.join(cwd, 'CLAUDE.md'), bytes)
    const lines: string[] = []
    const capture = (...args: unknown[]) => { lines.push(args.join(' ')); return true }
    vi.spyOn(console, 'log').mockImplementation(capture)
    vi.spyOn(console, 'error').mockImplementation(capture)
    vi.spyOn(process.stderr, 'write').mockImplementation(capture)
    try {
      await run()
      expect(process.exitCode).toBe(1)
    } finally {
      process.exitCode = 0
    }
    expect(await fs.readFile(path.join(cwd, 'CLAUDE.md'))).toEqual(bytes)
    const out = lines.join('\n')
    expect(out).toContain('UTF-8')
    expect(out).not.toContain('Passation prête')
    expect(out).not.toContain('Export claude →')
  })

  it.each([
    ['chatgpt', 'chatgpt-instructions.json'],
    ['gemini', 'gemini-gem.md'],
    ['pack', 'kuate-pack-demo.md'],
  ])('build %s sauvegarde avant d’écraser', async (target, rel) => {
    await write(rel, 'ANCIEN')
    await buildCommand(cwd, target)
    expect(await read(rel)).not.toContain('kuate:start')
    expect(await backups()).toContain('ANCIEN')
  })

  it('spec export cursor sauvegarde sans bloc (frontmatter en tête)', async () => {
    await write('.cursor/rules/kuate.mdc', 'ANCIEN')
    await specExportCommand(cwd, { target: 'cursor', force: true })
    expect((await read('.cursor/rules/kuate.mdc')).startsWith('---\n')).toBe(true)
    expect(await backups()).toContain('ANCIEN')
  })

  it('spec stories sauvegarde une tâche modifiée', async () => {
    await write('docs/backlog.md', '### T-001 — Titre\n')
    await write('docs/stories/T-001.md', 'MES NOTES')
    await specStoriesCommand(cwd)
    expect(await read('docs/stories/T-001.md')).not.toBe('MES NOTES')
    expect(await backups()).toContain('MES NOTES')
  })
})
