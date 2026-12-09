// Opens the customer display on the second monitor when the browser supports
// the Window Management API (getScreenDetails). Everything degrades to a normal
// popup window, so the POS never breaks on unsupported browsers or when the
// permission is denied.

const CUSTOMER_ROUTE = '/customer-display';
const WINDOW_NAME = 'customer-screen';

interface ScreenLike {
  isPrimary?: boolean;
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
}

interface ScreenDetailsLike {
  currentScreen: ScreenLike;
  screens: ScreenLike[];
}

type WindowWithScreens = Window & {
  getScreenDetails?: () => Promise<ScreenDetailsLike>;
};

let customerWindow: Window | null = null;

const isAlive = (win: Window | null): win is Window => {
  try {
    return !!win && !win.closed;
  } catch {
    return false;
  }
};

const fallbackOpen = (url: string) =>
  window.open(url, WINDOW_NAME, 'popup=yes,width=1280,height=800,left=80,top=80');

const pickCustomerScreen = (details: ScreenDetailsLike): ScreenLike | null => {
  const others = details.screens.filter((screen) => screen !== details.currentScreen);
  if (others.length === 0) return null;
  return others.find((screen) => screen.isPrimary === false) || others[0];
};

export const openCustomerScreen = async (): Promise<Window | null> => {
  const url = `${window.location.origin}${CUSTOMER_ROUTE}`;

  if (isAlive(customerWindow)) {
    try {
      customerWindow.focus();
      return customerWindow;
    } catch {
      customerWindow = null;
    }
  }

  if (!('getScreenDetails' in window)) {
    customerWindow = fallbackOpen(url);
    return customerWindow;
  }

  let targetScreen: ScreenLike | null = null;
  try {
    const details = await (window as WindowWithScreens).getScreenDetails!();
    targetScreen = pickCustomerScreen(details);
  } catch (error) {
    console.warn('Customer screen: window management unavailable, using a normal popup.', error);
  }

  if (!targetScreen) {
    customerWindow = fallbackOpen(url);
    return customerWindow;
  }

  const features = [
    'popup=yes',
    `left=${Math.round(targetScreen.availLeft)}`,
    `top=${Math.round(targetScreen.availTop)}`,
    `width=${Math.round(targetScreen.availWidth)}`,
    `height=${Math.round(targetScreen.availHeight)}`,
  ].join(',');

  const popup = window.open(url, WINDOW_NAME, features);
  customerWindow = popup;

  if (popup) {
    // Browsers only allow fullscreen from a gesture inside the popup, so this is
    // best-effort; the customer page shows a tap-to-fullscreen overlay as well.
    try {
      await popup.document.documentElement.requestFullscreen({
        screen: targetScreen,
      } as unknown as FullscreenOptions);
    } catch {
      /* expected: needs a user gesture inside the popup */
    }
  }

  return popup;
};
