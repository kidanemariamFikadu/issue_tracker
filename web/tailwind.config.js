/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: 'var(--primary)',
        'primary-hover': 'var(--primary-hover)',
        'primary-fg': 'var(--primary-fg)',
        secondary: 'var(--secondary)',
        'secondary-soft': 'var(--secondary-soft)',
      },
    },
  },
  plugins: [],
};
