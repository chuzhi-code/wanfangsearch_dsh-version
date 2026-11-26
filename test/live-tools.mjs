/**
 * End-to-end live check of the final tool code.
 *
 * Builds a stand-in Cordis context, applies the real plugin, and calls the
 * registered tools against the real Wanfang platform with the stored AppKey.
 * This exercises exactly what DSH will execute after the bundle reloads, and
 * prints the rendered text the model would see.
 *
 * Run: node test/live-tools.mjs
 */
import { apply } from '../index.js'

const tools = new Map()
const sections = []
const ctx = {
  tools: {
    register(definition) {
      tools.set(definition.name, definition)
      return () => tools.delete(definition.name)
    },
  },
  systemPrompt: {
    section(section) {
      sections.push(section)
      return () => {}
    },
    getSectionOrder() {
      return 10
    },
  },
  get() {
    return undefined
  },
  effect(fn) {
    return fn()
  },
}

apply(ctx, {})

/** Invoke one tool and print its header plus rendered text. */
async function show(name, args) {
  const tool = tools.get(name)
  console.log(`\n=== ${name}${args.query === undefined ? '' : ` · ${args.query}`} ===`)
  try {
    const value = await tool.execute(args, { signal: AbortSignal.timeout(120000) })
    const blocks = tool.output.render(args, value)
    for (const block of blocks) console.log(block.text)
    return value
  } catch (error) {
    console.log(`ERROR: ${error.message}`)
    return undefined
  }
}

console.log(`registered tools: ${[...tools.keys()].join(', ')}`)
console.log(`prompt sections: ${sections.map((section) => section.name).join(', ')}`)

await show('wanfang_setup', { action: 'status' })
await show('wanfang_search', { query: '人工智能 AND 医学影像', year_start: 2022, year_end: 2025, rows: 3 })
await show('wanfang_search', { query: '大模型', collections: ['OpenThesis'], rows: 2, sort: 'year_desc' })
await show('wanfang_search', { query: '锂电池', collections: ['OpenPatent'], rows: 2 })
await show('wanfang_search', { query: '信息安全', collections: ['OpenStandard'], rows: 2 })
await show('wanfang_detail', { id: 'jtyy202011594', collection: 'OpenPeriodical' })
await show('wanfang_trend', { query: '人工智能 AND 医学影像', year_start: 2022, year_end: 2024 })
await show('wanfang_verify', {
  items: [
    { title: '深度学习模型半自动训练系统用于经胸超声心动图质量控制', year: 2019, source: '中华超声影像学杂志' },
    { title: '深度学习在量子计算中的应用研究' },
  ],
})
