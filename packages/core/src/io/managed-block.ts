import path from 'node:path'
import fs from 'fs-extra'
import { writeOwned } from './safe-write.js'
import type { WriteResult } from './safe-write.js'

const START = '<!-- kuate:start -->'
const END = '<!-- kuate:end -->'

/** Un marqueur ne compte que seul sur sa ligne : le citer dans une phrase ne crée pas de bloc. */
function isMarker(line: string, marker: string): boolean {
  return line.replace(/^\uFEFF/, '').trimEnd() === marker
}

/** Première paire complète début/fin ; le début retenu est le plus proche de la fin. */
function findBlock(lines: string[]): [number, number] | null {
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    if (isMarker(lines[i], START)) start = i
    else if (start >= 0 && isMarker(lines[i], END)) return [start, i]
  }
  return null
}

/**
 * Place `body` entre les marqueurs KUATE sans toucher au reste du fichier :
 * le bloc existant est remplacé, sinon il est ajouté à la fin.
 */
export function mergeManagedBlock(existing: string | undefined, body: string): string {
  const eol = existing?.includes('\r\n') ? '\r\n' : '\n'
  // Un marqueur venu du contenu généré fausserait l'export suivant.
  const content = body
    .split(/\r?\n/)
    .filter(line => !isMarker(line, START) && !isMarker(line, END))
    .join(eol)
    .replace(/[\r\n]+$/, '')
  const block = [START, content, END]
  if (!existing) return block.join(eol) + eol

  const lines = existing.split('\n')
  const found = findBlock(lines)
  if (found) {
    const [start, end] = found
    const before = lines.slice(0, start).map(line => line + '\n').join('')
    const bom = lines[start].startsWith('\uFEFF') ? '\uFEFF' : ''
    const after = lines.slice(end + 1)
    const tail = after.length > 0 ? eol + after.join('\n') : ''
    return before + bom + block.join(eol) + tail
  }

  const gap = existing.endsWith('\n') ? eol : eol + eol
  return existing + gap + block.join(eol) + eol
}

/**
 * Met à jour le bloc KUATE d'un fichier partagé avec l'utilisateur (CLAUDE.md, AGENTS.md…).
 * Même règle que `writeOwned` : ne jamais passer un chemin venant de l'IA.
 */
export async function writeManaged(cwd: string, rel: string, body: string): Promise<WriteResult> {
  const abs = path.join(cwd, rel)
  const existing = (await fs.pathExists(abs)) ? await fs.readFile(abs, 'utf-8') : undefined
  return writeOwned(cwd, rel, mergeManagedBlock(existing, body))
}
