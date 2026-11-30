// A model DSH reaches several ways is one card (plugin/client.js `mergeWays`), loaded as DSH's module loader would,
// React stubbed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const { mergeWays } = (() => {
  let registration
  new Function('window', fs.readFileSync(new URL('../plugin/client.js', import.meta.url), 'utf8'))({ __ModuleLoader__: { load: found => { registration = found } } })
  return registration.factory(name => (name === 'react' ? { createElement () {} } : {}))
})()

const model = (provider, id) => ({ provider, providerName: provider, id, name: id, source: 'catalog' })
// an API-key provider (Models & keys'), not an account or a plugin's own sign-in
const keyed = provider => ['anthropic', 'openai', 'openrouter', 'deepseek-official'].includes(provider)
const ways = card => (card.routes ?? [card]).map(route => route.provider)

test('a subscription and an API key to the same model: one card, the way of no key first', () => {
  const cards = mergeWays([model('anthropic', 'claude-opus-5-5'), model('claude', 'claude-opus-5-5'), model('anthropic', 'claude-haiku-5-5')], { keyed })
  assert.equal(cards.length, 2)
  assert.deepEqual(ways(cards[0]), ['anthropic', 'claude'])
  assert.equal(cards[0].provider, 'claude')
  assert.equal(cards[1].routes, undefined, 'a model reached one way has no ways to choose')
})

test('the way the session uses, else the one you chose, else the default', () => {
  const models = [model('claude', 'claude-opus-5-5'), model('anthropic', 'claude-opus-5-5')]
  assert.equal(mergeWays(models, { keyed, via: { 'claude-opus-5-5': 'anthropic' } })[0].provider, 'anthropic')
  assert.equal(mergeWays(models, { keyed, via: { 'claude-opus-5-5': 'anthropic' }, current: { provider: 'claude', model: 'claude-opus-5-5' } })[0].provider, 'claude')
  assert.equal(mergeWays(models, { keyed, via: { 'claude-opus-5-5': 'gone' } })[0].provider, 'claude', 'a way no longer there: the default')
})

test('matched across providers by name: OpenRouter\'s vendor and dots, DeepSeek\'s account and key', () => {
  const cards = mergeWays([model('openai', 'gpt-5.4'), model('codex', 'gpt-5.4'), model('openrouter', 'openai/gpt-5.4'),
    model('deepseek-official', 'deepseek-v4-pro'), model('deepseek-account', 'deepseek-v4-pro')], { keyed })
  assert.deepEqual(cards.map(ways), [['openai', 'codex', 'openrouter'], ['deepseek-official', 'deepseek-account']])
  assert.deepEqual(cards.map(card => card.provider), ['codex', 'deepseek-account'])
  assert.equal(mergeWays([model('openrouter', 'openai/gpt-5.4'), model('openai', 'gpt-5.4')], { keyed })[0].id, 'openai/gpt-5.4', 'the way\'s own id')
})

test('a provider listing the same model twice keeps both: ways are by provider', () => {
  const cards = mergeWays([model('openai', 'gpt-5.4'), model('openai', 'gpt-5-4'), model('codex', 'gpt-5.4')], { keyed })
  assert.deepEqual(cards.map(ways), [['openai', 'codex'], ['openai']])
})

test('different models stay apart: an alias is not the model it may stand for', () => {
  const cards = mergeWays([model('anthropic', 'claude-opus-5-5'), model('claude-code-cli', 'opus'), model('antigravity', 'claude-opus-5-5-high')], { keyed })
  assert.equal(cards.length, 3)
  assert.ok(cards.every(card => !card.routes))
})
