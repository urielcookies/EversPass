// Photo lab palette: print paper, lab green, marigold and brick.
const paper = {
  50: '#f5f6f1', 100: '#eceee6', 200: '#dcdfd4', 300: '#c3c8b9', 400: '#9ca394', 500: '#6a7163',
  600: '#535a4d', 700: '#41473d', 800: '#2a2f28', 900: '#1c201b', 950: '#131613',
};
const lab = {
  50: '#edf4ee', 100: '#d9e8dc', 200: '#b7d2be', 300: '#9cc4a8', 400: '#82b391', 500: '#3f7d57',
  600: '#2f6a48', 700: '#255539', 800: '#1f442f', 900: '#1a3626', 950: '#0f2117',
};
const marigold = {
  50: '#fbf5e6', 100: '#f6e9c8', 200: '#edd596', 300: '#e3bf66', 400: '#d9a93f', 500: '#c08a22',
  600: '#8f6312', 700: '#744f0f', 800: '#5c3f10', 900: '#43300f', 950: '#271b07',
};
const brick = {
  50: '#fbf1ee', 100: '#f6e1db', 200: '#ecc3b9', 300: '#e2a193', 400: '#dc8272', 500: '#c24a3a',
  600: '#a83b2d', 700: '#8a3025', 800: '#6d281f', 900: '#4b1d17', 950: '#2b100c',
};

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    './src/**/*.{astro,html,js,jsx,ts,tsx}'
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Archivo', 'Helvetica Neue', 'Arial', 'sans-serif']
      },
      boxShadow: {
        lg: '0 1px 2px rgb(19 22 19 / 0.08), 0 4px 12px rgb(19 22 19 / 0.06)',
        xl: '0 1px 2px rgb(19 22 19 / 0.08), 0 8px 20px rgb(19 22 19 / 0.08)',
        '2xl': '0 2px 4px rgb(19 22 19 / 0.1), 0 14px 32px rgb(19 22 19 / 0.12)'
      },
      borderRadius: {
        '3xl': '0.625rem',
        '2xl': '0.5rem',
        xl: '0.375rem',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)'
      },
      colors: {
        white: '#fcfcf8',
        slate: paper,
        gray: paper,
        sky: lab,
        blue: lab,
        emerald: lab,
        green: lab,
        amber: marigold,
        yellow: marigold,
        orange: marigold,
        red: brick,
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))'
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))'
        },
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))'
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))'
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))'
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))'
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))'
        },
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        chart: {
          '1': 'hsl(var(--chart-1))',
          '2': 'hsl(var(--chart-2))',
          '3': 'hsl(var(--chart-3))',
          '4': 'hsl(var(--chart-4))',
          '5': 'hsl(var(--chart-5))'
        }
      }
    }
  },
  // Touch screens keep a button's hover color after a tap, until someone taps somewhere else
  future: { hoverOnlyWhenSupported: true },
  plugins: [require("tailwindcss-animate")],
};
