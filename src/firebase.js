import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';

const emulator = import.meta.env.MODE === 'emulator' &&
  ['localhost', '127.0.0.1'].includes(location.hostname);
const config = emulator ? { apiKey: 'emulator-key', authDomain: 'demo-chairmark.firebaseapp.com', projectId: 'demo-chairmark', appId: 'demo-chairmark' } : {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const app = Object.values(config).every(Boolean) ? initializeApp(config) : null;
export const auth = app ? getAuth(app) : null;
const functions = app ? getFunctions(app, 'europe-west1') : null;

if (emulator) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  auth.settings.appVerificationDisabledForTesting = true;
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

export async function liveCall(action, data) {
  const response = await httpsCallable(functions, action)(data);
  return response.data;
}
