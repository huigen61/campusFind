import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyA0X1Sxm127Ur27JhcjAoDQR37RReS_APQ",
  authDomain: "campusfind-9cc5e.firebaseapp.com",
  projectId: "campusfind-9cc5e",
  storageBucket: "campusfind-9cc5e.firebasestorage.app",
  messagingSenderId: "795448627230",
  appId: "1:795448627230:web:9b0cb57cd16c23b5dede0f"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

export { db, auth };