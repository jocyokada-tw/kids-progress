import { state, isMom, member } from '../state.js';
import { esc, toast, showError, confirmDialog } from '../ui.js';
import { go } from '../router.js';
import { todayStr, labelMD, labelRelative, weekStart, addDays } from '../utils/date.js';
import { journalSettings, usesJournal, classesOn, isClassDay, isLightDay, writableDates, canWrite, levelOf, pointsFor, feelingInText, categoryOf, MOOD_EMOJI, noteClasses, classLevels, notePoints, dayProgress, catsOn, CLASS_FIELDS, needsWriting } from '../utils/journal.js';
import { watchNotes, watchNotesRange, saveNote, setMomComment, loadPrompts, noteId } from '../store/journal.js';
import { weekSummary, sensitiveHints, activeWeek, weeklyDueOf } from '../utils/weekly.js';

export const LEVEL_LABEL = { basic: '基本', advanced: '進階', full: '完整' };
const filled = (s) => typeof s === 'string' && s.trim().length > 0;

/** 每一天的狀態（清單、首頁共用）。cats：那天的類別 */
export function noteStatus(note, cats = []) {
  if (!note) return { text: '還沒寫', cls: '' };
  if (note.skipped) return { text: '今天休息 🌙', cls: '' };
  const { written, total } = dayProgress(note, cats);
  const pts = note.awarded ? ` +${note.awarded}` : '';
  if (!written) return { text: '寫到一半', cls: 'tag-wait' };
  if (total > 1 && written < total) return { text: `寫了 ${written}/${total} 堂${pts}`, cls: 'tag-wait' };
  if (total > 1) return { text: `✓ ${total} 堂都寫了${pts}`, cls: 'tag-ok' };
  const lv = Object.values(classLevels(note, cats)).find(Boolean);
  return { text: `✓ ${LEVEL_LABEL[lv]}${pts}`, cls: 'tag-ok' };
}

/** 課後小記：孩子填寫（含補寫、休息），媽媽查看與留言 */
export function mountJournal(el, { kid, arg }) {
  const today = todayStr();
  const mom = isMom();
  const cfg = journalSettings(state.settings);
  const dates = writableDates(cfg, kid, today);
  let prompts = null, notes = null;
  let date = arg && canWrite(cfg, kid, arg, today) ? arg : (isClassDay(cfg, kid, today) ? today : null);
  let editing = false, draft = null, more = new Set(), showOld = false;
  let oldNotes = null, unsubOld = null;   // 以前的小記：要看的時候才讀（資料多了以後畫面才不會變慢）

  if (!usesJournal(cfg, kid)) {
    el.innerHTML = `<div class="page-head"><h1>📝 課後小記</h1></div>
      <section class="card"><p class="empty">${esc(member(kid).name)}沒有開啟課後小記${mom ? '<br><span class="small">可到「設定 → 課後小記」開啟</span>' : ''}</p></section>`;
    return () => {};
  }

  el.innerHTML = `<div class="page-head"><h1>📝 課後小記</h1>
      <button class="btn btn-sm ${!mom && activeWeek(today, weeklyDueOf(cfg)) ? 'btn-primary' : 'btn-ghost'}" data-go="/k/${kid}/weekly">📒 記事錄整理</button></div>
    <div id="jBody"><p class="empty">載入中…</p></div>`;
  el.querySelector('[data-go]').addEventListener('click', (e) => go(e.currentTarget.dataset.go));
  const body = el.querySelector('#jBody');
  const noteOf = (d) => (notes || []).find((n) => n.date === d) || null;

  // ---- 草稿（還沒送出前，關掉 App 也不會不見；只存在這台裝置） ----
  const draftKey = (d) => `kp.jdraft.${kid}.${d}`;
  const saveDraft = () => { try { localStorage.setItem(draftKey(date), JSON.stringify(draft)); } catch {} };
  const loadDraft = (d) => { try { return JSON.parse(localStorage.getItem(draftKey(d)) || 'null'); } catch { return null; } };
  const clearDraft = (d) => { try { localStorage.removeItem(draftKey(d)); } catch {} };

  // draft = { 類別: { mood, learned, … } }
  function startEdit(d) {
    date = d;
    const cats = catsOn(cfg, kid, d);
    const saved = noteClasses(noteOf(d), cats);
    const local = loadDraft(d);
    draft = {};
    for (const c of cats) draft[c] = { ...(saved[c] && !saved[c].short ? saved[c] : saved[c] ? { learned: saved[c].learned } : {}), ...((local && local[c]) || {}) };
    more = new Set(cats.filter((c) => !isLightDay(cfg, d) || filled(draft[c].interesting) || filled(draft[c].question) || filled(draft[c].projectProgress)));
    editing = true;
    lastSig = kwSig();
  }

  function pickDefault() {
    if (date) return;
    // 本週還沒寫的上課日（最近的優先），都寫了就看最近一天
    const open = [...dates].reverse().find((d) => needsWriting(noteOf(d), catsOn(cfg, kid, d)));
    date = open || dates[dates.length - 1] || null;
  }

  function draw() {
    if (!notes || !prompts) return;
    pickDefault();
    if (!mom && date && !editing && !noteOf(date) && canWrite(cfg, kid, date, today)) startEdit(date);
    body.innerHTML = `
      ${weekStrip()}
      ${mom ? momView() : date ? (editing ? form() : summary(noteOf(date), true)) : `<section class="card"><p class="empty">這週還沒有要寫小記的課 🎈</p></section>`}
      ${mom ? '' : history()}`;
  }

  // ---- 本週上課日 ----
  function weekStrip() {
    if (!dates.length) return '';
    return `<div class="jweek">${dates.map((d) => {
      const st = noteStatus(noteOf(d), catsOn(cfg, kid, d));
      return `<button class="jday ${d === date && !mom ? 'active' : ''}" data-act="pickDate" data-date="${d}">
        <strong>${labelRelative(d) || labelMD(d)}</strong><span class="small">${classesOn(cfg, kid, d).map((c) => categoryOf(c.category).emoji).join('')}</span>
        <span class="tag ${st.cls}">${st.text}</span></button>`;
    }).join('')}</div>`;
  }

  // ---- 孩子填寫 ----
  const feeling = (id) => (prompts.feelings || []).find((f) => f.id === id);
  const bf = () => prompts.boringFlow || {};
  const input = (cat, name, label, ph = '', hint = '') => `
    <label class="field"><span>${label}</span><textarea name="${name}" data-cat="${cat}" rows="2" maxlength="500" placeholder="${esc(ph)}">${esc(draft[cat][name] || '')}</textarea>${hint ? `<span class="field-hint">${hint}</span>` : ''}</label>`;
  const choice = (act, cat, value, label, on) => `<button type="button" class="jchoice ${on ? 'on' : ''}" data-act="${act}" data-cat="${cat}" data-v="${esc(value)}" aria-pressed="${on}">${label}</button>`;
  const late = () => date !== today;
  const ptsOf = (l) => pointsFor(l, !late(), cfg);

  function moodBlock(cat) {
    const e = draft[cat];
    const f = feeling(e.mood);
    const showBoring = e.mood === 'boring' || (e.mood && feelingInText(`${e.learned || ''} ${e.interesting || ''}`) === 'boring');
    let html = '';
    if (f && (f.refinements || []).length) html += `<div class="chips-row">${f.refinements.map((r) => choice('detail', cat, r, esc(r), e.moodDetail === r)).join('')}</div>`;
    if (f && f.followUp) html += input(cat, 'followUpAnswer', `💭 ${esc(f.followUp)}`, f.sentenceStarter || '', '可以不寫');
    if (e.mood === 'tired' || (e.mood && e.mood !== 'tired' && feelingInText(e.learned) === 'tired')) {
      const t = feeling('tired');
      html += `<p class="jnote">😪 ${esc((t ? t.message || (t.note || '').replace(/^.*只顯示：/, '') : '') || '累的時候也記得留下一句，很棒')}</p>`;
    }
    if (showBoring) {
      const reason = (bf().reasons || []).find((r) => r.id === e.boringReason);
      html += `<div class="field"><span>${esc(bf().firstLevelQuestion || '是哪一種呢？')}</span>
        <div class="chips-col">${(bf().reasons || []).map((r) => choice('reason', cat, r.id, esc(r.label), e.boringReason === r.id)).join('')}</div></div>`;
      if (reason) {
        html += `<p class="jnote">🙏 ${esc(bf().responseMessage || '')}</p>`;
        if (reason.secondLevel) html += input(cat, 'boringAnswer', esc(reason.secondLevel), '', '可以不寫');
        else if (reason.allowFreeText) html += input(cat, 'boringAnswer', '想說說看嗎？', '', '可以不寫');
      }
    }
    return html;
  }

  const classHint = (cat) => {
    const lv = levelOf(draft[cat]);
    return lv ? `✓ ${LEVEL_LABEL[lv]} +${ptsOf(lv)}` : !draft[cat].mood ? '選一個感覺' : '再寫一句學到的';
  };

  function classSection({ category: cat, count }) {
    const e = draft[cat];
    const c = categoryOf(cat);
    return `<div class="jclass" data-cat="${cat}">
      <div class="jclass-head"><h3>${c.emoji} ${esc(c.label)}${count > 1 ? ` <span class="muted small">×${count}</span>` : ''}</h3>
        <span class="tag ${levelOf(e) ? 'tag-ok' : ''}" data-hint="${cat}">${classHint(cat)}</span></div>
      <div class="field"><span>上完${esc(c.label)}的感覺？</span>
        <div class="moods">${(prompts.feelings || []).map((f) => `
          <button type="button" class="mood ${e.mood === f.id ? 'on' : ''}" data-act="mood" data-cat="${cat}" data-v="${f.id}" aria-pressed="${e.mood === f.id}">
            <span class="mood-emoji">${MOOD_EMOJI[f.id] || '🙂'}</span><span>${esc(f.label)}</span></button>`).join('')}</div></div>
      ${moodBlock(cat)}
      ${input(cat, 'learned', `📚 ${esc(c.label)}學到了什麼？`, '一句話就好')}
      ${more.has(cat) ? `
        <div class="jmore">
          <p class="muted small">多寫一項 +${ptsOf('advanced')}，兩項都寫 +${ptsOf('full')}（都可以不寫）</p>
          ${input(cat, 'interesting', '✨ 我覺得有趣的是…')}
          ${input(cat, 'question', '❓ 我想知道…')}
          ${cat === 'project' ? input(cat, 'projectProgress', '🧭 專題：今天做到哪裡？', '', '可以不寫') : ''}
        </div>` : `<button type="button" class="btn btn-ghost btn-block" data-act="more" data-cat="${cat}">✏️ 想多寫一點</button>`}
    </div>`;
  }

  const submitText = () => {
    const cats = catsOn(cfg, kid, date);
    const done = cats.filter((c) => levelOf(draft[c]));
    const total = done.reduce((t, c) => t + ptsOf(levelOf(draft[c])), 0);
    if (!done.length) return cats.length > 1 ? '每一堂選一個感覺、寫一句學到的' : '選一個感覺，再寫一句學到的';
    const left = cats.length - done.length;
    return `共 +${total} 點${left ? `（還有 ${left} 堂可以之後再寫）` : ''}`;
  };
  const anyLevel = () => catsOn(cfg, kid, date).some((c) => levelOf(draft[c]));

  function form() {
    const cls = classesOn(cfg, kid, date);
    return `
      <section class="card jform">
        <div class="card-head"><h2>${labelMD(date)} ${late() ? '<span class="tag tag-wait">補寫</span>' : ''}</h2>
          <button class="btn btn-sm btn-ghost" data-act="skip">今天休息</button></div>
        <p class="muted small">今天的課：${cls.map((c) => `${categoryOf(c.category).emoji} ${esc(categoryOf(c.category).label)}${c.count > 1 ? ` ×${c.count}` : ''}`).join('、')}${cls.length > 1 ? '　每一堂各自記錄、各自算點數' : ''}</p>
        ${cls.map(classSection).join('')}
        <div class="jsubmit">
          <span class="muted small">${submitText()}</span>
          <button class="btn btn-primary" data-act="save" ${anyLevel() ? '' : 'disabled'}>完成 ✓</button>
        </div>
      </section>`;
  }

  // ---- 已完成的小記 ----
  function summary(n, main, day) {
    const d = n ? n.date : day || date;
    const writable = !mom && canWrite(cfg, kid, d, today);
    const cls = classesOn(cfg, kid, d);
    if (!n) {
      return `<section class="card jcard"><div class="card-head"><h2>${labelMD(d)}</h2></div>
        <p class="muted small">${cls.map((c) => `${categoryOf(c.category).emoji} ${esc(categoryOf(c.category).label)}`).join('、')}</p>
        <p class="empty">還沒寫</p></section>`;
    }
    const cats = cls.map((c) => c.category);
    const entries = noteClasses(n, cats);
    const levels = classLevels(n, cats);
    const st = noteStatus(n, cats);
    const line = (icon, label, v) => (filled(v) ? `<p><span class="muted small">${icon} ${label}</span><br>${esc(v)}</p>` : '');
    const block = (cat) => {
      const e = entries[cat];
      const c = categoryOf(cat);
      if (!e) return `<div class="jclass"><div class="jclass-head"><h3>${c.emoji} ${esc(c.label)}</h3><span class="tag">還沒寫</span></div></div>`;
      const f = feeling(e.mood);
      const reason = (bf().reasons || []).find((r) => r.id === e.boringReason);
      return `<div class="jclass"><div class="jclass-head"><h3>${c.emoji} ${esc(c.label)}</h3>
          ${levels[cat] ? `<span class="tag tag-ok">${LEVEL_LABEL[levels[cat]]}</span>` : e.short ? '<span class="tag">一句話</span>' : '<span class="tag tag-wait">寫到一半</span>'}</div>
        ${f ? `<p class="jmood">${MOOD_EMOJI[e.mood] || ''} ${esc(f.label)}${e.moodDetail ? `・${esc(e.moodDetail)}` : ''}</p>` : ''}
        ${f && f.followUp ? line('💭', esc(f.followUp), e.followUpAnswer) : ''}
        ${reason ? `<p><span class="muted small">😐 ${esc(reason.label)}</span>${filled(e.boringAnswer) ? `<br>${esc(e.boringAnswer)}` : ''}</p>` : ''}
        ${line('📚', '學到', e.learned)}
        ${line('✨', '有趣的是', e.interesting)}
        ${line('❓', '我想知道', e.question)}
        ${line('🧭', '專題進度', e.projectProgress)}</div>`;
    };
    return `
      <section class="card jcard">
        <div class="card-head"><h2>${labelMD(d)}</h2>
          <span class="tag ${st.cls}">${n.skipped ? st.text : `${st.text.replace(/ \+\d+$/, '')}${n.awarded ? ` +${n.awarded} ⭐` : ''}`}</span></div>
        ${n.skipped ? `<p class="muted">${mom ? '這天選擇休息' : '休息一下沒關係，下次再記 🙂'}</p>` : cats.map(block).join('')}
        ${filled(n.momComment) ? `<div class="jcomment">💬 媽媽：${esc(n.momComment)}</div>` : ''}
        ${mom ? `<form class="jcomment-form" data-id="${esc(n.id)}"><textarea name="c" rows="2" maxlength="300" placeholder="回應孩子（選填）">${esc(n.momComment || '')}</textarea>
          <button class="btn btn-sm btn-primary" type="submit">${filled(n.momComment) ? '更新留言' : '留言'}</button></form>` : ''}
        ${main && writable ? `<div class="btn-row"><button class="btn btn-ghost" data-act="edit" data-date="${d}">${n.skipped ? '改成要寫' : dayProgress(n, cats).written < cats.length ? '✏️ 寫另一堂／修改' : '✏️ 修改'}</button></div>` : ''}
      </section>`;
  }

  // 以前的小記（這週以外的），按了才讀
  const loadOld = () => {
    if (unsubOld) return;
    unsubOld = watchNotes(kid, (l) => { oldNotes = l.filter((n) => !dates.includes(n.date)); redraw(); }, (e) => showError(e, '讀取小記'));
  };
  function history() {
    if (oldNotes === null) {
      return `<section class="card"><button class="row-btn" data-act="toggleOld" aria-expanded="${showOld}">
        <span class="grow"><strong>📚 以前的小記</strong></span><span class="muted">${showOld ? '載入中…' : '▼ 展開'}</span></button></section>`;
    }
    const old = oldNotes;
    if (!old.length) return '';
    return `<section class="card"><button class="row-btn" data-act="toggleOld" aria-expanded="${showOld}">
      <span class="grow"><strong>📚 以前的小記</strong> <span class="muted small">${old.length} 篇</span></span><span class="muted">${showOld ? '▲ 收起' : '▼ 展開'}</span></button></section>
      ${showOld ? old.map((n) => summary(n, false)).join('') : ''}`;
  }

  // 媽媽的每週摘要（含連續幾週的提示，只有媽媽看得到）
  function momSummary() {
    const w = weekStart(today);
    const s = weekSummary(cfg, kid, notes, w, today);
    const hints = sensitiveHints(notes, today, prompts, Number(cfg.hintWeeks) || 2);
    const hintText = (prompts.boringFlow || {}).parentHint || '這類課程近幾週有較多類似回應，可以找時間聊聊';
    const moods = Object.entries(s.moods).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${MOOD_EMOJI[m] || ''}${esc((feeling(m) || {}).label || m)} ${n}`).join('　');
    const lv = ['full', 'advanced', 'basic'].filter((l) => s.levels[l]).map((l) => `${LEVEL_LABEL[l]} ${s.levels[l]}`).join('・');
    return `<section class="card jsummary">
      <div class="card-head"><h2>📊 這週摘要</h2><span class="muted small">${labelMD(w)} 起</span></div>
      ${s.classDays ? `<p>上課 ${s.classDays} 天：寫了 <strong>${s.written}</strong> 天${s.skipped ? `、休息 ${s.skipped} 天` : ''}${s.missing ? `、還沒寫 ${s.missing} 天` : ''}${s.points ? `・小記 +${s.points} 點` : ''}</p>
        ${lv ? `<p class="muted small">完成程度：${lv}</p>` : ''}
        ${moods ? `<p>${moods}</p>` : ''}
        ${s.questions.length ? `<p class="muted small">❓ 孩子想知道的</p><ul class="wnotes">${s.questions.map((q) => `<li>${esc(q.text)} <span class="muted small">${labelMD(q.date)}${q.category ? `・${esc(categoryOf(q.category).label)}` : ''}</span></li>`).join('')}</ul>` : ''}` : '<p class="muted">這週還沒有上課</p>'}
      ${hints.map((h) => `<div class="jhint">💡 ${categoryOf(h.category).emoji} ${esc(categoryOf(h.category).label)}：${esc(hintText)}<br><span class="muted small">連續 ${h.weeks} 週都有「沒興趣／不喜歡／跟不上」的回應（只有你看得到）</span></div>`).join('')}
    </section>`;
  }

  function momView() {
    const thisWeek = dates.map((d) => summary(noteOf(d), false, d)).reverse().join('');
    const old = oldNotes || [];
    return `${momSummary()}${thisWeek || '<section class="card"><p class="empty">這週還沒有要寫小記的課</p></section>'}
      ${oldNotes === null ? `<button class="btn btn-ghost btn-block" data-act="toggleOld">📚 ${showOld ? '載入中…' : '看以前的小記'}</button>`
        : old.length ? `<h2 class="section-title">以前的小記 <span class="muted small">${old.length} 篇</span></h2>${old.slice(0, 30).map((n) => summary(n, false)).join('')}` : '<p class="empty">沒有以前的小記</p>'}`;
  }

  // ---- 事件 ----
  const TEXT_FIELDS = ['followUpAnswer', 'boringAnswer', 'learned', 'interesting', 'question', 'projectProgress'];
  body.addEventListener('input', (e) => {
    const cat = e.target.dataset && e.target.dataset.cat;
    if (!editing || !cat || !draft[cat] || !TEXT_FIELDS.includes(e.target.name)) return;
    draft[cat][e.target.name] = e.target.value;
    saveDraft();
    // 只更新提示和送出列（不重畫整張表單，避免打字時失去焦點）
    const tag = body.querySelector(`[data-hint="${cat}"]`);
    if (tag) { tag.textContent = classHint(cat); tag.classList.toggle('tag-ok', !!levelOf(draft[cat])); }
    const sub = body.querySelector('.jsubmit');
    if (sub) { sub.querySelector('span').textContent = submitText(); sub.querySelector('button').disabled = !anyLevel(); }
  });
  // 打完字離開欄位時，若出現「無聊」「累」等字，補上對應的追問
  // 只有追問真的要改變時才重畫（重畫會讓剛按下的按鈕失效，例如打完字直接按「完成」）
  const kwSig = () => Object.entries(draft || {}).map(([c, e]) => `${c}:${feelingInText(`${e.learned || ''} ${e.interesting || ''}`) === 'boring'}|${feelingInText(e.learned) === 'tired'}`).join(',');
  let lastSig = '';
  body.addEventListener('change', (e) => {
    const cat = e.target.dataset && e.target.dataset.cat;
    if (!editing || !cat || !['learned', 'interesting'].includes(e.target.name) || !(draft[cat] || {}).mood) return;
    const sig = kwSig();
    if (sig !== lastSig) { lastSig = sig; redraw(); }
  });
  const redraw = () => { const y = window.scrollY; draw(); window.scrollTo(0, y); };

  body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.closest('.jcomment-form');
    if (!f) return;
    const btn = f.querySelector('button');
    btn.disabled = true;
    try { await setMomComment(f.dataset.id, f.querySelector('textarea').value); toast('已留言', 'ok'); } catch (err) { showError(err, '留言'); } finally { btn.disabled = false; }
  });

  body.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const v = b.dataset.v, c = b.dataset.cat;
    try {
      switch (b.dataset.act) {
        case 'pickDate':
          if (!mom) go(`/k/${kid}/journal/${b.dataset.date}`);
          return;
        case 'mood': {
          const d = draft[c];
          if (d.mood !== v) { d.moodDetail = ''; d.followUpAnswer = ''; if (v !== 'boring') { d.boringReason = ''; d.boringAnswer = ''; } }
          d.mood = v; break;
        }
        case 'detail': draft[c].moodDetail = draft[c].moodDetail === v ? '' : v; break;
        case 'reason': if (draft[c].boringReason !== v) draft[c].boringAnswer = ''; draft[c].boringReason = v; break;
        case 'more': more.add(c); break;
        case 'toggleOld': showOld = mom ? true : !showOld; if (showOld) loadOld(); break;
        case 'edit': startEdit(b.dataset.date); break;
        case 'skip': {
          if (!(await confirmDialog('今天休息，不寫小記？\n休息不會扣點，這週內想寫還是可以回來寫。', { okLabel: '今天休息' }))) return;
          await saveNote(kid, date, { skipped: true });
          editing = false;
          toast('好好休息 🌙');
          break;
        }
        case 'save': {
          if (!anyLevel()) return;
          b.disabled = true;
          const cats = catsOn(cfg, kid, date);
          const classes = {};
          for (const k of cats) {
            const e = {};
            for (const f of CLASS_FIELDS) e[f] = typeof draft[k][f] === 'string' ? draft[k][f].trim().slice(0, 500) : '';
            classes[k] = e;
          }
          await saveNote(kid, date, { skipped: false, classes });
          clearDraft(date);
          editing = false;
          const pts = notePoints({ classes }, cats, date === today, cfg);
          const left = cats.filter((k) => !levelOf(classes[k])).length;
          toast(`完成了！+${pts} ⭐${left ? `　還有 ${left} 堂可以之後再寫` : ''}`, 'ok');
          break;
        }
        default: return;
      }
      if (editing) { saveDraft(); lastSig = kwSig(); }
      redraw();
    } catch (err) { showError(err, '儲存小記'); b.disabled = false; }
  });

  // 只讀需要的幾週：這週（填寫、補寫）＋媽媽「連續幾週」提示要看的前幾週
  const from = addDays(weekStart(today), -7 * (Math.max(1, Number(cfg.hintWeeks) || 2) - 1));
  const unsub = watchNotesRange(kid, from, today, (l) => { notes = l; draw(); }, (e) => showError(e, '讀取小記'));
  loadPrompts().then((p) => { prompts = p; draw(); }).catch((e) => showError(e, '讀取提示'));
  return () => { unsub(); unsubOld && unsubOld(); };
}
