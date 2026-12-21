/** La réponse de l'IA est incomplète : elle ne doit pas être écrite. */
export class IncompleteResponseError extends Error {
  /** `reason` : la cause seule, pour les appelants qui ont déjà écrit des fichiers. */
  constructor(readonly reason: string, advice: string) {
    super(`${reason} : rien n'a été écrit. ${advice}`)
    this.name = new.target.name
  }
}

/** La réponse a atteint la limite de tokens. */
export class TruncatedResponseError extends IncompleteResponseError {
  constructor(maxTokens: number) {
    super(`Réponse de l'IA coupée (limite de ${maxTokens} tokens)`, 'Découpez la tâche ou changez de modèle.')
  }
}

/** Le flux s'est arrêté avant la fin, ou la réponse ne contient aucun texte. */
export class InterruptedResponseError extends IncompleteResponseError {
  constructor(detail: string) {
    super(`Réponse de l'IA interrompue (${detail})`, 'Relancez la commande.')
  }
}

export function maxTokensFor(model: string): number {
  return model.startsWith('gpt-4-turbo') ? 4096 : 16000
}

const ANTHROPIC_CUT = ['max_tokens', 'model_context_window_exceeded']

export function isCut(stopReason: string | null | undefined): boolean {
  return stopReason === 'length' || ANTHROPIC_CUT.includes(stopReason ?? '')
}

/** Refus du provider (Anthropic `refusal`, OpenAI `content_filter`) : la réponse est inutilisable. */
export function isRefused(stopReason: string | null | undefined): boolean {
  return stopReason === 'refusal' || stopReason === 'content_filter'
}

export function refusedError(stopReason: string | null | undefined): InterruptedResponseError {
  return new InterruptedResponseError(`réponse refusée par le provider : ${stopReason}`)
}

export interface AnthropicMessage {
  content: Array<{ type: string; text?: string }>
  stop_reason?: string
}

export interface OpenAiCompletion {
  choices: Array<{ message: { content: string | null }; finish_reason?: string }>
}

function completeText(text: string, stopReason: string | undefined, maxTokens: number): string {
  if (isCut(stopReason)) throw new TruncatedResponseError(maxTokens)
  if (isRefused(stopReason)) throw refusedError(stopReason)
  if (!text.trim()) throw new InterruptedResponseError('réponse sans texte')
  return text.trim()
}

/** Texte d'une réponse non streamée ; le premier bloc peut être un bloc de réflexion. */
export function anthropicText(data: AnthropicMessage, maxTokens: number): string {
  return completeText(data.content.find(b => b.type === 'text')?.text ?? '', data.stop_reason, maxTokens)
}

export function openaiText(data: OpenAiCompletion, maxTokens: number): string {
  return completeText(data.choices[0]?.message?.content ?? '', data.choices[0]?.finish_reason, maxTokens)
}
