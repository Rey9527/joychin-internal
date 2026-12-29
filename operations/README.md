# 久金工作中心 Preview · 第一階段

入口為 `/operations/`。工作票和事件按模組讀取，歷史報價可按客戶、單號、日期和品項搜尋。兩者的正式試算表資料皆唯讀。

正式網站的首頁與既有業務流程不在此次變更範圍內。兩支 API 只在 Vercel Preview 啟用。預覽建立後，以同一個固定的 Preview hostname 設定 `OPS_APP_ORIGIN`，並在公司 Google Cloud OAuth Web Client 註冊完整回呼 `https://<preview>/api/operations-auth?action=callback`。

| Preview 變數 | 用途 |
|---|---|
| OPS_GOOGLE_CLIENT_ID / OPS_GOOGLE_CLIENT_SECRET | 公司 Web OAuth Client |
| OPS_SESSION_KEY | 獨立的 32-byte base64 隨機值 |
| OPS_ALLOWED_EMAILS | 以逗號分隔的明確授權帳號 |
| OPS_APP_ORIGIN | 與 OAuth 回呼一致的固定 Preview 來源 |
| OPS_READ_SHEET_ID | 既有公司試算表，保持 Restricted |
| OPS_TEST_SHEET_ID | 獨立試算表，名稱以 Joy Chin TEST 開頭 |
| OPS_TEST_WRITER_JSON | 只獲准編輯測試表的 Google service account 憑證 |

變數限此分支的 Preview。Google 使用者至少需要讀取相應試算表的權限。測試表只放合成資料，含 Tickets 與 TicketEvents，欄位與正式表一致。測試票使用 TEST- 前綴與非空的 last_update。可以停用寫入，方法是移除測試服務帳號變數。

工作票更新、版本佔用和稽核事件在同一次 Google Sheets batchUpdate。相同票號與舊版本使用同一 namedRangeId，Google 拒絕重複 ID，所以競爭寫入只有一筆可提交。此保護適用於經本 API 寫入的隔離測試表。測試表中請避免同時從試算表手動移動或編輯工作票列。調整正式資料寫入屬於後續上線範圍。

驗收時用測試票執行準備、寄出、確認收到和結案。同一請求重送須只留一筆稽核事件。以兩個畫面從同一版本提交不同異動，第二筆應被拒絕。請用授權與未授權帳號分別驗證登入、資料讀取和登出。
