import { describe, it, expect } from 'vitest'
import { parseSpecs } from './parse.js'
import { analyzeSpecs } from './analyze.js'
import { completeFiles } from './fixtures.js'
import { ensureConstitutionFlags } from './outputs.js'
import { buildStoryFiles } from './stories.js'

const g1 = (line: string) => {
  const f = completeFiles()
  return analyzeSpecs({ ...f, specs: `${f.specs}\n${line}` }).issues.filter(i => i.rule === 'G1')
}
const task = (body: string) => parseSpecs({ backlog: `### T-001 — x\n${body}`, contracts: {} }).tasks[0]
const flags = (constitution: string) => parseSpecs({ constitution, contracts: {} }).flags

describe('G1 — vocabulaire TODO et textes provisoires', () => {
  it.each([
    'L’application gère une liste TODO.',
    'Statuts possibles : TODO, DOING, DONE',
    '- Statut initial : TODO',
  ])('accepte %s', l => expect(g1(l)).toEqual([]))

  it.each(['TODO', '- TBD', '???', 'TODO: préciser', 'Base : TBD', 'Base : ???', 'Base : à définir'])(
    'refuse %s',
    l => expect(g1(l)).toHaveLength(1),
  )

  it.each(['- [ ] TODO', '**TODO** : préciser', '**TODO**: préciser', '1. TODO'])('refuse aussi %s', l => expect(g1(l)).toHaveLength(1))
})

describe('G1 — resserrement', () => {
  it.each(['TODO list application', '## TODO list', 'TODO / DOING / DONE'])('accepte %s', l => expect(g1(l)).toEqual([]))

  it.each([
    'Base:TBD',
    'Base :TBD',
    '**Base:** à définir',
    'Base : **à définir**',
    '| à définir |',
    '**à définir**',
    '- [ ] à définir',
  ])('refuse %s', l => expect(g1(l)).toHaveLength(1))
})

describe('liste Files — seuls les chemins', () => {
  const files = (body: string) => task(`Files:\n${body}`).files

  it.each(['- Note : x', '- **Note:** y', '- Couvre les cas'])('%s n\'est pas un fichier et ne coupe pas la liste', l => {
    expect(files(`- a.ts\n${l}\n- b.ts`)).toEqual(['a.ts', 'b.ts'])
  })

  it.each([
    ['- Dockerfile: multi-stage', 'Dockerfile'],
    ['- Makefile : cibles', 'Makefile'],
    ['- Nouveau: src/a.ts', 'src/a.ts'],
    ['- Tests: b.test.ts', 'b.test.ts'],
    ['- **Nouveau :** `src/a.ts`', 'src/a.ts'],
    ['- src/My Folder/a.ts', 'src/My Folder/a.ts'],
    ['- docs/Mon Guide.md', 'docs/Mon Guide.md'],
    ['- src/My Folder/a.ts à créer', 'src/My Folder/a.ts'],
    ['- Créer src/a.ts', 'src/a.ts'],
    ['- Créer `src/a.ts`', 'src/a.ts'],
    ['- Gemfile', 'Gemfile'],
    ['- Jenkinsfile', 'Jenkinsfile'],
    ['- CODEOWNERS', 'CODEOWNERS'],
  ])('%s est lu sans perdre la suite', (l, path) => {
    expect(files(`${l}\n- src/z.ts`)).toEqual([path, 'src/z.ts'])
  })

  it('un champ connu en puce termine toujours la liste', () => {
    expect(files('- a.ts\n- Done when: src/b.test.ts passe')).toEqual(['a.ts'])
  })

  it('saute les lignes vides avant la première puce', () => {
    expect(files('\n\n- a.ts')).toEqual(['a.ts'])
  })

  it('accepte les puces numérotées, le gras, les backticks et les cases à cocher', () => {
    expect(files('1. a.ts\n2) **src/b.ts**\n- [ ] `src/c.ts`\n- [x] __init__.py')).toEqual(['a.ts', 'src/b.ts', 'src/c.ts', '__init__.py'])
  })

  it('une description après le chemin n\'ajoute pas de fichier', () => {
    expect(files('- a.ts — entrée, sortie')).toEqual(['a.ts'])
  })

  it('plusieurs chemins sur une puce restent lus', () => {
    expect(files('- a.ts, src/b.ts')).toEqual(['a.ts', 'src/b.ts'])
    expect(files('- a.ts, b.ts — les deux')).toEqual(['a.ts', 'b.ts'])
  })
})

describe('titre anglais dans les fiches de tâche', () => {
  it('Environment variables est recopié', () => {
    const f = completeFiles()
    const architecture = (f.architecture as string).replace("## Variables d'environnement", '## Environment variables')
    expect(buildStoryFiles({ ...f, architecture })['T-001.md']).toContain('DATABASE_URL')
  })
})

describe('ensureConstitutionFlags — lignes anglaises', () => {
  it('remplace les lignes anglaises, sans doublon contradictoire', () => {
    const out = ensureConstitutionFlags('- Persistent data: yes\n- **Exposed API:** yes\n- Données persistantes : oui', { hasData: false, hasApi: false })
    expect(out).not.toMatch(/persistent data|exposed api/i)
    expect(out.match(/Données persistantes/g)).toHaveLength(1)
    expect(out.match(/API exposée/g)).toHaveLength(1)
    expect(flags(out)).toEqual({ hasData: false, hasApi: false })
  })
})

describe('ensureConstitutionFlags — prose conservée', () => {
  it.each([
    '- Sauvegarde des données persistantes : chaque nuit',
    '- Données persistantes : chiffrées au repos',
    '- Toute API exposée : authentifiée',
    '- Backup of persistent data: no downtime allowed',
  ])('garde « %s »', prose => {
    const out = ensureConstitutionFlags(`- Données persistantes : oui\n- API exposée : oui\n${prose}`, { hasData: false, hasApi: false })
    expect(out).toContain(prose)
    expect(flags(out)).toEqual({ hasData: false, hasApi: false })
  })

  it('remplace une ligne de drapeau suivie d\'une précision', () => {
    const out = ensureConstitutionFlags('- Données persistantes : oui (PostgreSQL)\n- API exposée : non.', { hasData: false, hasApi: true })
    expect(flags(out)).toEqual({ hasData: false, hasApi: true })
    expect(out).not.toContain('PostgreSQL')
  })
})

describe('champs de tâche — formats tolérés', () => {
  it.each(['**Covers:** US-001', '- Covers: US-001', '**Covers**: US-001', '- **Covers:** US-001'])('lit %s', l => {
    expect(task(l).covers).toEqual(['US-001'])
  })

  it('lit **Done when**: ok', () => {
    expect(task('**Done when**: ok').doneWhen).toBe('ok')
  })

  it('lit Files en liste, arrêtée à la première ligne qui n\'est pas une puce', () => {
    const t = task('Files:\n- src/a.ts\n- `src/b.ts`\nNote libre\n- src/c.ts')
    expect(t.files).toEqual(['src/a.ts', 'src/b.ts'])
  })

  it('la liste Files ne mange pas les champs écrits en puces', () => {
    const t = task('- Files:\n  - src/a.ts\n- Done when: ok')
    expect(t.files).toEqual(['src/a.ts'])
    expect(t.doneWhen).toBe('ok')
  })
})

describe('formulations anglaises', () => {
  it('les sections anglaises satisfont G7', () => {
    const f = completeFiles()
    const architecture = (f.architecture as string)
      .replace('## Structure des dossiers', '## Folder structure')
      .replace("## Variables d'environnement", '## Environment variables')
      .replace('## Décisions', '## Decisions')
    expect(analyzeSpecs({ ...f, architecture }).issues.filter(i => i.rule === 'G7')).toEqual([])
  })

  it('lit Persistent data et Exposed API', () => {
    expect(flags('- Persistent data: yes\n- Exposed API: yes')).toEqual({ hasData: true, hasApi: true })
    expect(flags('- Persistent data: no\n- Exposed API: no')).toEqual({ hasData: false, hasApi: false })
  })

  it('la ligne française fixée par l\'utilisateur l\'emporte sur une ligne anglaise', () => {
    const out = ensureConstitutionFlags('- Persistent data: yes\n- Exposed API: yes', { hasData: false, hasApi: false })
    expect(flags(out)).toEqual({ hasData: false, hasApi: false })
  })
})
