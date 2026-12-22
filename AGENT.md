# Agent Guide — 项目任务与临时事项管理工具

## 项目简介

轻量级静态网页工具，管理项目待办任务、临时事项与交付件更新，支持智能延期计算（考虑工作日/节假日/调休）、文档附件本地归档、OCR 识别、任务版本管理、延期热力图、周期汇报、数据导入导出与 GitHub 多设备同步。

## 技术栈

- 纯 HTML/CSS/JavaScript（单文件主体，无构建步骤）
- File System Access API（附件本地存档）
- 本地可选资源：`ocr-assets.js`（Tesseract 离线 OCR 资源）、`xlsx.full.min.js`（SheetJS，本地 Excel 解析）
- 节假日数据：本地 fallback + 从 jsDelivr（holiday-cn）动态加载，按年整年替换
- 离线优先：不依赖任何远程脚本即可完整运行（OCR / Excel 库已本地化）

## 文件结构

```
TaskManager/
├── index.html          # 主应用（HTML + CSS + JS 全部内联）
├── ocr-assets.js       # OCR 离线资源包（按需加载）
├── xlsx.full.min.js    # SheetJS 本地库（解析 .xlsx 批量导入）
├── backup/             # 历史版本备份（如 index-20261222.html）
├── DESIGN.md           # 技术方案文档（详细架构设计）
├── README.md           # 项目说明文档（用户向）
├── AGENT.md            # 本文件（Agent 修改参考）
├── sample-data.json    # 完整示例数据
├── sample-tasks.csv    # CSV 批量导入示例
└── sample-tasks.json   # JSON 批量导入示例
```

## 核心架构

### 五个标签页（`TAB_NAMES = ['tasks','delays','heatmap','review','data']`）

| Tab | 功能 |
|-----|------|
| 任务管理（tasks） | 新建/编辑/删除任务，按项目分组，搜索筛选，批量导入，批量补录，版本管理（R0/R1…） |
| 延期记录（delays） | 临时事项（含预期事件 + OCR）与交付件更新统一列表，影响任务、延期来源追溯 |
| 趋势图（heatmap） | 月视图/年视图延期热力图，按天查看延期来源明细 |
| 汇总（review） | 统计卡片、周期汇报（可复制 Markdown）、任务延期影响查看 |
| 数据管理（data） | 导出/导入 JSON、附件存档路径、节假日更新、GitHub 同步、危险操作（清空数据） |

### 关键模块

| 模块 | 主要函数 | 说明 |
|------|---------|------|
| 数据层 | `loadData()`, `saveData()`, `genId()`, `normalizeDate()` | localStorage CRUD；解析失败保留损坏原文到 `-corrupt-backup`；saveData 失败回滚快照 |
| 安全转义 | `esc()`, `escAttr()`, `jsArg()` | 所有用户字段进 innerHTML 必须 `esc()`；内联事件里传字符串参数必须用 `jsArg()` |
| 节假日 | `loadHolidaysFromAPI()`, `isWorkingDay()`, `addWorkingDays()` | 按年整体替换官方数据；启动时 `recalcAllTasksOnLoad()` 统一重算 |
| 延期计算 | `hoursToWorkingDaysOffset()`, `recalcTaskEndDate()` | 分段计算，计划调整归零；实际顺延或新版本推后完成时间才判「已延期」 |
| 任务管理 | `showTaskForm()`, `saveTask()`, `renderTasks()`, `deleteTask()` | CRUD + 按项目分组渲染；删除时级联清理下游记录 |
| 任务版本 | `showVersionForm()`, `saveTaskVersion()`, `showTaskVersions()`, `nextVersionLabel()` | 版本历史 R0/R1…，支持编辑/删除版本、重建预期临时事项 |
| 临时事项 | `showTempForm()`, `saveTempItem()`, `deleteTempItem()`, `recalcTaskEndDate()` | 含附件写入磁盘、预期事件（planned/done）、防重复提交 |
| 交付件更新 | `showDeliveryForm()`, `saveDeliveryItem()`, `renderDeliveryItems()` | 双口径：阻塞（block，顺延任务）/ 处理占用（process，占用工作日） |
| OCR | `ocrImageToText()`, `normalizeOcrText()`, `runMeetingOcr()` | 会议纪要截图识别，依赖 `ocr-assets.js`（本地） |
| 附件管理 | `setArchivePath()`, `saveAttachmentsToDisk()`, `deleteAttachmentFile()`, `getUniqueFileName()` | File System Access API，重名自动重命名，IndexedDB 持久化 handle |
| 周期汇报 | `showReportModal()`, `renderReview()` | 按日期范围统计完成/新增/暂停启动/未完成，可复制 Markdown |
| 趋势热力图 | `renderHeatmap()`, `showHeatmapDayDetail()` | 月/年视图，容量按工作日分摊 |
| 数据导入 | `exportData()`, `importData()`, `showBatchImport()`, `parseCsvImport()`, `parseCsvWithDelim()` | JSON 覆盖/合并（弹窗选择）；CSV 引号状态机解析；支持 CSV/粘贴/xlsx |
| 数据导出安全 | `copyTaskAsCsv()` | CSV 公式注入防护（`= + - @` 前缀加 `'`） |
| 筛选器 | `initDropdown()`, `toggleDropdownItem()` | Excel 风格下拉多选 |
| GitHub 同步 | `ghSaveConfig()`, `ghLoadConfig()`, `ghUpload()`, `ghPull()`, `ghDiff()`, `ghForceUpload()` | 冲突保护（409）、拉取前本地脏数据警告；令牌勾选「记住令牌」长期存 `localStorage` |
| 撤回 | `undoLastAction()`, `saveData()` 内快照，`showUndoToast()` | 会话内最多 30 步，磁盘附件删除不可撤回 |

## 数据模型

```javascript
data = {
  tasks: [{
    id, projectName, projectTitle, taskName,
    startDate, plannedEndDate, adjustedEndDate, currentEndDate,
    status,            // "未开始"|"进行中"|"已完成"|"已延期"
    planned: bool,     // 是否计划编制（与「计划外」相对，由版本决定）
    unplanned: bool,   // 计划外任务
    currentVersion,    // "R0"|"R1"...
    versions: [{
      version, reason, trigger, date, plannedEndDate, unplanned,
      previousEndDate,      // 建版前的完成时间基线，用于判断是否推后并标「已延期」
      attachmentItemId,     // 升版证明附件挂在对应预期临时事项上时的 ID
      attachmentHost,       // 未勾选计划外时升版附件的目录宿主 {id, date}
      attachments: []
    }],
    delayRecords: [{   // 延期记录
      id, createdAt, delayHours, type,
      // type: "adjust"(计划调整) | "version"(新版本) | "delivery"(交付件) | "status" | "complete"
      // version 记录额外带 previousEndDate（上一版完成时间），用于判断是否推后并标「已延期」
      adjustToDate, previousEndDate, newEndDate, causedByTempItemId, causedByDeliveryId, reason
    }],
    pauseRecords: [{ id, createdAt, action, reason }],  // 暂停/启动，暂停期间不记延期
    completedAt, createdAt, updatedAt, attachments: []
  }],
  tempItems: [{
    id, date, durationValue, durationUnit,  // "h"|"d"
    description, status,                   // "planned"(预期事件) | "done"(已发生)
    impactType,                            // "all"|"specific"
    affectedTaskIds: [], sourceTaskId,
    attachments: [{ name, size, type }]
  }],
  deliveryItems: [{
    id, description, status, // "planned"|"done"
    blockImpactType, blockAffectedTaskIds: [],     // 阻塞口径：顺延任务完成日期
    processImpactType, processAffectedTaskIds: [], // 处理口径：占用工作日时长
    processStartDate, deliveryDate, durationValue, durationUnit,
    attachments: []
  }],
  projectAttrs: { /* 项目号 -> { title, ... } */ },
  projectOrder: [ /* 项目号顺序 */ ],
  holidays: [ /* 用户自定义覆盖 */ ]
}
```

## 延期计算核心逻辑

```
公式: offset = ceil(累计小时数 / 8)  → 工作日数
分段: 遇到 type="adjust" 时累计归零，切换基准日期
工作日: 跳过周末+法定节假日，识别调休工作日
状态判定: 仅当「实际顺延」(currentEndDate 晚于基准 adjustedEndDate || plannedEndDate)
          或「新版本推后完成时间」(version 记录 adjustToDate > previousEndDate) 才判「已延期」；
          主动计划调整 / 0 小时记录 / 阻塞期内不计的延期都不算；status/complete 记录优先；暂停保护
交付件: 阻塞口径按 hoursToWorkingDaysOffset 顺延任务；处理占用只计入趋势图分摊
```

## 修改指南

- **修改延期规则**：修改 `hoursToWorkingDaysOffset()` / `recalcTaskEndDate()`
- **修改节假日数据**：更新 `HOLIDAYS_FALLBACK` 和 `MAKEUP_WORKDAYS_FALLBACK` 常量
- **新增任务字段**：`saveTask()` 的写入逻辑 → `renderTasks()` / 编辑弹窗表单双向同步
- **升版约定**：`showVersionForm()` 默认计划完成时间 = 版本创建日次日（`nextCalendarDay`），改版本日期时自动跟随；`saveTaskVersion()` / `autoNewVersionForTask()` 生成的预期事项日期 = 新版 `plannedEndDate`；升版证明附件复用 `_pendingFiles` + `saveAttachmentsToDisk`，挂在预期事项或 `version.attachmentHost`
- **localStorage key**：`task-temp-manager`；损坏备份键 `task-temp-manager-corrupt-backup`；GitHub 令牌键由 `GH_TOKEN_KEY` 定义（长期保存在 localStorage）
- **附件存档**：File System Access API，handle 持久化于 IndexedDB（数据库 `TaskManagerArchive`）
- **安全约定**：任何用户可控字符串进模板字符串/innerHTML 前必须 `esc()`；内联 `onclick="fn('...')"` 中的参数必须 `jsArg()`；`data-*` 属性值也要转义
- **选日期/时间**：弹窗内用原生 `input[type=date]` / `input[type=datetime-local]`
- **弹窗约定**：`openModal(html)` / `closeModal()`，`closeModal` 会清 `_pendingDelayModalTaskId`、`_pendingCompleteTaskId`、`_pendingFiles`；`aria-modal="true" role="dialog"`，Escape 关闭并还原焦点
- **CSP**：`index.html` head 内有 Content-Security-Policy meta，新增外部域需同步更新 `connect-src` / `script-src`
- **详细技术方案**：参考 `DESIGN.md`
