import { db, auth } from "./firebase.js";

import {
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

import {
    collection,
    getDocs,
    query,
    where,
    doc,
    getDoc,
    updateDoc,
    deleteDoc,
    runTransaction,
    serverTimestamp,
    arrayUnion
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";


// 集合名稱
const COLLECTION_CLAIMS = "claimRequests";
const COLLECTION_ITEMS = "foundItems";
const COLLECTION_USERS = "users";
const COLLECTION_NOTIFICATIONS = "notifications";
const COLLECTION_DISPOSAL = "disposalLists";

// 物品狀態
const STATUS_WAITING = "待認領";
const STATUS_REVIEWING = "認領審核中";
const STATUS_TO_PICKUP = "待領取";
const STATUS_RECEIVED = "已領取";
const STATUS_DISPOSED = "已報廢";
const STATUS_POLICE = "已送警局";

// 貴重物品類別（一般物品為非貴重類別）
const VALUABLE_CATEGORIES = ["錢包", "3C產品", "證件", "貴重物品"];

// 頁面元素
const alertBox = document.getElementById("alertBox");
const loadingText = document.getElementById("loadingText");
const claimList = document.getElementById("claimList");
const completedClaimList = document.getElementById("completedClaimList");
const claimSearchInput = document.getElementById("claimSearchInput");
const clearClaimSearchBtn = document.getElementById("clearClaimSearchBtn");
const deleteItemSearchInput = document.getElementById("deleteItemSearchInput");
const clearDeleteItemSearchBtn = document.getElementById("clearDeleteItemSearchBtn");
const completedSearchInput = document.getElementById("completedSearchInput");
const clearCompletedSearchBtn = document.getElementById("clearCompletedSearchBtn");
const adminItemList = document.getElementById("adminItemList");
const overdueNotificationList = document.getElementById("overdueNotificationList");
const matchNotificationList = document.getElementById("matchNotificationList");
const disposalList = document.getElementById("disposalList");

// 領取預約時間表元素
const scheduleDateInput = document.getElementById("scheduleDateInput");
const refreshScheduleBtn = document.getElementById("refreshScheduleBtn");
const pickupScheduleList = document.getElementById("pickupScheduleList");

// 暫存資料供即時搜尋與時間表使用
let allClaimRecords = [];
let allCompletedRecords = [];
let allFoundItems = [];

function getTodayDateString() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

// 切換功能區塊
function initTabs() {
    const tabButtons = document.querySelectorAll(".tab-btn");
    const tabPanels = document.querySelectorAll(".tab-panel");

    tabButtons.forEach((btn) => {
        btn.addEventListener("click", () => {
            const targetId = btn.getAttribute("data-tab");

            tabButtons.forEach((b) => b.classList.remove("active"));
            tabPanels.forEach((p) => p.classList.remove("active"));

            btn.classList.add("active");
            const targetPanel = document.getElementById(targetId);
            if (targetPanel) {
                targetPanel.classList.add("active");
            }

            if (targetId === "panelSchedule") {
                renderPickupSchedule();
            } else if (targetId === "panelCompleted") {
                loadCompletedClaims();
            } else if (targetId === "panelDeleteItems") {
                loadFoundItems();
            }
        });
    });
}

initTabs();

function isGeneralItem(item) {
    return !VALUABLE_CATEGORIES.includes(item?.category || "");
}

function isSafeImageUrl(url) {
    if (typeof url !== "string" || !url.trim()) return false;
    const trimmed = url.trim();
    return trimmed.startsWith("data:image/") || trimmed.startsWith("https://");
}

function addItemPhoto(card, item) {
    if (!isGeneralItem(item) || item?.isValuable === true) {
        const note = document.createElement("p");
        note.className = "info";
        note.style.color = "#991b1b";
        note.style.fontWeight = "bold";
        note.textContent = "照片政策：貴重物品不顯示照片";
        card.appendChild(note);
        return;
    }

    const src = item.imageUrl || item.photo;
    if (!isSafeImageUrl(src)) return;

    const img = document.createElement("img");
    img.src = src;
    img.alt = `${item.itemName || item.name || "拾獲物"}照片`;
    img.style.display = "block";
    img.style.maxWidth = "240px";
    img.style.maxHeight = "180px";
    img.style.objectFit = "cover";
    img.style.borderRadius = "8px";
    img.style.border = "1px solid #cbd5e1";
    img.style.margin = "8px 0 10px";
    img.onerror = () => img.remove();
    card.appendChild(img);
}

// 取得物品描述（僅供管理員審核比對）
function getAdminItemDescription(item) {
    return (
        item?.adminDescription ||
        item?.description ||
        item?.features ||
        item?.itemDesc ||
        ""
    ).trim();
}

function showAlert(message, type = "error") {
    alertBox.textContent = message;
    alertBox.className = `alert alert-${type}`;
    alertBox.style.display = "block";
}

function maskEmail(email) {
    if (!email || !email.includes("@")) {
        return "未提供";
    }

    const parts = email.split("@");
    return parts[0].substring(0, 4) + "****@" + parts[1];
}

function addInfo(card, label, value) {
    const p = document.createElement("p");
    p.className = "info";
    p.textContent = label + "：" + (value || "未提供");
    card.appendChild(p);
}

// 以醒目樣式顯示僅限管理員查看的物品描述，方便與認領證明比對
function addSecretDescription(card, value) {
    const p = document.createElement("p");
    p.className = "info";
    p.style.background = "#eff6ff";
    p.style.borderLeft = "4px solid #1e3a8a";
    p.style.padding = "8px 12px";
    p.style.borderRadius = "6px";
    p.style.color = "#1e3a8a";
    p.style.fontWeight = "bold";
    p.textContent = "物品描述（僅管理員可見）：" + (value || "未填寫");
    card.appendChild(p);
}

// 修改物品詳細描述
async function updateItemDescription(itemDocId, newDescription) {
    const trimmed = (newDescription || "").trim();
    if (!trimmed) {
        throw new Error("物品描述不能為空。");
    }

    const itemRef = doc(db, COLLECTION_ITEMS, itemDocId);
    await updateDoc(itemRef, {
        adminDescription: trimmed,
        description: trimmed,
        adminDescUpdatedAt: serverTimestamp()
    });
    showAlert("已更新物品詳細描述。", "success");
}

function addDescriptionEditor(card, itemDocId, currentDesc) {
    const box = document.createElement("div");
    box.className = "desc-edit-box";

    const textarea = document.createElement("textarea");
    textarea.className = "desc-textarea";
    textarea.value = currentDesc || "";

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.textContent = "儲存描述";
    saveBtn.className = "action-btn save-desc-btn";

    saveBtn.addEventListener("click", async () => {
        if (!confirm("確定要更新這筆物品的詳細描述嗎？")) {
            return;
        }
        saveBtn.disabled = true;
        try {
            await updateItemDescription(itemDocId, textarea.value);
            await Promise.all([loadClaims(), loadFoundItems()]);
        } catch (error) {
            console.error(error);
            showAlert(error.message || "更新物品描述失敗，請稍後再試。");
            saveBtn.disabled = false;
        }
    });

    box.appendChild(textarea);
    box.appendChild(saveBtn);
    card.appendChild(box);
}

async function refreshAdminSections() {
    await Promise.all([
        loadClaims(),
        loadCompletedClaims(),
        loadFoundItems(),
        loadNotifications(),
        loadDisposalRecords()
    ]);
}

function addButton(card, text, className, callback, options = {}) {
    const button = document.createElement("button");

    button.textContent = text;
    button.className = `action-btn ${className}`;

    button.addEventListener("click", async () => {
        let extraValue = null;

        if (typeof options.beforeConfirm === "function") {
            extraValue = options.beforeConfirm();
            if (extraValue === null || extraValue === undefined) {
                return;
            }
        }

        const confirmMsg = options.confirmMessage || `確定要${text}嗎？`;
        if (!confirm(confirmMsg)) {
            return;
        }

        button.disabled = true;

        try {
            await callback(extraValue);
            await refreshAdminSections();
        } catch (error) {
            console.error(error);
            showAlert(error.message || "操作失敗，請稍後再試。");
            button.disabled = false;
        }
    });

    card.appendChild(button);
}

function getPostDate(value) {
    if (!value) {
        return null;
    }

    if (typeof value.toDate === "function") {
        return value.toDate();
    }

    if (value instanceof Date) {
        return value;
    }

    const date = new Date(String(value).trim().replace(/\//g, "-"));

    if (isNaN(date.getTime())) {
        return null;
    }

    return date;
}

function getBaseDateValue(item) {
    return item?.date || item?.postDate || item?.createdAt || null;
}

function getSortTime(value) {
    if (!value) return 0;

    if (typeof value.toMillis === "function") {
        return value.toMillis();
    }
    if (typeof value.toDate === "function") {
        const d = value.toDate();
        return isNaN(d.getTime()) ? 0 : d.getTime();
    }
    if (value instanceof Date) {
        return isNaN(value.getTime()) ? 0 : value.getTime();
    }
    if (typeof value === "number") {
        return isNaN(value) ? 0 : value;
    }
    if (typeof value === "string") {
        const normalized = value.trim().replace(/\//g, "-");
        const d = new Date(normalized);
        return isNaN(d.getTime()) ? 0 : d.getTime();
    }
    return 0;
}

function getDaysSincePost(postDate) {
    const date = getPostDate(postDate);

    if (!date) {
        return null;
    }

    const now = new Date();

    return Math.floor(
        (now.getTime() - date.getTime()) /
        (1000 * 60 * 60 * 24)
    );
}

function getDisposalBatchId(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");

    return `D${year}${month}-B01`;
}

function formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}/${month}/${day}`;
}

function formatTimestamp(value) {
    const date = getPostDate(value);

    if (!date) {
        return "未提供";
    }

    return date.toLocaleString("zh-TW");
}

// 清理舊的「已報廢」資料、23天提醒及30天一般物品自動報廢並刪除
async function checkOverdueItems() {
    const disposedQuery = query(
        collection(db, COLLECTION_ITEMS),
        where("status", "==", STATUS_DISPOSED)
    );
    const disposedSnapshot = await getDocs(disposedQuery);
    for (const disposedDoc of disposedSnapshot.docs) {
        await deleteDoc(doc(db, COLLECTION_ITEMS, disposedDoc.id));
    }

    const itemsQuery = query(
        collection(db, COLLECTION_ITEMS),
        where("status", "==", STATUS_WAITING)
    );

    const snapshot = await getDocs(itemsQuery);

    const today = new Date();

    for (const itemDoc of snapshot.docs) {
        const item = itemDoc.data();
        const itemId = itemDoc.id;
        const postRaw = getBaseDateValue(item);

        if (!postRaw) {
            continue;
        }

        const days = getDaysSincePost(postRaw);

        if (days === null || days < 0) {
            continue;
        }

        const itemRef = doc(db, COLLECTION_ITEMS, itemId);

        // 上架滿23天，建立提醒
        if (days >= 23 && item.userId) {
            const noticeId = itemId + "_23day";

            const noticeRef = doc(
                db,
                COLLECTION_NOTIFICATIONS,
                noticeId
            );

            await runTransaction(db, async (transaction) => {
                const noticeSnap = await transaction.get(noticeRef);
                const currentItem = await transaction.get(itemRef);

                if (
                    !noticeSnap.exists() &&
                    currentItem.exists() &&
                    currentItem.data().status === STATUS_WAITING
                ) {
                    const itemTitle = currentItem.data().itemName || currentItem.data().name || "拾獲物品";
                    transaction.set(noticeRef, {
                        notificationId: noticeId,
                        userId: item.userId,
                        content: `物品「${itemTitle}」已上架23天，請留意後續處理。`,
                        type: "逾期提醒",
                        isRead: false,
                        sentTime: serverTimestamp()
                    });
                }
            });
        }

        // 上架滿30天且為一般物品，寫入報廢批次紀錄並直接從 foundItems 刪除
        if (days >= 30 && isGeneralItem(item)) {
            const batchId = getDisposalBatchId(today);

            const disposalRef = doc(
                db,
                COLLECTION_DISPOSAL,
                batchId
            );

            await runTransaction(db, async (transaction) => {
                const currentItem = await transaction.get(itemRef);
                const batchSnap = await transaction.get(disposalRef);

                if (
                    !currentItem.exists() ||
                    currentItem.data().status !== STATUS_WAITING ||
                    !isGeneralItem(currentItem.data())
                ) {
                    return;
                }

                const latestItem = currentItem.data();
                const consistentBaseDate = getBaseDateValue(latestItem) || "";

                const disposalItem = {
                    itemId: itemId,
                    itemName: latestItem.itemName || latestItem.name || "",
                    category: latestItem.category || "",
                    features: getAdminItemDescription(latestItem),
                    foundLocation: latestItem.location || latestItem.foundLocation || "",
                    storageOffice: latestItem.storagePoint || latestItem.storageOffice || "",
                    postDate: consistentBaseDate,
                    disposedAt: new Date().toISOString(),
                    status: STATUS_DISPOSED
                };

                if (batchSnap.exists()) {
                    transaction.update(disposalRef, {
                        items: arrayUnion(disposalItem)
                    });
                } else {
                    const scheduledDate = new Date(today);
                    scheduledDate.setDate(
                        scheduledDate.getDate() + 7
                    );

                    transaction.set(disposalRef, {
                        batchNo: batchId,
                        createDate: formatDate(today),
                        scheduledDate: formatDate(scheduledDate),
                        items: [disposalItem]
                    });
                }

                transaction.delete(itemRef);
            });
        }

        // 上架滿30天且為貴重物品，自動改為「已送警局」並發送通知
        if (days >= 30 && !isGeneralItem(item)) {
            await runTransaction(db, async (transaction) => {
                const currentItem = await transaction.get(itemRef);
                if (!currentItem.exists() || currentItem.data().status !== STATUS_WAITING) {
                    return;
                }

                const latestItem = currentItem.data();
                const itemTitle = latestItem.itemName || latestItem.name || "貴重物品";

                transaction.update(itemRef, {
                    status: STATUS_POLICE,
                    policeTransferredAt: serverTimestamp()
                });

                if (latestItem.userId) {
                    const noticeId = itemId + "_30day_police";
                    const noticeRef = doc(db, COLLECTION_NOTIFICATIONS, noticeId);
                    transaction.set(noticeRef, {
                        notificationId: noticeId,
                        userId: latestItem.userId,
                        content: `貴重物品「${itemTitle}」已上架滿30天，依規定已移交警局處理。`,
                        type: "30天送警局通知",
                        isRead: false,
                        sentTime: serverTimestamp()
                    });
                }
            });
        }
    }
}

async function updateClaim(claimDocId, action, rejectReason = "") {
    const trimmedReason = (rejectReason || "").trim();

    if (action === "reject" && !trimmedReason) {
        throw new Error("駁回申請時必須填寫駁回原因。");
    }

    const claimRef = doc(db, COLLECTION_CLAIMS, claimDocId);

    await runTransaction(db, async (transaction) => {
        const claimSnap = await transaction.get(claimRef);

        if (!claimSnap.exists()) {
            throw new Error("找不到認領申請資料。");
        }

        const claim = claimSnap.data();

        if (!claim.itemId) {
            throw new Error("認領申請缺少 itemId，無法更新物品。");
        }

        const itemRef = doc(db, COLLECTION_ITEMS, claim.itemId);
        const itemSnap = await transaction.get(itemRef);

        if (!itemSnap.exists()) {
            throw new Error("找不到對應的拾獲物品。");
        }

        const item = itemSnap.data();

        if (action === "approve" || action === "reject") {
            if (claim.reviewStatus !== "Pending") {
                throw new Error("此申請已經審核，無法重複操作。");
            }

            if (item.status !== STATUS_REVIEWING) {
                throw new Error("物品目前狀態不允許審核，請重新確認。");
            }

            if (action === "approve") {
                transaction.update(claimRef, {
                    reviewStatus: "Approved",
                    rejectReason: "",
                    approvedAt: serverTimestamp()
                });

                transaction.update(itemRef, {
                    status: STATUS_TO_PICKUP,
                    approvedAt: serverTimestamp()
                });
            } else {
                transaction.update(claimRef, {
                    reviewStatus: "Rejected",
                    rejectReason: trimmedReason,
                    rejectedAt: serverTimestamp()
                });

                transaction.update(itemRef, {
                    status: STATUS_WAITING
                });
            }
        }

        if (action === "complete") {
            if (claim.reviewStatus !== "Approved") {
                throw new Error("只有已核准的申請才能完成領取。");
            }

            if (item.status !== STATUS_TO_PICKUP) {
                throw new Error("物品目前不是待領取狀態。");
            }

            transaction.update(claimRef, {
                reviewStatus: "Completed",
                completedAt: serverTimestamp()
            });

            transaction.update(itemRef, {
                status: STATUS_RECEIVED,
                receivedAt: serverTimestamp()
            });
        }
    });

    const messages = {
        approve: "認領申請已核准，物品已改為待領取。",
        reject: `認領申請已駁回（原因：${trimmedReason}），物品已恢復待認領並可重新申請。`,
        complete: "現場領取完成，物品已改為已領取，並已留存於「已領取紀錄」。"
    };

    showAlert(messages[action], "success");
}

async function deleteFoundItem(itemDocId) {
    const trimmedId = (itemDocId || "").trim();
    if (!trimmedId) {
        throw new Error("缺少物品編號，無法刪除。");
    }

    const itemRef = doc(db, COLLECTION_ITEMS, trimmedId);

    await runTransaction(db, async (transaction) => {
        const itemSnap = await transaction.get(itemRef);
        if (!itemSnap.exists()) {
            throw new Error("找不到該筆拾獲物品，可能已被刪除。");
        }
        transaction.delete(itemRef);
    });

    showAlert("已刪除該筆刊登物品。", "success");
}

// 依搜尋關鍵字渲染認領審核卡片（不顯示照片，避免外洩特徵影響驗證）
function renderFilteredClaims() {
    const keyword = (claimSearchInput?.value || "").trim().toLowerCase();
    claimList.innerHTML = "";

    if (allClaimRecords.length === 0) {
        claimList.textContent = "目前沒有待審核或待領取的申請。";
        return;
    }

    const filtered = allClaimRecords.filter(({ docId, claim, userData, itemData }) => {
        if (!keyword) return true;
        const itemTitle = itemData.itemName || itemData.name || claim.itemName || "";
        const requestId = claim.requestId || docId || "";
        const secretDesc = getAdminItemDescription(itemData);
        const searchableText = [
            itemTitle,
            requestId,
            claim.userId,
            userData.name,
            claim.applicantEmail,
            userData.email,
            secretDesc,
            claim.proofDesc,
            claim.pickupSlot
        ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();

        return searchableText.includes(keyword);
    });

    if (filtered.length === 0) {
        claimList.textContent = `找不到符合「${claimSearchInput.value.trim()}」的認領申請。`;
        return;
    }

    for (const { docId, claim, userData, itemData } of filtered) {
        const card = document.createElement("div");
        card.className = "claim-card";

        const title = document.createElement("h3");
        title.textContent =
            itemData.itemName || itemData.name || claim.itemName || "未命名物品";

        card.appendChild(title);

        addInfo(card, "申請編號", claim.requestId || docId);
        addInfo(card, "學號", claim.userId);
        addInfo(card, "姓名", userData.name);

        addInfo(
            card,
            "電子郵件",
            maskEmail(userData.email || claim.applicantEmail)
        );

        // 管理員專用：直接顯示刊登者填寫的物品描述，方便比對申請人的認領證明
        addSecretDescription(card, getAdminItemDescription(itemData));
        addInfo(card, "申請人認領證明", claim.proofDesc);
        addInfo(card, "預約時段", claim.pickupSlot);

        const status = document.createElement("span");
        status.className = "status";

        if (claim.reviewStatus === "Pending") {
            status.textContent = "待審核";
        } else {
            status.textContent = "已核准，等待領取";
        }

        card.appendChild(status);

        if (claim.reviewStatus === "Pending") {
            addButton(card, "核准認領", "approve-btn", () =>
                updateClaim(docId, "approve")
            );

            addButton(
                card,
                "駁回申請",
                "reject-btn",
                (reason) => updateClaim(docId, "reject", reason),
                {
                    beforeConfirm: () => {
                        const input = prompt("請輸入駁回原因（此原因將顯示於使用者個人專區）：");
                        if (input === null) return null;
                        const trimmed = input.trim();
                        if (!trimmed) {
                            alert("請輸入駁回原因後再送出。");
                            return null;
                        }
                        return trimmed;
                    },
                    confirmMessage: "確定要駁回這筆認領申請嗎？駁回後物品將恢復待認領。"
                }
            );
        }

        if (claim.reviewStatus === "Approved") {
            addButton(card, "現場領取完成", "approve-btn", () =>
                updateClaim(docId, "complete")
            );
        }

        claimList.appendChild(card);
    }
}

// 依搜尋關鍵字渲染已領取紀錄卡片（唯讀留存，不顯示照片）
function renderFilteredCompletedClaims() {
    if (!completedClaimList) return;

    const keyword = (completedSearchInput?.value || "").trim().toLowerCase();
    completedClaimList.innerHTML = "";

    if (allCompletedRecords.length === 0) {
        completedClaimList.textContent = "目前沒有已領取紀錄。";
        return;
    }

    const filtered = allCompletedRecords.filter(({ docId, claim, userData, itemData }) => {
        if (!keyword) return true;
        const itemTitle = itemData.itemName || itemData.name || claim.itemName || "";
        const requestId = claim.requestId || docId || "";
        const searchableText = [
            itemTitle,
            requestId,
            claim.itemId,
            claim.userId,
            userData.name,
            claim.applicantEmail,
            userData.email,
            claim.pickupSlot,
            itemData.status
        ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();

        return searchableText.includes(keyword);
    });

    if (filtered.length === 0) {
        completedClaimList.textContent = `找不到符合「${completedSearchInput.value.trim()}」的已領取紀錄。`;
        return;
    }

    for (const { docId, claim, userData, itemData } of filtered) {
        const card = document.createElement("div");
        card.className = "claim-card";

        const title = document.createElement("h3");
        title.textContent =
            itemData.itemName || itemData.name || claim.itemName || "未命名物品";
        card.appendChild(title);

        addInfo(card, "申請編號", claim.requestId || docId);
        addInfo(card, "物品編號", claim.itemId);
        addInfo(card, "學號", claim.userId);
        addInfo(card, "姓名", userData.name);
        addInfo(card, "電子郵件", maskEmail(userData.email || claim.applicantEmail));
        addInfo(card, "預約時段", claim.pickupSlot);
        addInfo(card, "完成領取時間", formatTimestamp(claim.completedAt || claim.approvedAt));
        addInfo(card, "物品目前狀態", itemData.status || STATUS_RECEIVED);

        const status = document.createElement("span");
        status.className = "status status-completed";
        status.textContent = "已領取";
        card.appendChild(status);

        completedClaimList.appendChild(card);
    }
}

completedSearchInput?.addEventListener("input", renderFilteredCompletedClaims);
clearCompletedSearchBtn?.addEventListener("click", () => {
    completedSearchInput.value = "";
    renderFilteredCompletedClaims();
    completedSearchInput.focus();
});

// 已領取紀錄分頁（唯讀留存，不顯示照片）
async function loadCompletedClaims() {
    if (!completedClaimList) return;

    try {
        completedClaimList.textContent = "正在載入已領取紀錄...";

        const q = query(
            collection(db, COLLECTION_CLAIMS),
            where("reviewStatus", "==", "Completed")
        );

        const snapshot = await getDocs(q);

        if (snapshot.empty) {
            allCompletedRecords = [];
            renderFilteredCompletedClaims();
            return;
        }

        const records = [];

        for (const docSnap of snapshot.docs) {
            const claim = docSnap.data();
            let userData = {};
            let itemData = {};

            if (claim.userId) {
                try {
                    const userSnap = await getDoc(doc(db, COLLECTION_USERS, claim.userId));
                    if (userSnap.exists()) userData = userSnap.data();
                } catch (e) {
                    console.warn("讀取已領取紀錄的使用者資料失敗：", e);
                }
            }

            if (claim.itemId) {
                try {
                    const itemSnap = await getDoc(doc(db, COLLECTION_ITEMS, claim.itemId));
                    if (itemSnap.exists()) itemData = itemSnap.data();
                } catch (e) {
                    console.warn("讀取已領取紀錄的物品資料失敗：", e);
                }
            }

            records.push({ docId: docSnap.id, claim, userData, itemData });
        }

        records.sort((a, b) => {
            const tA = getSortTime(
                a.claim.completedAt || a.claim.approvedAt || a.claim.createdAt
            );
            const tB = getSortTime(
                b.claim.completedAt || b.claim.approvedAt || b.claim.createdAt
            );
            return tB - tA;
        });

        allCompletedRecords = records;
        renderFilteredCompletedClaims();
    } catch (error) {
        console.error("讀取已領取紀錄失敗：", error);
        completedClaimList.textContent = `讀取已領取紀錄失敗（${error.code || "error"}）：${error.message}`;
    }
}

// 領取預約時間表
function renderPickupSchedule() {
    if (!pickupScheduleList) return;

    const selectedDate = scheduleDateInput?.value || getTodayDateString();
    if (scheduleDateInput && !scheduleDateInput.value) {
        scheduleDateInput.value = selectedDate;
    }

    const rows = allClaimRecords
        .filter(({ claim }) => {
            const slotStr = String(claim.pickupSlot || "");
            const dateStr = String(claim.pickupDate || "");
            return slotStr.includes(selectedDate) || dateStr.startsWith(selectedDate);
        })
        .sort((a, b) =>
            String(a.claim.pickupSlot || "").localeCompare(String(b.claim.pickupSlot || ""), "zh-Hant")
        );

    pickupScheduleList.innerHTML = "";

    if (rows.length === 0) {
        pickupScheduleList.textContent = `${selectedDate} 目前沒有預約領取紀錄。`;
        return;
    }

    const table = document.createElement("table");
    table.className = "schedule-table";

    const thead = document.createElement("thead");
    const trHead = document.createElement("tr");
    ["預約時段", "認領人（學號）", "領取物品", "狀態", "操作"].forEach((text) => {
        const th = document.createElement("th");
        th.textContent = text;
        trHead.appendChild(th);
    });
    thead.appendChild(trHead);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const { docId, claim, userData, itemData } of rows) {
        const tr = document.createElement("tr");

        const tdSlot = document.createElement("td");
        tdSlot.textContent = claim.pickupSlot || "未提供";

        const tdUser = document.createElement("td");
        tdUser.textContent = `${userData.name || "未提供"}${claim.userId ? `（${claim.userId}）` : ""}`;

        const tdItem = document.createElement("td");
        tdItem.textContent = itemData.itemName || itemData.name || claim.itemName || "未命名物品";

        const tdStatus = document.createElement("td");
        tdStatus.textContent = claim.reviewStatus === "Pending" ? "待審核" : "已核准，等待領取";

        const tdAction = document.createElement("td");
        if (claim.reviewStatus === "Approved") {
            addButton(tdAction, "現場領取完成", "approve-btn", () =>
                updateClaim(docId, "complete")
            );
        } else {
            tdAction.textContent = "—";
        }

        tr.appendChild(tdSlot);
        tr.appendChild(tdUser);
        tr.appendChild(tdItem);
        tr.appendChild(tdStatus);
        tr.appendChild(tdAction);
        tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    pickupScheduleList.appendChild(table);
}

scheduleDateInput?.addEventListener("change", renderPickupSchedule);
refreshScheduleBtn?.addEventListener("
