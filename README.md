# dsh-vault · 定制资料库

基于 gch3212/DSH-library 定制的本地资料库插件。原始文件完整保留（非 RAG 切块），跨会话共享。

## 定制功能

1. **会话输入框资料选择器**：输入框左侧「▤」按钮，像选文件一样选「整个项目 / 文件夹 / 单个文件」，选中后把 `@资料:<路径>` 写入草稿，模型侧的 library_list/search/read 工具按路径读取。
2. **zip 自动解压**：`POST /dsh-local-library/upload-zip`，按包内相对路径建目录、逐文件入库，保留目录层级，自动跳过隐藏文件与超大文件。
3. **手机端适配**：窄屏（≤820px）资料面板侧栏折叠为横向条、预览区堆叠、触控目标 ≥44px；选择器弹出层在手机上变底部抽屉。
4. dsh 调性配色：跟随 `--dsw-*` 主题变量。

## 原有功能（保留）

- 文件夹树、备注、最近访问、工作生成文件
- `library_list` / `library_search` / `library_read` / `library_save` 四个模型工具
- 系统提示词自动注入（新会话天然知道资料库存在）
- 全文检索（中文 bigram）、PDF/Office/文本抽取、防重复、回收站

数据与 DSH-library 共用目录：`~/.dsh/local-library/`。
