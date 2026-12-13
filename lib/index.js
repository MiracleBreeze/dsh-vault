/**
 * DSH-library —— 宿主半侧（Cordis 插件）。
 *
 * 三件事：
 *   1. 注册 HTTP 路由 /dsh-local-library/*，给设置页做上传 / 列表 / 下载 / 删除；
 *   2. 注册 4 个工具（library_list / library_search / library_read / library_save），
 *      让任何会话里的 agent 都能直接查这份资料库；
 *   3. 注册一段全局系统提示词，说明"本机有资料库、先查再问"，于是每个新对话天然知道它。
 *
 * 只用 Node 内置模块：profile 的 node_modules 里没有 @deepseek-ai/* 的运行时副本。
 */
import { createReadStream } from 'node:fs'
import { readFile, mkdtemp, rm, writeFile, readdir, stat, rename, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { LibraryStore, MAX_UPLOAD_BYTES, TRASH_TTL_DAYS, sanitizeName, safeExt, queryWarnings } from './store.js'
import { extractText, guessKind } from './extract.js'
import { pdfTextViaPython } from './pdftext.js'
import { describeImage, normalizeVisionConfig } from './vision.js'
import { writeZip } from './zip.js'
import { collectWorkFiles, listLiveSessions, sessionLabel } from './sessions.js'
import { unzipSync, strFromU8 } from 'fflate'

export const name = 'local-library'
export const inject = ['webServer', 'tools', 'systemPrompt', 'sessions']

/** 路由前缀（与包名一致，方便在日志里认）。 */
const ROUTE_PREFIX = '/dsh-local-library'
/** 上传响应体上限 = 单文件上限 + 一点余量（按流式写入，内存占用与文件大小无关）。 */
const UPLOAD_LIMIT = MAX_UPLOAD_BYTES + 1024 * 1024

// ── 常见压缩包格式 ──────────────────────────────────────────────────────
// 7z / rar / tar / gz / bz2 / xz 等都交给系统 7z 解，zip 走内存里的 fflate 快路径。
const ARCHIVE_EXTS = ['.zip', '.7z', '.rar', '.tar', '.gz', '.tgz', '.bz2', '.tbz2', '.tbz',
  '.xz', '.txz', '.lzma', '.zst', '.z', '.cab', '.iso', '.arj', '.lzh', '.lha', '.cpio']
const DOUBLE_EXTS = ['.tar.gz', '.tar.bz2', '.tar.xz', '.tar.zst', '.tar.lzma']

/** 判断文件名是否为可解压的压缩包；返回命中的扩展名或 ''。 */
const archiveExt = (name) => {
  const low = String(name || '').toLowerCase()
  for (const d of DOUBLE_EXTS) if (low.endsWith(d)) return d
  const ext = low.match(/\.[a-z0-9]+$/)
  const hit = ext && ARCHIVE_EXTS.includes(ext[0]) ? ext[0] : ''
  return hit
}
const isArchiveName = (name) => !!archiveExt(name)

/** 压缩包去掉扩展名后的名字，用作解压出来的目标文件夹名。 */
const archiveStem = (name) => {
  const base = String(name || '').replace(/^.*[\\/]/, '')
  const ext = archiveExt(base)
  const stem = (ext ? base.slice(0, base.length - ext.length) : base).trim()
  return stem || 'archive'
}

/**
 * 解压目标文件夹。解压结果要收进一个与压缩包同名的文件夹里，而不是散落在当前目录；
 * 但如果包内本来就只有这同一个顶层目录（很常见），就不再套一层，避免 x/x/... 双份嵌套。
 */
const archiveTargetFolder = async (store, list, name, baseFolderId) => {
  const rootName = archiveStem(name)
  const tops = new Set()
  for (const entry of list) {
    const seg = String(entry.path || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter((p) => p && p !== '.' && p !== '..')[0]
    if (seg && !seg.startsWith('.') && seg !== '__MACOSX') tops.add(seg)
  }
  const single = tops.size === 1 ? [...tops][0] : ''
  if (single && single.toLowerCase() === rootName.toLowerCase()) return { folderId: baseFolderId, folderName: single, wrapped: false }
  const folderId = (await store.ensureFolderPath(rootName, baseFolderId)) || baseFolderId
  return { folderId, folderName: rootName, wrapped: true }
}

/** 7z 可执行文件：启动时探测一次，之后复用。 */
let sevenZipBin = null
let sevenZipProbed = false
const findSevenZip = async () => {
  if (sevenZipProbed) return sevenZipBin
  sevenZipProbed = true
  for (const bin of ['7z', '7za', '7zr', '/usr/bin/7z', '/usr/bin/7za']) {
    const ok = await new Promise((resolve) => {
      execFile(bin, ['i'], { timeout: 8000 }, (err) => resolve(!err))
    })
    if (ok) { sevenZipBin = bin; break }
  }
  return sevenZipBin
}
const run7z = (bin, args) => new Promise((resolve, reject) => {
  execFile(bin, args, { timeout: 10 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
    if (err) reject(new Error(String(stderr || stdout || err.message).trim().slice(0, 400)))
    else resolve(String(stdout || ''))
  })
})
/** 一次打包下载最多多少个文件。 */
const BUNDLE_MAX = 300

/** 这些主机名一定是"本机自己在访问自己"。 */
const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0'])

/** 去掉 IPv6 的方括号、统一小写，方便比较。 */
function bareHostname(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^\[/, '')
    .replace(/\]$/, '')
}

/** 把 `Host` 头或 `Origin` 里的 host:port 拆开（IPv6 也认）。 */
function parseAuthority(value) {
  const text = String(value || '').trim()
  if (!text) return null
  try {
    const url = new URL(`http://${text}`)
    return { hostname: bareHostname(url.hostname), port: url.port }
  } catch {
    return null
  }
}

/** 本机名字（回环、通配、或服务实际绑定的那个地址）。 */
function isLocalHostname(name, bindHost) {
  const host = bareHostname(name)
  if (!host) return false
  if (LOCAL_HOSTNAMES.has(host) || host.startsWith('127.')) return true
  const bind = bareHostname(bindHost)
  return bind.length > 0 && host === bind
}

/**
 * 没有 `connection` 服务时的兜底：只放行"本机进程 → 本机地址"的请求。
 *
 * 页面在 127.0.0.1 上跑，所以同源请求天然通过；跨站页面即使能发请求，
 * 浏览器填的 `Origin` 与 `Host` 对不上，这里就挡掉了。DNS rebinding 那种
 * 看着同源、其实 `Host` 是外部域名的，也过不去。
 */
function originFence(req, bindHost) {
  const socket = req.socket
  const remote = typeof socket?.remoteAddress === 'string' ? socket.remoteAddress.replace(/^::ffff:/i, '') : ''
  // 真实的 HTTP 请求一定带 socket；没有它说明是进程内直接调 handler（单测），
  // 本来就不经过网络，跳过这条路检查，后面的 Host/Origin 照查。
  if (remote.length > 0 && !isLocalHostname(remote, bindHost)) return 'bad-remote'
  const host = parseAuthority(req.headers?.host)
  if (!host) return req.headers?.host ? 'bad-host' : null
  if (!isLocalHostname(host.hostname, bindHost)) return 'bad-host'
  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin.length === 0) return null
  if (origin === 'dsh-app://app') return null // 桌面客户端，某些路径下不会带 Origin
  let url
  try {
    url = new URL(origin)
  } catch {
    return 'cross-origin'
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'cross-origin'
  if (bareHostname(url.hostname) !== host.hostname) return 'cross-origin'
  const originPort = url.port || (url.protocol === 'https:' ? '443' : '80')
  const connectionPort = req.socket?.encrypted === true ? '443' : '80'
  if (originPort !== (host.port || connectionPort)) return 'cross-origin'
  return null
}

/** webServer 实际绑定的地址（没有就是 undefined）。 */
function bindHostOf(ctx) {
  try {
    const host = ctx?.webServer?.host
    return typeof host === 'string' && host.length > 0 ? host : undefined
  } catch {
    return undefined
  }
}

/**
 * 每个 HTTP 请求进门先过这一道。
 *
 * 我们的路由挂在 webServer 上，在 DSH 自己的路由表之外，DSH 不会替我们查
 * 会话；能查的是 `connection.requestRejection(req)` —— 它把 DSH 的 Host/Origin
 * 检查与会话鉴权一起做掉。拿不到 connection（老版本 DSH、单测）时退回
 * {@link originFence}，只认本机来源。
 */
function requestGuard(ctx, req) {
  let connection
  try {
    connection = ctx.get?.('connection')
  } catch {
    connection = undefined
  }
  const reject = connection && typeof connection.requestRejection === 'function' ? connection.requestRejection : null
  if (reject) {
    let status
    try {
      status = reject.call(connection, req)
    } catch {
      // 拿不到结论 = 不放行，别退到更弱的检查上去。
      status = 403
    }
    if (typeof status === 'number') return { status, reason: status === 401 ? 'unauthenticated' : 'untrusted' }
    return null
  }
  const refused = originFence(req, bindHostOf(ctx))
  return refused === null ? null : { status: 403, reason: refused }
}

/** 内置流抽取对这种 PDF 明显没抽到东西，值得再让 PyMuPDF 试一次。 */
function looksUnusablePdfText(text) {
  const body = String(text || '')
  const trimmed = body.trim()
  if (trimmed.length < 200) return true
  const replacements = (body.match(/\uFFFD/g) || []).length
  if (replacements > 5) return true
  // 控制字符占比高，通常是字体码没映射出来的乱码
  const controls = (body.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g) || []).length
  return controls > trimmed.length * 0.02
}

function isImageMime(mime) {
  return String(mime || '').toLowerCase().startsWith('image/')
}

function resolveDshHome() {
  const env = process.env.DSH_HOME
  if (typeof env === 'string' && env.trim() !== '') return env.trim()
  return join(homedir(), '.dsh')
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body)
  })
  res.end(body)
}

function sendText(res, status, text) {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store'
  })
  res.end(text)
}

/** RFC 5987 的 filename*，中文名下载不乱码。 */
function contentDisposition(name) {
  const ascii = String(name || 'download').replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

function readQuery(req) {
  const url = new URL(req.url || '/', 'http://localhost')
  return { url, query: url.searchParams }
}

/** 读小 JSON 请求体（只用于 PATCH / bundle 这类控制请求，限 1MB）。 */
const BODY_LIMIT = 1024 * 1024

function readBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/**
 * 读 JSON 请求体并直接处理掉错误响应：返回 undefined 表示"已经回过 4xx/5xx，调用方直接 return"。
 * 多路复用几处 POST/PATCH，省掉每个分支重复的 try/catch。
 */
async function readJsonBody(req, res, fallback) {
  let raw
  try {
    raw = await readBody(req)
  } catch {
    sendJson(res, 413, { error: 'body-too-large' })
    return undefined
  }
  if (!raw || raw.length === 0) {
    if (fallback !== undefined) return fallback
    sendJson(res, 400, { error: 'empty-body' })
    return undefined
  }
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    sendJson(res, 400, { error: 'bad-json' })
    return undefined
  }
}

/**
 * 索引条目 → 给前端 / 工具的公开视图。
 * 索引里存着 sha256（去重用的内部字段）和磁盘布局细节，不该顺着 HTTP 吐出去。
 */
function publicItem(item, folderPath = '') {
  return {
    id: String(item.id || ''),
    name: String(item.name || ''),
    ext: String(item.ext || ''),
    mime: String(item.mime || ''),
    kind: String(item.kind || 'other'),
    size: Number(item.size) || 0,
    textChars: Number(item.textChars) || 0,
    indexed: Boolean(item.indexed),
    createdAt: String(item.createdAt || ''),
    updatedAt: String(item.updatedAt || ''),
    addedBy: String(item.addedBy || ''),
    tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
    note: String(item.note || ''),
    // 文件夹 / 备注 / 访问记录：界面靠这几个字段画树、显示"用户写的那句话"。
    folderId: String(item.folderId || ''),
    folderPath: String(folderPath || ''),
    remark: String(item.remark || ''),
    lastAccessAt: String(item.lastAccessAt || ''),
    accessCount: Number(item.accessCount) || 0,
    // 回收站：非空表示已被删除、"还能还原 N 天"。
    trashedAt: String(item.trashedAt || ''),
    trashDaysLeft: item.trashedAt
      ? Math.max(0, TRASH_TTL_DAYS - Math.floor((Date.now() - (Date.parse(item.trashedAt) || Date.now())) / 86400000))
      : 0
  }
}

function publicFolder(folder, path = '') {
  return {
    id: String(folder.id || ''),
    name: String(folder.name || ''),
    parentId: String(folder.parentId || ''),
    path: String(path || ''),
    remark: String(folder.remark || ''),
    createdAt: String(folder.createdAt || ''),
    updatedAt: String(folder.updatedAt || '')
  }
}

/** 工具/提示词里给 agent 看的"位置 + 备注"两行，统一格式免得各处各写一套。 */
function describeLocation(item, store) {
  const path = store.folderPath(item.folderId)
  const where = path ? `${path}/${item.name}` : item.name
  return { where, remark: String(item.remark || '') }
}

export function apply(ctx, config) {
  const root = join(resolveDshHome(), 'local-library')
  const store = new LibraryStore(root)
  const vision = normalizeVisionConfig(config?.vision)
  const initPromise = store.init().catch((error) => {
    console.error('[DSH-library] 资料库初始化失败：', error)
    throw error
  })

  // ── 会话工作基底的持久化 ──────────────────────────────────────────────
  // 基底按 sessionId 存到 bases.json，重启/重载后仍能恢复。
  // 进程内用 Map 做即时读写，落盘走 tmp+rename 原子写，失败只记日志不影响主流程。
  const basesPath = join(root, 'bases.json')
  const baseWriteChain = { p: Promise.resolve() }

  /**
   * 后台建索引：先响应上传，抽取慢慢做。
   * PDF 先用内置流抽取；抽不出东西（中文子集字体）时再用 PyMuPDF 兜底；
   * 图片走视觉模型生成一段描述，于是"搜文字"也能搜到截图。
   */
  const indexInBackground = (item) =>
    (async () => {
      const path = store.filePath(item)
      // 抽取期间用户可能已经在面板里改过这个文件，收尾时核对 sha，过期结果直接丢。
      const expectSha = item.sha256
      try {
        let result = await extractText({ path, name: item.name, mime: item.mime })
        let note = result.note || ''

        if (result.kind === 'pdf' && looksUnusablePdfText(result.text)) {
          const better = await pdfTextViaPython(path)
          if (better && better.text.trim().length > String(result.text || '').trim().length) {
            result = { text: better.text, kind: 'pdf', note: `PyMuPDF 抽取 ${better.pages} 页` }
            note = result.note
          }
        }

        if (isImageMime(item.mime)) {
          const described = await describeImage(await readFile(path), item.mime, vision)
          if (described?.text) {
            const head = `图片内容描述：${described.text}`
            const merged = result.text.trim() ? `${result.text}\n\n${head}` : head
            result = { text: merged, kind: 'image', note: '' }
            note = ''
          } else if (described?.error) {
            note = `${described.error}（可另配视觉模型；不影响下载）`
          } else if (!vision.enabled) {
            note = '未配置视觉模型描述，只能按文件名检索'
          }
        }

        await store.applyExtraction(item.id, { text: result.text, kind: result.kind, note, expectSha })
      } catch (error) {
        await store
          .applyExtraction(item.id, { text: '', kind: item.kind, note: `extract-failed: ${String(error?.message || error)}`, expectSha })
          .catch(() => {})
      }
    })()

  /**
   * 抽取任务队列：一次上传/重建索引可能排几十上百个文件，
   * 而每个抽取都会把整份文件读进内存，所以限制同时只跑 2 个。
   * 同一个条目重复入队只保留一次（连点两次"重建索引"不会跑两遍）。
   */
  const indexQueue = []
  const indexPending = new Set()
  let indexRunning = 0
  const INDEX_CONCURRENCY = 2
  const pumpIndexQueue = () => {
    while (indexRunning < INDEX_CONCURRENCY && indexQueue.length > 0) {
      const item = indexQueue.shift()
      indexRunning += 1
      indexInBackground(item)
        .catch(() => {})
        .finally(() => {
          indexRunning -= 1
          indexPending.delete(item.id)
          pumpIndexQueue()
        })
    }
  }
  const queueIndex = (item) => {
    if (!item || !item.id || indexPending.has(item.id)) return
    indexPending.add(item.id)
    indexQueue.push(item)
    pumpIndexQueue()
  }

  /**
   * 把「包内相对路径 + 取字节函数」的列表逐级建目录后入库。
   * zip 与 7z/rar/tar 等格式共用这段，格式差异只在于怎么产出这个列表。
   */
  const ingestArchiveEntries = async (list, baseFolderId = '', dupMode = 'keep') => {
    const duplicatePolicy = dupMode === 'skip' ? 'reject' : dupMode === 'replace' ? 'replace' : 'keep'
    const added = []
    const skipped = []
    const foldersMade = new Map()
    for (const entry of list.sort((a, b) => a.path.localeCompare(b.path))) {
      const clean = String(entry.path || '').replace(/\\/g, '/')
      if (!clean || clean.endsWith('/')) continue
      const parts = clean.split('/').filter((p) => p && p !== '.' && p !== '..')
      const fileName = parts.pop()
      if (!fileName) continue
      if (fileName.startsWith('.') || parts.some((p) => p.startsWith('.') || p === '__MACOSX')) {
        skipped.push({ path: clean, reason: 'hidden' })
        continue
      }
      let data
      try {
        data = await entry.read()
      } catch (error) {
        skipped.push({ path: clean, reason: 'read-failed' })
        continue
      }
      if (!data || !data.length) { skipped.push({ path: clean, reason: 'empty' }); continue }
      if (data.length > MAX_UPLOAD_BYTES) {
        skipped.push({ path: clean, reason: 'too-large' })
        continue
      }
      let folderId = baseFolderId
      if (parts.length) {
        const prefix = parts.join('/')
        if (foldersMade.has(prefix)) folderId = foldersMade.get(prefix)
        else {
          const chain = await store.ensureFolderPath(prefix, baseFolderId)
          folderId = chain || baseFolderId
          foldersMade.set(prefix, folderId)
        }
      }
      const safeName = sanitizeName(fileName)
      const result = await store.addFile({
        name: safeName,
        buffer: Buffer.from(data),
        kind: guessKind(safeName, ''),
        addedBy: 'upload',
        tags: [],
        folderId,
        remark: '',
        duplicatePolicy
      })
      if (!result.item) {
        skipped.push({ path: clean, reason: 'duplicate' })
        continue
      }
      queueIndex(result.item)
      added.push({ id: result.item.id, name: safeName, path: clean, folderId })
    }
    return { added: added.length, skipped: skipped.length, files: added, skippedDetail: skipped.slice(0, 50) }
  }

  /** 递归遍历解压出来的临时目录，产出「相对路径 + 取字节」列表。 */
  const walkExtracted = async (root, rel = '', out = []) => {
    const dir = rel ? join(root, rel) : root
    let names
    try { names = await readdir(dir) } catch (e) { return out }
    for (const name of names) {
      const childRel = rel ? rel + '/' + name : name
      const abs = join(root, childRel)
      let info
      try { info = await stat(abs) } catch (e) { continue }
      if (info.isDirectory()) await walkExtracted(root, childRel, out)
      else if (info.isFile()) out.push({ path: childRel, read: () => readFile(abs) })
    }
    return out
  }

  /**
   * 解压任意受支持的压缩包。zip 在内存里解（快、无需临时文件）；
   * 其余格式写临时文件交给系统 7z，解到临时目录后遍历入库，最后清理。
   */
  const extractArchiveBuffer = async (bytes, name, baseFolderId = '', dupMode = 'keep') => {
    const ext = archiveExt(name)
    if (!ext) throw new Error('unsupported-archive')
    if (ext === '.zip') {
      const entries = unzipSync(new Uint8Array(bytes))
      const list = Object.keys(entries).map((rawPath) => ({
        path: rawPath,
        read: async () => entries[rawPath]
      }))
      const target = await archiveTargetFolder(store, list, name, baseFolderId)
      const result = await ingestArchiveEntries(list, target.folderId, dupMode)
      return { ...result, folderName: target.folderName, wrapped: target.wrapped }
    }
    const bin = await findSevenZip()
    if (!bin) throw new Error('7z-missing')
    const work = await mkdtemp(join(tmpdir(), 'dsh-vault-arc-'))
    try {
      const archivePath = join(work, 'archive' + ext)
      await writeFile(archivePath, bytes)
      let outDir = join(work, 'out')
      await run7z(bin, ['x', archivePath, '-o' + outDir, '-y', '-bd'])
      let list = await walkExtracted(outDir)
      // .tar.gz / .tgz / .tar.xz 这类是两层：7z 只解开外层，留下一个裸 .tar，
      // 这里自动再解一层，用户不需要手动操作第二次。
      if (list.length === 1 && /\.tar$/i.test(list[0].path)) {
        const inner = join(outDir, list[0].path)
        const out2 = join(work, 'out2')
        try {
          await run7z(bin, ['x', inner, '-o' + out2, '-y', '-bd'])
          const list2 = await walkExtracted(out2)
          if (list2.length) { list = list2; outDir = out2 }
        } catch (e) {
          // 内层不是真 tar（例如恰好叫 .tar 的普通文件），保留外层结果
        }
      }
      if (!list.length) throw new Error('empty-archive')
      const target = await archiveTargetFolder(store, list, name, baseFolderId)
      // 必须先 await 完入库再返回：finally 会在 return 的 promise 兑现前执行，
      // 直接 return 会让临时目录在读取前就被删掉，全部变成 read-failed。
      const result = await ingestArchiveEntries(list, target.folderId, dupMode)
      return { ...result, folderName: target.folderName, wrapped: target.wrapped }
    } finally {
      try { await rm(work, { recursive: true, force: true }) } catch (e) {}
    }
  }

  // ── HTTP 路由 ────────────────────────────────────────────────────────────
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        handler: async (req, res) => {
          try {
            await initPromise
          } catch {
            sendJson(res, 500, { error: 'store-init-failed' })
            return
          }
          // 路由在 DSH 鉴权层之外，所以每个请求自己过一道（同源页面照常，跨站页面 403）。
          const guard = requestGuard(ctx, req)
          if (guard !== null) {
            req.resume()
            sendJson(res, guard.status, { error: 'forbidden', reason: guard.reason })
            return
          }
          const { url, query } = readQuery(req)
          const route = url.pathname.slice(ROUTE_PREFIX.length).replace(/^\/+/, '')
          const method = (req.method || 'GET').toUpperCase()

          try {
            if (route === 'list' && method === 'GET') {
              const q = query.get('q') || ''
              const limit = Math.max(1, Math.min(Number(query.get('limit')) || 200, 1000))
              // 不带关键词时也要按 limit 截断，并且只吐出前端需要的字段：
              // 索引里的 sha256 是内部去重用的，没必要（也不应该）发给页面。
              const view = (item) => publicItem(item, store.folderPath(item.folderId))
              const items = q
                ? (await store.search(q, limit)).map((hit) => ({
                    ...view(hit.item),
                    score: hit.score,
                    snippet: hit.snippet,
                    matchedBy: hit.matchedBy || ''
                  }))
                : store.items().slice(0, limit).map(view)
              const stats = await store.stats()
              // 文件夹一次全给：面板要画整棵树，单独再来一个请求反而更慢。
              const folders = store.folders().map((folder) => publicFolder(folder, store.folderPath(folder.id)))
              sendJson(res, 200, { items, folders, stats, pending: store.pending(), warnings: q ? queryWarnings(q) : [] })
              return
            }

            if (route === 'stats' && method === 'GET') {
              sendJson(res, 200, await store.stats())
              return
            }

            // 设置页的「严格匹配」开关：loose（默认，宽松） / strict（要求关键词命中率高）。
            if (route === 'config' && method === 'GET') {
              sendJson(res, 200, await store.getSettings())
              return
            }

            if (route === 'config' && (method === 'PUT' || method === 'POST')) {
              const raw = await readBody(req)
              let parsed
              try {
                parsed = JSON.parse(raw.toString('utf8') || '{}')
              } catch {
                sendJson(res, 400, { error: 'invalid-json' })
                return
              }
              const mode = parsed?.matchMode
              if (mode !== undefined && mode !== 'loose' && mode !== 'strict') {
                sendJson(res, 400, { error: 'invalid-match-mode', allowed: ['loose', 'strict'] })
                return
              }
              sendJson(res, 200, await store.updateSettings(mode === undefined ? {} : { matchMode: mode }))
              return
            }

            if (route === 'upload' && method === 'POST') {
              const declared = Number(req.headers['content-length']) || 0
              if (declared > UPLOAD_LIMIT) {
                sendJson(res, 413, { error: 'too-large', limit: MAX_UPLOAD_BYTES })
                return
              }
              // query.get() 拿到的已经是解码后的值，这里不能再 decodeURIComponent：
              // 文件名里带 % 的文件（"完成度 100%.md"）会被二次解码抛 URIError，上传直接 500。
              const rawName = query.get('name') || '未命名'
              const fileName = sanitizeName(rawName)
              const kind = guessKind(fileName, req.headers['content-type'] || '')
              const asked = String(query.get('dup') || 'reject').toLowerCase()
              const duplicatePolicy = ['keep', 'replace', 'reject'].includes(asked) ? asked : 'reject'
              const tags = String(query.get('tags') || '')
                .split(',')
                .map((tag) => tag.trim())
                .filter(Boolean)
              // 拖整个文件夹进来时前端会带相对路径（"论文/2026/a.pdf"）：逐级建目录再落文件，
              // 于是库里的层次和用户磁盘上的层次一致。
              let folderId = String(query.get('folder') || '').trim()
              if (folderId && !store.getFolder(folderId)) folderId = ''
              const relPath = String(query.get('path') || query.get('relpath') || '').trim().replace(/\\/g, '/')
              const parentPath = relPath.split('/').filter(Boolean).slice(0, -1).join('/')
              if (parentPath) {
                // 相对路径挂在目标文件夹下面（拖进"论文"里的整个目录，树就长在"论文"里）。
                const chain = await store.ensureFolderPath(parentPath, folderId)
                if (chain) folderId = chain
              }
              const remark = String(query.get('remark') || '')
              const { item, duplicate } = await store.addFile({
                name: fileName,
                stream: req,
                kind,
                addedBy: 'upload',
                tags,
                folderId,
                remark,
                duplicatePolicy
              })
              if (!item) {
                // 内容完全一样：把已有条目告诉界面，让它问用户"覆盖 / 再存一份 / 跳过"。
                sendJson(res, 409, {
                  error: 'duplicate',
                  duplicate: duplicate
                    ? {
                        id: duplicate.id,
                        name: duplicate.name,
                        size: Number(duplicate.size) || 0,
                        createdAt: duplicate.createdAt
                      }
                    : null
                })
                return
              }
              queueIndex(item)
              sendJson(res, 200, { item: publicItem(item, store.folderPath(item.folderId)), replaced: duplicate ? duplicate.id : '' })
              return
            }

            // ── 压缩包自动解压导入（zip / 7z / rar / tar / gz / bz2 / xz …）──
            // 上传一个压缩包，按包内相对路径逐级建目录后逐个入库，目录层级完整保留。
            if ((route === 'upload-archive' || route === 'upload-zip') && method === 'POST') {
              const name = String(query.get('name') || '').trim() || 'archive.zip'
              if (!isArchiveName(name)) {
                sendJson(res, 400, { error: 'unsupported-archive', name })
                return
              }
              const declared = Number(req.headers['content-length']) || 0
              if (declared > UPLOAD_LIMIT * 4) {
                sendJson(res, 413, { error: 'too-large', limit: UPLOAD_LIMIT * 4 })
                return
              }
              const bytes = await readBody(req, UPLOAD_LIMIT * 4)
              if (!bytes || bytes.length === 0) {
                sendJson(res, 400, { error: 'empty-archive' })
                return
              }
              const rootFolder = String(query.get('folder') || '').trim()
              const baseFolderId = rootFolder && store.getFolder(rootFolder) ? rootFolder : ''
              const duplicatePolicy = String(query.get('dup') || 'keep')
              try {
                const result = await extractArchiveBuffer(bytes, name, baseFolderId, duplicatePolicy)
                sendJson(res, 200, result)
              } catch (error) {
                const msg = String(error?.message || error)
                sendJson(res, msg === '7z-missing' ? 501 : 400, {
                  error: msg === '7z-missing' ? '7z-missing' : 'bad-archive',
                  message: msg === '7z-missing' ? '系统未安装 7z，暂不能解压该格式' : msg
                })
              }
              return
            }

            // ── 解压库内已有的压缩包，并删除原压缩包 ─────────────────────
            if (route === 'extract' && method === 'POST') {
              const id = String(query.get('id') || '')
              const item = store.get(id)
              if (!item) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              if (!isArchiveName(String(item.name || ''))) {
                sendJson(res, 400, { error: 'not-an-archive' })
                return
              }
              const keep = String(query.get('keep') || '') === '1'
              let bytes
              try {
                bytes = await readFile(store.filePath(item))
              } catch (error) {
                sendJson(res, 500, { error: 'read-failed', message: String(error?.message || error) })
                return
              }
              let result
              try {
                result = await extractArchiveBuffer(bytes, String(item.name || ''), String(item.folderId || ''), 'keep')
              } catch (error) {
                const msg = String(error?.message || error)
                sendJson(res, msg === '7z-missing' ? 501 : 400, {
                  error: msg === '7z-missing' ? '7z-missing' : 'bad-archive',
                  message: msg === '7z-missing' ? '系统未安装 7z，暂不能解压该格式' : msg
                })
                return
              }
              let removed = false
              if (!keep) {
                try {
                  await store.remove(item.id)
                  removed = true
                } catch (error) {
                  console.warn('[dsh-vault] 删除原压缩包失败：', error)
                }
              }
              sendJson(res, 200, { ...result, removedSource: removed, sourceId: item.id })
              return
            }

            if (route === 'item' && method === 'PATCH') {
              const id = query.get('id') || ''
              const raw = await readBody(req)
              let patch = {}
              try {                patch = raw ? JSON.parse(raw.toString('utf8')) : {}
              } catch {
                sendJson(res, 400, { error: 'bad-json' })
                return
              }
              const item = await store.updateMeta(id, {
                name: patch?.name,
                tags: patch?.tags,
                remark: patch?.remark,
                folderId: patch?.folderId
              })
              if (!item) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              sendJson(res, 200, { item: publicItem(item, store.folderPath(item.folderId)) })
              return
            }

            if (route === 'bundle' && method === 'POST') {
              const raw = await readBody(req)
              let ids = []
              try {
                const parsed = raw ? JSON.parse(raw.toString('utf8')) : {}
                ids = Array.isArray(parsed?.ids) ? parsed.ids.map(String) : []
              } catch {
                sendJson(res, 400, { error: 'bad-json' })
                return
              }
              if (ids.length === 0) {
                sendJson(res, 400, { error: 'empty-selection' })
                return
              }
              // 0 字节的文件也要能进 zip（listForBundle 里已经 stat 过，存在的文件就收）。
              const files = await store.listForBundle(ids.slice(0, BUNDLE_MAX))
              if (files.length === 0) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              const stamp = new Date().toISOString().slice(0, 10)
              res.writeHead(200, {
                'content-type': 'application/zip',
                'content-disposition': contentDisposition(`本地资料库-${stamp}.zip`),
                'cache-control': 'no-store'
              })
              const written = await writeZip(res, files)
              res.end()
              if (written.count === 0) console.warn('[DSH-library] 打包内容为空')
              return
            }

            if (route === 'download' && method === 'GET') {
              const id = query.get('id') || ''
              const resolved = await store.resolveFile(id)
              if (!resolved) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              res.writeHead(200, {
                'content-type': resolved.item.mime || 'application/octet-stream',
                'content-length': resolved.size,
                'content-disposition': contentDisposition(resolved.item.name),
                'cache-control': 'no-store'
              })
              const stream = createReadStream(resolved.path)
              stream.on('error', () => res.destroy())
              stream.pipe(res)
              return
            }

            if (route === 'item' && method === 'DELETE') {
              const id = query.get('id') || ''
              const removed = await store.remove(id)
              if (!removed) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              sendJson(res, 200, { removed: removed.id })
              return
            }

            if (route === 'reindex' && method === 'POST') {
              const force = ['1', 'true', 'yes'].includes(String(query.get('all') || '').toLowerCase())
              const targets = force ? store.items() : store.items().filter((item) => !item.indexed)
              for (const item of targets) queueIndex(item)
              sendJson(res, 200, { queued: targets.length, forced: force })
              return
            }

            // ── 文件夹（像资源管理器那样建/改名/备注/删/挪）─────────────────────
            // 面板拿不准该绑哪个会话时，用这个列出真正挂载中的会话。
            if (route === 'sessions' && method === 'GET') {
              let list = []
              try {
                const live = ctx.sessions.list ? ctx.sessions.list() : []
                list = live
                  .filter((s) => s && s.id)
                  .map((s) => ({ id: s.id, title: String(s.header && (s.header.title || s.header.cwd) || s.id) }))
              } catch (e) {}
              sendJson(res, 200, { sessions: list })
              return
            }

            // 面板手动挑基底：GET 读当前会话基底，POST 增删改。
            // session 参数用宿主在 DOM 上暴露的 data-conversation-session（session-<uuid>），
            // 和 ctx.sessions.get() 的键是同一个。
            if (route === 'base' && (method === 'GET' || method === 'POST')) {
              await basesReady
              const sid = String(query.get('session') || '').trim()
              if (!sid) {
                sendJson(res, 400, { error: 'missing-session' })
                return
              }
              // 会话可能还没挂载到 ctx.sessions（新建未激活），按 id 记录即可，
              // 等它真正跑起来时 baseOf(session) 会拿到同一份记录。
              const session = ctx.sessions.get(sid)
              if (method === 'GET') {
                // 只读不创建：别让每次打开选择器都往 bases.json 塞空记录
                const existing = recFor(sid, false)
                const items = existing ? [...existing.items.values()] : []
                sendJson(res, 200, { topic: existing ? existing.topic : '', items })
                return
              }
              const rec = recFor(sid)
              const parsed = await readJsonBody(req, res)
              if (parsed === undefined) return
              const action = String(parsed?.action || 'add')
              if (action === 'clear') {
                if (rec) { rec.items.clear(); rec.topic = '' }
              } else if (action === 'remove') {
                const removeIds = Array.isArray(parsed?.ids) ? parsed.ids.map(String) : []
                for (const id of removeIds) if (rec) rec.items.delete(id)
              } else if (action === 'topic') {
                if (rec) rec.topic = String(parsed?.topic || '').slice(0, 200)
              } else {
                const ids = Array.isArray(parsed?.ids) ? parsed.ids.map(String) : []
                const resolved = []
                for (const id of ids) {
                  const item = store.get(id)
                  if (item) resolved.push({ ...item, folderPath: store.folderPath(item.folderId) })
                }
                if (rec) {
                  if (parsed?.topic) rec.topic = String(parsed.topic).slice(0, 200)
                  for (const item of resolved) {
                    if (rec.items.size >= 12) break
                    rec.items.set(item.id, {
                      id: item.id,
                      name: item.name,
                      folderPath: item.folderPath || '',
                      remark: item.remark || '',
                      kind: item.kind || 'file'
                    })
                  }
                }
              }
              const items = rec ? [...rec.items.values()] : []
              if (method === 'POST') saveBases()
              sendJson(res, 200, { topic: rec ? rec.topic : '', items })
              return
            }

            if (route === 'tree' && method === 'GET') {
              const folderList = store.folders()
              const folders = folderList.map((folder) => publicFolder(folder, store.folderPath(folder.id)))
              const items = store.items().map((item) => publicItem(item, store.folderPath(item.folderId)))
              sendJson(res, 200, { folders, items, stats: await store.stats(), pending: store.pending() })
              return
            }

            if (route === 'folder' && method === 'POST') {
              const parsed = await readJsonBody(req, res)
              if (parsed === undefined) return
              const folder = await store.addFolder({
                name: parsed?.name,
                parentId: parsed?.parentId ?? parsed?.folderId,
                remark: parsed?.remark
              })
              if (!folder) {
                sendJson(res, 400, { error: 'invalid-folder' })
                return
              }
              sendJson(res, 200, { folder: publicFolder(folder, store.folderPath(folder.id)) })
              return
            }

            if (route === 'folder' && (method === 'PATCH' || method === 'PUT')) {
              const parsed = await readJsonBody(req, res)
              if (parsed === undefined) return
              const folder = await store.updateFolder(query.get('id') || parsed?.id || '', {
                name: parsed?.name,
                remark: parsed?.remark,
                parentId: parsed?.parentId
              })
              if (!folder) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              sendJson(res, 200, { folder: publicFolder(folder, store.folderPath(folder.id)) })
              return
            }

            if (route === 'folder' && method === 'DELETE') {
              const recursive = ['1', 'true', 'yes'].includes(String(query.get('recursive') || '').toLowerCase())
              const removed = await store.removeFolder(query.get('id') || '', { recursive })
              if (!removed) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              sendJson(res, 200, removed)
              return
            }

            if (route === 'move' && method === 'POST') {
              const parsed = await readJsonBody(req, res)
              if (parsed === undefined) return
              const ids = Array.isArray(parsed?.ids) ? parsed.ids.map(String) : []
              const moved = await store.moveItems(ids, String(parsed?.folderId || ''))
              sendJson(res, 200, { moved })
              return
            }

            // ── 批量：删除 / 改备注（多选后用）─────────────────────────────────
            if (route === 'delete' && method === 'POST') {
              const parsed = await readJsonBody(req, res)
              if (parsed === undefined) return
              const ids = Array.isArray(parsed?.ids) ? parsed.ids.map(String) : []
              if (ids.length === 0) {
                sendJson(res, 400, { error: 'empty-selection' })
                return
              }
              let removed = 0
              for (const id of ids) {
                const ok = await store.remove(id)
                if (ok) removed += 1
              }
              sendJson(res, 200, { removed, trashed: true, ttlDays: TRASH_TTL_DAYS })
              return
            }

            // ── 回收站 ──────────────────────────────────────────────────────────
            if (route === 'trash' && method === 'GET') {
              const items = store.trashed().map((it) => publicItem(it, store.folderPath(it.folderId)))
              sendJson(res, 200, { items, count: items.length, ttlDays: TRASH_TTL_DAYS })
              return
            }

            if (route === 'trash/empty' && method === 'POST') {
              const purged = await store.emptyTrash()
              sendJson(res, 200, { purged: purged.length })
              return
            }

            if (route === 'restore' && method === 'POST') {
              const parsed = await readJsonBody(req, res)
              if (parsed === undefined) return
              const ids = Array.isArray(parsed?.ids) ? parsed.ids.map(String) : []
              if (ids.length === 0) {
                sendJson(res, 400, { error: 'empty-selection' })
                return
              }
              const restored = await store.restore(ids)
              sendJson(res, 200, { restored })
              return
            }

            if (route === 'purge' && method === 'POST') {
              const parsed = await readJsonBody(req, res)
              if (parsed === undefined) return
              const ids = Array.isArray(parsed?.ids) ? parsed.ids.map(String) : []
              if (ids.length === 0) {
                sendJson(res, 400, { error: 'empty-selection' })
                return
              }
              const purged = await store.purge(ids)
              sendJson(res, 200, { purged })
              return
            }

            if (route === 'remark' && method === 'POST') {
              const parsed = await readJsonBody(req, res)
              if (parsed === undefined) return
              const ids = Array.isArray(parsed?.ids) ? parsed.ids.map(String) : []
              if (ids.length === 0) {
                sendJson(res, 400, { error: 'empty-selection' })
                return
              }
              const text = String(parsed?.remark ?? '')
              // append：每份文件都在自己原有备注后面接一段；replace：全部换成同一句。
              const mode = parsed?.mode === 'replace' ? 'replace' : 'append'
              let updated = 0
              for (const id of ids) {
                const item = store.get(id)
                if (!item) continue
                const next = mode === 'replace' || !item.remark ? text : `${item.remark}\n${text}`
                const changed = await store.updateMeta(id, { remark: next })
                if (changed) updated += 1
              }
              sendJson(res, 200, { updated })
              return
            }

            // ── 就地编辑：把面板里改过的正文写回文件 ──────────────────────────
            if (route === 'file' && (method === 'PUT' || method === 'POST')) {
              const id = String(query.get('id') || '')
              const item = store.get(id)
              if (!item) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              if (item.kind !== 'text') {
                sendJson(res, 400, { error: 'not-editable', kind: item.kind })
                return
              }
              const parsed = await readJsonBody(req, res)
              if (parsed === undefined) return
              const text = typeof parsed?.text === 'string' ? parsed.text : null
              if (text === null) {
                sendJson(res, 400, { error: 'missing-text' })
                return
              }
              const saved = await store.writeText(id, text)
              if (!saved) {
                sendJson(res, 409, { error: 'write-rejected' })
                return
              }
              sendJson(res, 200, {
                item: publicItem(saved, store.folderPath(saved.folderId)),
                text: text.slice(0, 200000)
              })
              return
            }

            // ── 最近访问 ────────────────────────────────────────────────────────
            if (route === 'recent' && method === 'GET') {
              const limit = Math.max(1, Math.min(Number(query.get('limit')) || 40, 300))
              const items = (await store.recent(limit)).map((item) =>
                publicItem(item, store.folderPath(item.folderId))
              )
              sendJson(res, 200, { items })
              return
            }

            if (route === 'touch' && method === 'POST') {
              const item = await store.touchAccess(query.get('id') || '')
              if (!item) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              sendJson(res, 200, { item: publicItem(item, store.folderPath(item.folderId)) })
              return
            }

            // ── 本地工作生成文件（读会话日志，只读）─────────────────────────────
            if (route === 'workfiles' && method === 'GET') {
              const limit = Math.max(1, Math.min(Number(query.get('limit')) || 80, 500))
              const files = await collectWorkFiles(resolveDshHome(), { limit })
              // 只回还有文件挂着的会话：文件全被删掉、会话被归档/删除的，不再出现在这里。
              const alive = new Set(files.map((file) => file.sessionId))
              const sessions = (await listLiveSessions(resolveDshHome())).filter((session) => alive.has(session.id))
              sendJson(res, 200, {
                files,
                sessions: sessions.slice(0, 40).map((session) => ({
                  id: session.id,
                  title: session.title,
                  label: sessionLabel(session),
                  cwd: session.cwd,
                  createdAt: session.createdAt,
                  updatedAt: session.updatedAt,
                  deliverables: session.deliverables.reduce((sum, row) => sum + row.files.length, 0)
                }))
              })
              return
            }

            // 面板里的卡片预览：只读索引时抽好的纯文本，不重新解析原文件。
            if (route === 'preview' && method === 'GET') {
              const id = query.get('id') || ''
              const item = store.get(id)
              if (!item) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              const offset = Math.max(0, Number(query.get('offset')) || 0)
              const maxChars = Math.max(200, Math.min(Number(query.get('maxChars')) || 6000, 40000))
              const body = await store.readText(id, maxChars, offset)
              await store.touchAccess(id)
              sendJson(res, 200, {
                item: publicItem(item, store.folderPath(item.folderId)),
                text: body?.text || '',
                offset: body?.offset || 0,
                total: body?.total || 0,
                hasText: Boolean(body && body.total > 0)
              })
              return
            }

            // 交给 DSH 自带文档面板打开时用的真实路径（open/<id>/<用户起的名字> 硬链接）。
            if ((route === 'open-path' || route === 'openPath') && (method === 'POST' || method === 'GET')) {
              const item = store.get(query.get('id') || '')
              if (!item) {
                sendJson(res, 404, { error: 'not-found' })
                return
              }
              const path = await store.viewPath(item)
              sendJson(res, 200, {
                item: publicItem(item, store.folderPath(item.folderId)),
                path,
                name: item.name
              })
              return
            }

            // 把磁盘上已有的文件收进库（"工作生成文件 → 存入资料库"按钮用）。
            if (route === 'import-path' && method === 'POST') {
              const parsed = await readJsonBody(req, res)
              if (parsed === undefined) return
              const source = String(parsed?.path || '').trim()
              if (!source) {
                sendJson(res, 400, { error: 'missing-path' })
                return
              }
              const result = await store.importPath(source, {
                folderId: String(parsed?.folderId || ''),
                remark: String(parsed?.remark || ''),
                addedBy: 'agent'
              })
              if (!result.item) {
                sendJson(res, 400, { error: result.error || 'import-failed', duplicate: result.duplicate?.id || '' })
                return
              }
              queueIndex(result.item)
              sendJson(res, 200, { item: publicItem(result.item, store.folderPath(result.item.folderId)) })
              return
            }

            sendJson(res, 404, { error: 'no-route', route, method })
          } catch (error) {
            console.error('[DSH-library] 路由异常：', error)
            if (!res.headersSent) sendJson(res, 500, { error: String(error?.message || error) })
            else res.destroy()
          }
        }
      }),
    'DSH-library: routes'
  )

  // ── 工具 ────────────────────────────────────────────────────────────────
  // 给 agent 看的一行；用户写的"位置"和"备注"另起一行 —— 这两样是他自己帮未来自己
  // 留的线索（"这是导师那版""投稿用的"），比文件名更能说明这文件是什么。
  const itemLine = (item, layout) => {
    const bits = [item.name, `[${item.kind}]`, `${(Number(item.size) || 0).toString()}B`]
    if (item.indexed && item.textChars > 0) bits.push(`正文${item.textChars}字`)
    else if (!item.indexed) bits.push('索引中')
    else bits.push('无正文')
    if (item.addedBy === 'agent') bits.push('agent 存入')
    bits.push(item.createdAt)
    const head = `${item.id}  ${bits.join('  ')}`
    const extra = []
    const where = layout ? layout.folderPath(item.folderId) : ''
    if (where) extra.push(`位置：${where}`)
    const remark = String(item.remark || '').trim()
    if (remark) extra.push(`备注：${remark}`)
    return extra.length > 0 ? `${head}\n    ${extra.join('    ')}` : head
  }

  // 工具结果里"这文件在库里的哪儿、用户自己写了什么"的固定三行。
  const locationLine = (value) => {
    const lines = []
    if (value.folderPath) lines.push(`位置：${value.folderPath}`)
    if (value.remark) lines.push(`备注：${value.remark}`)
    lines.push(`路径：${value.path}`)
    return lines.join('\n')
  }

  const withPaths = (store, item) => ({ ...item, path: store.filePath(item) })

  // ── 会话工作基底 ──────────────────────────────────────────────────────
  // 一个会话在做什么事（比如改某个 mod 的源码），相关的资料就是这个会话的"工作基底"：
  // 每轮都必须照着它干活，而不是凭上下文印象瞎改。这里按会话记住这批文件，
  // 并在系统提示词里每轮强制渲染出来——用户不需要反复强调"记得看源码"。
  // 键用 session 对象（WeakMap），会话结束自然回收，不落盘也不污染库。
  // 按 sessionId 字符串记（Map），因为会话可能尚未挂载到 ctx.sessions；
  // 同时保留 WeakMap 以便会话对象存在时也能直接查。两边指向同一份记录。
  const baseById = new Map()
  const sessionBases = new WeakMap()
  let basesLoaded = false
  const loadBases = async () => {
    try {
      const raw = await readFile(basesPath, 'utf8')
      const data = JSON.parse(raw)
      for (const [sid, val] of Object.entries(data || {})) {
        const items = new Map()
        for (const it of Array.isArray(val?.items) ? val.items : []) {
          if (it && it.id) items.set(it.id, {
            id: it.id, name: String(it.name || ''), folderPath: String(it.folderPath || ''),
            remark: String(it.remark || ''), kind: String(it.kind || 'file')
          })
        }
        baseById.set(sid, { items, topic: String(val?.topic || '') })
      }
    } catch (e) {
      if (e && e.code !== 'ENOENT') console.error('[DSH-library] 读取基底失败：', e.message)
    }
    basesLoaded = true
  }
  // 启动时先把磁盘上的基底读进内存；工具/路由都在 basesReady 之后才服务请求。
  const basesReady = loadBases()
  const saveBases = () => {
    if (!basesLoaded) return
    baseWriteChain.p = baseWriteChain.p.then(async () => {
      const out = {}
      for (const [sid, rec] of baseById) {
        out[sid] = { topic: rec.topic, items: [...rec.items.values()] }
      }
      const tmp = basesPath + '.tmp'
      await writeFile(tmp, JSON.stringify(out, null, 2), 'utf8')
      await rename(tmp, basesPath)
    }).catch((e) => console.error('[DSH-library] 保存基底失败：', e.message))
  }
  const recFor = (sid, create = true) => {
    const key = String(sid || '').trim()
    if (!key) return null
    let rec = baseById.get(key)
    if (!rec && create) {
      rec = { items: new Map(), topic: '' }
      baseById.set(key, rec)
    }
    return rec || null
  }
  const baseOf = (session) => {
    if (!session) return null
    let rec = sessionBases.get(session)
    if (!rec) {
      rec = recFor(session.id, false)
      if (rec) sessionBases.set(session, rec)
    }
    return rec
  }
  /** 把一批文件登记为当前会话的工作基底；topic 说明这个会话在干什么。 */
  const pinToSession = (session, entries, topic) => {
    const rec = baseOf(session) || recFor(typeof session === 'string' ? session : '')
    if (!rec) return 0
    if (typeof topic === 'string' && topic.trim()) rec.topic = topic.trim().slice(0, 200)
    let added = 0
    for (const it of entries) {
      if (!it || !it.id || rec.items.has(it.id)) continue
      rec.items.set(it.id, {
        id: it.id,
        name: it.name,
        folderPath: it.folderPath || '',
        remark: it.remark || '',
        kind: it.kind || 'file'
      })
      added += 1
    }
    // 基底最多记 12 个：太多就不是"基底"而是整个库了
    while (rec.items.size > 12) rec.items.delete(rec.items.keys().next().value)
    if (added) saveBases()
    return added
  }
  /** 渲染成每轮都会出现在提示词里的强制参考区。 */
  const renderSessionBase = (session) => {
    const rec = session
      ? (sessionBases.get(session) || recFor(session.id, false))
      : null
    if (!rec || rec.items.size === 0) return ''
    const rows = [...rec.items.values()].map((it) => {
      const where = it.folderPath ? it.folderPath + '/' : ''
      const size = store.get(it.id)
      const chars = size && Number(size.textChars) > 0 ? `，正文 ${size.textChars} 字` : ''
      return '- ' + where + it.name + (it.remark ? '（' + it.remark + '）' : '') + ' · id:' + it.id + chars
    })
    return [
      '### 本会话的工作基底（每一轮都必须先参考，不要凭记忆或上下文推测去写）',
      rec.topic ? '这个会话正在做的事：' + rec.topic : '',
      ...rows,
      '',
      '这些文件是这个会话的事实依据。动手改任何东西之前，先用 library_read 取它们的当前内容；'
        + '改完之后要回头核对它们是否仍然自洽。它们的位置和文件名以上面这行为准，不要自己臆测路径。'
        + '只有在用户明确要求换一份依据时，才不再参考它们。'
    ].filter(Boolean).join('\n')
  }

  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'library_list',
        description:
          '列出本机「本地资料库」里的全部资料（用户自己上传的、跨会话共享的文件）。想确认库里有没有相关材料时先调它；也可以用关键词调 library_search。',
        parameters: {
          type: 'object',
          properties: {
            limit: { type: 'number', description: '最多返回多少条，默认 50' }
          },
          additionalProperties: false
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              count: { type: 'number' },
              bytesText: { type: 'string' },
              root: { type: 'string' },
              empty: { type: 'boolean' },
              folders: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    path: { type: 'string' },
                    remark: { type: 'string' }
                  }
                }
              },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    kind: { type: 'string' },
                    size: { type: 'number' },
                    textChars: { type: 'number' },
                    indexed: { type: 'boolean' },
                    createdAt: { type: 'string' },
                    folderPath: { type: 'string' },
                    remark: { type: 'string' },
                    tags: { type: 'array', items: { type: 'string' } },
                    path: { type: 'string' }
                  }
                }
              }
            }
          },
          render: (_args, value) => {
            const head =
              value.count === 0
                ? `本地资料库是空的（目录 ${value.root}）。可以让用户在侧边栏「本地资料库」或 设置 → 本地资料库 里上传文件。`
                : `本地资料库共 ${value.count} 个文件（${value.bytesText}），目录 ${value.root}：`
            const body = (value.items || [])
              .map((item) =>
                itemLine({ ...item, tags: item.tags || [] }, { folderPath: () => item.folderPath || '' })
              )
              .join('\n')
            const folderLines = (value.folders || []).map((folder) =>
              folder.remark ? `  ${folder.path}/    // ${folder.remark}` : `  ${folder.path}/`
            )
            const parts = [head]
            if (body) parts.push(body)
            if (folderLines.length > 0) {
              parts.push(
                `文件夹（${folderLines.length} 个，路径后面 // 开头的部分是用户写的备注）：\n${folderLines.join('\n')}`
              )
            }
            return [{ type: 'text', text: parts.join('\n\n') }]
          }
        },
        async execute(args) {
          await initPromise
          const limit = Math.max(1, Math.min(Number(args?.limit) || 50, 500))
          const raw = store.items().slice(0, limit)
          const items = raw.map((item) => withPaths(store, item))
          const stats = await store.stats()
          return {
            count: store.items().length,
            bytesText: stats.bytesText,
            root: root,
            empty: store.items().length === 0,
            folders: store.folders().map((folder) => ({
              id: folder.id,
              name: folder.name,
              path: store.folderPath(folder.id),
              remark: String(folder.remark || '')
            })),
            items: items.map((item) => ({
              id: item.id,
              name: item.name,
              kind: item.kind,
              size: Number(item.size) || 0,
              textChars: Number(item.textChars) || 0,
              indexed: Boolean(item.indexed),
              createdAt: item.createdAt,
              folderPath: store.folderPath(item.folderId),
              remark: String(item.remark || ''),
              tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
              path: item.path
            }))
          }
        }
      }),
    'DSH-library: library_list'
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'library_search',
        description:
          '在本机「本地资料库」里按关键词检索文件名与正文（PDF/Word/Excel/PPT 已抽取成纯文本，图片若配了视觉模型则按其内容描述检索）。用户提到"我之前给你的那份资料""我的文档里有没有…"这类说法时，先检索这里，不要要求用户重新上传。中文按两字组合匹配，所以"预算表里的差旅费"也能搜到含"差旅费"的文档。',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: '关键词，多个用空格分隔；留空则按上传时间倒序返回最近的资料' },
            kind: {
              type: 'string',
              description: '只看某类：pdf / docx / xlsx / pptx / text / image 等（也接受 .pdf 这种扩展名）'
            },
            tag: { type: 'string', description: '只看带某个标签的资料' },
            limit: { type: 'number', description: '最多返回几条，默认 8' },
            strict: {
              type: 'boolean',
              description: '严格匹配：只返回关键词命中率高（或整句原样出现）的结果，减少擦边命中。不传则用资料库设置里的开关'
            }
          },
          required: ['query'],
          additionalProperties: false
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              query: { type: 'string' },
              hits: { type: 'number' },
              total: { type: 'number' },
              warnings: {
                type: 'array',
                description: '查询里被忽略的过滤条件（例如日期写错），需要转告用户',
                items: { type: 'string' }
              },
              results: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    kind: { type: 'string' },
                    size: { type: 'number' },
                    textChars: { type: 'number' },
                    score: { type: 'number' },
                    snippet: { type: 'string' },
                    matchedBy: { type: 'string' },
                    folderPath: { type: 'string' },
                    remark: { type: 'string' },
                    path: { type: 'string' }
                  }
                }
              }
            }
          },
          render: (_args, value) => {
            const warn = (value.warnings || []).length > 0 ? `⚠ ${value.warnings.join('；')}\n` : ''
            const body =
              value.hits === 0
                ? `本地资料库里没有命中「${value.query}」的资料（库里共 ${value.total} 个文件）。可以换关键词，或用 library_list 看全貌。`
                : `命中 ${value.hits} 条（库内共 ${value.total} 个文件）：\n${value.results
                    .map((hit) => {
                      const lines = [
                        `· ${hit.id}  ${hit.name}  [${hit.kind}]  ${hit.size}B${hit.textChars ? `  正文${hit.textChars}字` : ''}`,
                        `  路径：${hit.path}`
                      ]
                      if (hit.folderPath) lines.push(`  位置：${hit.folderPath}`)
                      if (hit.remark) lines.push(`  备注：${hit.remark}`)
                      if (hit.snippet) lines.push(`  片段：${hit.snippet}`)
                      else if (hit.matchedBy === 'name') lines.push('  命中：按文件名/标签/备注（正文里没有这个词）')
                      return lines.join('\n')
                    })
                    .join('\n')}`
            return [{ type: 'text', text: warn + body }]
          }
        },
        async execute(args) {
          await initPromise
          const query = String(args?.query || '').trim()
          const kind = String(args?.kind || '').trim()
          const tag = String(args?.tag || '').trim()
          const composed = [query, kind ? `kind:${kind.replace(/^\./, '')}` : '', tag ? `tag:${tag}` : '']
            .filter(Boolean)
            .join(' ')
          const strict = typeof args?.strict === 'boolean' ? args.strict : undefined
          const hits = await store.search(composed, Number(args?.limit) || 8, strict === undefined ? {} : { strict })
          return {
            query: composed,
            hits: hits.length,
            total: store.items().length,
            warnings: queryWarnings(composed),
            results: hits.map((hit) => ({
              id: hit.item.id,
              name: hit.item.name,
              kind: hit.item.kind,
              size: Number(hit.item.size) || 0,
              textChars: Number(hit.item.textChars) || 0,
              score: hit.score,
              snippet: hit.snippet,
              matchedBy: hit.matchedBy || '',
              folderPath: store.folderPath(hit.item.folderId),
              remark: String(hit.item.remark || ''),
              path: store.filePath(hit.item)
            }))
          }
        }
      }),
    'DSH-library: library_search'
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'library_read',
        description:
          '读取「本地资料库」里某个文件的正文（PDF/Word/Excel/PPT 抽取后的纯文本）。用 library_search / library_list 拿到 id 后再调它。二进制文件（图片等）没有正文，会返回磁盘路径，可再用读图工具打开该路径。',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: '条目 id（ll-…）。也可以改用 name 精确匹配。' },
            name: { type: 'string', description: '文件名（精确匹配，二选一）' },
            maxChars: { type: 'number', description: '本次最多返回多少字符，默认 20000' },
            offset: { type: 'number', description: '从第几个字符开始读，默认 0。返回里会给 nextOffset，长文档可接着读下一段。' }
          },
          additionalProperties: false
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              found: { type: 'boolean' },
              id: { type: 'string' },
              name: { type: 'string' },
              kind: { type: 'string' },
              path: { type: 'string' },
              folderPath: { type: 'string' },
              remark: { type: 'string' },
              text: { type: 'string' },
              total: { type: 'number' },
              offset: { type: 'number' },
              nextOffset: { type: 'number' },
              remaining: { type: 'number' },
              truncated: { type: 'boolean' },
              note: { type: 'string' }
            }
          },
          render: (_args, value) => {
            if (!value.found) return [{ type: 'text', text: '本地资料库里没有这个文件；先用 library_list 或 library_search 确认 id。' }]
            if (!value.text) {
              // 有正文但这次一个字都没读到，说明 offset 已经越过末尾，别说成"没有可读正文"。
              if (value.total > 0) {
                return [
                  {
                    type: 'text',
                    text: `${value.name} 已经读到末尾了（全文 ${value.total} 字符）。要看开头请把 offset 设成 0，或换一个更小的 offset。`
                  }
                ]
              }
              return [
                {
                  type: 'text',
                  text: `${value.name}（${value.kind}，${value.path}）没有可读正文${value.note ? `：${value.note}` : ''}。图片等二进制文件可以直接打开上面的路径。`
                }
              ]
            }
            // 注意：readText 可能已经给正文尾巴拼了续读提示，value.text.length 会偏大，
            // 这里用 nextOffset 反推真正读到的位置。
            const endPos = value.nextOffset > 0 ? value.nextOffset : value.offset + value.text.length
            const range =
              value.offset > 0 || value.remaining > 0
                ? `\n\n（第 ${value.offset + 1}–${endPos} 字 / 全文 ${value.total} 字符${value.remaining > 0 ? `，还有 ${value.remaining} 字未读：再调一次 library_read 并设 offset=${value.nextOffset}` : '，已到末尾'}）`
                : ''
            return [{ type: 'text', text: `# ${value.name}（${value.kind}）\n${locationLine(value)}${range}\n\n${value.text}` }]
          }
        },
        async execute(args, exec) {
          await initPromise
          const id = String(args?.id || '').trim()
          const wantedName = String(args?.name || '').trim()
          const item = id ? store.get(id) : wantedName ? store.items().find((it) => it.name === wantedName) : undefined
          if (!item) {
            return {
              found: false,
              id,
              name: wantedName,
              kind: '',
              path: '',
              text: '',
              total: 0,
              offset: 0,
              nextOffset: 0,
              remaining: 0,
              truncated: false,
              note: 'not-found'
            }
          }
          const read = await store.readText(item.id, Number(args?.maxChars) || 20000, Number(args?.offset) || 0)
          // 读过就算访问过 —— 面板的「最近访问」靠这个排序，这也是用户唯一会看的"我最近翻了什么"。
          await store.touchAccess(item.id).catch(() => {})
          // 主动读取一个文件，本身就说明它是这次要做的事的依据：登记进本会话工作基底，
          // 之后每一轮提示词都会带上它，避免下一轮忘了"照什么改"。
          try {
            await basesReady
            const session = exec && exec.agent ? exec.agent.session : null
            if (session) pinToSession(session, [{ ...item, folderPath: store.folderPath(item.folderId) }])
          } catch (e) {}
          return {
            found: true,
            id: item.id,
            name: item.name,
            kind: item.kind,
            path: store.filePath(item),
            folderPath: store.folderPath(item.folderId),
            remark: String(item.remark || ''),
            text: read?.text || '',
            total: read?.total || 0,
            offset: read?.offset || 0,
            nextOffset: read?.nextOffset || 0,
            remaining: read?.remaining || 0,
            truncated: Boolean(read?.truncated),
            note: item.note || ''
          }
        }
      }),
    'DSH-library: library_read'
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'library_base',
        description:
          '把资料库里的文件登记为「本会话的工作基底」：一旦登记，之后每一轮都会强制参考它们，不需要用户再提醒。'
          + '当用户说“这就是我要改的源码 / 以这份为准 / 后面都照着这个做”，或你判断某个文件是整个任务的事实依据时调用。'
          + '不传 files 时返回当前基底；action=clear 清空。',
        parameters: {
          type: 'object',
          properties: {
            files: {
              type: 'array',
              items: { type: 'string' },
              description: '文件 id 或文件名，可多个。留空表示只看当前基底。'
            },
            topic: {
              type: 'string',
              description: '这个会话在做什么（如“改 GP-Next 的 mod 源码”），会一起写进每轮提示词'
            },
            action: {
              type: 'string',
              enum: ['set', 'clear'],
              description: 'set（默认）登记；clear 清空当前会话的工作基底'
            }
          },
          additionalProperties: false
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ok: { type: 'boolean' },
              topic: { type: 'string' },
              added: { type: 'number' },
              count: { type: 'number' },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    folderPath: { type: 'string' },
                    remark: { type: 'string' }
                  }
                }
              },
              missing: { type: 'array', items: { type: 'string' } }
            }
          },
          render: (_args, value) => {
            if (!value.ok) return [{ type: 'text', text: '当前会话没有登记工作基底。' }]
            if (value.count === 0) return [{ type: 'text', text: '已清空本会话的工作基底。' }]
            const rows = (value.items || []).map(
              (it) => '- ' + (it.folderPath ? it.folderPath + '/' : '') + it.name + (it.remark ? '（' + it.remark + '）' : '') + ' · id:' + it.id
            )
            const parts = [
              '本会话的工作基底共 ' + value.count + ' 个文件' + (value.added ? '（本次新增 ' + value.added + ' 个）' : '') + '：',
              value.topic ? '这个会话在做的：' + value.topic : '',
              ...rows,
              '从现在起每一轮都会强制带上它们；改动前先 library_read 取当前内容。'
            ].filter(Boolean)
            if (value.missing && value.missing.length) parts.push('没找到：' + value.missing.join('、'))
            return [{ type: 'text', text: parts.join('\n') }]
          }
        },
        async execute(args, exec) {
          await initPromise
          await basesReady
          const session = exec && exec.agent ? exec.agent.session : null
          const rec = baseOf(session)
          const action = String(args?.action || 'set')
          if (action === 'clear') {
            if (rec) { rec.items.clear(); rec.topic = '' }
            saveBases()
            return { ok: true, topic: '', added: 0, count: 0, items: [], missing: [] }
          }
          const wanted = Array.isArray(args?.files) ? args.files.map((x) => String(x).trim()).filter(Boolean) : []
          const resolved = []
          const missing = []
          for (const key of wanted) {
            const item = store.get(key) || store.items().find((it) => it.name === key)
            if (item) resolved.push({ ...item, folderPath: store.folderPath(item.folderId) })
            else missing.push(key)
          }
          const added = rec ? pinToSession(session, resolved, args?.topic) : 0
          const items = rec ? [...rec.items.values()] : []
          return {
            ok: true,
            topic: rec ? rec.topic : '',
            added,
            count: items.length,
            items: items.map((it) => ({ id: it.id, name: it.name, folderPath: it.folderPath || '', remark: it.remark || '' })),
            missing
          }
        }
      }),
    'DSH-library: library_base'
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'library_save',
        description:
          '把一段文本（整理好的结论、笔记、抓下来的网页正文、报告草稿）存进「本地资料库」，之后任何会话都能检索到。文件名请带上扩展名，例如 2026-10-30-SDK调研.md。',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '文件名（含扩展名，如 xxx.md）' },
            content: { type: 'string', description: '正文内容' },
            tags: {
              type: 'array',
              items: { type: 'string' },
              description: '可选标签，便于检索'
            },
            folder: {
              type: 'string',
              description: '可选：存到哪个文件夹，写路径即可（如 "论文/投稿"），不存在会自动逐级创建；不传则存到库根目录'
            },
            remark: {
              type: 'string',
              description: '可选：一句话备注，说明这份东西是什么、给谁用、结论是什么。用户会在面板里看到它，之后的会话也会读到'
            }
          },
          required: ['name', 'content'],
          additionalProperties: false
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              saved: { type: 'boolean' },
              id: { type: 'string' },
              name: { type: 'string' },
              path: { type: 'string' },
              folderPath: { type: 'string' },
              textChars: { type: 'number' }
            }
          },
          render: (_args, value) => [
            {
              type: 'text',
              text: value.saved
                ? `已存入本地资料库：${value.name}（${value.textChars} 字）\n${locationLine(value)}`
                : '没有存成功：文件名或正文为空。'
            }
          ]
        },
        async execute(args) {
          await initPromise
          // 注意：sanitizeName('') 会返回「未命名」，所以必须先判原始文件名，
          // 否则传一个空名字会静默存成「未命名」而不是返回 saved:false。
          const rawName = String(args?.name ?? '').trim()
          const fileName = rawName ? sanitizeName(rawName) : ''
          const content = String(args?.content ?? '')
          if (!rawName || content.trim() === '') {
            return { saved: false, id: '', name: fileName, path: '', folderPath: '', textChars: 0 }
          }
          const folderPath = String(args?.folder || '').trim()
          const folderId = folderPath ? await store.ensureFolderPath(folderPath) : ''
          const { item } = await store.addFile({
            name: fileName,
            buffer: Buffer.from(content, 'utf8'),
            kind: guessKind(fileName, 'text/plain'),
            addedBy: 'agent',
            tags: Array.isArray(args?.tags) ? args.tags : [],
            folderId,
            remark: String(args?.remark || '')
          })
          if (!item) return { saved: false, id: '', name: fileName, path: '', folderPath: '', textChars: 0 }
          await store.applyExtraction(item.id, { text: content, kind: 'text', note: '' })
          return {
            saved: true,
            id: item.id,
            name: item.name,
            path: store.filePath(item),
            folderPath: store.folderPath(item.folderId),
            textChars: content.length
          }
        }
      }),
    'DSH-library: library_save'
  )

  // ── 实时资料库清单：注入到系统提示词，让模型不用被 @ 也知道有什么 ─────
  // 每次组装提示词时求值，用户新传的文件当轮就能被看到。
  const buildInventory = () => {
    const LIMIT_FILES = 60
    let all = []
    try { all = store.items() || [] } catch (e) { return '' }
    const live = all.filter((it) => !it.trashedAt)
    if (!live.length) return '资料库当前是空的。'
    let folders = []
    try { folders = store.folders() || [] } catch (e) {}

    const byFolder = new Map()
    for (const it of live) {
      const key = it.folderId || ''
      if (!byFolder.has(key)) byFolder.set(key, [])
      byFolder.get(key).push(it)
    }
    const lines = []
    const fmt = (n) => {
      const v = Number(n) || 0
      if (v < 1024) return v + 'B'
      if (v < 1024 * 1024) return (v / 1024).toFixed(0) + 'KB'
      return (v / 1024 / 1024).toFixed(1) + 'MB'
    }
    const describe = (it) => {
      const bits = [it.name, `${it.kind || 'file'}/${fmt(it.size)}`, `id:${it.id}`]
      if (it.remark) bits.push(`备注:${it.remark}`)
      return '- ' + bits.join(' · ')
    }
    const shown = []
    const addFolder = (fid, depth) => {
      const pad = '  '.repeat(depth)
      const items = byFolder.get(fid) || []
      const sub = folders.filter((f) => (f.parentId || '') === fid)
      for (const f of sub) {
        lines.push(`${pad}📁 ${f.name}/${f.remark ? '（备注:' + f.remark + '）' : ''}`)
        addFolder(f.id, depth + 1)
      }
      for (const it of items) {
        if (shown.length >= LIMIT_FILES) return
        shown.push(it)
        lines.push(pad + describe(it))
      }
    }
    addFolder('', 0)

    const total = live.length
    const hidden = total - shown.length
    const head = `资料库共 ${total} 个文件${folders.length ? '、' + folders.length + ' 个文件夹' : ''}。`

    const tail = hidden > 0 ? `\n（另有 ${hidden} 个文件未列出，用 library_search 检索）` : ''
    return head + '\n' + lines.join('\n') + tail
  }

  // ── 系统提示词：让每个新会话都知道资料库的存在 ────────────────────────
  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: 'tool:local-library',
        order: 950,
        // text 是函数：每次组装提示词时求值，清单随资料库实时变化，
        // 用户新传的文件当轮就能被模型看到，不依赖用户主动 @ 或提起。
        text: () => [
          '## 本地资料库',
          '',
          '本机有一份由用户维护的「本地资料库」，跨会话共享，磁盘目录会随工具结果给出。当任务可能涉及用户已有的材料——论文、公司文档、报表、笔记、截图、聊天导出——先用 library_search（关键词）或 library_list（全貌）查一遍，不要一上来就要求用户重新上传文件。',
          '',
          '**下面的清单是资料库的实时内容。回答任何可能与其相关的问题前，先扫一眼这里有没有对得上的文件；有就直接 library_read 取正文，不需要用户再提一次文件名。**',
          '',
          '### 当前资料库内容',
          '',
          buildInventory(),
          '',
          '- library_list：列出库里有什么（id / 名称 / 类型 / 大小 / 上传时间 / 所在文件夹 / 备注 / 磁盘路径）。',
          '- library_search：按关键词检索文件名、备注、文件夹路径与正文（PDF、Word、Excel、PPT 已抽取为纯文本；图片在配了视觉模型时按其内容描述检索）。中文按两字组合匹配，长句也能命中。可用 kind= / tag= 过滤。',
          '- library_read：读某条目的正文，支持 offset 分段读长文档；图片等二进制文件会返回磁盘路径，可直接用读图工具打开那个路径。',
          '- library_save：把这次整理的结论或抓下来的长文存回库里，供以后的会话复用；可以指定 folder（如 "论文/投稿"，自动建目录）和一句 remark。',
          '',
          '用户会对文件和文件夹改名、写备注、用文件夹分类。**备注（remark）是他自己写的"这东西是什么"，权重和文件名一样高**：检索结果里的「备注：」和「位置：」要当真读——它常常直接说明了用途、版本或结论（"这是导师改过的版本""客户只认这版数字"），比正文摘要更能决定该不该用这份材料。',
          '用户提到某个文件夹（"论文那个文件夹里"）时，用 library_list 看整棵树，或直接对文件夹名做 library_search。',
          '',
          '检索结果太杂（擦边命中多）时，给 library_search 加 strict: true 走严格匹配；用户也可以在 设置 → 本地资料库 里把「严格匹配」默认打开。',
          '',
          '用户说"我之前给你的那份资料""看下我的文档""根据我的笔记"时，指的就是这里。反过来，当用户的请求会用到他们自己的材料（写周报、做方案、引用数据、沿用上次的结论），而你还不确定库里有没有相关文件时，先 library_list 看一眼——一次调用成本很低，比让用户重新上传、或者凭猜测作答要好。',
          '',
          '### 工作基底：重要文件不能靠用户反复提醒',
          '',
          '当一个会话有了明确的产出物（改某个项目的源码、按某份规范写东西、依据某份数据出结论），相关文件就是这个会话的「工作基底」。**你要自己判断并登记，不要等用户每一轮再强调一次。**',
          '',
          '- 用户上传或指给你一批源码/规范/数据并说"照这个改""基于这个做"→ 立刻调 library_base 把它们登记进去，topic 写清这个会话在做什么，然后告诉用户"已登记为工作基底"。',
          '- 你用 library_read 读过的文件会自动进入基底——所以**先去读，别凭上下文印象动手**。',
          '- 基底会每轮出现在提示词里。看到它，就意味着这一轮动手前必须先取回那些文件的当前内容再改；改完回头核对是否仍然自洽。',
          '- 用户要求换依据、或那批文件不再相关时，用 library_base 的 action=clear 或重新 set，不要留着过期的基底干扰判断。',
          '',
          '这条的意义是：用户不该为了让你别忘记一份源码而每轮重复喊话。把它登记一次，后面每轮你自己就会带上它。'
        ].join('\n'),
        interpolate: false
      }),
    'DSH-library: prompt section'
  )

  // 每轮求值：把当前会话的工作基底渲染进提示词。用 context() 而不是 section()，
  // 因为 section 是全局静态的，只有 context 拿得到这一轮的 agent/session。
  ctx.effect(
    () =>
      ctx.systemPrompt.context({
        name: 'tool:local-library-base',
        order: 951,
        interpolate: false,
        text: (context) => {
          const session = context && context.agent ? context.agent.session : null
          try { return renderSessionBase(session) } catch (e) { return '' }
        }
      }),
    'DSH-library: session base context'
  )
}
