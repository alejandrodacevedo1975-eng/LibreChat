import { IThemeRGB } from '../types';

/**
 * Dark theme
 * RGB values extracted from the existing dark mode CSS variables
 */
export const darkTheme: IThemeRGB = {
  // Text colors
  'rgb-text-primary': '255 255 255', // #ffffff
  'rgb-text-secondary': '222 222 222', // #dedede
  'rgb-text-secondary-alt': '176 176 176', // #b0b0b0
  'rgb-text-tertiary': '150 150 150', // #969696
  'rgb-text-warning': '245 158 11', // #f59e0b (amber-500)

  // Ring colors (not defined in dark mode, using default)
  'rgb-ring-primary': '89 89 89', // #595959 (gray-500)

  // Header colors
  'rgb-header-primary': '8 8 8', // #080808
  'rgb-header-hover': '32 32 32', // #202020
  'rgb-header-button-hover': '32 32 32', // #202020

  // Surface colors
  'rgb-surface-active': '53 53 53', // #353535
  'rgb-surface-active-alt': '36 36 36', // #242424
  'rgb-surface-hover': '36 36 36', // #242424
  'rgb-surface-hover-alt': '48 48 48', // #303030
  'rgb-surface-primary': '16 16 16', // #101010
  'rgb-surface-primary-alt': '16 16 16', // #101010
  'rgb-surface-primary-contrast': '23 23 23', // #171717
  'rgb-surface-secondary': '8 8 8', // #080808
  'rgb-surface-secondary-alt': '16 16 16', // #101010
  'rgb-surface-tertiary': '28 28 28', // #1c1c1c
  'rgb-surface-tertiary-alt': '36 36 36', // #242424
  'rgb-surface-dialog': '23 23 23', // #171717
  'rgb-surface-submit': '4 120 87', // #047857 (green-700)
  'rgb-surface-submit-hover': '6 95 70', // #065f46 (green-800)
  'rgb-surface-destructive': '153 27 27', // #991b1b (red-800)
  'rgb-surface-destructive-hover': '127 29 29', // #7f1d1d (red-900)
  'rgb-surface-chat': '23 23 23', // #171717

  // Border colors
  'rgb-border-light': '53 53 53', // #353535
  'rgb-border-medium': '69 69 69', // #454545
  'rgb-border-medium-alt': '69 69 69', // #454545
  'rgb-border-heavy': '103 103 103', // #676767
  'rgb-border-xheavy': '160 160 160', // #a0a0a0

  // Brand colors
  'rgb-brand-purple': '171 104 255', // #ab68ff

  // Presentation
  'rgb-presentation': '8 8 8', // #080808

  // Utility colors (mapped to existing colors for backwards compatibility)
  'rgb-background': '8 8 8', // #080808
  'rgb-foreground': '255 255 255', // Same as text-primary
  'rgb-primary': '255 255 255', // #ffffff
  'rgb-primary-foreground': '8 8 8', // #080808
  'rgb-secondary': '23 23 23', // #171717
  'rgb-secondary-foreground': '222 222 222', // #dedede
  'rgb-muted': '28 28 28', // #1c1c1c
  'rgb-muted-foreground': '176 176 176', // #b0b0b0
  'rgb-accent': '36 36 36', // #242424
  'rgb-accent-foreground': '255 255 255', // Same as text-primary
  'rgb-destructive-foreground': '255 255 255', // Same as text-primary
  'rgb-border': '53 53 53', // #353535
  'rgb-input': '53 53 53', // #353535
  'rgb-ring': '255 255 255', // Same as ring-primary
  'rgb-card': '23 23 23', // #171717
  'rgb-card-foreground': '255 255 255', // Same as text-primary
};
