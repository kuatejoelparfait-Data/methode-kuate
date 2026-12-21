import { describe, it, expect } from 'vitest'
import { detectFilesInOutput } from './runner.js'

const F = '`'.repeat(5)

describe('detectFilesInOutput', () => {
  it('un bloc interne ne coupe pas le document', () => {
    const [f] = detectFilesInOutput(`${F}md\n// docs/a.md\n# A\n\`\`\`\nsrc/\n\`\`\`\n## Fin\n${F}`)
    expect(f.filename).toBe('docs/a.md')
    expect(f.content).toContain('## Fin')
  })

  it('chemin en titre avant le bloc', () =>
    expect(detectFilesInOutput('### src/a.ts\n```ts\nx\n```')[0].filename).toBe('src/a.ts'))

  it('chemin en gras ou après un libellé avant le bloc', () => {
    expect(detectFilesInOutput('**src/a.ts**\n\n```ts\nx\n```')[0].filename).toBe('src/a.ts')
    expect(detectFilesInOutput('Fichier : `src/a.ts`\n```ts\nx\n```')[0].filename).toBe('src/a.ts')
  })

  it('une phrase qui cite un fichier ne désigne pas le bloc', () =>
    expect(detectFilesInOutput('Ensuite, modifiez package.json\n```bash\nnpm i\n```')).toEqual([]))

  it('chemin en 2e ligne : les lignes précédentes sont gardées', () => {
    const [f] = detectFilesInOutput('```ts\n"use client"\n// src/b.tsx\nx\n```')
    expect(f).toEqual({ filename: 'src/b.tsx', content: '"use client"\nx', language: 'ts' })
  })

  it('le commentaire de 1ère ligne l’emporte sur un titre antérieur', () => {
    const out = detectFilesInOutput('### a.json\n```bash\nnpm i\n```\n```json\n// a.json\n{}\n```')
    expect(out).toEqual([{ filename: 'a.json', content: '{}', language: 'json' }])
  })

  it('bloc non refermé : rien', () => expect(detectFilesInOutput('```ts\n// src/a.ts\nx')).toEqual([]))
})
