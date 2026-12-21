/** La réponse de l'IA a atteint la limite de tokens : elle est incomplète et ne doit pas être écrite. */
export class TruncatedResponseError extends Error {
  constructor(maxTokens: number) {
    super(`Réponse de l'IA coupée (limite de ${maxTokens} tokens) : rien n'a été écrit. Découpez la tâche ou changez de modèle.`)
    this.name = 'TruncatedResponseError'
  }
}

export function maxTokensFor(model: string): number {
  return model === 'gpt-4-turbo' ? 4096 : 16000
}
