import path from 'node:path'
import fs from 'fs-extra'
import chalk from 'chalk'
import * as p from '@clack/prompts'
import {
  readConfig,
  readSpecFiles,
  analyzeSpecs,
  issuesForPhase,
  parseSpecs,
  runAgent,
  extractDocFiles,
  reviewSpecDocument,
  buildAuthorTask,
  buildRevisionTask,
  filterDocFiles,
  isPhaseOutput,
  findMarkers,
  applyClarification,
  appendClarification,
  ensureConstitutionFlags,
  writeOwned,
  recordHistory,
  SPEC_PHASE_AGENTS,
  SPEC_PATHS,
  PROVIDER_LABELS,
  UPSTREAM,
  upstreamText,
  changedUpstream,
  saveSnapshot,
  sameUpstream,
  computeCycleStatus,
  readCycle,
  PHASE_DOCS,
  IncompleteResponseError,
} from '@methode-kuate/core'
import type { AiConfig, SpecFiles, SpecPhase, SpecReviewIssue } from '@methode-kuate/core'
import { PHASE_COLORS } from './cycle-view.js'
import { saveProposed, failureMessage } from './save.js'

export function isInteractive(): boolean {
  return !!process.stdin.isTTY && !!process.stdout.isTTY
}

/**
 * Écrit un fichier de KUATE en sauvegardant l'ancienne version dans .kuate/backups/.
 * Ne jamais passer un chemin venant de l'IA (utiliser `saveProposed`).
 */
export async function writeWithBackup(cwd: string, rel: string, content: string): Promise<string | null> {
  return (await writeOwned(cwd, rel, content)).backup
}

async function loadAgentPrompt(cwd: string, agentId: string): Promise<string | null> {
  const file = path.join(cwd, '.kuate', 'agents', `${agentId}.md`)
  return (await fs.pathExists(file)) ? fs.readFile(file, 'utf-8') : null
}

async function loadDescription(cwd: string): Promise<string> {
  const kuateMd = path.join(cwd, 'KUATE.md')
  if (await fs.pathExists(kuateMd)) {
    const m = (await fs.readFile(kuateMd, 'utf-8')).match(/## Description\n\n([\s\S]+?)\n\n---/)
    if (m) return m[1].trim()
  }
  const business = path.join(cwd, '.kuate', 'context', 'business.md')
  return (await fs.pathExists(business)) ? (await fs.readFile(business, 'utf-8')).slice(0, 500) : ''
}

const LARGE_DOCS_CHARS = 100_000

/** Documents amont de la phase, entiers. */
function priorDocs(files: SpecFiles, phase: SpecPhase): string {
  return UPSTREAM[phase]
    .map(rel => ({ rel, text: upstreamText(files, rel).trim() }))
    .filter(d => d.text)
    .map(d => `### ${d.rel}\n\n${d.text}`)
    .join('\n\n')
}

/**
 * Enregistre les fichiers de la sortie d'un agent : seulement les sorties attendues de la phase, sous docs/.
 * `incomplete` : un bloc de la réponse n'était pas refermé, il a été ignoré.
 */
export async function savePhaseOutputs(
  cwd: string,
  phase: SpecPhase,
  content: string,
): Promise<{ saved: string[]; incomplete: boolean }> {
  const extracted = extractDocFiles(content)
  for (const w of extracted.warnings) console.log(chalk.yellow(`    ${w}`))
  const files = extracted.files.flatMap(file => {
    const kept = filterDocFiles([file]).filter(f => isPhaseOutput(phase, f.filename))
    if (kept.length === 0) console.log(chalk.yellow(`    ignoré (hors des sorties attendues de la phase ${phase}) : ${file.filename}`))
    return kept
  })
  return { saved: await saveProposed(cwd, files), incomplete: extracted.warnings.length > 0 }
}

async function readDocs(cwd: string, rels: string[]): Promise<string> {
  const parts: string[] = []
  for (const rel of rels) parts.push(`### ${rel}\n\n${await fs.readFile(path.join(cwd, rel), 'utf-8')}`)
  return parts.join('\n\n')
}

/**
 * Appelle un agent en affichant sa réponse ; une erreur (clé, réseau) est affichée proprement et renvoie null.
 * `written` : fichiers déjà écrits par la phase, à signaler en cas d'échec.
 */
async function callAgent(
  opts: { agentId: string; task: string; cwd: string; aiConfig: AiConfig },
  written: string[] = [],
): Promise<string | null> {
  try {
    const res = await runAgent({ ...opts, onChunk: c => process.stdout.write(c) })
    console.log()
    return res.content
  } catch (err) {
    console.error(chalk.red(`\n  Erreur IA : ${failureMessage(err, written, 'non révisés')}`))
    process.exitCode = 1
    return null
  }
}

function printIssues(issues: SpecReviewIssue[]): void {
  for (const i of issues) {
    const tag = i.severity === 'blocking' ? chalk.red('bloquant') : i.severity === 'major' ? chalk.yellow('important') : chalk.dim('mineur')
    console.log(`      [${tag}] ${i.problem}`)
    if (i.suggestion) console.log(chalk.dim(`          → ${i.suggestion}`))
  }
}

function stepTitle(label: string, detail: string): void {
  console.log()
  console.log(chalk.bold(`  ${label}`) + chalk.dim(`  ${detail}`))
}

/** Pose chaque question ouverte ([NEEDS CLARIFICATION]) à l'humain et enregistre les réponses. */
export async function clarifyAll(cwd: string): Promise<{ resolved: number; remaining: number }> {
  // Un document périmé par la date (sans instantané) le reste : répondre à une question ne le régénère pas.
  const dated = (await Promise.all((['K', 'U', 'A'] as const).map(ph => staleByDate(cwd, ph)))).filter(d => d !== null)
  const files = await readSpecFiles(cwd)
  const entries: Array<[string, string]> = [
    [SPEC_PATHS.constitution, files.constitution],
    [SPEC_PATHS.specs, files.specs],
    [SPEC_PATHS.backlog, files.backlog],
    [SPEC_PATHS.architecture, files.architecture],
    [SPEC_PATHS.dataModel, files.dataModel],
    ...Object.entries(files.contracts),
  ].filter((e): e is [string, string] => typeof e[1] === 'string')

  const interactive = isInteractive()
  const date = new Date().toISOString().slice(0, 10)
  let journal = files.clarifications
  let resolved = 0
  let remaining = 0
  let cancelled = false

  for (const [rel, original] of entries) {
    let text = original
    for (const m of findMarkers(original)) {
      if (cancelled || !interactive) {
        remaining++
        if (!interactive) console.log(`  ${rel} : ${m.question}`)
        continue
      }
      const answer = await p.text({
        message: `${rel} — ${m.question}`,
        validate: v => (v.trim() ? undefined : 'Réponse requise (Ctrl+C pour arrêter)'),
      })
      if (p.isCancel(answer)) { cancelled = true; remaining++; continue }
      const value = String(answer).trim()
      const next = applyClarification(text, m.raw, value)
      if (next === text) {
        // Le marqueur n'a pas pu être remplacé : on ne le compte pas comme résolu et on ne journalise rien.
        remaining++
        p.log.warn(`${rel} ligne ${m.line} : marqueur non appliqué, corrigez-le à la main.`)
        continue
      }
      text = next
      journal = appendClarification(journal, { date, file: rel, question: m.question, answer: value })
      resolved++
    }
    if (text !== original) await writeWithBackup(cwd, rel, text)
  }
  if (journal !== files.clarifications && journal !== undefined) await writeWithBackup(cwd, SPEC_PATHS.clarifications, journal)
  for (const d of dated) await fs.utimes(d.file, d.atime, d.mtime)
  return { resolved, remaining }
}

/** `kuate spec` doit-il traiter cette phase : porte en échec, ou périmée (contenu amont, ou date sans instantané). */
async function specPhaseDue(cwd: string, phase: SpecPhase): Promise<{ due: boolean; override?: 'validated' | 'skipped' }> {
  const status = (await computeCycleStatus(cwd)).phases.find(s => s.phase === phase)?.status
  const changes = await changedUpstream(cwd, phase)
  const errors = issuesForPhase(analyzeSpecs(await readSpecFiles(cwd)), phase).some(i => i.severity === 'error')
  return {
    due: errors || (changes ? changes.length > 0 : status === 'stale'),
    override: status === 'validated' || status === 'skipped' ? status : undefined,
  }
}

/** Phase que `kuate spec` traiterait : la première due (K, U, A) ni validée ni sautée ; `ignored` : les dues écartées avant elle. */
export async function nextSpecPhase(cwd: string): Promise<{
  phase?: SpecPhase
  ignored: Array<{ phase: SpecPhase; override: 'validated' | 'skipped' }>
}> {
  const ignored: Array<{ phase: SpecPhase; override: 'validated' | 'skipped' }> = []
  for (const phase of ['K', 'U', 'A'] as const) {
    const { due, override } = await specPhaseDue(cwd, phase)
    if (!due) continue
    if (!override) return { phase, ignored }
    ignored.push({ phase, override })
  }
  return { ignored }
}

/** Commande qui reprendra vraiment `phase` : `kuate spec` seul s'il la choisit, sinon avec --phase. */
async function rerunCommand(cwd: string, phase: SpecPhase): Promise<string> {
  return (await nextSpecPhase(cwd)).phase === phase ? 'kuate spec' : `kuate spec --phase ${phase}`
}

/** Document daté d'une phase sans instantané que la règle des dates dit périmée, avec ses dates ; sinon null. */
async function staleByDate(cwd: string, phase: SpecPhase): Promise<{ file: string; atime: Date; mtime: Date } | null> {
  if (await changedUpstream(cwd, phase) !== null) return null
  // Les décisions « validée » ou « sautée » ne changent pas les dates : on les ignore ici.
  const status = await computeCycleStatus(cwd, { ...await readCycle(cwd), overrides: {} })
  if (!status.phases.some(s => s.phase === phase && s.status === 'stale')) return null
  const file = path.join(cwd, PHASE_DOCS[phase])
  const { atime, mtime } = await fs.stat(file)
  return { file, atime, mtime }
}

interface PhaseRun {
  gatePassed: boolean
  /** L'instantané des documents amont a été enregistré. */
  recorded?: boolean
  /** Relecture ou révision incomplète : ce qui manque. */
  incomplete?: string
  /** Agent principal dont la rédaction n'a donné aucun fichier attendu. */
  noOutput?: string
  /** Erreurs restantes à la porte. */
  gateErrors?: number
  /** Des documents amont ont changé pendant la phase. */
  upstreamMoved?: boolean
}

/** Ce qui reste à relancer. Appelée une fois les dates restaurées : la commande dépend de l'état final. */
async function printRerun(cwd: string, phase: SpecPhase, run: PhaseRun): Promise<void> {
  if (!run.noOutput && !run.gateErrors && !run.incomplete && !run.upstreamMoved) return
  const command = await rerunCommand(cwd, phase)
  if (run.noOutput) {
    console.error(chalk.red(`  Aucun fichier attendu détecté dans la réponse de ${run.noOutput} (sorties : docs/…). Relancez ${command}.`))
  }
  if (run.gateErrors) {
    console.log(chalk.yellow(`  ${run.gateErrors} erreur(s) : corrigez puis relancez ${command} (ou kuate spec clarify).`))
  }
  if (run.incomplete) {
    console.log(chalk.yellow(`  ${run.incomplete} : la phase n'est pas enregistrée comme à jour, relancez ${command} pour la reprendre.`))
  }
  if (run.upstreamMoved) {
    console.log(chalk.yellow(`  Des documents amont ont changé pendant la phase : relancez ${command} pour les répercuter.`))
  }
  process.exitCode = 1
}

/** Boucle d'une phase : rédiger, relire, réviser, clarifier, porte. */
export async function runSpecPhase(cwd: string, phase: SpecPhase, aiConfig: AiConfig): Promise<{ gatePassed: boolean }> {
  // Sans instantané, seule la date du document dit que la phase est périmée : une réécriture
  // ne doit pas l'effacer tant que la phase n'est pas enregistrée.
  const dated = await staleByDate(cwd, phase)
  const restore = async (): Promise<void> => {
    if (dated && await fs.pathExists(dated.file)) await fs.utimes(dated.file, dated.atime, dated.mtime)
  }
  let run: PhaseRun | undefined
  try {
    run = await runPhaseSteps(cwd, phase, aiConfig, dated !== null)
  } finally {
    if (!run?.recorded) await restore()
    // Enregistrée : le document redevient récent, pour que les phases suivantes sans instantané la revoient.
    else if (dated) await fs.utimes(dated.file, new Date(), new Date())
  }
  await printRerun(cwd, phase, run)
  return { gatePassed: run.gatePassed }
}

async function runPhaseSteps(cwd: string, phase: SpecPhase, aiConfig: AiConfig, dateStale: boolean): Promise<PhaseRun> {
  const config = await readConfig(cwd)
  const { lead, reviewers } = SPEC_PHASE_AGENTS[phase]
  const leadPrompt = await loadAgentPrompt(cwd, lead)
  if (!leadPrompt) {
    console.error(chalk.red(`  Agent ${lead} introuvable dans .kuate/agents/. Lancez kuate init.`))
    process.exitCode = 1
    return { gatePassed: false }
  }

  const files = await readSpecFiles(cwd)
  const flags = parseSpecs(files).flags
  let description = await loadDescription(cwd)
  if (phase === 'A') {
    description += `\nDonnées persistantes : ${flags.hasData ? 'oui' : 'non'} ; API exposée : ${flags.hasApi ? 'oui' : 'non'} (ne produis data-model.md et les contrats que si oui).`
  }

  console.log()
  console.log(chalk.bold.hex(PHASE_COLORS[phase] ?? '#FF8C00')(`  Phase ${phase} — spécification`))
  console.log(chalk.dim(`  ${PROVIDER_LABELS[aiConfig.provider]} / ${aiConfig.model}`))

  // Documents déjà présents : on propose de les réviser plutôt que de tout régénérer (garde réponses et corrections).
  const present: string[] = []
  if (phase === 'K' && files.specs?.trim()) present.push(SPEC_PATHS.specs)
  if (phase === 'U' && files.backlog?.trim()) present.push(SPEC_PATHS.backlog)
  if (phase === 'A') {
    if (files.architecture?.trim()) present.push(SPEC_PATHS.architecture)
    if (files.dataModel?.trim()) present.push(SPEC_PATHS.dataModel)
    present.push(...Object.keys(files.contracts))
  }
  let revise = present.length > 0
  if (revise && isInteractive()) {
    const choice = await p.select<{ value: string; label: string }[], string>({
      message: `Documents déjà présents (${present.join(', ')})`,
      options: [
        { value: 'revise', label: 'Réviser le document actuel (conserve vos réponses et corrections)' },
        { value: 'regenerate', label: "Régénérer depuis zéro (l'ancienne version est sauvegardée)" },
      ],
    })
    if (p.isCancel(choice)) return { gatePassed: false }
    revise = choice === 'revise'
  }

  // Documents amont tels qu'ils sont lus maintenant : ce sont eux que la phase aura vus.
  const upstream = priorDocs(files, phase)
  const changes = revise ? await changedUpstream(cwd, phase) ?? [] : []
  const size = upstream.length + (present.length > 0 && revise ? (await readDocs(cwd, present)).length : 0)
  if (size > LARGE_DOCS_CHARS) {
    p.log.warn(`Documents volumineux (${size} caractères) : ils sont envoyés entiers, l'appel peut être lent, coûteux ou dépasser la limite du modèle.`)
  }

  let saved: string[]
  let cutDraft = false
  let written: string[] = []
  if (revise) {
    stepTitle('1/5 Rédaction', 'ignorée : révision du document existant')
    saved = present
  } else {
    stepTitle('1/5 Rédaction', lead)
    console.log()
    const authored = await callAgent({
      agentId: lead,
      task: buildAuthorTask(phase, { project: config.project, method: config.method, description, priorDocs: upstream }),
      cwd,
      aiConfig,
    })
    if (authored === null) return { gatePassed: false }
    const draft = await savePhaseOutputs(cwd, phase, authored)
    saved = draft.saved
    cutDraft = draft.incomplete
    if (saved.length === 0) {
      return { gatePassed: false, noOutput: lead }
    }
    written = saved
  }

  stepTitle('2/5 Relecture', reviewers.join(', '))
  const issues: SpecReviewIssue[] = []
  let cutReview = false
  let attempted = 0
  let failed = 0
  for (const reviewer of reviewers) {
    const reviewerPrompt = await loadAgentPrompt(cwd, reviewer)
    if (!reviewerPrompt) {
      p.log.warn(`Relecteur ${reviewer} absent du projet : sauté.`)
      continue
    }
    const spin = p.spinner()
    spin.start(`Relecture par ${reviewer}…`)
    attempted++
    try {
      const current = await readDocs(cwd, saved)
      const doc = upstream
        ? `## Documents amont (référence)\n\n${upstream}\n\n## Documents de la phase ${phase} à relire\n\n${current}`
        : current
      const found = await reviewSpecDocument({ phase, reviewerPrompt, doc }, aiConfig)
      issues.push(...found)
      spin.stop(`${reviewer} : ${found.length} remarque(s)`)
    } catch (err) {
      failed++
      if (err instanceof IncompleteResponseError) cutReview = true
      spin.stop(chalk.yellow(`${reviewer} : relecture impossible (${failureMessage(err, written)})`))
    }
  }

  if (attempted > 0 && failed === attempted) cutReview = true

  if (revise) {
    // En révision, les erreurs de la porte sont aussi à traiter (sauf les marqueurs : réservés à la clarification).
    const gateErrors = issuesForPhase(analyzeSpecs(await readSpecFiles(cwd)), phase)
      .filter(i => i.severity === 'error' && !i.message.includes('NEEDS CLARIFICATION'))
    issues.push(...gateErrors.map(i => ({
      severity: 'blocking' as const,
      problem: `[${i.rule}] ${i.id ? `${i.id} — ` : ''}${i.message}`,
      suggestion: 'Corriger pour que la porte de complétude passe.',
    })))
  }

  let cutRevision = false
  // Phase périmée par la date : la révision passe toujours par l'agent principal.
  const noPrevious = revise && dateStale
  if (issues.length > 0 || changes.length > 0 || noPrevious) {
    printIssues(issues)
    if (changes.length > 0) console.log(chalk.dim(`      Documents amont modifiés : ${changes.map(c => c.file).join(', ')}`))
    stepTitle('3/5 Révision', lead)
    console.log()
    const revised = await callAgent({
      agentId: lead,
      task: buildRevisionTask(phase, await readDocs(cwd, saved), issues, files.clarifications, upstream, changes, noPrevious),
      cwd,
      aiConfig,
    }, written)
    if (revised === null) return { gatePassed: false }
    const again = await savePhaseOutputs(cwd, phase, revised)
    cutRevision = again.incomplete
    saved = [...new Set([...saved, ...again.saved])]
  } else {
    stepTitle('3/5 Révision', 'aucune remarque ni changement amont : ignorée')
  }

  stepTitle('4/5 Clarification', 'questions ouvertes')
  const beforeClarify = await readSpecFiles(cwd)
  const { resolved, remaining } = await clarifyAll(cwd)
  // Amont inchangé jusqu'ici : ce que les réponses y ajoutent fait partie de la phase.
  const seen = sameUpstream(phase, files, beforeClarify) ? await readSpecFiles(cwd) : files
  console.log(chalk.dim(`  ${resolved} résolue(s), ${remaining} restante(s)`))

  stepTitle('5/5 Porte de complétude', `phase ${phase}`)
  const phaseIssues = issuesForPhase(analyzeSpecs(await readSpecFiles(cwd)), phase)
  const errors = phaseIssues.filter(i => i.severity === 'error')
  for (const i of phaseIssues) {
    const tag = i.severity === 'error' ? chalk.red(`[${i.rule}]`) : chalk.yellow(`[${i.rule}]`)
    console.log(`      ${tag} ${i.id ? `${i.id} — ` : ''}${i.message}`)
  }
  if (errors.length === 0) console.log(chalk.green(`  Phase ${phase} complète.`))
  const gateErrors = errors.length

  // Rédaction, relecture ou révision incomplète : la phase n'est ni enregistrée comme à jour ni notée dans l'historique.
  const incomplete = cutReview ? 'Relecture incomplète'
    : cutRevision ? 'Réponse de révision incomplète (bloc non fermé ou imbriqué)'
    : cutDraft ? 'Réponse de rédaction incomplète (bloc non fermé ou imbriqué)'
    : undefined
  if (incomplete) return { gatePassed: false, gateErrors, incomplete }
  if (errors.length === 0) {
    await saveSnapshot(cwd, phase, seen)
    if ((await changedUpstream(cwd, phase))?.length) {
      await recordHistory(cwd, { agentId: lead, task: `Spécification phase ${phase}`, phase })
      return { gatePassed: false, recorded: true, upstreamMoved: true }
    }
  }

  await recordHistory(cwd, { agentId: lead, task: `Spécification phase ${phase}`, phase })
  return { gatePassed: errors.length === 0, recorded: errors.length === 0, gateErrors }
}

/** Rédige docs/constitution.md et fixe les deux drapeaux données/API aux réponses de l'utilisateur. */
export async function createConstitution(
  cwd: string,
  aiConfig: AiConfig,
  flags: { hasData: boolean; hasApi: boolean },
): Promise<boolean> {
  const config = await readConfig(cwd)
  const agentId = SPEC_PHASE_AGENTS.K.lead
  if (!(await loadAgentPrompt(cwd, agentId))) {
    console.error(chalk.red(`  Agent ${agentId} introuvable dans .kuate/agents/. Lancez kuate init.`))
    process.exitCode = 1
    return false
  }
  const description = await loadDescription(cwd)
  const task = `Tu travailles sur le projet "${config.project}" (méthodologie ${config.method}).
${description ? `Description : ${description}\n` : ''}
Rédige docs/constitution.md : les principes non négociables du projet, la stack imposée (si elle ressort de la description, sinon une question [NEEDS CLARIFICATION: …]), les règles de qualité et les conventions de code.
Inclus exactement ces deux lignes :
- Données persistantes : ${flags.hasData ? 'oui' : 'non'}
- API exposée : ${flags.hasApi ? 'oui' : 'non'}
Concret et propre à ce projet, sans TBD, TODO ni « à définir ».
Sortie : un bloc de code dont la première ligne est // docs/constitution.md`

  console.log()
  console.log(chalk.bold.hex(PHASE_COLORS.K ?? '#FFB300')('  Constitution du projet'))
  console.log()
  const answer = await callAgent({ agentId, task, cwd, aiConfig })
  if (answer === null) return false
  const extracted = extractDocFiles(answer)
  for (const w of extracted.warnings) console.log(chalk.yellow(`    ${w}`))
  const found = filterDocFiles(extracted.files).find(f => f.filename === SPEC_PATHS.constitution)
  if (!found) {
    console.error(chalk.red(`  Aucune ${SPEC_PATHS.constitution} détectée dans la réponse. Relancez kuate spec constitution.`))
    process.exitCode = 1
    return false
  }
  const backup = await writeWithBackup(cwd, SPEC_PATHS.constitution, ensureConstitutionFlags(found.content, flags))
  console.log(`    ${chalk.green('✓')} ${SPEC_PATHS.constitution}${backup ? chalk.dim(`  (ancienne version : ${backup})`) : ''}`)
  return true
}

/** Relecture IA optionnelle du paquet entier : un développeur extérieur pourrait-il coder sans question ? */
export async function reviewWholePack(cwd: string, aiConfig: AiConfig): Promise<void> {
  const files = await readSpecFiles(cwd)
  const docs: Array<[string, string | undefined]> = [
    [SPEC_PATHS.constitution, files.constitution],
    [SPEC_PATHS.specs, files.specs],
    [SPEC_PATHS.backlog, files.backlog],
    [SPEC_PATHS.architecture, files.architecture],
    [SPEC_PATHS.dataModel, files.dataModel],
    ...Object.entries(files.contracts),
  ]
  const doc = docs.filter(([, t]) => t && t.trim()).map(([rel, t]) => `### ${rel}\n\n${t}`).join('\n\n')
  if (!doc) {
    p.log.warn('Aucun document à relire.')
    return
  }
  const spin = p.spinner()
  spin.start('Relecture IA du paquet complet…')
  try {
    const issues = await reviewSpecDocument(
      { phase: 'pack', reviewerPrompt: 'Tu es un développeur senior extérieur au projet, chargé de décider si les specs suffisent pour tout coder.', doc },
      aiConfig,
    )
    spin.stop(`${issues.length} remarque(s)`)
    printIssues(issues)
  } catch (err) {
    spin.stop(chalk.red(`Relecture impossible : ${(err as Error).message}`))
  }
}
