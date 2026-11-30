// The roster in dsh-go, the Android app for DSH, through its native plugin kit (the dsh-go bridge's `dshGo` service,
// on a host that has it; package.json's `dshGo` declares the places). dsh-go draws its own screens, so the roster
// gives it what to draw:
//
//   - composer.strip `speaker`: one line above the composer, who is talking in this chat (Claude · SSR); a tap opens
//   - panel `who` (the chat page's Plugins sheet, and Chat details › Plugins): her face, her name and tier, what she
//     thinks with, how the roster knew her, and the characters to show this chat's agent preset as instead (a pin, the
//     same as on DSH's web page)
//
// Who is talking is the appearance layer's word on the chat (plugin/appearance.js), from what DSH records for it. A
// chat of no known character shows no strip.
import fs from 'node:fs'

const POLL = 4000 // how often an open chat's strip looks again (a change of model or preset)
const FACE = 96 // the face's width in the panel, inline (a view is 32 KiB at most)
const INLINE = 20 * 1024 // a face without a thumbnail is inlined only this small

const WORDS = {
  en: {
    model: 'Thinks with', preset: 'Agent preset', by: 'Known by', none: 'The roster knows no character for this chat\'s agent.',
    'by.pin': 'your choice', 'by.preset': 'its preset', 'by.model': 'its model', 'by.provider': 'its provider',
    pinTitle: 'Show this preset as', auto: 'As the roster knows it', noPreset: 'This chat runs no agent preset, so it shows as its model.',
    pinned: 'Shown as {name}', unpinned: 'Shown as the roster knows it',
  },
  zh: {
    model: '模型', preset: '智能体预设', by: '识别依据', none: '角色库认不出这个对话的智能体。',
    'by.pin': '你的选择', 'by.preset': '预设', 'by.model': '模型', 'by.provider': '服务商',
    pinTitle: '把这个预设显示为', auto: '按角色库识别', noPreset: '这个对话没有智能体预设，按模型显示。',
    pinned: '显示为 {name}', unpinned: '按角色库识别显示',
  },
}
const langOf = locale => String(locale ?? '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
const say = (locale, key, values = {}) => (WORDS[langOf(locale)][key] ?? WORDS.en[key])
  .replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all)
/** A name in the app's language: the pack's names by language, else its own. */
const named = (name, names, locale) => {
  const tag = String(locale ?? '').toLowerCase()
  const entries = Object.entries(names ?? {})
  return entries.find(([key]) => key.toLowerCase() === tag)?.[1] ??
    entries.find(([key]) => key.toLowerCase().split('-')[0] === tag.split('-')[0])?.[1] ?? name
}

/** The strip's line for an appearance (24 characters at most), or null for none. */
export function stripOf (found, locale) {
  if (!found) return null
  const text = `${named(found.name, found.names, locale)} · ${found.rarity}`
  return { text: text.length > 24 ? `${text.slice(0, 23)}…` : text, icon: 'featured' }
}

/** The panel's view of a chat's appearance (`face`: its face inline, a data: URL, or null). */
export function whoView ({ found, facts, face, cast, pins, locale }) {
  const children = []
  if (found) {
    const title = { type: 'stack', children: [
      { type: 'text', text: `**${named(found.name, found.names, locale)}**` },
      { type: 'text', text: `${found.rarity} · ${named(found.tierName, found.tierNames, locale)}`, tone: 'muted' },
    ] }
    children.push(face ? { type: 'row', children: [{ type: 'image', src: face, alt: found.name, aspect: 1 }, title] } : title)
    const rows = []
    if (facts?.model) rows.push([say(locale, 'model'), facts.provider ? `${facts.model} (${facts.provider})` : facts.model])
    if (facts?.preset) rows.push([say(locale, 'preset'), facts.presetName ? `${facts.presetName}` : facts.preset])
    rows.push([say(locale, 'by'), say(locale, `by.${found.by}`)])
    children.push({ type: 'keyValue', items: rows })
  } else {
    children.push({ type: 'callout', text: say(locale, 'none'), tone: 'info' })
  }
  if (facts?.preset) {
    const pinned = pins?.[facts.preset] ?? null
    children.push({ type: 'text', text: `**${say(locale, 'pinTitle')}**` })
    children.push({ type: 'list', items: [
      { title: say(locale, 'auto'), icon: pinned ? 'refresh' : 'check', action: { id: 'pin', args: { character: null } } },
      ...cast.map(one => ({ title: named(one.name, one.names, locale), icon: pinned === one.character ? 'check' : 'user',
        action: { id: 'pin', args: { character: one.character } } })),
    ] })
  } else if (found) {
    children.push({ type: 'text', text: say(locale, 'noPreset'), tone: 'muted' })
  }
  return { type: 'stack', children }
}

/**
 * The roster's native part, on a host with the dsh-go bridge.
 *
 * @param ctx the plugin's context
 * @param work the roster (plugin/server.js): its appearance and thumbnails
 */
export function dshGo (ctx, work) {
  const appearance = work.appearance
  // (only on hosts with the bridge: never in the plugin's own inject, which would stop it everywhere else)
  ctx.inject(['dshGo'], scope => {
    const go = scope.dshGo

    /** A face inline: its small thumbnail, else the picture itself when it is small. */
    async function inline (file) {
      const found = file ? appearance.picture(file) : null
      if (!found) return null
      const small = await work.thumbs.of(found.file, FACE).catch(() => null)
      try {
        const bytes = fs.readFileSync(small ?? found.file)
        if (!small && bytes.length > INLINE) return null
        return `data:${small ? 'image/webp' : found.type};base64,${bytes.toString('base64')}`
      } catch { return null }
    }

    go.strip('speaker', (where, emit, caps) => {
      let last = null
      let stopped = false
      const look = async () => {
        const found = await appearance.session(where?.sessionId).catch(() => null)
        if (stopped) return
        const line = stripOf(found, caps?.locale)
        const key = JSON.stringify(line)
        if (key !== last) { last = key; emit(line) }
      }
      look()
      const timer = setInterval(look, POLL)
      timer.unref?.()
      const off = appearance.subscribe(() => { look() })
      return () => { stopped = true; clearInterval(timer); off() }
    })

    go.panel('who', {
      view: async (where, caps) => {
        const facts = await appearance.facts(where?.sessionId)
        const found = facts ? appearance.of(facts) : null
        return whoView({ found, facts, face: found ? await inline(found.face) : null, cast: appearance.cast(), pins: appearance.pins(),
          locale: caps?.locale })
      },
      actions: {
        pin: async (where, event) => {
          const facts = await appearance.facts(where?.sessionId)
          if (!facts?.preset) return { toast: say(event?.locale, 'noPreset') }
          const character = typeof event?.value?.character === 'string' ? event.value.character : null
          appearance.pin(facts.preset, character)
          go.refresh('who', where)
          const found = appearance.of(facts)
          return { toast: character && found ? say(event?.locale, 'pinned', { name: named(found.name, found.names, event?.locale) }) : say(event?.locale, 'unpinned') }
        },
      },
    })
    // a pin made elsewhere (DSH's web page), or another pack: the open panels again
    scope.effect(() => appearance.subscribe(() => { try { go.refresh('who') } catch { /* none open */ } }), 'llm-roster: dsh-go panels')
  })
}
