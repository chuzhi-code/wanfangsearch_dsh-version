/**
 * Offline verification harness for the Wanfang plugin.
 *
 * Runs the real plugin code against a local mock of the Wanfang open platform,
 * so request construction, response parsing, rendering, pagination, field
 * fallback, trend aggregation and full-text saving are all exercised without an
 * AppKey or network access.
 *
 * Run: node test/harness.mjs
 */
import http from 'node:http'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { apply } from '../index.js'
import { LOCAL_FILE } from '../lib/config.js'
import { buildQuery, normalizeDocument } from '../lib/format.js'

let failures = 0
let checks = 0

/** Assert one condition with a label. */
function check(label, condition, detail) {
  checks += 1
  if (condition) {
    console.log(`  ok   ${label}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
}

/** Assert two values are deeply equal. */
function equal(label, actual, expected) {
  check(label, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected })
}

/** Build a stand-in Cordis context that captures tool registrations and prompt sections. */
function makeCtx() {
  const tools = new Map()
  const sections = []
  return {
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
    map: tools,
    sections,
  }
}

/** The mock platform: records requests and serves documented response shapes. */
function startMockPlatform() {
  const seen = []
  const yearCounts = { 2020: 5, 2021: 12, 2022: 30, 2023: 44, 2024: 51 }
  const documents = [
    {
      resource_type: 'Periodical',
      fields: {
        Id: 'dbch202004054',
        Title: ['人工智能在医学影像中的应用'],
        Type: 'Periodical',
        PublishYear: 2023,
        Creator: ['张三', '李四'],
        PeriodicalTitle: ['中国医学影像学杂志'],
        Keywords: ['人工智能', '医学影像'],
        Abstract: ['本文综述了深度学习在医学影像诊断中的进展。'],
        CitedCount: 37,
        DownloadCount: 512,
        IsOA: true,
        HasFulltext: true,
        DOI: '10.1234/demo',
      },
    },
    {
      resource_type: 'Thesis',
      fields: {
        Id: '1024500001',
        Title: ['基于深度学习的影像组学研究'],
        Type: 'Thesis',
        PublishYear: 2022,
        Creator: ['王五'],
        OriginalOrganization: ['清华大学'],
        Degree: ['博士'],
        Tutor: ['赵六'],
        Abstract: ['学位论文摘要示例。'],
      },
    },
  ]

  const server = http.createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined
    seen.push({ method: request.method, url: request.url, headers: request.headers, body })

    const json = (status, payload) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(payload))
    }

    if (request.url === '/openwanfang/getQuery' && request.method === 'POST') {
      if (request.headers['x-app-key'] !== 'test-key') {
        return json(401, {
          code: 'APPKEY_INVALID_FORMAT',
          message: 'AppKey 格式错误或校验未通过',
          guide: {
            action: 'CHECK_APPKEY',
            message: '请在开发者门户「我的订阅」中核对',
            links: [{ title: '我的订阅', url: 'https://ai.wfdata.com/subscriptions' }],
          },
        })
      }
      const query = String(body?.query ?? '')
      if (query.includes('FIELDERROR')
        && Array.isArray(body?.returned_fields)
        && body.returned_fields.includes('CorePeriodical')) {
        return json(400, { message: 'unknown field CorePeriodical' })
      }
      if (query.includes('PATENTISH')) {
        return json(200, {
          documents: [{
            resourceType: 'Patent',
            uid: 'patent-cursor',
            fields: {},
            Patent: {
              Id: 'ZL_CN202130436445.5_CN306917407S_20211102',
              Title: ['头灯(锂电池)'],
              Inventor: ['陈桂楠'],
              Applicant: ['陈桂楠'],
              PatentType: '外观设计',
              HasFulltext: true,
              // No IsOA / CitedCount / DownloadCount: these must normalize to null.
            },
          }],
          numFound: 1,
        })
      }
      const year = /PublishYear:(\d{4})/u.exec(query)
      if (year !== null) return json(200, { documents: [], num_found: yearCounts[year[1]] ?? 0 })
      const start = Number(body?.start ?? 0)
      if (start >= 42) return json(200, { documents: [], num_found: 42 })
      return json(200, { documents, num_found: 42 })
    }

    if (request.url === '/openwanfang/getDoc' && request.method === 'POST') {
      if (request.headers['x-app-key'] !== 'test-key') return json(401, { message: 'invalid app key' })
      if (body?.id === 'oa001') {
        return json(200, {
          resource_type: 'Periodical',
          id: 'oa001',
          fields: {
            Id: 'oa001',
            Title: ['开放获取论文'],
            PublishYear: 2024,
            Creator: ['作者甲'],
            PeriodicalTitle: ['开放获取期刊'],
            HasFulltext: true,
            IsOA: true,
            Fund: ['国家自然科学基金'],
            Abstract: ['这是一篇开放获取论文。'],
          },
        })
      }
      return json(200, { resource_type: 'Periodical', id: body?.id, fields: documents[0].fields })
    }

    if (request.url.startsWith('/openwanfang/fulltextDownload')) {
      response.writeHead(200, { 'content-type': 'application/pdf' })
      response.end(Buffer.from('%PDF-1.4 mock fulltext body'))
      return
    }

    if (request.url === '/htmlpage') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end('<!doctype html><html><body>请先登录/订阅</body></html>')
      return
    }

    json(404, { message: 'not found' })
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        seen,
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}

/** Locate the first value that cannot round-trip through JSON. */
function findInvalid(value, path = '$') {
  if (value === undefined) return `${path} is undefined`
  if (typeof value === 'number' && !Number.isFinite(value)) return `${path} is ${String(value)}`
  if (typeof value === 'function') return `${path} is a function`
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const finding = findInvalid(value[index], `${path}[${index}]`)
      if (finding !== undefined) return finding
    }
    return undefined
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      const finding = findInvalid(item, `${path}.${key}`)
      if (finding !== undefined) return finding
    }
  }
  return undefined
}

/** Invoke one captured tool and return its value. */
async function run(ctx, name, args) {
  const tool = ctx.map.get(name)
  if (tool === undefined) throw new Error(`tool ${name} was not registered`)
  const value = await tool.execute(args, { signal: new AbortController().signal })
  const invalid = findInvalid(value)
  check(`${name} returns lossless JSON`, invalid === undefined, invalid)
  return value
}

const hadLocalFile = existsSync(LOCAL_FILE)
const previousLocal = hadLocalFile ? readFileSync(LOCAL_FILE, 'utf8') : undefined

const mock = await startMockPlatform()
try {
  // ---------------------------------------------------------------- config
  console.log('\n[config] query builder and normalization')
  equal('plain keywords are parenthesized', buildQuery({ query: '人工智能' }), '(人工智能)')
  equal('year range clause', buildQuery({ query: 'x', yearStart: 2020, yearEnd: 2024 }), '(x) AND PublishYear:[2020 TO 2024]')
  equal('open flag clause', buildQuery({ query: 'x', openAccessOnly: true }), '(x) AND IsOA:true')
  const normalized = normalizeDocument({ resource_type: 'Periodical', fields: { Id: ['a1'], Title: ['T'], Creator: 'A', IsOA: 'true', PublishYear: '2021' } })
  check('scalar field becomes one-element list', Array.isArray(normalized.authors) && normalized.authors[0] === 'A', normalized.authors)
  check('boolean-ish field parsed', normalized.isOA === true, normalized.isOA)

  console.log('\n[config] live response shapes (type-keyed documents and protobuf wrappers)')
  const typed = normalizeDocument({
    resourceType: 'Periodical',
    uid: 'cursor==',
    fields: {},
    Periodical: { Id: 'jtyy202011594', Title: ['AI在医疗影像领域应用'], PublishYear: 2020, IsOA: false, HasFulltext: true, Creator: ['朱婷婷', '黄文生'], CitedCount: 2, DownloadCount: 129 },
  })
  equal('type-keyed title read', typed.title, 'AI在医疗影像领域应用')
  equal('type-keyed year read', typed.year, 2020)
  equal('type-keyed hasFulltext read', typed.hasFulltext, true)
  equal('type-keyed collection derived', typed.collection, 'OpenPeriodical')
  equal('type-keyed authors read', typed.authors, ['朱婷婷', '黄文生'])

  const wrapped = normalizeDocument({
    resourceType: 'Thesis',
    uid: 'cursor2==',
    fields: {
      Id: { stringValue: '1024500001' },
      Title: { listValue: { values: [{ stringValue: '基于深度学习的影像组学' }] } },
      PublishYear: { intValue: '2019' },
      HasFulltext: { boolValue: true },
      OriginalOrganization: { listValue: { values: [{ stringValue: '清华大学' }] } },
      Abstract: { listValue: { values: [] } },
    },
  })
  equal('wrapped id read', wrapped.id, '1024500001')
  equal('wrapped title read', wrapped.title, '基于深度学习的影像组学')
  equal('wrapped year read', wrapped.year, 2019)
  equal('wrapped source read', wrapped.source, '清华大学')
  equal('wrapped collection derived', wrapped.collection, 'OpenThesis')
  equal('empty wrapped list gives empty abstract', wrapped.abstract, '')

  const patent = normalizeDocument({
    resourceType: 'Patent',
    uid: 'p1',
    fields: {},
    Patent: {
      Id: 'ZL_CN202130436445.5_CN306917407S_20211102',
      Title: ['头灯(锂电池)'],
      Inventor: ['陈桂楠'],
      Applicant: ['陈桂楠'],
      PatentType: '外观设计',
      LegalStatus: '权利终止',
      ApplicationDate: '2021-07-10 00:00:00',
      PublishYear: 2021,
      HasFulltext: true,
    },
  })
  equal('patent collection derived', patent.collection, 'OpenPatent')
  equal('patent inventor mapped', patent.inventors, ['陈桂楠'])
  equal('patent authors fall back to inventor', patent.authors, ['陈桂楠'])
  equal('patent type mapped', patent.patentType, '外观设计')
  check('patent url built', patent.url.includes('/patent/'), patent.url)

  const standard = normalizeDocument({
    resourceType: 'Standard',
    uid: 's1',
    fields: {},
    Standard: {
      Id: 'ISO 16269-4-2010',
      StandardNO: 'ISO 16269-4-2010',
      Title: ['数据的统计说明.第4部分'],
      Status: '现行',
      IssueOrganization: ['IX-ISO'],
      StandardOrganization: '国际标准化组织标准',
      Keywords: ['数据处理'],
      ApplyDate: '2010-10-15 00:00:00',
      PublishYear: 2010,
    },
  })
  equal('standard collection derived', standard.collection, 'OpenStandard')
  equal('standard status mapped', standard.standardStatus, '现行')
  equal('standard issuer mapped', standard.issueOrganization, ['IX-ISO'])
  check('standard url encodes the id', standard.url.includes('standard/ISO%2016269-4-2010'), standard.url)

  console.log('\n[wanfang_setup] status without a key')
  {
    rmSync(LOCAL_FILE, { force: true })
    const ctx = makeCtx()
    apply(ctx, {})
    const value = await run(ctx, 'wanfang_setup', { action: 'status' })
    check('reports no key', value.appKeyConfigured === false, value)
    check('mentions apply URL', value.text.includes('ai.wfdata.com'), value.text)
    const failed = await run(ctx, 'wanfang_search', { query: 'x' }).then(() => undefined, (error) => error)
    check('search fails with AppKey hint', failed instanceof Error && failed.message.includes('AppKey'), failed?.message)
  }

  console.log('\n[wanfang_setup] set_key persists to the local file')
  {
    const ctx = makeCtx()
    apply(ctx, {})
    const value = await run(ctx, 'wanfang_setup', { action: 'set_key', value: 'test-key' })
    check('key now configured', value.appKeyConfigured === true, value)
    check('key masked', value.appKeyMasked === 'te***', value.appKeyMasked)
    check('local file written', existsSync(LOCAL_FILE))
    const again = await run(ctx, 'wanfang_setup', { action: 'status' })
    check('second call reads the file', again.sources.appKey === 'file', again.sources)
  }

  // ---------------------------------------------------------------- search
  console.log('\n[wanfang_search] request shape, parsing and rendering')
  {
    rmSync(LOCAL_FILE, { force: true })
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    const value = await run(ctx, 'wanfang_search', { query: '人工智能', year_start: 2020, year_end: 2024, rows: 10 })
    const request = mock.seen.filter((entry) => entry.url === '/openwanfang/getQuery').at(-1)
    check('sent X-App-Key', request.headers['x-app-key'] === 'test-key', request.headers['x-app-key'])
    equal('collections default to journals', request.body.collections, ['OpenPeriodical'])
    equal('query merges year filter', request.body.query, '(人工智能) AND PublishYear:[2020 TO 2024]')
    check('returned_fields requested', Array.isArray(request.body.returned_fields) && request.body.returned_fields.includes('PeriodicalTitle'))
    equal('total parsed', value.total, 42)
    equal('two items normalized', value.items.length, 2)
    equal('no next page when page not full', value.nextStart, null)
    const text = ctx.map.get('wanfang_search').output.render({}, value)[0].text
    check('render contains title', text.includes('人工智能在医学影像中的应用'), text.slice(0, 120))
    check('render contains OA tag', text.includes('OA'))
    check('render contains detail url', text.includes('d.wanfangdata.com.cn/periodical/dbch202004054'))
    check('render contains thesis degree', text.includes('博士'))

    const paged = await run(ctx, 'wanfang_search', { query: '人工智能', rows: 2 })
    equal('next page start when page is full', paged.nextStart, 2)
    const pagedText = ctx.map.get('wanfang_search').output.render({}, paged)[0].text
    check('render shows paging hint', pagedText.includes('start 设为 2'), pagedText.slice(-80))
  }

  console.log('\n[wanfang_search] a sparse patent result still serializes as lossless JSON')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    const value = await run(ctx, 'wanfang_search', { query: 'PATENTISH', collections: ['OpenPatent'] })
    equal('patent item returned', value.items.length, 1)
    equal('missing OA becomes null', value.items[0].isOA, null)
    equal('missing cited count becomes null', value.items[0].cited, null)
    const text = ctx.map.get('wanfang_search').output.render({}, value)[0].text
    check('patent rendering shows inventor', text.includes('发明人：陈桂楠'), text)
  }

  console.log('\n[wanfang_search] out-of-range page is reported as such, not as zero hits')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    const value = await run(ctx, 'wanfang_search', { query: '人工智能', start: 100 })
    equal('empty page kept total', value.total, 42)
    equal('no items', value.items.length, 0)
    const text = ctx.map.get('wanfang_search').output.render({}, value)[0].text
    check('says page is out of range', text.includes('本页为空'), text)
    check('does not claim zero hits', !text.includes('没有命中文献'), text)
  }

  console.log('\n[wanfang_search] unknown collection is rejected')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    const failed = await run(ctx, 'wanfang_search', { query: 'x', collections: ['Nope'] }).then(() => undefined, (error) => error)
    check('unknown library error lists valid ids', failed instanceof Error && failed.message.includes('OpenPeriodical'), failed?.message)
    const alias = await run(ctx, 'wanfang_search', { query: 'x', collections: ['学位论文'] })
    check('chinese alias resolved', alias.collections[0] === 'OpenThesis', alias.collections)
  }

  console.log('\n[wanfang_search] rich fields fall back to minimal fields on HTTP 400')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    const value = await run(ctx, 'wanfang_search', { query: 'FIELDERROR' })
    check('fallback flag set', value.fieldFallback === true, value)
    check('fallback still returns items', value.items.length === 2)
  }

  // ----------------------------------------------------------------- trend
  console.log('\n[wanfang_trend] yearly aggregation')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    const value = await run(ctx, 'wanfang_trend', { query: '大模型', year_start: 2020, year_end: 2024 })
    equal('five years counted', value.years.map((row) => row.year), [2020, 2021, 2022, 2023, 2024])
    equal('counts parsed', value.years.map((row) => row.count), [5, 12, 30, 44, 51])
    equal('total summed', value.total, 142)
    const text = ctx.map.get('wanfang_trend').output.render({}, value)[0].text
    check('render has table row', text.includes('| 2024 | 51 |'), text)
    check('render has peak highlight', text.includes('峰值年份 2024'))
  }

  console.log('\n[wanfang_trend] rejects an inverted range')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    const failed = await run(ctx, 'wanfang_trend', { query: 'x', year_start: 2024, year_end: 2020 }).then(() => undefined, (error) => error)
    check('range error thrown', failed instanceof Error && failed.message.includes('year_start'), failed?.message)
  }

  // ---------------------------------------------------------------- detail
  console.log('\n[wanfang_detail] metadata rendering')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    const value = await run(ctx, 'wanfang_detail', { id: 'oa001', collection: 'OpenPeriodical' })
    equal('id carried', value.id, 'oa001')
    equal('title parsed', value.title, '开放获取论文')
    equal('fulltext label', value.fulltext, '开放获取（IsOA）')
    const text = ctx.map.get('wanfang_detail').output.render({}, value)[0].text
    check('render has fund', text.includes('国家自然科学基金'), text)
    check('render has link', text.includes('d.wanfangdata.com.cn/periodical/oa001'))
  }

  // ------------------------------------------------------------- triggers
  console.log('\n[triggers] registration surface matches the documented trigger conditions')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    equal('exactly five tools registered', [...ctx.map.keys()].sort(), ['wanfang_detail', 'wanfang_search', 'wanfang_setup', 'wanfang_trend', 'wanfang_verify'])
    check('no download tool', !ctx.map.has('wanfang_download'))
    const section = ctx.sections.find((entry) => entry.name === 'tool:wanfang')
    check('trigger guidance section registered', section !== undefined, ctx.sections.map((entry) => entry.name))
    check('guidance names the tools', section.text.includes('wanfang_search') && section.text.includes('wanfang_trend'), section.text)
    check('guidance covers paper citation checks', section.text.includes('wanfang_verify') && section.text.includes('论文'), section.text)
    check('guidance forbids invented references', section.text.includes('禁止凭记忆编造'), section.text)
    check('guidance requires accessibility label', section.text.includes('可访问性'), section.text)
    check('guidance excludes non-literature asks', section.text.includes('不适用于'), section.text)
    check('guidance mentions the empty-result rule', section.text.includes('改写 PQ 检索式'), section.text)
    const search = ctx.map.get('wanfang_search')
    check('search description names the trend and detail hand-off', search.description.includes('wanfang_trend') && search.description.includes('wanfang_detail'))
    check('search schema requires query', JSON.stringify(search.parameters.required) === JSON.stringify(['query']), search.parameters.required)
    const setup = ctx.map.get('wanfang_setup')
    check('setup no longer offers download settings', !JSON.stringify(setup.parameters).includes('download'), setup.parameters)
  }

  // ---------------------------------------------------------------- verify
  console.log('\n[wanfang_verify] reference authenticity and accessibility checks')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    const value = await run(ctx, 'wanfang_verify', {
      items: [
        { title: '人工智能在医学影像中的应用', author: '张三', year: 2023, source: '中国医学影像学杂志', doi: '10.1234/demo' },
        { title: '人工智能在医学影像中的应用', year: 2019, source: '不存在的期刊' },
        { title: '人工智能在医学影像中的应用研究' },
        { title: '完全虚构的题名ZZZ' },
      ],
    })
    equal('four checks returned', value.summary.total, 4)
    equal('verified count', value.summary.verified, 1)
    equal('inconsistent count', value.summary.inconsistent, 1)
    equal('likely count', value.summary.likely, 1)
    equal('not found count', value.summary.notFound, 1)
    equal('exact title verified', value.items[0].status, 'verified')
    equal('verified matched id', value.items[0].matched.id, 'dbch202004054')
    equal('OA accessibility reported', value.items[0].accessibility, '开放获取（OA），可公开访问')
    equal('year mismatch detected', value.items[1].notes.some((note) => note.includes('年份不符')), true)
    equal('source mismatch detected', value.items[1].notes.some((note) => note.includes('刊名')), true)
    equal('partial title is only likely', value.items[2].status, 'likely')
    equal('bogus title not found', value.items[3].status, 'not_found')
    check('not-found records nearby-hits note', value.items[3].notes.some((note) => note.includes('相近记录')), value.items[3].notes)
    const text = ctx.map.get('wanfang_verify').output.render({}, value)[0].text
    check('render shows summary', text.includes('通过 1') && text.includes('字段不符 1'), text.slice(0, 120))
    check('render shows verified marker', text.includes('✅ 已在万方核实'), text)
    check('render warns not-found is not proof', text.includes('未收录不等于不存在'), text)
    check('render shows detail url', text.includes('d.wanfangdata.com.cn/periodical/dbch202004054'), text)
  }

  console.log('\n[wanfang_verify] validates its input')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'test-key', baseUrl: mock.baseUrl })
    const empty = await run(ctx, 'wanfang_verify', { items: [] }).then(() => undefined, (error) => error)
    check('empty items rejected', empty instanceof Error && empty.message.includes('items'), empty?.message)
    const missing = await run(ctx, 'wanfang_verify', { items: [{ author: '张三' }] }).then(() => undefined, (error) => error)
    check('missing title rejected', missing instanceof Error && missing.message.includes('title'), missing?.message)
  }

  // ------------------------------------------------------------ transport
  console.log('\n[transport] authentication and transport failures are readable')
  {
    const ctx = makeCtx()
    apply(ctx, { appKey: 'wrong-key', baseUrl: mock.baseUrl })
    const failed = await run(ctx, 'wanfang_search', { query: 'x' }).then(() => undefined, (error) => error)
    check('401 surfaced', failed instanceof Error, failed?.message)
    check('platform message surfaced', failed?.message.includes('AppKey 格式错误'), failed?.message)
    check('format hint surfaced', failed?.message.includes('应用ID_随机串_校验码'), failed?.message)
    check('guide link surfaced', failed?.message.includes('ai.wfdata.com/subscriptions'), failed?.message)
    check('error code surfaced', failed?.message.includes('APPKEY_INVALID_FORMAT'), failed?.message)

    const offline = makeCtx()
    apply(offline, { appKey: 'test-key', baseUrl: 'http://127.0.0.1:1' })
    const unreachable = await run(offline, 'wanfang_search', { query: 'x' }).then(() => undefined, (error) => error)
    check('network error explained', unreachable instanceof Error && unreachable.message.includes('无法连接'), unreachable?.message)
  }
} finally {
  await mock.close()
  if (hadLocalFile) {
    writeFileSyncSafe(LOCAL_FILE, previousLocal)
  } else {
    rmSync(LOCAL_FILE, { force: true })
  }
}

/** Restore a previously existing local override file. */
function writeFileSyncSafe(path, content) {
  try {
    writeFileSync(path, content, 'utf8')
  } catch {
    // Best effort: the harness already reported its checks.
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures > 0) {
  console.log(`${failures} check(s) failed`)
  process.exitCode = 1
}
