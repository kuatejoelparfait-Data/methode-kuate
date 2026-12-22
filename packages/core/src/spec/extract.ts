export interface ExtractedFile {
  filename: string
  content: string
}

// Première ligne d'un bloc : chemin du fichier en commentaire (// docs/x.md, # docs/x.md, <!-- docs/x.md -->).
const PATH_COMMENT = /^\s*(?:\/\/|#|<!--|\/\*)\s*([A-Za-z0-9_./-]+\.[A-Za-z][A-Za-z0-9]*)\s*(?:-->|\*\/)?\s*$/
// Indentation libre (blocs sous une liste) ; comme en CommonMark, l'info d'une clôture ``` n'a pas de backtick.
const OPEN_FENCE = /^([ \t]*)(?:(`{3,})([^`]*)|(~{3,})(.*))$/

/** Ligne de clôture, et ligne qui ouvre un bloc avec un langage. */
export const FENCE_LINE = /^\s*(?:`{3,}|~{3,})/
const OPENING_LINE = /^\s*(?:`{3,}|~{3,})\s*[\w-]/

export const NESTED_WARNING =
  'Blocs de code imbriqués avec des clôtures de même longueur : un fichier a été perdu ou coupé. Entourez les documents Markdown de 5 backticks.'

/**
 * Bloc sans langage qui contient « ```lang » puis un chemin : sa clôture ouvrante est en réalité
 * la fermeture d'un document dont un bloc intérieur a refermé la clôture trop tôt.
 */
export function isStrayBlock({ info, body }: Fence, pathLine: RegExp): boolean {
  return info === '' && body.some((line, i) => i > 0 && OPENING_LINE.test(body[i - 1]) && pathLine.test(line))
}

export interface Fence {
  info: string
  body: string[]
  /** Dernière ligne non vide entre le bloc précédent et la clôture ouvrante. */
  before: string
}

/**
 * Découpe une réponse en blocs de code selon les règles CommonMark : une clôture n'est refermée
 * que par une clôture de même caractère et d'au moins la même longueur. Un document qui contient des
 * blocs de code (arborescence, JSON, SQL) doit donc être entouré d'une clôture plus longue (5 backticks).
 * Un bloc non refermé est signalé et ignoré.
 */
export function parseFences(content: string): { fences: Fence[]; warnings: string[] } {
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  const fences: Fence[] = []
  const warnings: string[] = []
  let before = ''

  let i = 0
  while (i < lines.length) {
    const open = OPEN_FENCE.exec(lines[i])
    if (!open) {
      if (lines[i].trim()) before = lines[i].trim()
      i++
      continue
    }
    const marker = open[2] ?? open[4]
    const char = marker[0]
    const length = marker.length
    const indent = new RegExp(`^[ \\t]{0,${open[1].length}}`)

    const body: string[] = []
    let j = i + 1
    let closed = false
    for (; j < lines.length; j++) {
      const t = lines[j].trim()
      if (t.length >= length && t === char.repeat(t.length)) { closed = true; break }
      body.push(lines[j].replace(indent, ''))
    }
    if (!closed) {
      warnings.push(`Bloc de code non refermé à partir de la ligne ${i + 1} : ignoré.`)
      break
    }

    fences.push({ info: (open[3] ?? open[5]).trim(), body, before })
    before = ''
    i = j + 1
  }
  return { fences, warnings }
}

/** Extrait les fichiers dont le chemin est en première ligne du bloc. Les autres blocs sont ignorés. */
export function extractDocFiles(content: string): { files: ExtractedFile[]; warnings: string[] } {
  const { fences, warnings } = parseFences(content)
  const files: ExtractedFile[] = []
  for (const fence of fences) {
    const { body } = fence
    if (isStrayBlock(fence, PATH_COMMENT) && !warnings.includes(NESTED_WARNING)) warnings.push(NESTED_WARNING)
    const path = PATH_COMMENT.exec(body[0] ?? '')
    if (path) {
      files.push({ filename: path[1], content: `${body.slice(1).join('\n').replace(/^\n+/, '').replace(/\s+$/, '')}\n` })
    }
  }
  return { files, warnings }
}
