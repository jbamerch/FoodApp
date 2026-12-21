/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./views/**/*.ejs', './public/js/**/*.js'],
  theme: {
    extend: {
      colors: {
        brand: {
          navy: '#001429',
          surface: '#0b2136',
          card: '#172b41',
          gold: '#e9c349',
          'gold-dark': '#af8d11',
          ink: '#d1e4ff',
          muted: '#c4c6cd',
        },
      },
    },
  },
  plugins: [],
};
