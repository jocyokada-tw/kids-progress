import { query, where, onSnapshot, addDoc, serverTimestamp, orderBy, limit, getAggregateFromServer, sum } from '../firebase.js';
import { fcol, docs, tsMillis } from './paths.js';
import { todayStr } from '../utils/date.js';

// 點數流水帳：只新增、不修改、不刪除。目前點數 = 所有紀錄 amount 的總和。
// type: task（完成項目）| bonus（全部完成獎勵）| adjust（媽媽手動調整）| redeem（兌換，第二階段）
export const LEDGER_TYPES = { task: '完成項目', bonus: '額外獎勵', adjust: '手動調整', redeem: '兌換', classNote: '課後小記', weeklyJournal: '記事錄整理' };

export function watchLedger(kidId, cb, onErr) {
  const q = query(fcol('ledger'), where('kidId', '==', kidId));
  return onSnapshot(q, (s) => {
    const list = docs(s).sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt));
    const balance = list.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    cb({ list, balance });
  }, onErr);
}

export const addAdjustment = (kidId, amount, title) => addDoc(fcol('ledger'), {
  kidId, amount, type: 'adjust', title, date: todayStr(), refId: '', createdAt: serverTimestamp(), createdBy: 'mom'
});

// ---------- 讀得少一點（資料多了以後首頁才不會變慢） ----------
// 需要索引 ledger(kidId, createdAt desc)、ledger(kidId, date)、ledger(kidId, amount)（加總用）（firestore.indexes.json）。
// 索引還沒建好時（failed-precondition）自動改回讀全部，畫面照常可用。
const noIndex = (e) => e && e.code === 'failed-precondition';

/**
 * 目前點數：請伺服器加總，不用把每一筆讀進手機。
 * 有新的紀錄（入帳、兌換、調整）時重新加總；離線時先顯示上次的數字。cb(balance)
 */
export function watchBalance(kidId, cb, onErr) {
  const key = `kp.balance.${kidId}`;
  let shownCache = false;
  try { const v = localStorage.getItem(key); if (v != null) { cb(Number(v)); shownCache = true; } } catch {}
  let stopped = false, seq = 0, unsub = () => {}, fellBack = false, shown = false;
  const q = query(fcol('ledger'), where('kidId', '==', kidId));
  const save = (v) => { try { localStorage.setItem(key, String(v)); } catch {} cb(v); };
  // 退路：伺服器加總不能用（例如索引還沒建好）時，改回讀全部紀錄自己加總，確保一定有數字
  const fallback = () => {
    if (fellBack || stopped) return;
    fellBack = true;
    unsub();
    unsub = watchLedger(kidId, ({ balance }) => { if (!stopped) save(balance); }, onErr);
  };
  const refresh = async () => {
    if (fellBack) return;
    const s = ++seq;
    try {
      const r = await getAggregateFromServer(q, { total: sum('amount') });
      if (!stopped && s === seq) { shown = true; save(Number(r.data().total) || 0); }
    } catch (e) {
      // 離線：有上次的數字就先保留（連線後會再加總）；連上次的數字都沒有，就改讀手機裡的紀錄
      if (e && e.code === 'unavailable' && (shownCache || shown)) return;
      console.warn('balance: 改回讀全部', e);
      fallback();
    }
  };
  // 變動訊號：只聽最新的一筆，有新紀錄就重新加總
  // （等伺服器確認寫入後才加總，避免剛按下去、還沒存到伺服器時算到舊的總數）
  unsub = onSnapshot(query(q, orderBy('createdAt', 'desc'), limit(1)), { includeMetadataChanges: true }, (snap) => { if (!snap.metadata.hasPendingWrites) refresh(); }, (e) => {
    if (!noIndex(e)) return onErr(e);
    fallback();   // 索引還沒建好：照舊讀全部
  });
  return () => { stopped = true; unsub(); };
}

/**
 * 最近 n 筆（新的在前）。cb({ list, more, syncing })
 * more：是否還有更早的；syncing：手機快取裡的資料還沒和伺服器同步完（筆數可能還不完整）
 */
export function watchLedgerRecent(kidId, n, cb, onErr) {
  let unsub = onSnapshot(query(fcol('ledger'), where('kidId', '==', kidId), orderBy('createdAt', 'desc'), limit(n + 1)), { includeMetadataChanges: true },
    (s) => { const list = docs(s); cb({ list: list.slice(0, n), more: list.length > n, syncing: s.metadata.fromCache && navigator.onLine }); },
    (e) => {
      if (!noIndex(e)) return onErr(e);
      unsub = watchLedger(kidId, ({ list }) => cb({ list: list.slice(0, n), more: list.length > n }), onErr);
    });
  return () => unsub();
}

/** 某個月份（'2026-11'）的全部紀錄（新的在前） */
export function watchLedgerMonth(kidId, ym, cb, onErr) {
  const from = `${ym}-01`, to = `${ym}-31`;
  const sort = (l) => l.sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt));
  let unsub = onSnapshot(query(fcol('ledger'), where('kidId', '==', kidId), where('date', '>=', from), where('date', '<=', to)),
    (s) => cb(sort(docs(s))),
    (e) => {
      if (!noIndex(e)) return onErr(e);
      unsub = watchLedger(kidId, ({ list }) => cb(list.filter((x) => (x.date || '') >= from && (x.date || '') <= to)), onErr);
    });
  return () => unsub();
}
