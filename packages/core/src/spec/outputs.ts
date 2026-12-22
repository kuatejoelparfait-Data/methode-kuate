import { SPEC_PHASE_OUTPUTS } from './format.js'
import type { SpecPhase } from './types.js'

/** Vrai si le fichier fait partie des sorties attendues de la phase (contrats : un seul niveau sous docs/contracts/). */
export function isPhaseOutput(phase: SpecPhase, filename: string): boolean {
  return SPEC_PHASE_OUTPUTS[phase].some(pattern =>
    pattern.endsWith('/*.md')
      ? filename.startsWith(pattern.slice(0, -4)) && !filename.slice(pattern.length - 4).includes('/') && filename.endsWith('.md')
      : filename === pattern,
  )
}

// Seules les vraies lignes de drapeau : libellé exact et valeur oui/non/yes/no (la prose est conservée).
const flagLine = (names: string): RegExp =>
  new RegExp(
    `^[ \\t]*(?:[-*+][ \\t]+)?(?:\\*\\*|__)?(?:${names})(?:\\*\\*|__)?[ \\t]*:(?:\\*\\*|__)?[ \\t]*(?:\\*\\*|__)?` +
      `(?:oui|non|yes|no)(?:\\*\\*|__)?[ \\t]*(?:$|[.;,(—–-].*$)`,
    'i',
  )
const DATA_LINE = flagLine('donn[ée]es persistantes|persistent data')
const API_LINE = flagLine('api expos[ée]e|exposed api')

/** Remplace la première ligne du drapeau par `line` et retire les autres ; l'ajoute s'il n'y en a aucune. */
function setFlagLine(text: string, pattern: RegExp, line: string, gap: string): string {
  const lines = text.split('\n')
  const first = lines.findIndex(l => pattern.test(l))
  if (first === -1) return `${text.replace(/\s*$/, '')}${gap}${line}\n`
  return lines.flatMap((l, i) => (i === first ? [line] : pattern.test(l) ? [] : [l])).join('\n')
}

/** Fixe les lignes `- Données persistantes : oui|non` et `- API exposée : oui|non` aux réponses de l'utilisateur. */
export function ensureConstitutionFlags(text: string, flags: { hasData: boolean; hasApi: boolean }): string {
  const dataLine = `- Données persistantes : ${flags.hasData ? 'oui' : 'non'}`
  const apiLine = `- API exposée : ${flags.hasApi ? 'oui' : 'non'}`
  const out = setFlagLine(text.replace(/\r\n?/g, '\n'), DATA_LINE, dataLine, '\n\n')
  return setFlagLine(out, API_LINE, apiLine, '\n')
}
