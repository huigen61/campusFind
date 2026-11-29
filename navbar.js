// navbar.js - 全站共用導覽列與即時系統通知
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getFirestore, doc, getDoc, collection, query, where, onSnapshot, updateDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// 【重要】請替換成你們 Firebase 專案設定裡的 firebaseConfig

const firebaseConfig = {
  apiKey: "AIzaSyA0X1Sxm127Ur27JhcjAoDQR37RReS_APQ",
  authDomain: "campusfind-9cc5e.firebaseapp.com",
  projectId: "campusfind-9cc5e",
  storageBucket: "campusfind-9cc5e.firebasestorage.app",
  messagingSenderId: "795448627230",
  appId: "1:795448627230:web:9b0cb57cd16c23b5dede0f"
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const auth = getAuth(app);
const db = getFirestore(app);

// 1. 建立導覽列 HTML 與基礎樣式
function renderNavbar() {
  const style = document.createElement("style");
  style.textContent = `
    .shared-navbar {
      display: flex; justify-content: space-between; align-items: center;
      background-color: #1e293b; color: white; padding: 12px 24px;
      font-family: "Microsoft JhengHei", sans-serif; position: sticky; top: 0; z-index: 1000;
    }
    .nav-links { display: flex; gap: 18px; align-items: center; }
    .nav-links a { color: #e2e8f0; text-decoration: none; font-size: 15px; font-weight: 500; }
    .nav-links a:hover { color: #38bdf8; }
    .nav-right { display: flex; gap: 16px; align-items: center; position: relative; }
    .notif-btn { background: none; border: none; color: white; font-size: 18px; cursor: pointer; position: relative; }
    .notif-badge {
      position: absolute; top: -5px; right: -8px; background: #ef4444; color: white;
      font-size: 11px; padding: 2px 6px; border-radius: 999px; display: none;
    }
    .notif-dropdown {
      display: none; position: absolute; right: 0; top: 40px; width: 320px;
      background: white; color: #1e293b; border-radius: 8px;
      box-shadow: 0 10px 25px rgba(0,0,0,0.15); border: 1px solid #e2e8f0; overflow: hidden;
    }
    .notif-header { background: #f8fafc; padding: 10px 14px; font-weight: bold; border-bottom: 1px solid #e2e8f0; }
    .notif-list { max-height: 300px; overflow-y: auto; }
    .notif-item { padding: 10px 14px; border-bottom: 1px solid #f1f5f9; font-size: 13px; cursor: pointer; }
    .notif-item.unread { background-color: #eff6ff; font-weight: bold; }
    .notif-item:hover { background-color: #f8fafc; }
    .notif-type { color: #2563eb; font-size: 12px; margin-bottom: 3px; }
    .btn-logout { background: #475569; color: white; border: none; padding: 6px 12px; border-radius: 4px; cursor: pointer; }
  `;
  document.head.appendChild(style);

  const navHTML = `
    <nav class="shared-navbar">
      <div class="nav-links">
        <strong style="font-size: 18px; color: #38bdf8;">校園失物招領系統</strong>
        <a href="index.html">失物列表</a>
        <a href="post.html">我要刊登</a>
        <a href="lost.html">遺失協尋</a>
        <a href="profile.html">個人專區</a>
        <a href="admin.html" id="nav-admin-link" style="display: none; color: #fbbf24;">管理員後台</a>
      </div>
      <div class="nav-right">
        <span id="nav-user-name" style="font-size: 14px;">載入中...</span>
        <button class="notif-btn" id="notif-toggle-btn" title="系統通知">
          🔔 <span class="notif-badge" id="notif-badge">0</span>
        </button>
        <div class="notif-dropdown" id="notif-dropdown">
          <div class="notif-header">系統通知</div>
          <div class="notif-list" id="notif-list">
            <div style="padding: 14px; color: #64748b; text-align: center;">目前沒有通知</div>
          </div>
        </div>
        <button class="btn-logout" id="nav-logout-btn">登出</button>
      </div>
    </nav>
  `;
  document.body.insertAdjacentHTML("afterbegin", navHTML);

  // 切換通知選單顯示
  document.getElementById("notif-toggle-btn").addEventListener("click", () => {
    const dropdown = document.getElementById("notif-dropdown");
    dropdown.style.display = dropdown.style.display === "block" ? "none" : "block";
  });

  // 登出功能
  document.getElementById("nav-logout-btn").addEventListener("click", async () => {
    await signOut(auth);
    window.location.href = "login.html";
  });
}

// 2. 監聽登入狀態、角色權限與即時通知
renderNavbar();

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    document.getElementById("nav-user-name").textContent = "未登入";
    return;
  }

  // 從 email 前綴取得學號 (例如 B1344025@cgu.edu.tw -> B1344025)
  const userId = user.email ? user.email.split("@")[0].toUpperCase() : user.uid;
  
  // 讀取 users 集合確認姓名與角色
  const userRef = doc(db, "users", userId);
  const userSnap = await getDoc(userRef);

  if (userSnap.exists()) {
    const userData = userSnap.data();
    document.getElementById("nav-user-name").textContent = `${userData.name} (${userData.role})`;
    // 若角色為管理員，顯示管理員後台按鈕
    if (userData.role === "管理員") {
      document.getElementById("nav-admin-link").style.display = "inline";
    }
  } else {
    document.getElementById("nav-user-name").textContent = userId;
  }

  // 即時監聽 notifications 集合 (篩選屬於該使用者的通知)
  const notifQuery = query(collection(db, "notifications"), where("userId", "==", userId));
  onSnapshot(notifQuery, (snapshot) => {
    const notifList = document.getElementById("notif-list");
    const badge = document.getElementById("notif-badge");
    notifList.innerHTML = "";
    let unreadCount = 0;

    if (snapshot.empty) {
      notifList.innerHTML = `<div style="padding: 14px; color: #64748b; text-align: center;">目前沒有通知</div>`;
      badge.style.display = "none";
      return;
    }

    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      if (!data.isRead) unreadCount++;

      const itemDiv = document.createElement("div");
      itemDiv.className = `notif-item ${data.isRead ? "" : "unread"}`;
      itemDiv.innerHTML = `
        <div class="notif-type">${data.type || "系統通知"}</div>
        <div>${data.content}</div>
      `;

      // 點擊通知後標記為已讀 (isRead: true)
      itemDiv.addEventListener("click", async () => {
        if (!data.isRead) {
          await updateDoc(doc(db, "notifications", docSnap.id), { isRead: true });
        }
      });

      notifList.appendChild(itemDiv);
    });

    if (unreadCount > 0) {
      badge.textContent = unreadCount;
      badge.style.display = "inline-block";
    } else {
      badge.style.display = "none";
    }
  });
});