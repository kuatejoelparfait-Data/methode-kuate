import type { SpecFiles, SpecModel, SpecTask } from './types.js'

function lf(text: string | undefined): string {
  return (text ?? '').replace(/\r\n?/g, '\n')
}

/** Retire les blocs de code ``` (les exemples de format n'ont pas valeur de spec). */
export function stripCodeFences(text: string): string {
  return lf(text).replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '')
}

/** `us-1` devient `US-001` ; les identifiants de plus de 3 chiffres ne sont jamais tronqués. */
export function normalizeId(raw: string): string {
  const m = /^([A-Za-z]+)-(\d+)$/.exec(raw.trim())
  if (!m) return raw.trim().toUpperCase()
  return `${m[1].toUpperCase()}-${m[2].padStart(3, '0')}`
}

const TITLE_SEP = '[—–:-]'

/** Titres anglais acceptés à la place des titres français d'architecture. */
export const SECTION_ALIASES: Record<string, string> = {
  'Structure des dossiers': 'Folder structure',
  "Variables d'environnement": 'Environment variables',
  'Décisions': 'Decisions',
}

/** Début d'une ligne de champ : `Nom:`, `- Nom:`, `**Nom:**` ou `**Nom**:`. */
const fieldHead = (name: string): string =>
  `^[ \\t]*(?:[-*+][ \\t]+)?(?:\\*\\*|__)?${name}(?:\\*\\*|__)?[ \\t]*:(?:(?:\\*\\*|__)(?=\\s|$))?[ \\t]*`

const ANY_FIELD = new RegExp(fieldHead('(?:covers|depends|files|done when)'), 'i')
const BULLET = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.*)$/
/** `Note : x`, `Nouveau: src/a.ts` : un libellé (sans point ni barre) suivi de « : ». */
const LABEL = /^([^`/\\.:]{1,40}):(?:\s+|$)/
const BARE_FILES = /^(?:Dockerfile|Makefile|Procfile|Gemfile|Jenkinsfile|CODEOWNERS|LICENSE|README)$/
const EXTENSION = /\.(?=\d*[A-Za-z])[A-Za-z0-9]{1,10}$/

/** Retire la ponctuation finale, le gras et les backticks entourant un mot. */
const unwrap = (word: string): string =>
  word.replace(/[,;:.]+$/, '').replace(/^(\*\*|__|`)(.*)\1$/, '$2').replace(/[,;:.]+$/, '')

const isPath = (word: string): boolean =>
  !/^(?:e\.g|i\.e)$/i.test(word) && (/[/\\]/.test(word) || EXTENSION.test(word) || /^\.[\w-]/.test(word) || BARE_FILES.test(word))

/**
 * Premier chemin d'un texte, en ignorant les mots qui le précèdent (« Créer src/a.ts »).
 * Un dossier avec espaces est recollé tant que la suite ressemble à un chemin (`/`, extension, majuscule).
 */
function firstPath(text: string): string | undefined {
  const quoted = [...text.matchAll(/`([^`]+)`/g)].map(m => m[1].trim()).find(isPath)
  if (quoted) return quoted
  const words = text.split(/\s+/).map(unwrap)
  const start = words.findIndex(isPath)
  if (start === -1) return undefined
  let path = words[start]
  if (/[/\\]/.test(path)) {
    for (const word of words.slice(start + 1)) {
      if (EXTENSION.test(path) || !(/[/\\]/.test(word) || EXTENSION.test(word) || /^[A-Z0-9]/.test(word))) break
      path = `${path} ${word}`
    }
  }
  return path
}

/** Chemin(s) d'une puce : la description est écartée, les virgules séparent plusieurs fichiers. */
function itemPaths(item: string): string[] {
  const plain = item.replace(/\*\*/g, '')
  const label = LABEL.exec(plain)
  // « Dockerfile : … » nomme un fichier ; « Nouveau : … » annonce un chemin.
  const text = label && !isPath(label[1].trim()) ? plain.slice(label[0].length) : plain
  const head = text.split(/\s+[—–-]\s+|\s*:\s+|\s+\(/)[0]
  return head.split(',').flatMap(part => firstPath(part) ?? [])
}

/** Valeur d'un champ sur sa ligne ; à défaut et si `list`, les puces qui suivent. */
function readField(block: string, name: string, list = false): string {
  const lines = block.split('\n')
  const head = new RegExp(fieldHead(name), 'i')
  const at = lines.findIndex(l => head.test(l))
  if (at === -1) return ''
  const inline = lines[at].replace(head, '').trim()
  if (inline || !list) return inline
  const paths: string[] = []
  let started = false
  for (const line of lines.slice(at + 1)) {
    if (!started && !line.trim()) continue
    const bullet = BULLET.exec(line)
    if (!bullet || ANY_FIELD.test(line)) break
    started = true
    const item = bullet[1].replace(/^\[[ xX]\][ \t]+/, '').trim()
    paths.push(...itemPaths(item))
  }
  return paths.join(', ')
}

function parseTasks(backlog: string): SpecTask[] {
  const text = stripCodeFences(backlog)
  const heads = [...text.matchAll(/^###\s+(t-\d+)\b(.*)$/gim)]
  return heads.map((h, i) => {
    const start = h.index as number
    const end = i + 1 < heads.length ? (heads[i + 1].index as number) : text.length
    const block = text.slice(start, end).trim()
    const rest = /^\s*(\[p\])?\s*(?:[—–:-]\s*)?(.*)$/i.exec(h[2]) as RegExpExecArray
    const ids = (value: string, pattern: string): string[] =>
      [...value.matchAll(new RegExp(pattern, 'gi'))].map(x => normalizeId(x[0]))
    return {
      id: normalizeId(h[1]),
      title: rest[2].trim(),
      parallel: !!rest[1],
      covers: ids(readField(block, 'covers'), '(?:us|ac|fr|nfr)-\\d+'),
      depends: ids(readField(block, 'depends'), 't-\\d+'),
      files: readField(block, 'files', true)
        .split(',')
        .map(f => f.trim().replace(/`/g, '').replace(/\\/g, '/'))
        .filter(Boolean),
      doneWhen: readField(block, 'done when'),
      block,
    }
  })
}

export function parseSpecs(files: SpecFiles): SpecModel {
  const specs = stripCodeFences(files.specs ?? '')

  const stories = [...specs.matchAll(new RegExp(`^###\\s+(us-\\d+)\\s*${TITLE_SEP}\\s*(.+?)\\s*$`, 'gim'))]
    .map(m => ({ id: normalizeId(m[1]), title: m[2] }))

  const criteria = [...specs.matchAll(/^\s*[-*]\s*(ac-\d+)\s*\(\s*(us-\d+)\s*\)\s*:\s*(.+?)\s*$/gim)]
    .map(m => ({ id: normalizeId(m[1]), storyId: normalizeId(m[2]), text: m[3] }))

  const requirements = [...specs.matchAll(/^\s*[-*]\s*((?:n?fr)-\d+)\s*:\s*(.+?)\s*$/gim)]
    .map(m => {
      const id = normalizeId(m[1])
      return { id, kind: id.startsWith('NFR') ? ('NFR' as const) : ('FR' as const), text: m[2] }
    })

  const archSections = [...stripCodeFences(files.architecture ?? '').matchAll(/^##\s+(?!#)(.+?)\s*$/gm)]
    .map(m => m[1])

  const constitution = lf(files.constitution)
  // La ligne française, celle qu'écrit `ensureConstitutionFlags`, l'emporte sur l'anglaise.
  const flag = (...names: string[]): boolean => {
    for (const name of names) {
      const m = new RegExp(`${name}(?:\\*\\*)?\\s*:(?:\\*\\*)?\\s*(oui|non|yes|no)\\b`, 'i').exec(constitution)
      if (m) return /^(?:oui|yes)$/i.test(m[1])
    }
    return false
  }

  return {
    stories,
    criteria,
    requirements,
    tasks: parseTasks(files.backlog ?? ''),
    archSections,
    flags: {
      hasData: flag('donn[ée]es persistantes', 'persistent data'),
      hasApi: flag('api expos[ée]e', 'exposed api'),
    },
  }
}

/** Contenu d'une section `## Titre` jusqu'à la section `## ` suivante (insensible à la casse). */
export function extractSection(text: string | undefined, heading: string): string {
  const lines = stripCodeFences(text ?? '').split('\n')
  const want = heading.trim().toLowerCase()
  const start = lines.findIndex(l => /^##\s+(?!#)/.test(l) && l.replace(/^##\s+/, '').trim().toLowerCase() === want)
  if (start === -1) return ''
  let end = lines.findIndex((l, i) => i > start && /^##\s+(?!#)/.test(l))
  if (end === -1) end = lines.length
  return lines.slice(start + 1, end).join('\n').trim()
}

/** Phrase(s) de présentation d'une story : lignes entre son titre et sa première puce ou son prochain titre. */
export function storyIntro(specs: string | undefined, storyId: string): string {
  const lines = stripCodeFences(specs ?? '').split('\n')
  const start = lines.findIndex(l => new RegExp('^###\\s+' + storyId + '\\b', 'i').test(l))
  if (start === -1) return ''
  const body: string[] = []
  for (const l of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(l) || /^\s*[-*]\s/.test(l)) break
    body.push(l)
  }
  return body.join('\n').trim()
}
