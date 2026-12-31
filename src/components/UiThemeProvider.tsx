import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Check, Laptop, Monitor, Moon, Palette, Sparkles, Sun, X } from 'lucide-react';
import {
  applyColorModeToDocument,
  applyUiThemeToDocument,
  ColorMode,
  detectDeviceUiThemeAsync,
  detectDeviceUiThemeSync,
  DetectedDeviceUiResult,
  loadStoredColorMode,
  loadStoredUiThemeMode,
  resolveColorMode,
  ResolvedColorMode,
  saveStoredColorMode,
  saveStoredUiThemeMode,
  UI_THEME_MAP,
  UI_THEMES,
  UI_THEMES_ENABLED,
  UiThemeId,
  UiThemeMode,
} from '../lib/uiTheme';

interface UiThemeContextValue {
  mode: UiThemeMode;
  activeTheme: UiThemeId;
  detected: DetectedDeviceUiResult;
  colorMode: ColorMode;
  resolvedColorMode: ResolvedColorMode;
  themesEnabled: boolean;
  setMode: (mode: UiThemeMode) => void;
  setColorMode: (mode: ColorMode) => void;
  toggleLightDark: () => void;
  openPicker: () => void;
  closePicker: () => void;
}

const UiThemeContext = createContext<UiThemeContextValue | null>(null);

export function UiThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<UiThemeMode>(() => loadStoredUiThemeMode());
  const [colorMode, setColorModeState] = useState<ColorMode>(() => loadStoredColorMode());
  const [systemTick, setSystemTick] = useState(0);
  const [detected, setDetected] = useState<DetectedDeviceUiResult>(() =>
    detectDeviceUiThemeSync()
  );
  const [pickerOpen, setPickerOpen] = useState(false);

  const activeTheme: UiThemeId = UI_THEMES_ENABLED
    ? mode === 'auto'
      ? detected.theme
      : mode
    : 'default';

  const resolvedColorMode: ResolvedColorMode = useMemo(() => {
    void systemTick;
    return resolveColorMode(colorMode);
  }, [colorMode, systemTick]);

  // Refine device detection asynchronously (only active when UI_THEMES_ENABLED is true)
  useEffect(() => {
    if (!UI_THEMES_ENABLED) return;
    let alive = true;
    void detectDeviceUiThemeAsync().then((res) => {
      if (alive) setDetected(res);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Watch OS light/dark preference changes when colorMode === 'system'
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystemTick((n) => n + 1);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  // Apply color mode (and UI theme only when UI_THEMES_ENABLED is true) onto <html>
  useEffect(() => {
    applyUiThemeToDocument(activeTheme);
    applyColorModeToDocument(resolvedColorMode, activeTheme);
  }, [activeTheme, resolvedColorMode]);

  // Keep multiple tabs on the SAME device/browser synchronized (never synced to accounts!)
  useEffect(() => {
    const onStorage = () => {
      setModeState(loadStoredUiThemeMode());
      setColorModeState(loadStoredColorMode());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setMode = useCallback((next: UiThemeMode) => {
    saveStoredUiThemeMode(next);
    setModeState(next);
  }, []);

  const setColorMode = useCallback((next: ColorMode) => {
    saveStoredColorMode(next);
    setColorModeState(next);
  }, []);

  const toggleLightDark = useCallback(() => {
    const next: ColorMode = resolvedColorMode === 'dark' ? 'light' : 'dark';
    saveStoredColorMode(next);
    setColorModeState(next);
  }, [resolvedColorMode]);

  const openPicker = useCallback(() => {
    if (!UI_THEMES_ENABLED) return;
    setPickerOpen(true);
  }, []);

  const value = useMemo<UiThemeContextValue>(
    () => ({
      mode,
      activeTheme,
      detected,
      colorMode,
      resolvedColorMode,
      themesEnabled: UI_THEMES_ENABLED,
      setMode,
      setColorMode,
      toggleLightDark,
      openPicker,
      closePicker: () => setPickerOpen(false),
    }),
    [
      mode,
      activeTheme,
      detected,
      colorMode,
      resolvedColorMode,
      setMode,
      setColorMode,
      toggleLightDark,
      openPicker,
    ]
  );

  return (
    <UiThemeContext.Provider value={value}>
      {children}
      {UI_THEMES_ENABLED && pickerOpen && (
        <UiThemePickerModal
          mode={mode}
          activeTheme={activeTheme}
          detected={detected}
          colorMode={colorMode}
          resolvedColorMode={resolvedColorMode}
          onSelectTheme={setMode}
          onSelectColorMode={setColorMode}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </UiThemeContext.Provider>
  );
}

export function useUiTheme(): UiThemeContextValue {
  const ctx = useContext(UiThemeContext);
  if (!ctx) {
    throw new Error('useUiTheme must be used inside UiThemeProvider');
  }
  return ctx;
}

export function UiThemeButton({
  compact = false,
  className = '',
}: {
  compact?: boolean;
  className?: string;
}) {
  const {
    mode,
    activeTheme,
    colorMode,
    resolvedColorMode,
    themesEnabled,
    setColorMode,
    toggleLightDark,
    openPicker,
  } = useUiTheme();
  const meta = UI_THEME_MAP[activeTheme];
  const isDark = resolvedColorMode === 'dark';

  if (compact) {
    return (
      <div className={`inline-flex items-center gap-1 ${className}`}>
        <button
          type="button"
          onClick={toggleLightDark}
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          className="inline-flex items-center justify-center p-1.5 text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer transition-colors"
        >
          {isDark ? (
            <Sun className="w-4 h-4 text-amber-500" />
          ) : (
            <Moon className="w-4 h-4 text-slate-600" />
          )}
        </button>
        {themesEnabled && (
          <button
            type="button"
            onClick={openPicker}
            title={`UI System: ${meta.name}${mode === 'auto' ? ' (Auto)' : ' (Device Override)'}`}
            aria-label="Change UI system theme"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer whitespace-nowrap transition-colors"
          >
            <Palette className="w-4 h-4 text-slate-500 shrink-0" />
            <span className="hidden sm:inline truncate">{meta.shortName}</span>
          </button>
        )}
      </div>
    );
  }

  // When UI themes are disabled, render clean device-local Light / Dark / Auto controls
  if (!themesEnabled) {
    return (
      <div className={`flex flex-col gap-2 ${className}`}>
        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 px-0.5">
          <span className="flex items-center gap-1.5">
            {isDark ? (
              <Moon className="w-3.5 h-3.5 text-indigo-400" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-amber-500" />
            )}
            <span>Appearance</span>
          </span>
          <span className="text-[10px] font-mono text-slate-400">
            {colorMode === 'system' ? `Auto (${isDark ? 'Dark' : 'Light'})` : isDark ? 'Dark' : 'Light'}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {(
            [
              { id: 'light', label: 'Light', Icon: Sun },
              { id: 'dark', label: 'Dark', Icon: Moon },
              { id: 'system', label: 'Auto', Icon: Monitor },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = colorMode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setColorMode(id)}
                className={`min-h-[34px] px-2 py-1 text-xs font-semibold rounded-md flex items-center justify-center gap-1 transition-all cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900 border border-transparent'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    active && id === 'light'
                      ? 'text-amber-500'
                      : active && id === 'dark'
                        ? 'text-indigo-500'
                        : ''
                  }`}
                />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      <button
        type="button"
        onClick={openPicker}
        title={`UI System: ${meta.name}`}
        className="flex-1 flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap transition-colors"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Palette className="w-4 h-4 text-slate-500 shrink-0" />
          <span className="truncate">UI: {meta.shortName}</span>
        </span>
        <span className="text-[10px] font-mono text-slate-400 shrink-0">
          {mode === 'auto' ? 'Auto' : 'Locked'}
        </span>
      </button>
      <button
        type="button"
        onClick={toggleLightDark}
        title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
      >
        {isDark ? (
          <>
            <Sun className="w-3.5 h-3.5 text-amber-500" />
            <span>Light</span>
          </>
        ) : (
          <>
            <Moon className="w-3.5 h-3.5 text-slate-600" />
            <span>Dark</span>
          </>
        )}
      </button>
    </div>
  );
}

function UiThemePickerModal({
  mode,
  activeTheme,
  detected,
  colorMode,
  resolvedColorMode,
  onSelectTheme,
  onSelectColorMode,
  onClose,
}: {
  mode: UiThemeMode;
  activeTheme: UiThemeId;
  detected: DetectedDeviceUiResult;
  colorMode: ColorMode;
  resolvedColorMode: ResolvedColorMode;
  onSelectTheme: (next: UiThemeMode) => void;
  onSelectColorMode: (next: ColorMode) => void;
  onClose: () => void;
}) {
  const detectedMeta = UI_THEME_MAP[detected.theme];

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full min-w-0 sm:max-w-2xl bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-0.5">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Palette className="w-4 h-4 text-emerald-700" />
              <span>Device UI &amp; Appearance</span>
            </h2>
            <p className="text-xs text-slate-500 flex items-center gap-1.5">
              <Laptop className="w-3.5 h-3.5 shrink-0" />
              <span>
                Locked to <strong>this device/browser only</strong> — never changes your other devices or accounts.
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
            aria-label="Close UI picker"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* Light / Dark / System Mode Switcher */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <span>Light / Dark Mode</span>
              <span className="font-mono normal-case text-slate-400">
                Active: {resolvedColorMode === 'dark' ? 'Dark' : 'Light'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 p-1 bg-slate-100 rounded-xl border border-slate-200">
              {(
                [
                  { id: 'light', label: 'Light', Icon: Sun },
                  { id: 'dark', label: 'Dark', Icon: Moon },
                  { id: 'system', label: 'Auto (System)', Icon: Monitor },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = colorMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelectColorMode(id)}
                    className={`min-h-[38px] px-2 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active && id === 'light'
                          ? 'text-amber-500'
                          : active && id === 'dark'
                            ? 'text-indigo-500'
                            : ''
                      }`}
                    />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Auto-Detect UI System Card */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              UI Design System
            </p>
            <button
              type="button"
              onClick={() => onSelectTheme('auto')}
              className={`w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                mode === 'auto'
                  ? 'bg-emerald-50 border-emerald-600 ring-1 ring-emerald-200'
                  : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    mode === 'auto'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900">
                    Auto-Detect for This Device
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Detected: <strong>{detected.reason}</strong> →{' '}
                    <span className="font-semibold text-emerald-800">
                      {detectedMeta.name}
                    </span>
                  </p>
                </div>
              </div>
              {mode === 'auto' && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-700 text-white text-[10px] font-semibold shrink-0">
                  <Check className="w-3 h-3" />
                  Active
                </span>
              )}
            </button>

            {/* All 10 UI Themes Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {UI_THEMES.map((theme) => {
                const isSelected = mode === theme.id;
                const isEffective = activeTheme === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => onSelectTheme(theme.id)}
                    className={`text-left p-3 rounded-xl border transition-all cursor-pointer flex items-start justify-between gap-3 ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                        : isEffective && mode === 'auto'
                          ? 'bg-emerald-50/60 border-emerald-300 text-slate-900 hover:bg-emerald-50'
                          : 'bg-white border-slate-200 text-slate-900 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-flex items-center gap-0.5 p-0.5 rounded-md border border-black/10 shrink-0"
                          style={{ backgroundColor: theme.swatches[0] }}
                          aria-hidden="true"
                        >
                          <span
                            className="w-3 h-3 rounded-xs border border-black/10"
                            style={{ backgroundColor: theme.swatches[1] }}
                          />
                          <span
                            className="w-3 h-3 rounded-xs"
                            style={{ backgroundColor: theme.swatches[2] }}
                          />
                        </span>
                        <span className="text-xs font-bold truncate">{theme.name}</span>
                      </div>
                      <p
                        className={`text-[11px] leading-snug ${
                          isSelected ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {theme.tagline}
                      </p>
                    </div>
                    {isSelected ? (
                      <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : isEffective && mode === 'auto' ? (
                      <span className="text-[10px] font-mono font-semibold text-emerald-700 shrink-0 mt-0.5">
                        Auto
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0 pb-safe">
          <span className="text-[11px] text-slate-500 font-mono truncate">
            {UI_THEME_MAP[activeTheme].name} · {resolvedColorMode === 'dark' ? 'Dark' : 'Light'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
