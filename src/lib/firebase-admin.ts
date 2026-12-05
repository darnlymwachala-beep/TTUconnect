import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const isFirebaseAdminConfigured = Boolean(firebaseConfig?.projectId);

let adminAuthInstance: Auth | null = null;

if (isFirebaseAdminConfigured) {
  if (!getApps().length) {
    initializeApp({
      projectId: firebaseConfig.projectId,
    });
  }
  adminAuthInstance = getAuth();
}

export const adminAuth = adminAuthInstance;
