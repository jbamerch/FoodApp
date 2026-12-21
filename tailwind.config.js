/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./views/**/*.ejs', './public/js/**/*.js'],
  theme: {
    extend: {
      fontFamily: {
        rubik: ["'Rubik'", 'sans-serif'],
        public: ["'Public Sans'", 'sans-serif'],
      },
      colors: {
        primary: '#FF006B',
        'primary-dark': '#D9005B',
        'primary-light': '#FFE6F0',
        heading: '#1F1F39',
        paragraph: '#6E7191',
        placeholder: '#A0A3BD',
        canvas: '#F7F7FC',
        borderline: '#EFF0F6',
        // Legacy aliases kept for compatibility while pages transition
        brand: {
          navy: '#F7F7FC',
          surface: '#FFFFFF',
          card: '#F7F7FC',
          gold: '#FF006B',
          'gold-dark': '#D9005B',
          ink: '#1F1F39',
          muted: '#6E7191',
        },
      },
      boxShadow: {
        fk: '0px 6px 32px 0px rgba(0, 0, 0, 0.04)',
        'fk-card': '0px 4px 16px rgba(23, 31, 70, 0.06)',
        'fk-sidebar': '0px 4px 20px rgba(23, 31, 70, 0.06)',
        'fk-btn': '0px 6px 20px rgba(255, 0, 107, 0.25)',
      },
    },
  },
  plugins: [],
};
