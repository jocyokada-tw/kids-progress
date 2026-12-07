import { db, query, where, onSnapshot, getDoc, runTransaction, updateDoc, deleteDoc, serverTimestamp, deleteField, Timestamp } from '../firebase.js';
import { fcol, fdoc, docs } from './paths.js';
import { watchRoutines } from './routines.js';
import { watchTasksOnDate } from './tasks.js';
import { todayStr, weekday, addDays, labelMD } from '../utils/date.js';
import { state } from '../state.js';
import { watchWordLists, WORD_DEFAULTS } from './words.js';
import { isLateDone, latePoints, taipeiStamp, deadlineOf } from '../utils/timed.js';
import { feature } from '../features.js';

// 每日清單項目：items/{kidId}_{date}_{sourceId}
// 由「當天已確認的進度」＋「符合星期的固定事項」自動產生。文件 ID 固定，所以不會重複產生。
// review: none（未完成）| pending（已勾選，待媽媽核可）| approved（已入帳）| returned（媽媽退回）
export const itemId = (kidId, date, sourceId) => `${kidId}_${date}_${sourceId}`;

const WORDS_TITLE = '📖 每日單字';
const wordPoints = () => ({ ...WORD_DEFAULTS, ...(state.settings.words || {}) }).points;

function expectedFor(kidId, date, routines, tasks, hasWords) {
  const wd = weekday(date);
  const list = [
    ...routines.filter((r) => r.active !== false && (r.weekdays || []).includes(wd))
      .map((r, i) => ({ sourceType: 'routine', sourceId: r.id, title: r.title, points: r.points, order: i, subject: '', dueTime: r.dueTime || '' })),
    ...tasks.filter((t) => t.status === 'approved')
      .map((t, i) => ({ sourceType: 'task', sourceId: t.id, title: t.title, points: t.points, order: 1000 + i, subject: t.subject || '', carriedFrom: (t.carriedFrom || []).slice(-1)[0] || '', due: t.due || '', dueTime: t.dueTime || '' })),
    // 每日單字：有字庫的小孩，當天自動多一項（只在當天產生）
    ...(hasWords && date === todayStr() ? [{ sourceType: 'words', sourceId: 'words', title: WORDS_TITLE, points: wordPoints(), order: 500, subject: '' }] : [])
  ];
  return new Map(list.map((e) => [itemId(kidId, date, e.sourceId), e]));
}

async function createItem(id, kidId, date, e) {
  const ref = fdoc('items', id);
  await runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (s.exists()) return;
    tx.set(ref, {
      kidId, date, sourceType: e.sourceType, sourceId: e.sourceId, title: e.title, points: e.points, order: e.order, subject: e.subject,
      ...(e.dueTime ? { dueTime: e.dueTime } : {}),
      done: false, doneAt: null, review: 'none', returnNote: '', createdAt: serverTimestamp()
    });
  });
}

/**
 * 即時監聽某個小孩某一天的清單，並自動補齊缺少的項目。
 * canReconcile=true（媽媽裝置）時，也會更新已改名／改點數的項目、移除來源已不存在的項目。
 */
export function watchChecklist(kidId, date, { canReconcile, onItems, onError }) {
  let routines = null, tasks = null, items = null, wordLists = null;
  const tried = new Set();
  const isPastOrToday = date <= todayStr();

  const update = () => {
    if (!routines || !tasks || !items || !wordLists) return;
    const hasWords = feature('words') && wordLists.some((l) => (l.kids || []).includes(kidId) && l.count > 0);
    const expected = expectedFor(kidId, date, routines, tasks, hasWords);
    // 今天和過去的日子：已經出現在清單上的項目都要留著顯示。
    // 之後被改期、退回重排或刪掉來源的項目，標成「已改期／取消」但仍算在當天，避免那天被誤判為全部完成。
    const visible = items
      .filter((it) => isPastOrToday || it.review === 'approved' || expected.has(it.id))
      .map((it) => { const e = expected.get(it.id); return e && (e.carriedFrom || e.due) ? { ...it, carriedFrom: e.carriedFrom, due: e.due } : it; })
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.title.localeCompare(b.title));
    // 「全部完成」的判斷以畫面上看到的清單為準：每個應該有的項目都已建立而且已核可
    const have0 = new Map(items.map((it) => [it.id, it]));
    // 指定時間的事項逾時才完成，當天就不算全部完成
    const complete = visible.length > 0 && visible.every((it) => it.review === 'approved' && !isLateDone(it))
      && [...expected.keys()].every((id) => have0.get(id)?.review === 'approved');
    onItems(visible, complete);
    if (!isPastOrToday) return;

    const have = new Map(items.map((it) => [it.id, it]));
    for (const [id, e] of expected) {
      if (have.has(id) || tried.has('c' + id) || !navigator.onLine) continue; // 離線時不建立（需要交易確認）
      tried.add('c' + id);
      createItem(id, kidId, date, e).catch((err) => console.warn('create item', id, err));
    }
    if (!canReconcile) return;
    for (const it of items) {
      if (it.review === 'approved') continue;
      const e = expected.get(it.id);
      if (!e) {
        // 來源不見了（改期、退回重排、刪除）：不刪掉，標成「已改期／取消」；每日單字只是當天沒做，不用標
        if (it.sourceType !== 'words' && !it.missed && !tried.has('m' + it.id)) {
          tried.add('m' + it.id);
          // 剛被刪掉的項目（例如媽媽補登撤銷順延）不用標，忽略「找不到」
          updateDoc(fdoc('items', it.id), { missed: true }).catch((e) => { if (e && e.code !== 'not-found') onError(e); });
        }
        continue;
      }
      if (it.missed && !tried.has('r' + it.id)) { tried.add('r' + it.id); updateDoc(fdoc('items', it.id), { missed: false }).catch(onError); }
      if (e.title !== it.title || e.points !== it.points || e.order !== it.order || e.subject !== (it.subject || '') || (e.dueTime || '') !== (it.dueTime || '')) {
        const key = `u${it.id}|${e.title}|${e.points}|${e.order}|${e.subject}|${e.dueTime}`;
        if (!tried.has(key)) { tried.add(key); updateDoc(fdoc('items', it.id), { title: e.title, points: e.points, order: e.order, subject: e.subject, dueTime: e.dueTime || '' }).catch(onError); }
      }
    }
  };

  const unsubs = [
    watchRoutines(kidId, (r) => { routines = r; update(); }, onError),
    watchTasksOnDate(kidId, date, (t) => { tasks = t; update(); }, onError),
    watchWordLists((l) => { wordLists = l; update(); }, onError),
    onSnapshot(query(fcol('items'), where('kidId', '==', kidId), where('date', '==', date)),
      (s) => { items = docs(s); update(); }, onError)
  ];
  return () => unsubs.forEach((u) => u());
}

/** 每日單字練習完成：確保清單項目存在，並標成「待核可」 */
export async function markWordsDone(kidId, date, points) {
  const id = itemId(kidId, date, 'words');
  await createItem(id, kidId, date, { sourceType: 'words', sourceId: 'words', title: WORDS_TITLE, points, order: 500, subject: '' });
  const s = await getDoc(fdoc('items', id));
  if (s.exists() && ['none', 'returned'].includes(s.data().review)) await setItemDone(id, true);
}

/** 媽媽把「已改期／取消」的項目從那天的清單移除（移除後不算在那天，可能讓那天變成全部完成） */
export const removeItem = (id) => deleteDoc(fdoc('items', id));

/** 讀一次某個清單項目（不存在回傳 null） */
export async function getItemOnce(kidId, date, sourceId) {
  const s = await getDoc(fdoc('items', itemId(kidId, date, sourceId)));
  return s.exists() ? s.data() : null;
}

export function watchPendingItems(kidId, cb, onErr) {
  const q = query(fcol('items'), where('kidId', '==', kidId), where('review', '==', 'pending'));
  return onSnapshot(q, (s) => cb(docs(s)), onErr);
}

/** 勾選／取消勾選（小孩或媽媽） */
export const setItemDone = (id, done) => updateDoc(fdoc('items', id), {
  done, doneAt: done ? serverTimestamp() : null, review: done ? 'pending' : 'none'
});

/** 媽媽退回 */
export const returnItem = (id, note) => updateDoc(fdoc('items', id), {
  done: false, doneAt: null, review: 'returned', returnNote: note || ''
});

/**
 * 媽媽核可：同一個交易內把項目標成 approved，並寫入一筆點數流水帳。
 * 流水帳 ID 固定為 task_{itemId}，所以重複按也只會入帳一次。
 */
export async function approveItem(id) {
  const ref = fdoc('items', id);
  const lref = fdoc('ledger', `task_${id}`);
  const bref = fdoc('ledger', `wordbonus_${id}`);
  const perfectBonus = ({ ...WORD_DEFAULTS, ...(state.settings.words || {}) }).perfectBonus;
  await runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists()) throw new Error('項目不存在');
    const it = s.data();
    if (it.review === 'approved') return;
    const l = await tx.get(lref);
    // 指定時間後才送出：點數減半
    const late = !!deadlineOf(it) && taipeiStamp(it.doneAt || new Date()) > deadlineOf(it);
    const amount = late ? latePoints(it.points) : it.points;
    // 進度入帳後鎖定日期（本週進度不能再改天）
    const tref = it.sourceType === 'task' ? fdoc('tasks', it.sourceId) : null;
    const t = tref ? await tx.get(tref) : null;
    // 每日單字：測驗一次全對，另外加一筆獎勵
    let wordBonus = false;
    if (it.sourceType === 'words' && perfectBonus > 0) {
      const sess = await tx.get(fdoc('wordSessions', `${it.kidId}_${it.date}`));
      wordBonus = sess.exists() && sess.data().finished && sess.data().perfect && !(await tx.get(bref)).exists();
    }
    tx.update(ref, { done: true, review: 'approved', returnNote: '', approvedAt: serverTimestamp(), late, awarded: amount });
    if (t && t.exists()) tx.update(tref, { itemApproved: true });
    if (wordBonus) {
      tx.set(bref, { kidId: it.kidId, amount: perfectBonus, type: 'bonus', title: '每日單字一次全對 🎯', date: it.date, refId: id, createdAt: serverTimestamp(), createdBy: 'mom' });
    }
    if (!l.exists()) {
      tx.set(lref, {
        kidId: it.kidId, amount, type: 'task', title: late ? `${it.title}（逾時，點數減半）` : it.title, date: it.date,
        refId: id, createdAt: serverTimestamp(), createdBy: 'mom'
      });
    }
  });
}

// ---------- 媽媽補登：前幾天忘了按完成 ----------
export const BACKFILL_DAYS = 3;

/** 這一項可不可以補登：前 3 天內、不是每日單字、還沒準時完成並核可；順延走的作業可以，被改期或取消的不行 */
export function canBackfill(it, today = todayStr()) {
  if (!it || it.sourceType === 'words' || it.backfilled) return false;
  if (!(it.date < today && it.date >= addDays(today, -BACKFILL_DAYS))) return false;
  if (it.missed && !it.carriedTo) return false;
  return !(it.review === 'approved' && !isLateDone(it));
}

/**
 * 媽媽補登：這一項記成「那天準時完成並核可」。一個交易內完成：
 * - 項目：完成、核可、不算逾時，標記 backfilled（孩子看得到「媽媽補登」）
 * - 點數：還沒入帳就入全額；之前逾時減半入帳的，另外補差額（流水帳只新增、不修改）
 * - 被順延的作業：日期改回那天、順延紀錄退回，之後日期因為順延多出來的項目刪除
 * 回傳 { added: 入帳點數, restored: 是否撤銷了順延 }
 */
export async function backfillItem(id, note = '') {
  const ref = fdoc('items', id);
  return runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists()) throw new Error('項目不存在');
    const it = s.data();
    if (!canBackfill(it)) throw new Error(`只能補登前 ${BACKFILL_DAYS} 天內、還沒完成的項目`);
    const tref = it.sourceType === 'task' ? fdoc('tasks', it.sourceId) : null;
    const t = tref ? await tx.get(tref) : null;
    const task = t && t.exists() ? t.data() : null;

    // 被順延的作業：找出之後因為順延多出來的項目（順延過的日期＋目前的日期）
    let later = [];
    if (task && it.missed && it.carriedTo) {
      const days = [...new Set([...(task.carriedFrom || []).filter((d) => d > it.date), task.date].filter((d) => d && d > it.date))];
      const refs = days.map((d) => fdoc('items', itemId(it.kidId, d, it.sourceId)));
      const snaps = await Promise.all(refs.map((r) => tx.get(r)));
      const doneLater = snaps.find((x) => x.exists() && (x.data().done || ['pending', 'approved'].includes(x.data().review)));
      if (doneLater) throw Object.assign(new Error(`這一項已經在 ${labelMD(doneLater.data().date)} 完成了，不用補登`), { code: 'backfill/done-later' });
      later = snaps.filter((x) => x.exists()).map((x) => x.ref);
    }

    const lref = fdoc('ledger', `task_${id}`);
    const l = await tx.get(lref);
    const points = Number(it.points) || 0;
    const already = l.exists() ? Number(l.data().amount) || 0 : 0;
    const add = Math.max(0, points - already);
    const md = it.date.slice(5).replace('-', '/').replace(/^0/, '').replace('/0', '/');
    const reason = String(note || '').trim().slice(0, 200);

    // 項目：那天準時完成（完成時間記成指定時間；沒有指定時間就記那天 20:00）
    const at = Timestamp.fromDate(new Date(`${it.date}T${it.dueTime || '20:00'}:00+08:00`));
    tx.update(ref, {
      done: true, doneAt: at, review: 'approved', returnNote: '', approvedAt: serverTimestamp(), late: false, awarded: points,
      missed: false, carriedTo: deleteField(), backfilled: true, backfillNote: reason, backfilledAt: serverTimestamp()
    });
    if (!l.exists()) {
      tx.set(lref, { kidId: it.kidId, amount: points, type: 'task', title: `${it.title}（媽媽補登 ${md}）`, date: it.date, refId: id, createdAt: serverTimestamp(), createdBy: 'mom' });
    } else if (add > 0) {
      tx.set(fdoc('ledger', `backfill_${id}`), { kidId: it.kidId, amount: add, type: 'task', title: `${it.title}（媽媽補登準時，補回 ${add} 點）`, date: it.date, refId: id, createdAt: serverTimestamp(), createdBy: 'mom' });
    }
    // 撤銷順延
    if (task) {
      const patch = { itemApproved: true, updatedAt: serverTimestamp() };
      if (it.missed && it.carriedTo) {
        const kept = (task.carriedFrom || []).filter((d) => d < it.date);
        Object.assign(patch, { date: it.date, carriedFrom: kept, carryCount: kept.length });
      }
      tx.update(tref, patch);
      later.forEach((r) => tx.delete(r));
    }
    return { added: add, restored: !!(task && it.missed && it.carriedTo) };
  });
}

/** 從排程直接補登一項進度：確保那天的清單項目存在，再補登（task 是存檔後的進度資料，要有 id） */
export async function backfillTask(task, date, note = '') {
  const id = itemId(task.kidId, date, task.id);
  await createItem(id, task.kidId, date, { sourceType: 'task', sourceId: task.id, title: task.title, points: task.points, order: 1000, subject: task.subject || '', dueTime: task.dueTime || '' });
  return backfillItem(id, note);
}

/** 發放「全部完成」額外獎勵（流水帳 ID 固定，每天最多一次；是否全部完成由 watchChecklist 判斷） */
export async function grantBonus(kidId, date, bonus) {
  if (!(bonus > 0)) return false;
  const lref = fdoc('ledger', `bonus_${kidId}_${date}`);
  return runTransaction(db, async (tx) => {
    const l = await tx.get(lref);
    if (l.exists()) return false;
    tx.set(lref, {
      kidId, amount: bonus, type: 'bonus', title: '全部完成獎勵 🎉', date,
      refId: `${kidId}_${date}`, createdAt: serverTimestamp(), createdBy: 'mom'
    });
    return true;
  });
}
