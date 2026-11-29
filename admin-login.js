import { db, auth } from "./firebase.js";

import {
    signInWithEmailAndPassword
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import {
    doc,
    getDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const loginForm = document.getElementById("loginForm");
const errorMessage = document.getElementById("errorMessage");

loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;

    errorMessage.textContent = "正在登入...";

    try {
        // 使用 Firebase 帳號登入
        const userCredential = await signInWithEmailAndPassword(
            auth,
            email,
            password
        );

        const user = userCredential.user;

        // 檢查 Firestore 中的管理員身分
        const userRef = doc(db, "users", "ADMIN001");
        const userSnap = await getDoc(userRef);

        if (
            !userSnap.exists() ||
            userSnap.data().role !== "管理員" ||
            userSnap.data().email !== user.email
        ) {
            errorMessage.textContent = "您沒有管理員權限！";
            return;
        }
        // 登入成功，前往管理員審核頁面
        window.location.href = "./admin.html";

    } catch (error) {
        console.error(error);
        errorMessage.textContent = "登入失敗，請確認電子郵件和密碼。";
    }
});
