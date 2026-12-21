import path from 'node:path'
import fs from 'fs-extra'
import chalk from 'chalk'
import {
  detectFilesWithWarnings,
  resolveSafePath,
  writeProposed,
  saveSnapshot,
  changedUpstream,
  IncompleteResponseError,
  PHASE_DOCS,
} from '@methode-kuate/core'
import type { DetectedFile, SpecFiles, SpecPhase } from '@methode-kuate/core'

/** Message d'échec d'un appel IA : ne pas annoncer « rien n'a été écrit » si des fichiers l'ont déjà été. */
export function failureMessage(err: unknown, written: string[], state = 'non revus'): string {
  const { message } = err as Error
  if (written.length === 0) return message
  const reason = err instanceof IncompleteResponseError ? err.reason : message
  return `${reason} — fichiers déjà écrits, ${state} : ${[...new Set(written)].join(', ')}`
}

/** Fichiers détectés dans une réponse de l'IA, en signalant une réponse tronquée. */
export function detectReported(content: string): DetectedFile[] {
  const { files, warnings } = detectFilesWithWarnings(content)
  for (const w of warnings) {
    const cut = w.startsWith('Bloc de code non refermé') ? "La réponse de l'IA semble tronquée. " : ''
    console.log(chalk.yellow(`  ⚠ ${cut}${w}`))
  }
  return files
}

/** Fichiers proposés qui remplaceraient un fichier du projet (les chemins refusés sont ignorés). */
export function existingTargets<T extends { filename: string }>(cwd: string, files: T[]): T[] {
  return files.filter(f => {
    const safe = resolveSafePath(cwd, f.filename)
    return safe !== null && fs.existsSync(path.join(cwd, safe))
  })
}

/**
 * Écrit les fichiers proposés par l'IA, en signalant chaque refus ou erreur.
 * Renvoie les chemins écrits.
 */
export async function saveProposed(cwd: string, files: { filename: string; content: string }[]): Promise<string[]> {
  const saved: string[] = []
  for (const f of files) {
    try {
      const res = await writeProposed(cwd, f.filename, f.content)
      if (!res.written) {
        console.log(`    ${chalk.yellow(res.reason ?? `refusé (hors du projet ou dossier protégé) : ${f.filename}`)}`)
        continue
      }
      saved.push(res.path)
      console.log(`    ${chalk.green('✓')} ${res.path}${res.backup ? chalk.dim(`  (ancienne version : ${res.backup})`) : ''}`)
    } catch (err) {
      console.log(`    ${chalk.red(`erreur d'écriture : ${f.filename} (${(err as Error).message})`)}`)
    }
  }
  return saved
}

/**
 * Après une commande autre que `kuate spec` : pour un document de phase K, U ou A écrit depuis une réponse
 * complète, enregistre `seen`, les documents amont présents avant l'appel (l'agent ne les a pas forcément lus).
 * Une phase dont l'instantané signale des changements les garde, sauf si elle est dans `regenerated` :
 * son propre document a été régénéré volontairement.
 */
export async function recordSnapshots(
  cwd: string,
  saved: string[],
  answer: string,
  seen: SpecFiles,
  regenerated: SpecPhase[] = [],
): Promise<void> {
  if (detectFilesWithWarnings(answer).warnings.length > 0) return
  for (const phase of ['K', 'U', 'A'] as const) {
    if (!saved.includes(PHASE_DOCS[phase])) continue
    if (!regenerated.includes(phase) && (await changedUpstream(cwd, phase))?.length) continue
    await saveSnapshot(cwd, phase, seen)
  }
}
