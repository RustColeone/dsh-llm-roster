// The roster in dsh-go: the strip and the panel, as dsh-go's bridge serves them. With dsh-go's plugin kit at hand
// (`DSH_GO_KIT`: its sdk/plugin-kit folder, from github.com/ccch1mneyyy/dsh-go), they also run in its test host, which
// answers like the bridge, and its views are checked with the app's own parser; without it those parts are skipped.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { dshGo, stripOf, whoView } from '../plugin/dsh-go.js'
import { createRoster } from '../plugin/server.js'

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const KIT = process.env.DSH_GO_KIT ?? ''
const kit = KIT && fs.existsSync(path.join(KIT, 'lib', 'testing.js'))
  ? { testing: await import(pathToFileURL(path.join(KIT, 'lib', 'testing.js')).href),
      views: await import(pathToFileURL(path.join(KIT, 'lib', 'view-check.js')).href) }
  : null

let folder
beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-roster-go-')) })
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }))

const SESSIONS = {
  claude: { preset: 'claude-code', presetName: 'Claude Code', provider: 'claude-code', model: 'opus' },
  mochi: { preset: 'dsh-hub-mochi', presetName: 'Mochi (hub)', provider: 'deepseek-account', model: 'deepseek-flash' },
  plain: { preset: null, provider: 'deepseek-account', model: 'deepseek-v4-pro' },
  nobody: { preset: 'standard', provider: 'my-gateway', model: 'phi-5' },
}
const roster = () => createRoster(folder, { fetch: async () => Response.json({}), sessionFacts: async id => SESSIONS[id] ?? null })

describe('what dsh-go is given', () => {
  test('the strip: name and rarity, 24 characters at most; none for no one', () => {
    const work = roster()
    const claude = work.appearance.of(SESSIONS.claude)
    const line = stripOf(claude, 'en-US')
    assert.equal(line.icon, 'featured')
    assert.match(line.text, / · SSR$/)
    assert.ok(line.text.length <= 24)
    assert.equal(stripOf(null, 'en-US'), null)
    assert.equal(stripOf({ ...claude, name: 'A very long character name indeed' }, 'en').text.length, 24)
  })

  test('the panel: who, what she thinks with, how she was known, and the characters to pin the preset to', () => {
    const work = roster()
    const found = work.appearance.of(SESSIONS.claude)
    const view = whoView({ found, facts: SESSIONS.claude, face: 'data:image/webp;base64,AAAA', cast: work.appearance.cast(), pins: {}, locale: 'en-US' })
    assert.equal(view.type, 'stack')
    assert.equal(view.children[0].type, 'row')
    assert.equal(view.children[0].children[0].type, 'image')
    const facts = view.children.find(child => child.type === 'keyValue').items
    assert.deepEqual(facts.map(([name]) => name), ['Thinks with', 'Agent preset', 'Known by'])
    assert.deepEqual(facts.at(-1), ['Known by', 'its preset'])
    const list = view.children.find(child => child.type === 'list')
    assert.equal(list.items.length, work.appearance.cast().length + 1)
    assert.deepEqual(list.items[0].action, { id: 'pin', args: { character: null } })
    // in Chinese
    const zh = whoView({ found, facts: SESSIONS.claude, face: null, cast: work.appearance.cast(), pins: {}, locale: 'zh-CN' })
    assert.equal(zh.children.find(child => child.type === 'keyValue').items.at(-1)[0], '识别依据')
    // no one known, and a chat with no preset
    const none = whoView({ found: null, facts: SESSIONS.nobody, face: null, cast: [], pins: {}, locale: 'en' })
    assert.equal(none.children[0].type, 'callout')
    const plain = whoView({ found: work.appearance.of(SESSIONS.plain), facts: SESSIONS.plain, face: null, cast: [], pins: {}, locale: 'en' })
    assert.ok(!plain.children.some(child => child.type === 'list'))
  })
})

describe('in dsh-go\'s test host, as the bridge serves it', { skip: kit ? false : 'DSH_GO_KIT is not set' }, () => {
  const host = () => {
    const made = kit.testing.createTestHost({ dir: REPO })
    const work = roster()
    dshGo(made.ctx, work)
    return { host: made, work }
  }

  test('the manifest: a strip that opens the panel, the panel in the chat\'s sheet and its details, no issues', () => {
    const { host: made } = host()
    const row = made.contributions()
    assert.equal(row.state, 'ok')
    assert.deepEqual(row.issues, [])
    assert.equal(row.contributes['composer.strip'][0].panel, 'who')
    assert.equal(row.contributes['composer.strip'][0].ready, true)
    assert.deepEqual(row.contributes.panels[0].placement, ['chat.panel', 'session.tab'])
    made.dispose()
  })

  test('the strip follows the chat: its character, another after a pin, none for no one', async () => {
    const { host: made, work } = host()
    const feed = made.subscribe('speaker', { sessionId: 'mochi' })
    await feed.settled
    for (let i = 0; i < 50 && !feed.data; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.match(feed.data.text, /^.+ · R$/) // DeepSeek, a chibi
    work.appearance.pin('dsh-hub-mochi', 'kimi')
    for (let i = 0; i < 50 && feed.history.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(feed.history.length, 2)
    assert.notEqual(feed.history[1].text, feed.history[0].text)
    feed.stop()
    const none = made.subscribe('speaker', { sessionId: 'nobody' })
    await none.settled
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.ok(!none.data?.text) // (no line: the app shows no strip)
    none.stop()
    assert.deepEqual(made.violations, [])
    made.dispose()
  })

  test('the panel renders in the app\'s parser, with her face inline, and a tap pins the preset', async () => {
    const { host: made, work } = host()
    for (const locale of ['en-US', 'zh-CN']) {
      for (const sessionId of Object.keys(SESSIONS)) {
        const { view, stats } = await made.view('who', { sessionId }, { locale })
        const parsed = kit.views.checkView(view, { budget: 'panel' })
        assert.ok(!parsed.fatal, `${sessionId} ${locale}`)
        assert.deepEqual(parsed.issues, [], `${sessionId} ${locale}`)
        assert.ok(stats.bytes <= 32768, `${sessionId}: ${stats.bytes} bytes`)
      }
    }
    const { view } = await made.view('who', { sessionId: 'claude' })
    assert.match(view.children[0].children[0].src, /^data:image\/(webp|png|jpeg);base64,/)

    const tap = await made.invoke('who', { surface: 'panel', action: 'pin', value: { character: 'gemini' }, scope: { sessionId: 'claude' }, locale: 'en-US' })
    assert.ok(tap.effects.some(effect => effect.type === 'toast'), JSON.stringify(tap.effects))
    assert.deepEqual(work.appearance.pins(), { 'claude-code': 'gemini' })
    const { view: after } = await made.view('who', { sessionId: 'claude' }, { locale: 'en-US' })
    assert.deepEqual(after.children.find(child => child.type === 'keyValue').items.at(-1), ['Known by', 'your choice'])
    await made.invoke('who', { surface: 'panel', action: 'pin', value: { character: null }, scope: { sessionId: 'claude' } })
    assert.deepEqual(work.appearance.pins(), {})
    // a chat with no preset has nothing to pin
    const plain = await made.invoke('who', { surface: 'panel', action: 'pin', value: { character: 'kimi' }, scope: { sessionId: 'plain' } })
    assert.ok(plain.effects.some(effect => effect.type === 'toast'))
    assert.deepEqual(work.appearance.pins(), {})
    assert.deepEqual(made.violations, [])
    made.dispose()
  })
})
