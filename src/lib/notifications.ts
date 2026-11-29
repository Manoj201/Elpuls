import * as Device from 'expo-device';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';

/**
 * Show pushes while Elpuls is open, too. Without a handler iOS stays silent
 * for a push that arrives with the app in the foreground (found 2026-11-18:
 * the 19:00 "Kvällens plan" was delivered while the app was open and never
 * appeared). Set at import time so it's in place before any push arrives.
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export type PushPermission = 'granted' | 'denied' | 'undetermined';

/** iOS notification permission right now, without asking. */
export async function getPushPermission(): Promise<PushPermission> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
}

/**
 * Shows Apple's "Allow notifications?" question. Only called after the user
 * tapped "Slå på notiser" on our own explanation (NotificationPrimerScreen or
 * the Notiser screen), never by itself: GDPR wants consent to be informed,
 * and iOS only lets an app ask once.
 */
export async function requestPushPermission(): Promise<PushPermission> {
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
}

/**
 * Expo push token when notifications are allowed, else null. Never asks for
 * permission (see requestPushPermission). Null on the Simulator and when no
 * EAS projectId is configured.
 */
export async function registerForPushNotificationsAsync(): Promise<string | null> {
  if (!Device.isDevice) {
    console.log('Push notifications require a physical device; skipping registration.');
    return null;
  }

  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) {
    console.log('No EAS projectId configured yet; skipping push registration.');
    return null;
  }

  if ((await getPushPermission()) !== 'granted') return null;

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  return token;
}
