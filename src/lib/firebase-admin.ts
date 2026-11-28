import { createRequire } from 'node:module';
import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const require = createRequire(import.meta.url);
const firebaseConfig = require('../../firebase-applet-config.json') as { projectId?: string };

function initFirebaseAdmin() {
  if (getApps().length > 0) return;

  const serviceAccountRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig.projectId;

  if (serviceAccountRaw) {
    try {
      const parsed = JSON.parse(serviceAccountRaw) as ServiceAccount;
      initializeApp({
        credential: cert(parsed),
        projectId: parsed.projectId || projectId,
      });
      return;
    } catch (err) {
      console.warn('Invalid FIREBASE_SERVICE_ACCOUNT_JSON; falling back to projectId config:', err);
    }
  }

  initializeApp({ projectId });
}

initFirebaseAdmin();

export const adminAuth = getAuth();
