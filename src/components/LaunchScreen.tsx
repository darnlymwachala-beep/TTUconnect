import { motion } from 'motion/react';
import { RefreshCw, AlertCircle } from 'lucide-react';

interface TtuHeartLogoProps {
  className?: string;
}

/**
 * Official TTU Connect emblem: crisp overlapping blue and pink hearts.
 */
export function TtuHeartLogo({ className = 'w-24 h-24' }: TtuHeartLogoProps) {
  return (
    <svg
      viewBox="0 0 120 110"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ttuBlueHeart" x1="12" y1="12" x2="72" y2="88" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#1D4ED8" />
        </linearGradient>
        <linearGradient id="ttuPinkHeart" x1="48" y1="18" x2="108" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F472B6" />
          <stop offset="100%" stopColor="#DB2777" />
        </linearGradient>
      </defs>

      {/* Left Blue Heart */}
      <path
        d="M46 89C44.5 89 43 88.4 41.8 87.3C24.4 71.7 12 59.8 12 41.8C12 28.4 22.3 18 35.4 18C42.9 18 49.7 21.7 54 27.6C58.3 21.7 65.1 18 72.6 18C85.7 18 96 28.4 96 41.8C96 59.8 83.6 71.7 66.2 87.3C65 88.4 63.5 89 62 89H46Z"
        transform="translate(-10 -2)"
        fill="url(#ttuBlueHeart)"
      />

      {/* Clean white separation halo on overlap + Right Pink Heart */}
      <path
        d="M46 89C44.5 89 43 88.4 41.8 87.3C24.4 71.7 12 59.8 12 41.8C12 28.4 22.3 18 35.4 18C42.9 18 49.7 21.7 54 27.6C58.3 21.7 65.1 18 72.6 18C85.7 18 96 28.4 96 41.8C96 59.8 83.6 71.7 66.2 87.3C65 88.4 63.5 89 62 89H46Z"
        transform="translate(14 8)"
        fill="url(#ttuPinkHeart)"
        stroke="#FFFFFF"
        strokeWidth="4.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface LaunchScreenProps {
  error?: string | null;
  onRetry?: () => void;
}

export function LaunchScreen({ error, onRetry }: LaunchScreenProps) {
  return (
    <div
      className="min-h-screen bg-white flex flex-col items-center justify-center px-6 py-10 select-none"
      role="status"
      aria-live="polite"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
        className="flex flex-col items-center text-center"
      >
        <motion.div
          animate={error ? { scale: 1 } : { scale: [1, 1.04, 1] }}
          transition={
            error
              ? undefined
              : { duration: 1.8, repeat: Infinity, ease: 'easeInOut' }
          }
          className="flex items-center justify-center"
        >
          <TtuHeartLogo className="w-28 h-28 sm:w-32 sm:h-32" />
        </motion.div>

        <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-[0.14em] text-[#1C1014] mt-5">
          TTU CONNECT
        </h1>

        {!error ? (
          <div className="mt-6 w-36 h-1.5 rounded-full bg-[#F2DCE3] overflow-hidden">
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: '100%' }}
              transition={{ duration: 1.15, repeat: Infinity, ease: 'easeInOut' }}
              className="h-full w-1/2 rounded-full bg-gradient-to-r from-[#2563EB] to-[#EC4899]"
            />
          </div>
        ) : (
          <div className="mt-6 max-w-xs w-full rounded-2xl border border-[#F2DCE3] bg-[#FFF7F9] p-4 space-y-3">
            <div className="flex items-start gap-2 text-left text-xs text-[#991B1B]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
              <span>{error}</span>
            </div>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="w-full min-h-[44px] rounded-xl bg-[#7A1230] hover:bg-[#5B0C23] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}
      </motion.div>
    </div>
  );
}
