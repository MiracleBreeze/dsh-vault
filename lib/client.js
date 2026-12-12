/**
 * DSH Vault · 客户端半侧 —— 从零重写的资料库界面。
 *
 * 纯副作用脚本，无顶层 import/export，由 DSH 模块加载器注入 require。
 * 与宿主半侧通过 /dsh-local-library/* 同源通信。
 *
 * 设计：DeepSeek 设计语言（蓝 #4176e6 / 偏蓝灰阶 / 大圆角 / 毛玻璃 / Inter），
 * 桌面三区（导航 · 内容 · 预览），手机单列 + 底部导航。
 */
;(() => {
  const ROUTE = '/dsh-local-library'
  const NS = 'vault'
  const CSS_ID = 'dsh-vault-ui'
  let h = null
  let react = null
  // 输入框里那个 @资料/xxx 引用标记由 Picker 维持，这里只留一个"当前会话的写入面"，
  // 供退格拦截使用（见 guardTokenDelete）。
  const inlineRef = { setDraft: null }

  const ICONS = {
    library: 'M4 4.8A1.8 1.8 0 0 1 5.8 3H9l1.8 2H18a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5.8A1.8 1.8 0 0 1 4 18.2z M4 8h16',
    files: 'M8 3h6l4 4v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M14 3v4h4 M8.5 12h7 M8.5 15.5h7',
    clock: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z M12 7v5.2l3.2 2',
    spark: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z M18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z',
    trash: 'M4 7h16 M9 7V4.8A1.8 1.8 0 0 1 10.8 3h2.4A1.8 1.8 0 0 1 15 4.8V7 M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13 M10 11v7 M14 11v7',
    folder: 'M3.5 6.8A1.8 1.8 0 0 1 5.3 5h3.6l1.7 1.9h7.3A1.8 1.8 0 0 1 19.7 8.7v8.5a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8z',
    folderPlus: 'M3.5 6.8A1.8 1.8 0 0 1 5.3 5h3.6l1.7 1.9h7.3A1.8 1.8 0 0 1 19.7 8.7v8.5a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8z M11.6 11.6v4 M9.6 13.6h4',
    search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z M15.4 15.4L20 20',
    upload: 'M12 16V4 M7.5 8.5L12 4l4.5 4.5 M4.5 16v2.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V16',
    zip: 'M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z M12 22V12 M3.3 7.1 11 11.6a2 2 0 0 0 2 0l7.7-4.5',
    unzip: 'M4 8.5V6a2 2 0 0 1 2-2h5l2 2h5a2 2 0 0 1 2 2v2.5 M12 10v7 M9 14.5l3 3 3-3 M4 8.5h16v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z',
    download: 'M12 4v12 M7.5 11.5L12 16l4.5-4.5 M4.5 18v1.5a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5V18',
    close: 'M6 6l12 12 M18 6L6 18',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    edit: 'M4 20h4l11-11-4-4L4 16z M14.5 5.5l4 4',
    chevron: 'M9 6l6 6-6 6',
    refresh: 'M21 12A9 9 0 0 0 12 3A9 9 0 0 0 5.64 5.64L3 8 M3 3V8h5 M3 12A9 9 0 0 0 12 21A9 9 0 0 0 18.36 18.36L21 16 M16 16h5v5',
    grid: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
    list: 'M4 6h16 M4 12h16 M4 18h16',
    tag: 'M3.5 11.5V5a1.5 1.5 0 0 1 1.5-1.5h6.5L20 12.5 12.5 20 3.5 11.5z M7.5 7.5h.01',
    more: 'M6 12h.01 M12 12h.01 M18 12h.01',
    back: 'M15 6l-6 6 6 6',
    project: 'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z M4 9h16 M9 9v11',
    note: 'M6 4h9l4 4v12a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V5.5A1.5 1.5 0 0 1 6.5 4z M15 4v4h4 M8.5 13h7 M8.5 16.5h5',
    pin: 'M9 4h6v5.2l2.3 2.3a1 1 0 0 1-.7 1.7H12.7L12 20.5 11.3 13.2H7.4a1 1 0 0 1-.7-1.7L9 9.2z'
  }

  // React 侧图标
  function Icon({ name, size = 18, className }) {
    const d = ICONS[name] || ICONS.files
    return h('svg', {
      width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
      className, 'aria-hidden': 'true'
    }, d.split(' M').map((seg, i) => h('path', { key: i, d: i === 0 ? seg : 'M' + seg })))
  }

  // 与宿主 StateDot(ongoing) 同款：双圆描边 + 旋转 + 长短交替的 dash
  function Spinner({ size = 14 }) {
    return h('svg', {
      className: 'dv-ldr', width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true'
    }, h('g', { className: 'dv-ldr-motion' }, [
      h('circle', { key: 't', className: 'dv-ldr-track', cx: 12, cy: 12, r: 9.5 }),
      h('circle', { key: 'a', className: 'dv-ldr-arc', cx: 12, cy: 12, r: 9.5 })
    ]))
  }

  // 同一款加载器的字符串版，给非 React 的弹层用
  function spinnerHtml(size = 14) {
    return '<svg class="dv-ldr" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" aria-hidden="true">'
      + '<g class="dv-ldr-motion">'
      + '<circle class="dv-ldr-track" cx="12" cy="12" r="9.5"></circle>'
      + '<circle class="dv-ldr-arc" cx="12" cy="12" r="9.5"></circle>'
      + '</g></svg>'
  }

  // 原生 DOM 侧图标（选择器弹层用）：返回 SVG 字符串，与 React 版同一套路径
  function iconHtml(name, size = 16) {
    const d = ICONS[name] || ICONS.files
    const paths = d.split(' M').map((seg, i) => '<path d="' + (i === 0 ? seg : 'M' + seg) + '"/>').join('')
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>'
  }

  // 样式版本：每次改 CSS 必须递增，否则旧 <style> 会让新样式永远不生效
  const CSS_VER = '85'
  function injectCss() {
    if (typeof document === 'undefined') return
    const id = CSS_ID + '-v' + CSS_VER
    if (document.getElementById(id)) return
    // 清掉任何旧版本，避免 HMR 后仍吃到过期样式
    document.querySelectorAll('style[id^="' + CSS_ID + '"]').forEach((el) => el.remove())
    const st = document.createElement('style')
    st.id = id
    st.textContent = CSS
    ;(document.head || document.documentElement).appendChild(st)
  }

  const CSS = `
  /* DSH Vault · 严格对齐 Harness 设计语言：只用 alias token、单一强调色、渐进披露、hover 收进媒体查询 */
  .dv-root,.dv-pick-pop{
    --dv-tint:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,var(--dsw-menu-surface-fill,transparent)));
    --dv-tint-soft:color-mix(in srgb,var(--dv-tint) 45%,transparent);
  }
  /* 侧栏、预览栏、选择面板都浮在空白区域上，直接跟官方菜单的面板规格走：
     specific-menu 底色 + 官方那档 backdrop-filter + elevation，不做额外加浓。 */
  .dv-nav,.dv-preview,.dv-pick-pop{
    background:var(--dsw-specific-menu,var(--dv-tint));
    -webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,none);
    backdrop-filter:var(--dsw-menu-backdrop-filter,none);
  }
  /* 上传卡片会压在列表内容上，按官方那档玻璃读不清字，单独加浓一档 */
  /* 滚动条也用官方那对；不设的话会掉回浏览器默认的灰条，一眼就不像宿主 */
  .dv-root,.dv-root *,.dv-pick-pop,.dv-pick-pop *{
    scrollbar-width:thin;
    scrollbar-color:var(--dsw-alias-scrollbar-bg-l1,transparent) transparent;
  }
  .dv-sheet{
    background-color:rgba(122,122,122,.9);
    background-color:color-mix(in srgb,Canvas 80%,transparent);
    background-image:linear-gradient(var(--dv-tint-soft),var(--dv-tint-soft));
    -webkit-backdrop-filter:blur(20px) saturate(150%);
    backdrop-filter:blur(20px) saturate(150%);
  }
  .dv-root{--a:var(--dsw-alias-state-business-primary,#4176e6);--fg:var(--dsw-alias-label-primary,inherit);--fg2:var(--dsw-alias-label-secondary,inherit);--fg3:var(--dsw-alias-label-tertiary,inherit);--line:var(--dsw-alias-border-l2,rgba(127,127,127,.18));--bg1:var(--dsw-alias-bg-layer-1,Canvas);--bg2:var(--dsw-alias-card-fill,var(--dsw-alias-bg-layer-2));--hov:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));--on:var(--dsw-alias-state-business-tertiary,var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08)));--sm:var(--dsw-radius-sm,8px);--md:var(--dsw-radius-md,12px);--lg:var(--dsw-radius-lg,16px);color:var(--fg);font-size:13.5px;line-height:1.55;height:100%;min-height:0;display:flex;flex-direction:column}
  .dv-root *{box-sizing:border-box}
  .dv-root :focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--a));outline-offset:-2px}
  /* 文本输入用容器的边框表达焦点，输入框自身不再套一圈内嵌描边：它比 .dv-search input 的 outline:none 特异性高，会赢。 */
  .dv-root input:focus-visible,.dv-root textarea:focus-visible{outline:none}
  .dv-root input[type=checkbox]:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--a));outline-offset:2px}
  .dv-brand{display:flex;align-items:center;gap:12px;padding:14px 18px 12px}
  .dv-brand-mark{width:36px;height:36px;border-radius:var(--sm);background:var(--hov);color:var(--fg);display:flex;align-items:center;justify-content:center;flex:none}
  .dv-brand-t{display:flex;flex-direction:column;gap:1px;min-width:0}
  .dv-brand-t b{font-size:19px;font-weight:600;line-height:24px;letter-spacing:-.01em}
  .dv-shell{flex:1;min-height:0;display:flex;gap:14px;padding:0 18px 18px}
  .dv-nav{width:222px;flex:none;display:flex;flex-direction:column;gap:2px;padding:8px;border-radius:var(--lg);border:1px solid var(--line);overflow-y:auto;align-self:flex-start;position:sticky;top:0;box-shadow:var(--dsw-elevation-panel,none)}
  .dv-navlab{font-size:12px;font-weight:600;letter-spacing:.04em;color:var(--fg3);padding:14px 10px 6px}
  .dv-navbtn,.dv-treebtn{display:flex;align-items:center;gap:10px;width:100%;padding:7px 10px;border-radius:var(--md);border:0;background:transparent;color:inherit;font:inherit;font-size:13.5px;line-height:20px;text-align:left;cursor:pointer;min-height:34px}
  .dv-navbtn svg,.dv-treebtn svg{flex:none}
  .dv-navbtn .n{margin-left:auto;font-size:11px;color:var(--fg3);min-width:18px;height:18px;line-height:18px;text-align:center;border-radius:999px;corner-shape:round;box-sizing:border-box;background:var(--hov);padding:0 5px}
  .dv-navbtn.on .n{background:var(--a);color:var(--dsw-alias-label-primary-foreground,#fff)}
  .dv-navbtn.on,.dv-treebtn.on{background:var(--on);color:var(--a);font-weight:500}
  .dv-treebtn.over{background:var(--on);outline:1px dashed var(--a);outline-offset:-2px}
  .dv-treebtn .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .dv-tnode{display:flex;align-items:center;gap:0;min-height:32px;padding-right:8px;border-radius:var(--md);cursor:pointer;color:var(--fg2)}
  /* 文件夹行：展开箭头贴着图标，图标和名字之间留 7px，层级靠缩进而不是字号 */
  .dv-tnode>.dv-caret{margin-right:1px}
  .dv-tnode>svg{margin-right:7px}
  .dv-tnode .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px;line-height:20px}
  .dv-tnode svg{flex:none}
  .dv-tnode.on{background:var(--on);color:var(--a);font-weight:500}
  .dv-tnode.anc{color:var(--fg)}
  .dv-caret{flex:none;width:16px;height:16px;padding:0;display:flex;align-items:center;justify-content:center;border:0;background:transparent;color:var(--fg3);cursor:pointer;border-radius:var(--sm)}
  .dv-caret svg{transition:transform .12s ease}
  .dv-caret.open svg{transform:rotate(90deg)}
  .dv-caret.ph{pointer-events:none;opacity:0}
  /* 排序：原生 select 套一层同规格外框，不引自定义下拉 */
  .dv-sortwrap{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 10px;border-radius:var(--md);border:1px solid var(--line);color:var(--fg2);cursor:pointer;flex:none}
  .dv-sortwrap>svg{flex:none;color:var(--fg3)}
  .dv-sort{appearance:none;-webkit-appearance:none;border:0;background:transparent;color:var(--fg2);font:inherit;font-size:12.5px;height:100%;padding:0;cursor:pointer}
  .dv-sort-car{transform:rotate(90deg);margin-left:-2px;pointer-events:none;opacity:.6}
  .dv-sort option{background:var(--bg1);color:var(--fg)}
  /* 批量选择条 */
  .dv-selbar{display:flex;align-items:center;gap:6px;padding:5px 6px 5px 12px;border-radius:var(--md);background:var(--dsw-alias-bg-multi-select,var(--bg2));min-height:40px}
  .dv-selbar b{font-size:12.5px;font-weight:600;color:var(--fg);flex:none}
  .dv-selbar .sp{flex:1;min-width:8px}
  /* 卡片左侧勾选：常态是一个低调的空圈，选中才上强调色 */
  .dv-ck{flex:none;width:18px;height:18px;padding:0;margin-left:-2px;border-radius:999px;corner-shape:round;box-sizing:border-box;border:1px solid var(--line);background:transparent;color:transparent;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:background-color .12s ease,border-color .12s ease}
  .dv-ck.on{border-color:var(--a);background:var(--a);color:var(--dsw-alias-label-primary-foreground,#fff)}
  .dv-card.pick{background:var(--dsw-alias-bg-multi-select,var(--bg2))}
  @media (hover:hover){.dv-card:hover .dv-ck{border-color:var(--fg3)}.dv-ck:hover{border-color:var(--a)}}
  /* 面包屑右端的「选此文件夹」 */
  .dv-pick-gap{flex:1;min-width:6px}
  .dv-pick-sel{flex:none;height:27px;padding:0 13px;border-radius:999px;corner-shape:round;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,var(--line));background:transparent;color:var(--dsw-alias-label-caption,var(--fg3));font:inherit;font-family:inherit;font-size:12.5px;font-weight:500;line-height:25px;cursor:pointer;white-space:nowrap}
  @media (hover:hover){.dv-pick-sel:hover{color:var(--a);border-color:var(--a)}}
  .dv-navsep{height:1px;background:var(--line);margin:12px 6px}
  .dv-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:12px;position:relative}
  .dv-dropmask{position:absolute;inset:0;z-index:6;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;border-radius:var(--lg);border:1.5px dashed var(--a);background:var(--dsw-alias-bg-mask-drop,rgba(255,255,255,.7));color:var(--a);pointer-events:none}
  .dv-dropmask b{font-size:13.5px;font-weight:600}
  .dv-dropmask small{font-size:12px;color:var(--fg3)}
  .dv-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .dv-search{display:flex;align-items:center;gap:8px;flex:1 1 240px;min-width:180px;padding:0 12px;height:38px;border-radius:var(--md);border:1px solid var(--line);background:transparent;color:var(--fg2)}
  .dv-search:focus-within{border-color:var(--a);color:var(--fg)}
  .dv-search input{flex:1;min-width:0;border:0;background:transparent;color:var(--fg);font:inherit;font-size:13px;outline:none}
  .dv-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:38px;padding:0 14px;border-radius:var(--md);border:1px solid var(--line);background:transparent;color:inherit;font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;white-space:nowrap}
  .dv-btn.p{background:var(--dsw-alias-button-primary-fill,var(--a));border-color:var(--dsw-alias-button-primary-fill,var(--a));color:var(--dsw-alias-label-primary-foreground,#fff)}
  @media (hover:hover){.dv-btn.p:not(:disabled):hover{background:var(--dsw-alias-button-primary-hover,var(--a));border-color:var(--dsw-alias-button-primary-hover,var(--a))}}
  .dv-btn.icon{width:38px;height:38px;padding:0;flex:none;border-radius:999px;corner-shape:round}
  .dv-btn .lbl{display:inline}
  .dv-acts{display:flex;gap:8px;flex:none;align-items:center}
  /* 添加资料底部抽屉 */
  .dv-sheet-mask{position:fixed;inset:0;z-index:70;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.4));display:flex;align-items:center;justify-content:center;padding:16px}
  .dv-sheet{width:100%;max-width:352px;border-radius:var(--lg);padding:6px;border:1px solid var(--line);box-shadow:0 16px 40px rgba(0,0,0,.22),0 2px 8px rgba(0,0,0,.08);display:flex;flex-direction:column;gap:1px}
  .dv-sheet-h{font-size:11.5px;font-weight:600;letter-spacing:.02em;color:var(--fg3);padding:9px 10px 5px}
  .dv-sheet-row{display:flex;align-items:center;gap:10px;width:100%;min-height:42px;padding:8px 10px;border:0;border-radius:var(--md);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
  /* 表单壳：和底部抽屉同一块面板，只是内容换成输入框 */
  .dv-form{padding:10px;gap:8px}
  .dv-form-hint{display:block;padding:0 2px 4px;font-size:12px;line-height:1.55;color:var(--fg3)}
  .dv-form-input{width:100%;height:38px;padding:0 10px;border-radius:var(--md);border:1px solid var(--line);background:transparent;color:var(--fg);font:inherit;font-size:13.5px;outline:none}
  .dv-form-input:focus{border-color:var(--a)}
  .dv-form-acts{display:flex;justify-content:flex-end;gap:8px;padding-top:2px}
  .dv-sheet-row svg{flex:none;color:var(--fg2)}
  .dv-sheet-row span{flex:1;min-width:0;font-size:13.5px}
  .dv-sheet-row small{font-size:11.5px;color:var(--fg3);flex:none;margin-inline-start:auto}
  @media (hover:hover){.dv-sheet-row:hover{background:var(--hov)}}
  .dv-btn.sm{height:30px;padding:0 11px;font-size:12px;border-radius:var(--sm)}
  .dv-btn.danger{color:var(--dsw-alias-state-error-primary,#e5484d)}
  .dv-btn:disabled{opacity:.55;cursor:progress}
  .dv-chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap;align-self:flex-start}
  .dv-chip{padding:5px 13px;min-height:30px;border-radius:999px;corner-shape:round;box-sizing:border-box;border:1px solid var(--line);background:transparent;color:var(--fg2);font:inherit;font-size:11.5px;cursor:pointer}
  .dv-chip.on{background:var(--on);border-color:var(--a);color:var(--a);font-weight:500}
  .dv-chip svg{flex:none;vertical-align:-2px}
  .dv-search-x{border:0;background:transparent;color:var(--fg3);display:inline-flex;align-items:center;justify-content:center;padding:2px;margin-left:-2px;border-radius:6px;cursor:pointer;flex:none}
  @media (hover:hover){.dv-search-x:hover{color:var(--fg);background:var(--hov)}}
  .dv-drop{margin-top:2px;padding:26px 18px;border:1px dashed var(--line);border-radius:var(--lg);text-align:center;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:6px;color:var(--fg2)}
  .dv-drop b{color:var(--fg);font-weight:600}
  .dv-drop small{font-size:12px;color:var(--fg3)}
  .dv-content{flex:1;min-height:0;overflow-y:auto;padding:0 2px 20px;display:flex;flex-direction:column;gap:8px}
  .dv-empty{padding:52px 20px;text-align:center;color:var(--fg3);display:flex;flex-direction:column;align-items:center;gap:10px}
  .dv-loading{display:flex;align-items:center;justify-content:center;gap:8px;padding:40px 16px;color:var(--fg3);font-size:12.5px}
  .dv-ldr{flex:none;color:var(--fg3)}
  .dv-ldr-motion{transform-origin:center;animation:dv-ldr-spin 1.5s linear infinite}
  .dv-ldr-track,.dv-ldr-arc{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
  .dv-ldr-track{opacity:.25}
  .dv-ldr-arc{stroke-dasharray:12 150;animation:dv-ldr-dash 1.5s ease-in-out infinite}
  @keyframes dv-ldr-spin{to{transform:rotate(360deg)}}
  @keyframes dv-ldr-dash{0%{stroke-dasharray:12 150;stroke-dashoffset:0}50%{stroke-dasharray:24 150;stroke-dashoffset:-6}to{stroke-dasharray:12 150;stroke-dashoffset:0}}
  @media (prefers-reduced-motion:reduce){
    .dv-ldr-motion,.dv-ldr-arc{animation:none}
    .dv-ldr-arc{stroke-dasharray:18 150;stroke-dashoffset:-3}
  }
  @keyframes dv-rot{to{transform:rotate(360deg)}}
  /* ── 过渡：按宿主节奏（.12s ease）给可交互元素统一补运动 ──────────────
     只动 background-color / color / border-color / opacity / transform，
     不动 layout 属性，避免面板宽度变化时抖动。 */
  .dv-navbtn,.dv-treebtn,.dv-tnode,.dv-fcard,.dv-card,.dv-chip,.dv-btn,.dv-icobtn,
  .dv-pick-row,.dv-pick-crumb,.dv-pick-sel,.dv-tab,.dv-crumb,.dv-search,.dv-ck,
  .dv-pick-btn,.dv-caret,.dv-search-x,.dv-sortwrap{
    transition:background-color .1s ease,color .1s ease,border-color .1s ease,opacity .1s ease
  }
  /* 过度动效已经砍掉：列表项、面包屑、勾选圈、预览栏都不再做入场动画，
     只在"出现/消失"这种状态切换上留一个极短淡入，避免视觉噪声。 */
  @keyframes dv-fadein{from{opacity:0}to{opacity:1}}
  .dv-pick-pop,.dv-sheet-mask,.dv-sheet,.dv-dropmask,.dv-preview{animation:dv-fadein .12s ease-out both}
  @media (prefers-reduced-motion:reduce){
    .dv-pick-pop,.dv-sheet-mask,.dv-sheet,.dv-dropmask,.dv-preview{animation:none}
  }
  .dv-empty b{color:var(--fg2);font-weight:600}
  .dv-grid{display:flex;flex-direction:column;gap:6px}
  .dv-fgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}
  .dv-fcard{display:flex;align-items:center;gap:9px;min-height:46px;padding:7px 12px;border-radius:var(--md);border:1px solid var(--line);background:var(--dsw-alias-card-fill,var(--bg2));color:var(--fg);font:inherit;font-size:13px;cursor:pointer;min-width:0;text-align:left}
  .dv-fcard svg{flex:none;color:var(--fg2)}
  .dv-fcard span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
  .dv-fcard small{flex:none;font-size:11px;color:var(--fg3)}
  @media (hover:hover){.dv-fcard:hover{background:var(--dsw-alias-card-fill-hover,var(--hov));border-color:var(--line)}}
  .dv-crumb{border:0;background:transparent;color:var(--fg2);font:inherit;font-size:12px;line-height:18px;cursor:pointer;padding:3px 2px;border-radius:var(--sm)}
  .dv-path{min-height:26px;padding:0 2px}
  .dv-crumb.on{color:var(--fg);font-weight:600;cursor:default}
  @media (hover:hover){.dv-crumb:not(.on):hover{color:var(--a)}}
  .dv-card{display:flex;align-items:center;gap:11px;min-height:54px;padding:7px 10px 7px 12px;border-radius:var(--md);border:1px solid transparent;cursor:pointer;min-width:0}
  .dv-card.on{background:var(--on);border-color:var(--a)}
  .dv-card-ic{flex:none;width:32px;height:32px;border-radius:var(--sm);background:var(--hov);color:var(--fg2);display:flex;align-items:center;justify-content:center}
  .dv-card.on .dv-card-ic{color:var(--a)}
  .dv-card-b{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
  .dv-card-n{font-size:13.5px;font-weight:500;line-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .dv-card-m{font-size:11.5px;line-height:18px;color:var(--fg3);display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  .dv-card-r{font-size:12px;line-height:18px;color:var(--fg2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .dv-act{display:flex;gap:4px;flex:none}
  .dv-icobtn{width:28px;height:28px;border-radius:999px;corner-shape:round;box-sizing:border-box;border:0;background:transparent;color:inherit;display:flex;align-items:center;justify-content:center;cursor:pointer}
  .dv-icobtn.danger{color:var(--dsw-alias-state-error-primary,#e5484d)}
  /* 已挂载为工作基底的行内按钮：强调色 + 轻微底色，一眼能看出哪些是挂上的 */
  .dv-icobtn.pinned{color:var(--a);background:var(--on)}
  .dv-tag{display:inline-flex;align-items:center;font-size:11px;padding:1px 8px;border-radius:999px;corner-shape:round;box-sizing:border-box;background:var(--hov);color:var(--fg2)}
  .dv-preview{width:min(42%,430px);flex:none;border-radius:var(--lg);border:1px solid var(--line);box-shadow:var(--dsw-elevation-panel,none);display:flex;flex-direction:column;min-height:0;overflow:hidden}
  .dv-pv-head{display:flex;align-items:flex-start;gap:8px;padding:12px 14px;border-bottom:1px solid var(--line)}
  .dv-pv-head .t{flex:1;min-width:0}
  .dv-pv-head b{display:block;font-size:14.5px;font-weight:600;line-height:20px;overflow-wrap:anywhere}
  .dv-pv-head small{font-size:12px;color:var(--fg3)}
  .dv-pv-body{flex:1;min-height:0;overflow:auto;padding:16px;white-space:pre-wrap;word-break:break-word;font-size:13px;line-height:1.8}
  .dv-pv-note{margin:0 14px 12px;padding:8px 10px;border-radius:var(--sm);background:var(--hov);color:var(--fg2);font-size:12px;display:flex;align-items:flex-start;gap:6px;line-height:1.6}
  .dv-pv-note svg{flex:none;margin-top:2px;opacity:.7}
  button.dv-pv-note{width:calc(100% - 28px);border:0;text-align:left;font:inherit;cursor:pointer;align-items:center}
  button.dv-pv-note:hover{color:var(--fg)}
  button.dv-pv-note.empty{opacity:.7}
  button.dv-pv-note.empty span{font-style:normal}
  /* 它是按钮不是文件名：必须压掉 .dv-fcard span 那条 flex:1，否则会被拉成大块挤掉文件名 */
  .dv-fcard span.dv-fcard-edit{flex:none;width:26px;height:26px;min-width:26px;min-height:26px;margin-left:0;padding:0;display:inline-flex;align-items:center;justify-content:center;overflow:visible;text-overflow:clip;border-radius:var(--sm);color:var(--fg3);cursor:pointer}
  .dv-fcard span.dv-fcard-edit:hover{background:var(--hov);color:var(--fg)}
  .dv-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);padding:9px 18px;border-radius:var(--md);background:var(--dsw-alias-toast-bg,rgba(30,30,30,.92));color:var(--dsw-alias-toast-label,#fff);font-size:13px;z-index:80;max-width:82vw;text-align:center}
  .dv-toast.err{color:var(--dsw-alias-state-error-primary,#e5484d)}
  .dv-dialog{width:min(440px,100%);border-radius:18px;background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-2));border:1px solid var(--line);box-shadow:var(--dsw-elevation-prominent,0 16px 48px rgba(0,0,0,.3));padding:22px;display:flex;flex-direction:column;gap:16px}
  .dv-dialog h3{margin:0;font-size:18px;font-weight:600;line-height:24px}
  .dv-dialog input,.dv-dialog textarea{width:100%;padding:8px 10px;border-radius:var(--md);border:1px solid var(--dsw-alias-border-l3,var(--line));background:transparent;color:var(--fg);font:inherit;font-size:13px;outline:none}
  .dv-dialog input:focus,.dv-dialog textarea:focus{border-color:var(--a)}
  .dv-dialog .row{display:flex;gap:8px;justify-content:flex-end}
  .dv-tabs-sp{flex:1 1 auto;min-width:6px}
  .dv-tabs-top{padding:0 18px 10px}
  .dv-root.compact .dv-tabs-top{padding:0 12px 8px}
  .dv-tabs{display:none;align-items:center;gap:4px;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}
  .dv-tabs::-webkit-scrollbar{display:none}
  .dv-tab{flex:none;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:999px;corner-shape:round;box-sizing:border-box;border:1px solid transparent;background:transparent;color:var(--fg2);font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap}
  .dv-tab.on{background:var(--on);color:var(--a);font-weight:500}
  .dv-tab .n{font-size:11px;color:var(--fg3);font-variant-numeric:tabular-nums}
  .dv-tab.on .n{color:inherit}
  @media (hover:hover){.dv-tab:not(.on):hover{background:var(--hov)}}
  .dv-mobilebar{display:none}
  .dv-progress{display:flex;flex-direction:column;gap:6px;padding:8px 0;font-size:12px;color:var(--fg2)}
  .dv-track{height:4px;border-radius:999px;corner-shape:round;box-sizing:border-box;background:var(--hov);overflow:hidden}
  .dv-track i{display:block;height:100%;background:var(--a);border-radius:999px;corner-shape:round;transition:width .2s}
  /* 渐进披露：仅鼠标设备显示 hover 提升，避免触屏残留（修正之前灰块 bug） */
  @media (hover:hover){
    .dv-navbtn:not(.on):hover,.dv-treebtn:not(.on):hover,.dv-card:not(.on):hover,.dv-tnode:not(.on):hover{background:var(--hov)}
    .dv-btn:not(.p):hover{background:var(--hov)}
    .dv-chip:not(.on):hover{background:var(--hov)}
    .dv-drop:hover{border-color:var(--a)}
    .dv-icobtn:hover{background:var(--hov)}
  }
  /* 精简的 iPhone 选择器（原 popover 样式已不在此文件，保留兼容） */
  .dv-pick-pop,.dv-pick-slot{--a:var(--dsw-alias-state-business-primary,#4176e6);--fg:var(--dsw-alias-label-primary,CanvasText);--fg2:var(--dsw-alias-label-secondary,CanvasText);--fg3:var(--dsw-alias-label-tertiary,CanvasText);--line:var(--dsw-alias-border-l2,rgba(127,127,127,.2));--bg2:var(--dsw-alias-card-fill,var(--dsw-alias-bg-layer-2));--hov:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));--on:var(--dsw-alias-state-business-tertiary,var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1)));--sm:var(--dsw-radius-sm,8px);--md:var(--dsw-radius-md,12px);--lg:var(--dsw-radius-lg,16px)}
  .dv-pick-pop{position:fixed;z-index:2147483647;bottom:72px;left:50%;transform:translateX(-50%);width:min(470px,calc(100vw - 24px));max-height:min(56vh,520px);overflow:auto;padding:7px;border-radius:var(--dsw-radius-lg,16px);border:1px solid var(--line);box-shadow:var(--dsw-elevation-prominent,0 16px 48px rgba(0,0,0,.28));color:var(--fg);font-size:13px;overscroll-behavior:contain}
  .dv-pick-head{display:flex;align-items:center;gap:0;min-height:34px;padding:6px 11px 8px;overflow:hidden}
  /* 条目对齐官方 _item_70kcw_173：13px / line-height 20px / min-height 34 /
     padding 6px 8px / gap 6px / radius md。官方菜单就是单行条目，没有两行描述。 */
  .dv-pick-row{display:flex;align-items:center;gap:11px;width:100%;min-height:42px;padding:8px 11px;border:0;border-radius:var(--md);background:transparent;color:var(--dsw-alias-label-primary,inherit);cursor:pointer;text-align:left;font:inherit;font-family:inherit;font-size:14.5px;line-height:22px}
  .dv-pick-row.primary{color:var(--a);font-weight:500}
  /* 官方 _itemIcon_70kcw_233：14x14，无底色、无圆角块，只染色 */
  .dv-pick-ic{flex:none;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-menu-icon,var(--fg2))}
  .dv-pick-ic svg{width:18px;height:18px}
  .dv-pick-row.primary .dv-pick-ic{color:var(--a)}
  .dv-pick-nm{flex:1;min-width:0;font-size:14.5px;line-height:22px;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .dv-pick-row.primary .dv-pick-nm{color:var(--a)}
  /* 副标题挂到右侧：官方 _shortcut_70kcw_284 就是 margin-inline-start:auto 的 11px 灰字，
     这样条目仍是单行，不因为两行文字撑高。 */
  .dv-pick-sub{flex:none;margin-inline-start:auto;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-caption,var(--fg3));overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:48%;font-variant-numeric:tabular-nums}
  /* 分组标题对齐官方 _label_70kcw_214：11px / 15px / tertiary / padding 6 8 */
  .dv-pick-group{padding:12px 11px 5px;font-size:12px;line-height:16px;font-weight:600;letter-spacing:.03em;color:var(--dsw-alias-label-tertiary,var(--fg3))}
  /* 分隔线对齐官方 _separator_70kcw_157：.5px / margin 3px 8px */
  .dv-pick-div{height:.5px;margin:4px 9px;background:var(--dsw-alias-border-l2,var(--line))}
  .dv-pick-empty{padding:22px 12px;font-size:13px;line-height:19px;color:var(--dsw-alias-label-tertiary,var(--fg3));text-align:center}
  .dv-pick-item{display:flex;align-items:center;gap:2px;border-radius:var(--md);min-width:0}
  .dv-pick-item>.dv-pick-row{flex:1;min-width:0}
  .dv-pick-ck{flex:none;display:flex;align-items:center;justify-content:center;width:40px;height:40px;margin-right:2px;cursor:pointer;border-radius:var(--sm)}
  .dv-pick-ck input{accent-color:var(--a);width:15px;height:15px;margin:0;cursor:pointer}
  /* 已挂载的静态钉标记：不可点，只表明这一行是本会话的工作基底，
     真正的挂/取消在行右侧的更多菜单里（同 ui-workspace 的 unpin-before-more 做法）。 */
  .dv-pick-pinmark{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;margin-right:2px;color:var(--a)}
  /* 更多按钮默认隐形，行悬停才出现：宿主也是 hover 才露出行动作，
     这样每行右侧只留一个勾选框，不挤占文件名。触屏没有 hover，直接常显。
     已挂载的行例外——它带静态钉标记，操作入口常显，才能一眼找到"取消"。 */
  .dv-pick-more{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;margin-right:0;padding:0;border:0;border-radius:var(--sm);background:transparent;color:var(--fg3);cursor:pointer;opacity:0;transition:opacity .12s}
  .dv-pick-item:hover .dv-pick-more,.dv-pick-more:focus-visible{opacity:1}
  .dv-pick-more:hover{background:var(--hov);color:var(--fg)}
  @media (hover:none){.dv-pick-more{opacity:1}}
  .dv-pick-item.pinned .dv-pick-more{opacity:1}
  /* 行级动作菜单：和选择器同材质，条目左对齐单行 */
  .dv-rowmenu{position:fixed;z-index:2147483647;padding:5px;border-radius:var(--dsw-radius-lg,16px);border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2));background:var(--dsw-specific-menu,#fff);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,none);backdrop-filter:var(--dsw-menu-backdrop-filter,none);box-shadow:var(--dsw-elevation-prominent,0 16px 48px rgba(0,0,0,.28));display:flex;flex-direction:column;gap:1px}
  .dv-rowmenu-item{display:block;width:100%;padding:8px 10px;border:0;border-radius:var(--dsw-radius-md,12px);background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:13.5px;line-height:20px;text-align:left;cursor:pointer}
  .dv-rowmenu-item:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}
  .dv-pick-row.dv-pick-up{color:var(--fg2)}
  .dv-pick-row.dv-pick-up .dv-pick-ic{background:transparent}
  .dv-pick-load{display:flex;align-items:center;justify-content:center;gap:8px;padding:20px 10px;font-size:12px;color:var(--fg3)}
    /* 每一段都给出完全相同的盒模型：只靠字号/颜色区分主次，不靠 padding 差异，
     否则父级和当前级会在垂直方向差半个像素。
     span 版（当前级）和 button 版（可点祖先）共用同一套度量。 */
  /* 面包屑对齐官方 _path_1kiio：12px 单行，当前级 label-primary，
     祖先级 label-tertiary。主次只由颜色承担，不叠字号和字重。 */
  .dv-pick-crumb{display:inline-flex;align-items:center;height:26px;line-height:26px;padding:0 3px;border:0;background:transparent;font:inherit;font-family:inherit;font-size:13.5px;font-weight:400;color:var(--dsw-alias-label-tertiary,var(--fg3));border-radius:4px;cursor:pointer;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:none}
  .dv-pick-crumb.on{color:var(--dsw-alias-label-primary,var(--fg));cursor:default;max-width:200px}
  .dv-pick-sep{display:inline-flex;align-items:center;height:20px;line-height:20px;color:var(--dsw-alias-label-tertiary,var(--fg3));font-size:12px;margin:0 2px;flex:none}
  @media (hover:hover){.dv-pick-crumb:not(.on):hover{color:var(--a)}}
  .dv-spin-ic{animation:dv-rot .8s linear infinite}
  @media (prefers-reduced-motion:reduce){.dv-spin-ic{animation-duration:2.4s}}
  .dv-pick-slot{display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;line-height:0;position:relative}
  .dv-pick-btn{width:28px;height:28px;border-radius:999px;corner-shape:round;box-sizing:border-box;border:0;background:transparent;color:inherit;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
  .dv-pick-btn{position:relative;color:var(--fg2)}
  .dv-pick-btn:hover{background:var(--hov)}
  .dv-pick-slot.on .dv-pick-btn{color:var(--a)}
  .dv-pick-dot{position:absolute;top:3px;right:3px;width:6px;height:6px;border-radius:50%;background:var(--a);box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-1,Canvas)}
  @media (hover:hover){.dv-pick-btn:not(.on):hover,.dv-pick-row:hover{background:var(--hov)}}
  /* 面板被塞进窄栏时（资料库面板本身可能只有 ~450px），侧栏改成顶部页签，
     整行宽度还给文件列表。判据是面板自身宽度（由 ResizeObserver 量），不是视口。 */
  .dv-root.compact .dv-shell{padding:0 12px 12px;gap:10px}
  .dv-root.compact .dv-nav{display:none}
  .dv-root.compact .dv-tabs{display:flex}
  .dv-root.compact .dv-preview{position:absolute;inset:0;width:auto;z-index:8;border-radius:var(--lg)}
  .dv-root.compact .dv-fgrid{grid-template-columns:1fr 1fr}
  .dv-root.compact .dv-brand{padding:12px 14px 10px}
  .dv-root.tight .dv-fgrid{grid-template-columns:1fr}
  .dv-root.tight .dv-card-ic{width:28px;height:28px}
  @media(max-width:900px){
    .dv-shell{padding:0 10px 10px;gap:8px}
    .dv-preview{position:fixed;inset:56px 0 0 0;width:auto;border-radius:var(--lg) var(--lg) 0 0;z-index:40;background:var(--bg1);-webkit-backdrop-filter:none;backdrop-filter:none}
    .dv-nav{width:184px}
  }
  @media(max-width:680px){
    .dv-brand{padding:10px 14px 8px}
    .dv-brand-mark{width:30px;height:30px}
    .dv-brand-t b{font-size:17px;line-height:22px}
    /* 内容底部留白 = 导航条高度 + 它到屏幕底的间距 + 安全区，最后一行不会被盖住 */
    .dv-shell{flex-direction:column;padding:0 10px calc(92px + env(safe-area-inset-bottom,0px));overflow-y:auto;gap:8px}
    .dv-nav{display:none}
    /* 类型筛选：横向单行滚动，不换行堆叠 */
    .dv-chips{flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;align-self:stretch;scrollbar-width:none;padding-bottom:2px}
    .dv-chips::-webkit-scrollbar{display:none}
    .dv-chip{flex:none}
    .dv-actions-shell{padding:0}
    .dv-main{gap:8px}
    /* 工具栏压成一行：搜索吃掉剩余宽度，排序/刷新/上传靠右，不再换行成三排 */
    .dv-toolbar{flex-wrap:nowrap;gap:6px}
    .dv-acts{gap:6px;margin-left:auto}
    .dv-sortwrap{padding:0 8px;gap:4px}
    .dv-sort{font-size:12px;max-width:64px}
    .dv-sort-car{display:none}
    .dv-selbar{flex-wrap:wrap;padding:6px 8px}
    .dv-search{flex:1 1 auto;min-width:0;height:38px}
    .dv-btn.p .lbl{display:none}
    .dv-btn.p{width:38px;height:38px;padding:0;border-radius:999px;corner-shape:round}
    .dv-grid{grid-template-columns:1fr}
    .dv-card{min-height:60px}
    .dv-drop{padding:18px 12px}
    .dv-mobilebar{display:flex;position:fixed;left:8px;right:8px;bottom:calc(20px + env(safe-area-inset-bottom,0px));z-index:35;height:52px;padding:4px 8px;justify-content:space-around;align-items:center;border-radius:var(--lg);box-sizing:border-box;border:1px solid var(--line);background:var(--dsw-specific-menu,var(--bg2));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,none);backdrop-filter:var(--dsw-menu-backdrop-filter,none);box-shadow:var(--dsw-elevation-panel,0 8px 28px rgba(0,0,0,.3))}
    .dv-mobilebar button{flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;padding:4px;border:0;background:transparent;color:var(--fg3);font-size:10px;cursor:pointer}
    .dv-mobilebar button.on{color:var(--a)}
    .dv-preview{position:fixed;inset:0;width:auto;border-radius:0;z-index:60;background:var(--bg1);-webkit-backdrop-filter:none;backdrop-filter:none;border:0}
    .dv-pv-head{padding-top:calc(12px + env(safe-area-inset-top,0px))}
    /* 选择面板在手机上收小：贴左右边、压高度、行高与内边距同步收紧，
       原来 56vh 会盖掉大半个屏幕，选一个文件像在翻整页。 */
    .dv-pick-pop{left:18px;right:18px;bottom:64px;transform:none;width:auto;max-height:min(44vh,360px);padding:5px;border-radius:var(--lg)}
    .dv-pick-row{min-height:38px;padding:6px 9px;font-size:14px;line-height:20px;gap:9px}
    .dv-pick-nm{font-size:14px;line-height:20px}
    .dv-pick-ic,.dv-pick-ic svg{width:16px;height:16px}
    .dv-pick-ck{width:34px;height:34px;margin-right:0}
    .dv-pick-ck input{width:16px;height:16px}
    .dv-pick-head{min-height:30px;padding:4px 9px 6px}
    .dv-pick-group{padding:8px 9px 4px}
    .dv-pick-crumb{height:24px;line-height:24px;font-size:13px}
  }
  `

  const api = async (path, init) => {
    const res = await fetch(ROUTE + path, init)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      const e = new Error(String(body.error || ('HTTP ' + res.status)))
      e.code = body.error
      e.body = body
      throw e
    }
    return body.value !== undefined ? body.value : body
  }
  const json = (data, method = 'POST') => ({
    method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data)
  })

  const fmtSize = (n) => {
    n = Number(n) || 0
    if (n < 1024) return n + ' B'
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB'
    return (n / 1073741824).toFixed(2) + ' GB'
  }
  const ARCHIVE_RE = /\.(zip|7z|rar|tar|gz|tgz|bz2|tbz2?|tbz|xz|txz|lzma|zst|z|cab|iso|arj|lzh|lha|cpio|tar\.gz|tar\.bz2|tar\.xz|tar\.zst)$/i
  const isArchive = (name) => ARCHIVE_RE.test(String(name || ''))

  const kindIcon = (k) => ({ pdf: 'files', image: 'files', sheet: 'grid', slide: 'files', doc: 'note', text: 'note', zip: 'zip' }[k] || 'files')

  function App({ useState, useEffect, useCallback, useRef, t }) {
    const [tab, setTab] = useState('all')
    const [folderId, setFolderId] = useState('')
    const [expanded, setExpanded] = useState({})
    const [query, setQuery] = useState('')
    const [filter, setFilter] = useState('all')
    const [sort, setSort] = useState('time')
    const [narrow, setNarrow] = useState('')
    const [picked, setPicked] = useState([])
    const [data, setData] = useState({ items: [], folders: [], stats: {} })
    // 当前 data 是哪个视图（tab + 搜索词）加载来的。切换视图时它仍旧是旧值，
    // 于是同一帧里就能判断出"列表还不属于这个视图"，先展示占位而不是空态或旧内容。
    const [dataView, setDataView] = useState('')
    const [selected, setSelected] = useState(null)
    const [preview, setPreview] = useState(null)
    const [editing, setEditing] = useState(false)
    const [editText, setEditText] = useState('')
    const [toast, setToast] = useState(null)
    const [dialog, setDialog] = useState(null)
    const [pending, setPending] = useState([])
    const [dragOver, setDragOver] = useState(false)
    const [loading, setLoading] = useState(false)
    const fileRef = useRef(null)
    const zipRef = useRef(null)
    const dirRef = useRef(null)
    const timer = useRef(null)

    const notify = useCallback((msg, err) => {
      setToast({ msg, err })
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setToast(null), 3200)
    }, [])

    const viewKey = tab + '|' + query.trim()
    // 从最近的会话区域读出 sessionId；面板可能挂在无会话的 main 上，那就没有基底
    const load = useCallback(async () => {
      const want = tab + '|' + query.trim()
      setLoading(true)
      try {
        let d
        if (query.trim()) d = await api('/list?q=' + encodeURIComponent(query.trim()) + '&limit=200')
        else if (tab === 'recent') d = await api('/recent?limit=120')
        else if (tab === 'work') d = await api('/workfiles?limit=120')
        else if (tab === 'trash') d = await api('/trash')
        else d = await api('/tree')
        setData({ items: d.items || d.files || [], folders: d.folders || [], stats: d.stats || {}, sessions: d.sessions || [] })
        // 只有真的把这份数据落到 state 上，才算"这个视图有数据了"
        setDataView(want)
      } catch (e) { notify(e.message, true) }
      finally { setLoading(false) }
    }, [query, tab, notify])

    useEffect(() => { load() }, [load])


    // 切到某个文件夹时，把它自己和整条祖先链展开，
    // 所以在树里越走越深时，父级始终是展开可见的。
    useEffect(() => {
      if (!folderId) return
      const ids = []
      let f = data.folders.find((x) => x.id === folderId)
      while (f) { ids.push(f.id); f = data.folders.find((x) => x.id === f.parentId) }
      if (ids.length) setExpanded((v) => {
        if (ids.every((i) => v[i])) return v
        const n = { ...v }
        ids.forEach((i) => { n[i] = true })
        return n
      })
    }, [folderId, data.folders])

    // 面板宽度实测：窄栏里侧栏让位给顶部页签，不然文件区只剩两三百像素
    const rootRef = useRef(null)
    useEffect(() => {
      const el = rootRef.current
      if (!el || typeof ResizeObserver === 'undefined') return () => {}
      const mark = (w) => setNarrow(w < 430 ? 'tight' : w < 660 ? 'compact' : '')
      mark(el.clientWidth)
      const ro = new ResizeObserver((es) => { for (const e of es) mark(e.contentRect.width) })
      ro.observe(el)
      return () => ro.disconnect()
    }, [])

    const togglePick = useCallback((id) => {
      setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.concat(id)))
    }, [])

    // 换视图就清空选择，避免选中的东西在别的列表里被误操作
    useEffect(() => { setPicked([]) }, [tab, folderId, query, filter])

    const bulk = async (route, ids, label, question) => {
      if (!ids.length) return
      if (question && !confirm(question)) return
      try {
        await api(route, json({ ids }))
        notify(label.replace('%n', ids.length))
        setPicked([]); setSelected(null); setPreview(null); load()
      } catch (e) { notify(e.message, true) }
    }
    const bulkDelete = () => bulk('/delete', picked, '已删除 %n 项', '把选中的 ' + picked.length + ' 个文件移到回收站？')
    const bulkRestore = () => bulk('/restore', picked, '已还原 %n 项')
    const bulkPurge = () => bulk('/purge', picked, '已彻底删除 %n 项', '彻底删除选中的 ' + picked.length + ' 项？不可恢复。')
    const emptyTrash = () => {
      const ids = data.items.map((it) => it.id)
      return bulk('/purge', ids, '已清空回收站', '彻底删除回收站里的 ' + ids.length + ' 个文件？不可恢复。')
    }

    // Esc 逐层退出：上传面板 → 编辑态 → 预览
    useEffect(() => {
      const onKey = (e) => {
        if (e.key !== 'Escape') return
        if (dialog) { setDialog(null); return }
        if (editing) { setEditing(false); return }
        if (preview) { setPreview(null); setSelected(null) }
      }
      document.addEventListener('keydown', onKey)
      return () => document.removeEventListener('keydown', onKey)
    }, [dialog, editing, preview])

    const upload = useCallback(async (files) => {
      const list = Array.from(files || [])
      if (!list.length) return
      let okFiles = 0
      let okZip = 0
      let failed = 0
      for (const file of list) {
        // 任何受支持的压缩包都走服务端解压，避免整包被当二进制塞进库
        const isZip = isArchive(file.name)
        try {
          if (isZip) {
            notify('正在解压 ' + file.name + ' …')
            const qs = '?name=' + encodeURIComponent(file.name) + (folderId ? '&folder=' + encodeURIComponent(folderId) : '')
            const r = await fetch(ROUTE + '/upload-archive' + qs, {
              method: 'POST',
              headers: { 'content-type': 'application/octet-stream' },
              body: file
            })
            const j = await r.json().catch(() => ({}))
            if (!r.ok) throw new Error(j.error || j.message || ('HTTP ' + r.status))
            const v = j.value || j
            okZip += 1
            notify('「' + file.name + '」解压：' + (v.added || 0) + ' 个文件' + (v.folderName ? ' → ' + v.folderName + '/' : '') + (v.skipped ? '，跳过 ' + v.skipped : ''))
          } else {
            const rel = file.webkitRelativePath || ''
            const res = await fetch(ROUTE + '/upload?name=' + encodeURIComponent(file.name)
              + (folderId ? '&folder=' + encodeURIComponent(folderId) : '')
              + (rel ? '&path=' + encodeURIComponent(rel) : ''), {
              method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file
            })
            const j = await res.json().catch(() => ({}))
            if (res.status === 409) { setPending((p) => [...p, { file, dup: j.duplicate }]); continue }
            if (!res.ok) throw new Error(j.error || ('HTTP ' + res.status))
            okFiles += 1
          }
        } catch (e) { failed += 1; notify(file.name + '：' + e.message, true) }
      }
      if (okFiles || okZip) {
        const parts = []
        if (okFiles) parts.push(okFiles + ' 个文件')
        if (okZip) parts.push(okZip + ' 个压缩包')
        // 说清导到哪里，否则用户在子文件夹里上传、文件却不见踪影时无从判断
        const dest = folderId ? (data.folders.find((f) => f.id === folderId) || {}).name : ''
        notify('已导入 ' + parts.join('、') + (dest ? ' 到「' + dest + '」' : '') + (failed ? '，' + failed + ' 个失败' : ''))
      }
      load()
    }, [load, notify, folderId, data.folders])

    const openPreview = useCallback(async (item) => {
      setSelected(item.id)
      try {
        const d = await api('/preview?id=' + encodeURIComponent(item.id) + '&maxChars=20000')
        setPreview(d.item ? d : { item, text: '', hasText: false })
        setEditing(false)
      } catch (e) { notify(e.message, true) }
    }, [notify])

    const saveEdit = useCallback(async () => {
      if (!preview) return
      try {
        await api('/file?id=' + encodeURIComponent(preview.item.id), json({ text: editText }))
        setEditing(false)
        notify('已保存')
        load()
      } catch (e) { notify(e.message, true) }
    }, [preview, editText, load, notify])

    // 改名：服务端 PATCH /item 支持 name/remark/folderId，这里只做名字。
    const renameItem = useCallback(async (item, nextName) => {
      const name = String(nextName || '').trim()
      if (!name || name === item.name) return
      try {
        await api('/item?id=' + encodeURIComponent(item.id), json({ name }, 'PATCH'))
        notify('已重命名')
        setPreview((p) => (p && p.item.id === item.id ? { ...p, item: { ...p.item, name } } : p))
        load()
      } catch (e) { notify(e.message, true) }
    }, [load, notify])

    const saveRemark = useCallback(async (item, remark) => {
      try {
        await api('/item?id=' + encodeURIComponent(item.id), json({ remark }, 'PATCH'))
        notify('备注已保存')
        setPreview((p) => (p && p.item.id === item.id ? { ...p, item: { ...p.item, remark } } : p))
        load()
      } catch (e) { notify(e.message, true) }
    }, [load, notify])

    // 打开输入对话框时预填当前值：改名填旧名，备注填旧备注
    const openForm = useCallback((next) => {
      setEditText(next.kind === 'remark' ? String(next.item.remark || '') : String((next.item || next.folder || {}).name || ''))
      setDialog(next)
    }, [])

    const renameFolder = useCallback(async (folder, nextName) => {
      const name = String(nextName || '').trim()
      if (!name || name === folder.name) return
      try {
        await api('/folder?id=' + encodeURIComponent(folder.id), json({ name }, 'PATCH'))
        notify('已重命名文件夹')
        load()
      } catch (e) { notify(e.message, true) }
    }, [load, notify])

    const doDelete = useCallback(async (item) => {
      try { await api('/item?id=' + encodeURIComponent(item.id), { method: 'DELETE' }); setPreview(null); setSelected(null); notify('已移入回收站'); load() }
      catch (e) { notify(e.message, true) }
    }, [load, notify])

    const addFolder = useCallback(async () => {
      const name = (prompt('新文件夹名称：') || '').trim()
      if (!name) return
      try { await api('/folder', json({ name, parentId: folderId })); notify('已创建'); load() }
      catch (e) { notify(e.message, true) }
    }, [folderId, load, notify])

    const openItem = useCallback(async (item) => {
      try {
        const d = await api('/open-path?id=' + encodeURIComponent(item.id), { method: 'POST' })
        const w = window.open(d.path, '_blank')
        if (!w) notify('请在浏览器设置中允许弹窗', true)
      } catch (e) { notify(e.message, true) }
    }, [notify])

    const download = async (item) => {
      try {
        const res = await fetch(ROUTE + '/download?id=' + encodeURIComponent(item.id))
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const blob = await res.blob()
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = item.name || 'download'
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 4000)
      } catch (e) { notify('下载失败：' + e.message, true) }
    }

    const crumbs = (() => {
      const out = []
      let f = data.folders.find((x) => x.id === folderId)
      while (f) { out.unshift(f); f = data.folders.find((x) => x.id === f.parentId) }
      return out
    })()
    // 当前文件夹的整条祖先链：这些节点始终展开，并且在树里保持可见，
    // 这样进入子文件夹时父级依然"在场"，而不是像被踢出了父文件夹。
    const ancestors = new Set(crumbs.slice(0, -1).map((f) => f.id))
    const kidOf = (id) => data.folders.filter((f) => (f.parentId || '') === id)

    // 当前层级直属的子文件夹
    const subFolders = data.folders.filter((f) => (f.parentId || '') === (folderId || ''))
    // 递归统计某个文件夹下的文件数（含子文件夹）
    const countIn = (id) => {
      const f = data.folders.find((x) => x.id === id)
      const basePath = f ? f.path : '\u0000'
      return data.items.filter((it) => (it.folderPath || '') === basePath || (it.folderPath || '').startsWith(basePath + '/')).length
    }
    // 渲染期就判定：手里的 data 是不是当前视图的。切 tab 的那一帧 dataView 还是旧值，
    // stale 立刻为 true，于是直接画占位，不会先闪一下空态或上一个视图的列表。
    const stale = dataView !== viewKey
    const busy = loading || stale
    // 一次只看一层：根目录只列文件夹，进入文件夹才看到这一层自己的文件。
    // 搜索/最近/工作/回收站是跨文件夹视图，不受这层限制。
    const oneLevel = tab === 'all' && !query
    const shown = data.items
      .filter((it) => filter === 'all' || it.kind === filter)
      .filter((it) => !oneLevel || (it.folderId || '') === (folderId || ''))

    const ordered = (() => {
      const a = shown.slice()
      // 「最近访问」按最后打开时间排，"最近添加"按时入库时间排
      const when = (it) => String((tab === 'recent' ? it.lastAccessAt : '') || it.createdAt || '')
      if (sort === 'name') a.sort((x, y) => String(x.name).localeCompare(String(y.name), 'zh-Hans-CN', { numeric: true }))
      else if (sort === 'size') a.sort((x, y) => (Number(y.size) || 0) - (Number(x.size) || 0))
      else a.sort((x, y) => when(y).localeCompare(when(x)))
      return a
    })()
    const pickedSet = new Set(picked)

    const filters = [
      ['all', '全部'], ['text', '文本'], ['pdf', 'PDF'], ['doc', '文档'], ['sheet', '表格'], ['slide', '演示'], ['image', '图片']
    ]
    const navItems = [['all', 'library', '全部文件'], ['recent', 'clock', '最近访问'], ['work', 'spark', '工作文件'], ['trash', 'trash', '回收站']]

    return h('div', { className: 'dv-root' + (narrow ? ' ' + narrow : ''), ref: rootRef }, [
      h('div', { className: 'dv-brand' }, [
        h('div', { className: 'dv-brand-mark' }, h(Icon, { name: 'library', size: 20 })),
        h('div', { className: 'dv-brand-t' }, h('b', null, '资料库'))
      ]),
      h('div', { className: 'dv-tabs dv-tabs-top' }, navItems.map(([id, ic, label]) => h('button', {
        key: id, className: 'dv-tab' + (tab === id && !(id === 'all' && folderId) ? ' on' : ''),
        onClick: () => { setTab(id); setFolderId(''); setQuery('') }
      }, [
        h(Icon, { key: 'i', name: ic, size: 14 }),
        h('span', { key: 't' }, label),
        id === 'all' ? h('span', { key: 'n', className: 'n' }, String(Math.max(0, Number(data.stats.count ?? data.items.length) || 0))) : null
      ])).concat([
        h('span', { key: '__sp', className: 'dv-tabs-sp' }),
        h('button', { key: '__new', className: 'dv-tab', onClick: addFolder, title: '新建文件夹' }, [
          h(Icon, { key: 'i', name: 'folderPlus', size: 14 }),
          h('span', { key: 't' }, '新建')
        ])
      ])),
      h('div', { className: 'dv-shell' }, [
        h('aside', { className: 'dv-nav' }, [
          h('div', { className: 'dv-navlab' }, '浏览'),
          ...navItems.map(([id, ic, label]) => h('button', {
            key: id, className: 'dv-navbtn' + (tab === id && !(id === 'all' && folderId) ? ' on' : ''),
            onClick: () => { setTab(id); setFolderId(''); setQuery('') }
          }, [h(Icon, { name: ic, size: 16 }), h('span', null, label), id === 'all' ? h('span', { className: 'n' }, String(Math.max(0, Number(data.stats.count ?? data.items.length) || 0))) : null])),
          h('div', { className: 'dv-navsep' }),
          h('div', { className: 'dv-treewrap' }, [
            h('div', { className: 'dv-navlab' }, '文件夹'),
            h('button', { className: 'dv-treebtn', onClick: addFolder }, [h(Icon, { name: 'folderPlus', size: 16 }), h('span', { className: 'nm' }, '新建文件夹')]),
            ...(() => {
              const out = []
              const walk = (pid, depth) => {
                data.folders.filter((f) => (f.parentId || '') === pid).forEach((f) => {
                  const kids = kidOf(f.id)
                  const open = Boolean(expanded[f.id]) || ancestors.has(f.id)
                  const isCur = folderId === f.id
                  out.push(h('div', {
                    key: f.id,
                    className: 'dv-tnode' + (isCur ? ' on' : '') + (!isCur && ancestors.has(f.id) ? ' anc' : ''),
                    style: { paddingLeft: 10 + depth * 14 + 'px' },
                    onClick: () => { setTab('all'); setFolderId(f.id); setQuery('') }
                  }, [
                    kids.length ? h('button', {
                      key: 'c', className: 'dv-caret' + (open ? ' open' : ''), title: open ? '收起' : '展开',
                      onClick: (e) => { e.stopPropagation(); setExpanded((v) => ({ ...v, [f.id]: !open })) }
                    }, h(Icon, { name: 'chevron', size: 12 })) : h('span', { key: 'c', className: 'dv-caret ph' }),
                    h(Icon, { key: 'i', name: 'folder', size: 16 }),
                    h('span', { key: 'n', className: 'nm' }, f.name)
                  ]))
                  if (kids.length && open) walk(f.id, depth + 1)
                })
              }
              walk('', 0)
              return out
            })()
          ])
        ]),
        h('main', {
          className: 'dv-main' + (dragOver ? ' dropping' : ''),
          onDragOver: (e) => {
            const types = e.dataTransfer ? Array.from(e.dataTransfer.types || []) : []
            if (!types.includes('Files')) return
            e.preventDefault()
            if (!dragOver) setDragOver(true)
          },
          onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false) },
          onDrop: (e) => {
            e.preventDefault()
            setDragOver(false)
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) upload(e.dataTransfer.files)
          }
        }, [
          h('div', { className: 'dv-toolbar' }, [
            h('label', { className: 'dv-search' }, [
              h(Icon, { name: 'search', size: 16 }),
              h('input', { value: query, onChange: (e) => setQuery(e.target.value), placeholder: '搜索资料…' }),
              query ? h('button', {
                key: 'x', className: 'dv-search-x', title: '清除搜索',
                onClick: (e) => { e.preventDefault(); setQuery('') }, tabIndex: -1
              }, h(Icon, { name: 'close', size: 13 })) : null
            ]),
            h('div', { className: 'dv-acts' }, [
              h('label', { className: 'dv-sortwrap', title: '排序' }, [
                h(Icon, { key: 'i', name: 'list', size: 15 }),
                h('select', {
                  key: 's', className: 'dv-sort', value: sort,
                  onChange: (e) => setSort(e.target.value)
                }, [
                  h('option', { key: 't', value: 'time' }, '最近添加'),
                  h('option', { key: 'n', value: 'name' }, '名称'),
                  h('option', { key: 's', value: 'size' }, '大小')
                ]),
                h(Icon, { key: 'c', name: 'chevron', size: 12, className: 'dv-sort-car' })
              ]),
              tab === 'trash' && data.items.length ? h('button', {
                key: 'e', className: 'dv-btn sm danger', title: '彻底删除回收站里的全部文件',
                onClick: emptyTrash
              }, '清空回收站') : null,
              h('button', {
                className: 'dv-btn icon', title: loading ? '正在刷新…' : '刷新',
                'aria-busy': loading ? 'true' : 'false',
                disabled: loading, onClick: load
              }, h(Icon, { name: 'refresh', size: 16, className: loading ? 'dv-spin-ic' : '' })),
              h('button', { className: 'dv-btn p', title: '上传', onClick: () => setDialog('upload') }, [h(Icon, { name: 'upload', size: 16 }), h('span', { className: 'lbl' }, '上传')])
            ])
          ]),
          h('input', { ref: fileRef, type: 'file', multiple: true, style: { display: 'none' }, onChange: (e) => { upload(e.target.files); e.target.value = '' } }),
          h('input', { ref: zipRef, type: 'file', accept: '.zip,.7z,.rar,.tar,.gz,.tgz,.bz2,.tbz2,.xz,.txz,.zst,.lzma,.z,.cab,.iso', multiple: true, style: { display: 'none' }, onChange: (e) => { upload(e.target.files, true); e.target.value = '' } }),
          h('input', { ref: dirRef, type: 'file', multiple: true, webkitdirectory: '', directory: '', style: { display: 'none' }, onChange: (e) => { upload(e.target.files); e.target.value = '' } }),
          tab === 'all' && !query && !picked.length ? h('div', { className: 'dv-chips' },
            filters.map(([id, label]) => h('button', { key: id, className: 'dv-chip' + (filter === id ? ' on' : ''), onClick: () => setFilter(id) }, label))
          ) : null,
          tab === 'all' && !query && !data.items.length && !data.folders.length && !busy ? h('div', {
            className: 'dv-drop',
            onClick: () => fileRef.current && fileRef.current.click()
          }, [
            h(Icon, { name: 'upload', size: 20 }),
            h('b', null, '拖入文件、文件夹或压缩包'),
            h('small', null, 'zip / 7z / rar / tar.gz 等自动解压到同名文件夹 · 仅存本机')
          ]) : null,
          h('div', { className: 'dv-content' }, [
            (tab === 'all' && (folderId || crumbs.length)) ? h('div', { className: 'dv-chips dv-path' }, [
              h('button', { key: '__root', className: 'dv-crumb' + (folderId ? '' : ' on'), onClick: () => setFolderId('') }, '全部文件'),
              ...crumbs.map((c) => h('span', { key: c.id, style: { display: 'inline-flex', alignItems: 'center' } }, [
                h('span', { style: { opacity: .4, margin: '0 4px' } }, '/'),
                h('button', {
                  className: 'dv-crumb' + (c.id === folderId ? ' on' : ''),
                  onClick: () => setFolderId(c.id)
                }, c.name)
              ]))
            ]) : null,
            pending.length ? h('div', { className: 'dv-progress' }, pending.map((p, i) => h('div', { key: i }, '待处理：' + p.file.name))) : null,
            picked.length ? h('div', { className: 'dv-selbar' }, [
              h('b', { key: 'n' }, '已选 ' + picked.length + ' 项'),
              h('span', { key: 'sp', className: 'sp' }),
              h('button', { key: 'a', className: 'dv-btn sm', onClick: () => setPicked(ordered.map((it) => it.id)) }, '全选'),
              h('button', { key: 'c', className: 'dv-btn sm', onClick: () => setPicked([]) }, '取消'),
              tab === 'trash'
                ? h('button', { key: 'r', className: 'dv-btn sm', onClick: bulkRestore }, '还原')
                : null,
              tab === 'trash'
                ? h('button', { key: 'p', className: 'dv-btn sm danger', onClick: bulkPurge }, '彻底删除')
                : h('button', { key: 'd', className: 'dv-btn sm danger', onClick: bulkDelete }, '删除')
            ]) : null,
            // stale 期间 data 里还是上一个视图的条目，不能拿它判空，否则会留一片空白
            (stale || (loading && !data.items.length)) ? h('div', { className: 'dv-loading', role: 'status' }, [
              h(Spinner, { key: 's' }),
              h('span', { key: 't' }, '正在载入资料…')
            ]) : null,
            // 当前层级下的子文件夹：之前只渲染顶层文件夹，进到某个文件夹后
            // 子文件夹没有任何入口，看上去就像"子文件夹不显示"。
            tab === 'all' && !query && !stale && subFolders.length ? h('div', { className: 'dv-fgrid' },
              subFolders.map((f) => h('button', {
                key: f.id, className: 'dv-fcard',
                onClick: () => setFolderId(f.id)
              }, [
                h(Icon, { key: 'i', name: 'folder', size: 16 }),
                h('span', { key: 'n' }, f.name),
                h('small', { key: 'c' }, countIn(f.id) + ' 个文件'),
                h('span', {
                  key: 'e', className: 'dv-fcard-edit', title: '重命名文件夹', role: 'button',
                  onClick: (e) => { e.stopPropagation(); openForm({ kind: 'renameFolder', folder: f }) }
                }, h(Icon, { name: 'edit', size: 13 }))
              ]))
            ) : null,
            !busy && !shown.length && !subFolders.length ? h('div', { className: 'dv-empty' }, query.trim() ? [
              h(Icon, { key: 'i', name: 'search', size: 40 }),
              h('b', { key: 'b' }, '没有匹配的资料'),
              h('span', { key: 's' }, '换个关键词，或清除搜索看全部内容。'),
              h('button', { key: 'c', className: 'dv-btn', onClick: () => setQuery('') }, '清除搜索')
            ] : filter !== 'all' && tab === 'all' ? [
              h(Icon, { key: 'i', name: kindIcon(filter), size: 40 }),
              h('b', { key: 'b' }, '这一类还没有内容'),
              h('span', { key: 's' }, '当前筛选是「' + (filters.find((f) => f[0] === filter) || ['', ''])[1] + '」。'),
              h('button', { key: 'c', className: 'dv-btn', onClick: () => setFilter('all') }, '看全部')
            ] : [
              h(Icon, { key: 'i', name: 'library', size: 46 }),
              h('b', { key: 'b' }, tab === 'trash' ? '回收站是空的' : folderId ? '这个文件夹是空的' : '还没有资料'),
              h('span', { key: 's' }, tab === 'trash' ? '删除的文件会在这里保留一段时间后彻底清除。' : folderId ? '把文件拖进来，或用右上角上传到这里。' : '拖入文件，或点击「上传文件 / 导入压缩包」开始。')
            ]) : null,
            !stale && shown.length ? h('div', { className: 'dv-grid' },
              ordered
                .map((it) => h('div', {
                  key: it.id,
                  className: 'dv-card' + (pickedSet.has(it.id) ? ' pick' : '') + (selected === it.id ? ' on' : ''),
                  onClick: (e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey) { togglePick(it.id); return }
                    openPreview(it)
                  }
                }, [
                  h('button', {
                    key: 'k', className: 'dv-ck' + (pickedSet.has(it.id) ? ' on' : ''),
                    title: pickedSet.has(it.id) ? '取消选择' : '选择',
                    'aria-pressed': pickedSet.has(it.id) ? 'true' : 'false',
                    onClick: (e) => { e.stopPropagation(); togglePick(it.id) }
                  }, pickedSet.has(it.id) ? h(Icon, { name: 'check', size: 11 }) : null),
                  h('div', { className: 'dv-card-ic' }, h(Icon, { name: kindIcon(it.kind), size: 20 })),
                  h('div', { className: 'dv-card-b' }, [
                    h('div', { className: 'dv-card-n' }, it.name),
                    h('div', { className: 'dv-card-m' }, [
                      h('span', null, it.kind || 'file'), h('span', null, fmtSize(it.size)),
                      !oneLevel && it.folderPath ? h('span', { key: 'p', style: { display: 'inline-flex', alignItems: 'center', gap: 3, minWidth: 0 } }, [h(Icon, { key: 'i', name: 'folder', size: 12 }), h('span', { key: 't', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, it.folderPath)]) : null,
                      ...(it.tags || []).slice(0, 2).map((tg) => h('span', { className: 'dv-tag' }, tg))
                    ]),
                    it.remark ? h('div', { className: 'dv-card-r' }, it.remark) : null
                  ]),
                  h('div', { className: 'dv-act', onClick: (e) => e.stopPropagation() }, [
                    isArchive(it.name) && tab !== 'trash'
                      ? h('button', {
                          className: 'dv-icobtn', title: '解压到同名文件夹',
                          onClick: async () => {
                            if (!confirm('解压「' + it.name + '」？\n会在当前位置建一个同名文件夹，解压后原压缩包删除。')) return
                            try {
                              notify('正在解压…')
                              const r = await api('/extract?id=' + encodeURIComponent(it.id), { method: 'POST' })
                              notify('解压完成：' + (r.added || 0) + ' 个文件' + (r.folderName ? ' → ' + r.folderName + '/' : '') + (r.removedSource ? '，原包已删除' : ''))
                              setPreview(null); setSelected(null); load()
                            } catch (e) { notify('解压失败：' + e.message, true) }
                          }
                        }, h(Icon, { name: 'unzip', size: 14 }))
                      : null,
                    h('button', { className: 'dv-icobtn', title: '预览', onClick: () => openPreview(it) }, h(Icon, { name: 'search', size: 14 })),
                    h('button', { className: 'dv-icobtn', title: '下载', onClick: () => download(it) }, h(Icon, { name: 'download', size: 14 })),
                    tab === 'trash'
                      ? h('button', { className: 'dv-icobtn', title: '还原', onClick: async () => { try { await api('/restore', json({ ids: [it.id] })); notify('已还原'); load() } catch (e) { notify(e.message, true) } } }, h(Icon, { name: 'check', size: 14 }))
                      : h('button', { className: 'dv-icobtn danger', title: '删除', onClick: () => doDelete(it) }, h(Icon, { name: 'trash', size: 14 }))
                  ])
                ]))
            ) : null
          ]),
          dragOver ? h('div', { className: 'dv-dropmask' }, [
            h(Icon, { key: 'i', name: 'upload', size: 22 }),
            h('b', { key: 't' }, '松开即可导入'),
            h('small', { key: 's' }, folderId ? '导入到当前文件夹' : '压缩包会自动解压到同名文件夹')
          ]) : null
        ]),
        preview ? h('aside', { className: 'dv-preview' }, [
          h('div', { className: 'dv-pv-head' }, [
            h('div', { className: 't' }, [h('b', null, preview.item.name), h('small', null, fmtSize(preview.item.size) + ' · ' + (preview.item.kind || 'file'))]),
            tab !== 'trash' ? h('button', {
              key: 'rn', className: 'dv-icobtn', title: '重命名',
              onClick: () => openForm({ kind: 'rename', item: preview.item })
            }, h(Icon, { name: 'edit', size: 14 })) : null,
            editing
              ? h('button', { className: 'dv-btn sm p', onClick: saveEdit }, '保存')
              : preview.item.kind === 'text' ? h('button', { className: 'dv-icobtn', title: '编辑', onClick: () => { setEditText(preview.text || ''); setEditing(true) } }, h(Icon, { name: 'edit', size: 14 })) : null,
            h('button', { className: 'dv-icobtn', title: '关闭', onClick: () => { setPreview(null); setSelected(null) } }, h(Icon, { name: 'close', size: 14 }))
          ]),
          tab !== 'trash' ? h('button', {
            key: 'rm', className: 'dv-pv-note' + (preview.item.remark ? '' : ' empty'), title: '编辑备注',
            onClick: () => openForm({ kind: 'remark', item: preview.item })
          }, [h(Icon, { key: 'i', name: 'note', size: 13 }), h('span', { key: 't' }, preview.item.remark || '添加备注')]) : null,
          editing
            ? h('textarea', { value: editText, onChange: (e) => setEditText(e.target.value), style: { flex: 1, minHeight: 0, margin: 12, padding: 14, borderRadius: 10, border: '1px solid var(--line)', background: 'transparent', color: 'inherit', font: 'inherit', fontSize: 12.5, lineHeight: 1.7, resize: 'none', outline: 'none' } })
            : h('div', { className: 'dv-pv-body' }, preview.hasText ? preview.text : '（该文件没有可预览的正文，请下载后查看。）')
        ]) : null
      ]),
      h('nav', { className: 'dv-mobilebar' }, navItems.map(([id, ic, label]) => h('button', {
        key: id, className: tab === id ? 'on' : '', onClick: () => { setTab(id); setFolderId(''); setQuery('') }
      }, [h(Icon, { name: ic, size: 19 }), h('span', null, label)]))),
      dialog === 'upload' ? h('div', { className: 'dv-sheet-mask', onClick: () => setDialog(null) },
        h('div', { className: 'dv-sheet', onClick: (e) => e.stopPropagation() }, [
          h('div', { key: 'h', className: 'dv-sheet-h' }, '添加资料'),
          h('button', { key: 'f', className: 'dv-sheet-row', onClick: () => { setDialog(null); fileRef.current && fileRef.current.click() } }, [h(Icon, { key: 'i', name: 'upload', size: 18 }), h('span', { key: 't' }, '上传文件'), h('small', { key: 's' }, '可选多个')]),
          h('button', { key: 'z', className: 'dv-sheet-row', onClick: () => { setDialog(null); zipRef.current && zipRef.current.click() } }, [h(Icon, { key: 'i', name: 'zip', size: 18 }), h('span', { key: 't' }, '导入压缩包'), h('small', { key: 's' }, 'zip/7z/rar/tar 等')]),
          h('button', { key: 'd', className: 'dv-sheet-row', onClick: () => { setDialog(null); dirRef.current && dirRef.current.click() } }, [h(Icon, { key: 'i', name: 'folder', size: 18 }), h('span', { key: 't' }, '上传文件夹'), h('small', { key: 's' }, '保留目录结构')]),
          h('button', { key: 'n', className: 'dv-sheet-row', onClick: () => { setDialog(null); addFolder() } }, [h(Icon, { key: 'i', name: 'folderPlus', size: 18 }), h('span', { key: 't' }, '新建文件夹'), h('small', { key: 's' }, '')])
        ])) : null,
      // 单个文本输入的就地对话框：改名与备注共用同一套壳，只是标题、初值和提交动作不同
      (dialog && dialog.kind === 'rename') || (dialog && dialog.kind === 'renameFolder') || (dialog && dialog.kind === 'remark')
        ? h('div', { className: 'dv-sheet-mask', onClick: () => setDialog(null) },
            h('form', {
              className: 'dv-sheet dv-form', onClick: (e) => e.stopPropagation(),
              onSubmit: (e) => {
                e.preventDefault()
                const v = editText
                if (dialog.kind === 'rename') renameItem(dialog.item, v)
                else if (dialog.kind === 'renameFolder') renameFolder(dialog.folder, v)
                else saveRemark(dialog.item, v)
                setDialog(null)
              }
            }, [
              h('div', { key: 'h', className: 'dv-sheet-h' },
                dialog.kind === 'remark' ? '备注' : '重命名'),
              h('small', { key: 'd', className: 'dv-form-hint' },
                dialog.kind === 'remark'
                  ? '备注写清“这份东西是什么”，检索时与文件名同等权重。'
                  : dialog.kind === 'renameFolder'
                    ? '改名不影响里面的文件，路径会一起更新。'
                    : '扩展名跟着名字走；改成别的类型会换掉预览与图标。'),
              h('input', {
                key: 'i', className: 'dv-form-input', value: editText, autoFocus: true,
                onChange: (e) => setEditText(e.target.value),
                placeholder: dialog.kind === 'remark' ? '一句话说明这份资料' : '新名称'
              }),
              h('div', { key: 'a', className: 'dv-form-acts' }, [
                h('button', { key: 'c', type: 'button', className: 'dv-btn', onClick: () => setDialog(null) }, '取消'),
                h('button', { key: 's', type: 'submit', className: 'dv-btn p' }, '保存')
              ])
            ])) : null,
      toast ? h('div', { className: 'dv-toast' + (toast.err ? ' err' : '') }, toast.msg) : null
    ])
  }

  // ── 输入框资料选择器 ──────────────────────────────────────────────────
  function makePicker() {
    function Picker(props) {
      const [open, setOpen] = react.useState(false)
      const [tree, setTree] = react.useState(null)
      const [busy, setBusy] = react.useState(false)
      // 这个组件挂在输入区，天然属于某个会话：向上找 data-conversation-session 即可，
      // 不用像侧栏面板那样猜。钉住的工作基底按它来记。
      const [sid, setSid] = react.useState('')
      const [base, setBase] = react.useState({ topic: '', items: [] })
      const anchor = react.useRef(null)
      const pop = react.useRef(null)
      const renderRef = react.useRef(null)
      const pickDirRef = react.useRef('')
      const placeRef = react.useRef(null)
      let draft = ''
      try { const s = props.useInput && props.useInput((x) => x.draft); if (typeof s === 'string') draft = s } catch (e) {}
      if (!draft && props.input && typeof props.input.draft === 'string') draft = props.input.draft
      const draftRef = react.useRef(draft); draftRef.current = draft
      const actions = props.inputActions || {}
      // 把宿主这次的草稿写入面交给退格拦截用（Picker 常驻在输入区，是唯一
      // 拿得到这个 session 的 actions 的地方）。
      inlineRef.setDraft = typeof actions.setDraft === 'function' ? actions.setDraft : null
      inlineRef.draft = draft
      // token 只放名称，空格换成下划线：短、不撑高输入框、正则可完整匹配
      // 用宿主认识的路径语法：@后面不能有空格，且要含 / 才算一个整路径 token
      // （decorations.ts 的 PATH_TOKEN_RE + PATH_LIKE_RE）。
      // 这样它会被装饰成一个 TextRefNode，退格时由宿主整体删除。
      const tokenRe = /@资料\/[^\s]+/g
      const toToken = (label) => '@资料/' + String(label).replace(/\s+/g, '_').replace(/^\/+/, '')
      const has = /@资料\//.test(String(draft || ''))

      const close = react.useCallback(() => {
        try { document.querySelectorAll('.dv-rowmenu').forEach((n) => n.remove()) } catch (e) {}
        if (pop.current && pop.current.parentNode) pop.current.parentNode.removeChild(pop.current)
        pop.current = null
        try { document.querySelectorAll('.dv-pick-pop').forEach((n) => n.remove()) } catch (e) {}
        document.removeEventListener('mousedown', onDown, true)
        document.removeEventListener('keydown', onKey, true)
        setOpen(false)
      }, [])

      const onDown = (e) => {
        if (pop.current && !pop.current.contains(e.target) && !(anchor.current && anchor.current.contains(e.target))) close()
      }
      const onKey = (e) => { if (e.key === 'Escape') close() }

      const pick = (label) => {
        const cur = String(draftRef.current || '').replace(tokenRe, '').replace(/[ \t]{2,}/g, ' ').trim()
        const tok = toToken(label)
        const next = cur ? tok + ' ' + cur : tok
        if (typeof actions.setDraft === 'function') actions.setDraft(next)
        close()
      }

      // 面板位置：始终贴在输入区上方，绝不覆盖输入框
      const place = () => {
        const el = pop.current
        if (!el) return
        // 锚定输入卡片本身的顶边（data-composer-card 是宿主卡片的真实边界），
        // 而不是按钮自身：按钮在工具栏里、工具栏又在输入框下方，按按钮定位
        // 会把面板顶到输入框身上。宿主输入面是 contenteditable 不是 textarea。
        let host = anchor.current
        try {
          const card = anchor.current && anchor.current.closest
            ? anchor.current.closest('[data-composer-card]')
            : null
          const seat = card || (anchor.current && anchor.current.closest
            ? anchor.current.closest('[data-conversation-region="composer"]')
            : null)
          if (seat) host = seat
          else {
            let n = anchor.current
            for (let i = 0; i < 12 && n && n.parentElement; i++) {
              n = n.parentElement
              if (n.querySelector && n.querySelector('[contenteditable],textarea')) { host = n; break }
            }
          }
        } catch (e) {}
        const r = host ? host.getBoundingClientRect() : null
        if (!r) return
        // 窄屏时面板是浮在内容上的一张卡，左右要留出可见的边距；
        // 桌面端仍按锚点对齐输入卡片，最多 400 宽。
        const vw = document.documentElement.clientWidth
        const narrow = vw < 680
        const inset = narrow ? 18 : 8
        const W = narrow ? vw - inset * 2 : Math.min(400, vw - inset * 2)
        const left = narrow
          ? inset
          : Math.min(Math.max(inset, r.left), Math.max(inset, vw - W - inset))
        el.style.width = W + 'px'
        // 窄屏用 right 钉住右边，保证左右边距完全对称；桌面端仍贴锚点左侧
        if (narrow) { el.style.left = inset + 'px'; el.style.right = inset + 'px'; el.style.width = 'auto' }
        else { el.style.left = left + 'px'; el.style.right = 'auto'; el.style.width = W + 'px' }
        el.style.transform = 'none'
        // 面板底边落在输入区顶边之上，再留 8px 间隙
        el.style.bottom = Math.max(8, window.innerHeight - r.top + 8) + 'px'
        // 可用高度不足时压缩，保证不越过视口顶端；窄屏再收一档，别盖住大半个屏幕
        const avail = Math.max(120, r.top - 24)
        el.style.maxHeight = Math.min(avail, narrow ? 360 : 420) + 'px'
      }

      const render = () => {
        const el = pop.current
        if (!el) return
        el.innerHTML = ''
        const dir = pickDirRef.current || ''
        const dirObj = ((tree && tree.folders) || []).find((f) => f.id === dir)
        if (busy || !tree) {
          const hd = document.createElement('div')
          hd.className = 'dv-pick-head'
          hd.textContent = '资料库'
          el.appendChild(hd)
          const ld = document.createElement('div')
          ld.className = 'dv-pick-load'
          ld.innerHTML = spinnerHtml() + '<span></span>'
          ld.querySelector('span').textContent = '正在载入资料…'
          el.appendChild(ld)
          return
        }
        const allFolders = tree.folders || []
        const allItems = tree.items || []
        const mk = (glyph, name, sub, fn, primary) => {
          const b = document.createElement('button')
          b.type = 'button'
          b.className = 'dv-pick-row' + (primary ? ' primary' : '')
          b.innerHTML = '<span class="dv-pick-ic">' + glyph + '</span>'
            + '<span class="dv-pick-nm"></span>'
            + '<span class="dv-pick-sub"></span>'
          b.querySelector('.dv-pick-nm').textContent = name
          const subEl2 = b.querySelector('.dv-pick-sub')
          subEl2.textContent = sub || ''
          if (!sub) subEl2.remove()
          b.onclick = fn
          el.appendChild(b)
          return b
        }
        // 顶部路径：每一级都能点，进入子文件夹后父级依然"在场"，随时可以退回去
        const head = document.createElement('div')
        head.className = 'dv-pick-head'
        const chain = []
        let walking = dirObj
        while (walking) { chain.unshift(walking); walking = allFolders.find((x) => x.id === walking.parentId) }
        const seg = (label, fn, on) => {
          // 当前级用 span 而不是 disabled button：禁用态的字体渲染和对齐
          // 在浏览器里会被改写，父级和当前级会看起来错开半行。
          const b = document.createElement(fn ? 'button' : 'span')
          if (fn) { b.type = 'button'; b.onclick = fn }
          b.className = 'dv-pick-crumb' + (on ? ' on' : '')
          b.textContent = label
          head.appendChild(b)
        }
        seg('资料库', dir ? () => { pickDirRef.current = ''; render() } : null, !dir)
        chain.forEach((f, i) => {
          const sp = document.createElement('span')
          sp.className = 'dv-pick-sep'
          sp.textContent = '/'
          head.appendChild(sp)
          seg(f.name || f.path, i === chain.length - 1 ? null : () => { pickDirRef.current = f.id; render() }, i === chain.length - 1)
        })
        // 进到文件夹里也要能"就选这个文件夹"：做成面包屑右端的一个小文字按钮，
        // 不再单独占一整行（那一行在文件列表里显得很抢眼）。
        if (dir) {
          const gap = document.createElement('span')
          gap.className = 'dv-pick-gap'
          head.appendChild(gap)
          const sel = document.createElement('button')
          sel.type = 'button'
          sel.className = 'dv-pick-sel'
          sel.textContent = '选此文件夹'
          sel.title = '把「' + ((dirObj && dirObj.name) || dir) + '」整个加进输入框'
          sel.onclick = () => pick('文件夹:' + ((dirObj && dirObj.path) || dir))
          head.appendChild(sel)
        }
        el.appendChild(head)
        if (/@资料\//.test(String(draftRef.current || ''))) {
          mk(iconHtml('close', 17), '取消当前资料引用', '移除输入框中的 @资料 标记', () => { clearRef(); close() })
        }
        // 一次只看一层：根目录列出文件夹，进入文件夹才看到它自己的文件。
        if (dir) {
          const up = mk(iconHtml('back', 18), '返回上一级', '', () => {
            pickDirRef.current = dirObj ? (dirObj.parentId || '') : ''
            render()
          })
          up.className = 'dv-pick-row dv-pick-up'
        }

        const subFolders = allFolders.filter((f) => (f.parentId || '') === dir)
        const files = allItems.filter((it) => (it.folderId || '') === dir)

        const countIn = (f) => {
          const base = f.path || '\u0000'
          return allItems.filter((it) => (it.folderPath || '') === base || (it.folderPath || '').startsWith(base + '/')).length
        }

        if (!dir && subFolders.length === 0 && files.length === 0) {
          const em = document.createElement('div')
          em.className = 'dv-pick-empty'
          em.textContent = '资料库还是空的'
          el.appendChild(em)
        }
        if (subFolders.length && files.length) {
          const g = document.createElement('div')
          g.className = 'dv-pick-group'
          g.textContent = '文件夹'
          el.appendChild(g)
        }
        subFolders.forEach((f) => {
          const wrap = document.createElement('div')
          wrap.className = 'dv-pick-item'
          const b = document.createElement('button')
          b.type = 'button'
          b.className = 'dv-pick-row'
          b.innerHTML = '<span class="dv-pick-ic">' + iconHtml('folder', 18) + '</span>'
            + '<span class="dv-pick-nm"></span>'
            + '<span class="dv-pick-sub"></span>'
          b.querySelector('.dv-pick-nm').textContent = f.name || f.path
          const n = countIn(f)
          b.querySelector('.dv-pick-sub').textContent = n + ' 个文件'
          b.onclick = () => { pickDirRef.current = f.id; render() }
          // 勾选框：选中文件夹本身，而不是进入它
          const ck = document.createElement('label')
          ck.className = 'dv-pick-ck'
          ck.title = '选中这个文件夹'
          const inp = document.createElement('input')
          inp.type = 'checkbox'
          inp.onchange = () => { if (inp.checked) pick('文件夹:' + (f.path || f.name)) }
          ck.appendChild(inp)
          wrap.appendChild(b)
          wrap.appendChild(ck)
          el.appendChild(wrap)
        })

        if (subFolders.length && files.length) {
          const g = document.createElement('div')
          g.className = 'dv-pick-group'
          g.textContent = '文件'
          el.appendChild(g)
        }
        files.forEach((it) => {
          const wrap = document.createElement('div')
          wrap.className = 'dv-pick-item'
          const row = mk(iconHtml(kindIcon(it.kind), 17), it.name, it.folderPath ? it.folderPath : '', () => pick('文件:' + it.name))
          row.parentNode && row.parentNode.removeChild(row)
          wrap.appendChild(row)
          // 钉住状态按宿主工作区的做法呈现：已钉住的行带一个静态钉标记（不可点，
          // 不抢行点击），真正的挂/取消在右侧动作里做。见 ui-workspace 规范：
          // “Pinned rows show Unpin before More；rows without unpin permission
          //  retain the static pin marker”。
          const pinned = (baseRef.current.items || []).some((x) => x.id === it.id)
          if (pinned) {
            wrap.classList.add('pinned')
            const mark = document.createElement('span')
            mark.className = 'dv-pick-pinmark'
            mark.title = '已挂载为工作基底，每轮都会参考'
            mark.innerHTML = iconHtml('pin', 13)
            wrap.appendChild(mark)
          }
          const ck = document.createElement('label')
          ck.className = 'dv-pick-ck'
          ck.title = '选中这个文件'
          const inp = document.createElement('input')
          inp.type = 'checkbox'
          inp.onchange = () => { if (inp.checked) pick('文件:' + it.name) }
          ck.appendChild(inp)
          wrap.appendChild(ck)
          // 动作入口：宿主把行级动作收在行内菜单里（Pin 与 archive 都在 More 中）。
          // 这里同样只放一个"更多"，挂载/取消都在菜单里，行本身保持干净。
          const more = document.createElement('button')
          more.type = 'button'
          more.className = 'dv-pick-more'
          more.title = pinned ? '工作基底：已挂载' : '更多动作'
          more.setAttribute('aria-haspopup', 'menu')
          more.innerHTML = iconHtml('more', 15)
          more.onclick = (e) => { e.stopPropagation(); openRowMenu(it, pinned, more) }
          wrap.appendChild(more)
          el.appendChild(wrap)
        })

        if (!subFolders.length && !files.length) {
          const d = document.createElement('div')
          d.className = 'dv-pick-empty'
          d.textContent = dir ? '这个文件夹是空的。' : '资料库还是空的。'
          el.appendChild(d)
        }
      }
      renderRef.current = render
      placeRef.current = place

      // 读出本组件所属会话，并同步它当前的工作基底
      const readSid = () => {
        try {
          const el = anchor.current
          const host = el && el.closest ? el.closest('[data-conversation-session]') : null
          const v = host ? host.getAttribute('data-conversation-session') || '' : ''
          if (v && v !== sid) setSid(v)
          return v
        } catch (e) { return sid }
      }
      const loadBase = async () => {
        const v = readSid()
        if (!v) return
        try {
          const r = await fetch(ROUTE + '/base?session=' + encodeURIComponent(v))
          const j = await r.json()
          applyBase(j)
        } catch (e) {}
      }
      // 基底状态放在 ref 里，render() 直接读它：setState 是异步的，
      // 面板是用普通 DOM 重建的，等状态生效再画会读到旧值。
      const baseRef = react.useRef({ topic: '', items: [] })
      baseRef.current = base
      const applyBase = (j) => {
        const next = { topic: (j && j.topic) || '', items: (j && j.items) || [] }
        baseRef.current = next
        setBase(next)
        return next
      }
      const toggleBase = async (item) => {
        const v = readSid()
        if (!v) return
        const isPinned = (baseRef.current.items || []).some((x) => x.id === item.id)
        try {
          const r = await fetch(ROUTE + '/base?session=' + encodeURIComponent(v), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(isPinned ? { action: 'remove', ids: [item.id] } : { ids: [item.id] })
          })
          const j = await r.json()
          applyBase(j)
          render()
        } catch (e) {}
      }

      // 行级动作菜单。宿主把 Pin/archive 这类动作收在行的 More 里，
      // 这里照同一套做：一个浮层、条目左对齐、点外部关闭。
      const closeRowMenu = () => {
        try { document.querySelectorAll('.dv-rowmenu').forEach((n) => n.remove()) } catch (e) {}
      }
      const openRowMenu = (item, pinned, anchorBtn) => {
        closeRowMenu()
        const menu = document.createElement('div')
        menu.className = 'dv-rowmenu'
        const mkItem = (label, fn) => {
          const b = document.createElement('button')
          b.type = 'button'
          b.className = 'dv-rowmenu-item'
          b.textContent = label
          b.onclick = (e) => { e.stopPropagation(); closeRowMenu(); fn() }
          menu.appendChild(b)
        }
        mkItem(pinned ? '取消挂载（不再强制参考）' : '挂载为工作基底（每轮参考）', () => toggleBase(item))
        document.body.appendChild(menu)
        const r = anchorBtn.getBoundingClientRect()
        const w = 232
        menu.style.width = w + 'px'
        menu.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px'
        menu.style.top = Math.min(r.bottom + 4, window.innerHeight - 80) + 'px'
        const onDoc = (ev) => {
          if (!menu.contains(ev.target)) { closeRowMenu(); document.removeEventListener('mousedown', onDoc, true) }
        }
        setTimeout(() => document.addEventListener('mousedown', onDoc, true), 0)
      }

      const loadTree = async () => {
        setBusy(true)
        render()
        try {
          const r = await fetch(ROUTE + '/tree')
          const j = await r.json()
          const t = j.value || j || {}
          setTree({ items: t.items || [], folders: t.folders || [] })
        } catch (e) {
          setTree({ items: [], folders: [] })
        }
        setBusy(false)
      }

      // busy / tree 变化后重画（这是之前"第一次点一直加载中"的根因：只在闭包里手动调用旧 render）
      react.useEffect(() => { if (pop.current) { renderRef.current(); place() } }, [busy, tree, open])

      // 输入框会随内容变高、窗口也会变，面板贴着它上方就必须跟着重算
      react.useEffect(() => {
        if (!open) return undefined
        const onMove = () => { if (pop.current) placeRef.current() }
        window.addEventListener('resize', onMove)
        window.addEventListener('scroll', onMove, true)
        let ro = null
        try {
          if (typeof ResizeObserver === 'function') {
            ro = new ResizeObserver(onMove)
            let host = anchor.current
            try {
              const card = anchor.current && anchor.current.closest
                ? anchor.current.closest('[data-composer-card]')
                : null
              const seat = card || (anchor.current && anchor.current.closest
                ? anchor.current.closest('[data-conversation-region="composer"]')
                : null)
              if (seat) host = seat
            } catch (e) {}
            if (host) ro.observe(host)
          }
        } catch (e) {}
        return () => {
          window.removeEventListener('resize', onMove)
          window.removeEventListener('scroll', onMove, true)
          if (ro) { try { ro.disconnect() } catch (e) {} }
        }
      }, [open])

      const toggle = () => {
        if (pop.current) { close(); return }
        const el = document.createElement('div')
        el.className = 'dv-pick-pop'
        document.body.appendChild(el)
        pop.current = el
        pickDirRef.current = ''
        setOpen(true)
        loadTree()
        loadBase()
        place()
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey, true)
      }

      react.useEffect(() => () => { close() }, [close])

      const clearRef = () => {
        if (typeof actions.setDraft === 'function') {
          const next = String(draftRef.current || '').replace(tokenRe, '').replace(/[ \t]{2,}/g, ' ').trim()
          actions.setDraft(next)
        }
      }

      // 单按钮：宽度恒定，引用态只用一个小圆点标记，绝不改变布局
      return react.createElement('span', {
        className: 'dv-pick-slot' + (has ? ' on' : '')
      }, react.createElement('button', {
        ref: anchor, type: 'button',
        className: 'dv-pick-btn',
        title: has ? '已引用资料 · 点此更换或取消' : '从资料库选择',
        'aria-label': has ? '已引用资料' : '从资料库选择',
        'aria-pressed': has ? 'true' : 'false',
        onClick: toggle
      }, [
        h(Icon, { key: 'i', name: 'library', size: 17 }),
        has ? react.createElement('span', { key: 'd', className: 'dv-pick-dot' }) : null
      ]))
    }
    return Picker
  }

  function makeFactory() {
    return (require) => {
      const module = { exports: {} }
      react = require('react')
      h = react.createElement
      if (typeof h !== 'function') throw new Error('dsh-vault: react 缺少 createElement')
      const { useState, useEffect, useCallback, useRef } = react
      const inject = ['slots', 'inputTriggers', 'sessions']
      const name = 'dsh-vault'
      const t = (k) => k

      // 整段删除引用标记。
      //
      // 宿主输入框是 Lexical，草稿文本和它的编辑历史都在 Lexical 自己的模型里。
      // 光改 DOM 的 Range 没用（Lexical 只认自己的 selection），直接写
      // textContent 更糟（DOM 和模型脱同步，光标直接失效）。所以这里换一条路：
      // 在 document 的捕获阶段就把按键吃掉，让 Lexical 根本收不到事件，然后
      // 通过宿主公开的 setDraft 重写整段草稿——那是它自己的入口，重渲染和光标
      // 都由它负责，不会脱同步。
      //
      // 判定规则很朴素的：退格/删除键落在 @资料/xxx 这段文字里面（或刚贴在它
      // 后面），就把整段标记一次删掉。引用标记本来就不该能一个字一个字改。
      const REF_TOKEN = /@资料\/[^\s]+/g

      function tokenHitAt(text, offset, key) {
        REF_TOKEN.lastIndex = 0
        let m
        while ((m = REF_TOKEN.exec(text)) !== null) {
          const start = m.index
          const end = m.index + m[0].length
          // 退格：光标在标记内部或紧贴其后；删除键：光标在标记内部或紧贴其前
          if (key === 'Backspace' ? offset > start && offset <= end : offset >= start && offset < end) return m[0]
        }
        return null
      }

      function guardTokenDelete() {
        const onKey = (e) => {
          if (e.key !== 'Backspace' && e.key !== 'Delete') return
          if (e.metaKey || e.ctrlKey || e.altKey) return
          if (!inlineRef.setDraft) return
          const sel = document.getSelection()
          if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return
          const node = sel.anchorNode
          if (!node || node.nodeType !== 3) return
          const text = node.nodeValue || ''
          if (text.indexOf('@资料/') < 0) return
          if (!tokenHitAt(text, sel.anchorOffset, e.key)) return
          const line = String(inlineRef.draft || '')
          const next = line.replace(REF_TOKEN, '').replace(/[ \t]{2,}/g, ' ').trim()
          if (next === line) return
          // 吃掉这个事件：既不让浏览器原生删一个字，也不让 Lexical 收到它
          e.preventDefault()
          e.stopPropagation()
          inlineRef.setDraft(next)
        }
        document.addEventListener('keydown', onKey, true)
        return () => document.removeEventListener('keydown', onKey, true)
      }

      function apply(ctx) {
        injectCss()
        ctx.effect(() => guardTokenDelete(), 'dsh-vault: token delete')
        const Panel = () => h(App, { useState, useEffect, useCallback, useRef, t })
        const Picker = makePicker()

        ctx.effect(() => {
          const d1 = ctx.slots.inject('main', function* () {
            yield ctx.slots.register({ name: 'main', key: 'dsh-vault', locale: NS, inject: () => ({ t }) }, Panel)
          })
          const d2 = ctx.slots.inject('sidebar.panellist', function* () {
            yield ctx.slots.register({ name: 'sidebar.panellist', id: 'dsh-vault', order: 18, label: '资料库', locale: NS }, () =>
              h('span', { style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }, 'aria-hidden': 'true' },
                h(Icon, { name: 'library', size: 17 }))
            )
          })
          const d3 = ctx.slots.inject('conversation.input.left', function* () {
            yield ctx.slots.register({ name: 'conversation.input.left', id: 'dsh-vault-picker', order: 95, label: '资料库' }, Picker)
          })
          return () => { [d1, d2, d3].forEach((d) => { try { if (typeof d === 'function') d() } catch (e) {} }) }
        }, 'dsh-vault: slots')

        // ── 版本自愈 ────────────────────────────────────────────────────
        // 本插件 client 代码一变，浏览器里跑的还是旧 factory（React 已注册的组件
        // 不会重跑，CSS 也不会重注入）。这里订阅宿主图更新 SSE，发现自己的 rev
        // 变了就重载页面。用 sessionStorage 记住"已重载到哪个 rev"，避免死循环。
        ctx.effect(() => {
          if (typeof window === 'undefined' || typeof EventSource === 'undefined') return () => {}
          const KEY = 'dsh-vault:applied-rev'
          const applied = (() => { try { return window.sessionStorage.getItem(KEY) || '' } catch (e) { return '' } })()
          let ownRev = ''
          // boot 图是页面启动快照；但如果本页正是为某个 rev 重载来的，就用它
          try {
            const me = ((window.__DSH_BOOT__ && window.__DSH_BOOT__.entries) || []).find((x) => x && x.id === 'dsh-vault')
            if (me && me.rev) ownRev = me.rev
          } catch (e) {}
          if (applied && applied === ownRev) return () => {} // 已经为这个 rev 重载过，不再动
          let es
          try { es = new EventSource('/plugins/events') } catch (e) { return () => {} }
          const onMessage = (ev) => {
            let frame
            try { frame = JSON.parse(ev.data) } catch (e) { return }
            const entries = frame && frame.graph && frame.graph.entries
            if (!Array.isArray(entries)) return
            const me = entries.find((x) => x && x.id === 'dsh-vault')
            if (!me || !me.rev) return
            if (!ownRev) { ownRev = me.rev; return }
            if (me.rev === ownRev) return
            // 新版本出现：记下目标 rev 再重载，重载后本函数看到 applied===ownRev 就静止
            try { window.sessionStorage.setItem(KEY, me.rev) } catch (e) {}
            try { es.close() } catch (e) {}
            setTimeout(() => { try { window.location.reload() } catch (e) {} }, 250)
          }
          es.addEventListener('message', onMessage)
          return () => { try { es.close() } catch (e) {} }
        }, 'dsh-vault: self-reload')

        // 让宿主的装饰器认出 @资料/xxx，把它变成一个内容可整体删除的文本实体。
        // 机制见 dsh-client-ui-conversation 的 text-ref.ts / decorations.ts：
        //   PATH_TOKEN_RE 抓 @ 后的整段非空白，PATH_LIKE_RE 要求含 / 或 .，
        //   命中就由 registerLexicalTextEntity 包成 TextRefNode（isTextEntity=true）。
        // 我们只需保证 token 形态符合上面两条，不需要自己监听键盘。
        ctx.effect(() => {
          const service = ctx.inputTriggers
          if (!service || typeof service.registerSource !== 'function') return () => {}
          return service.registerSource({
            trigger: '@',
            name: 'dsh-vault',
            order: 60,
            showGroupTitle: false,
            // 不参与菜单候选：资料选择走我们自己的面板，这里只借它的实体机制
            candidates: async () => [],
            codec: {
              clipboardText: (ref) => String(ref || ''),
              serialize: async (ref) => String(ref || '')
            }
          })
        }, 'dsh-vault: @reference source')

        module.exports = { apply, inject, name }
        return module.exports
      }
      module.exports = { apply, inject, name }
      return module.exports
    }
  }

  window.__ModuleLoader__.load({ id: 'dsh-vault', factory: makeFactory() })
})()
