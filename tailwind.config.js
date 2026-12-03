/** @type {import('tailwindcss').Config} */
// Tailwind is used only by the screens brought over from CMMS 2 (src/cmms).
// Every utility is limited to what sits inside `.wk` (the frame of those
// screens), and Tailwind's page-wide reset is off, so the rest of MANTAP
// (styles.css) is not touched.
export default {
  content: ['./src/cmms/**/*.{js,jsx}'],
  important: '.wk',
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: 'rgb(var(--brand) / <alpha-value>)',
          dark: 'rgb(var(--brand-dark) / <alpha-value>)',
          light: 'rgb(var(--brand-light) / <alpha-value>)'
        }
      },
      fontFamily: {
        sans: ["'Plus Jakarta Sans'", 'system-ui', '-apple-system', "'Segoe UI'", 'Roboto', 'sans-serif'],
        display: ["'Sora'", "'Plus Jakarta Sans'", 'system-ui', 'sans-serif']
      }
    }
  },
  plugins: []
}
