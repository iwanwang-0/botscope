# BotScope

BotScope 在授权的受控环境中评估浏览器自动化检测。它按样本 ID 对齐人工或自动化真值与检测记录，用于量化误报、漏报、覆盖率和延迟，并保留可复核的结果。这个版本用本地模拟样例验证评估方法。评估真实平台效果需要实际服务端检测记录。

## 快速启动

从仓库根目录启动静态服务。页面也支持直接打开对应的 HTML 文件，受管浏览器限制 `file://` 时使用下面的回环地址。

```sh
python3 -m http.server 3000 --bind 127.0.0.1
```

- **本地检测**。保留默认「未标注」，点击「开始采集」，在专用区域操作后停止。可查看风险依据、下载报告并在同页复核。[打开交互采集](http://127.0.0.1:3000/sampling.html)
- **离线评估**。查看固定模拟样例、导入标准 JSON、批量关联真值与判定，或导出报告。[打开离线评估](http://127.0.0.1:3000/index.html)
- **版本对比**。导入同批样本的两版评估输入，查看判定变化、共同样本指标和一致性。[打开版本对比](http://127.0.0.1:3000/regression.html)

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

## 批量关联样本

1. 在离线评估页打开「批量关联」。使用「选择多个样本 JSON」一次提交这批样本文件，可混合使用交互采集页的原始交互导出和只有真值的评估输入。后者的 `detections` 必须为空或省略。重新选择会替换该批样本文件。
2. 可选一份独立的检测日志。日志使用下例的 `schemaVersion: 1` 和 `detections`，记录字段、判定、处置和时间格式与上面的评估输入一致。暂时没有日志时直接预览。
3. 点击「生成预览」，核对样本、已匹配记录、无记录样本及孤立记录。匹配严格使用区分大小写的 `sampleId` 和样本 `id`，与记录顺序无关。已匹配可能包含缺失判定或不确定判定，只有明确判定才计入覆盖率分子。重复或孤立 ID、非法格式或时间会阻止确认。修正后重新选择文件和预览，数组索引从 `0` 开始。
4. 确认后，使用「导出评估输入」下载标准评估 JSON，可用原来的「导入 JSON」回读。「导出报告」同时包含评估输入与计算结果。取消或出现输入错误时，原评估仍可查看。

```json
{
  "schemaVersion": 1,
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

点击「载入批量模拟样例」可重复体验两种样本导出格式和一份乱序日志。生成预览后应看到 5 条样本、4 条匹配、1 条无检测记录、0 条孤立记录。确认后的覆盖率为 `4/5`，自动化检出率、漏报率和人工误报率均为 `1/2`。

批量关联检查原始交互文件的封装和样本元数据，事件明细不参与校验或判定。此流程只保留通过校验的样本元数据和检测记录用于评估，不会将原始交互事件写入评估输入、报告或错误提示。文件仅在本地页面内存中处理。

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

## 同批样本的离线版本对比

1. 打开「版本对比」，分别导入基线版和候选版的标准评估 JSON（含 `schemaVersion: 1`）或单版报告（含 `reportVersion: 1` 和 `dataset`）。可填写供导出时辨认的版本名称。点击「载入模拟对照」可直接体验。
2. 两个文件都通过校验后会自动生成结果。对比要求完整的样本 ID 集合一致，并逐 ID 核对真值、环境和采样时间。时间比较 UTC 毫秒值，省略毫秒与 `.000Z` 等价。日志和样本的顺序不影响关联。一方没有检测记录属于有效的覆盖变化。
3. 在指标区选择全部环境或指定环境。两版分别从评估输入重新计算，沿用单版分母与延迟规则。差值为候选减基线，比例差用百分点，平均延迟差用毫秒。任一侧分母为零时，对应该指标的值或差值为「不可用」。延迟下方的数量为可计算延迟的样本数 / 已明确判定的样本数。
4. 「判定一致性」适用于同版重复实验或两版对比。第一项为双方均明确判定的样本数 / 当前环境范围的全部样本数。第二项为判定相同的样本数 / 双方均明确判定的样本数。一致的判定仍可能与真值不符。共同样本指标只看双方均明确判定的样本。两版的自动化检出率都以其中真值为自动化的样本数为分母，人工误报率都以其中真值为人工的样本数为分母。分母为零显示「不可用」，报告中为 `null`。处置变化不计入判定一致性。
5. 在逐样本明细可筛选「双方均有明确判定」来复核进入共同指标的样本，也可按修复、退化、覆盖变化或处置变化筛选。「有变化」包含判定状态、处置或可计算延迟的变化。两版均明确判定时，错误变正确为修复，正确变错误为退化。新增明确判定、失去明确判定和双方均未判定各自计数。无记录、缺失判定与不确定状态分别展示。
6. 点击「导出对比 JSON」。报告以 `reportVersion: 1` 标明格式，`direction: "candidate-minus-baseline"` 标明方向，`scope` 标明所选环境和样本数。`versions` 含两侧标签、当前范围的标准评估输入及重算汇总，`deltas` 和 `transitions` 记录差值与逐样本结果。新增的 `decisionConsistency` 包含共同样本 ID、覆盖与一致率、两版的共同样本指标和差值。逐样本筛选只影响页面显示。可把 `versions.baseline.dataset` 和 `versions.candidate.dataset` 分别保存为文件来复核同一范围。

合成对照的覆盖率均为 `4/5`，人工误报率均为 `1/2`，自动化检出率从 `1/2` 到 `2/2`，平均检测延迟从 `250 ms` 到 `270 ms`。A1 仅处置变化，A2 失去明确判定，A3 新增明确判定，H1 修复，H2 退化。报告中的缓存汇总不会参与计算，导出只包含标准评估字段和对比结果，文件仅在当前页面内存中处理。

同一对照中，双方均明确判定的只有 A1、H1 和 H2（`3/5`），其中判定一致的只有 A1（`1/3`）。在这批共同样本上，两版的自动化检出率均为 `1/1`，人工误报率均为 `1/2`，两项差值都是 `0` 个百分点。

## 交互采集

以下为已掌握独立真值时的标注采样流程。尚无真值时可直接使用下方的「本地检测与报告复核」。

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

### 本地浏览器环境检查

在「交互采集」页点击「检查浏览器环境」，读取当前页面的标准属性 `navigator.webdriver`。`true` 对应「有自动化声明」(`declared`)，`false` 对应「未观察到自动化声明」(`notObserved`)。属性缺失、类型不符或读取异常时显示「自动化声明不可用」(`unavailable`)。这个读数只描述浏览器声明。未观察到声明或读取不可用时，操作者身份仍然未知。

检查无需填写真值、环境标识或开始采集。独立检查只显示结果，随后开始采集会清除它。若需与样本关联，请在本轮开始后或停止后主动检查。停止后可单独下载 `*-environment.json`，字段仅有 `schemaVersion: 1`、`kind: "botscope-environment-evidence"`、`sampleId` 和 `webdriver` 状态。交互样本和评估输入保持各自的原格式，可照常用于批量关联。结果仅保存在页面内存中，重新检查会替换当前结果，「清除环境结果」、清空采集或开始新一轮均可清除。

### 交互行为摘要

停止采集后，可查看本轮各类有效事件数与描述统计。鼠标路径为同一段内相邻有效坐标的欧氏距离之和，单位为 CSS 像素。离开重进或位移无法核实时另起一段。滚轮分别汇总 CSS 像素、行、页的有符号水平和垂直滚动量，方向相反时可相抵。另列向上、向下的事件数，便于识别有滚动但净值为零的情况。

点击间隔与输入变化间隔以毫秒显示有效数、最短、平均和最长。首次事件没有间隔，同一时间戳产生的 `0 ms` 是有效值。输入间隔还须与相邻输入时间差一致。键盘按下和释放分别计数。异常事件、无法验证的位移和输入间隔会在数据质量中列出。只有一个位置的路径和缺少有效间隔的统计显示「不可用」，导出用 `null`，与真实零值区分。

「导出行为摘要」下载独立的 `*-analysis.json`，以 `schemaVersion: 1`、`kind: "botscope-interaction-analysis"` 和 `sampleId` 关联本轮。`summary` 可由原始交互文件的 `events` 经 `InteractionAnalysis.summarize(events)` 复算，分析仅读取所需事件字段。交互样本和评估输入仍可按原格式批量导入。开始新一轮或清空会移除当前摘要。

### 本轮自动化风险评估

在本地「交互采集」完成并停止一轮采集后，可主动点击「执行风险评估」。结果显示本轮判定、分值、环境读数、点击和输入节奏及数据质量。更新或清除环境证据、开始新一轮或清空采集都会移除上一结果，之后可按当前证据重新执行。

新采样使用 `local-risk-v2`。它保留原有浏览器声明和间隔检查，也可根据同一轮内相互印证的鼠标和键盘行为提示风险。新报告的 `evidence.behavior` 只增加六个计数。

- `moves`、`jumps` 统计同段内非零位移和其中的大幅单步位移。离开再进入测试区时重新分段。
- `presses`、`briefPresses` 统计可配对的按键和其中的极短按键。只统计一次按下、一次输入变化、一次释放的序列，忽略重叠或重复按下的序列。报告不保存键值、练习文本、单次按键时长或坐标。
- `wheelUp`、`wheelDown` 分别统计垂直方向。滚动用于解释样本，不参与分值。

未观察到浏览器声明时，单独出现大幅位移或极短按键不足以判断自动化。两类证据都充分且质量与时序检查通过时，行为规则给出 40 分的风险提示。分值用于说明证据权重，不能按概率解释。事件合并、计时精度、输入法和辅助工具都可能影响统计，仍需用独立标注样本评估误报和覆盖率。

历史报告按原版本复算。`local-risk-v1` 只读取自动化声明状态、点击和输入的间隔统计与质量计数。它区分尚未检查、不可用、未观察到声明和有声明。声明与足量的有效间隔共同支持风险提示，集中的节奏可增加启发式分值。两种节奏线索不一致、证据不足或质量异常时保留不确定和不可用分值。无声明但两类节奏线索均集中时，可显示行为证据分值，综合判定仍为不确定。分值范围为 `0–100`，未经概率校准。操作者身份与真实平台检测效果须独立验证。

可按同一版本用已有导出的环境证据和行为摘要离线复算。`webdriver` 取本轮的环境证据。独立检查和未检查的轮次使用 `unchecked`。输入只从已关联本轮的两种文件选取以下字段。

```js
LocalRiskAssessment.assessRisk({
  webdriver,
  clickIntervals: summary.click.intervals,
  inputIntervals: summary.keyboard.inputIntervals,
  quality: summary.quality,
  ...(summary.behavior ? { behavior: summary.behavior } : {}),
});
```

浏览器由页面加载 `local-risk-assessment.js`，Node.js 可通过 `require("./local-risk-assessment.js")` 使用同一函数。当前结果在页面内存中查看，交互、环境和评估输入仍按已有契约导出。

### 本地检测与报告复核

1. 在「交互采集」保留默认「未标注」并点击「开始采集」。留空的环境标识使用 `local-lab`。页面读取 `navigator.webdriver`，在专用测试区记录交互，点击「停止」后用本轮统计自动评估。证据变化后可重新执行。清空或开始新一轮会移除检测和复核结果。
2. 「导出检测报告」下载 `*-detection.json`。报告类型为 `botscope-detection-report`，使用 `schemaVersion: 1` 和 `ruleVersion: "local-risk-v2"`。其中 `sample` 只保留 ID、环境标识和采样时间，`assessedAt` 是执行评估的实际时间。证据只含浏览器声明、间隔统计、行为与质量计数，附有可复算结果。分值未经概率校准，操作者身份仍需独立验证。
3. 点击「读取检测报告」选择本地 JSON。复核会验证版本和字段，再从证据重算。旧版缺少行为计数，不能只改版本号升级。缓存结果不一致时以复算为准，采集来源与证据真实性仍需独立核实。读取、计算和下载均在本地浏览器进行。
4. 复核后填写「独立真值（报告复核）」才可导出评估文件。标注只写入转换后的评估输入，报告的证据、分值、样本 ID 和时间保持原样。「导出标注评估」可供单版评估和版本对比使用，「导出批量真值」和「导出批量判定」分别用于批量关联的真值和检测日志入口。

转换时把「有自动化风险迹象」写作 `automation`，把「不确定」写作 `uncertain`。后者保留待定状态，不计为漏报。评估输入的 `action` 与 `decidedAt` 留为 `null`。报告的评估时间用于记录用户何时执行规则，从采样开始到此时间的差包含交互与等待时间，不能作为检测延迟。旧的已标注交互文件和评估输入继续使用原契约。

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

本地环境检查的单测使用模拟属性值和异常。Chromium 冒烟使用未修改声明值的正常自动化会话，验证真实读数和样本关联的隔离。

```sh
node --test tests/browser-environment.test.cjs
BOTSCOPE_URL=http://127.0.0.1:3000/ CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node tests/environment-smoke.cjs
```

行为摘要的定向测试覆盖手算值、缺失和异常数据。Chromium 冒烟验证显示、清空与新一轮隔离、摘要复算和原导出兼容。

```sh
node --test tests/interaction-analysis.test.cjs
BOTSCOPE_URL=http://127.0.0.1:3000/ CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node tests/analysis-smoke.cjs
```

风险单测使用合成证据。Chromium 冒烟使用正常自动化会话的真实声明和本地合成交互，验证计算、复算以及更新证据和清空后的隔离。

```sh
node --test tests/local-risk-assessment.test.cjs
BOTSCOPE_URL=http://127.0.0.1:3000/ CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node tests/risk-smoke.cjs
```

检测报告测试覆盖读回复算、独立标注和异常契约。浏览器测试在本地 Chromium 使用真实声明与合成交互验证下载和三个评估入口。

```sh
node --test tests/detection-report.test.cjs tests/behavior-evidence.test.cjs
BOTSCOPE_URL=http://127.0.0.1:3000/ CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node tests/detection-report-smoke.cjs
```

批量关联逻辑和本地 HTTP 冒烟使用合成样本与日志。

```sh
node --test tests/batch-matching.test.cjs
BOTSCOPE_URL=http://127.0.0.1:3000/ CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node tests/batch-smoke.cjs
```

版本对比测试使用两份可手算的合成评估输入。

```sh
node --test tests/regression.test.cjs
BOTSCOPE_URL=http://127.0.0.1:3000/ CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node tests/regression-smoke.cjs
```

### 离线端到端验收

从仓库根目录以回环地址启动静态服务，再在另一个终端运行测试。依赖为 Python 3、Node.js 18 或更新版、可解析的 Playwright 和 Chromium。`CHROMIUM_EXECUTABLE_PATH` 可指向系统 Chromium，省略时使用 Playwright 安装的 Chromium。

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

```sh
(
  set -e
  export BOTSCOPE_URL=http://127.0.0.1:4173/
  export CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium
  node tests/detection-report-smoke.cjs
  for check in offline-e2e environment-smoke analysis-smoke risk-smoke detection-comparison-smoke; do
    node "tests/$check.cjs"
  done
)
```

- `detection-report-smoke` 从无标注采集验证自动判定、脱敏下载、回读复算、后加真值以及单版、批量和版本对比。它还验证报告缓存被修改时的复算、无充分证据时的待定判定，以及清空后移除检测和复核结果。
- `offline-e2e` 将浏览器实际下载的已标注样本与四条固定真值及两份合成日志关联。两版输入回读并完成对比。手算预期为覆盖率均 `4/5`，检出率 `1/2 → 2/2`，漏报率与人工误报率均为 `1/2 → 0/2`，平均延迟 `250 → 265 ms`。共同判定 `3/5`，一致 `2/3`。
- `environment-smoke`、`analysis-smoke` 和 `risk-smoke` 核对原有标注采集入口的声明读取、行为摘要、风险评估和多轮隔离。
- `detection-comparison-smoke` 通过报告契约把固定合成证据转换成两版评估输入，在浏览器中对比不同判定。覆盖率为 `3/5 → 2/5`。共同判定 `1/5`，一致 `1/1`，新增明确判定 1 条、失去明确判定 2 条、双方均不确定 1 条。漏报率均为 `0/2`。候选版少了唯一明确判定的人工样本，候选人工误报率和差值均不可用。转换后的处置和检测延迟留空。

验收中，`navigator.webdriver=true` 来自普通 Chromium 自动化会话的真实读数，练习操作、真值和日志使用合成数据。测试校验样本 ID、采样时间和字段隔离，并限制浏览器请求范围为本地静态资源。两版规则分值均未经概率校准，合成样例指标不能外推为真实检出率。复算校验报告内证据与结果的一致性，证据来源真实性、真人采样、其他浏览器及真实平台效果仍须独立验证。

## 项目约定

- 页面用原生 HTML、CSS 和 JavaScript。`evaluation.js` 管理评估契约与计算，`interaction-sample.js` 管理单轮采集状态与事件格式。页面无需构建、外部资源或运行时依赖。
- 只使用合成或脱敏数据。样本与环境 ID 使用匿名标识，数据契约只接收上面列出的字段。原始交互内容、账号、浏览器 Profile、密钥和站点访问不属于本工具的数据范围。
- 检测判定和处置分别记录。样本无检测记录、检测记录缺失判定和检测器明确返回不确定都各有定义。操作完成或放行不能说明样本未检出。
- 项目在授权的受控环境中支持离线评估、专用本地测试页的交互采集、批量样本关联与同批样本的跨版本对比。生产集成、真实平台联网测试、检测规避、行为仿真、跨站采集与模型训练超出范围。
