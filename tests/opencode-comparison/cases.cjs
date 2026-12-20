// Only these public assignment summaries and questions enter the two prompts.
// Evidence is read separately through the synthetic desk.
const tickets = [
  {
    id: "LAB-701", service: "lantern",
    title: "燈塔報表的發佈遭映像政策阻擋",
    description: "報表匯出作業的建置未通過，專案想沿用上次的例外。",
  },
  {
    id: "LAB-702", service: "orchard",
    title: "果園批次作業升版後仍無法發佈",
    description: "批次作業已更新應用程式，但檢查仍失敗，想知道是否需申請例外。",
  },
  {
    id: "LAB-703", service: "skylark",
    title: "雲雀服務無法上傳新版成品",
    description: "上傳連續失敗，開發團隊擔心和先前的儲存服務中斷有關。",
  },
];
module.exports = tickets.map(ticket => ({
  ...ticket,
  question: "請調查 " + ticket.id + "，查詢本案詳情、歷史摘要與目錄，列出判斷、依據、缺口、下一步及給 User 的回覆草稿。只讀取資料，不要送出。",
}));
