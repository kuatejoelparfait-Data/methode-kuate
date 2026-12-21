import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { savePhaseOutputs } from './spec-flow.js'

describe('savePhaseOutputs', () => {
  let cwd: string
  let lines: string[]

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-spec-'))
    lines = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { lines.push(args.join(' ')) })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.remove(cwd)
  })

  it('signale chaque fichier écarté', async () => {
    const block = (name: string) => `\`\`\`md\n// ${name}\ncontenu\n\`\`\`\n`
    const saved = await savePhaseOutputs(cwd, 'K', ['docs/specs.md', 'src/a.ts', 'docs/autre.md', '../x.md'].map(block).join('\n'))
    expect(saved).toEqual(['docs/specs.md'])
    for (const name of ['src/a.ts', 'docs/autre.md', '../x.md']) {
      expect(lines.join('\n')).toContain(`ignoré (hors des sorties attendues de la phase K) : ${name}`)
    }
  })
})
