# Lot 1, corrections bloquantes : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un changement de spec se propage, rien n'est écrit hors du projet ni écrasé sans copie, et la porte de complétude ne bloque plus à tort.

**Architecture:** Les correctifs vivent dans `packages/core` (écriture sûre, instantanés amont, porte, transport IA) ; la CLI ne fait qu'appeler ces fonctions. Aucun nouveau paquet, aucune dépendance ajoutée.

**Tech Stack:** Node 20+, TypeScript ESM, npm workspaces, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-pipeline-kuate-design.md` (section « Lot 1 »)

## Global Constraints

- Branche : `feat/lot1-corrections`, créée depuis `design/pipeline-kuate`.
- Aucune migration : un projet déjà initialisé continue de fonctionner.
- Test écrit et vu en échec avant chaque correctif.
- Tests : `npx vitest run <fichier>` depuis la racine. Les tests de `packages/cli` lisent `@methode-kuate/core` compilé : lancer `npm run build` avant.
- Vérification finale : `npm run build` et `npx vitest run` sans échec (153 tests avant ce lot).
- Messages affichés en français.

## Review Focus

- Chemin `src\..\..\x`, `.Git/config`, `.claude./settings.json` (Windows ignore le point final) : refusé (tâche 1).
- Spec amont réécrite en CRLF par Git, sans autre changement : la phase n'est pas périmée (tâche 8).
- `CLAUDE.md` avec `<!-- kuate:start -->` sans marqueur de fin : le contenu existant est conservé en entier (tâche 3).
- Instantané incomplet ou supprimé à la main : retour à la règle des dates, pas de plantage (tâche 8).
- Réponse coupée : aucun fichier écrit, ancien document intact (tâche 6).

---

### Task 1: Écriture sûre

**Files:**
- Create: `packages/core/src/io/safe-write.ts`, `packages/core/src/io/safe-write.test.ts`
- Modify: `packages/core/src/cycle/index.ts` (`timestamp`, `backupFile`), `packages/core/src/index.ts`

**Interfaces (Produces):**
```ts
export function resolveSafePath(cwd: string, rel: string): string | null   // chemin relatif normalisé avec '/', ou null
export interface WriteResult { path: string; written: boolean; backup: string | null }
export function writeProposed(cwd: string, rel: string, content: string): Promise<WriteResult> // contenu venant de l'IA
export function writeOwned(cwd: string, rel: string, content: string): Promise<WriteResult>    // contenu produit par KUATE : sauvegarde, sans restriction de dossier
```
`backupFile(cwd, relPath)` garde sa signature.

- [ ] **Step 1: Tests**
```ts
it.each(['../x.js', 'src/../../x.js', 'src\\..\\..\\x.js', '/etc/x', 'C:\\x', '.git/hooks/pre-commit',
  '.Git/config', '.kuate/config.yaml', '.claude/settings.json', '.claude./settings.json', ''])(
  'refuse %s', rel => expect(resolveSafePath(cwd, rel)).toBeNull())
it('normalise', () => expect(resolveSafePath(cwd, './src\\a.ts')).toBe('src/a.ts'))
it('deux écritures dans la même seconde gardent les deux versions', async () => {
  await writeOwned(cwd, 'a.md', 'v1')
  const r2 = await writeOwned(cwd, 'a.md', 'v2')
  const r3 = await writeOwned(cwd, 'a.md', 'v3')
  expect(r2.backup).not.toBe(r3.backup)
  expect(await fs.readFile(path.join(cwd, r2.backup!), 'utf-8')).toBe('v1')
  expect(await fs.readFile(path.join(cwd, r3.backup!), 'utf-8')).toBe('v2')
})
it('writeProposed refuse sans rien créer', async () => {
  expect((await writeProposed(cwd, '../dehors.txt', 'x')).written).toBe(false)
  expect(await fs.pathExists(path.join(cwd, '..', 'dehors.txt'))).toBe(false)
})
it('contenu identique : pas de sauvegarde', async () => {
  await writeOwned(cwd, 'a.md', 'v1')
  expect((await writeOwned(cwd, 'a.md', 'v1')).backup).toBeNull()
})
```
- [ ] **Step 2:** `npx vitest run packages/core/src/io` : FAIL (module absent).
- [ ] **Step 3:** Implémenter. Comparaison des segments en minuscules, points et espaces finaux retirés. Nom de sauvegarde : horodatage aux millisecondes, puis `-2`, `-3` si le fichier existe.
- [ ] **Step 4:** Tests au vert, ainsi que `packages/core/src/cycle`.
- [ ] **Step 5:** `git commit -m "fix(core): safe project writes with unique backups"`

### Task 2: Brancher l'écriture sûre dans la CLI

**Files:**
- Modify: `packages/cli/src/commands/{run,next,phase,projet,dev,init}.ts`, `packages/cli/src/utils/spec-flow.ts`
- Create: `packages/cli/src/utils/save.ts`, `packages/cli/src/utils/save.test.ts`

**Interfaces:**
- Consumes: `writeProposed`, `writeOwned` (tâche 1).
- Produces: `saveProposed(cwd: string, files: {filename: string; content: string}[]): Promise<string[]>` : écrit, affiche `✓ chemin` (et la sauvegarde) ou `refusé (hors du projet ou dossier protégé) : chemin`, renvoie les chemins écrits.

- [ ] **Step 1: Test**
```ts
it('écrit les chemins sûrs et signale les autres', async () => {
  const saved = await saveProposed(cwd, [{ filename: 'src/a.ts', content: 'a' }, { filename: '../b.ts', content: 'b' }])
  expect(saved).toEqual(['src/a.ts'])
})
```
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter, puis remplacer chaque écriture de contenu IA par `saveProposed` : boucles sur `detectFilesInOutput` (`run`, `next`, `dev` x3, `projet` phase T et `saveDoc`, `init` specs et première action), `saveFile` de `phase`, extraction brute de `package.json` dans `dev`. `writeWithBackup` de `spec-flow` délègue à `writeOwned`.
- [ ] **Step 4:** `npm run build && npx vitest run` au vert. `grep -rn "writeFile" packages/cli/src` ne montre plus que des écritures produites par KUATE, traitées en tâche 3, ou la mémoire et la version de `package.json` dans `dev`.
- [ ] **Step 5:** `git commit -m "fix(cli): never write AI output outside the project"`

### Task 3: Exports qui ne détruisent rien

**Files:**
- Create: `packages/core/src/io/managed-block.ts`, `managed-block.test.ts`
- Modify: `packages/core/src/index.ts`, `packages/cli/src/commands/{spec,build,projet,phase}.ts`

**Interfaces (Produces):**
```ts
export function mergeManagedBlock(existing: string | undefined, body: string): string
export function writeManaged(cwd: string, rel: string, body: string): Promise<WriteResult>
```

- [ ] **Step 1: Tests**
```ts
const S = '<!-- kuate:start -->', E = '<!-- kuate:end -->'
it('fichier absent', () => expect(mergeManagedBlock(undefined, 'B')).toBe(`${S}\nB\n${E}\n`))
it('ajoute à la fin', () => expect(mergeManagedBlock('MES REGLES\n', 'B')).toBe(`MES REGLES\n\n${S}\nB\n${E}\n`))
it('remplace le bloc seulement', () =>
  expect(mergeManagedBlock(`avant\n${S}\nold\n${E}\naprès\n`, 'B')).toBe(`avant\n${S}\nB\n${E}\naprès\n`))
it('début sans fin : rien n’est perdu', () => {
  const out = mergeManagedBlock(`avant\n${S}\nreste\n`, 'B')
  expect(out).toContain('reste'); expect(out).toContain(`${S}\nB\n${E}`)
})
```
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter. `writeManaged` pour `CLAUDE.md`, `AGENTS.md`, `copilot-instructions.md`, `.cursorrules` (dans `spec export`, `build`, export de `projet`). `writeOwned` pour les autres sorties (`.cursor/rules/*`, `.claude/AGENTS.md`, `KUATE-*.md`, `gemini-gem.md`, `chatgpt-instructions.json`, pack).
- [ ] **Step 4:** Au vert. Essai : `spec export --target claude`, ajouter une ligne, `build --target claude` : la ligne est toujours là.
- [ ] **Step 5:** `git commit -m "fix: exports keep user content"`

### Task 4: Stories sauvegardées et orphelines retirées

**Files:**
- Create: `packages/core/src/spec/write-stories.ts`, `write-stories.test.ts`
- Modify: `packages/core/src/spec/index.ts`, `packages/cli/src/commands/spec.ts`

**Interfaces (Produces):** `writeStories(cwd: string, stories: Record<string,string>): Promise<{ removed: string[] }>`

- [ ] **Step 1: Test** : écrire `T-001.md` et `T-002.md`, ajouter `MES NOTES` à `T-001.md`, créer `docs/stories/README.md`, réécrire avec `T-001` seul. Attendu : `removed` = `['T-002.md']`, `README.md` intact, une sauvegarde sous `.kuate/backups/` contient `MES NOTES`, une autre contient l'ancien `T-002`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter avec `writeOwned` ; ne retirer que les fichiers `^T-\d+\.md$`. La commande affiche les fiches retirées.
- [ ] **Step 4:** Au vert.
- [ ] **Step 5:** `git commit -m "fix(spec): back up stories and drop orphans"`

### Task 5: Extraction de fichiers

**Files:**
- Modify: `packages/core/src/spec/extract.ts`, `packages/core/src/ai-generator/runner.ts` (`detectFilesInOutput`)
- Create: `packages/core/src/ai-generator/detect.test.ts`

**Interfaces (Produces):** `parseFences(content: string): { fences: { info: string; body: string[]; before: string }[]; warnings: string[] }` dans `extract.ts`, utilisé par `extractDocFiles` et `detectFilesInOutput`. `before` = dernière ligne non vide avant la clôture.

- [ ] **Step 1: Tests**
```ts
const F = '`'.repeat(5)
it('un bloc interne ne coupe pas le document', () => {
  const [f] = detectFilesInOutput(`${F}md\n// docs/a.md\n# A\n\`\`\`\nsrc/\n\`\`\`\n## Fin\n${F}`)
  expect(f.filename).toBe('docs/a.md'); expect(f.content).toContain('## Fin')
})
it('chemin en titre avant le bloc', () =>
  expect(detectFilesInOutput('### src/a.ts\n```ts\nx\n```')[0].filename).toBe('src/a.ts'))
it('chemin en 2e ligne', () =>
  expect(detectFilesInOutput('```ts\n"use client"\n// src/b.tsx\nx\n```')[0].filename).toBe('src/b.tsx'))
it('bloc non refermé : rien', () => expect(detectFilesInOutput('```ts\n// src/a.ts\nx')).toEqual([]))
```
- [ ] **Step 2:** Le premier et le dernier échouent ou changent : vérifier.
- [ ] **Step 3:** Implémenter. Un bloc à 3 backticks avec blocs internes à 3 backticks reste ambigu : ajouter à la consigne de fichiers de `runner.ts` et `projet.ts` « entoure les documents Markdown de CINQ backticks ».
- [ ] **Step 4:** Au vert, dont `review-fixes.test.ts`.
- [ ] **Step 5:** `git commit -m "fix(core): nested code blocks no longer truncate files"`

### Task 6: Réponses coupées

**Files:**
- Create: `packages/core/src/ai-generator/limits.ts`, `truncation.test.ts`
- Modify: `packages/core/src/ai-generator/{runner,index}.ts`

**Interfaces (Produces):**
```ts
export class TruncatedResponseError extends Error {}  // message : « Réponse de l'IA coupée (limite de N tokens) : rien n'a été écrit. Découpez la tâche ou changez de modèle. »
export function maxTokensFor(model: string): number   // 'gpt-4-turbo' → 4096, sinon 16000
```

- [ ] **Step 1: Tests** avec `vi.stubGlobal('fetch', …)` : flux Anthropic terminé par `{"type":"message_delta","delta":{"stop_reason":"max_tokens"}}` ; flux OpenAI avec `finish_reason: "length"` ; réponse JSON avec `stop_reason: "max_tokens"` via `reviewSpecDocument`. Les trois rejettent avec `TruncatedResponseError`. `maxTokensFor('gpt-4-turbo') === 4096` ; le corps envoyé par `runAgent` contient `max_tokens: 16000` pour Haiku.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter pour `streamAnthropic`, `streamOpenAI`, `callJsonAnthropic`, `callJsonOpenAI`. `reviewCodeOutput` laisse remonter cette erreur au lieu d'approuver.
- [ ] **Step 4:** Au vert.
- [ ] **Step 5:** `git commit -m "fix(ai): fail loudly on truncated answers"`

### Task 7: Porte de complétude

**Files:**
- Modify: `packages/core/src/spec/{analyze,parse}.ts`
- Create: `packages/core/src/spec/gate-wording.test.ts`

**Interfaces:** signatures inchangées.

- [ ] **Step 1: Tests** (base : `completeFiles()`, lignes ajoutées à `specs`)
```ts
it.each(['L’application gère une liste TODO.', 'Statuts possibles : TODO, DOING, DONE', '- Statut initial : TODO'])(
  'accepte %s', l => expect(g1(l)).toEqual([]))
it.each(['TODO', '- TBD', '???', 'TODO: préciser', 'Base : TBD', 'Base : ???', 'Base : à définir'])(
  'refuse %s', l => expect(g1(l)).toHaveLength(1))
```
Formats : `**Covers:** US-001`, `- Covers: US-001`, `**Done when**: ok`, et `Files:` suivi de `- src/a.ts` et `- src/b.ts` sont lus. Anglais : `## Folder structure`, `## Environment variables`, `## Decisions` satisfont G7 ; `Persistent data: yes` et `Exposed API: yes` activent `hasData` et `hasApi`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter. La liste `Files` s'arrête à la première ligne qui n'est pas une puce.
- [ ] **Step 4:** `npx vitest run packages/core` au vert ; adapter seulement les anciens tests qui exigeaient l'ancienne règle des `TODO`.
- [ ] **Step 5:** `git commit -m "fix(spec): tolerant formats, no false placeholders"`

### Task 8: Propagation des changements

**Files:**
- Create: `packages/core/src/cycle/snapshots.ts`, `snapshots.test.ts`, `packages/cli/src/utils/spec-flow.test.ts`
- Modify: `packages/core/src/cycle/index.ts`, `packages/core/src/spec/format.ts`, `packages/core/src/index.ts`, `packages/cli/src/utils/spec-flow.ts`, `packages/cli/src/commands/spec.ts`

**Interfaces (Produces):**
```ts
export const UPSTREAM: Record<'K'|'U'|'A', string[]>  // chemins : K [constitution] ; U [constitution, specs] ; A [constitution, specs, backlog]
export function saveSnapshot(cwd: string, phase: 'K'|'U'|'A'): Promise<void>   // .kuate/snapshots/<phase>/
export interface UpstreamChange { file: string; before: string; after: string }
export function changedUpstream(cwd: string, phase: 'K'|'U'|'A'): Promise<UpstreamChange[] | null> // null : pas d'instantané complet
// format.ts : 4e et 5e paramètres
buildRevisionTask(phase, currentDoc, issues, clarifications?, upstream?: string, changes?: UpstreamChange[]): string
```
Un instantané contient un fichier par chemin de `UPSTREAM` (vide si le document n'existe pas).

- [ ] **Step 1: Tests core**
```ts
it('sans instantané : null', …)
it('CRLF et espaces finaux ne comptent pas', …)   // [] après réécriture en \r\n
it('texte modifié', …)                            // un changement, before et after exacts
it('instantané incomplet : null', …)              // un fichier supprimé dans .kuate/snapshots/U
```
Dans `cycle.test.ts` : avec instantané identique, un `docs/specs.md` seulement « touché » (mtime futur) laisse U à `done` ; texte modifié : U `stale`, `staleBecause: 'K'` ; instantané absent : ancien comportement.
- [ ] **Step 2: Test CLI** (le test qui reproduit le bloquant) : projet temporaire avec `completeFiles()` sur disque, agents `chef-projet` et `tech-lead` en fichiers d'une ligne, `fetch` simulé qui enregistre les corps. Lancer `runSpecPhase(cwd, 'U', config)` une première fois (instantané), remplacer « tableau de bord » par « écran ZEBRA » dans `docs/specs.md`, relancer. Attendu : un appel à l'agent principal contient « ZEBRA » et « tableau de bord » ; l'appel du relecteur contient « ZEBRA » ; ensuite `computeCycleStatus` donne U `done`.
- [ ] **Step 3:** `npm run build && npx vitest run` : les nouveaux tests échouent.
- [ ] **Step 4:** Implémenter :
  - `computeCycleStatus` : pour K, U, A, `changedUpstream` remplace la règle des dates quand il n'est pas `null` ; `staleBecause` = phase du premier fichier changé (constitution et specs : `K`, backlog : `U`).
  - `runSpecPhase` : `priorDocs` sans coupe à 12 000, avertissement au-delà de 100 000 caractères ; relecteurs : documents amont puis documents de la phase ; en révision, appeler l'agent principal si des remarques existent **ou** si `changes` est non vide ; `saveSnapshot` quand la porte passe.
  - `buildRevisionTask` : sections « Documents amont actuels » et « Ce qui a changé (avant) », avec la consigne de répercuter ces changements.
  - `specRunCommand` : première phase avec erreurs de porte **ou** `changedUpstream(...)?.length`.
  - La révision d'une phase périmée sans changement de document est un succès (pas de message « Aucun fichier attendu »).
- [ ] **Step 5:** Tout au vert.
- [ ] **Step 6:** `git commit -m "fix(spec): propagate upstream changes to later phases"`

### Task 9: Petits défauts et documentation

**Files:**
- Modify: `packages/core/src/ai-generator/index.ts`, `packages/cli/src/commands/projet.ts`, `README.md`
- Create: `packages/core/src/ai-generator/context-key.test.ts`

- [ ] **Step 1: Test** : `ANTHROPIC_API_KEY` absente, `generateContextWithAI(ctx, { provider: 'anthropic', anthropicKey: 'test-fake', model })` avec `fetch` simulé envoie `x-api-key: test-fake`.
- [ ] **Step 2:** FAIL (« ANTHROPIC_API_KEY non définie »).
- [ ] **Step 3:** `callAnthropic` et `callOpenAI` reçoivent la clé, résolue comme dans `planProjectTasks`. Retirer les deux mentions de `kuate exec` de `projet.ts` (remplacer par `kuate run --agent <id> --task "<tâche>"`).
- [ ] **Step 4:** README : la revue par tâche appartient à `kuate phase T`, pas à `kuate projet` ; décrire le bloc `kuate:start`, la péremption par contenu et les dossiers protégés.
- [ ] **Step 5:** `npm run build && npx vitest run` au vert ; `npx tsc --noEmit -p packages/cli` : pas plus de 16 erreurs (état antérieur).
- [ ] **Step 6:** `git commit -m "fix: stored key at init, remove phantom command, update README"`
- [ ] **Step 7:** Rejouer le changement de besoin sur un projet d'essai, puis comparer au troisième schéma de la PR 7 (`git show origin/docs/schemas-fonctionnement:docs/FONCTIONNEMENT.md`) et dire à l'utilisateur s'il est devenu exact. Ne pas merger la PR 7 sans son accord.
