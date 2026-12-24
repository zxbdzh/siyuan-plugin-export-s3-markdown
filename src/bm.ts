// bm.md v0.4.0 的渲染参数白名单。主题 ID 同时用于兼容旧配置、选择器和本地示意图。
export const bmDefaults = {
  url: 'https://bm.md/api', platform: 'html', enableLint: false, enableFootnoteLinks: true,
  footnoteLabel: 'Footnotes', openLinksInNewWindow: true, referenceTitle: 'References',
  markdownStyle: 'kami', codeTheme: 'kimbie-light', customCss: '', breaks: false,
  mermaidTheme: '', infographicTheme: 'default', infographicPalette: 'antv',
};
export type BmSettings = typeof bmDefaults;

// 只取各款的代表色和标题特征，缩略图与本地样文共用，不加载外部样式表。
type Paper = [name: string, page: string, text: string, accent: string, title: string];
export const papers: Record<string, Paper> = {
  kami: ['Kami', '#f5f4ed', '#141413', '#1b365d', 'border-left:3px solid #1b365d;padding-left:.4em;font-family:serif'],
  bauhaus: ['Bauhaus', '#f0f0f0', '#121212', '#1040c0', 'background:#1040c0;color:white;border-left:.4em solid #d02020;border-right:.4em solid #f0c020;padding:.18em'],
  blueprint: ['Blueprint', '#f5f4f3', '#474c55', '#1348dc', 'text-align:center;color:#1348dc;border-bottom:1px solid #ced1d6;font-family:serif'],
  botanical: ['Botanical', '#f7f5f0', '#2a2520', '#2e5d4e', 'text-align:center;color:#2e5d4e;border-bottom:2px solid;font-family:serif'],
  newsprint: ['Newsprint', '#f9f9f7', '#333333', '#111111', 'text-align:center;border-bottom:3px double;font-family:serif'],
  retro: ['Retro', '#c0c0c0', '#000000', '#000080', 'color:white;background:navy;border:2px outset;padding:0 .25em'],
  sketch: ['Sketch', '#fdfbf7', '#2d2d2d', '#c93030', 'color:#c93030;border-bottom:2px dashed;font-family:cursive'],
  terminal: ['Terminal', '#0a0a0a', '#33ff00', '#00ffff', 'border-bottom:2px solid;font-family:monospace'],
  'forest-review': ['Forest Review', '#efe7d4', '#1a1a17', '#954458', 'color:#20331d;border-left:4px solid;padding-left:.4em;font-family:serif'],
  'navy-vellum': ['Navy Vellum', '#2a3870', '#e8d85c', '#8fc9c9', 'color:#f5e168;border-bottom:1px solid #e8d85c55'],
  'rose-nocturne': ['Rose Nocturne', '#0e0a0d', '#f1e7ec', '#ed3d8c', 'color:#ed3d8c;border-bottom:2px solid'],
  'solar-catalog': ['Solar Catalog', '#e9e5db', '#1b2566', '#1b2566', 'border-bottom:1px solid'],
  'triad-paper': ['Triad Paper', '#f2b6c6', '#7a1f35', '#7a1f35', 'background:#f2d86a;color:#43101c;padding:.15em'],
  'field-tablet': ['Field Tablet', '#f4efe0', '#0a0a0a', '#8a3d1c', 'border-left:.35em solid #8a3d1c;border-bottom:3px solid;padding-left:.3em'],
  'public-square': ['Public Square', '#f5eedc', '#17171f', '#2323c9', 'color:#14149c;border-bottom:.28em solid #17171f'],
  'pixel-orbit': ['Pixel Orbit', '#0a0e1c', '#ccd3f0', '#ff4fa3', 'color:#5edcf4;border-bottom:3px solid;font-family:monospace'],
};

type Highlight = [name: string, background: string, text: string, keyword: string, literal: string];
export const highlights: Record<string, Highlight> = {
  'kimbie-light': ['Kimbie Light', '#fbebd4', '#84613d', '#98676a', '#889b4a'],
  'kimbie-dark': ['Kimbie Dark', '#221a0f', '#d3af86', '#98676a', '#889b4a'],
  'catppuccin-latte': ['Catppuccin Latte', '#eff1f5', '#4c4f69', '#8839ef', '#40a02b'],
  'catppuccin-frappe': ['Catppuccin Frappé', '#303446', '#c6d0f5', '#ca9ee6', '#a6d189'],
  'catppuccin-macchiato': ['Catppuccin Macchiato', '#24273a', '#cad3f5', '#c6a0f6', '#a6da95'],
  'catppuccin-mocha': ['Catppuccin Mocha', '#1e1e2e', '#cdd6f4', '#cba6f7', '#a6e3a1'],
  'panda-syntax-light': ['Panda Syntax Light', '#e6e6e6', '#2a2c2d', '#d92792', '#0d7d6c'],
  'panda-syntax-dark': ['Panda Syntax Dark', '#2a2c2d', '#e6e6e6', '#ff75b5', '#19f9d8'],
  'paraiso-light': ['Paraiso Light', '#e7e9db', '#4f424c', '#815ba4', '#48b685'],
  'paraiso-dark': ['Paraiso Dark', '#2f1e2e', '#a39e9b', '#815ba4', '#48b685'],
  'rose-pine-dawn': ['Rosé Pine Dawn', '#faf4ed', '#575279', '#907aa9', '#286983'],
  'rose-pine': ['Rosé Pine', '#191724', '#6e6a86', '#c4a7e7', '#31748f'],
  'tokyo-night-light': ['Tokyo Night Light', '#d5d6db', '#565a6e', '#5a4a78', '#485e30'],
  'tokyo-night-dark': ['Tokyo Night Dark', '#1a1b26', '#9aa5ce', '#bb9af7', '#9ece6a'],
};
