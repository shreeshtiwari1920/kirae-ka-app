import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';

export const firebaseConfig = {
  apiKey: 'AIzaSyCtJAEIbnaLFq2S-rMHsLrKERKxrKajrTw',
  authDomain: 'kiraeka.firebaseapp.com',
  projectId: 'kiraeka',
  storageBucket: 'kiraeka.firebasestorage.app',
  messagingSenderId: '281573835613',
  appId: '1:281573835613:web:52ab0146baae44676e9eb4',
  measurementId: 'G-LW6T9NEPTV',
};

export const firebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(firebaseApp);
