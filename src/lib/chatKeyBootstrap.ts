import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import {
  computeKeyFingerprint,
  generateChatRsaKeyPair,
  importRsaPrivateKey,
  loadLocalPreferredEncMode,
  StoredChatKeyPair,
} from './chatCrypto';
import type { Citizen } from '../types/civic';

const REGISTRY_ID = 'main';

export interface CzKeyBootstrapResult {
  keyPair: StoredChatKeyPair;
  privateKey: CryptoKey;
  created: boolean;
}

const inFlightCzKey = new Map<string, Promise<CzKeyBootstrapResult | null>>();

/**
 * Ensures the citizen's CZ ID stored RSA-OAEP-2048 encryption key pair exists
 * in `registries/main/chatKeys/{czDocId}` and that its public key is published
 * on the citizen document. Deduplicated per citizen ID so sign-in, Messages,
 * and chat creation never race to generate competing keys.
 */
export function ensureCzEncryptionKey(params: {
  citizen: Pick<Citizen, 'id' | 'docId' | 'chatCzPublicKeyJwk' | 'chatEncryptionMode'>;
  upsertDoc: (
    subcollection: string,
    id: string,
    data: Record<string, unknown>,
    isCreate?: boolean
  ) => Promise<void>;
}): Promise<CzKeyBootstrapResult | null> {
  const { citizen, upsertDoc } = params;
  const myCz = (citizen.docId || '').trim().toUpperCase();
  if (!myCz || !citizen.id) return Promise.resolve(null);

  const existingPromise = inFlightCzKey.get(myCz);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<CzKeyBootstrapResult | null> => {
    const ref = doc(db, 'registries', REGISTRY_ID, 'chatKeys', myCz);
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const data = snap.data() as {
          citizenDocId?: string;
          publicKeyJwk?: string;
          privateKeyJwk?: string;
        };
        if (data.publicKeyJwk && data.privateKeyJwk) {
          const fingerprint = await computeKeyFingerprint(data.publicKeyJwk);
          const privateKey = await importRsaPrivateKey(data.privateKeyJwk);
          const preferred = loadLocalPreferredEncMode(myCz) || citizen.chatEncryptionMode || 'cz';
          const needsPubSync = citizen.chatCzPublicKeyJwk !== data.publicKeyJwk;
          const needsModeSync = !citizen.chatEncryptionMode;
          if (needsPubSync || needsModeSync) {
            void upsertDoc(
              'citizens',
              citizen.id,
              {
                ...(needsPubSync ? { chatCzPublicKeyJwk: data.publicKeyJwk } : {}),
                ...(needsModeSync ? { chatEncryptionMode: preferred } : {}),
                chatKeyUpdatedAt: new Date().toISOString(),
              },
              false
            ).catch(() => {});
          }
          return {
            keyPair: {
              citizenDocId: myCz,
              publicKeyJwk: data.publicKeyJwk,
              privateKeyJwk: data.privateKeyJwk,
              createdAtIso: new Date().toISOString(),
              fingerprint,
            },
            privateKey,
            created: false,
          };
        }
      }

      // Auto-create CZ Encryption key pair by default
      const createdPair = await generateChatRsaKeyPair(myCz);
      await setDoc(ref, {
        citizenDocId: myCz,
        publicKeyJwk: createdPair.publicKeyJwk,
        privateKeyJwk: createdPair.privateKeyJwk,
        provisionedByOther: false,
        updatedAt: serverTimestamp(),
      });
      const privateKey = await importRsaPrivateKey(createdPair.privateKeyJwk);
      const preferred = loadLocalPreferredEncMode(myCz) || citizen.chatEncryptionMode || 'cz';
      void upsertDoc(
        'citizens',
        citizen.id,
        {
          chatCzPublicKeyJwk: createdPair.publicKeyJwk,
          chatEncryptionMode: preferred,
          chatKeyUpdatedAt: new Date().toISOString(),
        },
        false
      ).catch(() => {});

      return {
        keyPair: createdPair,
        privateKey,
        created: true,
      };
    } catch {
      return null;
    } finally {
      inFlightCzKey.delete(myCz);
    }
  })();

  inFlightCzKey.set(myCz, task);
  return task;
}

const inFlightPreProvision = new Map<string, Promise<string | null>>();

/**
 * Create-only pre-provisioning for a recipient who has not yet opened Messages.
 * Generates an RSA-OAEP-2048 key pair, stores it exclusively under the recipient's
 * `chatKeys/{targetCz}` vault (write-once; cannot read or overwrite existing keys),
 * and publishes only `chatCzPublicKeyJwk` on their citizen record so Normal (CZ ID)
 * encrypted messages can be sent immediately.
 */
export function preProvisionCzPublicKeyForRecipient(params: {
  targetCitizen: Pick<Citizen, 'id' | 'docId' | 'chatCzPublicKeyJwk'>;
  upsertDoc: (
    subcollection: string,
    id: string,
    data: Record<string, unknown>,
    isCreate?: boolean
  ) => Promise<void>;
}): Promise<string | null> {
  const { targetCitizen, upsertDoc } = params;
  if (targetCitizen.chatCzPublicKeyJwk && targetCitizen.chatCzPublicKeyJwk.length >= 20) {
    return Promise.resolve(targetCitizen.chatCzPublicKeyJwk);
  }
  const targetCz = (targetCitizen.docId || '').trim().toUpperCase();
  if (!targetCz || !targetCitizen.id) return Promise.resolve(null);

  const existingPromise = inFlightPreProvision.get(targetCz);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<string | null> => {
    const ref = doc(db, 'registries', REGISTRY_ID, 'chatKeys', targetCz);
    try {
      const createdPair = await generateChatRsaKeyPair(targetCz);
      await setDoc(ref, {
        citizenDocId: targetCz,
        publicKeyJwk: createdPair.publicKeyJwk,
        privateKeyJwk: createdPair.privateKeyJwk,
        provisionedByOther: true,
        updatedAt: serverTimestamp(),
      });
      await upsertDoc(
        'citizens',
        targetCitizen.id,
        {
          chatCzPublicKeyJwk: createdPair.publicKeyJwk,
          chatKeyUpdatedAt: new Date().toISOString(),
        },
        false
      ).catch(() => {});
      return createdPair.publicKeyJwk;
    } catch {
      // If chatKeys/{targetCz} already exists (permission-denied on create), never overwrite it.
      return null;
    } finally {
      inFlightPreProvision.delete(targetCz);
    }
  })();

  inFlightPreProvision.set(targetCz, task);
  return task;
}
