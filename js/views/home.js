import { state, isMom, member } from '../state.js';
import { esc, showError } from '../ui.js';
import { go } from '../router.js';
import { watchBalance } from '../store/ledger.js';
import { watchPendingItems } from '../store/checklist.js';
import { watchPendingTasks, watchUnscheduled, watchDue } from '../store/tasks.js';
import { getItemOnce } from '../store/checklist.js';
import { todayStr, labelMD, addDays, dueTag, weekStart } from '../utils/date.js';
import { mountChecklistPanel } from './checklist-panel.js';
import { mountEventCalendar } from './calendar.js';
import { watchWordLists, watchSession } from '../store/words.js';
import { goalHtml } from './goal.js';
import { feature } from '../features.js';
import { watchPendingRedemptions } from '../store/rewards.js';
import { mountPushCard, shouldPromptPush } from './push-card.js';
import { journalSettings, usesJournal, writableDates, isClassDay, catsOn, needsWriting } from '../utils/journal.js';
import { watchNotesRange, watchWeekly } from '../store/journal.js';
import { weekClasses, activeWeek, weeklyDueOf, DUE_LABEL } from '../utils/weekly.js';
import { noteStatus } from './journal.js';
import { careSettings, usesCare, morningDone, eveningDone } from '../utils/care.js';
import { watchLog } from '../store/care.js';

export const TASK_STATUS = {
  pending: '<span class="tag tag-wait">待媽媽確認</span>',
  rejected: '<span class="tag tag-bad">已退回</span>',
  approved: ''
};

/** 儀表板：目前點數、目標、今日清單、行程月曆（只有課程） */
export function mountHome(el, { kid }) {
  const today = todayStr();
  const m = member(kid);
  el.innerHTML = `
    <section class="hero card">
      <div class="hero-hi">${isMom() ? `${esc(m.emoji)} ${esc(m.name)}` : `嗨，${esc(m.name)}！${esc(m.emoji)}`}</div>
      <button class="hero-points" data-go="/k/${kid}/points">
        <span class="hero-num" id="balance">–</span><span class="hero-unit">點 ⭐</span>
      </button>
      <div class="hero-sub" id="pendingPts"></div>
      <div id="momTodo"></div>
    </section>
    <section class="card" id="pushPrompt" hidden></section>
    <section class="card due-card" id="dueCard" hidden></section>
    <section class="card" id="goal" hidden></section>
    <section class="card" id="wordsCard" hidden></section>
    <section class="card" id="journalCard" hidden></section>
    <section class="card" id="weeklyCard" hidden></section>
    <section class="card" id="careCard" hidden></section>
    <div class="grid-2">
      <section class="card">
        <div class="card-head"><h2>今日清單 <span class="muted small">${labelMD(today)}</span></h2>
          <button class="btn btn-sm btn-ghost" data-go="/k/${kid}/checklist">查看</button></div>
        <div id="today"></div>
      </section>
      <section class="card">
        <div class="card-head"><h2>📆 行程月曆</h2>
          <button class="btn btn-sm btn-ghost" data-go="/k/${kid}/schedule">排程</button></div>
        <div id="calendar"></div>
      </section>
    </div>`;

  const $ = (s) => el.querySelector(s);
  let pendingItems = [], pendingTasks = [], pendingRedeem = [], unscheduled = [];
  const drawPending = () => {
    const pts = pendingItems.reduce((s, i) => s + (i.points || 0), 0);
    $('#pendingPts').textContent = pts ? `另有 ${pts} 點等待媽媽核可` : '';
    if (isMom()) {
      const parts = [];
      if (pendingItems.length) parts.push(`<button class="todo-pill" data-go="/k/${kid}/checklist">✅ ${pendingItems.length} 項待核可</button>`);
      if (pendingTasks.length) parts.push(`<button class="todo-pill" data-go="/k/${kid}/schedule">📅 ${pendingTasks.length} 項進度待確認</button>`);
      if (pendingRedeem.length) parts.push(`<button class="todo-pill" data-go="/k/${kid}/points">🎁 ${pendingRedeem.length} 項兌換申請</button>`);
      const overdue = unscheduled.filter((t) => t.weekEnd < today).length;
      const open = unscheduled.length - overdue;
      if (open) parts.push(`<button class="todo-pill" data-go="/k/${kid}/schedule">📦 ${open} 項本週進度還沒排</button>`);
      if (overdue) parts.push(`<button class="todo-pill bad" data-go="/k/${kid}/schedule">⚠️ ${overdue} 項逾期未安排</button>`);
      $('#momTodo').innerHTML = parts.length ? `<div class="todo-row">${parts.join('')}</div>` : '';
    } else {
      const open = unscheduled.filter((t) => t.weekEnd >= today && t.week <= today).length;
      $('#momTodo').innerHTML = open ? `<div class="todo-row"><button class="todo-pill" data-go="/k/${kid}/schedule">📦 本週還有 ${open} 項進度要安排</button></div>` : '';
    }
  };

  const goal = member(kid).goal;
  const unsubs = [
    // 目前點數：伺服器加總（不用把每一筆紀錄都讀進手機）
    watchBalance(kid, (balance) => {
      $('#balance').textContent = balance;
      const g = feature('rewards') ? goalHtml(goal, balance) : '';
      $('#goal').hidden = !g;
      $('#goal').innerHTML = g;
    }, (e) => showError(e, '讀取點數')),
    watchPendingItems(kid, (l) => { pendingItems = l; drawPending(); }, (e) => showError(e, '讀取待核可'))
  ];
  unsubs.push(watchUnscheduled(kid, (l) => { unscheduled = l; drawPending(); }, (e) => showError(e)));
  if (isMom()) {
    unsubs.push(watchPendingTasks(kid, (l) => { pendingTasks = l; drawPending(); }, (e) => showError(e)));
    if (feature('rewards')) unsubs.push(watchPendingRedemptions(kid, (l) => { pendingRedeem = l; drawPending(); }, (e) => showError(e)));
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (b) go(b.dataset.go);
  });

  // 快到期的作業：2 天內到期、或已經過期還沒完成的
  let dueSeq = 0;
  unsubs.push(watchDue(kid, addDays(today, -30), addDays(today, 2), async (list) => {
    const seq = ++dueSeq;
    const rows = await Promise.all(list.map(async (t) => {
      const it = t.date ? await getItemOnce(kid, t.date, t.id).catch(() => null) : null;
      return { t, waiting: !!(it && (it.done || it.review === 'pending')) };
    }));
    if (seq !== dueSeq) return;
    const c = $('#dueCard');
    c.hidden = !rows.length;
    c.innerHTML = rows.length ? `<h2>⏳ 快到期的作業</h2><ul class="rows">${rows.map(({ t, waiting }) => `
      <li class="row"><span class="grow"><strong>${esc(t.title)}</strong><br>${dueTag(t.due, today)}
        <span class="muted small">${waiting ? '✓ 已完成，等媽媽核可' : t.date ? `排在 ${labelMD(t.date)}` : '📦 還沒排日期'}</span></span></li>`).join('')}</ul>` : '';
  }, (e) => showError(e, '讀取期限')));

  // 每日單字入口
  let hasWords = false, wordSession;
  const drawWords = () => {
    const c = $('#wordsCard');
    c.hidden = !hasWords;
    if (!hasWords) return;
    const s = wordSession;
    const status = !s ? (isMom() ? '今天還沒開始' : '今天的單字還沒學喔') : !s.finished ? '進行中' : s.perfect ? '今天完成了，一次全對 🎯' : `今天完成了（${(s.wrong || []).length} 個字要再加油）`;
    c.innerHTML = `<div class="push-card"><span style="font-size:2rem">📖</span>
      <div class="grow"><strong>每日單字</strong><br><span class="muted small">${status}</span></div>
      <button class="btn ${s && s.finished ? 'btn-ghost' : 'btn-primary'}" data-go="/k/${kid}/words">${isMom() ? '查看' : s && s.finished ? '看單字' : s ? '繼續 ▶' : '開始 ▶'}</button></div>`;
  };
  if (feature('words')) unsubs.push(watchWordLists((l) => { hasWords = l.some((x) => (x.kids || []).includes(kid) && x.count > 0); drawWords(); }, (e) => showError(e, '讀取字庫')));
  unsubs.push(watchSession(kid, today, (s) => { wordSession = s; drawWords(); }, (e) => showError(e, '讀取單字')));

  // 課後小記入口：上課日、或本週還有沒寫的上課日才出現。不催促，只是溫和提醒
  const jcfg = journalSettings(state.settings);
  if (usesJournal(jcfg, kid)) {
    const jdates = writableDates(jcfg, kid, today);
    // 只讀這週的小記（首頁只需要這週的狀態）
    unsubs.push(watchNotesRange(kid, weekStart(today), today, (notes) => {
      const by = new Map(notes.map((n) => [n.date, n]));
      const open = jdates.filter((d) => needsWriting(by.get(d), catsOn(jcfg, kid, d)));
      const classToday = isClassDay(jcfg, kid, today);
      const c = $('#journalCard');
      c.hidden = !classToday && !open.length;
      if (c.hidden) return;
      const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
      const st = classToday ? noteStatus(by.get(today), catsOn(jcfg, kid, today)) : null;
      const gentle = !isMom() && classToday && needsWriting(by.get(today), catsOn(jcfg, kid, today)) && hm >= (jcfg.reminderTime || '18:30');
      const status = classToday ? `今天：${st.text}` : '';
      const makeup = open.filter((d) => d !== today).length;
      c.innerHTML = `<div class="push-card"><span style="font-size:2rem">📝</span>
        <div class="grow"><strong>課後小記</strong><br><span class="muted small">${[status, makeup ? `這週還有 ${makeup} 天可以補寫` : ''].filter(Boolean).join('・')}</span>
          ${gentle ? '<br><span class="small">上完課了嗎？花 30 秒記一下就好 🙂</span>' : ''}</div>
        <button class="btn ${!isMom() && open.length ? 'btn-primary' : 'btn-ghost'}" data-go="/k/${kid}/journal">${isMom() ? '查看' : open.length ? '寫一下 ▶' : '看小記'}</button></div>`;
    }, (e) => showError(e, '讀取小記')));
    // 記事錄整理：週六到交的前一天（週二交的話，週一顯示上週的）
    const wk = activeWeek(today, weeklyDueOf(jcfg));
    const last = wk && wk !== weekStart(today);
    if (wk && weekClasses(jcfg, kid, wk).length) {
      unsubs.push(watchWeekly(kid, wk, (w) => {
        const c = $('#weeklyCard');
        const done = w && w.status === 'done';
        c.hidden = false;
        c.innerHTML = `<div class="push-card"><span style="font-size:2rem">📒</span>
          <div class="grow"><strong>記事錄整理${last ? `（上週・${DUE_LABEL[weeklyDueOf(jcfg)]}交）` : ''}</strong><br><span class="muted small">${done ? `✓ ${last ? '上週' : '這週'}整理好了${w.awarded ? ` +${w.awarded}` : ''}` : w ? '寫到一半' : `把${last ? '上週' : '這週'}的課整理一下${jcfg.weeklyPoints ? `（+${jcfg.weeklyPoints} 點）` : ''}`}${last && !done ? `<br>⏰ ${today === addDays(wk, 5 + weeklyDueOf(jcfg)) ? '今天是最後一天，' : ''}${DUE_LABEL[weeklyDueOf(jcfg)]} 00:00 前要按完成` : ''}</span></div>
          <button class="btn ${!isMom() && !done ? 'btn-primary' : 'btn-ghost'}" data-go="/k/${kid}/weekly/${wk}">${isMom() || done ? '查看' : w ? '繼續 ▶' : '開始 ▶'}</button></div>`;
      }, (e) => showError(e, '讀取整理')));
    }
  }

  // 照顧紀錄（只有媽媽）：今天早上、晚上記了沒
  const ccfg = careSettings(state.care);
  if (isMom() && state.care && usesCare(ccfg, kid)) {
    unsubs.push(watchLog(kid, today, (l) => {
      const c = $('#careCard');
      c.hidden = false;
      const st = (ok) => (ok ? '<span class="tag tag-ok">✓</span>' : '<span class="tag">還沒記</span>');
      c.innerHTML = `<div class="push-card"><span style="font-size:2rem">🩺</span>
        <div class="grow"><strong>照顧紀錄</strong><br><span class="small">🌅 早上 ${st(morningDone(l, ccfg))}　🌙 晚上 ${st(eveningDone(l, ccfg))}</span></div>
        <button class="btn btn-ghost" data-go="/k/${kid}/care">記錄</button></div>`;
    }, (e) => showError(e, '讀取照顧紀錄')));
  }

  if (shouldPromptPush()) mountPushCard($('#pushPrompt'), { compact: true });
  const cleanPanel = mountChecklistPanel($('#today'), { kid, date: today });
  const cleanCal = mountEventCalendar($('#calendar'), { kid });
  return () => { unsubs.forEach((u) => u()); cleanPanel(); cleanCal(); };
}
