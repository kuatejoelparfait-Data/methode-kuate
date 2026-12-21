import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { writeStories } from './write-stories.js'

describe('écriture des fiches de tâche', () => {
  let cwd: string
  let dir: string

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-stories-'))
    dir = path.join(cwd, 'docs', 'stories')
  })

  afterEach(async () => {
    await fs.remove(cwd)
  })

  async function backups(): Promise<string[]> {
    const root = path.join(cwd, '.kuate', 'backups')
    const names = (await fs.readdir(root)).filter(n => n !== '.gitignore')
    return Promise.all(names.map(n => fs.readFile(path.join(root, n), 'utf-8')))
  }

  it('sauvegarde les fiches écrasées et retire les orphelines', async () => {
    expect(await writeStories(cwd, { 'T-001.md': 'un', 'T-002.md': 'ancien deux' })).toEqual({ removed: [] })
    await fs.appendFile(path.join(dir, 'T-001.md'), '\nMES NOTES')
    await fs.writeFile(path.join(dir, 'README.md'), 'à moi')

    const result = await writeStories(cwd, { 'T-001.md': 'un' })

    expect(result).toEqual({ removed: ['T-002.md'] })
    expect((await fs.readdir(dir)).sort()).toEqual(['README.md', 'T-001.md'])
    expect(await fs.readFile(path.join(dir, 'README.md'), 'utf-8')).toBe('à moi')
    expect(await fs.readFile(path.join(dir, 'T-001.md'), 'utf-8')).toBe('un')
    const saved = await backups()
    expect(saved).toContain('un\nMES NOTES')
    expect(saved).toContain('ancien deux')
  })

  it('ne touche ni aux autres noms ni aux dossiers', async () => {
    await fs.outputFile(path.join(dir, 'T-009-notes.md'), 'a')
    await fs.outputFile(path.join(dir, 'T-010.md', 'x.md'), 'b')

    expect(await writeStories(cwd, { 'T-001.md': 'un' })).toEqual({ removed: [] })
    expect((await fs.readdir(dir)).sort()).toEqual(['T-001.md', 'T-009-notes.md', 'T-010.md'])
  })

  it('aucune fiche à écrire : rien n\'est retiré', async () => {
    await writeStories(cwd, { 'T-001.md': 'un' })

    expect(await writeStories(cwd, {})).toEqual({ removed: [] })
    expect(await fs.readdir(dir)).toEqual(['T-001.md'])
  })

  it('sauvegarde impossible : l\'orpheline reste', async () => {
    await fs.outputFile(path.join(dir, 'T-002.md'), 'deux')
    // Un fichier à la place du dossier des sauvegardes fait échouer la copie.
    await fs.outputFile(path.join(cwd, '.kuate', 'backups'), '')

    await expect(writeStories(cwd, { 'T-001.md': 'un' })).rejects.toThrow()
    expect(await fs.readFile(path.join(dir, 'T-002.md'), 'utf-8')).toBe('deux')
  })
})
