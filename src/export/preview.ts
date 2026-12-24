import type { BmSettings } from '../bm.ts';
import { typeset } from './deliver.ts';

// 预览入口不接受笔记、附件或整份配置。图片只传文件名，显示时换成本地插图。
export function renderSample(bm: BmSettings, en: boolean, signal: AbortSignal) {
  const t = (zh: string, english: string) => en ? english : zh;
  const [egret, tern, plover] = en ? ['Egret', 'Tern', 'Plover'] : ['白鹭', '燕鸥', '沙鸻'];
  // 官方手绘图的默认字体会让整篇样文丢失内联样式，仅让示例图的文字继承字体。
  const chartFont = bm.infographicTheme === 'hand-drawn' ? '\ntheme\n  base\n    text\n      font-family inherit' : '';
  const markdown = `# ${t('海岸观鸟笔记', 'Birds by the shore')}

${t('清晨六点，**潮水**刚退。', 'At six, the **tide** receded.')}
${t('礁石旁，白鹭在觅食。', 'Egrets fed by the rocks.')}[^1]

> ${t('先看水线，再看鸟的脚印。', 'Follow the waterline, then the tracks.')}

\`\`\`ts
const bird = "Egret";
const counts = [8, 5, 3];
\`\`\`

![${t('退潮后的浅滩', 'The flats at low tide')}](shore.svg)

## ${t('三种水鸟', 'Three shorebirds')}

- ${t('沿木栈道慢走，避开鸟群。', 'Stay on the boardwalk.')}
- ${t('对照[图鉴](https://example.org/guide)辨认羽色。', 'Check the [field guide](https://example.org/guide).')}

| ${t('鸟种', 'Species')} | ${t('数量', 'Count')} |
| --- | ---: |
| ${egret} | 8 |
| ${tern} | 5 |
| ${plover} | 3 |

$$8 + 5 + 3 = 16$$

### ${t('潮位与活动', 'Tide and activity')}

\`\`\`mermaid
flowchart LR
A[${t('退潮', 'Low tide')}] --> B[${t('觅食', 'Feeding')}]
\`\`\`

\`\`\`infographic
infographic list-row-simple-horizontal-arrow
data
  lists
    - label ${egret}
      desc 8
    - label ${tern}
      desc 5
    - label ${plover}
      desc 3${chartFont}
\`\`\`

[^1]: ${t('观察时间为早上六点到七点。', 'Observations from 6 to 7 a.m.')}`;
  return typeset(markdown, bm, () => signal.throwIfAborted(), signal);
}
