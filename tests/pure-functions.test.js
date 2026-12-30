// 纯函数回归测试：在 Node 中沙箱加载 index.html 的内联脚本，直接调用核心纯函数断言。
// 运行： node tests/pure-functions.test.js
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const htmlPath = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const scripts = [];
html.replace(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi, (m, body) => { scripts.push(body); return m; });
if (!scripts.length) { console.error('未找到内联脚本'); process.exit(1); }

// 静默 console（脚本内部的节日拉取失败日志等）
const quietConsole = { log() {}, info() {}, warn() {}, error() {}, debug() {} };

function makeEl() {
  const base = {
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    dataset: {}, children: [], childNodes: [],
    appendChild() {}, addEventListener() {}, removeEventListener() {},
    querySelector() { return makeEl(); }, querySelectorAll() { return []; },
    getAttribute() { return null; }, setAttribute() {}, focus() {}, click() {}, blur() {}, remove() {},
    value: '', checked: false, textContent: '', innerHTML: '', offsetParent: null,
  };
  return new Proxy(base, {
    get(t, k) { if (k in t) return t[k]; if (typeof k === 'symbol') return undefined; return function () { return makeEl(); }; },
    set(t, k, v) { t[k] = v; return true; },
  });
}

const store = Object.create(null);
const localStorage = {
  getItem(k) { return k in store ? store[k] : null; },
  setItem(k, v) { store[k] = String(v); },
  removeItem(k) { delete store[k]; },
};

const ctx = {
  console: quietConsole,
  document: {
    addEventListener() {}, getElementById() { return makeEl(); }, querySelector() { return makeEl(); },
    querySelectorAll() { return []; }, createElement() { return makeEl(); },
    body: makeEl(), documentElement: makeEl(), head: makeEl(),
    visibilityState: 'visible', title: '', activeElement: null,
  },
  localStorage,
  navigator: { userAgent: 'node-test', clipboard: { writeText: async () => {} } },
  location: { href: 'file:///index.html', hash: '', search: '' },
  setTimeout() { return 0; }, clearTimeout() {}, setInterval() { return 0; }, clearInterval() {},
  requestAnimationFrame() { return 0; }, cancelAnimationFrame() {},
  performance: { now: () => Date.now() },
  fetch: async () => { throw new Error('offline test'); },
  alert() {}, confirm() { return true; }, prompt() { return null; },
  Blob: function () {}, FileReader: function () {},
  URL: { createObjectURL() { return 'blob:x'; }, revokeObjectURL() {} },
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  addEventListener() {}, removeEventListener() {},
  getComputedStyle: () => ({ getPropertyValue() { return ''; } }),
  history: {}, screen: { width: 1920, height: 1080 },
  innerWidth: 1600, innerHeight: 900, outerWidth: 1600, devicePixelRatio: 1,
  indexedDB: { open() { return {}; } },
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(scripts.join('\n;\n'), ctx, { filename: 'index.inline.js' });

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; return; }
  fail++;
  console.error('✗ ' + name + (extra !== undefined ? '  实际=' + JSON.stringify(extra) : ''));
}
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), actual);
}
function hasFn(name) { check('函数存在: ' + name, typeof ctx[name] === 'function', typeof ctx[name]); return typeof ctx[name] === 'function'; }

// ---------- esc / jsArg ----------
if (hasFn('esc')) {
  const out = ctx.esc('<script>"\'&`</script>');
  check('esc 不含裸 < > " \' `', !/[<>"'`]/.test(out), out);
  eq('esc(null)', ctx.esc(null), '');
}
if (hasFn('jsArg')) {
  const out = ctx.jsArg('O\'Neil "x" <y>');
  check('jsArg 输出可安全放入双引号属性', !/["'<>]/.test(out), out);
  eq('jsArg 往返', JSON.parse(ctx.jsArg('O\'Neil "x" <y>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')), 'O\'Neil "x" <y>');
}

// ---------- normalizeDate ----------
if (hasFn('normalizeDate')) {
  const n = ctx.normalizeDate;
  eq('ISO', n('2024-06-01'), '2024-06-01');
  eq('YYYY/M/D', n('2024/6/1'), '2024-06-01');
  eq('YYYY.M.D', n('2024.06.01'), '2024-06-01');
  eq('中文', n('2024年6月1日'), '2024-06-01');
  eq('MM/DD/YYYY', n('06/01/2024'), '2024-06-01');
  eq('DD/MM/YYYY(首位>12)', n('25/12/2024'), '2024-12-25');
  eq('MM/DD/YYYY(次位>12)', n('12/25/2024'), '2024-12-25');
  eq('歧义按 MM/DD', n('01/02/2024'), '2024-01-02');
  eq('DD.MM.YYYY', n('01.06.2024'), '2024-06-01');
  eq('闰年 2/29', n('2024-02-29'), '2024-02-29');
  eq('非闰年 2/29 拒绝', n('2023-02-29'), '');
  eq('非法月份', n('2024-13-01'), '');
  eq('非法日', n('2024-04-31'), '');
  eq('空串', n(''), '');
  eq('非日期文本', n('abc'), '');
  eq('null', n(null), '');
}

// ---------- 工作日与节假日 ----------
if (hasFn('isWorkingDay')) {
  eq('元旦为节假日', ctx.isWorkingDay('2026-01-01'), false);
  eq('普通周四为工作日', ctx.isWorkingDay('2026-03-05'), true);
  eq('周日休息', ctx.isWorkingDay('2026-03-01'), false);
  eq('调休周六(2/14)上班', ctx.isWorkingDay('2026-02-14'), true);
  eq('调休周六(2/28)上班', ctx.isWorkingDay('2026-02-28'), true);
  eq('春节假期(2/22)不上班', ctx.isWorkingDay('2026-02-22'), false);
  eq('端午假期 6/19 不上班', ctx.isWorkingDay('2026-06-19'), false);
}
if (hasFn('hoursToWorkingDaysOffset')) {
  eq('0h', ctx.hoursToWorkingDaysOffset(0), 0);
  eq('-3h', ctx.hoursToWorkingDaysOffset(-3), 0);
  eq('1h→1天', ctx.hoursToWorkingDaysOffset(1), 1);
  eq('8h→1天', ctx.hoursToWorkingDaysOffset(8), 1);
  eq('9h→2天', ctx.hoursToWorkingDaysOffset(9), 2);
  eq('16h→2天', ctx.hoursToWorkingDaysOffset(16), 2);
  eq('17h→3天', ctx.hoursToWorkingDaysOffset(17), 3);
}
if (hasFn('addWorkingDays')) {
  eq('周五+1→调休周六', ctx.addWorkingDays('2026-02-13', 1), '2026-02-14');
  eq('周五+2 跳过春节假期→2/23', ctx.addWorkingDays('2026-02-13', 2), '2026-02-23');
  eq('调休周六+1→下周一', ctx.addWorkingDays('2026-02-28', 1), '2026-03-02');
  eq('+0 原样返回', ctx.addWorkingDays('2026-03-05', 0), '2026-03-05');
}
if (hasFn('workingDaysBetween')) {
  eq('跨春节 2 个工作日', ctx.workingDaysBetween('2026-02-13', '2026-02-23'), 2);
  eq('同一天 0', ctx.workingDaysBetween('2026-03-05', '2026-03-05'), 0);
  eq('逆序 0', ctx.workingDaysBetween('2026-03-09', '2026-03-05'), 0);
}

if (hasFn('spreadHoursIntoWorkdays')) {
  eq('4h 傍晚也全记当日', ctx.spreadHoursIntoWorkdays('2026-12-23T18:00', 4), [{ date: '2026-12-23', hours: 4, total: 4, part: 1, parts: 1 }]);
  eq('3h 深夜也全记当日', ctx.spreadHoursIntoWorkdays('2026-12-23T21:00', 3), [{ date: '2026-12-23', hours: 3, total: 3, part: 1, parts: 1 }]);
  eq('4h 纯日期记当日', ctx.spreadHoursIntoWorkdays('2026-12-23', 4), [{ date: '2026-12-23', hours: 4, total: 4, part: 1, parts: 1 }]);
  eq('>4h 18点起 6h 截断跨次日', ctx.spreadHoursIntoWorkdays('2026-12-23T18:00', 6), [
    { date: '2026-12-23', hours: 2, total: 6, part: 1, parts: 2 },
    { date: '2026-12-24', hours: 4, total: 6, part: 2, parts: 2 },
  ]);
  eq('>4h 16点起 4.5h 截断跨次日', ctx.spreadHoursIntoWorkdays('2026-12-23T16:00', 4.5), [
    { date: '2026-12-23', hours: 4, total: 4.5, part: 1, parts: 2 },
    { date: '2026-12-24', hours: 0.5, total: 4.5, part: 2, parts: 2 },
  ]);
  if (hasFn('eventEndDate')) {
    eq('≤4h 完成日=当日', ctx.eventEndDate('2026-12-23T18:00', 4), '2026-12-23');
    eq('>4h 傍晚跨次日', ctx.eventEndDate('2026-12-23T18:00', 6), '2026-12-24');
  }
}
if (hasFn('composeVersionLabel')) {
  eq('版本标识=版本号-日期', ctx.composeVersionLabel('R2', '2026-12-28T16:54'), 'R2-2026-12-28');
  eq('版本标识纯日期', ctx.composeVersionLabel('R2', '2026-12-28'), 'R2-2026-12-28');
  eq('已带日期后缀不重复拼接', ctx.composeVersionLabel('R2-2026-12-28', '2026-12-28T09:00'), 'R2-2026-12-28');
  eq('空版本号→空', ctx.composeVersionLabel('', '2026-12-28'), '');
  eq('无日期→仅版本号', ctx.composeVersionLabel('R2', ''), 'R2');
  if (hasFn('versionBaseNo')) {
    eq('去日期后缀', ctx.versionBaseNo('R2-2026-12-28'), 'R2');
    eq('R0 保持原样', ctx.versionBaseNo('R0'), 'R0');
  }
  if (hasFn('nextVersionLabel')) {
    eq('下一个版本号兼容新标识', ctx.nextVersionLabel({ versions: [{ version: 'R0' }, { version: 'R2-2026-12-28' }] }), 'R3');
    eq('无版本时从 R1 起', ctx.nextVersionLabel({ versions: [] }), 'R1');
  }
}
// ---------- recalcTaskEndDate ----------
if (hasFn('recalcTaskEndDate') && hasFn('addWorkingDays')) {
  function mkTask(over) {
    return Object.assign({
      id: 't1', projectName: 'P1', taskName: '任务', startDate: '2026-03-01',
      plannedEndDate: '2026-03-05', adjustedEndDate: '', currentEndDate: '',
      status: '进行中', delayRecords: [], pauseRecords: [], versions: [], currentVersion: 'R0',
    }, over || {});
  }
  function rec(r) { return Object.assign({ id: 'r' + Math.random(), createdAt: '2026-03-04T10:00' }, r); }

  // 1) 无记录：保持基准，不改状态
  let t = mkTask();
  ctx.recalcTaskEndDate(t);
  eq('无记录 currentEndDate=基准', t.currentEndDate, '2026-03-05');
  eq('无记录 状态不变', t.status, '进行中');

  // 2) 8h 临时事项：顺延 1 个工作日 → 已延期
  t = mkTask({ delayRecords: [rec({ type: 'temp', date: '2026-03-04', delayHours: 8 })] });
  ctx.recalcTaskEndDate(t);
  eq('8h 顺延 1 天', t.currentEndDate, '2026-03-06');
  eq('实际顺延→已延期', t.status, '已延期');

  // 3) 0h 记录：不顺延、不判延期
  t = mkTask({ delayRecords: [rec({ type: 'temp', date: '2026-03-04', delayHours: 0 })] });
  ctx.recalcTaskEndDate(t);
  eq('0h 不顺延', t.currentEndDate, '2026-03-05');
  eq('0h 不判已延期', t.status, '进行中');

  // 4) 计划调整：归零，切基准，不算延期
  t = mkTask({ delayRecords: [rec({ type: 'adjust', date: '2026-03-04', adjustToDate: '2026-03-10' })] });
  ctx.recalcTaskEndDate(t);
  eq('计划调整后 current=新目标', t.currentEndDate, '2026-03-10');
  eq('计划调整写回 adjustedEndDate', t.adjustedEndDate, '2026-03-10');
  eq('仅计划调整不算延期', t.status, '进行中');

  // 5) 计划调整后再有 16h 临时事项：从新基准顺延 2 个工作日
  t = mkTask({ delayRecords: [
    rec({ type: 'adjust', date: '2026-03-04', adjustToDate: '2026-03-10' }),
    rec({ type: 'temp', date: '2026-03-05', delayHours: 16, createdAt: '2026-03-05T09:00' }),
  ] });
  ctx.recalcTaskEndDate(t);
  eq('调整后 16h→再顺延 2 天', t.currentEndDate, '2026-03-12');
  eq('调整后有实际顺延→已延期', t.status, '已延期');

  // 6) 状态记录：手动状态优先
  t = mkTask({ delayRecords: [rec({ type: 'status', date: '2026-03-05', toStatus: '暂停' })] });
  ctx.recalcTaskEndDate(t);
  eq('status 记录优先', t.status, '暂停');

  // 7) 暂停保护：暂停中即使有延期记录也不改成已延期
  t = mkTask({ status: '暂停', delayRecords: [rec({ type: 'temp', date: '2026-03-04', delayHours: 8 })] });
  ctx.recalcTaskEndDate(t);
  eq('暂停保护：状态保持暂停', t.status, '暂停');

  // 8) 交付件阻塞：3/6 到货 + 8h 处理 → 3/9
  t = mkTask({ delayRecords: [rec({ type: 'delivery', date: '2026-03-06', effectType: 'block', deliveryDate: '2026-03-06', processHours: 8 })] });
  ctx.recalcTaskEndDate(t);
  eq('交付件阻塞顺延', t.currentEndDate, '2026-03-09');
  eq('交付件阻塞→已延期', t.status, '已延期');

  // 9) 已完成任务：状态不被改回已延期
  t = mkTask({ status: '已完成', delayRecords: [rec({ type: 'temp', date: '2026-03-04', delayHours: 8 })] });
  ctx.recalcTaskEndDate(t);
  eq('已完成状态保持', t.status, '已完成');

  // 10) 新建版本把完成时间推后 → 应判「已延期」
  t = mkTask({
    delayRecords: [rec({ type: 'version', date: '2026-03-04', version: 'R1', adjustToDate: '2026-03-10', previousEndDate: '2026-03-05' })],
    versions: [{ version: 'R0' }, { version: 'R1', plannedEndDate: '2026-03-10' }],
  });
  ctx.recalcTaskEndDate(t);
  eq('新版本推后完成时间→currentEndDate', t.currentEndDate, '2026-03-10');
  eq('新版本推后完成时间→已延期', t.status, '已延期');

  // 11) 新版本完成时间提前或不变 → 不判延期
  t = mkTask({
    delayRecords: [rec({ type: 'version', date: '2026-03-04', version: 'R1', adjustToDate: '2026-03-03', previousEndDate: '2026-03-05' })],
    versions: [{ version: 'R0' }, { version: 'R1', plannedEndDate: '2026-03-03' }],
  });
  ctx.recalcTaskEndDate(t);
  eq('新版本提前→不判延期', t.status, '进行中');

  // 12) 新版本推后后，后续计划调整又调回 → 恢复非延期
  t = mkTask({ delayRecords: [
    rec({ type: 'version', date: '2026-03-04', version: 'R1', adjustToDate: '2026-03-10', previousEndDate: '2026-03-05' }),
    rec({ type: 'adjust', date: '2026-03-06', adjustToDate: '2026-03-05', createdAt: '2026-03-06T10:00' }),
  ] });
  ctx.recalcTaskEndDate(t);
  eq('后续计划调整调回→不判延期', t.status, '进行中');

  // 13) 旧版本记录无 previousEndDate：从 versions 历史推断上一版计划完成时间
  t = mkTask({
    plannedEndDate: '2026-03-10',
    versions: [{ version: 'R0', plannedEndDate: '2026-03-05' }, { version: 'R1', plannedEndDate: '2026-03-10' }],
    delayRecords: [rec({ type: 'version', date: '2026-03-04', version: 'R1', adjustToDate: '2026-03-10' })],
  });
  ctx.recalcTaskEndDate(t);
  eq('旧版本记录按历史推断→已延期', t.status, '已延期');

  // 14) 同一天两条记录按 createdAt 时间戳排序（本地时间 vs UTC 混用）
  t = mkTask({ delayRecords: [
    rec({ type: 'temp', date: '2026-03-04', delayHours: 8, createdAt: '2026-03-04T09:00', reason: '先' }),
    rec({ type: 'temp', date: '2026-03-04', delayHours: 16, createdAt: '2026-03-04T08:00:00.000Z', reason: '后' }),
  ] });
  ctx.recalcTaskEndDate(t);
  // 8h + 16h = 24h → 3 个工作日：3/6、3/9、3/10
  check('混合时间格式排序可正常计算', t.currentEndDate === '2026-03-10', t.currentEndDate);
}

// ---------- 缩放下限与全局统一 ----------
if (hasFn('zoomAutoScale')) {
  const origMeasure = ctx.zoomMeasure;
  ctx.zoomMeasure = () => ({ avail: 700, need: 2000 });
  eq('自动缩放下限为 70%', ctx.zoomAutoScale('tasks'), 0.7);
  ctx.zoomMeasure = origMeasure;
}
if (hasFn('zoomAutoScaleAll')) {
  const origMeasure = ctx.zoomMeasure;
  // (800-2)/1000 = 0.798，向下取整到 1% 为 0.79（留 2px 余量防换行）
  ctx.zoomMeasure = (tab) => tab === 'tasks' ? { avail: 800, need: 1000 } : { avail: 800, need: 800 };
  eq('全局统一缩放取各页最小值', ctx.zoomAutoScaleAll(), 0.79);
  ctx.zoomMeasure = (tab) => tab === 'delays' ? { avail: 800, need: 1000 } : { avail: 800, need: 800 };
  eq('延期记录宽表不会导致其他标签页独立缩放', ctx.zoomAutoScaleAll(), 0.79);
  ctx.zoomMeasure = origMeasure;
}

// ---------- CSV 解析 ----------
if (hasFn('parseCsvWithDelim')) {
  const recs = ctx.parseCsvWithDelim('a,b\n"x,1","y\nz",c\n', ',');
  eq('CSV 引号状态机：2 条记录', recs.length, 2);
  eq('CSV 引号内逗号保留', recs[1].cells[0], 'x,1');
  eq('CSV 引号内换行保留', recs[1].cells[1], 'y\nz');
  eq('CSV 第三列', recs[1].cells[2], 'c');
  eq('CSV 行号记录', recs[1].line, 2);
  const escRecs = ctx.parseCsvWithDelim('a,b\n"he said ""hi""",c\n', ',');
  eq('CSV 双引号转义', escRecs[1].cells[0], 'he said "hi"');
}

if (hasFn('parseCsvImport')) {
  const header = '项目号,项目名称,任务名称,开始时间,计划完成时间,状态';
  let r = ctx.parseCsvImport('\uFEFF' + header + '\nPRJ-001,需求管理平台,需求分析,2024-06-01,2024-06-15,未开始\n');
  eq('CSV 导入 1 行', r.rows.length, 1);
  eq('CSV 导入 0 错误', r.errors.length, 0);
  eq('CSV 导入字段', r.rows[0], { projectName: 'PRJ-001', projectTitle: '需求管理平台', taskName: '需求分析', startDate: '2024-06-01', plannedEndDate: '2024-06-15', status: '未开始' });

  // 引号内逗号的字段
  r = ctx.parseCsvImport(header + '\nPRJ-001,"平台,一期","任务,带逗号",2024-06-01,2024-06-15,进行中\n');
  eq('CSV 引号字段导入成功', r.rows.length, 1);
  eq('CSV 引号字段内容', [r.rows[0].projectTitle, r.rows[0].taskName], ['平台,一期', '任务,带逗号']);

  // 非法日期 → 错误跳过
  r = ctx.parseCsvImport(header + '\nPRJ-001,,任务A,2024-02-30,2024-06-15,未开始\n');
  eq('非法开始日期进入错误', r.rows.length, 0);
  check('非法日期错误文案', r.errors.length === 1 && /格式无法识别/.test(r.errors[0].msg), r.errors);

  // 结束早于开始 → 错误
  r = ctx.parseCsvImport(header + '\nPRJ-001,,任务A,2024-06-15,2024-06-01,未开始\n');
  eq('结束早于开始被拒', r.rows.length, 0);
  check('先后顺序错误文案', r.errors.length === 1 && /早于开始/.test(r.errors[0].msg), r.errors);

  // 缺列
  r = ctx.parseCsvImport(header + '\nPRJ-001\n');
  eq('缺列被拒', r.rows.length, 0);
  check('缺列错误文案', r.errors.length === 1, r.errors);

  // 无表头 + Tab 分隔
  r = ctx.parseCsvImport('PRJ-002\t项目B\t任务B\t2024/7/1\t2024/7/10\t未知状态\n');
  eq('Tab 分隔+URL 日期导入', r.rows.length, 1);
  eq('日期被规范化', [r.rows[0].startDate, r.rows[0].plannedEndDate], ['2024-07-01', '2024-07-10']);
  eq('未知状态降级为未开始', r.rows[0].status, '未开始');

  // 空文本
  r = ctx.parseCsvImport('');
  eq('空文本 0 行 0 错', [r.rows.length, r.errors.length], [0, 0]);
}

// ---------- 升版相关 ----------
if (hasFn('nextCalendarDay')) {
  const ncd = ctx.nextCalendarDay;
  eq('版本创建日次日', ncd('2026-12-22'), '2026-12-23');
  eq('跨年次日', ncd('2026-12-31'), '2027-01-01');
  eq('闰年 2/28 次日', ncd('2024-02-28'), '2024-02-29');
  eq('平年 2/28 次日', ncd('2023-02-28'), '2023-03-01');
  eq('空输入', ncd(''), '');
}
if (hasFn('versionAttachmentsHtml')) {
  const data = { tempItems: [{ id: 'it1', attachments: [{ name: '证明.pdf', size: 123 }] }] };
  const task = { id: 't1' };
  const html1 = ctx.versionAttachmentsHtml(data, task, { version: 'R1', attachmentItemId: 'it1' });
  check('版本预期事项附件可显示', html1.includes('证明.pdf') && html1.includes('showTempItemDetail'), html1);
  const html2 = ctx.versionAttachmentsHtml(data, task, { version: 'R1', attachments: [{ name: '协议.png' }], attachmentHost: { id: 'h1', date: '2026-12-22' } });
  check('版本自身证明附件可打开', html2.includes('协议.png') && html2.includes('openVersionAttachment'), html2);
  eq('无附件返回空', ctx.versionAttachmentsHtml(data, task, { version: 'R0' }), '');
}

// ---------- 会议邀请 OCR：主题识别（黑体字优先） ----------
if (hasFn('splitOcrClusters')) {
  const cl = ctx.splitOcrClusters([
    { text: '【重要】', x0: 100, y0: 56, x1: 160, y1: 90, conf: 93 },
    { text: '订单审核', x0: 165, y0: 56, x1: 320, y1: 90, conf: 90 },
    { text: '待开始', x0: 1200, y0: 60, x1: 1300, y1: 88, conf: 80 },
  ]);
  eq('大间隔切成 2 个片段', cl.length, 2);
  eq('片段1 文本合并', cl[0].text, '【重要】订单审核');
  eq('片段2 文本', cl[1].text, '待开始');
  check('片段置信度取均值', Math.abs(cl[0].conf - 91.5) < 1e-9, cl[0].conf);
  eq('空输入', ctx.splitOcrClusters([]).length, 0);
}

if (hasFn('buildOcrLineHints')) {
  const hints = ctx.buildOcrLineHints({
    blocks: [{ paragraphs: [{ lines: [
      { text: '【重要】订单变更流程审核 待开始', confidence: 80, words: [
        { text: '【重要】订单变更流程审核', bbox: { x0: 100, y0: 56, x1: 330, y1: 90 }, confidence: 90 },
        { text: '待开始', bbox: { x0: 1200, y0: 60, x1: 1300, y1: 88 }, confidence: 70 },
      ] },
    ] }] }],
  });
  eq('行数', hints.length, 1);
  eq('主片段取字符最多的', hints[0].mainCluster.text, '【重要】订单变更流程审核');
  eq('行文本保留', hints[0].text, '【重要】订单变更流程审核 待开始');
  check('行位置框 = 词框并集', hints[0].pos && hints[0].pos.x0 === 100 && hints[0].pos.y0 === 56 && hints[0].pos.x1 === 1300 && hints[0].pos.y1 === 90, JSON.stringify(hints[0].pos));
  const noWords = ctx.buildOcrLineHints({ lines: [{ text: '原料进度沟通', confidence: 88, bbox: { x0: 10, y0: 20, x1: 120, y1: 40 }, words: [] }] });
  check('无词框时退回行 bbox', noWords[0].pos && noWords[0].pos.x0 === 10 && noWords[0].pos.x1 === 120, JSON.stringify(noWords[0].pos));
}

if (hasFn('isMeetingDateTimeLine')) {
  check('日期时间行', ctx.isMeetingDateTimeLine('12月23日 周三 16:00 - 16:30'), '');
  check('纯时间段行', ctx.isMeetingDateTimeLine('09.30-10.30'), '');
  check('标题不是日期时间行', !ctx.isMeetingDateTimeLine('【重要】订单变更流程审核'), '');
  check('带年份点号的标题不误判', !ctx.isMeetingDateTimeLine('2026.11 版本规划'), '');
}

if (hasFn('isMeetingTitleLine')) {
  check('标题候选', ctx.isMeetingTitleLine('【重要】订单变更流程审核'), '');
  check('字段行排除', !ctx.isMeetingTitleLine('发起人 黄星'), '');
  check('参会人行排除', !ctx.isMeetingTitleLine('参会人 张三、李四、王五'), '');
  check('按钮栏排除', !ctx.isMeetingTitleLine('添加同事/客户'), '');
  check('头像昵称栏排除', !ctx.isMeetingTitleLine('黄星的会议邀请 15:41'), '');
  check('今天排除', !ctx.isMeetingTitleLine('今天'), '');
  check('状态词排除', !ctx.isMeetingTitleLine('待开始'), '');
  check('过短排除', !ctx.isMeetingTitleLine('好'), '');
}

if (hasFn('chooseMeetingTopic')) {
  const base = [
    { text: '今天“| 败 疙的sixig请 154', conf: 23, ink: 0.19 },
    { text: '【重要】订单变更流程审核 待开始 .…', conf: 80, ink: 0.32 },
    { text: '12月23日 周三 16:00 - 16:30', conf: 88, ink: 0.13 },
    { text: '发起人 黄星', conf: 58, ink: 0.12 },
    { text: '参会人 张三、李四', conf: 65, ink: 0.11 },
    { text: '地点 403会议室', conf: 79, ink: 0.10 },
    { text: '添加同事/客户 转发 复制链接', conf: 34, ink: 0.16 },
  ];
  eq('黑体字标题（带状态后缀被去掉）', ctx.chooseMeetingTopic(base), '【重要】订单变更流程审核');
  // 没有像素数据（ink 缺省）：紧挨时间行上方
  const noInk = base.map(l => ({ text: l.text, conf: l.conf }));
  eq('无着墨率时取时间行上一行', ctx.chooseMeetingTopic(noInk), '【重要】订单变更流程审核');
  // 黑体字在非相邻行也能凭着墨率胜出
  const boldNotAdjacent = [
    { text: '今天 15:41', conf: 90, ink: 0.12 },
    { text: '订单变更流程审核', conf: 90, ink: 0.34 },
    { text: '发起人 黄星', conf: 90, ink: 0.11 },
    { text: '12月23日 周三 16:00 - 16:30', conf: 90, ink: 0.13 },
  ];
  eq('着墨率最高者胜出', ctx.chooseMeetingTopic(boldNotAdjacent), '订单变更流程审核');
  // 时间行在标题上方
  eq('时间行下方的标题', ctx.chooseMeetingTopic([
    { text: '12月23日 周三 16:00 - 16:30', conf: 90, ink: 0.13 },
    { text: '项目周会', conf: 90, ink: 0.30 },
  ]), '项目周会');
  // 前缀行优先
  eq('会议主题前缀', ctx.chooseMeetingTopic([{ text: '会议主题：订单评审', conf: 90, ink: 0.2 }]), '订单评审');
  // 全部是噪声行 → 空
  eq('无候选返回空', ctx.chooseMeetingTopic([{ text: '发起人 黄星', conf: 90, ink: 0.1 }, { text: '地点 403会议室', conf: 90, ink: 0.1 }]), '');
  // 标题被 OCR 拆成同一水平行上的两段（「25P122」+「原料进度沟通」）→ 按 x 顺序拼回完整标题
  const splitTitle = [
    { text: '今天', conf: 96, ink: 0.4, pos: { x0: 10, y0: 5, x1: 60, y1: 30 } },
    { text: '25P122', conf: 95, ink: 0.42, pos: { x0: 48, y0: 40, x1: 130, y1: 64 } },
    { text: '原料进度沟通', conf: 93, ink: 0.41, pos: { x0: 138, y0: 41, x1: 260, y1: 64 } },
    { text: '12月28日 周一 16:00 - 16:30', conf: 89, ink: 0.18, pos: { x0: 50, y0: 70, x1: 363, y1: 90 } },
    { text: '发起人 杨爱华', conf: 86, ink: 0.3, pos: { x0: 48, y0: 100, x1: 202, y1: 120 } },
  ];
  eq('标题被拆成同两段时拼回完整标题', ctx.chooseMeetingTopic(splitTitle), '25P122 原料进度沟通');
  eq('碎片顺序颠倒仍按 x 排序', ctx.chooseMeetingTopic([splitTitle[0], splitTitle[2], splitTitle[1], splitTitle[3], splitTitle[4]]), '25P122 原料进度沟通');
  eq('右侧状态标签不并入标题', ctx.chooseMeetingTopic([
    splitTitle[2], splitTitle[1], splitTitle[3],
    { text: '待开始 .…', conf: 90, ink: 0.2, pos: { x0: 600, y0: 42, x1: 680, y1: 64 } },
  ]), '25P122 原料进度沟通');
  eq('两段中文碎片不补空格', ctx.chooseMeetingTopic([
    { text: '原料进度', conf: 93, ink: 0.41, pos: { x0: 48, y0: 40, x1: 140, y1: 64 } },
    { text: '沟通会', conf: 92, ink: 0.4, pos: { x0: 148, y0: 41, x1: 220, y1: 64 } },
    { text: '12月28日 周一 16:00 - 16:30', conf: 89, ink: 0.18, pos: { x0: 50, y0: 70, x1: 363, y1: 90 } },
  ]), '原料进度沟通会');
  eq('不同行的其他标题不并入', ctx.chooseMeetingTopic([
    { text: '25P122 原料进度沟通', conf: 95, ink: 0.42, pos: { x0: 48, y0: 40, x1: 260, y1: 64 } },
    { text: '12月28日 周一 16:00 - 16:30', conf: 89, ink: 0.18, pos: { x0: 50, y0: 70, x1: 363, y1: 90 } },
    { text: '设计经理周早会', conf: 90, ink: 0.42, pos: { x0: 48, y0: 100, x1: 220, y1: 124 } },
  ]), '25P122 原料进度沟通');
}

if (hasFn('pickTopicFromPlainLines')) {
  eq('紧挨时间行上方', ctx.pickTopicFromPlainLines([
    '今天“| 败 疙的sixig请 154', '【重要】订单变更流程审核', '12月23日 周三 16:00 - 16:30', '发起人 黄星', '地点 403会议室',
  ]), '【重要】订单变更流程审核');
  eq('跳过字段行', ctx.pickTopicFromPlainLines(['项目周会', '发起人 张三', '12月1日 14:00 - 15:00']), '项目周会');
  eq('前缀行', ctx.pickTopicFromPlainLines(['会议主题：订单评审', '10月8日 9:00-10:00']), '订单评审');
  eq('无候选返回空', ctx.pickTopicFromPlainLines(['发起人 张三', '地点 403会议室']), '');
}

if (hasFn('parseMeetingInviteText')) {
  const raw = [
    '今天“| 败 疙的sixig请 154', '【重要】订单变更流程审核', '12月23日 周三 16:00 - 16:30',
    '发起人 黄星', '参会人 张三、李四', '地点 403会议室', '添加同事/客户 转发 复制链接',
  ].join('\n');
  const plain = ctx.parseMeetingInviteText(raw);
  eq('纯文本也能取到标题', plain.topic, '【重要】订单变更流程审核');
  eq('开始时间', plain.start, '16:00');
  eq('结束时间', plain.end, '16:30');
  eq('时长', plain.durationHours, 0.5);
  eq('发起人', plain.organizer, '黄星');
  eq('地点不跨行抓取按钮栏', plain.room, '403会议室');
  const withHints = ctx.parseMeetingInviteText(raw, [
    { text: '今天“| 败 疙的sixig请 154', conf: 23, ink: 0.19 },
    { text: '【重要】订单变更流程审核 待开始 .…', conf: 80, ink: 0.32 },
    { text: '12月23日 周三 16:00 - 16:30', conf: 88, ink: 0.13 },
    { text: '发起人 黄星', conf: 58, ink: 0.12 },
    { text: '地点 403会议室', conf: 79, ink: 0.10 },
  ]);
  eq('带行结构时取黑体字标题', withHints.topic, '【重要】订单变更流程审核');
  eq('带行结构时地点', withHints.room, '403会议室');
}

// ---------- 异常年份修复（0001-… 脏数据） ----------
if (hasFn('fixBrokenYearInDate')) {
  const now = new Date(2026, 11, 23, 12, 0);
  eq('0001 年月日时分→当前年', ctx.fixBrokenYearInDate('0001-12-23T10:00', now), '2026-12-23T10:00');
  eq('0000 年同样修复', ctx.fixBrokenYearInDate('0000-01-05T08:30', now), '2026-01-05T08:30');
  eq('正常年份不动', ctx.fixBrokenYearInDate('2026-12-23T10:00', now), '2026-12-23T10:00');
  eq('闰日兜底(2026 非闰年)', ctx.fixBrokenYearInDate('0001-02-29T09:00', now), '2026-02-28T09:00');
  eq('空值', ctx.fixBrokenYearInDate('', now), '');
  eq('非字符串', ctx.fixBrokenYearInDate(null, now), null);
  check('无年份不变', ctx.fixBrokenYearInDate('12-23 10:00', now) === '12-23 10:00', '');
}
if (hasFn('repairBrokenDates')) {
  const now = new Date();
  const y = now.getFullYear();
  const data = {
    tempItems: [{ id: 'a', date: '0001-12-23T10:00' }, { id: 'b', date: '2026-12-23T10:00' }],
    deliveryItems: [{ id: 'd', date: '0001-12-01T09:00', processStartDate: '0001-12-02T10:00' }],
    tasks: [{ id: 't', delayRecords: [{ date: '0001-12-05T10:00' }], versions: [{ date: '0001-12-06T10:00' }], pauseRecords: [{ pausedAt: '0001-12-07T10:00' }] }]
  };
  const n = ctx.repairBrokenDates(data);
  eq('修复条数', n, 6);
  check('预期事项日期修复为当前年', data.tempItems[0].date === y + '-12-23T10:00', data.tempItems[0].date);
  eq('正常日期不动', data.tempItems[1].date, '2026-12-23T10:00');
  check('交付件日期修复', data.deliveryItems[0].date === y + '-12-01T09:00' && data.deliveryItems[0].processStartDate === y + '-12-02T10:00', data.deliveryItems[0]);
  check('延期记录修复', data.tasks[0].delayRecords[0].date === y + '-12-05T10:00', data.tasks[0].delayRecords[0].date);
  check('版本记录修复', data.tasks[0].versions[0].date === y + '-12-06T10:00', data.tasks[0].versions[0].date);
  check('暂停记录修复', data.tasks[0].pauseRecords[0].pausedAt === y + '-12-07T10:00', data.tasks[0].pauseRecords[0].pausedAt);
}

// ---------- 延期记录翻页与按日期分组 ----------
if (hasFn('getDelayPageSize')) {
  const ls = ctx.localStorage;
  ls.setItem('tm-delay-page-size', '50'); eq('每页 50 条', ctx.getDelayPageSize(), 50);
  ls.setItem('tm-delay-page-size', '100'); eq('每页 100 条', ctx.getDelayPageSize(), 100);
  ls.setItem('tm-delay-page-size', '20'); eq('每页 20 条', ctx.getDelayPageSize(), 20);
  ls.setItem('tm-delay-page-size', '30'); eq('非法值回退 20', ctx.getDelayPageSize(), 20);
  ls.removeItem('tm-delay-page-size');
}
if (hasFn('delayDateGroupLabel')) {
  const today = '2026-12-23';
  eq('预期事项→预期', ctx.delayDateGroupLabel({ status: 'planned', date: '2026-12-23T10:00' }, today), '预期');
  eq('预期交付件→预期', ctx.delayDateGroupLabel({ _src: 'delivery', status: 'planned', date: '2026-12-01T10:00' }, today), '预期');
  eq('今天→今天', ctx.delayDateGroupLabel({ status: 'done', date: '2026-12-23T17:07' }, today), '今天');
  eq('1 天前→昨天', ctx.delayDateGroupLabel({ status: 'done', date: '2026-12-22T16:30' }, today), '昨天');
  eq('2 天前→7天内', ctx.delayDateGroupLabel({ status: 'done', date: '2026-12-21T16:30' }, today), '7天内');
  eq('7 天前→7天内（含）', ctx.delayDateGroupLabel({ status: 'done', date: '2026-12-16T10:00' }, today), '7天内');
  eq('8 天前→7天之前', ctx.delayDateGroupLabel({ status: 'done', date: '2026-12-15T10:00' }, today), '7天之前');
  eq('未来日期→未来', ctx.delayDateGroupLabel({ status: 'done', date: '2026-12-25T10:00' }, today), '未来');
  eq('交付件按开始处理日期分组', ctx.delayDateGroupLabel({ _src: 'delivery', status: 'done', date: '2026-12-01T10:00', processStartDate: '2026-12-22T10:00' }, today), '昨天');
  eq('空日期→7天之前', ctx.delayDateGroupLabel({ status: 'done', date: '' }, today), '7天之前');
  if (hasFn('delayItemDurationHours')) {
    eq('临时事项小时', ctx.delayItemDurationHours({ _src: 'temp', durationValue: 1.5, durationUnit: 'h' }), 1.5);
    eq('临时事项天→小时', ctx.delayItemDurationHours({ _src: 'temp', durationValue: 1, durationUnit: 'd' }), 8);
    eq('交付件处理时长', ctx.delayItemDurationHours({ _src: 'delivery', processValue: 2, processUnit: 'h' }), 2);
    eq('交付件天→小时', ctx.delayItemDurationHours({ _src: 'delivery', processValue: 0.5, processUnit: 'd' }), 4);
    eq('空值→0', ctx.delayItemDurationHours(null), 0);
  }
  if (hasFn('formatHoursTotal')) {
    eq('总时长整数', ctx.formatHoursTotal(8), '8');
    eq('总时长保留小数', ctx.formatHoursTotal(8.5), '8.5');
    eq('总时长浮点误差消除', ctx.formatHoursTotal(0.1 + 0.2), '0.3');
    eq('总时长最多两位小数', ctx.formatHoursTotal(3.333), '3.33');
    eq('总时长非法→0', ctx.formatHoursTotal(undefined), '0');
  }
}

// ---------- 结果 ----------
async function runAsyncTests() {
  if (hasFn('saveTaskVersion')) {
    const origLoad = ctx.loadData, origSave = ctx.saveData;
    const origGet = ctx.document.getElementById, origHasArch = ctx.hasArchivePath;
    const origToast = ctx.showToast, origClose = ctx.closeModal, origRender = ctx.renderTasks;
    let memData = {
      tasks: [{
        id: 't1', projectName: 'P1', projectTitle: '项目', taskName: '技术协议',
        startDate: '2026-12-01', plannedEndDate: '2026-12-08', adjustedEndDate: '', currentEndDate: '2026-12-08',
        status: '进行中', delayRecords: [], pauseRecords: [], versions: [{ version: 'R0', plannedEndDate: '2026-12-08' }], currentVersion: 'R0'
      }],
      tempItems: [], deliveryItems: [], holidays: []
    };
    const fields = {
      mVerNo: { value: 'R1' },
      mVerDate: { value: '2026-12-22T17:43' },
      mVerTrigger: { value: 'delivery' },
      mVerEnd: { value: '2026-12-23' },
      mVerNote: { value: '交付件更新' },
      mVerUnplanned: { checked: true }
    };
    ctx.loadData = () => memData;
    ctx.saveData = (d) => { memData = d; return true; };
    ctx.hasArchivePath = () => false;
    ctx.showToast = () => {};
    ctx.closeModal = () => {};
    ctx.renderTasks = () => {};
    ctx.document.getElementById = (id) => fields[id] || null;
    try {
      await ctx.saveTaskVersion('t1');
      const t = memData.tasks[0];
      eq('升版后 plannedEndDate 为新版日期', t.plannedEndDate, '2026-12-23');
      eq('升版后 currentVersion（版本号+日期）', t.currentVersion, 'R1-2026-12-22');
      eq('升版预期事项数量', memData.tempItems.length, 1);
      eq('升版预期事项日期 = 新版计划完成日期', memData.tempItems[0].date, '2026-12-23');
      eq('升版预期事项归属版本 = 版本号+日期', memData.tempItems[0].version, 'R1-2026-12-22');
      eq('版本记录 date 只保留日期（去掉时间）', t.versions[1].date, '2026-12-22');
      // 允许相同版本号在不同日期重复使用（组合不重复）
      fields.mVerNo = { value: 'R1' };
      fields.mVerDate = { value: '2026-12-25T09:00' };
      fields.mVerEnd = { value: '2026-12-26' };
      await ctx.saveTaskVersion('t1');
      eq('同版本号不同日期可再次升版', t.currentVersion, 'R1-2026-12-25');
      eq('版本记录数', t.versions.length, 3);
    } finally {
      ctx.loadData = origLoad; ctx.saveData = origSave;
      ctx.document.getElementById = origGet; ctx.hasArchivePath = origHasArch;
      ctx.showToast = origToast; ctx.closeModal = origClose; ctx.renderTasks = origRender;
    }
  }
  if (hasFn('deleteAttachmentFile')) {
    const origResolve = ctx.resolveArchiveDir, origFind = ctx.ghFindArchiveDirById;
    try {
      // 目录整个不存在（resolveArchiveDir 与按 ID 回查都找不到）→ 记录仍要清掉
      ctx.resolveArchiveDir = async () => null;
      ctx.ghFindArchiveDirById = async () => null;
      const it1 = { id: 'd1', date: '2026-12-07T09:44', attachments: [{ name: 'image.png', size: 1 }, { name: 'keep.pdf', size: 2 }] };
      const r1 = await ctx.deleteAttachmentFile(it1, 'image.png');
      eq('目录缺失时仍移除附件记录', it1.attachments.map(a => a.name), ['keep.pdf']);
      eq('目录缺失时 removedFromDisk=false', r1, { removedFromDisk: false });
      // 标准目录名对不上，但按 ID 回查能找到真实目录 → 磁盘文件也删掉
      let removedArgs = [];
      ctx.resolveArchiveDir = async () => null;
      ctx.ghFindArchiveDirById = async () => ({ name: 'old', handle: { removeEntry: async (n) => { removedArgs.push(n); } } });
      const it2 = { id: 'd2', attachments: [{ name: 'image.png' }] };
      const r2 = await ctx.deleteAttachmentFile(it2, 'image.png');
      eq('回查目录删除磁盘文件', removedArgs, ['image.png']);
      eq('回查目录 removedFromDisk=true', r2, { removedFromDisk: true });
      eq('回查目录后元数据清空', it2.attachments.length, 0);
      // 文件已不在（removeEntry 抛错）→ 元数据照常清理
      ctx.resolveArchiveDir = async () => ({ name: 'std', handle: { removeEntry: async () => { throw new Error('NotFoundError'); } } });
      const it3 = { id: 'd3', attachments: [{ name: 'image.png' }, { name: 'b.png' }] };
      const r3 = await ctx.deleteAttachmentFile(it3, 'image.png');
      eq('磁盘删除失败仍清理元数据', it3.attachments.map(a => a.name), ['b.png']);
      eq('磁盘删除失败 removedFromDisk=false', r3, { removedFromDisk: false });
    } finally {
      ctx.resolveArchiveDir = origResolve; ctx.ghFindArchiveDirById = origFind;
    }
  }
  if (hasFn('ghCleanMissingAttachments')) {
    const origLoad = ctx.loadData, origSave = ctx.saveData, origScan = ctx.ghScanArchiveIssues, origToast = ctx.showToast, origIssues = ctx._archiveIssues;
    try {
      let mem = {
        tasks: [], deliveryItems: [{ id: 'd1', attachments: [{ name: 'image.png' }] }],
        tempItems: [{ id: 't1', attachments: [{ name: 'ok.png' }, { name: 'image.png' }] }], holidays: []
      };
      ctx.loadData = () => JSON.parse(JSON.stringify(mem));
      ctx.saveData = (d) => { mem = JSON.parse(JSON.stringify(d)); return true; };
      ctx.ghScanArchiveIssues = async () => {};
      ctx.showToast = () => {};
      ctx._archiveIssues = { dirs: [], files: [
        { label: '交付件', kind: 'delivery', itemId: 'd1', names: ['image.png'], dirGone: true },
        { label: '临时', kind: 'temp', itemId: 't1', names: ['image.png'] }
      ] };
      await ctx.ghCleanMissingAttachments();
      eq('清理交付件缺失附件记录', mem.deliveryItems[0].attachments.length, 0);
      eq('清理临时事项缺失附件记录（保留正常附件）', mem.tempItems[0].attachments.map(a => a.name), ['ok.png']);
    } finally {
      ctx.loadData = origLoad; ctx.saveData = origSave; ctx.ghScanArchiveIssues = origScan; ctx.showToast = origToast; ctx._archiveIssues = origIssues;
    }
  }
  // ---------- 取消计划外 / 删除新版本后不再提示「计划外任务」 ----------
  if (hasFn('findPlannedUnplannedItem')) {
    const tOn = { id: 't1', currentVersion: 'R1-2026-12-29', unplanned: true };
    const d = { tempItems: [
      { id: 'a', sourceTaskId: 't1', status: 'planned', unplanned: true, version: 'R1-2026-12-29' },
      { id: 'b', sourceTaskId: 't1', status: 'planned', unplanned: true, version: 'R0' },
      { id: 'c', sourceTaskId: 't1', status: 'planned', unplanned: false, unplannedAdjusted: true, version: 'R1-2026-12-29' },
      { id: 'd', sourceTaskId: 't1', status: 'done', unplanned: true, version: 'R1-2026-12-29' },
    ] };
    eq('当前版本有效计划外事项', (ctx.findPlannedUnplannedItem(d, tOn) || {}).id, 'a');
    eq('任务取消计划外后返回空', ctx.findPlannedUnplannedItem(d, { id: 't1', currentVersion: 'R1-2026-12-29', unplanned: false }), null);
    eq('事项取消计划外（计划已调整）不算', ctx.findPlannedUnplannedItem({ tempItems: [{ id: 'x', sourceTaskId: 't1', status: 'planned', unplanned: false, version: 'R1-2026-12-29' }] }, tOn), null);
    eq('已删除旧版本的残留事项不算', ctx.findPlannedUnplannedItem({ tempItems: [{ id: 'y', sourceTaskId: 't1', status: 'planned', unplanned: true, version: 'R2-2026-12-30' }] }, tOn), null);
    eq('R0 无 version 字段的老数据可匹配', (ctx.findPlannedUnplannedItem({ tempItems: [{ id: 'w', sourceTaskId: 't1', status: 'planned', unplanned: true }] }, { id: 't1', currentVersion: 'R0', unplanned: true }) || {}).id, 'w');
  }
  if (hasFn('loadData')) {
    const prev = ctx.localStorage.getItem('task-temp-manager');
    try {
      ctx.localStorage.setItem('task-temp-manager', JSON.stringify({
        tasks: [{ id: 't1', projectName: 'P', taskName: 'T', startDate: '2026-12-01', plannedEndDate: '2026-12-31', status: '进行中', currentVersion: 'R0', unplanned: true, delayRecords: [], pauseRecords: [], versions: [{ version: 'R0', plannedEndDate: '2026-12-31', unplanned: true }] }],
        tempItems: [
          { id: 'keep', sourceTaskId: 't1', status: 'planned', version: 'R0', description: 'ok' },
          { id: 'orphan', sourceTaskId: 't1', status: 'planned', version: 'R1-2026-12-29', description: 'deleted version' },
          { id: 'done', sourceTaskId: 't1', status: 'done', version: 'R1-2026-12-29', description: 'history' },
          { id: 'manual', status: 'planned', description: 'manual no source' }
        ], deliveryItems: [], holidays: []
      }));
      const loaded = ctx.loadData();
      eq('loadData 清理已删版本的孤儿预期事项（保留当前版本/已发生/无来源）', loaded.tempItems.map(x => x.id), ['keep', 'done', 'manual']);
    } finally {
      if (prev === null) ctx.localStorage.removeItem('task-temp-manager'); else ctx.localStorage.setItem('task-temp-manager', prev);
    }
  }
  if (hasFn('completeTask')) {
    const origLoad = ctx.loadData, origOpen = ctx.openModal;
    try {
      let captured = '';
      ctx.openModal = (html) => { captured = html; };
      const mkTask = (unplanned) => ({ id: 't1', taskName: '布局图', status: '进行中', unplanned, currentVersion: 'R1-2026-12-29', plannedEndDate: '2026-12-31', versions: [] });
      const items = (unplanned) => [{ id: 'a', sourceTaskId: 't1', status: 'planned', unplanned, version: 'R1-2026-12-29', description: '[计划外] X 布局图' }];
      ctx.loadData = () => ({ tasks: [mkTask(false)], tempItems: items(true) });
      ctx.completeTask('t1');
      check('取消计划外后标记完成不显示计划外提示', !/计划外任务/.test(captured), captured.slice(0, 160));
      ctx.loadData = () => ({ tasks: [mkTask(true)], tempItems: items(true) });
      ctx.completeTask('t1');
      check('计划外+有效预期事项时正常显示提示', /计划外任务/.test(captured), '');
      ctx.loadData = () => ({ tasks: [mkTask(true)], tempItems: items(false) });
      ctx.completeTask('t1');
      check('预期事项已「计划已调整」时不显示提示', !/计划外任务/.test(captured), '');
      ctx.loadData = () => ({ tasks: [mkTask(true)], tempItems: [{ id: 'a', sourceTaskId: 't1', status: 'planned', unplanned: true, version: 'R2-2026-12-30', description: '[计划外] X 布局图' }] });
      ctx.completeTask('t1');
      check('只剩旧版本残留事项时不显示提示', !/计划外任务/.test(captured), '');
    } finally { ctx.loadData = origLoad; ctx.openModal = origOpen; }
  }
  if (hasFn('deleteTaskVersion')) {
    const origLoad = ctx.loadData, origSave = ctx.saveData, origConfirm = ctx.confirm, origClose = ctx.closeModal, origToast = ctx.showToast, origRender = ctx.renderTasks, origDelFolder = ctx.deleteAttachmentsFolder;
    try {
      let mem = {
        tasks: [{ id: 't1', projectName: 'P', taskName: '布局图', startDate: '2026-12-01', plannedEndDate: '2026-12-31', status: '进行中', unplanned: true, currentVersion: 'R1-2026-12-29', delayRecords: [{ id: 'r1', type: 'version', version: 'R1-2026-12-29' }, { id: 'r2', type: 'delay', version: 'R1-2026-12-29' }, { id: 'r3', type: 'complete', date: '2026-12-10' }], pauseRecords: [], versions: [{ version: 'R0', plannedEndDate: '2026-12-20', unplanned: false }, { version: 'R1-2026-12-29', plannedEndDate: '2026-12-31', unplanned: true }] }],
        tempItems: [
          { id: 'a', sourceTaskId: 't1', status: 'planned', unplanned: true, version: 'R1-2026-12-29' },
          { id: 'b', sourceTaskId: 't1', status: 'done', unplanned: true, version: 'R1-2026-12-29' },
          { id: 'c', sourceTaskId: 't1', status: 'planned', unplanned: true, version: 'R0' },
        ], deliveryItems: [], holidays: []
      };
      ctx.loadData = () => mem; ctx.saveData = (d) => { mem = d; return true; };
      ctx.confirm = () => true; ctx.closeModal = () => {}; ctx.showToast = () => {}; ctx.renderTasks = () => {};
      ctx.deleteAttachmentsFolder = async () => {};
      await ctx.deleteTaskVersion('t1', 'R1-2026-12-29');
      const t = mem.tasks[0];
      eq('删除版本后当前版本回退', t.currentVersion, 'R0');
      eq('删除版本后任务计划外标记回退', t.unplanned, false);
      eq('该版本预期事项随版本删除（已发生的保留）', mem.tempItems.map(x => x.id), ['b', 'c']);
      check('该版本延期记录移除', t.delayRecords.every(r => r.version !== 'R1-2026-12-29'), t.delayRecords);
    } finally {
      ctx.loadData = origLoad; ctx.saveData = origSave; ctx.confirm = origConfirm; ctx.closeModal = origClose;
      ctx.showToast = origToast; ctx.renderTasks = origRender; ctx.deleteAttachmentsFolder = origDelFolder;
    }
  }
  if (hasFn('saveTaskVersionEdit')) {
    const origLoad = ctx.loadData, origSave = ctx.saveData, origClose = ctx.closeModal, origToast = ctx.showToast, origRender = ctx.renderTasks, origGet = ctx.document.getElementById;
    try {
      let mem = {
        tasks: [{ id: 't1', projectName: 'P', taskName: '布局图', startDate: '2026-12-01', plannedEndDate: '2026-12-31', status: '进行中', unplanned: true, currentVersion: 'R1-2026-12-29', delayRecords: [], pauseRecords: [], versions: [{ version: 'R0', date: '2026-12-01', plannedEndDate: '2026-12-20', unplanned: false }, { version: 'R1-2026-12-29', date: '2026-12-29', plannedEndDate: '2026-12-31', unplanned: true }] }],
        tempItems: [{ id: 'a', sourceTaskId: 't1', status: 'planned', unplanned: true, version: 'R1-2026-12-29', description: '[计划外] P 布局图' }],
        deliveryItems: [], holidays: []
      };
      const fields = { mVerEditDate: { value: '2026-12-29' }, mVerEditEnd: { value: '2026-12-31' }, mVerEditNote: { value: '' }, mVerEditUnplanned: { checked: false } };
      ctx.loadData = () => mem; ctx.saveData = (d) => { mem = d; return true; };
      ctx.closeModal = () => {}; ctx.showToast = () => {}; ctx.renderTasks = () => {};
      ctx.document.getElementById = (id) => fields[id] || null;
      await ctx.saveTaskVersionEdit('t1', 'R1-2026-12-29');
      eq('编辑版本取消计划外→任务标记同步', mem.tasks[0].unplanned, false);
      eq('编辑版本取消计划外→该版预期事项变「计划已调整」', [mem.tempItems[0].unplanned, mem.tempItems[0].unplannedAdjusted], [false, true]);
      check('取消后不再被当成有效计划外事项', ctx.findPlannedUnplannedItem(mem, mem.tasks[0]) === null, '');
    } finally {
      ctx.loadData = origLoad; ctx.saveData = origSave; ctx.closeModal = origClose; ctx.showToast = origToast;
      ctx.renderTasks = origRender; ctx.document.getElementById = origGet;
    }
  }
}

runAsyncTests().then(() => {
  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
}).catch(err => {
  console.error(err);
  process.exit(1);
});
