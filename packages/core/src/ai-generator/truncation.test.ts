import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { reviewSpecDocument, reviewCodeOutput, planProjectTasks, TruncatedResponseError, maxTokensFor } from './index.js'
import type { AiConfig } from './index.js'
import { runAgent } from './runner.js'

const ANTHROPIC: AiConfig = { provider: 'anthropic', model: 'claude-haiku-4-5-20251001', anthropicKey: 'sk-ant-test' }
const OPENAI: AiConfig = { provider: 'openai', model: 'gpt-4-turbo', openaiKey: 'sk-test' }

const sse = (...events: unknown[]) =>
  new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(''))

const textDelta = { type: 'content_block_delta', delta: { type: 'text_delta', text: 'début' } }
const stopped = (reason: string) => ({ type: 'message_delta', delta: { stop_reason: reason } })

function stubFetch(response: () => Response) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => response())
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const sentBody = (fetchMock: ReturnType<typeof stubFetch>) => JSON.parse(fetchMock.mock.calls[0][1].body as string)

describe('réponses coupées', () => {
  let cwd: string

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'kuate-trunc-'))
    await fs.outputFile(path.join(cwd, '.kuate', 'agents', 'dev.md'), 'Tu es un développeur.')
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await fs.remove(cwd)
  })

  const run = (aiConfig: AiConfig) => runAgent({ agentId: 'dev', task: 'code', cwd, aiConfig })

  it('maxTokensFor borne gpt-4-turbo à 4096, 16000 sinon', () => {
    expect(maxTokensFor('gpt-4-turbo')).toBe(4096)
    expect(maxTokensFor('claude-haiku-4-5-20251001')).toBe(16000)
  })

  it('rejette un flux Anthropic terminé par max_tokens', async () => {
    const fetchMock = stubFetch(() => sse(textDelta, stopped('max_tokens'), { type: 'message_stop' }))
    const promise = run(ANTHROPIC)
    await expect(promise).rejects.toThrow(TruncatedResponseError)
    await expect(promise).rejects.toThrow(
      "Réponse de l'IA coupée (limite de 16000 tokens) : rien n'a été écrit. Découpez la tâche ou changez de modèle.",
    )
    expect(sentBody(fetchMock).max_tokens).toBe(16000)
  })

  it('accepte un flux Anthropic terminé normalement', async () => {
    stubFetch(() => sse(textDelta, stopped('end_turn')))
    await expect(run(ANTHROPIC)).resolves.toMatchObject({ content: 'début' })
  })

  it('rejette un flux OpenAI terminé par length', async () => {
    const fetchMock = stubFetch(() => sse(
      { choices: [{ delta: { content: 'début' } }] },
      { choices: [{ delta: {}, finish_reason: 'length' }] },
    ))
    await expect(run(OPENAI)).rejects.toThrow(TruncatedResponseError)
    expect(sentBody(fetchMock).max_tokens).toBe(4096)
  })

  it('rejette une réponse JSON Anthropic coupée', async () => {
    const fetchMock = stubFetch(() => Response.json({ stop_reason: 'max_tokens', content: [{ text: '{"issues":[' }] }))
    await expect(reviewSpecDocument({ phase: 'K', reviewerPrompt: 'r', doc: 'd' }, ANTHROPIC))
      .rejects.toThrow(TruncatedResponseError)
    expect(sentBody(fetchMock).max_tokens).toBe(16000)
  })

  it('rejette une réponse JSON OpenAI coupée', async () => {
    stubFetch(() => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{"tasks":[' } }] }))
    await expect(planProjectTasks('ctx', [], OPENAI)).rejects.toThrow(TruncatedResponseError)
  })

  it("reviewCodeOutput n'approuve pas une revue coupée", async () => {
    stubFetch(() => Response.json({ stop_reason: 'max_tokens', content: [{ text: '{' }] }))
    await expect(reviewCodeOutput('code', 'tâche', ANTHROPIC)).rejects.toThrow(TruncatedResponseError)
  })
})
