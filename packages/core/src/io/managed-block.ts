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

/** Clôture de code restée ouverte après cette ligne (``` ou ~~~), ou null. */
function fenceAfter(line: string, open: string | null): string | null {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.replace(/^\uFEFF/, '').trimEnd())
  if (!match) return open
  const [, fence, rest] = match
  if (open === null) return fence[0] === '`' && rest.includes('`') ? null : fence
  // Fermeture : même caractère, au moins aussi long, rien derrière.
  return fence[0] === open[0] && fence.length >= open.length && rest === '' ? null : open
}

/**
 * Cherche le premier bloc KUATE hors des exemples de code. Les clôtures ne sont pas suivies
 * à l'intérieur du bloc : une clôture non fermée du contenu généré ne masque pas la fin.
 * `openFence` : clôture de l'utilisateur jamais fermée, quand aucun bloc n'est trouvé.
 */
function findBlock(lines: string[]): { block: [number, number] | null; openFence: string | null } {
  let openFence: string | null = null
  for (let i = 0; i < lines.length; i++) {
    if (openFence === null && isMarker(lines[i], START)) {
      // Le contenu généré n'a aucun marqueur : un autre début avant la fin rend celui-ci orphelin.
      const next = lines.findIndex((line, j) => j > i && (isMarker(line, START) || isMarker(line, END)))
      if (next >= 0 && isMarker(lines[next], END)) return { block: [i, next], openFence: null }
    }
    openFence = fenceAfter(lines[i], openFence)
  }
  return { block: null, openFence }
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
  const { block: found, openFence } = findBlock(lines)
  if (found) {
    const [start, end] = found
    const before = lines.slice(0, start).map(line => line + '\n').join('')
    const bom = lines[start].startsWith('\uFEFF') ? '\uFEFF' : ''
    const after = lines.slice(end + 1)
    const tail = after.length > 0 ? eol + after.join('\n') : ''
    return before + bom + block.join(eol) + tail
  }

  const newline = existing.endsWith('\n') ? '' : eol
  // Sans cette fermeture, le bloc ajouté resterait dans l'exemple et serait répété à chaque export.
  const close = openFence ? openFence + eol : ''
  return existing + newline + close + eol + block.join(eol) + eol
}

/** Texte UTF-8 exact (BOM compris), ou null : le réécrire en UTF-8 abîmerait le fichier. */
function decodeUtf8(bytes: Uint8Array): string | null {
  // Un octet nul trahit de l'UTF-16, avec ou sans BOM, même s'il passe pour de l'UTF-8.
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

/**
 * Met à jour le bloc KUATE d'un fichier partagé avec l'utilisateur (CLAUDE.md, AGENTS.md…).
 * `written: false` avec `reason` si le fichier n'est pas en UTF-8 : il reste intact.
 * Même règle que `writeOwned` : ne jamais passer un chemin venant de l'IA.
 */
export async function writeManaged(cwd: string, rel: string, body: string): Promise<WriteResult> {
  const abs = path.join(cwd, rel)
  let existing: string | undefined
  if (await fs.pathExists(abs)) {
    const text = decodeUtf8(await fs.readFile(abs))
    if (text === null) {
      const reason = `${rel} n'est pas en UTF-8 (UTF-16 ou ANSI) : fichier laissé intact. Enregistrez-le en UTF-8 puis relancez.`
      return { path: rel, written: false, backup: null, reason }
    }
    existing = text
  }
  return writeOwned(cwd, rel, mergeManagedBlock(existing, body))
}
