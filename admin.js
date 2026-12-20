import { db, auth } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
    collection, getDocs, query, where, doc, getDoc, updateDoc, deleteDoc,
    runTransaction, serverTimestamp, arrayUnion
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const COLLECTION_CLAIMS = "claimRequests";
const COLLECTION_ITEMS = "foundItems";
const COLLECTION_USERS = "users";
const COLLECTION_NOTIFICATIONS = "notifications";
const COLLECTION_DISPOSAL = "disposalLists";

const STATUS_WAITING = "待認領";
const STATUS_REVIEWING = "認領審核中";
const STATUS_TO_PICKUP = "待領取";
const STATUS_RECEIVED = "已領取";
const STATUS_DISPOSED = "已報廢";
const STATUS_POLICE = "已送警局";
const VALUABLE_CATEGORIES = ["錢包", "3C產品", "證件", "貴重物品"];

const $ = (id) => document.getElementById(id);
const alertBox = $("alertBox"), loadingText = $("loadingText"), claimList = $("claimList");
const completedClaimList = $("completedClaimList"), adminItemList = $("adminItemList");
const overdueNotificationList = $("overdueNotificationList"), matchNotificationList = $("matchNotificationList");
const disposalList = $("disposalList"), pickupScheduleList = $("pickupScheduleList");
const claimSearchInput = $("claimSearchInput"), clearClaimSearchBtn = $("clearClaimSearchBtn");
const deleteItemSearchInput = $("deleteItemSearchInput"), clearDeleteItemSearchBtn = $("clearDeleteItemSearchBtn");
const completedSearchInput = $("completedSearchInput"), clearCompletedSearchBtn = $("clearCompletedSearchBtn");
const scheduleDateInput = $("scheduleDateInput"), refreshScheduleBtn = $("refreshScheduleBtn");

let allClaimRecords = [], allCompletedRecords = [], allFoundItems = [];

const getTodayDateString = () => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
};

function initTabs() {
    const btns = document.querySelectorAll(".tab-btn"), panels = document.querySelectorAll(".tab-panel");
    btns.forEach((btn) => btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-tab");
        btns.forEach((b) => b.classList.remove("active"));
        panels.forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        $(id)?.classList.add("active");
        if (id === "panelSchedule") renderPickupSchedule();
        else if (id === "panelCompleted") loadCompletedClaims();
        else if (id === "panelDeleteItems") loadFoundItems();
    }));
}
initTabs();

const isGeneralItem = (item) => !VALUABLE_CATEGORIES.includes(item?.category || "");
const getAdminItemDescription = (item) => (item?.adminDescription || item?.description || item?.features || item?.itemDesc || "").trim();
const getBaseDateValue = (item) => item?.date || item?.postDate || item?.createdAt || null;

const isRestrictedItemDesc = (item) => {
    if (!item) return false;
    if (item.category === "證件") return true;
    return item.isValuable === true && !isGeneralItem(item);
};

function showAlert(msg, type = "error") {
    if (!alertBox) return;
    alertBox.textContent = msg;
    alertBox.className = `alert alert-${type}`;
    alertBox.style.display = "block";
}

function maskEmail(email) {
    if (!email || !email.includes("@")) return "未提供";
    const [u, d] = email.split("@");
    return `${u.slice(0, 4)}****@${d}`;
}

function addInfo(card, label, value) {
    const p = document.createElement("p");
    p.className = "info";
    p.textContent = `${label}：${value || "未提供"}`;
    card.appendChild(p);
}

function addSecretDescription(card, value, options = {}) {
    const p = document.createElement("p");
    p.className = "info";
    const isRestricted = options.isRestricted ?? false;
    const label = isRestricted ? "物品描述（僅管理員可見）" : "物品描述（前台公開特徵）";
    p.style.cssText = isRestricted
        ? "background:#eff6ff;border-left:4px solid #1e3a8a;padding:8px 12px;border-radius:6px;color:#1e3a8a;font-weight:bold;"
        : "background:#f8fafc;border-left:4px solid #475569;padding:8px 12px;border-radius:6px;color:#334155;font-weight:bold;";
    p.textContent = `${label}：${value || "未填寫"}`;
    card.appendChild(p);
}

function addItemPhoto(card, item) {
    if (!isGeneralItem(item) || item?.isValuable === true) {
        const note = document.createElement("p");
        note.className = "info";
        note.style.cssText = "color:#991b1b;font-weight:bold;";
        note.textContent = "照片政策：貴重物品不顯示照片";
        card.appendChild(note);
        return;
    }
    const src = item.imageUrl || item.photo;
    if (typeof src !== "string" || (!src.startsWith("data:image/") && !src.startsWith("https://"))) return;
    const img = document.createElement("img");
    img.src = src;
    img.alt = `${item.itemName || item.name || "拾獲物"}照片`;
    img.style.cssText = "display:block;max-width:240px;max-height:180px;object-fit:cover;border-radius:8px;border:1px solid #cbd5e1;margin:8px 0 10px;";
    img.onerror = () => img.remove();
    card.appendChild(img);
}

async function updateItemDescription(itemDocId, newDescription) {
    const trimmed = (newDescription || "").trim();
    if (!trimmed) throw new Error("物品描述不能為空。");
    await updateDoc(doc(db, COLLECTION_ITEMS, itemDocId), {
        adminDescription: trimmed, description: trimmed, adminDescUpdatedAt: serverTimestamp()
    });
    showAlert("已更新物品詳細描述。", "success");
}

function addDescriptionEditor(card, itemDocId, currentDesc) {
    const box = document.createElement("div");
    box.className = "desc-edit-box";
    const ta = document.createElement("textarea");
    ta.className = "desc-textarea";
    ta.value = currentDesc || "";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "儲存描述";
    btn.className = "action-btn save-desc-btn";
    btn.addEventListener("click", async () => {
        if (!confirm("確定要更新這筆物品的詳細描述嗎？")) return;
        btn.disabled = true;
        try {
            await updateItemDescription(itemDocId, ta.value);
            await Promise.all([loadClaims(), loadFoundItems()]);
        } catch (e) {
            showAlert(e.message || "更新物品描述失敗。");
            btn.disabled = false;
        }
    });
    box.append(ta, btn);
    card.appendChild(box);
}

async function refreshAdminSections() {
    await Promise.all([loadClaims(), loadCompletedClaims(), loadFoundItems(), loadNotifications(), loadDisposalRecords()]);
}

function addButton(card, text, className, callback, options = {}) {
    const btn = document.createElement("button");
    btn.textContent = text;
    btn.className = `action-btn ${className}`;
    btn.addEventListener("click", async () => {
        const extra = typeof options.beforeConfirm === "function" ? options.beforeConfirm() : null;
        if (options.beforeConfirm && (extra === null || extra === undefined)) return;
        if (!confirm(options.confirmMessage || `確定要${text}嗎？`)) return;
        btn.disabled = true;
        try {
            await callback(extra);
            await refreshAdminSections();
        } catch (e) {
            showAlert(e.message || "操作失敗，請稍後再試。");
            btn.disabled = false;
        }
    });
    card.appendChild(btn);
}

function getPostDate(v) {
    if (!v) return null;
    if (typeof v.toDate === "function") return v.toDate();
    if (v instanceof Date) return v;
    const d = new Date(String(v).trim().replace(/\//g, "-"));
    return isNaN(d.getTime()) ? null : d;
}

function getSortTime(v) {
    if (!v) return 0;
    if (typeof v.toMillis === "function") return v.toMillis();
    if (typeof v.toDate === "function") { const d = v.toDate(); return isNaN(d.getTime()) ? 0 : d.getTime(); }
    if (v instanceof Date) return isNaN(v.getTime()) ? 0 : v.getTime();
    if (typeof v === "number") return isNaN(v) ? 0 : v;
    if (typeof v === "string") { const d = new Date(v.trim().replace(/\//g, "-")); return isNaN(d.getTime()) ? 0 : d.getTime(); }
    return 0;
}

const formatDate = (d) => `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
const formatTimestamp = (v) => getPostDate(v)?.toLocaleString("zh-TW") || "未提供";

async function checkOverdueItems() {
    const disposedSnap = await getDocs(query(collection(db, COLLECTION_ITEMS), where("status", "==", STATUS_DISPOSED)));
    for (const d of disposedSnap.docs) await deleteDoc(doc(db, COLLECTION_ITEMS, d.id));

    const snap = await getDocs(query(collection(db, COLLECTION_ITEMS), where("status", "==", STATUS_WAITING)));
    const today = new Date();

    for (const itemDoc of snap.docs) {
        const item = itemDoc.data(), itemId = itemDoc.id;
        const postDate = getPostDate(getBaseDateValue(item));
        if (!postDate) continue;
        const days = Math.floor((Date.now() - postDate.getTime()) / 86400000);
        if (days < 0) continue;
        const itemRef = doc(db, COLLECTION_ITEMS, itemId);

        if (days >= 23 && item.userId) {
            const noticeId = `${itemId}_23day`;
            await runTransaction(db, async (tx) => {
                const noticeRef = doc(db, COLLECTION_NOTIFICATIONS, noticeId);
                const [nSnap, iSnap] = await Promise.all([tx.get(noticeRef), tx.get(itemRef)]);
                if (!nSnap.exists() && iSnap.exists() && iSnap.data().status === STATUS_WAITING) {
                    const name = iSnap.data().itemName || iSnap.data().name || "拾獲物品";
                    tx.set(noticeRef, { notificationId: noticeId, userId: item.userId, content: `物品「${name}」已上架23天，請留意後續處理。`, type: "逾期提醒", isRead: false, sentTime: serverTimestamp() });
                }
            });
        }

        if (days >= 30 && isGeneralItem(item)) {
            const batchId = `D${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}-B01`;
            await runTransaction(db, async (tx) => {
                const disposalRef = doc(db, COLLECTION_DISPOSAL, batchId);
                const [iSnap, bSnap] = await Promise.all([tx.get(itemRef), tx.get(disposalRef)]);
                if (!iSnap.exists() || iSnap.data().status !== STATUS_WAITING || !isGeneralItem(iSnap.data())) return;
                const latest = iSnap.data();
                const entry = {
                    itemId, itemName: latest.itemName || latest.name || "", category: latest.category || "",
                    features: getAdminItemDescription(latest), foundLocation: latest.location || latest.foundLocation || "",
                    storageOffice: latest.storagePoint || latest.storageOffice || "", postDate: getBaseDateValue(latest) || "",
                    disposedAt: new Date().toISOString(), status: STATUS_DISPOSED
                };
                if (bSnap.exists()) tx.update(disposalRef, { items: arrayUnion(entry) });
                else {
                    const sched = new Date(today); sched.setDate(sched.getDate() + 7);
                    tx.set(disposalRef, { batchNo: batchId, createDate: formatDate(today), scheduledDate: formatDate(sched), items: [entry] });
                }
                tx.delete(itemRef);
            });
        } else if (days >= 30 && !isGeneralItem(item)) {
            await runTransaction(db, async (tx) => {
                const iSnap = await tx.get(itemRef);
                if (!iSnap.exists() || iSnap.data().status !== STATUS_WAITING) return;
                const latest = iSnap.data();
                tx.update(itemRef, { status: STATUS_POLICE, policeTransferredAt: serverTimestamp() });
                if (latest.userId) {
                    const noticeId = `${itemId}_30day_police`;
                    tx.set(doc(db, COLLECTION_NOTIFICATIONS, noticeId), {
                        notificationId: noticeId, userId: latest.userId,
                        content: `貴重物品「${latest.itemName || latest.name || "貴重物品"}」已上架滿30天，依規定已移交警局處理。`,
                        type: "30天送警局通知", isRead: false, sentTime: serverTimestamp()
                    });
                }
            });
        }
    }
}

async function updateClaim(claimDocId, action, rejectReason = "") {
    const reason = (rejectReason || "").trim();
    if (action === "reject" && !reason) throw new Error("駁回申請時必須填寫駁回原因。");
    const claimRef = doc(db, COLLECTION_CLAIMS, claimDocId);

    await runTransaction(db, async (tx) => {
        const cSnap = await tx.get(claimRef);
        if (!cSnap.exists()) throw new Error("找不到認領申請資料。");
        const claim = cSnap.data();
        if (!claim.itemId) throw new Error("認領申請缺少 itemId。");
        const itemRef = doc(db, COLLECTION_ITEMS, claim.itemId);
        const iSnap = await tx.get(itemRef);
        if (!iSnap.exists()) throw new Error("找不到對應的拾獲物品。");
        const item = iSnap.data();

        if (action === "approve" || action === "reject") {
            if (claim.reviewStatus !== "Pending") throw new Error("此申請已經審核。");
            if (item.status !== STATUS_REVIEWING) throw new Error("物品目前狀態不允許審核。");
            if (action === "approve") {
                tx.update(claimRef, { reviewStatus: "Approved", rejectReason: "", approvedAt: serverTimestamp() });
                tx.update(itemRef, { status: STATUS_TO_PICKUP, approvedAt: serverTimestamp() });
            } else {
                tx.update(claimRef, { reviewStatus: "Rejected", rejectReason: reason, rejectedAt: serverTimestamp() });
                tx.update(itemRef, { status: STATUS_WAITING });
            }
        } else if (action === "complete") {
            if (claim.reviewStatus !== "Approved") throw new Error("只有已核准的申請才能完成領取。");
            if (item.status !== STATUS_TO_PICKUP) throw new Error("物品目前不是待領取狀態。");
            tx.update(claimRef, { reviewStatus: "Completed", completedAt: serverTimestamp() });
            tx.update(itemRef, { status: STATUS_RECEIVED, receivedAt: serverTimestamp() });
        }
    });

    const msg = {
        approve: "認領申請已核准，物品已改為待領取。",
        reject: `認領申請已駁回（原因：${reason}），物品已恢復待認領。`,
        complete: "現場領取完成，物品已改為已領取。"
    };
    showAlert(msg[action], "success");
}

async function deleteFoundItem(itemDocId) {
    const id = (itemDocId || "").trim();
    if (!id) throw new Error("缺少物品編號。");
    await runTransaction(db, async (tx) => {
        const ref = doc(db, COLLECTION_ITEMS, id);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error("找不到該筆拾獲物品。");
        tx.delete(ref);
    });
    showAlert("已刪除該筆刊登物品。", "success");
}

async function hydrateRecords(docs) {
    const records = [];
    for (const d of docs) {
        const claim = d.data();
        let userData = {}, itemData = {};
        if (claim.userId) {
            try { const s = await getDoc(doc(db, COLLECTION_USERS, claim.userId)); if (s.exists()) userData = s.data(); } catch {}
        }
        if (claim.itemId) {
            try { const s = await getDoc(doc(db, COLLECTION_ITEMS, claim.itemId)); if (s.exists()) itemData = s.data(); } catch {}
        }
        records.push({ docId: d.id, claim, userData, itemData });
    }
    return records;
}

function renderFilteredClaims() {
    if (!claimList) return;
    const kw = (claimSearchInput?.value || "").trim().toLowerCase();
    claimList.innerHTML = "";
    const list = allClaimRecords.filter(({ docId, claim, userData, itemData }) => !kw || [
        itemData.itemName || itemData.name || claim.itemName, claim.requestId || docId, claim.userId,
        userData.name, claim.applicantEmail, userData.email, getAdminItemDescription(itemData), claim.proofDesc, claim.pickupSlot
    ].filter(Boolean).join(" ").toLowerCase().includes(kw));

    if (!list.length) { claimList.textContent = kw ? `找不到符合「${claimSearchInput.value.trim()}」的認領申請。` : "目前沒有待審核或待領取的申請。"; return; }

    for (const { docId, claim, userData, itemData } of list) {
        const card = document.createElement("div"); card.className = "claim-card";
        const h3 = document.createElement("h3"); h3.textContent = itemData.itemName || itemData.name || claim.itemName || "未命名物品";
        card.appendChild(h3);
        addInfo(card, "申請編號", claim.requestId || docId);
        addInfo(card, "學號", claim.userId);
        addInfo(card, "姓名", userData.name);
        addInfo(card, "電子郵件", maskEmail(userData.email || claim.applicantEmail));
        addSecretDescription(card, getAdminItemDescription(itemData), {
            isRestricted: isRestrictedItemDesc(itemData)
        });
        addInfo(card, "申請人認領證明", claim.proofDesc);
        addInfo(card, "預約時段", claim.pickupSlot);
        const st = document.createElement("span"); st.className = "status";
        st.textContent = claim.reviewStatus === "Pending" ? "待審核" : "已核准，等待領取";
        card.appendChild(st);
        if (claim.reviewStatus === "Pending") {
            addButton(card, "核准認領", "approve-btn", () => updateClaim(docId, "approve"));
            addButton(card, "駁回申請", "reject-btn", (r) => updateClaim(docId, "reject", r), {
                beforeConfirm: () => { const v = prompt("請輸入駁回原因："); if (v === null) return null; if (!v.trim()) { alert("請輸入駁回原因。"); return null; } return v.trim(); },
                confirmMessage: "確定要駁回這筆認領申請嗎？"
            });
        } else if (claim.reviewStatus === "Approved") {
            addButton(card, "現場領取完成", "approve-btn", () => updateClaim(docId, "complete"));
        }
        claimList.appendChild(card);
    }
}

function renderFilteredCompletedClaims() {
    if (!completedClaimList) return;
    const kw = (completedSearchInput?.value || "").trim().toLowerCase();
    completedClaimList.innerHTML = "";
    const list = allCompletedRecords.filter(({ docId, claim, userData, itemData }) => !kw || [
        itemData.itemName || itemData.name || claim.itemName, claim.requestId || docId, claim.itemId,
        claim.userId, userData.name, claim.applicantEmail, userData.email, claim.pickupSlot, itemData.status
    ].filter(Boolean).join(" ").toLowerCase().includes(kw));

    if (!list.length) { completedClaimList.textContent = kw ? `找不到符合「${completedSearchInput.value.trim()}」的已領取紀錄。` : "目前沒有已領取紀錄。"; return; }

    for (const { docId, claim, userData, itemData } of list) {
        const card = document.createElement("div"); card.className = "claim-card";
        const h3 = document.createElement("h3"); h3.textContent = itemData.itemName || itemData.name || claim.itemName || "未命名物品";
        card.appendChild(h3);
        addInfo(card, "申請編號", claim.requestId || docId);
        addInfo(card, "物品編號", claim.itemId);
        addInfo(card, "學號", claim.userId);
        addInfo(card, "姓名", userData.name);
        addInfo(card, "電子郵件", maskEmail(userData.email || claim.applicantEmail));
        addInfo(card, "預約時段", claim.pickupSlot);
        addInfo(card, "完成領取時間", formatTimestamp(claim.completedAt || claim.approvedAt));
        addInfo(card, "物品目前狀態", itemData.status || STATUS_RECEIVED);
        const st = document.createElement("span"); st.className = "status status-completed"; st.textContent = "已領取";
        card.appendChild(st);
        completedClaimList.appendChild(card);
    }
}

async function loadCompletedClaims() {
    if (!completedClaimList) return;
    completedClaimList.textContent = "正在載入已領取紀錄...";
    try {
        const snap = await getDocs(query(collection(db, COLLECTION_CLAIMS), where("reviewStatus", "==", "Completed")));
        allCompletedRecords = snap.empty ? [] : (await hydrateRecords(snap.docs)).sort((a, b) =>
            getSortTime(b.claim.completedAt || b.claim.approvedAt || b.claim.createdAt) -
            getSortTime(a.claim.completedAt || a.claim.approvedAt || a.claim.createdAt)
        );
        renderFilteredCompletedClaims();
    } catch (e) {
        completedClaimList.textContent = `讀取已領取紀錄失敗（${e.code || "error"}）：${e.message}`;
    }
}

function renderPickupSchedule() {
    if (!pickupScheduleList) return;
    const date = scheduleDateInput?.value || getTodayDateString();
    if (scheduleDateInput && !scheduleDateInput.value) scheduleDateInput.value = date;
    const rows = allClaimRecords.filter(({ claim }) => String(claim.pickupSlot || "").includes(date) || String(claim.pickupDate || "").startsWith(date))
        .sort((a, b) => String(a.claim.pickupSlot || "").localeCompare(String(b.claim.pickupSlot || ""), "zh-Hant"));
    pickupScheduleList.innerHTML = "";
    if (!rows.length) { pickupScheduleList.textContent = `${date} 目前沒有預約領取紀錄。`; return; }

    const table = document.createElement("table"); table.className = "schedule-table";
    const thead = document.createElement("thead"), trH = document.createElement("tr");
    ["預約時段", "認領人（學號）", "領取物品", "狀態", "操作"].forEach((t) => { const th = document.createElement("th"); th.textContent = t; trH.appendChild(th); });
    thead.appendChild(trH); table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const { docId, claim, userData, itemData } of rows) {
        const tr = document.createElement("tr");
        const td = (t) => { const c = document.createElement("td"); c.textContent = t; return c; };
        const tdAct = document.createElement("td");
        if (claim.reviewStatus === "Approved") addButton(tdAct, "現場領取完成", "approve-btn", () => updateClaim(docId, "complete"));
        else tdAct.textContent = "—";
        tr.append(td(claim.pickupSlot || "未提供"), td(`${userData.name || "未提供"}${claim.userId ? `（${claim.userId}）` : ""}`), td(itemData.itemName || itemData.name || claim.itemName || "未命名物品"), td(claim.reviewStatus === "Pending" ? "待審核" : "已核准，等待領取"), tdAct);
        tbody.appendChild(tr);
    }
    table.appendChild(tbody); pickupScheduleList.appendChild(table);
}

async function loadClaims() {
    try {
        if (loadingText) loadingText.style.display = "block";
        if (claimList) claimList.innerHTML = "";
        const snap = await getDocs(query(collection(db, COLLECTION_CLAIMS), where("reviewStatus", "in", ["Pending", "Approved"])));
        if (loadingText) loadingText.style.display = "none";
        allClaimRecords = await hydrateRecords(snap.docs);
        renderFilteredClaims(); renderPickupSchedule();
    } catch (e) {
        if (loadingText) loadingText.style.display = "none";
        if (claimList) claimList.textContent = `讀取認領申請失敗：${e.message}`;
    }
}

function renderFilteredFoundItems() {
    if (!adminItemList) return;
    const kw = (deleteItemSearchInput?.value || "").trim().toLowerCase();
    adminItemList.innerHTML = "";
    const list = allFoundItems.filter(({ item }) => !kw || String(item.itemName || item.name || "").toLowerCase().includes(kw));
    if (!list.length) { adminItemList.textContent = kw ? `找不到名稱包含「${deleteItemSearchInput.value.trim()}」的物品。` : "目前沒有已刊登的物品。"; return; }

    for (const { id, item } of list) {
        const card = document.createElement("div"); card.className = "record-card";
        const h3 = document.createElement("h3"); h3.textContent = item.itemName || item.name || "未命名物品";
        card.appendChild(h3);
        addItemPhoto(card, item);
        addInfo(card, "物品編號", id); addInfo(card, "刊登者帳號／學號", item.userId); addInfo(card, "物品類別", item.category);
        addSecretDescription(card, getAdminItemDescription(item), {
            isRestricted: isRestrictedItemDesc(item)
        });
        addInfo(card, "拾獲地點", item.location || item.foundLocation); addInfo(card, "保管據點", item.storagePoint || item.storageOffice); addInfo(card, "目前狀態", item.status);
        addDescriptionEditor(card, id, getAdminItemDescription(item));
        const actions = document.createElement("div"); actions.className = "item-actions";
        const del = document.createElement("button"); del.type = "button"; del.textContent = "刪除物品"; del.className = "delete-item-btn";
        del.addEventListener("click", async () => {
            if (!confirm(`確定要永久刪除物品「${item.itemName || item.name || id}」嗎？`)) return;
            del.disabled = true;
            try { await deleteFoundItem(id); await refreshAdminSections(); } catch (e) { showAlert(e.message || "刪除物品失敗。"); del.disabled = false; }
        });
        actions.appendChild(del); card.appendChild(actions); adminItemList.appendChild(card);
    }
}

async function loadFoundItems() {
    if (!adminItemList) return;
    adminItemList.textContent = "正在載入刊登物品...";
    try {
        const snap = await getDocs(collection(db, COLLECTION_ITEMS));
        allFoundItems = snap.docs.filter((d) => d.data().status !== STATUS_DISPOSED).map((d) => ({ id: d.id, item: d.data() }));
        renderFilteredFoundItems();
    } catch (e) { adminItemList.textContent = `讀取刊登物品失敗：${e.message}`; }
}

function renderNotificationCards(container, records, emptyMessage) {
    if (!container) return;
    container.innerHTML = "";
    if (!records.length) { container.textContent = emptyMessage; return; }
    for (const d of records) {
        const n = d.data(), card = document.createElement("div"); card.className = "record-card";
        const h3 = document.createElement("h3"); h3.textContent = n.type || "通知紀錄";
        card.appendChild(h3);
        addInfo(card, "通知編號", n.notificationId || d.id); addInfo(card, "通知對象", n.userId);
        addInfo(card, "通知內容", n.content || n.message); addInfo(card, "讀取狀態", n.isRead ? "已讀" : "未讀");
        addInfo(card, "建立時間", formatTimestamp(n.sentTime || n.createdAt));
        container.appendChild(card);
    }
}

async function loadNotifications() {
    try {
        if (overdueNotificationList) overdueNotificationList.textContent = "正在載入23天提醒通知紀錄...";
        if (matchNotificationList) matchNotificationList.textContent = "正在載入配對成功通知紀錄...";
        const snap = await getDocs(collection(db, COLLECTION_NOTIFICATIONS));
        const sorted = snap.docs.sort((a, b) => getSortTime(b.data().sentTime || b.data().createdAt) - getSortTime(a.data().sentTime || a.data().createdAt));
        const matchText = (d, keys) => keys.some((k) => String(d.data().type || "").includes(k) || String(d.data().content || d.data().message || "").includes(k));
        renderNotificationCards(overdueNotificationList, sorted.filter((d) => matchText(d, ["逾期", "23", "23天"])), "目前沒有23天提醒通知紀錄。");
        renderNotificationCards(matchNotificationList, sorted.filter((d) => matchText(d, ["配對", "配對成功"])), "目前沒有配對成功通知紀錄。");
    } catch (e) {
        if (overdueNotificationList) overdueNotificationList.textContent = `讀取通知紀錄失敗：${e.message}`;
        if (matchNotificationList) matchNotificationList.textContent = `讀取通知紀錄失敗：${e.message}`;
    }
}

async function loadDisposalRecords() {
    if (!disposalList) return;
    disposalList.textContent = "正在載入報廢紀錄...";
    try {
        const snap = await getDocs(collection(db, COLLECTION_DISPOSAL));
        disposalList.innerHTML = "";
        const batches = [];
        for (const bd of snap.docs) {
            const b = bd.data(), all = Array.isArray(b.items) ? b.items : [], gen = all.filter(isGeneralItem);
            if (!gen.length && all.length) continue;
            gen.sort((x, y) => getSortTime(y.disposedAt || y.postDate || y.createdAt || y.date) - getSortTime(x.disposedAt || x.postDate || x.createdAt || x.date));
            const latest = gen.length ? getSortTime(gen[0].disposedAt || gen[0].postDate || gen[0].createdAt || gen[0].date) : 0;
            batches.push({ id: b.batchNo || bd.id, b, gen, t: Math.max(getSortTime(b.createDate), getSortTime(b.scheduledDate), latest) });
        }
        batches.sort((a, b) => b.t - a.t);
        if (!batches.length) { disposalList.textContent = "目前沒有30天一般物品報廢紀錄。"; return; }

        for (const { id, b, gen } of batches) {
            const card = document.createElement("div"); card.className = "record-card";
            const h3 = document.createElement("h3"); h3.textContent = `報廢批次：${id}`;
            card.appendChild(h3);
            addInfo(card, "批次編號", id); addInfo(card, "建立日期", b.createDate); addInfo(card, "預計處理日期", b.scheduledDate); addInfo(card, "一般物品數量", gen.length);
            if (!gen.length) addInfo(card, "物品資料", "此批次目前沒有一般物品。");
            for (const item of gen) {
                const ic = document.createElement("div"); ic.className = "record-card";
                const h4 = document.createElement("h4"); h4.textContent = item.itemName || "未命名物品";
                ic.appendChild(h4);
                addInfo(ic, "物品編號", item.itemId); addInfo(ic, "物品類別", item.category); addInfo(ic, "拾獲地點", item.foundLocation);
                addInfo(ic, "存放單位", item.storageOffice); addInfo(ic, "上架日期", formatTimestamp(item.postDate)); addInfo(ic, "目前狀態", item.status);
                card.appendChild(ic);
            }
            disposalList.appendChild(card);
        }
    } catch (e) { disposalList.textContent = `讀取報廢紀錄失敗：${e.message}`; }
}

claimSearchInput?.addEventListener("input", renderFilteredClaims);
clearClaimSearchBtn?.addEventListener("click", () => { claimSearchInput.value = ""; renderFilteredClaims(); claimSearchInput.focus(); });
deleteItemSearchInput?.addEventListener("input", renderFilteredFoundItems);
clearDeleteItemSearchBtn?.addEventListener("click", () => { deleteItemSearchInput.value = ""; renderFilteredFoundItems(); deleteItemSearchInput.focus(); });
completedSearchInput?.addEventListener("input", renderFilteredCompletedClaims);
clearCompletedSearchBtn?.addEventListener("click", () => { completedSearchInput.value = ""; renderFilteredCompletedClaims(); completedSearchInput.focus(); });
scheduleDateInput?.addEventListener("change", renderPickupSchedule);
refreshScheduleBtn?.addEventListener("click", renderPickupSchedule);

onAuthStateChanged(auth, async (user) => {
    if (!user) { alert("請先登入管理員帳號！"); if (loadingText) loadingText.textContent = "請先登入管理員帳號。"; return; }
    try {
        const snap = await getDoc(doc(db, COLLECTION_USERS, "ADMIN001"));
        if (!snap.exists() || snap.data().role !== "管理員" || snap.data().email !== user.email) {
            alert("您沒有管理員權限！"); if (loadingText) loadingText.textContent = "您沒有管理員權限。"; return;
        }
        await checkOverdueItems();
        await refreshAdminSections();
    } catch (e) {
        if (loadingText) loadingText.textContent = "系統載入失敗。";
        showAlert(`管理員驗證或逾期檢查失敗：${e.message || "請查看 Console"}`);
    }
});
