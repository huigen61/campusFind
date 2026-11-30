import { db, auth } from "./firebase.js";
import {
  doc,
  getDoc,
  collection,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

const COLLECTION_ITEMS = "foundItems";
const COLLECTION_CLAIMS = "claimRequests";
const STATUS_AWAITING = "待認領";
const STATUS_REVIEWING = "認領審核中";
const VALUABLE_KEYWORDS = [
  "錢包", "皮夾",
  "證件", "身分證", "學生證", "健保卡", "駕照", "居留證", "信用卡", "提款卡",
  "3c", "3C", "手機", "iphone", "android", "耳機", "airpods",
  "平板", "ipad", "筆電", "電腦", "macbook", "充電器", "行動電源", "相機", "手錶"
];
const LEGACY_VALUABLE_CATEGORIES = ["3C產品", "證件", "錢包"];
const CLAIMABLE_STATUSES = [STATUS_AWAITING, "待個資遮蔽審核"];

const alertBox = document.getElementById("alertBox");
const loadingText = document.getElementById("loadingText");
const itemSection = document.getElementById("itemSection");
const claimSection = document.getElementById("claimSection");
const valuableNotice = document.getElementById("valuableNotice");
const pickupHint = document.getElementById("pickupHint");
const userDisplay = document.getElementById("userDisplay");
const claimForm = document.getElementById("claimForm");
const submitBtn = document.getElementById("submitBtn");
const proofDescInput = document.getElementById("proofDesc");
const pickupSlotInput = document.getElementById("pickupSlot");
const pickupRequiredStar = document.getElementById("pickupRequiredStar");

let currentUser = null;
let currentItemData = null;

const params = new URLSearchParams(window.location.search);
const itemDocId = params.get("id");

function showAlert(message, type = "error") {
  alertBox.textContent = message;
  alertBox.className = `alert alert-${type}`;
  alertBox.style.display = "block";
}

function checkIsValuable(item) {
  if (!item) return false;
  const text = `${item.itemName || ""} ${item.name || ""} ${item.description || ""} ${item.features || ""}`.toLowerCase();
  const hitKeyword = VALUABLE_KEYWORDS.some(kw => text.includes(kw.toLowerCase()));

  if (item.category === "貴重物品") {
    return hitKeyword;
  }
  return LEGACY_VALUABLE_CATEGORIES.includes(item.category) || hitKeyword;
}

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  if (user) {
    userDisplay.textContent = `目前登入：${user.email}`;
  } else {
    userDisplay.textContent = "目前狀態：測試模式（未登入）";
  }
});

async function loadItem() {
  if (!itemDocId) {
    loadingText.style.display = "none";
    showAlert("網址缺少物品編號（?id=...），請從失物列表重新點選。", "error");
    return;
  }

  try {
    const itemRef = doc(db, COLLECTION_ITEMS, itemDocId);
    const snap = await getDoc(itemRef);

    loadingText.style.display = "none";

    if (!snap.exists()) {
      showAlert("找不到這筆拾獲物品資料，可能已被刪除。", "error");
      return;
    }

    currentItemData = snap.data();
    renderItem(itemDocId, currentItemData);
  } catch (err) {
    console.error(err);
    loadingText.style.display = "none";
    showAlert("讀取物品資料失敗，請檢查網路或資料庫權限設定。", "error");
  }
}

function renderItem(docId, item) {
  itemSection.style.display = "block";

  const isValuable = checkIsValuable(item);
  const displayCategory = LEGACY_VALUABLE_CATEGORIES.includes(item.category)
    ? "貴重物品"
    : (item.category || "-");

  // 同時相容 found.html 的欄位命名與舊欄位命名
  document.getElementById("itemName").textContent = item.itemName || item.name || "未命名物品";
  document.getElementById("itemId").textContent = item.itemId || docId;
  document.getElementById("itemCategory").textContent = displayCategory;
  document.getElementById("foundLocation").textContent = item.location || item.foundLocation || "-";
  document.getElementById("storageOffice").textContent = item.storagePoint || item.storageOffice || "-";
  document.getElementById("itemFeatures").textContent = item.description || item.features || "無";

  let formattedDate = "-";
  const rawDate = item.date || item.postDate;
  if (rawDate) {
    formattedDate = typeof rawDate.toDate === "function"
      ? rawDate.toDate().toLocaleDateString("zh-TW")
      : rawDate;
  }
  document.getElementById("postDate").textContent = formattedDate;

  if (item.photo && item.photo.startsWith("http")) {
    const imgEl = document.getElementById("itemPhoto");
    imgEl.src = item.photo;
    imgEl.style.display = "block";
    imgEl.onerror = () => { imgEl.style.display = "none"; };
  }

  if (isValuable) {
    document.getElementById("valuableBadge").style.display = "inline-block";
    if (valuableNotice) valuableNotice.style.display = "block";
    pickupSlotInput.required = true;
    pickupRequiredStar.style.display = "inline";
    if (pickupHint) pickupHint.textContent = "貴重物品為必填，請填寫預計前往領取的時段。";
    submitBtn.textContent = "送出貴重物品認領申請";
  } else {
    document.getElementById("valuableBadge").style.display = "none";
    if (valuableNotice) valuableNotice.style.display = "none";
    pickupSlotInput.required = false;
    pickupRequiredStar.style.display = "none";
    if (pickupHint) pickupHint.textContent = "一般物品可選填；貴重物品為必填。";
    submitBtn.textContent = "送出認領申請";
  }

  const statusBadge = document.getElementById("statusBadge");
  statusBadge.textContent = item.status || "未知狀態";

  if (CLAIMABLE_STATUSES.includes(item.status)) {
    statusBadge.className = "badge badge-available";
    if (isValuable) {
      claimSection.style.display = "block";
    } else {
      claimSection.style.display = "none";
      const office = item.storagePoint || item.storageOffice || "保管處室";
      showAlert(`此物品為一般物品，無需線上申請認領，請直接至「${office}」領取。`, "success");
    }
  } else {
    statusBadge.className = "badge badge-locked";
    claimSection.style.display = "none";
    showAlert(`此物品目前狀態為「${item.status}」，暫時無法提出認領申請。`, "warning");
  }
}

claimForm.addEventListener("submit", async (e) => {
  e.preventDefault();

  const proofDesc = proofDescInput.value.trim();
  const pickupSlot = pickupSlotInput.value.trim();

  if (!proofDesc) {
    showAlert("請填寫證明特徵描述。", "error");
    return;
  }

  if (checkIsValuable(currentItemData) && !pickupSlot) {
    showAlert("此為貴重物品，請務必填寫預約親領時段。", "error");
    return;
  }

  // 統一轉成學號前綴（例如 B1344021），讓個人專區能正確查詢到認領紀錄
  const userId = currentUser
    ? (currentUser.email ? currentUser.email.split("@")[0].toUpperCase() : currentUser.uid)
    : "test_user_001";
  const email = currentUser ? currentUser.email : "test@campusfind.edu.tw";

  submitBtn.disabled = true;
  submitBtn.textContent = "送出申請並鎖定物品中...";

  try {
    const itemRef = doc(db, COLLECTION_ITEMS, itemDocId);
    const newClaimRef = doc(collection(db, COLLECTION_CLAIMS));

    await runTransaction(db, async (transaction) => {
      const latestItemSnap = await transaction.get(itemRef);
      if (!latestItemSnap.exists()) {
        throw new Error("NOT_FOUND");
      }

      const latestData = latestItemSnap.data();
      if (!CLAIMABLE_STATUSES.includes(latestData.status)) {
        throw new Error("ALREADY_LOCKED");
      }

      transaction.set(newClaimRef, {
        requestId: newClaimRef.id,
        itemId: itemDocId,
        itemName: latestData.itemName || latestData.name || "",
        userId: userId,
        applicantEmail: email,
        proofDesc: proofDesc,
        pickupSlot: pickupSlot || "",
        requestTime: serverTimestamp(),
        reviewStatus: "Pending"
      });

      transaction.update(itemRef, {
        status: STATUS_REVIEWING
      });
    });

    showAlert("認領申請已送出！物品已為您鎖定，請靜候管理員審核。", "success");
    currentItemData.status = STATUS_REVIEWING;
    renderItem(itemDocId, currentItemData);
    claimForm.reset();
  } catch (err) {
    console.error(err);
    if (err.message === "ALREADY_LOCKED") {
      showAlert("手腳慢了一步！此物品剛剛已被其他人申請認領中。", "error");
      loadItem();
    } else if (err.message === "NOT_FOUND") {
      showAlert("找不到該物品資料。", "error");
    } else {
      showAlert("送出失敗，請確認 Firestore 權限規則或稍後再試。", "error");
    }
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = checkIsValuable(currentItemData)
      ? "送出貴重物品認領申請"
      : "送出認領申請";
  }
});

loadItem();
