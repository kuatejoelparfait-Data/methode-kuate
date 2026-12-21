import path from 'node:path'
import fs from 'fs-extra'
import type { AiConfig } from './index.js'
import { readCycle } from '../cycle/index.js'
import { parseFences, isStrayBlock, FENCE_LINE, NESTED_WARNING } from '../spec/extract.js'
import { TruncatedResponseError, InterruptedResponseError, maxTokensFor, isCut, isRefused, refusedError } from './limits.js'

export interface RunAgentOptions {
  agentId: string
  task: string
  cwd: string
  aiConfig: AiConfig
  onChunk?: (chunk: string) => void
}

export interface RunAgentResult {
  content: string
  agentId: string
  task: string
}

export interface DetectedFile {
  filename: string
  content: string
  language: string
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function buildSystemPrompt(agentPrompt: string, memoryContext: string): string {
  return `${agentPrompt}

---

## Contexte projet actuel (Méthode KUATE)

${memoryContext}

---

## RÈGLE ABSOLUE — Format des fichiers générés

Pour CHAQUE fichier de code que tu génères, utilise OBLIGATOIREMENT ce format exact :
- La PREMIÈRE ligne du bloc doit être le chemin du fichier en commentaire
- Un bloc séparé par fichier
- Chemin relatif depuis la racine du projet

\`\`\`typescript
// src/auth/middleware.ts
import { Request, Response, NextFunction } from 'express'
// ...reste du code...
\`\`\`

\`\`\`typescript
// src/types/auth.ts
export interface JwtPayload {
  userId: string
}
\`\`\`

NE PAS mettre de texte entre le \`\`\` et le chemin.
NE PAS mettre le chemin après le code.
Le chemin TOUJOURS en première ligne avec // ou #.
Entoure les documents Markdown de CINQ backticks (ils contiennent des blocs de code).

Réponds directement avec le code — pas de préambule.
Après tous les blocs de code, résume les commandes d'installation si nécessaires.`
}

async function loadAgentPrompt(cwd: string, agentId: string): Promise<string> {
  const agentPath = path.join(cwd, '.kuate', 'agents', `${agentId}.md`)
  if (!fs.existsSync(agentPath)) {
    throw new Error(`Agent "${agentId}" introuvable dans .kuate/agents/. Lancez kuate init d'abord.`)
  }
  return fs.readFile(agentPath, 'utf-8')
}

async function loadMemoryContext(cwd: string): Promise<string> {
  const contextDir = path.join(cwd, '.kuate', 'context')
  const sections = ['memory', 'architecture', 'business', 'constraints', 'glossary']
  const lines: string[] = []

  for (const sec of sections) {
    const filePath = path.join(contextDir, `${sec}.md`)
    if (!fs.existsSync(filePath)) continue
    const content = (await fs.readFile(filePath, 'utf-8')).trim()
    if (!content) continue
    // memory.md est un journal : les entrées récentes sont en bas, on garde la fin.
    const all = content.split('\n')
    const preview = sec === 'memory' && all.length > 20
      ? ['(…)', ...all.slice(-20)].join('\n')
      : all.slice(0, 8).join('\n')
    lines.push(`### ${sec.toUpperCase()}\n${preview}`)
  }

  const notes = (await readCycle(cwd)).notes.slice(-5)
  if (notes.length > 0) {
    lines.push(`### AJUSTEMENTS DU CYCLE\n${notes.map(n => `- ${n.text}`).join('\n')}`)
  }

  return lines.length > 0 ? lines.join('\n\n') : '*(mémoire vide — lancez kuate memory seed)*'
}

// ── SSE streaming parsers ─────────────────────────────────────────────────────

/** Passe chaque charge utile JSON du flux à `onData`, dernière ligne comprise. */
async function readSse(response: Response, onData: (payload: unknown) => void): Promise<void> {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let done = false

  try {
    while (!done) {
      let value: Uint8Array | undefined
      try {
        ({ done, value } = await reader.read())
      } catch (err) {
        throw new InterruptedResponseError((err as Error).message)
      }
      buffer += done ? `${decoder.decode()}\n` : decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const data = line.slice(6).trim()
        if (data === '[DONE]') continue
        let payload: unknown
        try {
          payload = JSON.parse(data)
        } catch {
          continue // ligne SSE non JSON
        }
        onData(payload)
      }
    }
  } finally {
    // Libère la connexion, même quand le traitement d'un événement échoue.
    await reader.cancel().catch(() => undefined)
  }
}

/** La réponse n'est complète que si le provider a annoncé une fin normale. */
function assertComplete(stopReason: string | null, model: string): void {
  if (!stopReason) throw new InterruptedResponseError('fin du flux avant la fin de la réponse')
  if (isCut(stopReason)) throw new TruncatedResponseError(maxTokensFor(model))
  if (isRefused(stopReason)) throw refusedError(stopReason)
}

async function streamAnthropic(
  apiKey: string,
  model: string,
  system: string,
  userMessage: string,
  onChunk: (chunk: string) => void,
): Promise<string> {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokensFor(model),
      stream: true,
      system,
      messages: [{ role: 'user', content: userMessage }],
    }),
  })

  if (!response.ok) {
    const err = await response.text()
    throw new Error(`Anthropic API ${response.status}: ${err.slice(0, 300)}`)
  }

  let fullContent = ''
  let stopReason: string | null = null

  await readSse(response, payload => {
    const event = payload as {
      type: string
      delta?: { type?: string; text?: string; stop_reason?: string | null }
      error?: { type?: string; message?: string }
    }
    if (event.type === 'error') {
      throw new InterruptedResponseError(event.error?.message ?? event.error?.type ?? 'erreur du provider')
    }
    stopReason = event.delta?.stop_reason ?? stopReason
    if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
      const chunk = event.delta.text ?? ''
      fullContent += chunk
      onChunk(chunk)
    }
  })

  assertComplete(stopReason, model)
  return fullContent
}

async function streamOpenAI(
  apiKey: string,
  model: string,
  system: string,
  userMessage: string,
  onChunk: (chunk: string) => void,
): Promise<string> {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokensFor(model),
      stream: true,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userMessage },
      ],
    }),
  })

  if (!response.ok) {
    const err = await response.text()
    throw new Error(`OpenAI API ${response.status}: ${err.slice(0, 300)}`)
  }

  let fullContent = ''
  let stopReason: string | null = null

  await readSse(response, payload => {
    const event = payload as {
      choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>
      error?: { message?: string }
    }
    if (event.error) throw new InterruptedResponseError(event.error.message ?? 'erreur du provider')
    stopReason = event.choices?.[0]?.finish_reason ?? stopReason
    const chunk = event.choices?.[0]?.delta?.content ?? ''
    if (chunk) {
      fullContent += chunk
      onChunk(chunk)
    }
  })

  assertComplete(stopReason, model)
  return fullContent
}

// ── File detection ────────────────────────────────────────────────────────────

// Chemin en commentaire : 1re ligne du bloc, puis (// ou # sans indentation) 2e ou 3e ligne.
const FIRST_LINE_PATH = /^\s*(?:\/\/|#|<!--|\/\*)\s*([\w./\\-]+\.[A-Za-z]\w*)\s*(?:-->|\*\/)?\s*$/
const LATER_LINE_PATH = /^(?:\/\/|#)\s*([\w./\\-]+\.[A-Za-z]\w*)\s*$/
// Chemin avant le bloc : titre, ligne en gras, ou chemin seul (éventuellement après « libellé : »).
const BEFORE_PATHS = [
  /^#{1,6}\s+(?:.*?[\s`*(])?([\w./\\-]+\.[A-Za-z]\w*)[`*)]*\s*:?$/,
  /\*\*`?([\w./\\-]+\.[A-Za-z]\w*)`?\s*:?\*\*\s*:?$/,
  /^(?:[-+*]\s+|\d+\.\s+)?(?:.*:[*\s]*)?[`*]*([\w./\\-]+\.[A-Za-z]\w*)[`*]*\s*:?$/,
]

// Dans un bloc Markdown, « # Next.js » est un titre : « # » n'y désigne qu'un chemin avec « / » ou un document.
const MARKDOWN = /^(?:md|markdown)$/i
const DOC_NAME = /[/\\]|\.(?:md|markdown|mdx|txt)$/i

// Un bloc shell contient des commandes : hors 1re ligne, il ne peut viser qu'un script de son type.
const SHELL_SCRIPTS: Record<string, RegExp> = {
  bash: /\.sh$/i, sh: /\.sh$/i, shell: /\.sh$/i, zsh: /\.sh$/i, console: /\.sh$/i,
  powershell: /\.ps1$/i, ps1: /\.ps1$/i,
  cmd: /\.(bat|cmd)$/i, bat: /\.(bat|cmd)$/i,
}

export function detectFilesInOutput(content: string): DetectedFile[] {
  return detectFilesWithWarnings(content).files
}

/** Comme detectFilesInOutput, avec les avertissements de découpage (réponse tronquée, blocs imbriqués). */
export function detectFilesWithWarnings(content: string): { files: DetectedFile[]; warnings: string[] } {
  const found: (DetectedFile & { rank: number })[] = []
  const { fences, warnings } = parseFences(content)

  const nested = () => { if (!warnings.includes(NESTED_WARNING)) warnings.push(NESTED_WARNING) }

  for (const fence of fences) {
    const { info, body, before } = fence
    const language = /^\w+/.exec(info)?.[0] ?? 'text'
    const script = SHELL_SCRIPTS[language.toLowerCase()]
    const add = (rank: number, filename: string, lines: string[]) =>
      found.push({ rank, filename, content: lines.join('\n').trim(), language })
    const pathIn = (line: string, pattern: RegExp): string | undefined => {
      const name = pattern.exec(line)?.[1]
      const heading = MARKDOWN.test(language) && line.trim().startsWith('#')
      return name && !(heading && !DOC_NAME.test(name)) ? name : undefined
    }

    const first = pathIn(body[0] ?? '', FIRST_LINE_PATH)
    if (first) { add(1, first, body.slice(1)); continue }
    if (isStrayBlock(fence, LATER_LINE_PATH)) { nested(); continue }

    const allowed = (name: string) => !script || script.test(name)
    let at = body.findIndex((line, i) => {
      const name = i > 0 && i < 3 ? pathIn(line, LATER_LINE_PATH) : undefined
      return name !== undefined && allowed(name)
    })
    // Après une ligne de clôture, le chemin appartient à un bloc intérieur, pas à celui-ci.
    const inner = at > 0 && body.slice(0, at).some(line => FENCE_LINE.test(line))
    if (inner) at = -1
    if (at > 0) { add(2, pathIn(body[at], LATER_LINE_PATH)!, body.filter((_, i) => i !== at)); continue }

    const title = BEFORE_PATHS.map(re => re.exec(before)).find(Boolean)?.[1]
    if (title && allowed(title)) add(3, title, body)
    else if (inner) nested()
  }

  // Le chemin le plus explicite l'emporte quand deux blocs désignent le même fichier.
  const seen = new Set<string>()
  const files = found
    .sort((a, b) => a.rank - b.rank)
    .filter(f => f.content && !seen.has(f.filename) && seen.add(f.filename))
    .map(({ filename, content, language }) => ({ filename, content, language }))
  return { files, warnings }
}

// ── Main runner ───────────────────────────────────────────────────────────────

export async function runAgent(options: RunAgentOptions): Promise<RunAgentResult> {
  const { agentId, task, cwd, aiConfig, onChunk } = options

  const [agentPrompt, memoryContext] = await Promise.all([
    loadAgentPrompt(cwd, agentId),
    loadMemoryContext(cwd),
  ])

  const system = buildSystemPrompt(agentPrompt, memoryContext)
  const onChunkSafe = onChunk ?? (() => undefined)

  const apiKey = aiConfig.provider === 'anthropic'
    ? (aiConfig.anthropicKey ?? process.env.ANTHROPIC_API_KEY ?? '')
    : (aiConfig.openaiKey ?? process.env.OPENAI_API_KEY ?? '')

  if (!apiKey) {
    throw new Error(`Clé API manquante pour ${aiConfig.provider}. Lancez kuate config ai.`)
  }

  let content: string
  if (aiConfig.provider === 'anthropic') {
    content = await streamAnthropic(apiKey, aiConfig.model, system, task, onChunkSafe)
  } else {
    content = await streamOpenAI(apiKey, aiConfig.model, system, task, onChunkSafe)
  }

  return { content, agentId, task }
}
