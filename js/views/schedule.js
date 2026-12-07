import { state, isMom, memberName, subjects, subjectOf, OTHER_SUBJECT } from '../state.js';
import { esc, modal, toast, showError, chipChecks, chipRadios, subjectChips, confirmDialog } from '../ui.js';
import { watchTasksRange, createTasks, kidUpdateTask, momSaveTask, deleteTask, watchUnscheduled, createWeeklyTask, scheduleWeekly, moveWeeklyTo, unscheduleWeekly } from '../store/tasks.js';
import { watchEvents, eventsOn, saveEvent, skipEventOn, deleteEvent } from '../store/events.js';
import { todayStr, addDays, weekStart, range, labelMD, weekday, isDateStr, WEEKDAYS, dueTag } from '../utils/date.js';
import { TASK_STATUS } from './home.js';
import { backfillTask, BACKFILL_DAYS } from '../store/checklist.js';

const WD_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const timeRange = (e) => (e.start ? `${e.start}${e.end ? '–' + e.end : ''}` : '');
const subjectList = () => [...subjects(), OTHER_SUBJECT];

/** 進度排程：週視圖／兩週視圖，含課程（沒有點數）與科目顏色 */
export function mountSchedule(el, { kid }) {
  const today = todayStr();
  let span = Number(localStorage.getItem('kp.span')) === 14 ? 14 : 7;
  let start = weekStart(today);
  let tasks = null;
  let events = [];
  let unscheduled = [];
  let unsubTasks = null;
  const mom = isMom();

  const days = () => range(start, span);

  function subscribe() {
    unsubTasks && unsubTasks();
    tasks = null;
    draw();
    unsubTasks = watchTasksRange(kid, start, addDays(start, span - 1), (list) => { tasks = list; draw(); }, (e) => showError(e, '讀取排程'));
  }
  const unsubEvents = watchEvents(kid, (l) => { events = l; draw(); }, (e) => showError(e, '讀取課程'));
  const unsubUnsched = watchUnscheduled(kid, (l) => { unscheduled = l; draw(); }, (e) => showError(e, '讀取本週進度'));

  function draw() {
    const ds = days();
    const end = ds[ds.length - 1];
    const inRange = today >= start && today <= end;
    el.innerHTML = `
      <div class="page-head">
        <h1>📅 ${esc(memberName(kid))}的行程</h1>
        <div class="btn-row">
          ${mom ? `<button class="btn btn-ghost" data-act="newEvent" data-date="${inRange ? today : start}">＋ 課程</button>
            <button class="btn btn-ghost" data-act="newWeekly" data-date="${inRange ? today : start}">＋ 本週進度</button>` : ''}
          <button class="btn btn-primary" data-act="new" data-date="${inRange ? today : start}">＋ 進度</button>
        </div>
      </div>
      <div class="sched-bar card">
        <button class="icon-btn big" data-act="prev" aria-label="上一段">‹</button>
        <div class="sched-range">${labelMD(start)} – ${labelMD(end)}</div>
        <button class="icon-btn big" data-act="next" aria-label="下一段">›</button>
        <div class="seg">
          <button class="${span === 7 ? 'active' : ''}" data-act="span" data-span="7">一週</button>
          <button class="${span === 14 ? 'active' : ''}" data-act="span" data-span="14">兩週</button>
        </div>
        ${!inRange ? '<button class="btn btn-sm btn-ghost" data-act="today">本週</button>' : ''}
      </div>
      <div class="legend">${subjects().map((s) => `<span class="legend-item"><i class="dot" style="background:${esc(s.color)}"></i>${esc(s.name)}</span>`).join('')}
        <span class="legend-item"><i class="dot ring"></i>課程（無點數）</span></div>
      ${trayHtml(end)}
      ${mom ? '' : '<p class="muted small hint">你可以自己安排進度，送出後會等媽媽確認喔！</p>'}
      <div class="week-grid span-${span}">${ds.map(dayCard).join('')}</div>`;
  }

  function dayCard(d) {
    const list = (tasks || []).filter((t) => t.date === d);
    const evs = eventsOn(events, d);
    const wd = weekday(d);
    const empty = !list.length && !evs.length;
    return `
      <div class="day ${d === today ? 'is-today' : ''} ${d < today ? 'is-past' : ''} ${wd === 0 || wd === 6 ? 'is-weekend' : ''}">
        <div class="day-head">
          <span class="day-label">${labelMD(d)}</span>
          <button class="icon-btn add" data-act="${mom ? 'addMenu' : 'new'}" data-date="${d}" aria-label="在 ${labelMD(d)} 新增">＋</button>
        </div>
        ${tasks === null ? '<div class="day-empty">…</div>' : empty ? '<div class="day-empty">—</div>' : `
          <ul class="day-tasks">
            ${evs.map((e) => `<li><button class="event" style="--s:${esc(subjectOf(e.subject).color)}" data-act="openEvent" data-id="${e.id}" data-date="${d}">
              <span class="event-time">🕒 ${esc(timeRange(e))}</span><span class="task-title">${esc(e.title)}</span></button></li>`).join('')}
            ${list.map((t) => `<li><button class="task task-${t.status}" style="--s:${esc(subjectOf(t.subject).color)}" data-act="open" data-id="${t.id}">
              <span class="task-title">${esc(t.title)}</span>
              <span class="task-meta">${t.dueTime ? `<span class="tag">⏰ ${esc(t.dueTime)} 前</span>` : ''}${t.due && !t.itemApproved && t.status === 'approved' ? dueTag(t.due, today) : ''}${t.carriedFrom && t.carriedFrom.length ? `<span class="tag tag-bad">⏰ 順延${t.carryCount > 1 ? ` ${t.carryCount} 次` : ''}</span>` : ''}${t.kind === 'weekly' ? '<span class="tag">📦 本週</span>' : ''}<span class="subj-tag">${esc(subjectOf(t.subject).name)}</span>${TASK_STATUS[t.status] || ''}${t.points ? `<span class="pts sm">+${t.points}</span>` : ''}${t.momNote ? '<span title="媽媽的建議">💬</span>' : ''}${t.createdBy === 'kid' ? '<span class="tag">自己排</span>' : ''}</span>
            </button></li>`).join('')}
          </ul>`}
      </div>`;
  }

  // ---------- 本週進度（待安排） ----------
  const isOverdue = (t) => t.weekEnd < today;
  function trayHtml(end) {
    const list = unscheduled.filter((t) => isOverdue(t) || (t.week <= end && t.weekEnd >= start));
    if (!list.length) return '';
    // 依科目排序（照設定中的科目順序，「其他」排最後），同科目再依新增順序
    const order = new Map(subjects().map((x, i) => [x.id, i]));
    const rank = (t) => (order.has(t.subject) ? order.get(t.subject) : 999);
    const byWeek = new Map();
    list.forEach((t) => { if (!byWeek.has(t.week)) byWeek.set(t.week, []); byWeek.get(t.week).push(t); });
    byWeek.forEach((ts) => ts.sort((a, b) => rank(a) - rank(b)));
    return `
      <section class="card tray">
        <h2>📦 ${mom ? '還沒排日期的本週進度' : '本週待安排'} <span class="badge">${list.length}</span></h2>
        <p class="muted small">${mom ? '孩子會自己排到這週的某一天；你也可以直接指定。' : '點一下，選這週要做的那一天！'}</p>
        ${[...byWeek].map(([wk, ts]) => `
          <div class="tray-week">${isOverdue(ts[0]) ? '<span class="tag tag-bad">逾期未安排</span>' : ''} ${labelMD(wk)} – ${labelMD(ts[0].weekEnd)}</div>
          <div class="tray-items">${ts.map((t) => `
            <button class="task tray-item ${isOverdue(t) ? 'is-overdue' : ''}" style="--s:${esc(subjectOf(t.subject).color)}" data-act="tray" data-id="${t.id}">
              <span class="task-title">${esc(t.title)}</span>
              <span class="task-meta"><span class="subj-tag">${esc(subjectOf(t.subject).name)}</span>${t.points ? `<span class="pts sm">+${t.points}</span>` : ''}${t.due ? dueTag(t.due, today) : ''}</span>
            </button>`).join('')}</div>`).join('')}
      </section>`;
  }

  const weekDays = (t) => range(t.week, 7);
  /** 媽媽可以把本週進度移到的週：從「這一項原本那週」和「本週」較早的一週，到本週之後 4 週 */
  function weekOptions(cur) {
    const thisW = weekStart(today);
    // 媽媽可以把進度移回前 4 週（例如照實際完成的那天補登）
    const back = addDays(thisW, -28);
    const from = cur && cur < back ? cur : back;
    const out = [];
    for (let w = from; w <= addDays(thisW, 28); w = addDays(w, 7)) {
      const tag = w === thisW ? '本週 ' : w === addDays(thisW, 7) ? '下週 ' : w === addDays(thisW, -7) ? '上週 ' : w < thisW ? '已過 ' : '';
      out.push({ value: w, label: `${tag}${labelMD(w)}–${labelMD(addDays(w, 6))}` });
    }
    return out;
  }
  const weekSelect = (cur) => `<select class="select" name="week">${weekOptions(cur).map((o) => `<option value="${o.value}" ${o.value === cur ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;

  /** 把還沒排日期的本週進度換到其他週 */
  async function moveToWeek(t) {
    const r = await modal({
      title: `「${t.title}」換到哪一週？`,
      html: `<label class="field"><span>哪一週</span>${weekSelect(t.week)}</label><p class="muted small">換週後孩子要在新的那週自己排日期。</p>`,
      buttons: [{ id: 'cancel', label: '取消' }, { id: 'ok', label: '換週', kind: 'primary' }],
      validate: (id, d) => (id === 'ok' && t.due && t.due < d.week ? `期限（${labelMD(t.due)}）早於那一週，請先修改期限` : null)
    });
    if (r.id !== 'ok' || r.data.week === t.week) return;
    await moveWeeklyTo(t.id, r.data.week, addDays(r.data.week, 6));
    toast(`已換到 ${labelMD(r.data.week)} 那週`, 'ok');
  }

  async function newWeekly(date) {
    const thisWeek = weekStart(date < today ? today : date);
    const weeks = [thisWeek, addDays(thisWeek, 7)].map((w) => ({ value: w, label: `${w === weekStart(today) ? '本週' : w === addDays(weekStart(today), 7) ? '下週' : ''} ${labelMD(w)}–${labelMD(addDays(w, 6))}` }));
    const r = await modal({
      title: '新增本週進度',
      html: `
        <p class="muted small">只訂內容和點數，由孩子自己排到這週的某一天。</p>
        <div class="field"><span>哪一週</span>${chipRadios('week', weeks, thisWeek)}</div>
        <div class="field"><span>科目</span>${subjectChips('subject', subjectList(), '')}</div>
        <label class="field"><span>要做什麼？</span><input name="title" maxlength="60" placeholder="例如：數學習作 p.12–20"></label>
        <label class="field"><span>完成可得點數</span><input name="points" type="number" inputmode="numeric" min="0" max="999" value="${state.settings.defaultTaskPoints ?? 1}"></label>
        <label class="field"><span>期限（選填）</span><input name="due" type="date" value="${esc('')}"><span class="field-hint">有期限的作業會在期限前兩天開始提醒；過了期限還沒完成會通知媽媽。</span></label>
        <label class="field"><span>指定完成時間（選填）</span><input name="dueTime" type="time" value="${esc('')}"><span class="field-hint">超過這個時間才送出：點數減半，當天也不能拿全部完成的獎勵。時間前 30 分鐘會提醒孩子。</span></label>
        <label class="field"><span>說明（選填）</span><textarea name="note" rows="2" maxlength="200"></textarea></label>`,
      buttons: [{ id: 'cancel', label: '取消' }, { id: 'more', label: '新增並繼續' }, { id: 'ok', label: '新增', kind: 'primary' }],
      validate: (id, d) => {
        if (id === 'cancel') return null;
        if (!d.title) return '請輸入內容';
        if (!(Number(d.points) >= 0)) return '點數必須是 0 以上的數字';
        if (d.due && d.due < d.week) return '期限不能早於那一週的週一';
        return null;
      }
    });
    if (r.id === 'cancel') return;
    try {
      await createWeeklyTask(kid, r.data.week, addDays(r.data.week, 6), { title: r.data.title, note: r.data.note, subject: r.data.subject || '', points: Math.round(Number(r.data.points) || 0), due: r.data.due || '', dueTime: r.data.dueTime || '' });
      toast('已新增本週進度 📦', 'ok');
      if (r.id === 'more') newWeekly(r.data.week);
    } catch (e) { showError(e, '新增失敗'); }
  }

  /** 選一天（本週進度用）。minDate 之前的日子不能選 */
  async function pickDay(t, minDate, extraButtons = []) {
    // 媽媽：這週每一天都能選（包括已經過去的日子、期限之後），照實際完成的那天排
    const opts = weekDays(t).filter((d) => mom || (d >= minDate && (!t.due || d <= t.due))).map((d) => ({ value: d, label: labelMD(d) }));
    if (!opts.length) { toast(t.due && t.due < today ? '已經過了期限，請媽媽處理' : '這週已經過完了'); return { id: 'cancel' }; }
    return modal({
      title: `「${t.title}」要排在哪一天？`,
      html: `<p><span class="subj-tag" style="--s:${esc(subjectOf(t.subject).color)}">${esc(subjectOf(t.subject).name)}</span> ${t.points ? `<span class="pts">+${t.points}</span>` : ''}</p>
        ${t.note ? `<p class="pre muted">${esc(t.note)}</p>` : ''}
        ${chipRadios('date', opts, t.date && opts.some((o) => o.value === t.date) ? t.date : null)}
        ${t.due ? `<p>${dueTag(t.due, today)}${mom ? (t.due < today ? '　孩子已經不能自己排；你可以照實際完成的日子排' : '') : '　只能排在期限當天或之前'}</p>` : ''}
        ${mom ? '' : '<p class="muted small">⚠️ 想清楚再排喔！排好之後不能自己改日期，只有媽媽可以退回重排。</p>'}`,
      buttons: [...extraButtons, { id: 'ok', label: '排好了', kind: 'primary' }],
      validate: (id, d) => (id === 'ok' && !d.date ? '請選一天' : null)
    });
  }

  async function openTray(t) {
    try {
      if (!mom) {
        if (isOverdue(t)) return toast('這項已經過了那一週，等媽媽處理喔');
        const r = await pickDay(t, today, [{ id: 'cancel', label: '等一下再排' }]);
        if (r.id === 'ok') { await scheduleWeekly(t.id, r.data.date); toast(`排在 ${labelMD(r.data.date)} 了 👍`, 'ok'); }
        return;
      }
      if (isOverdue(t)) {
        const thisW = weekStart(today);
        const r = await modal({
          title: `逾期未安排：${t.title}`,
          html: `<p class="muted">這是 ${labelMD(t.week)}–${labelMD(t.weekEnd)} 那週的進度，孩子沒有排日期。</p>`,
          buttons: [{ id: 'delete', label: '刪除', kind: 'danger' }, { id: 'edit', label: '修改內容／排日期' }, { id: 'next', label: '移到下週' }, { id: 'this', label: '移到本週', kind: 'primary' }]
        });
        if (r.id === 'edit') return openMomEdit(t);
        if (r.id === 'this') { await moveWeeklyTo(t.id, thisW, addDays(thisW, 6)); toast('已移到本週'); }
        if (r.id === 'next') { await moveWeeklyTo(t.id, addDays(thisW, 7), addDays(thisW, 13)); toast('已移到下週'); }
        if (r.id === 'delete' && await confirmDialog(`刪除「${t.title}」？`, { danger: true, okLabel: '刪除' })) await deleteTask(t.id);
        return;
      }
      const r = await pickDay(t, t.week, [{ id: 'edit', label: '修改內容' }, { id: 'move', label: '換到其他週' }]);
      if (r.id === 'ok') { await scheduleWeekly(t.id, r.data.date); toast(`已排在 ${labelMD(r.data.date)}`, 'ok'); }
      if (r.id === 'edit') await openMomEdit(t);
      if (r.id === 'move') await moveToWeek(t);
    } catch (e) { showError(e); }
  }

  /** 小孩點已排好的本週進度：排定後不能自己改日期，要改請媽媽退回 */
  async function openKidWeekly(t) {
    await modal({
      title: t.title,
      html: `<p><span class="subj-tag" style="--s:${esc(subjectOf(t.subject).color)}">${esc(subjectOf(t.subject).name)}</span>
        📦 本週進度・排在 ${labelMD(t.date)} ${t.points ? `<span class="pts">+${t.points}</span>` : ''}</p>
        ${t.note ? `<p class="pre">${esc(t.note)}</p>` : ''}${t.momNote ? `<div class="advice">💬 媽媽的建議：${esc(t.momNote)}</div>` : ''}
        <p class="muted small">🔒 日期排好就不能自己改了。真的需要改的話，請媽媽退回重排。</p>`,
      buttons: [{ id: 'ok', label: '好', kind: 'primary' }]
    });
  }

  // ---------- 進度 ----------
  const dateOptions = () => days().map((d) => ({ value: d, label: labelMD(d) }));

  async function openNew(date) {
    const r = await modal({
      title: mom ? '安排新進度' : '我要安排進度',
      multi: ['dates'],
      html: `
        <div class="field"><span>科目</span>${subjectChips('subject', subjectList(), '')}</div>
        <label class="field"><span>要做什麼？</span><input name="title" maxlength="60" required placeholder="例如：數學習作 p.12-13"></label>
        <div class="field"><span>哪幾天？（可多選）</span>${chipChecks('dates', dateOptions(), [date])}</div>
        ${mom ? `<label class="field"><span>完成可得點數</span><input name="points" type="number" inputmode="numeric" min="0" max="999" value="${state.settings.defaultTaskPoints ?? 1}"></label>
          <label class="field"><span>期限（選填）</span><input name="due" type="date" value="${esc('')}"><span class="field-hint">有期限的作業會在期限前兩天開始提醒；過了期限還沒完成會通知媽媽。</span></label>
        <label class="field"><span>指定完成時間（選填）</span><input name="dueTime" type="time" value="${esc('')}"><span class="field-hint">超過這個時間才送出：點數減半，當天也不能拿全部完成的獎勵。時間前 30 分鐘會提醒孩子。</span></label>` : ''}
        <label class="field"><span>說明（選填）</span><textarea name="note" rows="2" maxlength="200"></textarea></label>`,
      buttons: [{ id: 'cancel', label: '取消' }, { id: 'ok', label: mom ? '新增' : '送出給媽媽確認', kind: 'primary' }],
      validate: (id, d) => {
        if (id !== 'ok') return null;
        if (!d.title) return '請輸入內容';
        if (!d.dates.length) return '請至少選一天';
        if (mom && !(Number(d.points) >= 0)) return '點數必須是 0 以上的數字';
        return null;
      }
    });
    if (r.id !== 'ok') return;
    try {
      await createTasks(kid, r.data.dates, { title: r.data.title, note: r.data.note, subject: r.data.subject || '', points: Math.round(Number(r.data.points) || 0), due: r.data.due || '', dueTime: r.data.dueTime || '' }, mom);
      toast(mom ? `已新增 ${r.data.dates.length} 天的進度` : '已送出，等媽媽確認 👍', 'ok');
    } catch (e) { showError(e, '新增失敗'); }
  }

  async function openTask(t) {
    if (mom) return openMomEdit(t);
    if (t.kind === 'weekly') return openKidWeekly(t);
    const editable = t.createdBy === 'kid' && t.status === 'pending';
    const advice = t.momNote ? `<div class="advice">💬 媽媽的建議：${esc(t.momNote)}</div>` : '';
    if (!editable) {
      await modal({
        title: t.title,
        html: `<p><span class="subj-tag" style="--s:${esc(subjectOf(t.subject).color)}">${esc(subjectOf(t.subject).name)}</span> ${labelMD(t.date)} ${TASK_STATUS[t.status] || ''} ${t.points ? `<span class="pts">+${t.points}</span>` : ''}</p>
          ${t.note ? `<p class="pre">${esc(t.note)}</p>` : ''}${advice}`,
        buttons: [{ id: 'ok', label: '好', kind: 'primary' }]
      });
      return;
    }
    const r = await modal({
      title: '修改我的進度',
      html: `${advice}
        <div class="field"><span>科目</span>${subjectChips('subject', subjectList(), t.subject || '')}</div>
        <label class="field"><span>要做什麼？</span><input name="title" maxlength="60" value="${esc(t.title)}"></label>
        <label class="field"><span>日期</span><input name="date" type="date" value="${t.date}"></label>
        <label class="field"><span>說明</span><textarea name="note" rows="2" maxlength="200">${esc(t.note)}</textarea></label>`,
      buttons: [{ id: 'delete', label: '刪除', kind: 'danger' }, { id: 'ok', label: '儲存', kind: 'primary' }],
      validate: (id, d) => (id === 'ok' && (!d.title || !isDateStr(d.date)) ? '請填寫內容與日期' : null)
    });
    try {
      if (r.id === 'ok') { await kidUpdateTask(t.id, r.data); toast('已更新', 'ok'); }
      if (r.id === 'delete' && await confirmDialog(`刪除「${t.title}」？`, { danger: true, okLabel: '刪除' })) await deleteTask(t.id);
    } catch (e) { showError(e); }
  }

  async function openMomEdit(t) {
    const statusText = { pending: '⏳ 小孩安排，等你確認', approved: '✓ 已確認', rejected: '↩ 已退回' }[t.status];
    const r = await modal({
      title: '進度詳情',
      html: `
        <p class="muted">${statusText}${t.createdBy === 'kid' ? '（小孩自己排的）' : ''}</p>
        <div class="field"><span>科目</span>${subjectChips('subject', subjectList(), t.subject || '')}</div>
        <label class="field"><span>內容</span><input name="title" maxlength="60" value="${esc(t.title)}"></label>
        <div class="field-row">
          <label class="field"><span>日期</span><input name="date" type="date" value="${t.date}" ${t.kind === 'weekly' ? `min="${t.week}" max="${t.weekEnd}"` : ''}></label>
          <label class="field"><span>點數</span><input name="points" type="number" inputmode="numeric" min="0" max="999" value="${t.points || (t.status === 'pending' ? state.settings.defaultTaskPoints ?? 1 : 0)}"></label>
        </div>
        ${t.kind === 'weekly' ? (t.itemApproved ? `<p class="field-hint" style="margin:-6px 0 12px">📦 本週進度（${labelMD(t.week)}～${labelMD(t.weekEnd)}）：已經入帳，不能換週</p>`
          : `<label class="field"><span>📦 哪一週</span>${weekSelect(t.week)}<span class="field-hint">日期可留空讓孩子自己排；換週時，日期不在新的那週會清空，由孩子重新排。</span></label>`) : ''}
        <label class="field"><span>期限（選填）</span><input name="due" type="date" value="${esc(t.due || '')}"><span class="field-hint">有期限的作業會在期限前兩天開始提醒；過了期限還沒完成會通知媽媽。</span></label>
        <label class="field"><span>指定完成時間（選填）</span><input name="dueTime" type="time" value="${esc(t.dueTime || '')}"><span class="field-hint">超過這個時間才送出：點數減半，當天也不能拿全部完成的獎勵。時間前 30 分鐘會提醒孩子。</span></label>
        <label class="field"><span>說明</span><textarea name="note" rows="2" maxlength="200">${esc(t.note)}</textarea></label>
        <label class="field"><span>💬 給孩子的建議（孩子看得到）</span><textarea name="momNote" rows="2" maxlength="200">${esc(t.momNote)}</textarea></label>
        ${t.itemApproved ? '' : `<div class="bf-box">
          <label class="switch-row"><span>✓ 這天已經完成了（補登）</span><span class="switch"><input type="checkbox" name="backfill"><span></span></span></label>
          <span class="field-hint">選好上面的日期再打開：記成那天準時完成並入帳。限前 ${BACKFILL_DAYS} 天內的日期；今天的請在清單上核可。</span>
          <input class="cnote" name="bfNote" maxlength="200" placeholder="補登原因（選填），例如：當天有做，忘了按">
        </div>`}`,
      buttons: [
        { id: 'delete', label: '刪除', kind: 'danger' },
        t.kind === 'weekly'
          ? (t.date && !t.itemApproved ? [{ id: 'unschedule', label: '退回重排' }] : [])
          : [{ id: 'reject', label: '退回' }],
        { id: 'ok', label: t.status === 'approved' ? '儲存' : '確認並儲存', kind: 'primary' }
      ].flat(),
      onOpen: (w) => {
        const sel = w.querySelector('select[name=week]');
        const dateIn = w.querySelector('input[name=date]');
        if (!sel || !dateIn) return;
        sel.addEventListener('change', () => {
          const wk = sel.value, end = addDays(wk, 6);
          dateIn.min = wk; dateIn.max = end;
          if (dateIn.value && (dateIn.value < wk || dateIn.value > end)) dateIn.value = '';
        });
      },
      validate: (id, d) => {
        if (id === 'delete' || id === 'unschedule') return null;
        if (t.kind === 'weekly') {
          if (!d.title) return '請填寫內容';
          const wk = d.week || t.week;
          if (d.date && (!isDateStr(d.date) || d.date < wk || d.date > addDays(wk, 6))) return '日期要在選的那一週內，或留空讓孩子自己排';
          // 期限有改才檢查（已經過期限、照實際完成日期補排的作業，期限維持原樣也能存）
          if (d.due && d.due !== (t.due || '') && d.due < wk) return '期限不能早於那一週的週一';
        } else if (!d.title || !isDateStr(d.date)) return '請填寫內容與日期';
        if (!(Number(d.points) >= 0)) return '點數必須是 0 以上的數字';
        if (d.backfill === 'on' && id === 'ok') {
          if (!isDateStr(d.date)) return '補登要先選完成的日期';
          if (d.date >= today) return '今天（或之後）的請在清單上勾選核可，不用補登';
          if (d.date < addDays(today, -BACKFILL_DAYS)) return `只能補登前 ${BACKFILL_DAYS} 天內的日期`;
        }
        return null;
      }
    });
    if (r.id === 'cancel') return;
    try {
      if (r.id === 'delete') {
        if (await confirmDialog(`刪除「${t.title}」？`, { danger: true, okLabel: '刪除' })) { await deleteTask(t.id); toast('已刪除'); }
        return;
      }
      if (r.id === 'unschedule') {
        await unscheduleWeekly(t, r.data.momNote || '');
        toast('已退回，孩子可以重新排日期');
        return;
      }
      const moved = t.kind === 'weekly' && r.data.week && r.data.week !== t.week;
      const patch = { ...(moved ? { week: r.data.week, weekEnd: addDays(r.data.week, 6) } : {}), title: r.data.title, date: r.data.date, note: r.data.note, momNote: r.data.momNote, subject: r.data.subject || '', points: Math.round(Number(r.data.points) || 0), due: r.data.due || '', dueTime: r.data.dueTime || '' };
      await momSaveTask(t.id, patch, r.id === 'reject' ? 'rejected' : 'approved');
      if (r.id === 'ok' && r.data.backfill === 'on') {
        const res = await backfillTask({ ...t, ...patch, id: t.id }, r.data.date, r.data.bfNote);
        toast(`已補登：${labelMD(r.data.date)} 完成「${patch.title}」${res.added ? ` +${res.added}` : ''}`, 'ok');
        return;
      }
      toast(r.id === 'reject' ? '已退回' : moved ? `已換到 ${labelMD(r.data.week)} 那週${r.data.date ? '' : '，等孩子排日期'}` : '已確認', 'ok');
    } catch (e) { showError(e); }
  }

  // ---------- 課程 ----------
  async function openEventForm(ev, date) {
    const repeat = ev ? ev.repeat : 'weekly';
    const wds = ev ? (ev.weekdays || []) : [weekday(date)];
    const r = await modal({
      title: ev ? '修改課程' : `新增${memberName(kid)}的課程`,
      multi: ['weekdays'],
      html: `
        <p class="muted small">課程是固定的行程（例如才藝課），不會有點數，也不會出現在每日清單。</p>
        <div class="field"><span>科目／類別</span>${subjectChips('subject', subjectList(), ev ? ev.subject || '' : '')}</div>
        <label class="field"><span>課程名稱</span><input name="title" maxlength="40" value="${esc(ev?.title || '')}" placeholder="例如：朱宗慶打擊樂"></label>
        <div class="field-row">
          <label class="field"><span>開始時間</span><input name="start" type="time" value="${esc(ev?.start || '16:00')}"></label>
          <label class="field"><span>結束時間</span><input name="end" type="time" value="${esc(ev?.end || '17:00')}"></label>
        </div>
        <div class="field"><span>重複</span>${chipRadios('repeat', [{ value: 'weekly', label: '每週固定' }, { value: 'once', label: '只有一天' }], repeat)}</div>
        <div class="when-weekly">
          <div class="field"><span>每週哪幾天？</span>${chipChecks('weekdays', WD_ORDER.map((d) => ({ value: String(d), label: WEEKDAYS[d] })), wds.map(String))}</div>
          <div class="field-row">
            <label class="field"><span>從哪天開始</span><input name="from" type="date" value="${esc(ev?.from || date)}"></label>
            <label class="field"><span>結束日（選填）</span><input name="until" type="date" value="${esc(ev?.until || '')}"></label>
          </div>
        </div>
        <label class="field when-once"><span>日期</span><input name="date" type="date" value="${esc(ev?.date || date)}"></label>
        <label class="field"><span>備註（選填）</span><input name="note" maxlength="100" value="${esc(ev?.note || '')}" placeholder="例如：記得帶鼓棒"></label>`,
      buttons: [...(ev ? [{ id: 'delete', label: '刪除', kind: 'danger' }] : [{ id: 'cancel', label: '取消' }]), { id: 'ok', label: '儲存', kind: 'primary' }],
      onOpen: (w) => {
        const sync = () => {
          const once = w.querySelector('input[name=repeat]:checked')?.value === 'once';
          w.querySelector('.when-weekly').hidden = once;
          w.querySelector('.when-once').hidden = !once;
        };
        w.addEventListener('change', (e) => {
          if (e.target.name === 'repeat') sync();
          const title = w.querySelector('input[name=title]');
          if (e.target.name === 'subject' && !title.value) title.value = subjectOf(e.target.value).id ? subjectOf(e.target.value).name : '';
        });
        sync();
      },
      validate: (id, d) => {
        if (id !== 'ok') return null;
        if (!d.title) return '請輸入課程名稱';
        if (!d.start) return '請輸入開始時間';
        if (d.end && d.end <= d.start) return '結束時間要比開始時間晚';
        if (d.repeat === 'weekly' && !d.weekdays.length) return '請選擇每週哪幾天';
        if (d.repeat === 'weekly' && !isDateStr(d.from)) return '請選擇開始日期';
        if (d.repeat === 'weekly' && d.until && d.until < d.from) return '結束日期要在開始日期之後';
        if (d.repeat === 'once' && !isDateStr(d.date)) return '請選擇日期';
        return null;
      }
    });
    try {
      if (r.id === 'delete') {
        if (await confirmDialog(`刪除整個課程「${ev.title}」？（所有日期都會移除）`, { danger: true, okLabel: '刪除' })) { await deleteEvent(ev.id); toast('已刪除'); }
      } else if (r.id === 'ok') {
        const d = r.data;
        await saveEvent(ev?.id, kid, d.repeat === 'once'
          ? { title: d.title, subject: d.subject || '', start: d.start, end: d.end, note: d.note, repeat: 'once', date: d.date, weekdays: [], from: '', until: '' }
          : { title: d.title, subject: d.subject || '', start: d.start, end: d.end, note: d.note, repeat: 'weekly', date: '', weekdays: d.weekdays.map(Number), from: d.from, until: d.until || '' });
        toast('課程已儲存', 'ok');
      }
    } catch (e) { showError(e, '儲存失敗'); }
  }

  async function openEvent(ev, date) {
    const info = `
      <p><span class="subj-tag" style="--s:${esc(subjectOf(ev.subject).color)}">${esc(subjectOf(ev.subject).name)}</span>
        ${labelMD(date)} 🕒 ${esc(timeRange(ev))}</p>
      <p class="muted small">${ev.repeat === 'weekly' ? `每週${(ev.weekdays || []).sort((a, b) => WD_ORDER.indexOf(a) - WD_ORDER.indexOf(b)).map((d) => WEEKDAYS[d]).join('、')}` : '單次課程'}</p>
      ${ev.note ? `<p class="pre">📝 ${esc(ev.note)}</p>` : ''}`;
    if (!mom) {
      await modal({ title: ev.title, html: info, buttons: [{ id: 'ok', label: '好', kind: 'primary' }] });
      return;
    }
    const r = await modal({
      title: ev.title,
      html: info,
      buttons: [
        ...(ev.repeat === 'weekly' ? [{ id: 'skip', label: '只取消這一次' }] : []),
        { id: 'edit', label: '修改', kind: 'primary' }
      ]
    });
    try {
      if (r.id === 'edit') await openEventForm(ev, date);
      if (r.id === 'skip' && await confirmDialog(`取消 ${labelMD(date)} 這一次的「${ev.title}」？`, { okLabel: '取消這一次' })) {
        await skipEventOn(ev.id, date);
        toast('已取消這一次');
      }
    } catch (e) { showError(e); }
  }

  async function addMenu(date) {
    const r = await modal({
      title: `${labelMD(date)} 要新增什麼？`,
      html: `<p class="muted small">進度：指定這一天做，可以得到點數。<br>本週進度：只訂內容，讓孩子自己排到這週某一天。<br>課程：固定的才藝課或行程，沒有點數。</p>`,
      buttons: [{ id: 'event', label: '🕒 課程' }, { id: 'weekly', label: '📦 本週進度' }, { id: 'task', label: '📝 進度', kind: 'primary' }]
    });
    if (r.id === 'task') openNew(date);
    if (r.id === 'weekly') newWeekly(date);
    if (r.id === 'event') openEventForm(null, date);
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    switch (b.dataset.act) {
      case 'prev': start = addDays(start, -span); subscribe(); break;
      case 'next': start = addDays(start, span); subscribe(); break;
      case 'today': start = weekStart(today); subscribe(); break;
      case 'span': span = Number(b.dataset.span); localStorage.setItem('kp.span', span); subscribe(); break;
      case 'new': openNew(b.dataset.date); break;
      case 'newEvent': openEventForm(null, b.dataset.date); break;
      case 'newWeekly': newWeekly(b.dataset.date); break;
      case 'tray': { const t = unscheduled.find((x) => x.id === b.dataset.id); if (t) openTray(t); break; }
      case 'addMenu': addMenu(b.dataset.date); break;
      case 'open': { const t = (tasks || []).find((x) => x.id === b.dataset.id); if (t) openTask(t); break; }
      case 'openEvent': { const ev = events.find((x) => x.id === b.dataset.id); if (ev) openEvent(ev, b.dataset.date); break; }
    }
  });

  subscribe();
  return () => { unsubTasks && unsubTasks(); unsubEvents(); unsubUnsched(); };
}
