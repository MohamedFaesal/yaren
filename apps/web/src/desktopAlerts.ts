// System (desktop) notifications for emergencies, via the browser Notification API.
// Works only on HTTPS or localhost, and only after the user has allowed it once.

export type DesktopPermission = NotificationPermission | "unsupported";

export function desktopPermission(): DesktopPermission {
  if (typeof window === "undefined" || !("Notification" in window) || !window.isSecureContext) return "unsupported";
  return Notification.permission;
}

/** Must be called from a click: browsers ignore permission requests made without a user gesture. */
export async function requestDesktopPermission(): Promise<DesktopPermission> {
  if (desktopPermission() === "unsupported") return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return desktopPermission();
  }
}

/**
 * Shows one desktop notification. The tag stops duplicates when several Yaren tabs are open.
 * Returns false when it could not be shown.
 */
export function showDesktopAlert(options: { tag: string; title: string; body: string; onClick: () => void }) {
  if (desktopPermission() !== "granted") return false;
  try {
    const notice = new Notification(options.title, {
      body: options.body,
      tag: options.tag,
      icon: "/favicon.png",
      requireInteraction: true,
    });
    notice.onclick = () => {
      window.focus();
      options.onClick();
      notice.close();
    };
    return true;
  } catch {
    return false;
  }
}
