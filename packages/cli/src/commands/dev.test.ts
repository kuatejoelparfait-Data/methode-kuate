import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { sanitizePackageJson } from './dev.js'

describe('sanitizePackageJson', () => {
  let cwd: string
  let lines: string[]

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-dev-'))
    lines = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { lines.push(args.join(' ')) })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.remove(cwd)
  })

  it("signale une erreur d'écriture", async () => {
    await fs.writeJson(path.join(cwd, 'package.json'), { dependencies: { x: '^latest' } })
    await fs.writeFile(path.join(cwd, '.kuate'), 'pas un dossier') // la sauvegarde échoue
    expect(await sanitizePackageJson(cwd)).toEqual({ fixed: false, changes: [] })
    expect(lines.join('\n')).toContain("erreur d'écriture : package.json")
  })
})
