import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { mergeManagedBlock, writeManaged } from './managed-block.js'

const S = '<!-- kuate:start -->', E = '<!-- kuate:end -->'

describe('mergeManagedBlock', () => {
  it('fichier absent', () => expect(mergeManagedBlock(undefined, 'B')).toBe(`${S}\nB\n${E}\n`))
  it('ajoute à la fin', () => expect(mergeManagedBlock('MES REGLES\n', 'B')).toBe(`MES REGLES\n\n${S}\nB\n${E}\n`))
  it('remplace le bloc seulement', () =>
    expect(mergeManagedBlock(`avant\n${S}\nold\n${E}\naprès\n`, 'B')).toBe(`avant\n${S}\nB\n${E}\naprès\n`))
  it('début sans fin : rien n’est perdu', () => {
    const out = mergeManagedBlock(`avant\n${S}\nreste\n`, 'B')
    expect(out).toContain('reste'); expect(out).toContain(`${S}\nB\n${E}`)
  })
  it('début sans fin : rien n’est perdu à l’export suivant non plus', () => {
    const out = mergeManagedBlock(mergeManagedBlock(`avant\n${S}\nreste\n`, 'B'), 'C')
    expect(out).toBe(`avant\n${S}\nreste\n\n${S}\nC\n${E}\n`)
  })
  it('fin sans début : un seul bloc après deux exports', () => {
    const out = mergeManagedBlock(mergeManagedBlock(`${E}\nreste\n`, 'B'), 'C')
    expect(out).toBe(`${E}\nreste\n\n${S}\nC\n${E}\n`)
  })
  it('marqueurs cités dans une phrase : ce n’est pas un bloc', () => {
    const user = `Ne touchez pas à ${S} ni à ${E} svp\n`
    expect(mergeManagedBlock(user, 'B')).toBe(`${user}\n${S}\nB\n${E}\n`)
  })
  it('marqueurs dans le contenu généré : toujours un seul bloc', () => {
    const body = `a\n${E}\nz`
    const once = mergeManagedBlock('mien\n', body)
    expect(mergeManagedBlock(once, body)).toBe(once)
  })
  it('fins de ligne Windows conservées', () => {
    const once = mergeManagedBlock('a\r\nb\r\n', 'B\nC')
    expect(once).toBe(`a\r\nb\r\n\r\n${S}\r\nB\r\nC\r\n${E}\r\n`)
    expect(mergeManagedBlock(once, 'D')).toBe(`a\r\nb\r\n\r\n${S}\r\nD\r\n${E}\r\n`)
  })
  it.each(['```', '~~~', '````'])('exemple entre %s au-dessus du vrai bloc : intact', fence => {
    const example = `Exemple :\n${fence}md\n${S}\nmon exemple\n${E}\n${fence}\n`
    expect(mergeManagedBlock(`${example}\n${S}\nold\n${E}\n`, 'B')).toBe(`${example}\n${S}\nB\n${E}\n`)
  })
  it('exemple seul : le bloc est ajouté à la fin', () => {
    const user = `\`\`\`\n${S}\nex\n${E}\n\`\`\`\n`
    expect(mergeManagedBlock(user, 'B')).toBe(`${user}\n${S}\nB\n${E}\n`)
  })
  it('début orphelin puis exemple : rien n’est perdu', () => {
    const user = `${S}\nreste\n\`\`\`\n${S}\nex\n${E}\n\`\`\`\n`
    expect(mergeManagedBlock(user, 'B')).toBe(`${user}\n${S}\nB\n${E}\n`)
  })
  it('bloc généré avec une clôture non fermée : toujours remplacé', () => {
    const once = mergeManagedBlock('mien\n', '```\ncode')
    expect(mergeManagedBlock(once, 'C')).toBe(`mien\n\n${S}\nC\n${E}\n`)
  })
  it('clôture utilisateur non fermée : rien n’est perdu, un seul ajout', () => {
    const user = `\`\`\`\n${S}\nex\n${E}\n`
    const once = mergeManagedBlock(user, 'B')
    expect(once).toBe(`${user}\`\`\`\n\n${S}\nB\n${E}\n`)
    expect(mergeManagedBlock(once, 'C')).toBe(`${user}\`\`\`\n\n${S}\nC\n${E}\n`)
  })
})

describe('writeManaged', () => {
  let cwd: string
  beforeEach(async () => { cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-block-')) })
  afterEach(async () => { await fs.remove(cwd) })

  it('garde le texte de l’utilisateur et sauvegarde l’ancienne version', async () => {
    await fs.writeFile(path.join(cwd, 'CLAUDE.md'), 'MES REGLES\n')
    const res = await writeManaged(cwd, 'CLAUDE.md', 'B')
    expect(await fs.readFile(path.join(cwd, 'CLAUDE.md'), 'utf-8')).toBe(`MES REGLES\n\n${S}\nB\n${E}\n`)
    expect(await fs.readFile(path.join(cwd, res.backup!), 'utf-8')).toBe('MES REGLES\n')
  })

  it.each([
    ['cp1252', Buffer.from('Règles à garder\n', 'latin1')],
    ['UTF-16LE', Buffer.from('\uFEFFRègles à garder\r\n', 'utf16le')],
    ['UTF-16LE sans BOM', Buffer.from('abc\r\n', 'utf16le')],
    ['UTF-16BE', Buffer.from('\uFEFFabc\n', 'utf16le').swap16()],
  ])('fichier %s : laissé intact, avec la raison', async (_name, bytes) => {
    await fs.writeFile(path.join(cwd, 'CLAUDE.md'), bytes)
    const res = await writeManaged(cwd, 'CLAUDE.md', 'B')
    expect(res.written).toBe(false)
    expect(res.reason).toContain('UTF-8')
    expect(await fs.readFile(path.join(cwd, 'CLAUDE.md'))).toEqual(bytes)
  })

  it('garde le BOM UTF-8', async () => {
    await fs.writeFile(path.join(cwd, 'CLAUDE.md'), '\uFEFFà moi\n')
    await writeManaged(cwd, 'CLAUDE.md', 'B')
    expect(await fs.readFile(path.join(cwd, 'CLAUDE.md'), 'utf-8')).toBe(`\uFEFFà moi\n\n${S}\nB\n${E}\n`)
  })

  it('crée le fichier et son dossier', async () => {
    const res = await writeManaged(cwd, '.github/copilot-instructions.md', 'B')
    expect(res.backup).toBeNull()
    expect(await fs.readFile(path.join(cwd, '.github', 'copilot-instructions.md'), 'utf-8')).toBe(`${S}\nB\n${E}\n`)
  })
})
