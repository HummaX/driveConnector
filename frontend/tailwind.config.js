/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./spa.html",
    "./src/**/*.{ts,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        neutral: {
          850: '#1f1f23',
          925: '#121215',
          950: '#09090b',
        }
      }
    },
  },
  plugins: [],
}
