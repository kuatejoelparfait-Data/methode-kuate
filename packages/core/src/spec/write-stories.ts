import path from 'node:path'
import fs from 'fs-extra'
import { backupFile } from '../cycle/index.js'
import { writeOwned } from '../io/safe-write.js'
import { SPEC_PATHS } from './files.js'

/** Seuls les fichiers à ce nom sont des fiches générées : les autres sont à l'utilisateur. */
const STORY_FILE = /^T-\d+\.md$/

/**
 * Écrit les fiches de tâche (sauvegarde avant écrasement), puis retire les orphelines,
 * chacune après sauvegarde. Sans aucune fiche, rien n'est retiré : le backlog est sans doute illisible.
 */
export async function writeStories(cwd: string, stories: Record<string, string>): Promise<{ removed: string[] }> {
  const dir = path.join(cwd, SPEC_PATHS.storiesDir)
  await fs.ensureDir(dir)
  for (const [name, content] of Object.entries(stories)) {
    await writeOwned(cwd, `${SPEC_PATHS.storiesDir}/${name}`, content)
  }

  const removed: string[] = []
  if (Object.keys(stories).length === 0) return { removed }
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const { name } = entry
    if (!entry.isFile() || !STORY_FILE.test(name) || Object.hasOwn(stories, name)) continue
    if ((await backupFile(cwd, `${SPEC_PATHS.storiesDir}/${name}`)) === null) continue
    await fs.remove(path.join(dir, name))
    removed.push(name)
  }
  return { removed: removed.sort() }
}
