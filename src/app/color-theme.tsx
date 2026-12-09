import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Sun,
} from 'lucide-react';
import { Toaster } from 'sonner';

export type Mode = 'light' | 'dark';
export type ThemePalette = 'navy' | 'arctic' | 'paper' | 'minimal';
export type UiDensity = 'compact' | 'comfortable' | 'spacious';

export const THEME_PRESETS: {
  id: ThemePalette;
  name: string;
  desc: string;
  swatches: [string, string, string];
}[] = [
  {
    id: 'navy',
    name: 'CM Navy',
    desc: 'กรมท่าทางการ · ค่าเริ่มต้น',
    swatches: ['#132b46', '#f4f5f7', '#b18b43'],
  },
  {
    id: 'arctic',
    name: 'Arctic Steel',
    desc: 'โทนห้องเย็น · สบายตาไอที',
    swatches: ['#103242', '#eef4f7', '#1c7c8c'],
  },
  {
    id: 'paper',
    name: 'Warm Paper',
    desc: 'กระดาษอุ่น · ลดแสงสีฟ้า',
    swatches: ['#23201d', '#f5f1e9', '#a66d3b'],
  },
  {
    id: 'minimal',
    name: 'Minimal Light',
    desc: 'แถบซ้ายสว่าง · โมเดิร์นโปร่ง',
    swatches: ['#ffffff', '#f6f7f9', '#b34542'],
  },
];

export const DENSITY_OPTIONS: { id: UiDensity; label: string }[] = [
  { id: 'compact', label: 'กระชับ' },
  { id: 'comfortable', label: 'ปกติ' },
  { id: 'spacious', label: 'สบายตา' },
];

const THEME_KEY = 'cm-asset-360-theme';
const PALETTE_KEY = 'cm-asset-360-palette';
const DENSITY_KEY = 'cm-asset-360-density';
const SIDEBAR_KEY = 'cm-asset-360-sidebar-rail';

type AppearanceContextValue = {
  mode: Mode;
  toggle: () => void;
  setMode: (next: Mode) => void;
  palette: ThemePalette;
  setPalette: (next: ThemePalette) => void;
  density: UiDensity;
  setDensity: (next: UiDensity) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (next: boolean) => void;
  toggleSidebar: () => void;
  resetAppearance: () => void;
};

const ColorTheme = createContext<AppearanceContextValue>({
  mode: 'light',
  toggle: () => {},
  setMode: () => {},
  palette: 'navy',
  setPalette: () => {},
  density: 'comfortable',
  setDensity: () => {},
  sidebarCollapsed: false,
  setSidebarCollapsed: () => {},
  toggleSidebar: () => {},
  resetAppearance: () => {},
});

function readStorage(storageKey: string): string | null {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function writeStorage(storageKey: string, value: string) {
  try {
    localStorage.setItem(storageKey, value);
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function savedMode(): Mode | null {
  const saved = readStorage(THEME_KEY);
  return saved === 'light' || saved === 'dark' ? saved : null;
}

function initialMode(): Mode {
  return savedMode() ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

function initialPalette(): ThemePalette {
  const saved = readStorage(PALETTE_KEY);
  return saved === 'arctic' || saved === 'paper' || saved === 'minimal' ? saved : 'navy';
}

function initialDensity(): UiDensity {
  const saved = readStorage(DENSITY_KEY);
  return saved === 'compact' || saved === 'spacious' ? saved : 'comfortable';
}

function initialSidebarCollapsed(): boolean {
  return readStorage(SIDEBAR_KEY) === 'collapsed';
}

export function useAppearance() {
  return useContext(ColorTheme);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>(initialMode);
  const [palette, setPaletteState] = useState<ThemePalette>(initialPalette);
  const [density, setDensityState] = useState<UiDensity>(initialDensity);
  const [sidebarCollapsed, setSidebarCollapsedState] = useState<boolean>(initialSidebarCollapsed);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  useEffect(() => {
    document.documentElement.dataset.palette = palette;
  }, [palette]);

  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);

  useEffect(() => {
    document.documentElement.dataset.sidebar = sidebarCollapsed ? 'collapsed' : 'expanded';
  }, [sidebarCollapsed]);

  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: dark)');
    const updateSystem = () => {
      if (!savedMode()) setModeState(system.matches ? 'dark' : 'light');
    };
    const updateStorage = (event: StorageEvent) => {
      if (event.key === THEME_KEY || event.key === null) setModeState(initialMode());
      if (event.key === PALETTE_KEY || event.key === null) setPaletteState(initialPalette());
      if (event.key === DENSITY_KEY || event.key === null) setDensityState(initialDensity());
      if (event.key === SIDEBAR_KEY || event.key === null) {
        setSidebarCollapsedState(initialSidebarCollapsed());
      }
    };
    system.addEventListener('change', updateSystem);
    window.addEventListener('storage', updateStorage);
    return () => {
      system.removeEventListener('change', updateSystem);
      window.removeEventListener('storage', updateStorage);
    };
  }, []);

  function setMode(next: Mode) {
    writeStorage(THEME_KEY, next);
    setModeState(next);
  }

  function toggle() {
    setMode(mode === 'dark' ? 'light' : 'dark');
  }

  function setPalette(next: ThemePalette) {
    writeStorage(PALETTE_KEY, next);
    setPaletteState(next);
  }

  function setDensity(next: UiDensity) {
    writeStorage(DENSITY_KEY, next);
    setDensityState(next);
  }

  function setSidebarCollapsed(next: boolean) {
    writeStorage(SIDEBAR_KEY, next ? 'collapsed' : 'expanded');
    setSidebarCollapsedState(next);
  }

  function toggleSidebar() {
    setSidebarCollapsed(!sidebarCollapsed);
  }

  function resetAppearance() {
    setPalette('navy');
    setDensity('comfortable');
    setSidebarCollapsed(false);
  }

  return (
    <ColorTheme.Provider
      value={{
        mode,
        toggle,
        setMode,
        palette,
        setPalette,
        density,
        setDensity,
        sidebarCollapsed,
        setSidebarCollapsed,
        toggleSidebar,
        resetAppearance,
      }}
    >
      {children}
    </ColorTheme.Provider>
  );
}

export function ThemeToggle({ showLabel = false }: { showLabel?: boolean }) {
  const { mode, toggle } = useContext(ColorTheme);
  const label = mode === 'dark' ? 'เปลี่ยนเป็นธีมสว่าง' : 'เปลี่ยนเป็นธีมมืด';
  return (
    <button
      type="button"
      className="icon-button theme-toggle"
      title={label}
      aria-label={label}
      aria-pressed={mode === 'dark'}
      onClick={toggle}
    >
      {mode === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
      {showLabel && <span>{mode === 'dark' ? 'ธีมสว่าง' : 'ธีมมืด'}</span>}
    </button>
  );
}

export function AppearanceMenu({ showSidebarToggle = true }: { showSidebarToggle?: boolean }) {
  const {
    mode,
    setMode,
    palette,
    setPalette,
    density,
    setDensity,
    sidebarCollapsed,
    setSidebarCollapsed,
    resetAppearance,
  } = useAppearance();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const isCustomized = palette !== 'navy' || density !== 'comfortable' || sidebarCollapsed;

  return (
    <div className="appearance-wrap" ref={wrapRef}>
      <button
        type="button"
        className={'icon-button appearance-trigger' + (open ? ' is-open' : '')}
        aria-label="ปรับแต่งธีมและมุมมอง"
        aria-expanded={open}
        title="ปรับแต่งธีมและมุมมองหน้าจอ"
        onClick={() => setOpen((v) => !v)}
      >
        <Palette size={17} />
      </button>
      {open && (
        <div className="appearance-popover panel" role="region" aria-label="ปรับแต่งธีมและมุมมอง">
          <div className="appearance-head">
            <div>
              <strong>ธีมและมุมมองหน้าจอ</strong>
              <small className="muted">บันทึกค่าไว้เฉพาะเครื่องนี้โดยอัตโนมัติ</small>
            </div>
            {isCustomized && (
              <button
                type="button"
                className="appearance-reset"
                title="รีเซ็ตกลับเป็นค่าเริ่มต้น"
                onClick={resetAppearance}
              >
                <RotateCcw size={13} />
                รีเซ็ต
              </button>
            )}
          </div>

          <div className="appearance-section">
            <span className="appearance-label">โหมดแสดงผล</span>
            <div className="appearance-segment">
              <button
                type="button"
                className={mode === 'light' ? 'active' : undefined}
                aria-pressed={mode === 'light'}
                onClick={() => setMode('light')}
              >
                <Sun size={14} />
                สว่าง
              </button>
              <button
                type="button"
                className={mode === 'dark' ? 'active' : undefined}
                aria-pressed={mode === 'dark'}
                onClick={() => setMode('dark')}
              >
                <Moon size={14} />
                มืด
              </button>
            </div>
          </div>

          <div className="appearance-section">
            <span className="appearance-label">ชุดสีองค์กร</span>
            <div className="palette-grid">
              {THEME_PRESETS.map((preset) => {
                const active = palette === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={'palette-card' + (active ? ' active' : '')}
                    aria-pressed={active}
                    onClick={() => setPalette(preset.id)}
                  >
                    <span className="palette-preview" aria-hidden="true">
                      <i style={{ background: preset.swatches[0] }} />
                      <i style={{ background: preset.swatches[1] }} />
                      <b style={{ background: preset.swatches[2] }} />
                    </span>
                    <span className="palette-text">
                      <span className="palette-title-row">
                        <strong>{preset.name}</strong>
                        {active && <Check size={13} className="palette-check" aria-hidden="true" />}
                      </span>
                      <small>{preset.desc}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="appearance-section">
            <span className="appearance-label">ความหนาแน่นหน้าจอ</span>
            <div className="appearance-segment">
              {DENSITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={density === opt.id ? 'active' : undefined}
                  aria-pressed={density === opt.id}
                  onClick={() => setDensity(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {showSidebarToggle && (
            <div className="appearance-section appearance-desktop-only">
              <span className="appearance-label">
                แถบเมนูด้านซ้าย <kbd className="search-kbd">Ctrl+B</kbd>
              </span>
              <div className="appearance-segment">
                <button
                  type="button"
                  className={!sidebarCollapsed ? 'active' : undefined}
                  aria-pressed={!sidebarCollapsed}
                  onClick={() => setSidebarCollapsed(false)}
                >
                  <PanelLeftOpen size={14} />
                  แบบเต็ม
                </button>
                <button
                  type="button"
                  className={sidebarCollapsed ? 'active' : undefined}
                  aria-pressed={sidebarCollapsed}
                  onClick={() => setSidebarCollapsed(true)}
                >
                  <PanelLeftClose size={14} />
                  เฉพาะไอคอน
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ThemeToaster() {
  const { mode } = useContext(ColorTheme);
  return <Toaster position="top-right" richColors theme={mode} />;
}
