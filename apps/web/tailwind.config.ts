import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#F0FDF4',
          100: '#DCFCE7',
          200: '#BBF7D0',
          300: '#86EFAC',
          400: '#4ADE80',
          500: '#22C55E',
          600: '#16A34A',
          700: '#15803D',
          800: '#166534',
          900: '#14532D',
        },
        ink: {
          900: '#0B1210',
          700: '#334155',
          500: '#64748B',
          400: '#94A3B8',
          300: '#CBD5E1',
        },
        /** Brand mint sampled from the logo's upper gradient. */
        mint: '#6ECF9A',
        /** Teal from the logo's lower gradient — used for the science/tech accent. */
        teal: {
          50: '#EFF8FB',
          100: '#D8F0F4',
          300: '#7FC0D4',
          500: '#4493B2',
          700: '#2E6B85',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          '"Noto Sans SC"',
          'sans-serif',
        ],
      },
      backgroundImage: {
        'brand-gradient': 'linear-gradient(135deg, #6ECF9A 0%, #4493B2 100%)',
        'brand-gradient-soft': 'linear-gradient(160deg, #F2FBF5 0%, #EFF8FB 55%, #FFFFFF 100%)',
      },
      boxShadow: {
        card: '0 1px 2px rgba(16,24,40,0.04), 0 8px 24px -12px rgba(16,24,40,0.10)',
        lift: '0 2px 4px rgba(16,24,40,0.04), 0 16px 40px -16px rgba(16,24,40,0.16)',
        phone: '0 24px 60px -20px rgba(15,23,42,0.28), 0 8px 20px -10px rgba(15,23,42,0.14)',
      },
      borderRadius: {
        '4xl': '2rem',
      },
      animation: {
        'fade-up': 'fadeUp 0.7s cubic-bezier(0.16,1,0.3,1) forwards',
        float: 'float 7s ease-in-out infinite',
      },
      keyframes: {
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(18px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        float: {
          '0%,100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-10px)' },
        },
      },
    },
  },
  plugins: [],
};

export default config;
