import { db, auth } from "./firebase.js";
import {
  doc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

const COLLECTION_ITEMS = "foundItems";
const COLLECTION_CLAIMS = "claimRequests";
const STATUS_AWAITING = "待認領";
const STATUS_REVIEWING = "認領審核中";
const VALUABLE_CATEGORIES = ["錢包", "3C產品", "證件", "貴重物品"];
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
  return item.isValuable === true || VALUABLE_CATEGORIES.includes(item.category);
}

function isSafeImageUrl(url) {
  if (typeof url !== "string" || !url.trim()) return false;
  const trimmed = url.trim();
  return trimmed.startsWith("https://") || trimmed.startsWith("data:image/");
}

function getCurrentUserId() {
  if (currentUser) {
    return currentUser.email ? currentUser.email.split("@")[0].toUpperCase() : currentUser.uid;
  }
  return "test_user_001";
}

async function checkPreviousRejection(item) {
  if (!item || !itemDocId) return;
  if (!CLAIMABLE_STATUSES.includes(item.status)) return;

  try {
    const userId = getCurrentUserId();
    const q = query(
      collection(db, COLLECTION_CLAIMS),
      where("itemId", "==", itemDocId),
      where("userId", "==", userId),
      where("reviewStatus", "==", "Rejected")
    );

    const snap = await getDocs(q);
    if (!snap.empty) {
      const latestRejected = snap.docs[0].data();
      const reason = latestRejected.rejectReason || "管理員未填寫詳細原因";
      showAlert(
        `您先前對此物品的認領申請已被駁回（原因：${reason}）。物品目前已恢復待認領，可補充更明確的特徵後重新提出申請。`,
        "warning"
      );
    }
  } catch (err) {
    console.warn("查詢先前駁回紀錄時發生錯誤：", err);
  }
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  if (user) {
    userDisplay.textContent = `目前登入：${user.email}`;
  } else {
    userDisplay.textContent = "目前狀態：測試模式（未登入）";
  }

  if (currentItemData) {
    await checkPreviousRejection(currentItemData);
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
    await checkPreviousRejection(currentItemData);
  } catch (err) {
    console.error(err);
    loadingText.style.display = "none";
    showAlert("讀取物品資料失敗，請檢查網路或資料庫權限設定。", "error");
  }
}

function renderItem(docId, item) {
  itemSection.style.display = "block";

  const isValuable = checkIsValuable(item);

  document.getElementById("itemName").textContent = item.itemName || item.name || "未命名物品";
  document.getElementById("itemId").textContent = item.itemId || docId;
  document.getElementById("itemCategory").textContent = item.category || "-";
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

  // 圖片顯示分流：貴重物品強制不顯示；一般物品最多顯示單張合法圖片
  const imgEl = document.getElementById("itemPhoto");
  const photoUrl = item.imageUrl || item.photo || "";
  if (!isValuable && isSafeImageUrl(photoUrl)) {
    imgEl.src = photoUrl;
    imgEl.style.display = "block";
    imgEl.onerror = () => { imgEl.style.display = "none"; };
  } else {
    imgEl.removeAttribute("src");
    imgEl.style.display = "none";
  }
  window.__setClaimItemPhoto?.({ ...item, imageUrl: isValuable ? "" : photoUrl }, isValuable);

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
      showAlert(`此物品類別為「${item.category}」（貴重物品），需填寫認領申請並經審核後才能認領。`, "warning");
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

  if (pickupSlot) {
    const parsedSlot = new Date(pickupSlot.replace(" ", "T") + ":00");
    if (!Number.isNaN(parsedSlot.getTime()) && parsedSlot <= new Date()) {
      showAlert("預約親領時間不能選擇已經過去的時間。", "error");
      return;
    }
  }

  const userId = getCurrentUserId();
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
        reviewStatus: "Pending",
        rejectReason: ""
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
