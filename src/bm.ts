// bm.md v0.4.0 的渲染参数白名单。主题 ID 同时用于兼容旧配置、选择器和预览。
export const bmDefaults = {
  url: 'https://bm.md/api', platform: 'html', enableLint: false, enableFootnoteLinks: true,
  footnoteLabel: 'Footnotes', openLinksInNewWindow: true, referenceTitle: 'References',
  markdownStyle: 'kami', codeTheme: 'kimbie-light', customCss: '', breaks: false,
  mermaidTheme: '', infographicTheme: 'default', infographicPalette: 'antv',
};
export type BmSettings = typeof bmDefaults;

// 顺序对应两张官方渲染截图：文章每行 4 款，代码每行 2 款。
export const papers: Record<string, string> = {
  kami: 'Kami', bauhaus: 'Bauhaus',
  blueprint: 'Blueprint', botanical: 'Botanical',
  newsprint: 'Newsprint', retro: 'Retro',
  sketch: 'Sketch', terminal: 'Terminal',
  'forest-review': 'Forest Review', 'navy-vellum': 'Navy Vellum',
  'rose-nocturne': 'Rose Nocturne', 'solar-catalog': 'Solar Catalog',
  'triad-paper': 'Triad Paper', 'field-tablet': 'Field Tablet',
  'public-square': 'Public Square', 'pixel-orbit': 'Pixel Orbit',
};

export const highlights: Record<string, string> = {
  'kimbie-light': 'Kimbie Light', 'kimbie-dark': 'Kimbie Dark',
  'catppuccin-latte': 'Catppuccin Latte', 'catppuccin-frappe': 'Catppuccin Frappé',
  'catppuccin-macchiato': 'Catppuccin Macchiato', 'catppuccin-mocha': 'Catppuccin Mocha',
  'panda-syntax-light': 'Panda Syntax Light', 'panda-syntax-dark': 'Panda Syntax Dark',
  'paraiso-light': 'Paraiso Light', 'paraiso-dark': 'Paraiso Dark',
  'rose-pine-dawn': 'Rosé Pine Dawn', 'rose-pine': 'Rosé Pine',
  'tokyo-night-light': 'Tokyo Night Light', 'tokyo-night-dark': 'Tokyo Night Dark',
};
