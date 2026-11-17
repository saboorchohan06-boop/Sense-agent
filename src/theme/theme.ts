// src/theme/theme.ts
// SenseAgent design tokens: the ONE place for colours, sizes, fonts and motion.
// Screens never write a colour code or a size themselves; they read it from here.
// Why each value: Project doc claude/Design_Rules.md (Design A, locked 13 Nov 2026).

// 1. The colour roles that every theme must fill in
export type ColorScheme = {
  background: string; // screen background
  surface: string; // cards and input boxes
  border: string; // outline buttons and card edges
  text: string; // main text
  textSecondary: string; // hints and labels
  accent: string; // talk button, "Yes", what the app heard
  onAccent: string; // text and icons ON the accent colour
  danger: string; // Stop and Cancel only
  onDanger: string; // label on danger (only large, bold text)
};

// 2. Dark theme (default). Numbers = measured contrast against the background.
const dark: ColorScheme = {
  background: '#343434', // charcoal, not pure black (less glare)
  surface: '#2B2B2B',
  border: '#9E9E9E', // 4.6:1, so edges are visible
  text: '#FFFFFF', // 12.5:1
  textSecondary: '#C8C8C8', // 7.4:1
  accent: '#6CFCEC', // mint, 9.9:1
  onAccent: '#343434', // 9.9:1 on mint (never white: only 1.25:1)
  danger: '#FE2A28', // red, edge 3.3:1
  onDanger: '#FFFFFF', // 3.8:1, allowed only for text of 24 sp or more, bold
};

// 3. Light theme (a switch in Settings, later). Same roles, different colours.
const light: ColorScheme = {
  background: '#F7F7F5',
  surface: '#FFFFFF',
  border: '#6B6B6B', // 5.0:1
  text: '#343434', // 11.6:1
  textSecondary: '#505050', // 7.5:1
  accent: '#00574B', // deep teal, 7.9:1 (mint fails on a light background)
  onAccent: '#FFFFFF', // 8.5:1
  danger: '#B3261E', // 6.1:1
  onDanger: '#FFFFFF', // 6.5:1
};

export const themes = { dark, light };
export type ThemeName = keyof typeof themes; // means: 'dark' | 'light'
export const defaultTheme: ThemeName = 'dark';

// 4. Sizes in dp (360 dp is about 68 mm on the Infinix Hot 40i)
export const size = {
  talkButton: 180, // about 34 mm; rule: at least 100 dp (19 mm, Jin et al. 2007)
  mainButton: 80, // Yes / No / Stop height; rule: at least 74 dp (14 mm)
  smallButton: 64, // Settings, Back
  minTouch: 48, // nothing smaller (Android rule)
  gapBig: 24, // space between big buttons (shaky hands)
  gap: 16,
  screenPadding: 24,
  radiusCard: 16,
  borderWidth: 2,
} as const;

// 5. Text. The font files themselves are added in step 2.
export const font = {
  regular: 'AtkinsonHyperlegible-Regular',
  bold: 'AtkinsonHyperlegible-Bold',
  heard: 32, // what the app heard
  title: 28,
  button: 26, // always bold
  body: 22,
  minimum: 18, // nothing smaller, ever
} as const;

// 6. Motion in milliseconds. Switched off when Android "Remove animations" is on.
export const motion = {
  fast: 150, // button press
  medium: 300, // screen change (fade only, no sliding)
  slow: 500, // overlay, check mark
  loop: 1200, // thinking dots
  easingStandard: [0.2, 0, 0, 1], // Material 3 curve
  easingEmphasized: [0.05, 0.7, 0.1, 1],
} as const;