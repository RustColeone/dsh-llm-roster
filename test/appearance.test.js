// The appearance layer: who an agent is from the facts DSH records for it (as the community plugins that bring Claude
// Code, Codex, Antigravity and others leave them), how it looks, and its routes.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { brandOf, createAppearance, whoOf } from '../plugin/appearance.js'
import { Roster } from '../plugin/roster.js'
import { createRoster, ROUTES, serve } from '../plugin/server.js'

let folder
beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-roster-look-')) })
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }))

const who = (facts, pins) => {
  const found = whoOf(facts, pins)
  return found ? `${found.character}/${found.tier} by ${found.by}` : null
}

describe('who an agent is, from its facts', () => {
  test('brand words are whole words, the first named wins', () => {
    assert.equal(brandOf('Claude Code (external)'), 'claude')
    assert.equal(brandOf('codex-cli'), 'gpt')
    assert.equal(brandOf('antigravity'), 'gemini')
    assert.equal(brandOf('agy'), 'gemini')
    assert.equal(brandOf('trae'), 'doubao')
    assert.equal(brandOf('cc'), 'claude')
    assert.equal(brandOf('accent'), null) // not "cc" inside a word
    assert.equal(brandOf('coder'), null)
    assert.equal(brandOf('standard'), null)
    assert.equal(brandOf('claude-vs-codex'), 'claude')
    assert.equal(brandOf('', null, 'Codex'), 'gpt') // the first text that names one
  })

  test('DSH\'s own sessions: by their model', () => {
    assert.equal(who({ preset: 'standard', provider: 'deepseek-account', model: 'deepseek-v4-pro' }), 'deepseek/high by model')
    assert.equal(who({ provider: 'deepseek-official', model: 'deepseek-flash' }), 'deepseek/chibi by model')
    assert.equal(who({ provider: 'openrouter', model: 'moonshotai/kimi-k3' }), 'kimi/high by model')
  })

  test('external runtimes (dsh-external-agents, subagent-claude-code and -codex): by their preset, at the model\'s tier', () => {
    // a runtime's catalog names models by short aliases the roster's cards do not know
    assert.equal(who({ preset: 'claude-code', provider: 'claude-code', model: 'opus' }), 'claude/high by preset')
    assert.equal(who({ preset: 'claude-code', provider: 'claude-code', model: 'sonnet' }), 'claude/middle by preset')
    assert.equal(who({ preset: 'codex', provider: 'codex', model: 'gpt-6.1-sol' }), 'gpt/high by preset')
    assert.equal(who({ runtime: 'gemini-cli', model: 'flash' }), 'gemini/chibi by preset')
    assert.equal(who({ preset: 'ext-trae', presetName: 'Trae' }), 'doubao/middle by preset')
  })

  test('subscription and account routes (agy2dsh, dsh-plugin-subscriptions): the model says who, else the route', () => {
    // Antigravity serves Claude and Gemini both: the model decides
    assert.equal(who({ provider: 'antigravity', model: 'claude-sonnet-5-5' }), 'claude/middle by model')
    assert.equal(who({ provider: 'antigravity', model: 'gemini-3.8-flash' }), 'gemini/chibi by model')
    assert.equal(who({ provider: 'codex', model: 'gpt-6-luna' }), 'gpt/chibi by model')
    assert.equal(who({ provider: 'claude', model: 'claude-opus-5-5' }), 'claude/high by model')
    assert.equal(who({ provider: 'grok', model: 'grok-code-fast-1' }), 'grok/chibi by model')
    // a model id that says nothing: the route
    assert.equal(who({ provider: 'codex', model: 'auto' }), 'gpt/middle by provider')
  })

  test('the hub\'s bots: a bot named for a brand is that character, any other by its model', () => {
    assert.equal(who({ preset: 'dsh-hub-deepseek', presetName: 'DeepSeek (hub)', provider: 'deepseek-account', model: 'deepseek-flash' }),
      'deepseek/chibi by preset')
    assert.equal(who({ preset: 'dsh-hub-mochi', presetName: 'Mochi (hub)', provider: 'deepseek-account', model: 'deepseek-flash' }),
      'deepseek/chibi by model')
  })

  test('your pin wins; a pin to no character is let go', () => {
    assert.equal(who({ preset: 'dsh-hub-mochi', model: 'deepseek-flash' }, { 'dsh-hub-mochi': 'kimi' }), 'kimi/chibi by pin')
    assert.equal(who({ preset: 'codex', model: 'gpt-6.1-sol' }, { codex: 'claude' }), 'claude/high by pin')
    assert.equal(who({ preset: 'x', model: 'deepseek-flash' }, { x: 'nobody' }), 'deepseek/chibi by model')
  })

  test('nothing known: no one (no guest face)', () => {
    assert.equal(who({}), null)
    assert.equal(who({ preset: 'standard' }), null)
    assert.equal(who({ preset: 'coder', provider: 'my-gateway', model: 'phi-5' }), null)
    assert.equal(who({ provider: 'copilot', model: 'auto' }), null)
  })

  test('facts are short texts: anything else is left out', () => {
    assert.equal(who({ preset: 42, model: ['claude'] }), null)
    assert.equal(who({ model: 'x'.repeat(300) + ' claude' }), null)
  })
})

describe('how an agent looks', () => {
  test('the pack\'s face at the tier, the model\'s own picture when you chose one, the names the pack gives', () => {
    const roster = new Roster(folder)
    roster.seedPacks()
    const look = createAppearance(roster)
    const claude = look.of({ preset: 'claude-code', model: 'opus' })
    assert.equal(claude.character, 'claude')
    assert.equal(claude.tier, 'high')
    assert.equal(claude.rarity, 'SSR')
    assert.equal(claude.by, 'preset')
    assert.equal(claude.face, roster.look().tierFace('claude', 'high'))
    assert.equal(claude.art, roster.look().tierArt('claude', 'high'))
    assert.ok(claude.name && typeof claude.name === 'string')
    assert.ok(claude.tierName)
    assert.equal(look.of({ preset: 'standard' }), null)

    // a model whose face you chose wears it, wherever it shows
    const face = roster.look().choices('deepseek', 'face').at(-1)
    roster.pick('deepseek-account/deepseek-flash', { face })
    assert.equal(look.of({ provider: 'deepseek-account', model: 'deepseek-flash' }).face, face)
    assert.equal(look.of({ preset: 'dsh-hub-deepseek', provider: 'deepseek-account', model: 'deepseek-flash' }).face, face)
    // (but not when the agent is someone else)
    assert.notEqual(look.of({ preset: 'codex', model: 'deepseek-flash' }).face, face)
  })

  test('pins: kept in the roster\'s file, and the listeners told', () => {
    const roster = new Roster(folder)
    const look = createAppearance(roster)
    let told = 0
    const stop = look.subscribe(() => { told++ })
    look.pin('dsh-hub-mochi', 'kimi')
    assert.equal(told, 1)
    assert.deepEqual(new Roster(folder).pins(), { 'dsh-hub-mochi': 'kimi' })
    assert.equal(look.of({ preset: 'dsh-hub-mochi', model: 'deepseek-flash' }).character, 'kimi')
    look.pin('dsh-hub-mochi', null)
    assert.deepEqual(new Roster(folder).pins(), {})
    assert.throws(() => look.pin('dsh-hub-mochi', 'nobody'), RangeError)
    assert.throws(() => look.pin('a b', 'kimi'), RangeError)
    stop()
    look.pin('x', 'gpt')
    assert.equal(told, 2)
  })

  test('a session, by the facts DSH records for it', async () => {
    const roster = new Roster(folder)
    const look = createAppearance(roster, { facts: async id => id === 's1' ? { preset: 'codex', provider: 'codex', model: 'gpt-6-luna' } : null })
    assert.equal((await look.session('s1')).character, 'gpt')
    assert.equal(await look.session('s2'), null)
    assert.equal(await look.session(''), null)
  })

  test('the cast: every character with her faces', () => {
    const cast = createAppearance(new Roster(folder)).cast()
    const kimi = cast.find(found => found.character === 'kimi')
    assert.ok(kimi.name)
    assert.ok(kimi.faces.high)
  })
})

describe('the routes', () => {
  /** The routes as DSH's `connection.fetch` would hold them. */
  function routes (options = {}) {
    const table = new Map()
    const work = createRoster(folder, { fetch: async () => Response.json({}), ...options })
    serve({ fetch: { register: ({ path: where, methods, fetch }) => { for (const method of methods) table.set(`${method} ${where}`, fetch) } } }, work)
    const call = async (method, where, { query = '', body } = {}) => {
      const handle = table.get(`${method} ${where}`)
      assert.ok(handle, `${method} ${where}`)
      const response = await handle(new Request(`http://localhost${where}${query}`, { method,
        ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }))
      return { status: response.status, body: await response.json() }
    }
    return { call, work }
  }

  test('appearance: by facts or by session, with the picture\'s address; pins; the cast', async () => {
    const { call } = routes({ sessionFacts: async id => id === 'live' ? { preset: 'claude-code', model: 'opus' } : null })
    const many = await call('POST', ROUTES.appearance, { body: { items: [
      { preset: 'codex', model: 'gpt-6.1-sol' }, { session: 'live' }, { session: 'gone' }, { preset: 'standard' }] } })
    assert.equal(many.status, 200)
    assert.deepEqual(many.body.items.map(found => found?.character ?? null), ['gpt', 'claude', null, null])
    assert.match(many.body.items[0].faceUrl, /^api\/llm-roster\.image\?art=gpt%2F[^&]+&size=thumb$/)
    assert.match(many.body.items[0].artUrl, /^api\/llm-roster\.image\?art=gpt%2F/)

    const one = await call('GET', ROUTES.appearance, { query: '?session=live' })
    assert.equal(one.body.appearance.character, 'claude')
    const byFacts = await call('GET', ROUTES.appearance, { query: '?preset=dsh-hub-mochi&provider=deepseek-account&model=deepseek-flash' })
    assert.equal(byFacts.body.appearance.character, 'deepseek')
    assert.equal((await call('GET', ROUTES.appearance, { query: '?preset=standard' })).body.appearance, null)

    assert.equal((await call('POST', ROUTES.pin, { body: { preset: 'dsh-hub-mochi', character: 'kimi' } })).body.pins['dsh-hub-mochi'], 'kimi')
    assert.equal((await call('GET', ROUTES.appearance, { query: '?preset=dsh-hub-mochi&model=deepseek-flash' })).body.appearance.character, 'kimi')
    assert.equal((await call('POST', ROUTES.pin, { body: { preset: 'dsh-hub-mochi', character: 'nobody' } })).status, 400)
    assert.deepEqual((await call('POST', ROUTES.pin, { body: { preset: 'dsh-hub-mochi', character: null } })).body.pins, {})

    const cast = await call('GET', ROUTES.cast)
    assert.ok(cast.body.cast.length >= 10)
    assert.match(cast.body.cast[0].faces.high, /\//)
    assert.ok(cast.body.cast[0].faceUrls.high.startsWith('api/llm-roster.image?art='))

    assert.equal((await call('POST', ROUTES.appearance, { body: { items: 'no' } })).status, 400)
  })
})
