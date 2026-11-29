
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";

import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

import { getFirestore } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyA0X1Sxm127Ur27JhcjAoDQR37RReS_APQ",
  authDomain: "campusfind-9cc5e.firebaseapp.com",
  projectId: "campusfind-9cc5e",
  storageBucket: "campusfind-9cc5e.firebasestorage.app",
  messagingSenderId: "795448627230",
  appId: "1:795448627230:web:9b0cb57cd16c23b5dede0f"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);

export const db = getFirestore(app);

export default app;
