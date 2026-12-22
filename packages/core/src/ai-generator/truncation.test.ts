import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { reviewSpecDocument, reviewCodeOutput, planProjectTasks, generateContextWithAI, TruncatedResponseError, InterruptedResponseError, maxTokensFor } from './index.js'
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
    vi.unstubAllEnvs()
    await fs.remove(cwd)
  })

  const run = (aiConfig: AiConfig) => runAgent({ agentId: 'dev', task: 'code', cwd, aiConfig })

  it('maxTokensFor borne gpt-4-turbo à 4096, 16000 sinon', () => {
    expect(maxTokensFor('gpt-4-turbo')).toBe(4096)
    expect(maxTokensFor('gpt-4-turbo-2024-04-09')).toBe(4096)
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
    const fetchMock = stubFetch(() => Response.json({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"issues":[' }] }))
    await expect(reviewSpecDocument({ phase: 'K', reviewerPrompt: 'r', doc: 'd' }, ANTHROPIC))
      .rejects.toThrow(TruncatedResponseError)
    expect(sentBody(fetchMock).max_tokens).toBe(16000)
  })

  it('rejette une réponse JSON OpenAI coupée', async () => {
    stubFetch(() => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{"tasks":[' } }] }))
    await expect(planProjectTasks('ctx', [], OPENAI)).rejects.toThrow(TruncatedResponseError)
  })

  it("reviewCodeOutput n'approuve pas une revue coupée", async () => {
    stubFetch(() => Response.json({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{' }] }))
    await expect(reviewCodeOutput('code', 'tâche', ANTHROPIC)).rejects.toThrow(TruncatedResponseError)
  })

  const openaiDelta = { choices: [{ delta: { content: 'début' }, finish_reason: null }] }

  it.each([
    ['Anthropic : événement error', ANTHROPIC, [textDelta, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }], 'Overloaded'],
    ['OpenAI : charge utile error', OPENAI, [openaiDelta, { error: { message: 'server_error' } }], 'server_error'],
    ['Anthropic : flux fermé sans stop_reason', ANTHROPIC, [textDelta], 'fin du flux'],
    ['OpenAI : flux fermé sans finish_reason', OPENAI, [openaiDelta], 'fin du flux'],
  ])('rejette un flux interrompu (%s)', async (_name, config, events, detail) => {
    stubFetch(() => sse(...events))
    const promise = run(config)
    await expect(promise).rejects.toThrow(InterruptedResponseError)
    await expect(promise).rejects.toThrow("Réponse de l'IA interrompue")
    await expect(promise).rejects.toThrow(detail)
  })

  it.each([
    ['Anthropic refusal', ANTHROPIC, [textDelta, stopped('refusal')]],
    ['OpenAI content_filter', OPENAI, [{ choices: [{ delta: { content: 'début' } }] }, { choices: [{ delta: {}, finish_reason: 'content_filter' }] }]],
  ])('rejette une réponse refusée en flux (%s)', async (_name, config, events) => {
    stubFetch(() => sse(...events))
    await expect(run(config)).rejects.toThrow(InterruptedResponseError)
  })

  it.each([
    ['Anthropic refusal', ANTHROPIC, { stop_reason: 'refusal', content: [{ type: 'text', text: '{}' }] }],
    ['OpenAI content_filter', OPENAI, { choices: [{ finish_reason: 'content_filter', message: { content: '{}' } }] }],
  ])('rejette une réponse JSON refusée (%s)', async (_name, config, body) => {
    stubFetch(() => Response.json(body))
    await expect(reviewCodeOutput('code', 'tâche', config)).rejects.toThrow(InterruptedResponseError)
  })

  it('libère le flux quand son traitement échoue', async () => {
    const cancel = vi.fn()
    stubFetch(() => new Response(new ReadableStream({
      start: c => c.enqueue(new TextEncoder().encode('data: {"type":"error","error":{"message":"Overloaded"}}\n\n')),
      cancel,
    })))
    await expect(run(ANTHROPIC)).rejects.toThrow('Overloaded')
    expect(cancel).toHaveBeenCalled()
  })

  it('rejette une connexion coupée en cours de flux', async () => {
    stubFetch(() => new Response(new ReadableStream({ pull: c => c.error(new TypeError('terminated')) })))
    await expect(run(ANTHROPIC)).rejects.toThrow(InterruptedResponseError)
  })

  it('lit le dernier événement sans saut de ligne final', async () => {
    stubFetch(() => new Response(`data: ${JSON.stringify(textDelta)}\n\ndata: ${JSON.stringify(stopped('end_turn'))}`))
    await expect(run(ANTHROPIC)).resolves.toMatchObject({ content: 'début' })
  })

  it('traite model_context_window_exceeded comme une coupure', async () => {
    stubFetch(() => sse(textDelta, stopped('model_context_window_exceeded')))
    await expect(run(ANTHROPIC)).rejects.toThrow(TruncatedResponseError)
    stubFetch(() => Response.json({ stop_reason: 'model_context_window_exceeded', content: [{ type: 'text', text: '{}' }] }))
    await expect(reviewCodeOutput('code', 'tâche', ANTHROPIC)).rejects.toThrow(TruncatedResponseError)
  })

  it('lit le premier bloc texte, après un bloc de réflexion', async () => {
    stubFetch(() => Response.json({ stop_reason: 'end_turn', content: [
      { type: 'thinking', thinking: '…' },
      { type: 'text', text: '{"approved":false,"issues":["x"]}' },
    ] }))
    await expect(reviewCodeOutput('code', 'tâche', ANTHROPIC)).resolves.toMatchObject({ approved: false, issues: ['x'] })
  })

  it.each([
    ['Anthropic', ANTHROPIC, { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '…' }] }],
    ['OpenAI', OPENAI, { choices: [{ finish_reason: 'stop', message: { content: '' } }] }],
  ])("reviewCodeOutput n'approuve pas un texte vide (%s)", async (_name, config, body) => {
    stubFetch(() => Response.json(body))
    await expect(reviewCodeOutput('code', 'tâche', config)).rejects.toThrow(InterruptedResponseError)
  })

  it.each([
    ['anthropic', ANTHROPIC, 'ANTHROPIC_API_KEY', { stop_reason: 'max_tokens', content: [{ type: 'text', text: '{}' }] }],
    ['openai', OPENAI, 'OPENAI_API_KEY', { choices: [{ finish_reason: 'length', message: { content: '{}' } }] }],
  ])('generateContextWithAI rejette une réponse coupée (%s)', async (_name, config, env, body) => {
    vi.stubEnv(env, 'sk-test')
    stubFetch(() => Response.json(body))
    const ctx = { project: 'demo', method: 'agile', domains: ['dev'], lang: 'fr' }
    await expect(generateContextWithAI(ctx, config)).rejects.toThrow(TruncatedResponseError)
  })
})
