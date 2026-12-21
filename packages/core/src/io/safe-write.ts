import path from 'node:path'
import { lstatSync, realpathSync } from 'node:fs'
import fs from 'fs-extra'
import { backupFile } from '../cycle/index.js'

/** Dossiers que l'IA ne doit jamais modifier. */
const PROTECTED_DIRS = new Set(['.git', '.kuate', '.claude'])

export interface WriteResult {
  path: string
  written: boolean
  backup: string | null
}

/** Ni remontée (`..`) ni dossier protégé. Windows ignore la casse, les points et les espaces finaux. */
function allowedSegments(segments: string[]): boolean {
  return segments.every(s => {
    const name = s.replace(/[. ]+$/, '').toLowerCase()
    return name !== '' && !PROTECTED_DIRS.has(name)
  })
}

/** Vérifie la cible réelle : liens symboliques, jonctions et noms courts Windows. */
function realTargetAllowed(cwd: string, segments: string[]): boolean {
  for (let i = segments.length; i > 0; i--) {
    const existing = path.join(cwd, ...segments.slice(0, i))
    try {
      lstatSync(existing)
    } catch {
      continue
    }
    try {
      const inside = path.relative(realpathSync.native(cwd), realpathSync.native(existing))
      return inside === '' || (!path.isAbsolute(inside) && allowedSegments(inside.split(path.sep)))
    } catch {
      return false // lien cassé : la destination est inconnue
    }
  }
  return true
}

/**
 * Chemin relatif au projet, normalisé avec '/', ou null s'il est refusé :
 * absolu, hors du projet ou dans un dossier protégé.
 */
export function resolveSafePath(cwd: string, rel: string): string | null {
  const unix = rel.replace(/\\/g, '/')
  // ':' couvre les lecteurs Windows et les flux NTFS.
  if (unix.startsWith('/') || unix.includes(':')) return null
  const segments = unix.split('/').filter(s => s !== '' && s !== '.')
  if (segments.length === 0 || !allowedSegments(segments)) return null
  return realTargetAllowed(cwd, segments) ? segments.join('/') : null
}

/** Écrit un contenu produit par KUATE, après sauvegarde de l'ancienne version. */
export async function writeOwned(cwd: string, rel: string, content: string): Promise<WriteResult> {
  const abs = path.join(cwd, rel)
  const unchanged = fs.existsSync(abs) && (await fs.readFile(abs, 'utf-8')) === content
  if (unchanged) return { path: rel, written: true, backup: null }
  const backup = await backupFile(cwd, rel)
  await fs.outputFile(abs, content, 'utf-8')
  return { path: rel, written: true, backup }
}

/** Écrit un contenu proposé par l'IA ; `written: false` si le chemin est refusé. */
export async function writeProposed(cwd: string, rel: string, content: string): Promise<WriteResult> {
  const safe = resolveSafePath(cwd, rel)
  if (safe === null) return { path: rel, written: false, backup: null }
  return writeOwned(cwd, safe, content)
}
