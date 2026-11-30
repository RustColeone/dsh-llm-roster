// Who is speaking, for anything that shows an agent: one answer, from what DSH itself records for every agent, so no
// plugin has to tell the roster anything. A session (or a bot, a subagent, an external runtime) is known by its facts:
//
//   - `preset`: the agent preset it runs (`claude-code`, `dsh-hub-mochi`), and `presetName`, its display name
//   - `runtime`: an external runtime's name, when there is one (dsh-external-agents', the subagent providers')
//   - `provider` and `model`: the model route it thinks with (`codex` / `gpt-6.1-sol`, `antigravity` / `claude-…`)
//
// They are read in this order, and the first that names a character wins:
//
//   1. the brand words of its runtime or preset (models.json's `brands`: "claude code", "codex", "antigravity"…)
//   2. its model, as the roster's cards know it (the lineup, `models`, the id's family, the provider's own models)
//   3. the brand words of its provider route
//
// Nothing found is no face: what shows the agent keeps its own look. The face is the character's at the model's tier
// (by the words in its id), or the model's own picture when it is that model's character and you chose one.
import { brandOf, CHARACTERS, defaultArt, MODELS, RARITY, tierOf, TIERS } from './roster.js'

export { brandOf }

const FACT = 200 // a fact is a short text: longer ones are cut
const fact = value => typeof value === 'string' && value.trim() ? value.trim().slice(0, FACT) : null
/** The facts of an agent, as given: only short texts. */
export function factsOf (given = {}) {
  const facts = {}
  for (const key of ['preset', 'presetName', 'runtime', 'provider', 'model']) {
    const value = fact(given?.[key])
    if (value) facts[key] = value
  }
  return facts
}

/** Who these facts are: `{ character, tier, by }`, or null for an agent of no known character. */
export function whoOf (given) {
  const facts = factsOf(given)
  const tier = facts.model ? tierOf(facts.model) : MODELS.fallback
  const named = brandOf(facts.runtime, facts.preset, facts.presetName)
  if (named) return { character: named, tier: modelTier(facts, named) ?? tier, by: 'preset' }
  // (its model alone here: the brand of its provider route is the last word, below)
  const art = facts.model ? defaultArt(facts.provider ?? '', facts.model, { brands: false }) : null
  if (art) {
    const [character, at] = art.split('/')
    return { character, tier: TIERS.includes(at) ? at : tier, by: 'model' }
  }
  const route = brandOf(facts.provider)
  if (route) return { character: route, tier, by: 'provider' }
  return null
}

/** The model's own tier, when its card is `character`'s (the lineup's word on it beats the words in its id). */
function modelTier (facts, character) {
  if (!facts.model) return null
  const art = defaultArt(facts.provider ?? '', facts.model, { brands: false })
  return art && art.split('/')[0] === character ? art.split('/')[1] : null
}

/**
 * The appearance layer over a roster: who an agent is and how it looks in the art pack in use.
 *
 * @param roster the roster (plugin/roster.js): its pack and pictures
 * @param options.facts async sessionId → the facts DSH records for it (null when it cannot be read)
 */
export function createAppearance (roster, { facts: sessionFacts = async () => null } = {}) {
  const listeners = new Set()

  /** An agent's appearance from its facts: who it is, its names, and the pictures (files of the pack in use). */
  function of (given) {
    const facts = factsOf(given)
    const who = whoOf(facts)
    if (!who) return null
    const look = roster.look()
    const { character, tier, by } = who
    let face = look.tierFace(character, tier)
    let art = look.tierArt(character, tier)
    // the model's own pictures, when it is the model's character (your choice for that model, or the pack's)
    if (facts.model && roster.whoOf(facts.provider ?? '', facts.model).character === character) {
      const own = roster.artOf(facts.provider ?? '', facts.model).art
      art = own ?? art
      face = roster.faceOf(facts.provider ?? '', facts.model, own ?? art) ?? face
    }
    const about = look.character(character)
    const level = look.tier(tier)
    return {
      character, tier, rarity: RARITY[tier], by,
      name: about.name, names: about.names ?? {}, tierName: level.name, tierNames: level.names ?? {},
      face, art, pack: look.id, stamp: look.stamp ?? null,
      facts,
    }
  }

  return {
    of,
    /** A session's appearance, from what DSH records for it (its preset and model), or null. */
    async session (sessionId) {
      if (typeof sessionId !== 'string' || !sessionId) return null
      const found = await sessionFacts(sessionId).catch(() => null)
      return found ? of(found) : null
    },
    /** The facts DSH records for a session, as the appearance reads them. */
    facts: sessionId => sessionFacts(sessionId).catch(() => null),
    /** Every character, with her name and her face and card at each tier: for a picker. */
    cast () {
      const look = roster.look()
      return CHARACTERS.map(character => ({
        character, ...look.character(character),
        faces: Object.fromEntries(TIERS.map(tier => [tier, look.tierFace(character, tier)])),
        art: Object.fromEntries(TIERS.map(tier => [tier, look.tierArt(character, tier)])),
      }))
    },
    /** A picture's file on disk and its type (a face or card's file, as `of` gives it), for one serving it itself. */
    picture: file => roster.image({ art: file }),
    /** Be told when appearances may have changed (the pack in use, a picture chosen): returns the way to stop. */
    subscribe (listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    changed,
  }

  function changed () {
    for (const listener of [...listeners]) {
      try { listener() } catch { /* a listener's own trouble */ }
    }
  }
}
