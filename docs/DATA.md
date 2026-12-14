# 資料結構與安全設計

所有資料都放在 `families/{FAMILY_ID}/` 底下（預設 `families/home`）。日期一律是台灣時間的 `YYYY-MM-DD` 字串。

## 集合一覽

| 路徑 | 說明 | 主要欄位 |
|---|---|---|
| `families/{fid}` | 家庭本身 | `setupBy`（建立者裝置 uid）, `createdAt` |
| `devices/{uid}` | **已配對的裝置**（權限的依據） | `isMom`, `kids: ['kidA', …]`, `label`, `pairedAt` |
| `pairRequests/{uid}` | 等待媽媽核可的裝置 | `code`（4 位數）, `label`, `createdAt` |
| `members/{mom\|kidA\|kidB}` | 使用者（媽媽與小孩） | `role`, `name`, `emoji`, `color`, `goal: {title, emoji, points, rewardId}`（目標，只有媽媽能設定） |
| `meta/settings` | 點數規則、科目、通知（`defaultsVersion`：預設值版本，舊家庭第一次打開第 2 版時會把舊的預設值寫進來） | `bonusAllDone`（全部完成獎勵）, `defaultTaskPoints`, `subjects: [{id, name, color}]`, `notify: {mom:{…}, kid:{…}, quietStart, quietEnd, dailyTime}` |
| `private/pin` | 媽媽 PIN（PBKDF2 雜湊＋鹽） | `hash`, `salt`, `updatedAt` |
| `tasks/{id}` | 進度（任務） | `kidId`, `date`（本週進度未排時為空字串）, `kind: weekly`（本週進度才有）, `week`／`weekEnd`（該週週一／週日）, `itemApproved`, `title`, `note`, `subject`, `points`, `createdBy: mom\|kid`, `status: pending\|approved\|rejected`, `momNote`（媽媽的建議） |
| `routines/{id}` | 每日固定事項 | `kidId`, `title`, `points`, `weekdays: [0-6]`, `active`, `order` |
| `items/{kidId}_{date}_{sourceId}` | 每日清單項目 | `kidId`, `date`, `sourceType: task\|routine`, `sourceId`, `title`, `points`, `done`, `doneAt`, `review: none\|pending\|approved\|returned`, `returnNote` |
| `ledger/{id}` | **點數流水帳** | `kidId`, `amount`（可為負）, `type: task\|bonus\|adjust\|redeem`, `title`, `date`, `refId`, `createdAt`, `createdBy` |

| `events/{id}` | 課程（非學校行程，沒有點數） | `kidId`, `title`, `subject`, `start`, `end`（HH:MM）, `repeat: weekly\|once`, `weekdays`, `from`, `until`, `date`, `skipDates`（只取消某一次）, `note` |
| `rewards/{id}` | 兌換項目 | `title`, `emoji`, `cost`, `active` |
| `redemptions/{id}` | 兌換申請與紀錄 | `kidId`, `rewardId`, `title`, `emoji`, `cost`, `status: pending\|approved\|rejected\|cancelled`, `momNote`, `createdAt`, `decidedAt` |
| `pushTokens/{uid}` | 裝置的推播權杖（只有伺服器會讀） | `token`, `ua`, `updatedAt` |
| `pushQueue/{id}` | 勿擾時段暫存的通知（伺服器專用） | `who`, `title`, `body`, `url`, `tag`, `createdAt` |
| `meta/pushState` | 每日提醒是否已發（伺服器專用） | `lastDaily` |
| `wordLists/{id}` | 單字字庫 | `name`, `kind: cram\|general`（補習班／一般字庫）, `kids[]`, `testDate`（補習班考試日）, `count`, `active` |
| `wordLists/{id}/chunks/{n}` | 字庫內容（每 200 字一份） | `words: [{w, pos, zh, ex}]`（`pos` 詞性可省略，只顯示不考） |
| `wordProgress/{kidId}` | 單字學習進度 | `w: { 單字: { b: 熟練度 0–6, d: 下次複習日, n: 練習次數, x: 答錯次數, t: 學會日 } }` |
| `wordSessions/{kidId}_{日期}` | 當天的單字練習 | `kidId`, `date`, `newWords[]`, `reviewWords[]`, `wrong[]`, `finished`, `perfect`, `practice`（完成後額外練習的次數）, `practiceLog: [{mode: wrong\|all, words, misses, at}]` |
| `tts/{雜湊}` | 雲端語音快取（伺服器寫入，裝置只能讀單筆） | `text`, `audio`（base64 MP3）, `createdAt` |
| `meta/ttsUsage` | 雲端語音每日用量（伺服器專用） | `date`, `chars` |
| `classNotes/{kidId}_{日期}` | 課後小記（設定的上課日） | 孩子寫：`skipped`（今天休息）, `classes: { humanities\|math_science\|project: { mood, moodDetail, followUpAnswer, boringReason, boringAnswer, learned, interesting, question, projectProgress } }`（每一類課各自紀錄；舊資料的 `memorable`＋最外層欄位＋`extraCategory`／`extraText` 讀取時會轉成這個格式）；伺服器寫：`levels: { 類別: basic\|advanced\|full\|null }`, `level`（最高的一堂）, `awarded`（已入帳點數，每一類課分開算再加總）, `onTheDay`；媽媽寫：`momComment`, `momCommentAt` |
| `weeklyJournals/{kidId}_{週一}` | 週末記事錄整理 | 孩子寫：`sections: { 類別: { text } }`, `status: draft\|done`, `submittedAt`；伺服器寫：`awarded`（在「那週週六～交的前一天」送出且有內容才入帳一次；交的日子是 `meta/settings.journal.weeklyDue`：1 週一、2 週二（預設）、3 週三） |
| `customStarters/{kidId}` | 孩子自訂的開頭句 | `list: [{ id, category, text }]` |
| `meta/journalPrompts` | 課後小記的提示文字（可省略，沒有就用 `data/journalPrompts.json`） | 和 `data/journalPrompts.json` 相同格式 |
| `momLogs/{kidId}_{日期}` | 照顧紀錄（**只有媽媽裝置能讀寫**） | `meds: { 藥物id: { status: taken\|skipped, at: 'HH:MM', note } }`, `mood: { score: 1-5, note }`, `learning: { score: 1-5, note }`, `observed: { list: [副作用], note }`, `sleep: { bed, wake, note }`（記在上床那天，起床時間隔天早上補） |
| `private/care` | 照顧紀錄設定（只有媽媽能讀） | `kids[]`, `morningTime`, `eveningTime`, `meds: [{ id, name, dose, when: morning\|bedtime, sideEffects[] }]` |
| `threads/{kidId}` | 對話串的已讀時間 | `momReadAt`, `kidReadAt` |
| `threads/{kidId}/messages/{id}` | 留言 | `from: mom\|kid`, `text`（最多 500 字）, `createdAt` |

## 流程

**進度**：媽媽新增的進度直接是 `approved`；小孩新增的進度是 `pending`、0 點，等媽媽確認後才會有點數，也才會出現在清單上。
媽媽可以在確認時修改內容、日期、點數，並留下 `momNote`，小孩看得到。

**本週進度**：媽媽只訂內容、科目和點數，指定是哪一週（`kind: 'weekly'`, `date: ''`）。
小孩在排程上方的「📦 本週待安排」選一天，把 `date` 填上，不需要媽媽再確認；之後就和一般進度一樣進入每日清單。
日期排定後小孩不能自己改（避免為了「全部完成獎勵」把做不完的進度挪走）；媽媽可以「退回重排」把日期清空，小孩再重新選。入帳後 `itemApproved = true`。
過了那週還沒排的會標示「逾期未安排」，由媽媽移到本週、下週或刪除。

**每日清單**：打開某天的清單時，App 會把「當天已確認的進度」和「符合星期的固定事項」合併，缺少的項目就建立。
項目 ID 固定為 `{kidId}_{date}_{sourceId}`，所以兩台裝置同時打開也不會重複。
媽媽裝置還會順便同步「被改名、改點數、刪除」的來源；已入帳的項目永遠不會被動到。

**指定完成時間**：固定事項（`routines.dueTime`）與進度（`tasks.dueTime`）可以指定「HH:MM 前完成」，會複製到清單項目（`items.dueTime`，小孩補建時安全規則檢查必須和來源一致）。小孩勾選送出時 `doneAt` 由伺服器決定（規則要求等於 `request.time`）。送出時間晚於「日期＋指定時間」就算逾時：核可時點數減半（無條件捨去，記錄在 `items.late`、`items.awarded`，流水帳標題註明），那天也不能拿全部完成獎勵。指定時間前 30 分鐘提醒孩子（`notify.kid.timed`）。

**期限**：`tasks.due`（選填，媽媽設定）。本週進度只能排在期限當天或之前（安全規則也檢查）。期限前兩天開始，孩子在「放學後提醒」（`notify.afterSchoolTime`，預設 16:30）收到通知，首頁顯示「⏳ 快到期的作業」；前一天晚上的每日提醒也會列出「明天截止」。過了期限還沒完成照樣順延，期限當天結束時通知媽媽一次。查詢用到 `tasks (kidId, due)` 複合索引。

**媽媽補登**：前 3 天內忘了按完成的項目，媽媽可以在那天的清單按「補登完成」（已經逾時減半核可的是「補登準時」）。一個交易內：項目標成那天準時完成並核可（`backfilled: true`、`backfillNote`、`late: false`，`doneAt` 記成指定時間或那天 20:00）；還沒入帳的入全額（`ledger/task_{itemId}`），逾時減半入帳過的另外補差額（`ledger/backfill_{itemId}`）；被順延的作業日期改回那天、`carriedFrom`／`carryCount` 退回、之後日期因順延多出來的項目刪除（之後已經勾選或入帳的不能補登）。每日單字不能補登。孩子會看到「👩 媽媽補登」。

**自動順延**：每天早上 07:00，伺服器的排程（配合放學時間每 30 分鐘一次，見 docs/PUSH.md）把前一天沒完成的「進度」（含本週進度）移到隔天，`tasks.carriedFrom` 記錄從哪幾天順延來、`carryCount` 是次數；前一天的清單項目標成 `missed: true, carriedTo: 新日期`（沒有項目的話伺服器會建立一筆），所以前一天不算全部完成。已勾選待核可、已入帳的不順延；固定事項與每日單字不順延；本週進度順延超過週日就變成「逾期未安排」（`date: ''`）。媽媽在早上收到通知；孩子的提醒合併在放學後提醒裡。進度記錄在 `meta/pushState.lastCarry`。

**改期與退回重排**：今天和過去日子的清單項目一旦建立就不會自動刪除。來源被改期、退回重排、刪除或停用時，媽媽裝置會把項目標成 `missed: true`（顯示「已改期／取消」），它仍然算在那天，所以那天不會因此變成「全部完成」。媽媽可以手動「從這天移除」。小孩不能勾選 `missed` 的項目。

**點數**：
1. 小孩勾選 → 項目變成 `pending`（顯示「待核可」，還不算點數）。送出後小孩不能取消，只有媽媽能退回。
2. 媽媽核可 → 在**同一個交易**裡把項目改成 `approved`，並新增一筆流水帳 `ledger/task_{itemId}`。
   流水帳 ID 固定，所以重複按也只會入帳一次。
3. 當天所有項目都核可後，新增 `ledger/bonus_{kidId}_{date}`（每天最多一次）。
4. 媽媽退回 → 項目回到未完成並附上原因，不會產生流水帳。

**目前點數 = 該小孩所有流水帳 `amount` 的總和**。沒有任何地方存放「總點數」，所以：
- 每一點都查得到來源（哪一天、哪個項目、誰核可）。
- 要更正只能新增一筆 `adjust`（手動調整，需填原因），舊紀錄不會被改寫。
- 兌換核可時新增一筆負數的 `redeem` 紀錄（ID 固定為 `redeem_{申請ID}`，不會重複扣點）。

**兌換（先預留點數）**：
1. 小孩申請兌換 → `redemptions` 新增一筆 `pending`。
2. 「可用點數 = 目前點數 − 所有申請中的點數」，可用點數不夠就不能再申請。
3. 媽媽核可 → 同一個交易中把申請改成 `approved`，並寫入負數流水帳；媽媽退回或小孩取消 → 預留的點數自動釋放。

**目標**：媽媽在設定中為每個小孩設定目標（名稱、圖示、點數），小孩首頁與點數頁顯示「目前點數／目標點數，還差 N 點」。

**每日單字**：
- 每天學 `settings.words.perDay` 個新字（預設 5）。補習班單字（考試日未過）優先，不足的用一般字庫補滿（預設隨機抽選，可在設定改成照字庫順序；同一個小孩同一天抽到的字固定）。
- 複習依遺忘曲線：答對後熟練度 +1，隔 1、2、4、7、15、30、60 天再考；答錯回到熟練度 0、隔天再考。每天最多複習 20 個到期的字。
- 補習班考前一天與當天，學過的字整份複習。
- 同一個字同時在補習班單字和字庫裡時，顯示以補習班那一份為主，缺的詞性、中文、例句自動從字庫補齊（只影響顯示，不會改到字庫內容）。
- 流程：新字卡（發音、中文、例句）→ 新字選意思 → 新字拼字 → 複習。答錯的題目會排到最後再考一次，直到答對。
- 複習每個字出一題，題型隨機搭配（`settings.words.types` 可關閉個別題型）：看中文拼字、例句填空（拼字／選擇）、聽音拼字、字母重組、配對（4～5 個字一組）。剛學的字偏向提示多的題型，熟的字偏向填空與聽音拼字；考試日還沒過的補習班單字一律出聽音拼字（新學時的拼字題也是），和「老師唸、孩子拼」的考法一致。
- 例句填空會把例句裡的字挖空；字尾只多了 s／ed／ing 時只挖原形、把字尾留在畫面上；找不到（不規則變化）就改出其他題型。
- 例句填空（拼字）直接顯示中文與詞性（句子常常不只一個字能填），提示是第一個字母與字數；例句填空（選擇）與聽音拼字的提示是中文。提示都要點了才顯示；看過提示而答對的字，熟練度不升級，照原本的間隔再複習。
- 第一次答錯就寫進 `wordSessions.wrong`，中途離開重來也不會消失；完成時 `wrong` 是空的才算 `perfect`。
- 完成後自動把清單項目 `items/{kidId}_{日期}_words` 標成待核可（點數 `settings.words.points`）；媽媽核可時若 `perfect`，同一個交易多寫一筆 `ledger/wordbonus_…`（`settings.words.perfectBonus`）。
- 發音預設使用雲端語音（`functions/tts.js`，Google Cloud Text-to-Speech）：文字的雜湊當作 `tts/{id}`，先讀快取，沒有才呼叫伺服器合成；慢速是把同一段聲音放慢播放。失敗或離線時改用裝置內建的語音朗讀。

**留言已讀**：打開對話時更新自己的 `momReadAt`／`kidReadAt`；我傳的訊息若 `createdAt` 早於對方的讀取時間，就顯示「已讀」。

## 安全規則重點（`firestore.rules`）

**身分**：每台裝置以 Firebase 匿名登入取得固定的 uid。只有在 `devices/{uid}` 存在時才算「已配對」。
媽媽 PIN 只是媽媽裝置上的介面鎖，真正的權限由裝置配對決定，所以小孩無法靠繞過介面取得權限。

| 誰 | 可以做 |
|---|---|
| 未登入 | 什麼都不行 |
| 未配對裝置 | 只能查詢家庭是否存在、送出／取消**自己的**配對申請、讀自己的裝置文件 |
| 第一台裝置 | 家庭尚未存在時，可以用一次批次寫入建立家庭並成為媽媽裝置（家庭已存在就不行） |
| 小孩裝置 | 只能讀寫 `kids` 清單內小孩的資料；本週進度只能把還沒排的排到同一週的某一天，排定後不能自己改；課程、兌換項目只能看；兌換申請的點數必須等於兌換項目的點數，只能取消自己申請中的項目，不能自己核可；留言只能以「小孩」身分發言、不能修改或刪除，已讀只能更新 `kidReadAt`；新增的進度必須是 `pending`、0 點；只能修改／刪除自己尚未確認的進度；清單項目只能勾選送出（`review` 改成 `pending`），送出後不能自己取消、不能自己核可，只有媽媽能退回；補建清單項目時，點數必須和媽媽設定的來源一致；**不能**寫入流水帳、設定、成員、固定事項；讀不到 PIN 雜湊 |
| 課後小記 | 孩子只能寫自己的小記（文件 ID 必須是 `{kidId}_{日期}`），不能寫 `level`／`awarded`／`onTheDay`（點數由伺服器依填寫內容計算入帳：只加不扣、只限同一週今天以前的上課日），不能寫媽媽留言；媽媽也不能改點數欄位。記事錄整理同樣只能寫自己的，`awarded` 只有伺服器能寫 |
| 照顧紀錄 | `momLogs`、`private/care` 只有媽媽裝置能讀寫，孩子的裝置連資料都讀不到 |
| 媽媽裝置 | 全部可讀寫，**但流水帳只能新增，任何人都不能修改或刪除** |

`tests/rules.test.mjs` 有 44 項自動測試驗證上述規則；`tests/srs.test.mjs` 有 7 項測試驗證單字解析與遺忘曲線排程；`tests/functions.test.mjs` 有 12 項測試驗證通知的觸發、對象、勿擾時段與每日提醒。

**推播**：每台裝置開啟通知後，把權杖寫到 `pushTokens/{自己的uid}`（只能寫自己的、任何用戶端都讀不到）。
伺服器依 `devices` 判斷對象：媽媽的通知送到 `isMom` 的裝置；小孩的通知送到配對給該小孩、且不是媽媽的裝置。

## 索引

| 集合 | 欄位 | 用途 |
|---|---|---|
| `tasks` | `kidId` ↑, `date` ↑ | 排程與「一個月內行程」的日期範圍查詢 |
| `tasks` | `kidId` ↑, `due` ↑ | 快到期的作業 |
| `ledger` | `kidId` ↑, `createdAt` ↓ | 點數頁先讀最近 50 筆；首頁「有新紀錄就重新加總」的訊號 |
| `ledger` | `kidId` ↑, `date` ↑ | 點數頁選月份時只讀那個月 |
| `ledger` | `kidId` ↑, `amount` ↑ | 首頁目前點數的伺服器加總（`sum('amount')`） |
| `classNotes` | `kidId` ↑, `date` ↑ | 首頁、記事錄整理只讀這週（那週）的小記 |

**讀得少一點**：資料越多，一次讀全部越慢（尤其 iPhone 的本機快取）。所以首頁的目前點數用伺服器加總（`getAggregateFromServer` + `sum`），不把每筆紀錄讀進手機；點數頁先讀最近 50 筆；小記只讀需要的那幾週，以前的按了才讀。索引還沒部署好、或伺服器加總失敗時，會自動改回讀全部（畫面照常可用、點數照常顯示）。

其他查詢都只有等號條件，Firestore 不需要額外索引。
