import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import type { HistoryDetail, HistoryPage, TaskCardState } from '@relaydock/protocol'
import { createApp } from '../src/app.js'

function openCode(path: string, cwd: string) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE session_v2(id TEXT, directory TEXT, time_updated INTEGER);
    CREATE TABLE session_message(id TEXT,session_id TEXT,type TEXT,seq INTEGER,time_created INTEGER,data TEXT);
    CREATE TABLE session_part(message_id TEXT,ordinal INTEGER,data TEXT);
    INSERT INTO session_message VALUES
      ('a','ses_fixture','user',1,1,'{"text":"Original"}'),
      ('b','ses_fixture','assistant',2,2,'{"tokens":{"input":3,"output":0}}'),
      ('c','bad','user',1,1,'{');
    INSERT INTO session_part VALUES
      ('b',3,'{"type":"text","text":"Answer"}'),
      ('b',1,'{"type":"reasoning","text":"private"}'),
      ('b',2,'{"type":"tool","name":"read","state":{"status":"completed","content":[{"text":"result"}]}}');`)
  for (const id of ['ses_fixture', 'bad']) db.prepare('INSERT INTO session_v2 VALUES (?,?,?)').run(id, cwd, 123)
  return db
}

// Small length-delimited protobuf messages from the native SQLite step schema.
function field(key: number, value: string | Buffer) {
  const tag = key * 8 + 2
  const body = Buffer.from(value)
  return Buffer.concat([Buffer.from([...(tag < 128 ? [tag] : [(tag & 127) | 128, tag >> 7]), body.length]), body])
}
function agy(path: string) {
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE trajectory_meta(cascade_id TEXT);
    INSERT INTO trajectory_meta VALUES ('fixture-conversation');
    CREATE TABLE steps(idx INTEGER, step_type INTEGER, status INTEGER, step_payload BLOB)`)
  const insert = db.prepare('INSERT INTO steps VALUES (?,?,3,?)')
  insert.run(0, 14, field(19, field(2, 'Original')))
  insert.run(1, 132, Buffer.concat([
    field(5, field(4, Buffer.concat([field(1, 'a'), field(2, 'read'), field(3, 'src')]))),
    field(140, field(2, field(1, 'result')))
  ]))
  insert.run(2, 15, field(20, Buffer.concat([field(8, 'Answer'), field(3, 'private')])))
  db.close()
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'rd-import-'))
  const cwd = join(root, 'project')
  const dir = join(root, 'history')
  const data = join(root, 'data')
  await mkdir(join(cwd, '.git'), { recursive: true })
  await mkdir(join(dir, 'nested'), { recursive: true })
  const token = randomUUID()
  const env = {
    HOME: root, PATH: join(import.meta.dirname, 'fixtures') + ':' + process.env.PATH,
    RELAYDOCK_TOKEN: token, RELAYDOCK_DATA_DIR: data, RELAYDOCK_CODEX: '1',
    RELAYDOCK_OPENCODE: '1', RELAYDOCK_OPENCODE_MODEL: 'fixture/model',
    RELAYDOCK_ANTIGRAVITY: '1', RELAYDOCK_ANTIGRAVITY_MODEL: 'fixture-model',
    RELAYDOCK_CODEX_SESSIONS: join(dir, 'nested'), RELAYDOCK_OPENCODE_DB: join(root, 'source.db'),
    RELAYDOCK_ANTIGRAVITY_CONVERSATIONS: dir
  }
  const records = [
    { type: 'session_meta', payload: { id: '00000000-0000-0000-0000-000000000111', cwd } },
    { type: 'session_meta', payload: { id: 'parent' } },
    ...[
      { type: 'message', role: 'user', content: [{ text: 'Original ' + token }] },
      { type: 'function_call', call_id: 'a', name: 'read', arguments: 'src' },
      { type: 'function_call_output', call_id: 'a', output: 'result' },
      { type: 'reasoning', text: 'private' },
      { type: 'message', role: 'assistant', content: [{ text: 'Answer' }] }
    ].map(payload => ({ type: 'response_item', payload }))
  ]
  await writeFile(join(dir, 'nested/record.jsonl'), records.map(row => JSON.stringify(row)).join('\n'))
  await writeFile(join(dir, 'nested/bad.jsonl'), '{')
  agy(join(dir, 'native.db'))
  await writeFile(join(dir, 'bad.db'), 'broken')
  const db = openCode(env.RELAYDOCK_OPENCODE_DB, cwd)
  const hub = createApp(undefined, env)
  t.after(async () => { hub.shutdown(); db.close(); await rm(root, { recursive: true, force: true }) })
  const request = (path = '', input?: unknown) => hub.app.request('/api/history' + path, {
    headers: { Authorization: 'Bearer ' + token }, ...(input ? { method: 'POST', body: JSON.stringify(input) } : {})
  })
  return { hub, root, data, cwd, env, request }
}

test('token-only read-only index handles WAL, native steps, forks, corruption and paging', async t => {
  const { root, data, env, hub, request } = await fixture(t)
  async function files() {
    const names = await readdir(root, { recursive: true, withFileTypes: true })
    return Promise.all(names.filter(n => n.isFile()).map(n => readFile(join(n.parentPath, n.name))))
  }
  const originals = await files()
  assert.equal((await hub.app.request('/api/history')).status, 401)
  assert.equal((await createApp(undefined, {}).app.request('/api/history')).status, 404)
  assert.equal((await request('?limit=51')).status, 400)
  const page: HistoryPage = await (await request()).json()
  assert.equal(page.total, 3)
  assert.deepEqual(page.skipped, { opencode: 1, antigravity: 1, codex: 1 })
  assert.deepEqual((await (await request('?offset=1&limit=1')).json()).items, page.items.slice(1, 2))
  assert.ok(!JSON.stringify(page).includes(env.RELAYDOCK_TOKEN))
  for (const item of page.items) {
    const filtered: HistoryPage = await (await request('?provider=' + item.provider)).json()
    assert.deepEqual(filtered.items, [item])
    const result: HistoryDetail = await (await request('/' + item.id)).json()
    const { detail } = result
    assert.ok(!JSON.stringify(result).includes(env.RELAYDOCK_TOKEN))
    assert.doesNotMatch(JSON.stringify(result), /private|ses_fixture|fixture-conversation/)
    assert.match(detail.turns[0]!.prompt, /^Original/)
    assert.deepEqual(detail.blocks?.map(b => b.kind), ['tool', 'reply'])
    assert.equal(detail.tools[0]?.outputPreview, 'result')
    assert.match(JSON.stringify(detail.blocks), /Answer/)
    if (item.provider === 'opencode') assert.deepEqual(detail.task.turn.usage, { input_tokens: 3, output_tokens: 0 })
  }
  assert.deepEqual(hub.store.overview().tasks, [])
  assert.deepEqual(await readdir(data), [])
  assert.deepEqual(await files(), originals)
})

test('all CLI fixtures resume the original ID in place, or require a replacement for a missing workspace', async t => {
  const { request, hub, cwd, env } = await fixture(t)
  const page: HistoryPage = await (await request()).json()
  for (const item of page.items) {
    const path = '/' + item.id + '/resume'
    const instruction = 'resume-' + item.provider
    const missing = item.provider === 'antigravity'
    if (missing) assert.equal((await request(path, { instruction })).status, 409)
    const input = { instruction, cwd: missing ? cwd : '/ignored', idempotencyKey: 'resume' }
    const response = await request(path, input)
    assert.equal(response.status, 201)
    const task: TaskCardState = await response.json()
    const retry = await request(path, input)
    assert.equal(retry.status, 200)
    assert.equal((await retry.json()).deduplicated, true)
    const detail = () => hub.store.detail(task.id)!
    await t.waitFor(() => assert.equal(detail().task.status, 'completed'))
    assert.equal(detail().turns[1]?.prompt, instruction)
    assert.equal(detail().task.observedTurns, 1)
    assert.match(detail().turns[0]!.prompt, /^Original/)
    const name = item.provider === 'codex' ? 'hello world.txt' : 'sample.txt'
    assert.equal((await readFile(join(cwd, name), 'utf8')).trim(), instruction)
    assert.deepEqual(await readdir(join(cwd, '.git')), [])
  }
  const publicHub = createApp(undefined, { ...env, RELAYDOCK_TOKEN: undefined })
  assert.deepEqual(publicHub.store.overview().tasks, [])
  publicHub.shutdown()
})

test('missing sources are quiet and the default page never embeds transcript bodies', async t => {
  const root = await mkdtemp(join(tmpdir(), 'rd-pages-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const token = randomUUID()
  const headers = { Authorization: 'Bearer ' + token }
  async function list(offset: number) {
    const { app } = createApp(undefined, { HOME: root, RELAYDOCK_TOKEN: token })
    const res = await app.request('/api/history?offset=' + offset, { headers })
    return await res.json() as HistoryPage
  }
  const empty = await list(0)
  assert.equal(empty.total, 0)
  assert.deepEqual(empty.skipped, { codex: 0, opencode: 0, antigravity: 0 })
  const folder = join(root, '.codex/sessions/nested')
  await mkdir(folder, { recursive: true })
  for (let i = 0; i < 61; i++) {
    const records = [
      { type: 'session_meta', payload: { id: 'thread-' + i } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: 'Question ' + i }] } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ text: 'Private body' }] } }
    ]
    await writeFile(join(folder, i + '.jsonl'), records.map(e => JSON.stringify(e)).join('\n'))
  }
  const start = await list(0)
  assert.equal(start.total, 61)
  assert.equal(start.items.length, 15)
  assert.doesNotMatch(JSON.stringify(start), /Private body|thread-/)
  assert.equal((await list(60)).items.length, 1)
})

test('hide uses native source and session across scans, undo and restore leave all originals byte-identical', async t => {
  const { root, data, env, hub } = await fixture(t)
  const files = async () => {
    const all = await readdir(root, { recursive: true, withFileTypes: true })
    return Promise.all(all.filter(n => n.isFile() && n.parentPath !== data)
      .map(async n => [join(n.parentPath, n.name), await readFile(join(n.parentPath, n.name))]))
  }
  const originals = await files()
  let server = hub
  const headers = { Authorization: 'Bearer ' + env.RELAYDOCK_TOKEN }
  const list = async (params = ''): Promise<HistoryPage> =>
    (await server.app.request('/api/history' + params, { headers })).json()
  const change = (action: string, fields = {}) => server.app.request('/api/visibility', {
    method: 'POST', headers, body: JSON.stringify({ scope: 'history', action, ...fields })
  })
  const items = (await list()).items
  assert.equal((await list('?q=oriGINal&provider=codex')).total, 1)
  assert.equal((await list('?q=answer')).total, 0)
  assert.equal((await list('?q=Original&offset=1&limit=1')).items[0]?.id, items[1]?.id)
  const preview = await (await change('preview')).json()
  assert.equal(preview.count, 1)
  assert.equal((await list()).total, 3)
  const result = await (await change('confirm', { fingerprint: preview.fingerprint })).json()
  assert.equal(result.count, 1)
  assert.equal((await list('?provider=opencode')).total, 0)
  assert.equal((await change('undo', { operation: result.operation })).status, 200)
  for (const { id } of items) {
    assert.equal((await change('hide', { id })).status, 200)
    assert.equal((await server.app.request('/api/history/' + id, { headers })).status, 404)
  }
  const markers = JSON.parse(await readFile(join(data, 'visibility.json'), 'utf8'))
  assert.ok(markers.some((m: { source: string; external_id: string }) =>
    m.source === 'opencode' && m.external_id === 'ses_fixture'))
  assert.doesNotMatch(JSON.stringify(markers), /Original|Answer/)
  server.shutdown()
  server = createApp(undefined, env)
  t.after(() => server.shutdown())
  assert.equal((await list()).total, 0)
  assert.deepEqual((await list('?hidden=1')).items, items)
  for (const { id } of items) assert.equal((await change('restore', { id })).status, 200)
  assert.deepEqual((await list()).items, items)
  assert.deepEqual(await files(), originals)
})

test('visibility requires history access and cannot undo a later hide or affect another source', async t => {
  const { hub, env, request } = await fixture(t)
  const path = '/api/visibility'
  const headers = { Authorization: 'Bearer ' + env.RELAYDOCK_TOKEN }
  const body = JSON.stringify({ scope: 'history', action: 'preview' })
  assert.equal((await hub.app.request(path, { method: 'POST', body })).status, 401)
  const local = createApp(undefined, {})
  assert.equal((await local.app.request(path, { method: 'POST', body })).status, 404)
  local.shutdown()
  const page: HistoryPage = await (await request()).json()
  const id = page.items.find(item => item.provider === 'opencode')!.id
  const change = (action: string, fields: object) => hub.app.request(path, {
    method: 'POST', headers, body: JSON.stringify({ scope: 'history', action, ...fields })
  })
  const first = await (await change('hide', { id })).json()
  assert.equal((await change('restore', { id })).status, 200)
  assert.equal((await change('hide', { id })).status, 200)
  assert.equal((await change('undo', { operation: first.operation })).status, 409)
  const remaining: HistoryPage = await (await request()).json()
  assert.deepEqual(remaining.items, page.items.filter(item => item.provider !== 'opencode'))
})
