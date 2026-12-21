import chalk from 'chalk'
import { writeProposed } from '@methode-kuate/core'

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
        console.log(`    ${chalk.yellow(`refusé (hors du projet ou dossier protégé) : ${f.filename}`)}`)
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
