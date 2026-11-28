import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

void setPersistence(auth, browserLocalPersistence).catch(() => {
  // Fallback to default auth persistence if storage is restricted
});

const CLOUD_LOGIN_HINT_KEY = 'tz_plabon_cloud_login_hint';

export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('email');
googleProvider.addScope('profile');

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

function isTopLevelWindow(): boolean {
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
}

let redirectResultPromise: Promise<User | null> | null = null;

export function consumeGoogleRedirectResult(): Promise<User | null> {
  if (redirectResultPromise) return redirectResultPromise;
  redirectResultPromise = (async () => {
    try {
      const result = await getRedirectResult(auth);
      if (result?.user) {
        if (result.user.email) {
          try {
            localStorage.setItem(CLOUD_LOGIN_HINT_KEY, result.user.email);
          } catch {
            // Ignore storage access errors
          }
        }
        return result.user;
      }
      return null;
    } catch (err) {
      console.error('[Cloud Sync] Redirect sign-in error:', err);
      return null;
    }
  })();
  return redirectResultPromise;
}

export async function signInWithGoogleForHistory(): Promise<User | null> {
  if (auth.currentUser && auth.currentUser.emailVerified) {
    return auth.currentUser;
  }

  try {
    await setPersistence(auth, browserLocalPersistence);
  } catch {
    // Ignore persistence error and proceed with sign-in
  }

  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');

  try {
    const savedHint = localStorage.getItem(CLOUD_LOGIN_HINT_KEY);
    if (savedHint) {
      provider.setCustomParameters({ login_hint: savedHint });
    }
  } catch {
    // Ignore storage access errors
  }

  try {
    const result = await signInWithPopup(auth, provider);
    if (result.user.email) {
      try {
        localStorage.setItem(CLOUD_LOGIN_HINT_KEY, result.user.email);
      } catch {
        // Ignore storage access errors
      }
    }
    return result.user;
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    // On standalone domains (like Vercel) where browser blocks popups, fall back to redirect sign-in
    if (
      isTopLevelWindow() &&
      (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
    ) {
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw err;
  }
}

export async function signOutCloudHistory(): Promise<void> {
  await signOut(auth);
}
