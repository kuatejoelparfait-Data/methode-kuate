import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { saveSnapshot, changedUpstream, UPSTREAM } from './snapshots.js'

describe('instantanés des documents amont', () => {
  let cwd: string
  const specs = '# Specs\n- AC-001 : tableau de bord\n'

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-snap-'))
    await fs.outputFile(path.join(cwd, 'docs/constitution.md'), '# Constitution\n')
    await fs.outputFile(path.join(cwd, 'docs/specs.md'), specs)
  })

  afterEach(async () => { await fs.remove(cwd) })

  it('chaque phase a ses documents amont', () => {
    expect(UPSTREAM.K).toEqual(['docs/constitution.md'])
    expect(UPSTREAM.U).toEqual(['docs/constitution.md', 'docs/specs.md'])
    expect(UPSTREAM.A).toEqual(['docs/constitution.md', 'docs/specs.md', 'docs/backlog.md'])
  })

  it('sans instantané : null', async () => {
    expect(await changedUpstream(cwd, 'U')).toBeNull()
  })

  it('CRLF et espaces finaux ne comptent pas', async () => {
    await saveSnapshot(cwd, 'U')
    await fs.writeFile(path.join(cwd, 'docs/specs.md'), specs.replace(/\n/g, '  \r\n') + '\r\n')
    expect(await changedUpstream(cwd, 'U')).toEqual([])
  })

  it('texte modifié', async () => {
    await saveSnapshot(cwd, 'U')
    const after = specs.replace('tableau de bord', 'écran')
    await fs.writeFile(path.join(cwd, 'docs/specs.md'), after)
    expect(await changedUpstream(cwd, 'U')).toEqual([{ file: 'docs/specs.md', before: specs, after }])
  })

  it('document absent : copie vide, sa création est un changement', async () => {
    await saveSnapshot(cwd, 'A')
    expect(await changedUpstream(cwd, 'A')).toEqual([])
    await fs.outputFile(path.join(cwd, 'docs/backlog.md'), 'x')
    expect(await changedUpstream(cwd, 'A')).toEqual([{ file: 'docs/backlog.md', before: '', after: 'x' }])
  })

  it('instantané incomplet : null', async () => {
    await saveSnapshot(cwd, 'U')
    await fs.remove(path.join(cwd, '.kuate', 'snapshots', 'U', 'specs.md'))
    expect(await changedUpstream(cwd, 'U')).toBeNull()
  })
})
