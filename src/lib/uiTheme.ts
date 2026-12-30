/**
 * Master toggle for the multi-UI design system (Apple Liquid Glass, Samsung One UI,
 * Pixel UI, Plain/Nothing, Reading Mode, Windows 10/11/7, Classic Apple).
 *
 * Set to `false` to disable all custom UI themes while keeping the full theme code
 * and CSS definitions intact. Also flip `UI_THEMES_ENABLED` in `index.html` when
 * re-enabling so pre-paint application stays in sync.
 */
export const UI_THEMES_ENABLED = false;

export type UiThemeId =
  | 'default'
  | 'apple-liquid-glass'
  | 'samsung-ui'
  | 'pixel-ui'
  | 'plain-ui'
  | 'reading-mode'
  | 'windows-10'
  | 'windows-11'
  | 'windows-7-vista'
  | 'classic-ios-macos';

export type UiThemeMode = 'auto' | UiThemeId;

export interface UiThemeMeta {
  id: UiThemeId;
  name: string;
  shortName: string;
  tagline: string;
  swatches: [string, string, string]; // [bg, surface, accent]
  themeColor: string;
}

export const UI_THEMES: UiThemeMeta[] = [
  {
    id: 'default',
    name: 'Default (Current)',
    shortName: 'Default',
    tagline: 'Clean modern civic ledger layout',
    swatches: ['#f8fafc', '#ffffff', '#047857'],
    themeColor: '#047857',
  },
  {
    id: 'apple-liquid-glass',
    name: 'Apple Liquid Glass',
    shortName: 'Liquid Glass',
    tagline: 'Translucent glass panels, luminous blur & pill contours',
    swatches: ['#e8f0f9', 'rgba(255,255,255,0.68)', '#007aff'],
    themeColor: '#007aff',
  },
  {
    id: 'samsung-ui',
    name: 'Samsung One UI',
    shortName: 'Samsung UI',
    tagline: 'Signature ultra-round squircle cards, pill controls & One UI blue',
    swatches: ['#f2f2f7', '#ffffff', '#0381fe'],
    themeColor: '#0381fe',
  },
  {
    id: 'pixel-ui',
    name: 'Pixel UI (Material You)',
    shortName: 'Pixel UI',
    tagline: 'Tonal pastel containers, soft elevation & expressive pills',
    swatches: ['#f3f0f7', '#ece6f5', '#6750a4'],
    themeColor: '#6750a4',
  },
  {
    id: 'plain-ui',
    name: 'Plain UI (Nothing OS)',
    shortName: 'Plain / Nothing',
    tagline: 'Stark monochrome matte canvas, dot-matrix feel & red accent',
    swatches: ['#f4f4f2', '#ffffff', '#d71921'],
    themeColor: '#111111',
  },
  {
    id: 'reading-mode',
    name: 'Reading Mode',
    shortName: 'Reading',
    tagline: 'Warm sepia paper, zero glare & relaxed serif typography',
    swatches: ['#f4ede0', '#fcf8f0', '#7a5230'],
    themeColor: '#7a5230',
  },
  {
    id: 'windows-10',
    name: 'Windows 10',
    shortName: 'Win 10',
    tagline: 'Sharp flat 0px corners, crisp 1px borders & Fluent blue',
    swatches: ['#f2f2f2', '#ffffff', '#0067c0'],
    themeColor: '#0067c0',
  },
  {
    id: 'windows-11',
    name: 'Windows 11',
    shortName: 'Win 11',
    tagline: 'Soft Mica tint, smooth 8px corners & calm Fluent 2 depth',
    swatches: ['#f3f6fa', '#fcfdff', '#0067c0'],
    themeColor: '#0067c0',
  },
  {
    id: 'windows-7-vista',
    name: 'Windows 7 / Vista',
    shortName: 'Win 7 / Vista',
    tagline: 'Aero Glass sky-tinted translucency, bevel highlights & gloss',
    swatches: ['#dbe8f5', 'rgba(244,249,255,0.82)', '#1e69b8'],
    themeColor: '#1e69b8',
  },
  {
    id: 'classic-ios-macos',
    name: 'Classic iOS / macOS',
    shortName: 'Classic Apple',
    tagline: 'Retro Aqua glossy gradients, pinstripe silver & crisp bevels',
    swatches: ['#dfe5ec', '#f8f9fb', '#2a6fd6'],
    themeColor: '#2a6fd6',
  },
];

export const UI_THEME_MAP: Record<UiThemeId, UiThemeMeta> = UI_THEMES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<UiThemeId, UiThemeMeta>
);

export const UI_THEME_STORAGE_KEY = 'civic_device_ui_theme_v1';

export interface StoredUiThemePref {
  mode: UiThemeMode;
  updatedAt?: string;
}

export function isValidUiThemeId(val: unknown): val is UiThemeId {
  return typeof val === 'string' && val in UI_THEME_MAP;
}

export function isValidUiThemeMode(val: unknown): val is UiThemeMode {
  return val === 'auto' || isValidUiThemeId(val);
}

/**
 * Strictly device/browser-local preference (NEVER stored per account or in Firestore).
 */
export function loadStoredUiThemeMode(): UiThemeMode {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(UI_THEME_STORAGE_KEY);
    if (!raw) return 'auto';
    if (isValidUiThemeMode(raw)) return raw;
    const parsed = JSON.parse(raw) as Partial<StoredUiThemePref>;
    if (isValidUiThemeMode(parsed.mode)) return parsed.mode;
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function saveStoredUiThemeMode(mode: UiThemeMode): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: StoredUiThemePref = {
      mode,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(UI_THEME_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

interface NavigatorUADataLike {
  platform?: string;
  brands?: Array<{ brand: string; version: string }>;
  getHighEntropyValues?: (
    hints: string[]
  ) => Promise<{ platform?: string; platformVersion?: string; model?: string }>;
}

export interface DetectedDeviceUiResult {
  theme: UiThemeId;
  reason: string;
}

function classifyFromStrings(
  uaRaw: string,
  platformRaw: string,
  modelRaw: string,
  maxTouchPoints: number,
  winPlatformMajor?: number
): DetectedDeviceUiResult {
  const ua = uaRaw.toLowerCase();
  const platform = platformRaw.toLowerCase();
  const model = modelRaw.toLowerCase();

  // 1. Nothing OS detection (Nothing Phone / NTG / A063 / A065 / A142 / A059 / A104)
  if (
    /\bnothing\b|\bntg\b|\ba063\b|\ba065\b|\ba142\b|\ba059\b|\bphone \(1\)|\bphone \(2\)|\bphone \(2a\)|\bphone \(3\)/.test(
      `${ua} ${model}`
    )
  ) {
    return { theme: 'plain-ui', reason: 'Nothing OS device' };
  }

  // 2. Samsung detection (Galaxy SM-xxxx, SamsungBrowser, One UI)
  if (
    /samsung|samsungbrowser|\bsm-[a-z0-9]{3,}|\bgt-[a-z0-9]{3,}|\bsgh-|\bsch-/.test(
      `${ua} ${model}`
    )
  ) {
    return { theme: 'samsung-ui', reason: 'Samsung Galaxy / One UI' };
  }

  // 3. Apple detection (iPhone, iPad, iPod, macOS, Safari on Mac/iOS, iPadOS desktop UA)
  const isIPadOS = platform.includes('mac') && maxTouchPoints > 1;
  if (
    isIPadOS ||
    /iphone|ipad|ipod|macintosh|mac os x/.test(ua) ||
    /mac|ios|iphone|ipad/.test(platform)
  ) {
    return {
      theme: 'apple-liquid-glass',
      reason: isIPadOS
        ? 'Apple iPad'
        : /iphone|ipod/.test(ua)
          ? 'Apple iPhone'
          : /ipad/.test(ua)
            ? 'Apple iPad'
            : 'Apple macOS',
    };
  }

  // 4. Google Pixel & Google-like OS (Pixel, ChromeOS / CrOS, Android)
  if (/\bpixel\b/.test(`${ua} ${model}`)) {
    return { theme: 'pixel-ui', reason: 'Google Pixel' };
  }
  if (/cros|chrome os|chromeos/.test(`${ua} ${platform}`)) {
    return { theme: 'pixel-ui', reason: 'ChromeOS' };
  }
  if (/android/.test(ua) || /android/.test(platform)) {
    return { theme: 'pixel-ui', reason: 'Android / Google-like OS' };
  }

  // 5. Windows family detection
  if (/windows|win32|win64/.test(`${ua} ${platform}`)) {
    if (/windows nt 6\.0|windows nt 6\.1/.test(ua)) {
      return { theme: 'windows-7-vista', reason: 'Windows 7 / Vista' };
    }
    if (typeof winPlatformMajor === 'number' && Number.isFinite(winPlatformMajor)) {
      if (winPlatformMajor >= 13) {
        return { theme: 'windows-11', reason: 'Windows 11' };
      }
      if (winPlatformMajor >= 1) {
        return { theme: 'windows-10', reason: 'Windows 10' };
      }
    }
    if (/windows nt 10\.0|windows nt 6\.2|windows nt 6\.3/.test(ua)) {
      return { theme: 'windows-10', reason: 'Windows 10' };
    }
    return { theme: 'windows-10', reason: 'Windows' };
  }

  return { theme: 'default', reason: 'Unrecognized device (Default)' };
}

export function detectDeviceUiThemeSync(): DetectedDeviceUiResult {
  if (typeof navigator === 'undefined') {
    return { theme: 'default', reason: 'Default' };
  }
  const nav = navigator as Navigator & { userAgentData?: NavigatorUADataLike };
  return classifyFromStrings(
    nav.userAgent || '',
    nav.userAgentData?.platform || nav.platform || '',
    '',
    nav.maxTouchPoints || 0
  );
}

export async function detectDeviceUiThemeAsync(): Promise<DetectedDeviceUiResult> {
  const syncResult = detectDeviceUiThemeSync();
  if (typeof navigator === 'undefined') return syncResult;
  const nav = navigator as Navigator & { userAgentData?: NavigatorUADataLike };
  if (!nav.userAgentData || typeof nav.userAgentData.getHighEntropyValues !== 'function') {
    return syncResult;
  }
  try {
    const hints = await nav.userAgentData.getHighEntropyValues([
      'platform',
      'platformVersion',
      'model',
    ]);
    const major = hints.platformVersion
      ? Number.parseInt(String(hints.platformVersion).split('.')[0], 10)
      : undefined;
    return classifyFromStrings(
      nav.userAgent || '',
      hints.platform || nav.userAgentData.platform || nav.platform || '',
      hints.model || '',
      nav.maxTouchPoints || 0,
      Number.isFinite(major) ? major : undefined
    );
  } catch {
    return syncResult;
  }
}

export function applyUiThemeToDocument(themeId: UiThemeId): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!UI_THEMES_ENABLED) {
    root.removeAttribute('data-ui-theme');
    return;
  }
  root.setAttribute('data-ui-theme', themeId);
  const meta = UI_THEME_MAP[themeId] || UI_THEME_MAP.default;
  const themeMeta = document.getElementById('theme-color-meta');
  if (themeMeta && root.getAttribute('data-color-mode') !== 'dark') {
    themeMeta.setAttribute('content', meta.themeColor);
  }
}

export type ColorMode = 'system' | 'light' | 'dark';
export type ResolvedColorMode = 'light' | 'dark';

export const COLOR_MODE_STORAGE_KEY = 'civic_device_color_mode_v1';

export function isValidColorMode(val: unknown): val is ColorMode {
  return val === 'system' || val === 'light' || val === 'dark';
}

export function loadStoredColorMode(): ColorMode {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(COLOR_MODE_STORAGE_KEY);
    if (!raw) return 'system';
    if (isValidColorMode(raw)) return raw;
    return 'system';
  } catch {
    return 'system';
  }
}

export function saveStoredColorMode(mode: ColorMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(COLOR_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota errors
  }
}

export function getSystemColorMode(): ResolvedColorMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveColorMode(mode: ColorMode): ResolvedColorMode {
  return mode === 'system' ? getSystemColorMode() : mode;
}

export function applyColorModeToDocument(
  resolved: ResolvedColorMode,
  activeThemeId?: UiThemeId
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-color-mode', resolved);
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  const themeMeta = document.getElementById('theme-color-meta');
  if (themeMeta) {
    if (!themeMeta.dataset.baseThemeColor) {
      themeMeta.dataset.baseThemeColor = themeMeta.getAttribute('content') || '#1d4ed8';
    }
    if (resolved === 'dark') {
      themeMeta.setAttribute('content', '#0f172a');
    } else if (!UI_THEMES_ENABLED) {
      themeMeta.setAttribute('content', themeMeta.dataset.baseThemeColor || '#1d4ed8');
    } else {
      const id = activeThemeId || (root.getAttribute('data-ui-theme') as UiThemeId) || 'default';
      themeMeta.setAttribute('content', (UI_THEME_MAP[id] || UI_THEME_MAP.default).themeColor);
    }
  }
}
