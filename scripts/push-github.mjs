#!/usr/bin/env node
/**
 * 通过 GitHub 的 Git Data API 发布仓库。
 *
 * 为什么不用 git push：部分机器到 github.com:443 不通（连上不、直接超时），
 * 而 api.github.com 正常。Git Data API 全程只走 api.github.com，
 * 因此不需要 git 二进制、不需要 credential helper，也不需要能连 github.com。
 *
 * 用法：
 *   GITHUB_TOKEN=<token> node scripts/push-github.mjs \
 *     --repo OWNER/NAME --dir . --message "改了什么"
 *
 * 增量：先取远端当前树的 path→sha，内容未变的文件直接复用远端 blob sha，
 * 不重复上传（本机流量敏感时这点很重要）。
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { join, relative, resolve } from 'node:path'

const API = 'https://api.github.com'
const DEFAULT_EXCLUDE_DIRS = new Set(['node_modules', '.git', '.dsh', '.cache', 'dist', 'build'])
const DEFAULT_EXCLUDE_FILES = /\.(log|idsig|tmp|swp)$/

function parseArgs(argv) {
  const out = { branch: 'main', dir: '.', exclude: [], force: false, dryRun: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} 缺少值`)
      return v
    }
    if (a === '--repo') out.repo = next()
    else if (a === '--dir') out.dir = next()
    else if (a === '--branch') out.branch = next()
    else if (a === '--message') out.message = next()
    else if (a === '--token') out.token = next()
    else if (a === '--token-file') out.tokenFile = next()
    else if (a === '--exclude') out.exclude.push(next())
    else if (a === '--force') out.force = true
    else if (a === '--dry-run') out.dryRun = true
    else if (a === '--help' || a === '-h') out.help = true
    else throw new Error(`未知参数 ${a}`)
  }
  return out
}

function usage() {
  console.log(`用法: node scripts/push-github.mjs --repo OWNER/NAME [选项]

  --repo OWNER/NAME   目标仓库（不存在则创建为 public）
  --dir PATH          要发布的目录，默认当前目录
  --branch NAME       分支，默认 main
  --message TEXT      提交信息，默认按时间生成
  --token TOKEN       GitHub token；也可用环境变量 GITHUB_TOKEN / GH_TOKEN
  --token-file PATH   从文件读取 token（一行纯文本）
  --exclude NAME      额外排除的目录名，可重复
  --force             非快进时强制移动分支
  --dry-run           只列出将要上传的文件`)
}

async function resolveToken(args) {
  if (args.token) return args.token.trim()
  for (const key of ['GITHUB_TOKEN', 'GH_TOKEN']) {
    const value = process.env[key]
    if (value && value.trim()) return value.trim()
  }
  if (args.tokenFile) {
    const text = (await readFile(args.tokenFile, 'utf8')).trim()
    if (!text) throw new Error(`${args.tokenFile} 是空的`)
    return text
  }
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim()
  } catch {
    // 没装 gh 或未登录，落到下面的报错
  }
  throw new Error('没有 token：设置环境变量 GITHUB_TOKEN，或传 --token / --token-file')
}

function makeClient(token) {
  return async function api(method, path, body) {
    const res = await fetch(API + path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'user-agent': 'dsh-vault-publish',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    let data = {}
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = { raw: text }
      }
    }
    return { status: res.status, ok: res.ok, data }
  }
}

/** git 用 "blob <size>\0<content>" 的 sha1 做内容寻址，和远端 tree 的 sha 同一套算法。 */
function gitBlobSha(buffer) {
  const header = Buffer.from(`blob ${buffer.length}\0`, 'utf8')
  return createHash('sha1').update(header).update(buffer).digest('hex')
}

async function collectFiles(root, extraExclude) {
  const files = []
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (DEFAULT_EXCLUDE_DIRS.has(entry.name) || extraExclude.has(entry.name)) continue
        await walk(full)
      } else if (entry.isFile()) {
        if (DEFAULT_EXCLUDE_FILES.test(entry.name)) continue
        files.push(full)
      }
    }
  }
  await walk(root)
  return files
}

async function remoteTree(api, repo, branch) {
  const { ok, data } = await api('GET', `/repos/${repo}/git/trees/${branch}?recursive=1`)
  if (!ok) return new Map()
  return new Map(data.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]))
}

async function ensureRepo(api, repo, branch) {
  const { status, data } = await api('GET', `/repos/${repo}`)
  if (status === 200) {
    console.log(`仓库已存在: ${data.html_url}`)
    return data
  }
  const [owner, name] = repo.split('/')
  const { status: created, data: repoData } = await api('POST', '/user/repos', {
    name,
    private: false,
    auto_init: false,
    description: name,
  })
  if (created !== 201) {
    throw new Error(`创建仓库失败 ${created}: ${repoData.message ?? ''}（--repo 需为当前 token 账号下的 OWNER/NAME）`)
  }
  console.log(`仓库已创建: ${repoData.html_url}`)
  return repoData
}

async function seedEmptyRepo(api, repo, branch) {
  // 空仓库的 blobs API 会返回 409，必须先用 Contents API 落一个文件把分支建出来。
  const { status, data } = await api('PUT', `/repos/${repo}/contents/.gitignore`, {
    message: 'init',
    content: Buffer.from('node_modules/\n').toString('base64'),
    branch,
  })
  if (status !== 200 && status !== 201) {
    throw new Error(`初始化分支失败 ${status}: ${data.message ?? ''}`)
  }
  return data.commit.sha
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) return usage()
  if (!args.repo || !args.repo.includes('/')) {
    usage()
    throw new Error('必须给 --repo OWNER/NAME')
  }
  const root = resolve(args.dir)
  const exclude = new Set(args.exclude)
  const message = args.message || `发布 ${new Date().toISOString()}`

  const files = await collectFiles(root, exclude)
  const totalBytes = (await Promise.all(files.map((f) => stat(f)))).reduce((n, s) => n + s.size, 0)
  console.log(`待发布 ${files.length} 个文件，共 ${(totalBytes / 1024).toFixed(0)} KB，目标 ${args.repo}@${args.branch}`)

  if (args.dryRun) {
    for (const f of files) console.log('  ' + relative(root, f))
    return
  }

  // dry-run 不需要凭据，所以放到它之后才解析 token。
  const api = makeClient(await resolveToken(args))
  await ensureRepo(api, args.repo, args.branch)

  let head = null
  const { ok, data: refData } = await api('GET', `/repos/${args.repo}/git/ref/heads/${args.branch}`)
  if (ok) head = refData.object.sha

  const existing = head ? await remoteTree(api, args.repo, args.branch) : new Map()
  if (!head) head = await seedEmptyRepo(api, args.repo, args.branch)

  const tree = []
  let uploaded = 0
  let reused = 0
  for (const file of files) {
    const path = relative(root, file).split('\\').join('/')
    const content = await readFile(file)
    const sha = gitBlobSha(content)
    if (existing.get(path) === sha) {
      tree.push({ path, mode: '100644', type: 'blob', sha })
      reused++
      continue
    }
    const { status, data } = await api('POST', `/repos/${args.repo}/git/blobs`, {
      content: content.toString('base64'),
      encoding: 'base64',
    })
    if (status !== 200 && status !== 201) {
      throw new Error(`上传 ${path} 失败 ${status}: ${data.message ?? ''}`)
    }
    tree.push({ path, mode: '100644', type: 'blob', sha: data.sha })
    uploaded++
  }
  console.log(`blob: 新上传 ${uploaded} 个，复用远端 ${reused} 个`)

  // 远端有、本地已删的文件靠这棵树自然消失——整棵树是全量覆盖，不做增量合并。
  const removed = [...existing.keys()].filter((p) => !files.some((f) => relative(root, f).split('\\').join('/') === p))
  if (removed.length) console.log(`将从仓库移除 ${removed.length} 个文件: ${removed.slice(0, 5).join(', ')}${removed.length > 5 ? ' …' : ''}`)

  if (uploaded === 0 && removed.length === 0) {
    console.log('内容无变化，无需提交')
    return
  }

  const { status: treeStatus, data: treeData } = await api('POST', `/repos/${args.repo}/git/trees`, { tree })
  if (treeStatus !== 201) throw new Error(`建 tree 失败 ${treeStatus}: ${treeData.message ?? ''}`)

  const { status: commitStatus, data: commitData } = await api('POST', `/repos/${args.repo}/git/commits`, {
    message,
    tree: treeData.sha,
    parents: [head],
  })
  if (commitStatus !== 201) throw new Error(`建 commit 失败 ${commitStatus}: ${commitData.message ?? ''}`)

  const { status: refStatus, data: refOut } = await api('PATCH', `/repos/${args.repo}/git/refs/heads/${args.branch}`, {
    sha: commitData.sha,
    force: args.force,
  })
  if (refStatus !== 200) throw new Error(`更新分支失败 ${refStatus}: ${refOut.message ?? ''}`)

  const { data: repo } = await api('GET', `/repos/${args.repo}`)
  console.log(`完成: ${commitData.sha.slice(0, 8)} → ${repo.html_url}/tree/${args.branch}`)
}

main().catch((error) => {
  console.error('失败:', error.message)
  process.exitCode = 1
})