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

// 管理員帳號識別
const ADMIN_USER_ID = "ADMIN001";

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
const claimSearchInput = document.getElementById("claimSearchInput");
const clearClaimSearchBtn = document.getElementById("clearClaimSearchBtn");
const adminItemList = document.getElementById("adminItemList");
const overdueNotificationList = document.getElementById("overdueNotificationList");
const matchNotificationList = document.getElementById("matchNotificationList");
const disposalList = document.getElementById("disposalList");

// 暫存認領申請資料供即時搜尋使用
let allClaimRecords = [];

// 切換三個功能區塊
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
        });
    });
}

initTabs();

function isGeneralItem(item) {
    return !VALUABLE_CATEGORIES.includes(item?.category || "");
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
            await Promise.all([
                loadClaims(),
                loadFoundItems(),
                loadNotifications(),
                loadDisposalRecords()
            ]);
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

// 統一的基準日期來源：算逾期天數與寫入報廢紀錄的 postDate 完全一致
function getBaseDateValue(item) {
    return item?.date || item?.postDate || item?.createdAt || null;
}

// 取得排序用的時間戳記（毫秒），抓不到則回傳 0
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

// 以日曆日期（當天 00:00:00）計算已刊登天數，避免時分秒造成跨天誤差
function getDaysSincePost(postDate) {
    const date = getPostDate(postDate);

    if (!date) {
        return null;
    }

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfPostDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());

    return Math.floor(
        (startOfToday.getTime() - startOfPostDay.getTime()) /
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

// 清理舊的「已報廢」資料、23天提醒（通知刊登者與管理員）及30天一般物品/貴重物品處理
async function checkOverdueItems() {
    // 1. 先將資料庫中先前已經標記為「已報廢」的殘留文件全部刪除
    const disposedQuery = query(
        collection(db, COLLECTION_ITEMS),
        where("status", "==", STATUS_DISPOSED)
    );
    const disposedSnapshot = await getDocs(disposedQuery);
    for (const disposedDoc of disposedSnapshot.docs) {
        await deleteDoc(doc(db, COLLECTION_ITEMS, disposedDoc.id));
    }

    // 2. 檢查所有「待認領」物品是否滿 23 天或 30 天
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
        const itemTitle = item.itemName || item.name || "拾獲物品";

        // 上架滿 23 天，建立提醒（通知刊登者與管理員）
        if (days >= 23) {
            if (item.userId) {
                const userNoticeId = itemId + "_23day";
                const userNoticeRef = doc(db, COLLECTION_NOTIFICATIONS, userNoticeId);

                await runTransaction(db, async (transaction) => {
                    const noticeSnap = await transaction.get(userNoticeRef);
                    const currentItem = await transaction.get(itemRef);

                    if (
                        !noticeSnap.exists() &&
                        currentItem.exists() &&
                        currentItem.data().status === STATUS_WAITING
                    ) {
                        const latestTitle = currentItem.data().itemName || currentItem.data().name || itemTitle;
                        transaction.set(userNoticeRef, {
                            notificationId: userNoticeId,
                            userId: item.userId,
                            content: `物品「${latestTitle}」已上架23天，請留意後續處理。`,
                            type: "逾期提醒",
                            isRead: false,
                            sentTime: serverTimestamp()
                        });
                    }
                });
            }

            const adminNoticeId = itemId + "_23day_admin";
            const adminNoticeRef = doc(db, COLLECTION_NOTIFICATIONS, adminNoticeId);

            await runTransaction(db, async (transaction) => {
                const adminNoticeSnap = await transaction.get(adminNoticeRef);
                const currentItem = await transaction.get(itemRef);

                if (
                    !adminNoticeSnap.exists() &&
                    currentItem.exists() &&
                    currentItem.data().status === STATUS_WAITING
                ) {
                    const latestTitle = currentItem.data().itemName || currentItem.data().name || itemTitle;
                    transaction.set(adminNoticeRef, {
                        notificationId: adminNoticeId,
                        userId: ADMIN_USER_ID,
                        content: `【管理員提醒】物品「${latestTitle}」已上架${days}天，請留意後續處理。`,
                        type: "逾期提醒",
                        isRead: false,
                        sentTime: serverTimestamp()
                    });
                }
            });
        }

        // 上架滿 30 天且為一般物品，寫入報廢批次紀錄並直接從 foundItems 刪除
        if (days >= 30 && isGeneralItem(item)) {
            const batchId = getDisposalBatchId(today);
            const disposalRef = doc(db, COLLECTION_DISPOSAL, batchId);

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
                    features: latestItem.description || latestItem.features || "",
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
                    scheduledDate.setDate(scheduledDate.getDate() + 7);

                    transaction.set(disposalRef, {
                        batchNo: batchId,
                        createDate: formatDate(today),
                        scheduledDate: formatDate(scheduledDate),
                        items: [disposalItem]
                    });
                }

                // 寫入報廢紀錄後，直接從 foundItems 資料庫刪除該筆物品
                transaction.delete(itemRef);
            });
        }

        // 上架滿 30 天且為貴重物品，自動改為「已送警局」並發送通知
        if (days >= 30 && !isGeneralItem(item)) {
            await runTransaction(db, async (transaction) => {
                const currentItem = await transaction.get(itemRef);
                if (!currentItem.exists() || currentItem.data().status !== STATUS_WAITING) {
                    return;
                }

                const latestItem = currentItem.data();
                const latestTitle = latestItem.itemName || latestItem.name || "貴重物品";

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
                        content: `貴重物品「${latestTitle}」已上架滿30天，依規定已移交警局處理。`,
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
                reviewStatus: "Completed"
            });

            transaction.update(itemRef, {
                status: STATUS_RECEIVED
            });
        }
    });

    const messages = {
        approve: "認領申請已核准，物品已改為待領取。",
        reject: `認領申請已駁回（原因：${trimmedReason}），物品已恢復待認領並可重新申請。`,
        complete: "現場領取完成，物品已改為已領取。"
    };

    showAlert(messages[action], "success");
}

async function deleteFoundItem(itemDocId) {
    if (!itemDocId) {
        throw new Error("缺少物品編號，無法刪除。");
    }

    const itemRef = doc(db, COLLECTION_ITEMS, itemDocId);

    await runTransaction(db, async (transaction) => {
        const itemSnap = await transaction.get(itemRef);
        if (!itemSnap.exists()) {
            throw new Error("找不到該筆拾獲物品，可能已被刪除。");
        }
        transaction.delete(itemRef);
    });

    showAlert("已刪除該筆刊登物品。", "success");
}

// 依搜尋關鍵字渲染認領審核卡片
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
        const searchableText = [
            itemTitle,
            requestId,
            claim.userId,
            userData.name,
            claim.applicantEmail,
            userData.email,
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

        addInfo(card, "認領證明", claim.proofDesc);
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

async function loadClaims() {
    try {
        loadingText.style.display = "block";
        claimList.innerHTML = "";

        const q = query(
            collection(db, COLLECTION_CLAIMS),
            where("reviewStatus", "in", ["Pending", "Approved"])
        );

        const snapshot = await getDocs(q);
        loadingText.style.display = "none";

        const records = [];

        for (const docSnap of snapshot.docs) {
            const claim = docSnap.data();

            let userData = {};
            let itemData = {};

            if (claim.userId) {
                const userSnap = await getDoc(
                    doc(db, COLLECTION_USERS, claim.userId)
                );

                if (userSnap.exists()) {
                    userData = userSnap.data();
                }
            }

            if (claim.itemId) {
                const itemSnap = await getDoc(
                    doc(db, COLLECTION_ITEMS, claim.itemId)
                );

                if (itemSnap.exists()) {
                    itemData = itemSnap.data();
                }
            }

            records.push({
                docId: docSnap.id,
                claim,
                userData,
                itemData
            });
        }

        allClaimRecords = records;
        renderFilteredClaims();

    } catch (error) {
        console.error("讀取認領申請失敗：", error);
        loadingText.style.display = "none";
        claimList.textContent = "讀取認領申請失敗：" + error.message;
    }
}

claimSearchInput?.addEventListener("input", renderFilteredClaims);
clearClaimSearchBtn?.addEventListener("click", () => {
    claimSearchInput.value = "";
    renderFilteredClaims();
    claimSearchInput.focus();
});

async function loadFoundItems() {
    try {
        adminItemList.textContent = "正在載入刊登物品...";

        const snapshot = await getDocs(collection(db, COLLECTION_ITEMS));
        adminItemList.innerHTML = "";

        const activeDocs = snapshot.docs.filter(
            (itemSnap) => itemSnap.data().status !== STATUS_DISPOSED
        );

        if (activeDocs.length === 0) {
            adminItemList.textContent = "目前沒有已刊登的物品。";
            return;
        }

        for (const itemSnap of activeDocs) {
            const item = itemSnap.data();
            const card = document.createElement("div");
            card.className = "record-card";

            const title = document.createElement("h3");
            title.textContent = item.itemName || item.name || "未命名物品";
            card.appendChild(title);

            addInfo(card, "物品編號", itemSnap.id);
            addInfo(card, "刊登者帳號／學號", item.userId);
            addInfo(card, "物品類別", item.category);
            addInfo(card, "拾獲地點", item.location || item.foundLocation);
            addInfo(card, "保管據點", item.storagePoint || item.storageOffice);
            addInfo(card, "目前狀態", item.status);

            addButton(
                card,
                "刪除物品",
                "reject-btn",
                () => deleteFoundItem(itemSnap.id),
                {
                    confirmMessage: `確定要永久刪除物品「${item.itemName || item.name || itemSnap.id}」嗎？此操作無法復原。`
                }
            );

            adminItemList.appendChild(card);
        }
    } catch (error) {
        console.error("讀取刊登物品失敗：", error);
        adminItemList.textContent = "讀取刊登物品失敗：" + error.message;
    }
}

function renderNotificationCards(container, records, emptyMessage) {
    container.innerHTML = "";

    if (!records.length) {
        container.textContent = emptyMessage;
        return;
    }

    for (const docSnap of records) {
        const notice = docSnap.data();

        const card = document.createElement("div");
        card.className = "record-card";

        const title = document.createElement("h3");
        title.textContent = notice.type || "通知紀錄";
        card.appendChild(title);

        addInfo(card, "通知編號", notice.notificationId || docSnap.id);
        addInfo(card, "通知對象", notice.userId);
        addInfo(card, "通知內容", notice.content || notice.message);
        addInfo(card, "讀取狀態", notice.isRead ? "已讀" : "未讀");
        addInfo(card, "建立時間", formatTimestamp(notice.sentTime || notice.createdAt));

        container.appendChild(card);
    }
}

// 23天提醒與配對成功通知分區（依最新日期由新到舊排列）
async function loadNotifications() {
    try {
        overdueNotificationList.textContent = "正在載入23天提醒通知紀錄...";
        matchNotificationList.textContent = "正在載入配對成功通知紀錄...";

        const snapshot = await getDocs(
            collection(db, COLLECTION_NOTIFICATIONS)
        );

        const sortedDocs = snapshot.docs.sort((a, b) => {
            const timeA = getSortTime(a.data().sentTime || a.data().createdAt);
            const timeB = getSortTime(b.data().sentTime || b.data().createdAt);
            return timeB - timeA;
        });

        const overdueRecords = sortedDocs.filter((d) => {
            const data = d.data();
            const type = String(data.type || "");
            const content = String(data.content || data.message || "");
            return type.includes("逾期") || type.includes("23") || content.includes("23天");
        });

        const matchRecords = sortedDocs.filter((d) => {
            const data = d.data();
            const type = String(data.type || "");
            const content = String(data.content || data.message || "");
            return type.includes("配對") || content.includes("配對成功");
        });

        renderNotificationCards(
            overdueNotificationList,
            overdueRecords,
            "目前沒有23天提醒通知紀錄。"
        );

        renderNotificationCards(
            matchNotificationList,
            matchRecords,
            "目前沒有配對成功通知紀錄。"
        );

    } catch (error) {
        console.error("讀取通知紀錄失敗：", error);
        overdueNotificationList.textContent = "讀取通知紀錄失敗：" + error.message;
        matchNotificationList.textContent = "讀取通知紀錄失敗：" + error.message;
    }
}

// 渲染「
