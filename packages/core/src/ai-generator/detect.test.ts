import { describe, it, expect } from 'vitest'
import { detectFilesInOutput, detectFilesWithWarnings } from './runner.js'
import { extractDocFiles, parseFences } from '../spec/extract.js'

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

  it('des backticks en ligne en début de phrase n’ouvrent pas de bloc', () => {
    const out = detectFilesInOutput('```npm i``` installe.\n\n```ts\n// src/a.ts\nx\n```')
    expect(out).toEqual([{ filename: 'src/a.ts', content: 'x', language: 'ts' }])
  })

  it('un bloc indenté sous une liste est lu et désindenté, le YAML survit', () => {
    const src = '1. Ajoutez :\n\n      ```yaml\n      # ci.yml\n      on:\n        push:\n          branches: [main]\n      ```'
    expect(detectFilesInOutput(src)[0]).toEqual({ filename: 'ci.yml', content: 'on:\n  push:\n    branches: [main]', language: 'yaml' })
    expect(extractDocFiles(src).files[0].content).toBe('on:\n  push:\n    branches: [main]\n')
    expect(parseFences('    ```\n  a\n      b\n    ```').fences[0].body).toEqual(['a', '  b'])
  })

  it('signale un bloc non refermé', () => {
    const r = detectFilesWithWarnings('```ts\n// a.ts\nx\n```\n```ts\n// b.ts\ny')
    expect(r.files.map(f => f.filename)).toEqual(['a.ts'])
    expect(r.warnings).toHaveLength(1)
  })

  it('le commentaire en 2e ligne l’emporte sur le titre', () => {
    const out = detectFilesInOutput('### Utilise config.json\n```tsx\n"use client"\n// src/b.tsx\nx\n```')
    expect(out.map(f => f.filename)).toEqual(['src/b.tsx'])
  })

  it('un bloc shell ne remplace pas un fichier du projet', () => {
    for (const lang of ['bash', 'sh', 'shell', 'powershell', 'ps1', 'console', 'cmd']) {
      expect(detectFilesInOutput(`### package.json\n\`\`\`${lang}\nnpm i\n\`\`\``)).toEqual([])
      expect(detectFilesInOutput(`\`\`\`${lang}\ncd x\n# src/a.ts\n\`\`\``)).toEqual([])
    }
  })

  it('un bloc shell accepte un chemin en 1re ligne ou un script de même type', () => {
    const name = (s: string) => detectFilesInOutput(s)[0]?.filename
    expect(name('```bash\n# .env.example\nA=1\n```')).toBe('.env.example')
    expect(name('### scripts/run.sh\n```bash\nnpm i\n```')).toBe('scripts/run.sh')
    expect(name('```bash\n#!/bin/bash\n# scripts/run.sh\nnpm i\n```')).toBe('scripts/run.sh')
    expect(name('**run.ps1**\n```powershell\nls\n```')).toBe('run.ps1')
    expect(name('**run.cmd**\n```cmd\ndir\n```')).toBe('run.cmd')
    expect(name('**run.sh**\n```powershell\nls\n```')).toBeUndefined()
  })

  it('l’extension commence par une lettre', () => {
    expect(detectFilesInOutput('## Version 2.0\n```ts\nx\n```')).toEqual([])
    expect(detectFilesInOutput('```ts\n// 2.0\nx\n```')).toEqual([])
    expect(extractDocFiles('```md\n# 2.0\nx\n```').files).toEqual([])
  })
})

describe('détection : clôtures imbriquées et titres Markdown', () => {
  const names = (text: string) => detectFilesWithWarnings(text).files.map(f => f.filename)

  it('un README à clôtures imbriquées ne corrompt pas le fichier suivant', () => {
    const { files, warnings } = detectFilesWithWarnings([
      '```markdown', '// README.md', '# Demo', '```bash', 'npm i', '```', '```', '',
      '```ts', '// src/a.ts', 'export const a = 1', '```',
    ].join('\n'))
    expect(files.every(f => !f.content.includes('```ts'))).toBe(true)
    expect(warnings.join('\n')).toContain('5 backticks')
    expect(warnings.join('\n')).not.toContain('non refermé')
  })

  it.each(['# Next.js', '# Node.js'])("le titre « %s » d'un bloc Markdown n'est pas un chemin", heading => {
    expect(names(`\`\`\`\`\`markdown\n${heading}\n\ntexte\n\`\`\`\`\``)).toEqual([])
    expect(names(`### docs/guide.md\n\`\`\`\`\`md\n${heading}\n\ntexte\n\`\`\`\`\``)).toEqual(['docs/guide.md'])
    expect(names(`\`\`\`\`\`markdown\n\n${heading}\ntexte\n\`\`\`\`\``)).toEqual([])
  })

  it('« # chemin » reste un chemin avec un « / », une extension de document ou hors Markdown', () => {
    expect(names('```markdown\n# docs/a.md\nx\n```')).toEqual(['docs/a.md'])
    expect(names('```md\n# README.md\nx\n```')).toEqual(['README.md'])
    expect(names('```python\n# main.py\nx = 1\n```')).toEqual(['main.py'])
  })
})
