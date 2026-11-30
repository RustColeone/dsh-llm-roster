// DeepSeek Harness plugin: a character roster for DSH's models. The server half (server.js) keeps your picks of art,
// serves the pictures and the Artificial Analysis rankings, and asks providers about your account (their live model
// list, your balance) with the key DSH keeps for them, which never leaves the server. The client half (client.js) is
// the avatar beside the composer's model picker and the roster it opens, and the faces of DSH's sessions.
//
// Who an agent is and how it looks (plugin/appearance.js) is for anything that shows one: DSH's web page (the
// session rows and header, client.js), dsh-go (plugin/dsh-go.js), the routes (`/api/llm-roster.appearance`), and other
// plugins, through the `agentAppearance` service (optional: a plugin that injects `agentAppearance?` works without the
// roster, and nothing has to tell the roster anything).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dshGo } from './dsh-go.js'
import { watch } from './failures.js'
import { createRoster, serve } from './server.js'

export const name = 'llm-roster'

/** DSH's home, as @deepseek-ai/dsh-home-paths resolves it: $DSH_HOME (with ~ expanded), else ~/.dsh. */
export function dshHome (env = process.env) {
  const set = String(env.DSH_HOME ?? '').trim()
  if (!set) return path.join(os.homedir(), '.dsh')
  return path.resolve(set === '~' ? os.homedir() : set.replace(/^~(?=[/\\])/, os.homedir()))
}

/** DSH's own version: the package of the program running it (@deepseek-ai/dsh), found from where it runs; null when it
 * cannot be told. */
export function dshVersion (start = process.argv[1]) {
  let folder
  try { folder = path.dirname(fs.realpathSync(start)) } catch { return null }
  for (let up = 0; up < 6; up++, folder = path.dirname(folder)) {
    try {
      const found = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'))
      if (found?.name === '@deepseek-ai/dsh' && typeof found.version === 'string') return found.version
    } catch { /* no package here: the folder above */ }
  }
  return null
}

/** The agent presets' names, read again at most every half minute. */
function presetNames (ctx) {
  let names = new Map()
  let read = 0
  return async () => {
    if (Date.now() - read < 30000) return names
    read = Date.now()
    try {
      const rows = await ctx.get?.('agentPresets')?.list?.()
      names = new Map((rows ?? []).filter(row => row?.id).map(row => [row.id, row.name ?? null]))
    } catch { /* no presets here */ }
    return names
  }
}

/** What DSH records for a session, as the appearance reads it, without waking the session: its agent preset (and the
 * preset's name), and the model its next step uses (else its last one, else DSH's default). Null when DSH cannot say. */
export function sessionFactsFrom (ctx, names = presetNames(ctx)) {
  return async sessionId => {
    const controller = ctx.get?.('sessionController')
    if (!controller?.projections || typeof sessionId !== 'string' || !sessionId) return null
    const read = await controller.projections({ sessionId }, AbortSignal.timeout(3000))
    if (!read) return null
    const values = read.values ?? {}
    const preset = typeof values.agentPreset === 'string' && values.agentPreset ? values.agentPreset : null
    let selection = values.modelSelection?.next ?? values.modelSelection?.lastUsed ?? null
    if (!selection?.model) {
      try { selection = ctx.get?.('agentDefaultModel')?.currentSelection?.() ?? null } catch { selection = null }
    }
    return {
      preset, presetName: preset ? (await names()).get(preset) ?? null : null,
      provider: selection?.provider ?? null, model: selection?.model ?? null,
    }
  }
}

/** Settings, in the profile's cordis.patch.yml: `aliases` ({ 'provider/model' or 'model': Artificial Analysis slug })
 * for a model whose id is not the one they measure it under, and `aaKeyEnv`, the reference holding your Artificial
 * Analysis key (else ARTIFICIAL_ANALYSIS_API_KEY or AA_API_TOKEN). */
export function apply (ctx, config = {}) {
  const work = createRoster(path.join(dshHome(), 'llm-roster'), {
    sessionFacts: sessionFactsFrom(ctx),
    aliases: config.aliases ?? {},
    aaKeyEnv: config.aaKeyEnv,
    dshVersion: dshVersion(),
    // A credential reference: DSH's store (what its Models page saves), then the environment.
    resolve: async reference => {
      const credentials = ctx.get?.('credentials')
      if (credentials) {
        try {
          const hit = await credentials.resolve(reference)
          if (hit?.value) return hit.value
        } catch { /* not a name the store reads: the environment */ }
      }
      return process.env[reference] || undefined
    }
  })
  ctx.inject(['connection'], scope => serve(scope.connection, work))
  // who an agent is and how it looks, for other plugins (the hub's bots, say): one neutral contract, versioned
  const appearance = work.appearance
  if (typeof ctx.provide === 'function') ctx.effect(() => ctx.provide('agentAppearance', {
    version: 1,
    of: facts => appearance.of(facts),
    session: sessionId => appearance.session(sessionId),
    cast: () => appearance.cast(),
    picture: file => appearance.picture(file),
    pins: () => appearance.pins(),
    pin: (preset, character) => appearance.pin(preset, character),
    subscribe: listener => appearance.subscribe(listener),
  }), 'llm-roster: agentAppearance')
  // dsh-go's native places, on a host with its bridge
  dshGo(ctx, work)
  // every model call DSH makes passes by (`llm/stream`), untouched: one that fails is kept with its reason, one that
  // succeeds lets its provider's and model's failures go, and may drop the summon's ✦
  ctx.on('llm/stream', (options, next) => watch(next, options, work.failures, call => work.stars.earn(call)))
}
