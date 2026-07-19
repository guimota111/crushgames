// Firebase (sem autenticação) — usado pela página de notas de comida.
// Guardamos os dados no Firestore. As fotos são comprimidas no navegador
// e salvas como data URL dentro do próprio documento, então não precisa
// configurar o Firebase Storage.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBhFLSY45aa1zqi1bAOoe1LM6bIAxv02Rc",
  authDomain: "crush-63a67.firebaseapp.com",
  projectId: "crush-63a67",
  storageBucket: "crush-63a67.firebasestorage.app",
  messagingSenderId: "222282345887",
  appId: "1:222282345887:web:dfc28a97f93dd769eaa1aa",
  measurementId: "G-SFQ35MR636"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
