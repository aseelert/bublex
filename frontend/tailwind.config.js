/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Surface tokens (theme-aware). Light value == #fff so `bg-surface`
        // looks identical to `bg-white` in candy/light; dark inverts it.
        surface: 'var(--color-bg-primary)',
        'surface-sunken': 'var(--color-bg-secondary)',
        'surface-raised': 'var(--color-bg-tertiary)',
        // Plain Tailwind `gray-*` remapped to CSS vars. :root values equal
        // Tailwind's own defaults (so candy + light themes are unchanged); only
        // [data-theme=dark] inverts them (see theme.css --g-*). This makes
        // every existing gray-* class theme-aware with no markup change.
        gray: {
          50: 'var(--g-50)', 100: 'var(--g-100)', 200: 'var(--g-200)',
          300: 'var(--g-300)', 400: 'var(--g-400)', 500: 'var(--g-500)',
          600: 'var(--g-600)', 700: 'var(--g-700)', 800: 'var(--g-800)',
          900: 'var(--g-900)',
        },
        // Primary brand colors using CSS variables
        primary: {
          DEFAULT: 'var(--color-primary)',
          hover: 'var(--color-primary-hover)',
          light: 'var(--color-primary-light)',
          dark: 'var(--color-primary-dark)',
        },
        secondary: {
          DEFAULT: 'var(--color-secondary)',
          hover: 'var(--color-secondary-hover)',
          light: 'var(--color-secondary-light)',
        },
        
        // Semantic colors
        success: {
          DEFAULT: 'var(--color-success)',
          hover: 'var(--color-success-hover)',
          light: 'var(--color-success-light)',
          dark: 'var(--color-success-dark)',
        },
        warning: {
          DEFAULT: 'var(--color-warning)',
          hover: 'var(--color-warning-hover)',
          light: 'var(--color-warning-light)',
          dark: 'var(--color-warning-dark)',
        },
        error: {
          DEFAULT: 'var(--color-error)',
          hover: 'var(--color-error-hover)',
          light: 'var(--color-error-light)',
          dark: 'var(--color-error-dark)',
        },
        info: {
          DEFAULT: 'var(--color-info)',
          hover: 'var(--color-info-hover)',
          light: 'var(--color-info-light)',
          dark: 'var(--color-info-dark)',
        },
        
        // Status colors
        'status-open': {
          DEFAULT: 'var(--color-status-open)',
          header: 'var(--color-status-open-header)',
          border: 'var(--color-status-open-border)',
          light: 'var(--color-status-open-light)',
          dark: 'var(--color-status-open-dark)',
        },
        'status-progress': {
          DEFAULT: 'var(--color-status-progress)',
          header: 'var(--color-status-progress-header)',
          border: 'var(--color-status-progress-border)',
          light: 'var(--color-status-in-progress-light)',
          dark: 'var(--color-status-in-progress-dark)',
        },
        'status-completed': {
          DEFAULT: 'var(--color-status-completed)',
          header: 'var(--color-status-completed-header)',
          border: 'var(--color-status-completed-border)',
          light: 'var(--color-status-completed-light)',
          dark: 'var(--color-status-completed-dark)',
        },
        'status-cancelled': {
          DEFAULT: 'var(--color-status-cancelled)',
          header: 'var(--color-status-cancelled-header)',
          border: 'var(--color-status-cancelled-border)',
          light: 'var(--color-status-cancelled-light)',
          dark: 'var(--color-status-cancelled-dark)',
        },
        
        // Meeting type colors
        'meeting-internal': {
          DEFAULT: 'var(--color-meeting-internal)',
          light: 'var(--color-meeting-internal-light)',
          dark: 'var(--color-meeting-internal-dark)',
        },
        'meeting-online': {
          DEFAULT: 'var(--color-meeting-online)',
          light: 'var(--color-meeting-online-light)',
          dark: 'var(--color-meeting-online-dark)',
        },
        'meeting-onsite': {
          DEFAULT: 'var(--color-meeting-onsite)',
          light: 'var(--color-meeting-onsite-light)',
          dark: 'var(--color-meeting-onsite-dark)',
        },
        'meeting-partner': {
          DEFAULT: 'var(--color-meeting-partner)',
          light: 'var(--color-meeting-partner-light)',
          dark: 'var(--color-meeting-partner-dark)',
        },
        // New note-type taxonomy. customer reuses the existing online/onsite hue;
        // generic is a neutral gray. meeting-internal/online/onsite/partner unchanged.
        'meeting-customer': {
          DEFAULT: 'var(--color-meeting-customer)',
          light: 'var(--color-meeting-customer-light)',
          dark: 'var(--color-meeting-customer-dark)',
        },
        'meeting-email': {
          DEFAULT: 'var(--color-meeting-email)',
          light: 'var(--color-meeting-email-light)',
          dark: 'var(--color-meeting-email-dark)',
        },
        'meeting-generic': {
          DEFAULT: 'var(--color-meeting-generic)',
          light: 'var(--color-meeting-generic-light)',
          dark: 'var(--color-meeting-generic-dark)',
        },

        // Tech sales
        'techsales': {
          DEFAULT: 'var(--color-techsales-badge)',
          light: 'var(--color-techsales-badge-light)',
          dark: 'var(--color-techsales-badge-dark)',
        },
        
        // Chart colors
        'chart-primary': 'var(--color-chart-primary)',
        'chart-secondary': 'var(--color-chart-secondary)',
        'chart-tertiary': 'var(--color-chart-tertiary)',
        'chart-quaternary': 'var(--color-chart-quaternary)',
        'chart-quinary': 'var(--color-chart-quinary)',
        
        // Product highlights
        'product-own': {
          DEFAULT: 'var(--color-product-own)',
          light: 'var(--color-product-own-light)',
        },
        'product-competitor': {
          DEFAULT: 'var(--color-product-competitor)',
          light: 'var(--color-product-competitor-light)',
        },
        
        // Apple-inspired gray scale using CSS variables
        'apple-gray': {
          50: 'var(--color-gray-50)',
          100: 'var(--color-gray-100)',
          200: 'var(--color-gray-200)',
          300: 'var(--color-gray-300)',
          400: 'var(--color-gray-400)',
          500: 'var(--color-gray-500)',
          600: 'var(--color-gray-600)',
          700: 'var(--color-gray-700)',
          800: 'var(--color-gray-800)',
          900: 'var(--color-gray-900)',
        },
        
        // Keep apple-blue for backward compatibility, but map to primary
        'apple-blue': {
          50: 'var(--color-primary-light)',
          100: '#BBDEFB',
          200: '#90CAF9',
          300: '#64B5F6',
          400: '#42A5F5',
          500: 'var(--color-primary)',
          600: 'var(--color-primary-hover)',
          700: '#1565C0',
          800: '#0D47A1',
          900: 'var(--color-primary-dark)',
        },
        
        // Highlight colors
        'highlight-product': 'var(--color-highlight-product)',
        'highlight-competitor': 'var(--color-highlight-competitor)',
        'highlight-email': 'var(--color-highlight-email)',
        'highlight-link': 'var(--color-highlight-link)',
        
        // Additional semantic colors for components
        purple: {
          50: '#f5f3ff',
          100: '#ede9fe',
          200: '#ddd6fe',
          300: '#c4b5fd',
          400: '#a78bfa',
          500: '#8b5cf6',
          600: '#7c3aed',
          700: '#6d28d9',
          800: '#5b21b6',
          900: '#4c1d95',
        },
        orange: {
          50: '#fff7ed',
          100: '#ffedd5',
          200: '#fed7aa',
          300: '#fdba74',
          400: '#fb923c',
          500: '#f97316',
          600: '#ea580c',
          700: '#c2410c',
          800: '#9a3412',
          900: '#7c2d12',
        },
      },
      fontFamily: {
        sans: 'var(--font-sans)',
        mono: 'var(--font-mono)',
      },
      fontSize: {
        tiny: 'var(--font-size-tiny)',
        mini: 'var(--font-size-mini)',
        xs: 'var(--font-size-xs)',
        sm: 'var(--font-size-sm)',
        base: 'var(--font-size-base)',
        lg: 'var(--font-size-lg)',
        xl: 'var(--font-size-xl)',
        '2xl': 'var(--font-size-2xl)',
        '3xl': 'var(--font-size-3xl)',
        '4xl': 'var(--font-size-4xl)',
        '5xl': 'var(--font-size-5xl)',
        '6xl': 'var(--font-size-6xl)',
      },
      spacing: {
        '18': '4.5rem',
        '88': '22rem',
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        '2xl': 'var(--radius-2xl)',
        '3xl': 'var(--radius-3xl)',
        full: 'var(--radius-full)',
      },
      boxShadow: {
        xs: 'var(--shadow-xs)',
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
        xl: 'var(--shadow-xl)',
        '2xl': 'var(--shadow-2xl)',
        inner: 'var(--shadow-inner)',
        apple: 'var(--shadow-apple)',
        'apple-lg': 'var(--shadow-apple-lg)',
      },
      transitionDuration: {
        fast: 'var(--transition-fast)',
        base: 'var(--transition-base)',
        slow: 'var(--transition-slow)',
        slower: 'var(--transition-slower)',
      },
      zIndex: {
        dropdown: 'var(--z-dropdown)',
        sticky: 'var(--z-sticky)',
        fixed: 'var(--z-fixed)',
        'modal-backdrop': 'var(--z-modal-backdrop)',
        modal: 'var(--z-modal)',
        popover: 'var(--z-popover)',
        tooltip: 'var(--z-tooltip)',
        notification: 'var(--z-notification)',
        max: 'var(--z-max)',
      },
    },
  },
  plugins: [],
}
