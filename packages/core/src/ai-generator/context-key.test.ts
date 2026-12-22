import { describe, it, expect, afterEach, vi } from 'vitest'
import { generateContextWithAI } from './index.js'

const context = { project: 'demo', method: 'agile', domains: ['dev'], lang: 'fr' }
const reply = JSON.stringify({ memory: 'm', architecture: 'a', business: 'b', constraints: 'c', glossary: 'g' })

describe('generateContextWithAI : clé enregistrée', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  const capture = (body: unknown) => {
    const headers: Record<string, string>[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
      headers.push(init.headers)
      return Response.json(body)
    }))
    return headers
  }

  it('Anthropic : envoie la clé de la configuration, sans variable d\'environnement', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', undefined)
    const headers = capture({ stop_reason: 'end_turn', content: [{ type: 'text', text: reply }] })

    await generateContextWithAI(context, { provider: 'anthropic', anthropicKey: 'test-fake', model: 'claude-haiku-4-5-20251001' })

    expect(headers[0]['x-api-key']).toBe('test-fake')
  })

  it('OpenAI : envoie la clé de la configuration, sans variable d\'environnement', async () => {
    vi.stubEnv('OPENAI_API_KEY', undefined)
    const headers = capture({ choices: [{ finish_reason: 'stop', message: { content: reply } }] })

    await generateContextWithAI(context, { provider: 'openai', openaiKey: 'test-fake', model: 'gpt-4o-mini' })

    expect(headers[0].Authorization).toBe('Bearer test-fake')
  })
})
