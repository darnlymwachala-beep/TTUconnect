import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ShieldCheck, Lock, Sparkles, ArrowRight, Camera, X, RotateCcw } from 'lucide-react';
import { auth, googleAuthProvider, isFirebaseClientConfigured } from '../lib/firebase';
import { apiRequest, setMemoryAuthToken } from '../lib/api';
import {
  UploadedPhotoSlot,
  isSupportedImageFile,
  uploadImageWithProgress,
} from '../lib/imageUpload';
import { PWAInstallButton } from './PWAInstallButton';
import { TtuHeartLogo } from './LaunchScreen';

interface AuthSuccessPayload {
  token: string;
  user: any;
  profile: any;
  verification: any;
  isAdmin: boolean;
  adminRole: string | null;
}

interface LandingAuthViewProps {
  onAuthenticated: (payload: AuthSuccessPayload) => void;
  onOpenAdminPortal: () => void;
}

const TTU_SCHOOLS = [
  'School of Science & Informatics',
  'School of Mines & Engineering',
  'School of Business & Economics',
  'School of Agriculture & Earth Sciences',
  'School of Education',
];

const CONNECTION_OPTIONS = [
  'Dating',
  'Campus Friends',
  'Study Partner',
  'Activity Buddy',
];

const INTEREST_OPTIONS = [
  'Coding',
  'Hiking',
  'Football',
  'Music',
  'Photography',
  'Reading',
  'Coffee',
  'Chess',
  'Debate',
  'Volunteering',
  'Agribusiness',
  'Road Trips',
];

const GENDER_OPTIONS = ['Woman', 'Man', 'Non-binary'];

export function LandingAuthView({
  onAuthenticated,
  onOpenAdminPortal,
}: LandingAuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'google_onboarding'>('login');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Registration & Google onboarding state
  const [pendingGoogleIdToken, setPendingGoogleIdToken] = useState<string | null>(null);
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [university, setUniversity] = useState('Taita Taveta University');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState('Woman');
  const [location, setLocation] = useState('Voi Campus, Taita Taveta');
  const [displayName, setDisplayName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [institutionalEmail, setInstitutionalEmail] = useState('');
  const [schoolOrFaculty, setSchoolOrFaculty] = useState(TTU_SCHOOLS[0]);
  const [course, setCourse] = useState('');
  const [yearOfStudy, setYearOfStudy] = useState('2');
  const [bio, setBio] = useState('');
  const [photoSlots, setPhotoSlots] = useState<UploadedPhotoSlot[]>([]);
  const photos = photoSlots
    .filter((s) => s.status === 'uploaded' && s.url)
    .map((s) => s.url);
  const [interests, setInterests] = useState<string[]>(['Hiking', 'Music']);
  const [preferredConnections, setPreferredConnections] = useState<string[]>(['Dating', 'Campus Friends']);
  const [acceptPrivacyAndTerms, setAcceptPrivacyAndTerms] = useState(false);

  // Forgot password state
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const toggleItem = (list: string[], setList: (v: string[]) => void, item: string, max: number) => {
    if (list.includes(item)) {
      if (list.length > 1) setList(list.filter((x) => x !== item));
    } else if (list.length < max) {
      setList([...list, item]);
    }
  };

  async function uploadRegistrationSlot(slotId: string, file: File) {
    setError(null);
    try {
      const res = await uploadImageWithProgress({
        file,
        endpoint: '/api/media/upload-registration',
        purpose: 'profile_photo',
        onProgress: (pct) => {
          setPhotoSlots((prev) =>
            prev.map((s) =>
              s.id === slotId
                ? {
                    ...s,
                    status: pct < 30 ? 'compressing' : 'uploading',
                    progress: pct,
                    error: undefined,
                  }
                : s
            )
          );
        },
      });

      setPhotoSlots((prev) =>
        prev.map((s) =>
          s.id === slotId
            ? {
                ...s,
                url: res.url,
                previewUrl: res.url,
                status: 'uploaded',
                progress: 100,
                error: undefined,
              }
            : s
        )
      );
      setInfoMessage('Photograph uploaded successfully and ready to save.');
    } catch (err: any) {
      const msg = err?.message || 'Photograph upload failed. Tap Retry.';
      setPhotoSlots((prev) =>
        prev.map((s) =>
          s.id === slotId ? { ...s, status: 'error', progress: 0, error: msg } : s
        )
      );
      setError(msg);
    }
  }

  function handlePhotoUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    setInfoMessage(null);
    const remainingSlots = 5 - photoSlots.length;
    const selected = Array.from(files).slice(0, remainingSlots);
    for (const file of selected) {
      if (!isSupportedImageFile(file)) {
        setError('Only JPG, JPEG, PNG, or WEBP photographs are allowed.');
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      const slotId = `reg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setPhotoSlots((prev) =>
        prev.length < 5
          ? [
              ...prev,
              {
                id: slotId,
                url: '',
                previewUrl,
                status: 'compressing',
                progress: 5,
                file,
              },
            ]
          : prev
      );
      void uploadRegistrationSlot(slotId, file);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await apiRequest<AuthSuccessPayload>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      setMemoryAuthToken(res.token);
      onAuthenticated(res);
    } catch (err: any) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    if (!isFirebaseClientConfigured || !auth || !googleAuthProvider) {
      setError('Google Sign-In is not configured on this deployment. Please sign in with email and password.');
      return;
    }
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const res = await apiRequest<any>('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });

      if (res.needsOnboarding) {
        setPendingGoogleIdToken(idToken);
        setRegEmail(res.email || '');
        setFullName(res.suggestedName || '');
        setDisplayName(res.suggestedName || '');
        setMode('google_onboarding');
        setInfoMessage('Complete all required TTU details and add at least one photograph for automatic account approval.');
      } else {
        setMemoryAuthToken(res.token);
        onAuthenticated(res);
      }
    } catch (err: any) {
      setError(err.message || 'Google sign-in could not be completed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRegisterOrOnboarding(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    if (photoSlots.some((s) => s.status === 'compressing' || s.status === 'uploading')) {
      setError('Please wait for your profile photograph upload to finish.');
      return;
    }
    if (photoSlots.some((s) => s.status === 'error')) {
      setError('One of your photographs failed to upload. Tap Retry or remove it first.');
      return;
    }
    if (!acceptPrivacyAndTerms) {
      setError('Please accept the TTU Connect Privacy Notice and Terms of Service.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'google_onboarding' && pendingGoogleIdToken) {
        const res = await apiRequest<AuthSuccessPayload>('/api/auth/google', {
          method: 'POST',
          body: JSON.stringify({
            idToken: pendingGoogleIdToken,
            onboarding: {
              fullName,
              university,
              dateOfBirth,
              gender,
              location,
              displayName: displayName || fullName,
              registrationNumber,
              institutionalEmail,
              schoolOrFaculty,
              course,
              yearOfStudy: Number(yearOfStudy),
              bio,
              photos,
              interests,
              preferredConnections,
              acceptPrivacyAndTerms: true,
            },
          }),
        });
        setMemoryAuthToken(res.token);
        onAuthenticated(res);
      } else {
        const res = await apiRequest<AuthSuccessPayload>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email: regEmail,
            password: regPassword,
            fullName,
            university,
            dateOfBirth,
            gender,
            location,
            displayName: displayName || fullName,
            registrationNumber,
            institutionalEmail,
            schoolOrFaculty,
            course,
            yearOfStudy: Number(yearOfStudy),
            bio,
            photos,
            interests,
            preferredConnections,
            acceptPrivacyAndTerms: true,
          }),
        });
        setMemoryAuthToken(res.token);
        onAuthenticated(res);
      }
    } catch (err: any) {
      setError(err.message || 'Registration failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string; previewResetToken?: string | null }>(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({ email: forgotEmail }),
        }
      );
      setInfoMessage(res.message);
      if (res.previewResetToken) {
        setResetToken(res.previewResetToken);
      }
    } catch (err: any) {
      setError(err.message || 'Unable to request password recovery.');
    } finally {
      setLoading(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, newPassword }),
      });
      setInfoMessage(res.message);
      setMode('login');
    } catch (err: any) {
      setError(err.message || 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-white text-[#1C1014] flex flex-col">
      <header className="border-b border-[#F1DCE2] bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-xl font-bold tracking-tight text-[#7A1230] whitespace-nowrap shrink-0 inline-flex items-center gap-2"
          >
            <TtuHeartLogo className="w-7 h-7 shrink-0" />
            <span>TTU Connect</span>
          </a>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#5C474E]">
            <a href="#community" className="hover:text-[#7A1230] transition-colors whitespace-nowrap shrink-0">
              Community
            </a>
            <a href="#pricing" className="hover:text-[#7A1230] transition-colors whitespace-nowrap shrink-0">
              Messaging Model
            </a>
            <a href="#safety" className="hover:text-[#7A1230] transition-colors whitespace-nowrap shrink-0">
              Safety &amp; Privacy
            </a>
          </nav>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'register' ? 'login' : 'register');
                setError(null);
              }}
              className="px-4 py-2 min-h-[40px] rounded-xl text-sm font-semibold bg-[#7A1230] text-white hover:bg-[#5E0D24] transition-colors whitespace-nowrap shrink-0"
            >
              {mode === 'register' ? 'Sign In' : 'Join TTU Connect'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 lg:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          {/* Editorial Campus Showcase */}
          <section className="lg:col-span-5 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <p className="text-xs font-medium text-[#7A1230] tracking-wide">
                Taita Taveta University · Adults 18+ · Meet. Connect. Discover.
              </p>
              <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-[#1C1014] leading-[1.1] [text-wrap:balance]">
                Authentic campus connections built for TTU students.
              </h1>
              <p className="text-base text-[#5C474E] leading-relaxed max-w-xl">
                Complete your student profile with at least one photograph for automatic instant approval, discover verified peers around Voi campus, and enjoy 5 free messages per conversation.
              </p>
            </div>

            <div className="relative rounded-3xl overflow-hidden border border-[#F2DCE3] bg-[#FFF7F9] flex-1 min-h-[260px] lg:min-h-[360px]">
              <img
                src="/src/assets/images/hero_ttu_campus_1796273446310.jpg"
                alt="Taita Taveta University students walking and connecting on campus"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#1C1014]/80 via-[#1C1014]/25 to-transparent" />
              <div className="absolute bottom-0 left-0 right-0 p-5 sm:p-6 text-white space-y-2">
                <p className="text-xs font-medium text-[#FBCFE8]">
                  Campus Stories · Discover · Voice &amp; Video Calls
                </p>
                <p className="text-sm font-semibold">Verified TTU Student Community</p>
                <p className="text-xs text-white/85">
                  Phone numbers, private emails, and precise GPS locations are never shown publicly.
                </p>
              </div>
            </div>

            <div className="rounded-3xl overflow-hidden border border-[#F2DCE3] bg-[#FFF7F9] flex items-center gap-3 p-3">
              <img
                src="/src/assets/images/ttu_campus_coffee_connect_1796286179710.jpg"
                alt="TTU students meeting for coffee and conversation"
                className="w-20 h-16 rounded-2xl object-cover shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#1C1014]">Meet. Connect. Discover.</p>
                <p className="text-[11px] text-[#5C474E] leading-snug mt-0.5">
                  Share campus stories, find matches, and talk live via peer-to-peer voice &amp; video calls.
                </p>
              </div>
            </div>

            <div id="pricing" className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#F2DCE3]">
              <div>
                <p className="text-sm font-semibold text-[#1C1014]">Auto-Approval</p>
                <p className="text-xs text-[#5C474E] mt-1">
                  Instant approval when all student fields &amp; 1+ photo are complete.
                </p>
              </div>
              <div>
                <p className="text-sm font-semibold text-[#1C1014] tabular-nums">5 Free Messages</p>
                <p className="text-xs text-[#5C474E] mt-1">
                  Each student starts with 5 free texts in every new match.
                </p>
              </div>
              <div>
                <p className="text-sm font-semibold text-[#1C1014] tabular-nums">KSh 20 M-Pesa Unlock</p>
                <p className="text-xs text-[#5C474E] mt-1">
                  After 5 free texts, each student pays KSh 20 to unlock unlimited chat.
                </p>
              </div>
            </div>
          </section>

          {/* Auth Card */}
          <section className="lg:col-span-7 bg-[#FFF7F9] border border-[#F2DCE3] rounded-3xl p-5 sm:p-8 flex flex-col justify-center">
            <div className="flex items-center gap-2 p-1 bg-white border border-[#F1DCE2] rounded-xl mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-[#7A1230] text-white'
                    : 'text-[#5C474E] hover:text-[#1C1014]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`flex-1 min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'register' || mode === 'google_onboarding'
                    ? 'bg-[#7A1230] text-white'
                    : 'text-[#5C474E] hover:text-[#1C1014]'
                }`}
              >
                Student Registration
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('forgot');
                  setError(null);
                }}
                className={`flex-1 min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'forgot'
                    ? 'bg-[#7A1230] text-white'
                    : 'text-[#5C474E] hover:text-[#1C1014]'
                }`}
              >
                Recovery
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]"
              >
                {error}
              </div>
            )}

            {infoMessage && (
              <div className="mb-4 rounded-xl border border-[#F3C6D6] bg-[#FCE7F3]/60 px-4 py-3 text-sm text-[#6B102E]">
                {infoMessage}
              </div>
            )}

            {mode === 'login' && (
              <div className="space-y-5">
                <div>
                  <h2 className="font-display text-2xl font-bold text-[#1C1014]">
                    Welcome back
                  </h2>
                  <p className="text-sm text-[#5C474E] mt-1">
                    Sign in to your TTU Connect student account.
                  </p>
                </div>

                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1.5">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="student@students.ttu.ac.ke"
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1.5">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[46px] rounded-xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    <span>{loading ? 'Signing in...' : 'Sign In'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                {isFirebaseClientConfigured && (
                  <>
                    <div className="relative flex items-center py-1">
                      <div className="flex-grow border-t border-[#F1DCE2]" />
                      <span className="px-3 text-xs text-[#8A737B]">or</span>
                      <div className="flex-grow border-t border-[#F1DCE2]" />
                    </div>

                    <button
                      type="button"
                      onClick={handleGoogleSignIn}
                      disabled={loading}
                      className="w-full min-h-[46px] rounded-xl bg-white border border-[#E7C9D2] hover:border-[#7A1230] text-[#1C1014] text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors"
                    >
                      <span>Continue with Google</span>
                    </button>
                  </>
                )}
              </div>
            )}

            {(mode === 'register' || mode === 'google_onboarding') && (
              <form onSubmit={handleRegisterOrOnboarding} className="space-y-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#1C1014]">
                    {mode === 'google_onboarding'
                      ? 'Complete Student Verification'
                      : 'Create TTU Student Account'}
                  </h2>
                  <p className="text-xs text-[#5C474E] mt-1">
                    Accounts with all mandatory fields and at least 1 profile photograph are automatically approved. Incomplete accounts stay pending until finished.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {mode === 'register' && (
                    <>
                      <div>
                        <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                          Email Address *
                        </label>
                        <input
                          type="email"
                          required
                          value={regEmail}
                          onChange={(e) => setRegEmail(e.target.value)}
                          placeholder="you@students.ttu.ac.ke"
                          className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                          Password (8+ chars) *
                        </label>
                        <input
                          type="password"
                          required
                          minLength={8}
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="Strong password"
                          className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Amara Muthoni"
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Display Name (Public) *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="e.g. Amara M."
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      University (TTU Exclusive) *
                    </label>
                    <input
                      type="text"
                      required
                      readOnly
                      value={university}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#FFF7F9] border border-[#E7C9D2] text-sm text-[#5C474E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      TTU Admission / Reg No. *
                    </label>
                    <input
                      type="text"
                      required
                      value={registrationNumber}
                      onChange={(e) => setRegistrationNumber(e.target.value)}
                      placeholder="TU01-SC211-0123/2023 or BE212-1797/2026"
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Date of Birth (18+ only) *
                    </label>
                    <input
                      type="date"
                      required
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Gender *
                    </label>
                    <select
                      value={gender}
                      onChange={(e) => setGender(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    >
                      {GENDER_OPTIONS.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      School / Faculty *
                    </label>
                    <select
                      value={schoolOrFaculty}
                      onChange={(e) => setSchoolOrFaculty(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    >
                      {TTU_SCHOOLS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Course / Programme *
                    </label>
                    <input
                      type="text"
                      required
                      value={course}
                      onChange={(e) => setCourse(e.target.value)}
                      placeholder="e.g. BSc. Computer Science"
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Year of Study *
                    </label>
                    <select
                      value={yearOfStudy}
                      onChange={(e) => setYearOfStudy(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    >
                      <option value="1">Year 1</option>
                      <option value="2">Year 2</option>
                      <option value="3">Year 3</option>
                      <option value="4">Year 4</option>
                      <option value="5">Year 5</option>
                      <option value="6">Postgraduate</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Campus / General Area *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="e.g. Voi Campus, Taita Taveta"
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                    Profile Description (min 10 chars for instant approval)
                  </label>
                  <textarea
                    rows={2}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Share your campus vibe, hobbies, and what connections you are looking for..."
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                  />
                </div>

                {/* Profile Photographs Upload (1-5 photos) */}
                <div className="rounded-xl border border-[#F1DCE2] bg-white p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#1C1014]">
                      Profile Photographs (1–5 photos · JPG/PNG/WEBP)
                    </span>
                    <span className="text-xs text-[#7A1230] font-mono tabular-nums">
                      {photoSlots.length}/5
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {photoSlots.map((slot, idx) => (
                      <div
                        key={slot.id}
                        className="relative w-20 h-20 rounded-xl overflow-hidden border border-[#E7C9D2] bg-[#FFF9FA]"
                      >
                        <img
                          src={slot.previewUrl || slot.url}
                          alt={`Upload ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        {(slot.status === 'compressing' || slot.status === 'uploading') && (
                          <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center p-1 text-white text-[10px] font-semibold">
                            <span>{slot.progress}%</span>
                            <div className="w-full h-1 mt-1 bg-white/30 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#FBCFE8]"
                                style={{ width: `${slot.progress}%` }}
                              />
                            </div>
                          </div>
                        )}
                        {slot.status === 'error' && slot.file && (
                          <button
                            type="button"
                            onClick={() => uploadRegistrationSlot(slot.id, slot.file!)}
                            className="absolute inset-0 bg-black/75 text-white text-[10px] font-bold flex flex-col items-center justify-center gap-0.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Retry</span>
                          </button>
                        )}
                        {slot.status === 'uploaded' && (
                          <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-[#16A34A] text-white text-[9px] font-bold">
                            Saved
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setPhotoSlots((p) => p.filter((s) => s.id !== slot.id))}
                          className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/75 text-white flex items-center justify-center"
                          aria-label="Remove photograph"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    {photoSlots.length < 5 && (
                      <label className="min-h-[44px] px-3.5 py-2 rounded-xl border border-dashed border-[#7A1230]/50 bg-[#FFF9FA] hover:bg-[#FCE7F3]/50 text-xs font-semibold text-[#7A1230] inline-flex items-center gap-1.5 cursor-pointer">
                        <Camera className="w-4 h-4" />
                        <span>{photoSlots.length === 0 ? 'Add Main Photo' : 'Add Photo'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/jpg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            handlePhotoUpload(e.target.files);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    )}
                  </div>
                  {photoSlots.length === 0 && (
                    <p className="text-[11px] text-[#8A737B]">
                      Large Android photos are compressed automatically. Uploading at least 1 photograph now enables instant automatic approval.
                    </p>
                  )}
                </div>

                <div>
                  <span className="block text-xs font-semibold text-[#5C474E] mb-1.5">
                    Preferred Connections (choose 1–4)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {CONNECTION_OPTIONS.map((opt) => {
                      const active = preferredConnections.includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            toggleItem(preferredConnections, setPreferredConnections, opt, 4)
                          }
                          className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                            active
                              ? 'bg-[#7A1230] text-white border-[#7A1230]'
                              : 'bg-white text-[#5C474E] border-[#E7C9D2] hover:border-[#7A1230]'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-semibold text-[#5C474E] mb-1.5">
                    Hobbies &amp; Interests (choose 1–6)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {INTEREST_OPTIONS.map((item) => {
                      const active = interests.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => toggleItem(interests, setInterests, item, 6)}
                          className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                            active
                              ? 'bg-[#FCE7F3] text-[#7A1230] border-[#7A1230]'
                              : 'bg-white text-[#5C474E] border-[#E7C9D2] hover:border-[#7A1230]'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-[#5C474E] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={acceptPrivacyAndTerms}
                    onChange={(e) => setAcceptPrivacyAndTerms(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#7A1230]"
                  />
                  <span>
                    I confirm I am an adult aged 18+ affiliated with Taita Taveta University and consent to TTU Connect&apos;s Privacy Notice &amp; Data Minimization policy.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[46px] rounded-xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-sm font-semibold transition-colors disabled:opacity-60"
                >
                  {loading ? 'Submitting registration...' : 'Complete Registration'}
                </button>
              </form>
            )}

            {mode === 'forgot' && (
              <div className="space-y-5">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#1C1014]">
                    Password Recovery
                  </h2>
                  <p className="text-xs text-[#5C474E] mt-1">
                    Request a single-use recovery token and set a new password.
                  </p>
                </div>

                <form onSubmit={handleForgotPassword} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Registered Email
                    </label>
                    <input
                      type="email"
                      required
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="you@students.ttu.ac.ke"
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[44px] rounded-xl bg-white border border-[#7A1230] text-[#7A1230] hover:bg-[#FCE7F3]/50 text-sm font-semibold transition-colors"
                  >
                    Generate Recovery Token
                  </button>
                </form>

                <form onSubmit={handleResetPassword} className="space-y-3 pt-3 border-t border-[#F1DCE2]">
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Recovery Token
                    </label>
                    <input
                      type="text"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder="Paste recovery token"
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-xs font-mono focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      New Password (min 8 chars)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Enter new password"
                      className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[44px] rounded-xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-sm font-semibold transition-colors"
                  >
                    Reset Password
                  </button>
                </form>
              </div>
            )}
          </section>
        </div>

        {/* Community & Safety Pillars */}
        <section id="community" className="mt-12 pt-8 border-t border-[#F1DCE2] grid grid-cols-1 md:grid-cols-3 gap-6">
          <div id="safety" className="space-y-2">
            <div className="w-9 h-9 rounded-xl bg-[#FCE7F3] text-[#7A1230] flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h3 className="font-display text-lg font-semibold">Adults 18+ &amp; Automatic Approval</h3>
            <p className="text-sm text-[#5C474E]">
              Every student confirms 18+ adulthood and TTU details. Accounts with complete profile info and at least one photograph are approved automatically.
            </p>
          </div>
          <div className="space-y-2">
            <div className="w-9 h-9 rounded-xl bg-[#FCE7F3] text-[#7A1230] flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <h3 className="font-display text-lg font-semibold">Data Minimization</h3>
            <p className="text-sm text-[#5C474E]">
              Phone numbers, private emails, and exact coordinates are never published on student profiles. Blocking and moderation reporting remain free at all times.
            </p>
          </div>
          <div className="space-y-2">
            <div className="w-9 h-9 rounded-xl bg-[#FCE7F3] text-[#7A1230] flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <h3 className="font-display text-lg font-semibold">Simple KSh 20 Unlock</h3>
            <p className="text-sm text-[#5C474E]">
              Each student gets 5 free messages per conversation. Once you use your 5 free texts, payment details appear so you can pay KSh 20 via KCB M-Pesa to unlock unlimited chat.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#F1DCE2] bg-[#FFF9FA] py-5">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#8A737B]">
          <span>TTU Connect · Taita Taveta University Student Community · Meet. Connect. Discover.</span>
          <button
            type="button"
            onClick={onOpenAdminPortal}
            className="text-[#5C474E] hover:text-[#7A1230] font-medium underline"
          >
            Administrator Portal
          </button>
        </div>
      </footer>
    </div>
  );
}
