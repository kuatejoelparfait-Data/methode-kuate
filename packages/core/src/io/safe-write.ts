import path from 'node:path'
import { lstatSync, realpathSync } from 'node:fs'
import fs from 'fs-extra'
import { backupFile } from '../cycle/index.js'
import { writeManaged } from './managed-block.js'

/** Dossiers que l'IA ne doit jamais modifier. */
const PROTECTED_DIRS = new Set(['.git', '.kuate', '.claude'])

/** Fichiers d'instructions partagés avec l'utilisateur : seul le bloc KUATE y est écrit. */
const SHARED_FILES = new Set(['claude.md', 'agents.md', '.github/copilot-instructions.md', '.cursorrules'])

/** Noms de périphériques Windows, réservés avec ou sans extension. */
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(\..*)?$/i
/** Caractères interdits dans un nom de fichier Windows. */
const FORBIDDEN_CHARS = /[\x00-\x1f<>"|?*]/

/** Nom que Windows refuse ou transforme en silence. */
function invalidName(segment: string): boolean {
  return /[. ]$/.test(segment) || RESERVED_NAME.test(segment) || FORBIDDEN_CHARS.test(segment)
}

export interface WriteResult {
  path: string
  written: boolean
  backup: string | null
  /** Message à montrer quand `written` est faux. */
  reason?: string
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
 * absolu, hors du projet, dans un dossier protégé ou avec un nom invalide sous Windows.
 */
export function resolveSafePath(cwd: string, rel: string): string | null {
  const unix = rel.replace(/\\/g, '/')
  // ':' couvre les lecteurs Windows et les flux NTFS.
  if (unix.startsWith('/') || unix.includes(':')) return null
  const segments = unix.split('/').filter(s => s !== '' && s !== '.')
  if (segments.length === 0 || !allowedSegments(segments) || segments.some(invalidName)) return null
  return realTargetAllowed(cwd, segments) ? segments.join('/') : null
}

/**
 * Écrit un contenu produit par KUATE, après sauvegarde de l'ancienne version.
 * Aucun contrôle du chemin : ne jamais passer un chemin venant de l'IA (utiliser `writeProposed`).
 */
export async function writeOwned(cwd: string, rel: string, content: string): Promise<WriteResult> {
  const abs = path.join(cwd, rel)
  const unchanged = fs.existsSync(abs) && (await fs.readFile(abs, 'utf-8')) === content
  if (unchanged) return { path: rel, written: true, backup: null }
  const backup = await backupFile(cwd, rel)
  await fs.outputFile(abs, content, 'utf-8')
  return { path: rel, written: true, backup }
}

/**
 * Écrit un contenu proposé par l'IA ; `written: false` si le chemin est refusé. Dans un fichier
 * d'instructions partagé, il va dans le bloc KUATE au lieu de remplacer le fichier.
 */
export async function writeProposed(cwd: string, rel: string, content: string): Promise<WriteResult> {
  const safe = resolveSafePath(cwd, rel)
  if (safe === null) return { path: rel, written: false, backup: null }
  const write = SHARED_FILES.has(safe.toLowerCase()) ? writeManaged : writeOwned
  return write(cwd, safe, content)
}
