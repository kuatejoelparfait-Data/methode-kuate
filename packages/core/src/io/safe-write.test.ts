import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { resolveSafePath, writeOwned, writeProposed } from './safe-write.js'

describe('écriture sûre', () => {
  let root: string
  let cwd: string

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-io-'))
    cwd = path.join(root, 'projet')
    await fs.ensureDir(cwd)
  })

  afterEach(async () => {
    vi.useRealTimers()
    await fs.remove(root)
  })

  it.each(['../x.js', 'src/../../x.js', 'src\\..\\..\\x.js', '/etc/x', 'C:\\x', '.git/hooks/pre-commit',
    '.Git/config', '.kuate/config.yaml', '.claude/settings.json', '.claude./settings.json', ''])(
    'refuse %s', rel => expect(resolveSafePath(cwd, rel)).toBeNull())

  // Autres formes que Windows ramène vers un dossier protégé ou hors du projet.
  it.each(['.. /x.js', '.git::$INDEX_ALLOCATION/config', 'C:x', 'sous/.git/config', '.claude /settings.json', '.', './'])(
    'refuse aussi %s', rel => expect(resolveSafePath(cwd, rel)).toBeNull())

  it.each(['con', 'PRN.txt', 'src/aux.ts', 'nul/a.ts', 'com1', 'COM9.log', 'lpt1.js', 'LPT9', 'con .txt'])(
    'refuse le nom réservé Windows %s', rel => expect(resolveSafePath(cwd, rel)).toBeNull())

  it.each(['a.ts.', 'a.ts ', 'src./a.ts', 'src /a.ts'])(
    'refuse un point ou une espace finale : « %s »', rel => expect(resolveSafePath(cwd, rel)).toBeNull())

  it.each(['a\x00.ts', 'a\n.ts', 'a\x1f', 'a<b', 'a>b', 'a"b', 'a|b', 'a?.ts', '*.ts'])(
    'refuse le caractère interdit dans %j', rel => expect(resolveSafePath(cwd, rel)).toBeNull())

  it.each(['console.ts', 'com10.ts', 'auxiliaire/nullable.ts', '.env.example', './.gitignore'])(
    'accepte %s', rel => expect(resolveSafePath(cwd, rel)).not.toBeNull())

  it('normalise', () => expect(resolveSafePath(cwd, './src\\a.ts')).toBe('src/a.ts'))

  it('refuse un lien qui sort du projet ou mène à un dossier protégé', async () => {
    await fs.ensureDir(path.join(root, 'dehors'))
    await fs.ensureDir(path.join(cwd, '.git', 'hooks'))
    // 'junction' : sans droits administrateur sous Windows ; ignoré ailleurs.
    await fs.symlink(path.join(root, 'dehors'), path.join(cwd, 'sortie'), 'junction')
    await fs.symlink(path.join(cwd, '.git'), path.join(cwd, 'depot'), 'junction')
    expect(resolveSafePath(cwd, 'sortie/x.js')).toBeNull()
    expect(resolveSafePath(cwd, 'depot/hooks/pre-commit')).toBeNull()
  })

  it('deux écritures dans la même seconde gardent les deux versions', async () => {
    await writeOwned(cwd, 'a.md', 'v1')
    const r2 = await writeOwned(cwd, 'a.md', 'v2')
    const r3 = await writeOwned(cwd, 'a.md', 'v3')
    expect(r2.backup).not.toBe(r3.backup)
    expect(await fs.readFile(path.join(cwd, r2.backup!), 'utf-8')).toBe('v1')
    expect(await fs.readFile(path.join(cwd, r3.backup!), 'utf-8')).toBe('v2')
  })

  it('même milliseconde : suffixes -2 puis -3', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-21T10:20:30.456Z'))
    await writeOwned(cwd, 'a.md', 'v1')
    const backups: string[] = []
    for (const v of ['v2', 'v3', 'v4']) backups.push(path.basename((await writeOwned(cwd, 'a.md', v)).backup!))
    expect(backups).toEqual([
      '2026-12-21-10-20-30-456-a.md',
      '2026-12-21-10-20-30-456-2-a.md',
      '2026-12-21-10-20-30-456-3-a.md',
    ])
  })

  it('writeProposed écrit un chemin sûr et crée les dossiers', async () => {
    const r = await writeProposed(cwd, 'src\\a.ts', 'a')
    expect(r).toEqual({ path: 'src/a.ts', written: true, backup: null })
    expect(await fs.readFile(path.join(cwd, 'src', 'a.ts'), 'utf-8')).toBe('a')
  })

  it.each(['CLAUDE.md', 'AGENTS.md', '.github/copilot-instructions.md', '.cursorrules'])(
    "writeProposed n'écrit que le bloc KUATE de %s", async rel => {
      await fs.outputFile(path.join(cwd, rel), 'MES REGLES\n')
      const r = await writeProposed(cwd, rel, 'PROPOSITION')
      expect(r.written).toBe(true)
      expect(r.backup).not.toBeNull()
      expect(await fs.readFile(path.join(cwd, rel), 'utf-8'))
        .toBe('MES REGLES\n\n<!-- kuate:start -->\nPROPOSITION\n<!-- kuate:end -->\n')
    })

  it('writeProposed refuse sans rien créer', async () => {
    expect((await writeProposed(cwd, '../dehors.txt', 'x')).written).toBe(false)
    expect(await fs.pathExists(path.join(cwd, '..', 'dehors.txt'))).toBe(false)
  })

  it('writeOwned écrit dans un dossier protégé', async () => {
    expect((await writeOwned(cwd, '.claude/AGENTS.md', 'x')).written).toBe(true)
    expect(await fs.readFile(path.join(cwd, '.claude', 'AGENTS.md'), 'utf-8')).toBe('x')
  })

  it('contenu identique : pas de sauvegarde', async () => {
    await writeOwned(cwd, 'a.md', 'v1')
    expect((await writeOwned(cwd, 'a.md', 'v1')).backup).toBeNull()
  })
})
