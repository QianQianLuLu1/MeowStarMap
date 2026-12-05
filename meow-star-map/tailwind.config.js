/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/**/*.{ts,tsx,html}', './plugins-builtin/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--bg-primary)',
        surface: {
          DEFAULT: 'var(--bg-secondary)',
          strong: 'var(--bg-tertiary)'
        },
        ink: {
          DEFAULT: 'var(--text-primary)',
          2: 'var(--text-secondary)',
          3: 'var(--text-tertiary)'
        },
        accent: {
          DEFAULT: 'var(--accent)',
          light: 'var(--accent-light)',
          deep: 'var(--accent-deep)',
          soft: 'var(--accent-soft)'
        },
        line: 'var(--divider)',
        hover: {
          DEFAULT: 'var(--hover-bg)',
          strong: 'var(--hover-bg-strong)'
        },
        danger: 'var(--danger)',
        success: 'var(--success)',
        warning: 'var(--warning)',
        favorite: 'var(--favorite)'
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        pill: 'var(--radius-pill)'
      },
      boxShadow: {
        xs: 'var(--shadow-xs)',
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
        xl: 'var(--shadow-xl)'
      },
      transitionDuration: {
        fast: '150ms',
        normal: '250ms',
        slow: '350ms'
      }
    }
  },
  plugins: []
}
