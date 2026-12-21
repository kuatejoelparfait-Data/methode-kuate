import { describe, it, expect } from 'vitest'
import { parseSpecs } from './parse.js'
import { analyzeSpecs } from './analyze.js'
import { completeFiles } from './fixtures.js'
import { ensureConstitutionFlags } from './outputs.js'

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

  it.each(['- [ ] TODO', '**TODO** : préciser', '1. TODO préciser'])('refuse aussi %s', l => expect(g1(l)).toHaveLength(1))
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
