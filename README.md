# dsh-vault

DSH 的本地资料库插件：把文件放进一个跨会话共享的库，之后的每个会话都能直接检索、读取、引用，不用重复上传。

Fork 自 [gch3212/DSH-library](https://github.com/gch3212/DSH-library)，在其上做了会话内选择器、压缩包自动解压、界面重做与官方主题令牌适配。

## 它是知识库，不是 RAG

这一点决定了全部设计取舍：

| | dsh-vault | 典型 RAG 知识库 |
|---|---|---|
| 文件 | 原样保存在 `files/<id><ext>` | 切块后进向量库，原件通常不留 |
| 检索 | 抽取文本 + 中文 bigram 倒排，命中即返回全文 | 向量相似度，返回 top-k 片段 |
| 读到的内容 | 完整原文，可分段读 | 拼接的 chunk，可能截断在句子中间 |
| 结果可预期性 | 关键词命中就是命中，能解释 | 相似度阈值玄学，同义改写才召回 |
| 跨会话 | 全库共享，永久留存 | 依附于建索引时的嵌入模型 |

所以：**要精确找一份文件、引用一段原文、保留附件原本的目录结构，用这个。** 要的是"我记得大概聊过什么概念"，向量库才更合适。

## 功能

### 会话内选择器

输入框左侧有个资料库按钮，点开像选文件一样从库里挑东西：

- 逐层进入文件夹，**同级文件夹与文件不混在一起显示**——先在文件夹层选，点进去才看到内容，父级路径一直保留在面包屑里。
- 勾选文件夹 = 选中整个文件夹；勾选项目根 = 选中整个项目。
- 选中后把 `@资料:<路径>` 写进草稿，模型侧按路径用 `library_read` 取正文。
- 弹层固定在输入卡**上方**，不遮挡输入框；窄屏下转为底部抽屉。

### 压缩包自动解压

上传 `.zip` 时按包内相对路径建目录、逐文件入库，解压目标是**以压缩包名命名的文件夹**，永远不会散落到当前目录。zip 走内存里的 fflate 快路径；7z / rar / tar / gz / bz2 / xz 交给系统 `7z`。隐藏文件和超过单文件上限的条目跳过。

### 检索

- 中文按两字组合切分，长句也能命中（"预算表里的差旅费"能搜到含"差旅费"的文档）。
- 文件名、备注、文件夹路径、正文一起参与打分；备注权重与文件名同级——它写的是"这东西是什么"，往往比正文摘要更能决定该不该用。
- `matchMode` 可选 `loose`（默认）与 `strict`（要求命中率高，减少擦边结果）。
- 正文缓存上限 48MB，检索时不必每条读盘，也不会把整库塞进内存。

### 其它

文件夹树、备注、最近访问、回收站（30 天）、防重复入库、工作区生成文件收集、系统提示词自动注入（新会话天然知道库的存在）。

## 安装

这是一个 DSH bundle：`package.json` 声明 `dsh.bundle.patch`，`cordis.patch.yml` 把插件 insert 进 cordis 图。走官方安装流程即可，**不要手写 profile 的 `package.json` 或 `cordis.patch.yml`**——安装动作会自己完成依赖登记、bundle 选择和补丁合成。

**在界面里装**：打开 Plugins，点 Add plugin，选择本仓库目录。

**让 agent 装**：把本目录的绝对路径作为 `target` 交给 `plugin_manager` 的 `install_bundle`。

装完在 Plugins 列表里能看到「资料库」一行，图标、标题、描述来自 `package.json` 的 `icon` 与 `locale/*.json` 的 `meta`。新开会话即可使用，`library_*` 四个工具和系统提示词注入随之生效。

插件数据落在 `$DSH_HOME/local-library/`（未设该变量时是 `~/.dsh/local-library/`），与是否重装插件无关——卸载插件不会删库，重装后原样接着用。

### 卸载

Plugins 里移除 bundle 即可。库数据留在磁盘上；要彻底清掉，另行删除 `$DSH_HOME/local-library/`。

## 模型工具

| 工具 | 作用 | 主要参数 |
|---|---|---|
| `library_list` | 列出库内全部资料与文件夹树 | `limit` |
| `library_search` | 按关键词检索文件名与正文 | `query` `strict` `kind` `tag` `limit` |
| `library_read` | 读某条目的正文，支持长文分段 | `id` / `name` `offset` `maxChars` |
| `library_save` | 把一段文本存回库里 | `name` `content` `folder` `remark` `tags` |

`library_save` 可以带 `folder`（如 `"论文/投稿"`，自动逐级建目录）和一句 `remark`。写回库里的结论，下次会话能直接检索到。

## HTTP 接口

前缀 `/dsh-local-library`，供设置页与选择器调用。全部 route：

```
list  tree  item  file  preview  download  stats  recent  workfiles
upload  upload-archive  upload-zip  extract  import-path  open-path
folder  move  remark  touch  delete  trash  restore  purge  trash/empty
reindex  config  bundle
```

要点：

- 上传按流式落盘，内存占用与文件大小无关。
- 单文件上限 **512MB**（`MAX_UPLOAD_BYTES`），响应上限 = 该值 + 1MB 余量。
- `config` 的 `GET` / `PUT` 控制 `matchMode`，非法值返回 400 并列出允许值。

## 数据目录

```
$DSH_HOME/local-library/
  index.json          条目元数据（tmp + rename 原子写）
  files/<id><ext>     原始文件，一个字节不动
  text/<id>.txt       抽取出来的可检索文本
  open/<id>/<原名>    硬链接到 files/，供 DSH 文档面板按原文件名打开
```

`DSH_HOME` 未设置时回退到 `~/.dsh`（Windows 上是用户目录下的 `.dsh`）。`open/` 是派生数据，删掉会按需重建，不影响任何条目。

所有写操作走同一条串行队列，避免并发上传/删除把 `index.json` 写乱。

## 支持的格式

| 类型 | 处理 |
|---|---|
| `pdf` `docx` `xlsx` `pptx` `txt` `md` `csv` `json` | 抽取纯文本进 `text/`，可全文检索 |
| 图片 `png` `jpg` `webp` `gif` `bmp` | 可选视觉模型生成中文描述，描述参与检索 |
| 其它二进制 | 正常入库、下载、预览，仅按文件名与备注检索 |

### 图片描述（可选）

走 OpenAI 兼容的 `chat/completions`。配置挂在 bundle row 上，也就是 `cordis.patch.yml` 里 insert 的那条记录的 `config.vision`，安装后没有 UI 开关：

```yaml
- insert:
    - id: dsh-vault
      name: 'dsh-vault'
      config:
        vision:
          enabled: true
          apiKey: YOUR_KEY
          # endpoint 与 model 有默认值，可省
```

`enabled` 必须是 `true` **且** `apiKey` 非空才启用，只填 key 不会自动打开——两个条件缺一个就等于没配。

其余字段：`endpoint`（默认智谱 `open.bigmodel.cn` 的 `chat/completions`）、`model`（默认 `glm-4v-flash`，免费档）、`timeoutMs`（默认 45s）、`prompt`（默认内置中文描述提示词）。

不配就不启用：图片照常上传和下载，只是搜不到图里的文字。单图超过 4MB 直接跳过，不拖慢入库。

## 界面约定

面板挂在 DSH 官方主题令牌上，浅色/深色两套主题都跟随宿主，不硬编码颜色：

- 常驻面板（导航、预览、选择器）用 `--dsw-specific-menu` + 官方 `--dsw-menu-backdrop-filter` + `--dsw-elevation-panel`，与宿主菜单同材质。
- 二级浮层（上传抽屉、对话框、toast、拖拽蒙层）用 `--dsw-alias-bg-overlay` / `bg-mask-*`。
- 品牌标识是"标识"不是"操作"：中性底 + 正文色图标，不与侧栏选中色（`state-business-tertiary`）抢语义；主操作按钮才用 `button-primary-fill` 高对比实底。
- 图标全部内联 SVG，`stroke-width: 1.7`、`round` 端点。刷新图标按同心圆几何绘制：圆心统一 `(12,12)`、半径 `9`、两段 135° 弧，缺口留给箭头，箭头严格 180° 中心对称。

## 开发

前置：Node ≥ 20。非 zip 的压缩包（7z / rar / tar / gz / bz2 / xz）交给系统 7z——启动时探测 `7z`、`7za`、`7zr`，一个都没有则这类包解不开，zip 不受影响（走内置 fflate）。

客户端与 CSS 同在一个文件（`lib/client.js`），顶部的 `CSS_VER` 是浏览器缓存版本号。改完 UI 就得递增它，否则浏览器继续用旧包，表现是"改了没生效"。改完先 `node --check lib/client.js` 过一遍语法。

生效边界：DSH 安装新 bundle 可以走 HMR，但替换一个已安装的包要重启，才会加载新的 JS 模块代次。别把 HMR 当成包更新已生效的证据。

图标一律用内联 SVG（`Icon` 组件 + path），不用字符顶替：字符的字形、宽度、基线和字体会随系统变化，无法与设计对齐，也无法参与主题着色。

## 发布

某些网络环境下 `github.com:443` 不可达，`git push` 会挂住直到超时。发布脚本因此全程只走 `api.github.com` 的 Git Data API：不需要 git 二进制、不需要凭据助手，也不要求这台机器能连上 github.com。

```bash
GITHUB_TOKEN=<token> node scripts/push-github.mjs \
  --repo OWNER/NAME \
  --dir . \
  --message "描述这次改动"
```

token 依次取 `--token`、`GITHUB_TOKEN`、`GH_TOKEN`、`--token-file`，都没有则退回 `gh auth token`。

脚本做的事：列出文件，逐个建 blob，组装 tree，建 commit（父提交取当前分支头），最后把分支 ref 指过去。空仓库先落一个文件建出分支，再覆盖成完整树。

可选参数：`--branch`（默认 `main`）、`--force`（非快进时强制）、`--exclude`（额外排除的目录名，默认已含 `node_modules` `.git`）、`--dry-run`（只列将上传的文件）。

## 目录结构

```
lib/index.js     插件入口：路由、工具定义、系统提示词注入
lib/client.js    客户端全部 UI，含 CSS（字符串模板）与 CSS_VER
lib/store.js     存储层：index.json、原子写、串行队列、全文检索
lib/extract.js   文本抽取（pdf / office / 纯文本）
lib/pdftext.js   PDF 文本提取
lib/zip.js       zip 打包与解包
lib/vision.js    图片描述（OpenAI 兼容）
lib/sessions.js  会话与工作区文件收集
assets/          插件图标
cordis.patch.yml 插件挂载补丁
scripts/         维护脚本
```

## 限制与取舍

- 单文件 512MB 硬上限，超了返回 413。
- 回收站保留 30 天，之后 purge。
- 图片检索依赖视觉模型；没配就只能按文件名找图。
- 检索是词面匹配，同义改写召回不到——这是"知识库"路线带来的固有取舍，不是 bug。

## 来源与许可

Fork 自 [gch3212/DSH-library](https://github.com/gch3212/DSH-library)，保留其四个模型工具、存储层与检索实现。MIT。