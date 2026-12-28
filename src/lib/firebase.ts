import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { OperationType, isFaetecEmail } from '../types';

const app = initializeApp(firebaseConfig);
const FIRESTORE_DATABASE_ID =
  ('firestoreDatabaseId' in firebaseConfig &&
    typeof firebaseConfig.firestoreDatabaseId === 'string' &&
    firebaseConfig.firestoreDatabaseId) ||
  'ai-studio-17fc893b-a5b8-452a-b72a-9b226bd189e5';
export const db = getFirestore(app, FIRESTORE_DATABASE_ID);
export const auth = getAuth(app);

const provider = new GoogleAuthProvider();
provider.addScope('https://www.googleapis.com/auth/gmail.send');
provider.addScope('https://www.googleapis.com/auth/drive.file');
provider.setCustomParameters({
  prompt: 'select_account',
});

// In-memory cache only (never localStorage / sessionStorage)
let cachedAccessToken: string | null = null;
let isSigningIn = false;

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
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Verifique a configuração do Firebase.');
    }
  }
}

export function initAuth(
  onAuthSuccess: (user: User, token: string | null) => void,
  onAuthFailure: (reason?: string) => void
) {
  return onAuthStateChanged(auth, async (user) => {
    if (user) {
      if (!isFaetecEmail(user.email)) {
        cachedAccessToken = null;
        await auth.signOut().catch(() => undefined);
        onAuthFailure(
          `Acesso restrito ao domínio *.faetec.rj.gov.br. A conta "${user.email ?? 'desconhecida'}" não está autorizada.`
        );
        return;
      }
      if (!isSigningIn) {
        onAuthSuccess(user, cachedAccessToken);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure();
    }
  });
}

export async function googleSignIn(): Promise<{ user: User; accessToken: string | null }> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    if (!isFaetecEmail(result.user.email)) {
      cachedAccessToken = null;
      await auth.signOut();
      throw new Error(
        `Acesso negado: utilize uma conta institucional @*.faetec.rj.gov.br. (${result.user.email ?? ''})`
      );
    }
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedAccessToken = credential?.accessToken ?? null;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function reauthenticateForGoogleWorkspace(): Promise<string> {
  const result = await signInWithPopup(auth, provider);
  if (!isFaetecEmail(result.user.email)) {
    throw new Error('Selecione sua conta institucional @*.faetec.rj.gov.br.');
  }
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Não foi possível obter autorização temporária para acessar Gmail/Google Drive.');
  }
  cachedAccessToken = credential.accessToken;
  return cachedAccessToken;
}

export const reauthenticateForGmail = reauthenticateForGoogleWorkspace;

export function getCachedAccessToken(): string | null {
  return cachedAccessToken;
}

export const getCachedGmailToken = getCachedAccessToken;

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
}

export const clearCachedGmailToken = clearCachedAccessToken;

export async function logout(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}

export { firebaseConfig };
