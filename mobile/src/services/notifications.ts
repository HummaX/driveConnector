import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
} catch {
  // Ignore handler registration issues on unsupported runtimes
}

export async function initNotifications(): Promise<void> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('downloads', {
        name: 'Ready to Watch',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 200, 150, 200],
        lightColor: '#ffffff',
      });
    }
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      await Notifications.requestPermissionsAsync();
    }
  } catch {
    // Non-fatal if emulator/device denies notification permissions
  }
}

export async function notifyDownloadComplete(videoId: string, title: string): Promise<void> {
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Ready to Watch',
        body: `${title} is ready to watch`,
        data: { videoId, title },
        sound: true,
      },
      trigger: Platform.OS === 'android' ? ({ channelId: 'downloads' } as Notifications.NotificationTriggerInput) : null,
    });
  } catch {
    // Ignore local notification scheduling failures
  }
}

export function addNotificationTapListener(
  cb: (videoId: string, title?: string) => void
): () => void {
  try {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as
        | { videoId?: string; title?: string }
        | undefined;
      if (data?.videoId) {
        cb(String(data.videoId), data.title ? String(data.title) : undefined);
      }
    });
    return () => {
      try {
        sub.remove();
      } catch {
        // ignore
      }
    };
  } catch {
    return () => {};
  }
}
