
// navbar.js - 全站共用導覽列與即時系統通知

import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";

import {
    getAuth,
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

import {
    getFirestore,
    doc,
    getDoc,
    collection,
    query,
    where,
    onSnapshot,
    updateDoc
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyA0X1Sxm127Ur27JhcjAoDQR37RReS_APQ",
    authDomain: "campusfind-9cc5e.firebaseapp.com",
    projectId: "campusfind-9cc5e",
    storageBucket: "campusfind-9cc5e.firebasestorage.app",
    messagingSenderId: "795448627230",
    appId: "1:795448627230:web:9b0cb57cd16c23b5dede0f"
};

const app = getApps().length === 0
    ? initializeApp(firebaseConfig)
    : getApps()[0];

const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let unsubscribeNotif = null;


// 1. 建立導覽列
function renderNavbar() {

    const style = document.createElement("style");

    style.textContent = `
    .shared-navbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background-color: #1e293b;
      color: white;
      padding: 12px 24px;
      font-family: "Microsoft JhengHei", sans-serif;
      position: sticky;
      top: 0;
      z-index: 1000;
    }

    .nav-links {
      display: flex;
      gap: 18px;
      align-items: center;
    }

    .nav-links a {
      color: #e2e8f0;
      text-decoration: none;
      font-size: 15px;
      font-weight: 500;
    }

    .nav-links a:hover {
      color: #38bdf8;
    }

    .nav-right {
      display: flex;
      gap: 16px;
      align-items: center;
      position: relative;
    }

    .notif-btn {
      background: none;
      border: none;
      color: white;
      font-size: 18px;
      cursor: pointer;
      position: relative;
    }

    .notif-badge {
      position: absolute;
      top: -5px;
      right: -8px;
      background: #ef4444;
      color: white;
      font-size: 11px;
      padding: 2px 6px;
      border-radius: 999px;
      display: none;
    }

    .notif-dropdown {
      display: none;
      position: absolute;
      right: 0;
      top: 40px;
      width: 320px;
      background: white;
      color: #1e293b;
      border-radius: 8px;
      box-shadow: 0 10px 25px rgba(0,0,0,0.15);
      border: 1px solid #e2e8f0;
      overflow: hidden;
    }

    .notif-header {
      background: #f8fafc;
      padding: 10px 14px;
      font-weight: bold;
      border-bottom: 1px solid #e2e8f0;
    }

    .notif-list {
      max-height: 300px;
      overflow-y: auto;
    }

    .notif-item {
      padding: 10px 14px;
      border-bottom: 1px solid #f1f5f9;
      font-size: 13px;
      cursor: pointer;
    }

    .notif-item.unread {
      background-color: #eff6ff;
      font-weight: bold;
    }

    .notif-item:hover {
      background-color: #f8fafc;
    }

    .notif-type {
      color: #2563eb;
      font-size: 12px;
      margin-bottom: 3px;
    }

    .btn-login {
      background: #0284c7;
      color: white;
      border: none;
      padding: 6px 12px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
    }

    .btn-login:hover {
      background: #0369a1;
    }

    .btn-logout {
      background: #475569;
      color: white;
      border: none;
      padding: 6px 12px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
    }

    .btn-logout:hover {
      background: #334155;
    }

    @media (max-width: 700px) {
      .shared-navbar {
        flex-wrap: wrap;
        gap: 12px;
      }

      .nav-links {
        flex-wrap: wrap;
        gap: 12px;
      }

      .nav-right {
        flex-wrap: wrap;
      }
    }
  `;

    document.head.appendChild(style);

    const navHTML = `
    <nav class="shared-navbar">

      <div class="nav-links">

        <strong style="font-size: 18px; color: #38bdf8;">
          校園失物招領系統
        </strong>

        <a href="./index.html">失物列表</a>

        <a href="./found.html">我要刊登</a>

        <a href="lost.html">遺失協尋</a>

        <a href="./profile.html">個人專區</a>

        <a href="./admin-login.html"
           id="nav-admin-login-link"
           style="color: #fbbf24;">
          管理員登入
        </a>

        <a href="./admin.html"
           id="nav-admin-link"
           style="display: none; color: #fbbf24;">
          管理員後台
        </a>

      </div>

      <div class="nav-right">

        <span id="nav-user-name" style="font-size: 14px;">
          未登入
        </span>

        <button class="notif-btn"
                id="notif-toggle-btn"
                title="系統通知">
          🔔
          <span class="notif-badge" id="notif-badge">0</span>
        </button>

        <div class="notif-dropdown" id="notif-dropdown">

          <div class="notif-header">系統通知</div>

          <div class="notif-list" id="notif-list">
            <div style="padding: 14px; color: #64748b; text-align: center;">
              目前沒有通知
            </div>
          </div>

        </div>

        <button class="btn-login" id="nav-auth-btn">
          登入
        </button>

      </div>

    </nav>
  `;

    document.body.insertAdjacentHTML("afterbegin", navHTML);


    // 通知選單
    document.getElementById("notif-toggle-btn")
        .addEventListener("click", () => {

            const dropdown = document.getElementById("notif-dropdown");

            dropdown.style.display =
                dropdown.style.display === "block" ? "none" : "block";

        });


    // 登入與登出
    document.getElementById("nav-auth-btn")
        .addEventListener("click", async () => {

            if (currentUser) {

                if (unsubscribeNotif) {
                    unsubscribeNotif();
                    unsubscribeNotif = null;
                }

                await signOut(auth);

                window.location.href = "./login.html";

            } else {

                window.location.href = "./login.html";

            }

        });

}


// 2. 初始化導覽列
renderNavbar();


// 3. 監聽登入狀態
onAuthStateChanged(auth, async (user) => {

    currentUser = user;

    const userNameEl =
        document.getElementById("nav-user-name");

    const authBtn =
        document.getElementById("nav-auth-btn");

    const adminLink =
        document.getElementById("nav-admin-link");

    const adminLoginLink =
        document.getElementById("nav-admin-login-link");

    const notifList =
        document.getElementById("notif-list");

    const badge =
        document.getElementById("notif-badge");


    // 清除前一次的通知監聽
    if (unsubscribeNotif) {
        unsubscribeNotif();
        unsubscribeNotif = null;
    }


    // 尚未登入
    if (!user) {

        userNameEl.textContent = "未登入";

        authBtn.textContent = "登入";
        authBtn.className = "btn-login";

        adminLoginLink.style.display = "inline";
        adminLink.style.display = "none";

        badge.style.display = "none";

        notifList.innerHTML = `
      <div style="padding: 14px; color: #64748b; text-align: center;">
        請先登入查看通知
      </div>
    `;

        return;
    }


    // 已登入
    authBtn.textContent = "登出";
    authBtn.className = "btn-logout";


    // 取得使用者學號
    const userId = user.email
        ? user.email.split("@")[0].toUpperCase()
        : user.uid;


    try {

        // 只有管理員帳號才查詢管理員資料
        const isAdminAccount =
            user.email?.toLowerCase() === "b1344019@cgu.edu.tw";

        let isAdmin = false;

        if (isAdminAccount) {

            const adminRef = doc(db, "users", "ADMIN001");
            const adminSnap = await getDoc(adminRef);

            isAdmin =
                adminSnap.exists() &&
                adminSnap.data().role === "管理員" &&
                adminSnap.data().email?.toLowerCase() ===
                user.email?.toLowerCase();

        }


        // 依照身分顯示導覽列
        if (isAdmin) {

            userNameEl.textContent = `${userId} (管理員)`;

            adminLink.style.display = "inline";
            adminLoginLink.style.display = "none";

        } else {

            const userRef = doc(db, "users", userId);

            const userSnap = await getDoc(userRef);

            if (userSnap.exists()) {

                const userData = userSnap.data();

                userNameEl.textContent =
                    `${userData.name} (${userData.role})`;

            } else {

                userNameEl.textContent = userId;

            }

            adminLink.style.display = "none";
            adminLoginLink.style.display = "inline";

        }


        // 即時監聽使用者通知
        const notifQuery = query(
            collection(db, "notifications"),
            where("userId", "==", userId)
        );

        unsubscribeNotif = onSnapshot(notifQuery, (snapshot) => {

            notifList.innerHTML = "";

            let unreadCount = 0;

            if (snapshot.empty) {

                notifList.innerHTML = `
          <div style="padding: 14px; color: #64748b; text-align: center;">
            目前沒有通知
          </div>
        `;

                badge.style.display = "none";

                return;
            }


            snapshot.forEach((docSnap) => {

                const data = docSnap.data();

                if (!data.isRead) {
                    unreadCount++;
                }

                const itemDiv = document.createElement("div");

                itemDiv.className =
                    `notif-item ${data.isRead ? "" : "unread"}`;

                const typeDiv = document.createElement("div");
                typeDiv.className = "notif-type";
                typeDiv.textContent = data.type || "系統通知";

                const contentDiv = document.createElement("div");
                contentDiv.textContent = data.content || "";

                itemDiv.appendChild(typeDiv);
                itemDiv.appendChild(contentDiv);


                itemDiv.addEventListener("click", async () => {

                    if (!data.isRead) {

                        await updateDoc(
                            doc(db, "notifications", docSnap.id),
                            { isRead: true }
                        );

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

        }, (error) => {

            console.error("通知讀取失敗：", error);

        });

    } catch (error) {

        console.error("導覽列使用者資料讀取失敗：", error);

        userNameEl.textContent = userId;

        adminLink.style.display = "none";
        adminLoginLink.style.display = "inline";

    }

});
