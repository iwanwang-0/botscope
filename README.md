# BotScope

BotScope 在授权的受控环境中评估浏览器自动化检测。它按样本 ID 对齐人工或自动化真值与检测记录，用于量化误报、漏报、覆盖率和延迟，并保留可复核的结果。这个版本用本地模拟样例验证评估方法。评估真实平台效果需要实际服务端检测记录。

## 运行

用浏览器直接打开 `index.html`。离线评估页载入标明「模拟数据」的固定样例。可导入本地 JSON、筛选误判和未判定样本，并下载包含全部样本的报告。刷新页面会重新载入模拟样例。顶部「交互采集」进入 `sampling.html`，同样支持直接打开。

如果浏览器限制 `file://`，从仓库根目录启动本地服务，再打开 [本地页面](http://127.0.0.1:3000)。

```sh
python3 -m http.server 3000 --bind 127.0.0.1
```

## 导入格式

使用 UTF-8 JSON。顶层必填 `schemaVersion: 1` 和 `samples` 数组，`detections` 可省略。

```json
{
  "schemaVersion": 1,
  "samples": [
    {
      "id": "SIM-001",
      "environmentId": "offline-lab-a",
      "truth": "automation",
      "sampledAt": "2026-01-01T09:00:00.000Z"
    }
  ],
  "detections": [
    {
      "sampleId": "SIM-001",
      "verdict": "automation",
      "action": "allow",
      "decidedAt": "2026-01-01T09:00:00.180Z"
    }
  ]
}
```

- 样本的四个字段均必填。`id` 和 `environmentId` 区分大小写，使用 1–64 个英文字母、数字或 `._-`，首字符为字母或数字。`truth` 取 `human` 或 `automation`。
- 每个 `id` 在整个数据集中唯一。检测记录的 `sampleId` 必须匹配现有样本，每个样本最多一条记录。`verdict` 取 `human`、`automation` 或 `uncertain`，`action` 取 `allow`、`challenge` 或 `block`。`verdict`、`action` 和 `decidedAt` 均可省略或设为 `null`。
- 时间采用带 `Z` 的 UTC，秒后可带三位毫秒。`decidedAt` 须大于或等于 `sampledAt`。重复 ID、未知字段、非法枚举、无效时间和找不到样本的检测记录会使整次导入失败，当前结果仍可查看。

## 指标与报告

| 指标 | 分子 / 分母 |
| --- | --- |
| 检测覆盖率 | 已明确判为人工或自动化的样本 / 全部样本 |
| 自动化检出率 | 判为自动化的自动化样本 / 已判定的自动化样本 |
| 漏报率 | 判为人工的自动化样本 / 已判定的自动化样本 |
| 人工误报率 | 判为自动化的人工样本 / 已判定的人工样本 |
| 平均检测延迟 | 可计算样本的延迟总和 / 可计算样本数 |

延迟取已判定且有检测时间的样本的 `decidedAt - sampledAt`，包括明确判为人工的样本。界面同时显示可计算数与已判定数。混淆矩阵分别统计不确定、缺失判定和无检测记录。这三类不进入准确性指标的分母。比率与平均延迟分母为零时显示「不可用」，报告中为 `null`。界面小数最多显示一位，报告保留原始数值和计数。

报告含 `reportVersion`、来源类别 `source`、规范化数据 `dataset`、指标和混淆矩阵 `summary`、逐样本结果和延迟 `outcomes`。样本筛选只影响显示。将报告的 `dataset` 对象保存为 JSON 可重新导入复核。浏览器仅在内存中处理所选数据，报告由用户主动下载。

内置样例有 3 条自动化、2 条人工样本。预期覆盖率 `4/5`，自动化检出率、漏报率、人工误报率均为 `1/2`，可计算的平均延迟为 `200 ms`（4 条）。

## 交互采集

1. [打开本地采集页](http://127.0.0.1:3000/sampling.html)，选择人工或自动化作为真值，并输入匿名环境标识。格式与评估数据一致。
2. 点击「开始采集」。本轮生成新的样本 ID 并锁定标注。然后在虚线框内移动鼠标、点击目标、滚动练习区，在练习框输入测试字符。
3. 点击「停止」，查看四类事件的计数、按相对时间分布的时间轴和逐条明细。时间轴上时间相近的同类事件可共用一个标记，明细和 JSON 仍保留每条事件。清空会立即停止并丢弃本轮，开始新一轮会替换上一轮。
4. 「导出交互样本」下载事件数据。「导出评估输入」生成 Task 01 可直接导入的 JSON。评估输入保留相同的样本 ID、环境、真值和采样时间，检测记录为空。结果为「无检测记录」，该样本不计入漏报或误报。

交互样本为 UTF-8 JSON，`kind` 为 `botscope-interaction-sample`，`schemaVersion` 为 `1`。`sample` 使用评估数据中的样本字段，`sampledAt` 是开始采集时的 UTC 时间。`durationMs` 和每条事件的 `atMs` 按采集开始后的单调时钟取整为毫秒。事件按时间排列，时间相同则保留收到的顺序。`counts` 汇总 `move`、`click`、`wheel`、`keyboard`。计数以浏览器送达页面的事件为准，浏览器可能合并快速的指针移动。

| `events[].type` | 除 `type`、`atMs` 外的字段 |
| --- | --- |
| `mouseMove` | `x`、`y` 为相对测试区左上角的 CSS 像素坐标。`dx`、`dy` 为相对上次区内移动的位移，首次进入或离开后重新进入时为 `null`。 |
| `click` | `x`、`y` 为鼠标点击的区域相对坐标。 |
| `wheel` | `x`、`y` 为区域相对坐标。`deltaX`、`deltaY` 为浏览器提供的滚动量，`deltaUnit` 为 `css-px`、`line` 或 `page`。 |
| `keyDown`、`keyUp` | 仅记录在练习框收到的按下和释放时间，长按可产生多次按下事件。 |
| `textInput` | `intervalMs` 为距本轮上次练习框输入变化的时间，首次为 `null`。以上三类键盘和输入事件合计为 `keyboard`。 |

仅在主动开始后采集测试区内的鼠标、滚轮事件，以及专用练习框的键盘和输入时序。练习框禁止粘贴和拖放，脚本不读取剪贴板、按键值、键码或文本。事件仅存于当前页面内存，停止或清空会擦除练习文字，刷新会丢失样本。下载由用户主动触发，页面无外发和第三方脚本。请使用合成测试字符与匿名标识。

## 测试

```sh
node --test tests/evaluation.test.cjs
```

测试需要 Node.js 18 或更新版。浏览器冒烟另需可解析的 Playwright 和 Chromium。启动上面的本地服务后执行以下命令。没有设置 `BOTSCOPE_URL` 时，脚本检查直接打开的本地文件。

```sh
BOTSCOPE_URL=http://127.0.0.1:3000/ CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node tests/browser-smoke.cjs
```

采集逻辑与本地 HTTP 冒烟可单独运行。自动化冒烟使用自动化标签和合成字符，仅核对行为边界与格式。真人采样需在本地测试页由实验者主动执行并标注。

```sh
node --test tests/interaction-sample.test.cjs
BOTSCOPE_URL=http://127.0.0.1:3000/ CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node tests/sampling-smoke.cjs
```

## 项目约定

- 页面用原生 HTML、CSS 和 JavaScript。`evaluation.js` 管理评估契约与计算，`interaction-sample.js` 管理单轮采集状态与事件格式。页面无需构建、外部资源或运行时依赖。
- 只使用合成或脱敏数据。样本与环境 ID 使用匿名标识，数据契约只接收上面列出的字段。原始交互内容、账号、浏览器 Profile、密钥和站点访问不属于本工具的数据范围。
- 检测判定和处置分别记录。样本无检测记录、检测记录缺失判定和检测器明确返回不确定都各有定义。操作完成或放行不能说明样本未检出。
- 本阶段范围为单数据集离线评估与专用本地测试页的交互采集。项目范围限于授权的受控环境，不包含生产集成、真实平台联网测试、检测规避、行为仿真、跨站采集、模型训练或跨版本回归。
