import { useEffect } from 'react';
import { AppState } from 'react-native';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { registerForPushNotificationsAsync } from '../lib/notifications';
import { db } from '../lib/firebase';
import { useCountryStore } from '../stores/useCountryStore';
import { useUserStore } from '../stores/useUserStore';

/** Last subscription written this session, so returning to the app doesn't rewrite it (each write also triggers dedupePushTokens). */
let lastSyncedKey: string | null = null;

/**
 * Saves this phone's push token to `pushSubscriptions/{uid}` when
 * notifications are allowed. Never asks for permission itself: that only
 * happens when the user taps "Slå på notiser" (NotificationPrimerScreen,
 * Notiser screen), which then calls this. Uses the user's home zone from the
 * profile, not the zone they're browsing. Nothing is saved before setup has
 * set a home zone.
 */
export async function syncPushSubscription(): Promise<void> {
  const { uid, zone, notificationPrefs } = useUserStore.getState();
  const { countryCode } = useCountryStore.getState();
  if (!uid || !zone) return;
  try {
    const expoPushToken = await registerForPushNotificationsAsync();
    if (!expoPushToken) return;
    const key = `${uid}|${zone}|${countryCode}|${expoPushToken}`;
    if (key === lastSyncedKey) return;
    await setDoc(
      doc(db, 'pushSubscriptions', uid),
      {
        zone,
        countryCode,
        expoPushToken,
        pricesPublished: notificationPrefs.pricesPublished,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    lastSyncedKey = key;
  } catch (err) {
    console.log('Push registration failed:', err);
  }
}

export function usePushRegistration() {
  const zone = useUserStore((s) => s.zone);
  const countryCode = useCountryStore((s) => s.countryCode);
  // The uid App.tsx settled on (guest or signed-in account), so the
  // subscription follows sign-in/sign-out.
  const uid = useUserStore((s) => s.uid);

  useEffect(() => {
    if (!uid || !zone) return;
    syncPushSubscription();
  }, [zone, countryCode, uid]);

  // Notifications switched on in iPhone Settings while Elpuls was in the
  // background: save the token when the user comes back.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncPushSubscription();
    });
    return () => sub.remove();
  }, []);
}
