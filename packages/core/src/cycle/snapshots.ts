import path from 'node:path'
import fs from 'fs-extra'
import { SPEC_PATHS, readSpecFiles } from '../spec/files.js'
import type { SpecFiles, SpecPhase } from '../spec/types.js'

const { constitution, specs, backlog } = SPEC_PATHS

/** Documents amont de chaque phase : ceux dont elle dépend. */
export const UPSTREAM: Record<SpecPhase, string[]> = {
  K: [constitution],
  U: [constitution, specs],
  A: [constitution, specs, backlog],
}

export interface UpstreamChange {
  file: string
  before: string
  after: string
}

/** Contenu d'un document amont dans un paquet déjà lu ; vide si le document n'existe pas. */
export function upstreamText(files: SpecFiles, rel: string): string {
  const texts: Record<string, string | undefined> = {
    [constitution]: files.constitution,
    [specs]: files.specs,
    [backlog]: files.backlog,
  }
  return texts[rel] ?? ''
}

function snapshotFile(cwd: string, phase: SpecPhase, rel: string): string {
  return path.join(cwd, '.kuate', 'snapshots', phase, path.basename(rel))
}

const normalize = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trimEnd()

/**
 * Enregistre les documents amont d'une phase dans .kuate/snapshots/<phase>/.
 * `seen` : le paquet tel que la phase l'a lu (par défaut, le disque).
 */
export async function saveSnapshot(cwd: string, phase: SpecPhase, seen?: SpecFiles): Promise<void> {
  const files = seen ?? await readSpecFiles(cwd)
  for (const rel of UPSTREAM[phase]) {
    await fs.outputFile(snapshotFile(cwd, phase, rel), upstreamText(files, rel), 'utf-8')
  }
}

/** Les documents amont de la phase sont-ils les mêmes dans les deux paquets ? */
export function sameUpstream(phase: SpecPhase, a: SpecFiles, b: SpecFiles): boolean {
  return UPSTREAM[phase].every(rel => normalize(upstreamText(a, rel)) === normalize(upstreamText(b, rel)))
}

/** Documents amont modifiés depuis l'instantané ; null s'il n'y a pas d'instantané complet. */
export async function changedUpstream(cwd: string, phase: SpecPhase): Promise<UpstreamChange[] | null> {
  const files = await readSpecFiles(cwd)
  const changes: UpstreamChange[] = []
  for (const file of UPSTREAM[phase]) {
    const copy = snapshotFile(cwd, phase, file)
    if (!(await fs.pathExists(copy))) return null
    const before = await fs.readFile(copy, 'utf-8')
    const after = upstreamText(files, file)
    if (normalize(before) !== normalize(after)) changes.push({ file, before, after })
  }
  return changes
}
