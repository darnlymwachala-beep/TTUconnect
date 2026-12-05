import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Heart,
  X,
  ShieldAlert,
  Ban,
  MessageCircle,
  SlidersHorizontal,
  Info,
  RotateCcw,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { StudentProfile } from '../types/ttu';
import { Avatar } from './Avatar';
import { StudentProfileModal } from './StudentProfileModal';

interface DiscoverViewProps {
  verificationStatus: 'pending' | 'verified' | 'rejected';
  onMatchCreated: (conversationId: number) => void;
  onOpenProfile?: () => void;
}

const PREF_FILTERS = ['All', 'Dating', 'Campus Friends', 'Study Partner', 'Activity Buddy'];
const INTEREST_FILTERS = ['All', 'Coding', 'Hiking', 'Football', 'Photography', 'Music', 'Coffee', 'Chess'];

export function DiscoverView({
  verificationStatus,
  onMatchCreated,
  onOpenProfile,
}: DiscoverViewProps) {
  const [profiles, setProfiles] = useState<StudentProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [prefFilter, setPrefFilter] = useState('All');
  const [interestFilter, setInterestFilter] = useState('All');
  const [showFilters, setShowFilters] = useState(false);
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [responding, setResponding] = useState(false);
  const [swipeDir, setSwipeDir] = useState<'left' | 'right' | null>(null);
  const [discoveryDisabled, setDiscoveryDisabled] = useState(false);

  const [inspectedProfile, setInspectedProfile] = useState<StudentProfile | null>(null);
  const [matchBanner, setMatchBanner] = useState<{
    partnerDisplayName: string;
    conversationId: number;
  } | null>(null);

  const [reportTarget, setReportTarget] = useState<StudentProfile | null>(null);
  const [reportReason, setReportReason] = useState('Inappropriate content');
  const [reportDetails, setReportDetails] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);
  const [blockingUserId, setBlockingUserId] = useState<number | null>(null);
  const [hasMoreProfiles, setHasMoreProfiles] = useState(false);
  const [totalAvailableCount, setTotalAvailableCount] = useState(0);
  const [fetchingMore, setFetchingMore] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  async function loadFeed(append = false) {
    if (verificationStatus !== 'verified') {
      setLoading(false);
      return;
    }
    if (append) {
      if (fetchingMore) return;
      setFetchingMore(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const qs = new URLSearchParams();
      qs.set('limit', '25');
      qs.set('offset', '0');
      if (prefFilter !== 'All') qs.set('preference', prefFilter);
      if (interestFilter !== 'All') qs.set('interest', interestFilter);
      const res = await apiRequest<{
        profiles: StudentProfile[];
        totalCount?: number;
        hasMore?: boolean;
        discoveryDisabled?: boolean;
      }>(`/api/discovery?${qs.toString()}`);
      setDiscoveryDisabled(Boolean(res.discoveryDisabled));
      setHasMoreProfiles(Boolean(res.hasMore));
      setTotalAvailableCount(res.totalCount ?? res.profiles.length);
      if (append) {
        setProfiles((prev) => {
          const seen = new Set(prev.map((p) => p.userId));
          return [...prev, ...res.profiles.filter((p) => !seen.has(p.userId))];
        });
      } else {
        setProfiles(res.profiles);
        setActivePhotoIndex(0);
      }
    } catch (err: any) {
      if (!append) {
        setError(err.message || 'Unable to load student profiles.');
      }
    } finally {
      setLoading(false);
      setFetchingMore(false);
    }
  }

  useEffect(() => {
    loadFeed(false);
  }, [verificationStatus, prefFilter, interestFilter]);

  const current = profiles[0] || null;

  async function handleRespond(decision: 'like' | 'pass') {
    if (!current || responding) return;
    setResponding(true);
    setSwipeDir(decision === 'like' ? 'right' : 'left');
    setError(null);
    try {
      const res = await apiRequest<{
        matched: boolean;
        conversationId?: number;
        partnerDisplayName?: string;
      }>('/api/discovery/respond', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: current.userId, decision }),
      });

      const remainingCount = profiles.length - 1;
      setProfiles((prev) => prev.slice(1));
      setTotalAvailableCount((cnt) => Math.max(0, cnt - 1));
      setActivePhotoIndex(0);
      setInspectedProfile(null);

      if (hasMoreProfiles && remainingCount <= 3) {
        void loadFeed(true);
      }

      if (res.matched && res.conversationId) {
        setMatchBanner({
          partnerDisplayName: res.partnerDisplayName || current.displayName,
          conversationId: res.conversationId,
        });
      }
    } catch (err: any) {
      setError(err.message || 'Could not record response.');
    } finally {
      setResponding(false);
      setSwipeDir(null);
    }
  }

  async function handleBlock(user: StudentProfile) {
    if (blockingUserId === user.userId) return;
    setBlockingUserId(user.userId);
    try {
      await apiRequest('/api/safety/block', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: user.userId }),
      });
      setProfiles((prev) => prev.filter((p) => p.userId !== user.userId));
      setInspectedProfile(null);
      setActionFeedback(`${user.displayName} has been blocked.`);
    } catch (err: any) {
      setError(err.message || 'Unable to block user.');
    } finally {
      setBlockingUserId(null);
    }
  }

  async function handleReportSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reportTarget || submittingReport) return;
    setSubmittingReport(true);
    try {
      await apiRequest('/api/safety/report', {
        method: 'POST',
        body: JSON.stringify({
          reportedUserId: reportTarget.userId,
          reason: reportReason,
          details: reportDetails,
        }),
      });
      setActionFeedback(`Report submitted for ${reportTarget.displayName}.`);
      setReportTarget(null);
      setReportDetails('');
    } catch (err: any) {
      setError(err.message || 'Unable to submit report.');
    } finally {
      setSubmittingReport(false);
    }
  }

  if (verificationStatus !== 'verified') {
    return (
      <div className="max-w-2xl mx-auto bg-[#FFF7F9] border border-[#F2DCE3] rounded-3xl p-6 sm:p-8 space-y-4">
        <h2 className="font-display text-2xl font-bold text-[#1C1014]">
          {verificationStatus === 'pending'
            ? 'Complete Your Profile for Automatic Approval'
            : 'Student Verification Requires Attention'}
        </h2>
        <p className="text-sm text-[#5C474E] leading-relaxed">
          {verificationStatus === 'pending'
            ? 'Accounts are automatically approved as soon as all mandatory student details and at least one profile photograph are saved.'
            : 'Your student verification was declined by moderation. Please review your profile or contact the TTU Connect administrator.'}
        </p>
        {onOpenProfile && (
          <button
            type="button"
            onClick={onOpenProfile}
            className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#7A1230] hover:bg-[#5B0C23] text-white text-sm font-semibold"
          >
            Complete Profile &amp; Upload Photo
          </button>
        )}
      </div>
    );
  }

  const galleryPhotos = current
    ? [current.avatarUrl, ...(current.additionalPhotos || [])].filter(Boolean)
    : [];

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Compact Header & Filter Toggle */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1014]">Discover</h2>
          <p className="text-xs text-[#5C474E]">
            {Math.max(profiles.length, totalAvailableCount)} verified TTU students nearby
            {prefFilter !== 'All' || interestFilter !== 'All'
              ? ` · Filtered by ${[prefFilter !== 'All' ? prefFilter : null, interestFilter !== 'All' ? interestFilter : null].filter(Boolean).join(', ')}`
              : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowFilters((s) => !s)}
          className={`min-h-[42px] px-3.5 rounded-2xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
            showFilters || prefFilter !== 'All' || interestFilter !== 'All'
              ? 'border-[#7A1230] bg-[#FCE7F3] text-[#7A1230]'
              : 'border-[#E7C9D2] bg-white text-[#5C474E]'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span>Preferences</span>
        </button>
      </div>

      {/* Expandable Filter Panel */}
      {showFilters && (
        <div className="bg-[#FFF7F9] border border-[#F2DCE3] rounded-3xl p-4 sm:p-5 space-y-3">
          <div>
            <p className="text-xs font-semibold text-[#1C1014] mb-2">Connection Preference</p>
            <div className="flex flex-wrap gap-1.5">
              {PREF_FILTERS.map((pref) => (
                <button
                  key={pref}
                  type="button"
                  onClick={() => setPrefFilter(pref)}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                    prefFilter === pref
                      ? 'bg-[#7A1230] text-white'
                      : 'bg-white border border-[#E7C9D2] text-[#5C474E] hover:border-[#7A1230]'
                  }`}
                >
                  {pref}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-[#1C1014] mb-2">Campus Interests</p>
            <div className="flex flex-wrap gap-1.5">
              {INTEREST_FILTERS.map((intItem) => (
                <button
                  key={intItem}
                  type="button"
                  onClick={() => setInterestFilter(intItem)}
                  className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                    interestFilter === intItem
                      ? 'bg-[#FCE7F3] text-[#7A1230] border border-[#7A1230]'
                      : 'bg-white border border-[#E7C9D2] text-[#5C474E] hover:border-[#7A1230]'
                  }`}
                >
                  {intItem === 'All' ? 'All Interests' : intItem}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {actionFeedback && (
        <div className="rounded-2xl border border-[#F3C6D6] bg-[#FCE7F3]/60 px-4 py-3 text-xs text-[#6B102E] flex items-center justify-between">
          <span>{actionFeedback}</span>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="font-semibold underline ml-4"
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-[#DC2626]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          {error}
        </div>
      )}

      {/* Mutual Match Celebration Banner */}
      {matchBanner && (
        <div className="rounded-3xl bg-[#7A1230] text-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs text-[#FBCFE8] font-semibold">Mutual Match Created</p>
            <h3 className="font-display text-xl font-bold mt-0.5">
              You and {matchBanner.partnerDisplayName} liked each other!
            </h3>
            <p className="text-xs text-white/85 mt-1">
              Start a private conversation with 5 free messages or initiate a voice/video call.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onMatchCreated(matchBanner.conversationId)}
              className="min-h-[44px] px-4 rounded-2xl bg-white text-[#7A1230] font-bold text-xs inline-flex items-center gap-2 hover:bg-[#FCE7F3]"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Open Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setMatchBanner(null)}
              className="min-h-[44px] px-3.5 rounded-2xl border border-white/30 text-white text-xs font-semibold hover:bg-white/10"
            >
              Keep Discovering
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="max-w-md mx-auto rounded-3xl border border-[#F2DCE3] bg-[#FFF7F9] p-12 text-center text-sm text-[#5C474E]">
          Finding verified TTU students...
        </div>
      ) : !current ? (
        <div className="max-w-md mx-auto rounded-3xl border border-[#F2DCE3] bg-[#FFF7F9] p-10 text-center space-y-4">
          <h3 className="font-display text-xl font-bold text-[#1C1014]">
            {discoveryDisabled ? 'Discovery Paused by Campus Administration' : "You're all caught up"}
          </h3>
          <p className="text-sm text-[#5C474E]">
            {discoveryDisabled
              ? 'New profile discovery is temporarily paused by TTU Connect moderation. Your existing matches, chats, and home feed remain active.'
              : 'No more profiles match your current filters. Reset filters or refresh as new TTU students verify.'}
          </p>
          <div className="flex items-center justify-center gap-2">
            {(prefFilter !== 'All' || interestFilter !== 'All') && (
              <button
                type="button"
                onClick={() => {
                  setPrefFilter('All');
                  setInterestFilter('All');
                }}
                className="min-h-[44px] px-5 rounded-2xl bg-[#7A1230] text-white text-xs font-semibold"
              >
                Reset Filters
              </button>
            )}
            <button
              type="button"
              onClick={() => loadFeed(false)}
              className="min-h-[44px] px-4 rounded-2xl border border-[#E7C9D2] bg-white text-xs font-semibold text-[#5C474E] inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      ) : (
        <AnimatePresence mode="wait">
          <motion.article
            key={current.userId}
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{
              opacity: 0,
              x: swipeDir === 'right' ? 40 : swipeDir === 'left' ? -40 : 0,
              scale: 0.96,
            }}
            transition={{ duration: 0.2 }}
            className="max-w-md mx-auto bg-white border border-[#F2DCE3] rounded-3xl overflow-hidden shadow-xs"
          >
            {/* Large Full-Bleed Portrait Photo Stage */}
            <div className="relative aspect-[3/4] sm:aspect-[4/4.6] bg-[#FFF7F9] select-none">
              {galleryPhotos.length > 0 ? (
                <img
                  src={galleryPhotos[activePhotoIndex] || galleryPhotos[0]}
                  alt={current.displayName}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-3">
                  <Avatar name={current.displayName} sizeClass="w-24 h-24 text-2xl" />
                  <span className="text-xs text-[#8A737B]">No profile photo</span>
                </div>
              )}

              {/* Left / Right Photo Tap Zones */}
              {galleryPhotos.length > 1 && (
                <div className="absolute inset-0 grid grid-cols-2">
                  <button
                    type="button"
                    aria-label="Previous photo"
                    onClick={() =>
                      setActivePhotoIndex((i) => (i > 0 ? i - 1 : galleryPhotos.length - 1))
                    }
                    className="h-full w-full cursor-pointer"
                  />
                  <button
                    type="button"
                    aria-label="Next photo"
                    onClick={() => setActivePhotoIndex((i) => (i + 1) % galleryPhotos.length)}
                    className="h-full w-full cursor-pointer"
                  />
                </div>
              )}

              {/* Photo Progress Bars */}
              {galleryPhotos.length > 1 && (
                <div className="absolute top-3 left-3.5 right-3.5 flex gap-1.5 z-10 pointer-events-none">
                  {galleryPhotos.map((_, idx) => (
                    <div
                      key={idx}
                      className={`h-1 flex-1 rounded-full transition-colors ${
                        idx === activePhotoIndex ? 'bg-white' : 'bg-white/40'
                      }`}
                    />
                  ))}
                </div>
              )}

              {/* Contrast Scrim & Student Headline */}
              <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-[#1C1014]/90 via-[#1C1014]/45 to-transparent pointer-events-none" />
              <div className="absolute bottom-4 left-5 right-5 flex items-end justify-between gap-3 text-white z-10">
                <div className="min-w-0">
                  <h3 className="font-display text-2xl sm:text-3xl font-bold truncate">
                    {current.displayName}
                    {current.age !== null ? `, ${current.age}` : ''}
                  </h3>
                  <p className="text-xs sm:text-sm text-white/90 mt-0.5 truncate">
                    {[
                      current.course,
                      current.yearOfStudy ? `Year ${current.yearOfStudy}` : null,
                      current.location,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Verified TTU Student'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setInspectedProfile(current)}
                  aria-label="View full profile"
                  className="w-11 h-11 rounded-2xl bg-white/20 backdrop-blur-md hover:bg-white/30 text-white flex items-center justify-center shrink-0"
                >
                  <Info className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Bio & Action Dock */}
            <div className="p-5 space-y-4">
              <p className="text-sm text-[#1C1014] leading-relaxed line-clamp-3">
                {current.bio}
              </p>

              <p className="text-xs text-[#5C474E]">
                <span className="font-semibold text-[#1C1014]">Interests: </span>
                {current.interests.join(' · ')}
              </p>

              {/* Thumb-Zone Action Controls */}
              <div className="grid grid-cols-3 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={responding}
                  onClick={() => handleRespond('pass')}
                  className="min-h-[52px] rounded-2xl border border-[#E7C9D2] bg-white hover:bg-[#FFF7F9] text-[#5C474E] font-semibold text-sm flex items-center justify-center gap-1.5 transition-transform active:scale-[0.98] disabled:opacity-50"
                >
                  <X className="w-5 h-5" />
                  <span>Pass</span>
                </button>

                <button
                  type="button"
                  onClick={() => setInspectedProfile(current)}
                  className="min-h-[52px] rounded-2xl border border-[#F2DCE3] bg-[#FFF7F9] hover:border-[#7A1230] text-[#7A1230] font-semibold text-xs flex items-center justify-center gap-1.5"
                >
                  <Info className="w-4 h-4" />
                  <span>Profile</span>
                </button>

                <button
                  type="button"
                  disabled={responding}
                  onClick={() => handleRespond('like')}
                  className="min-h-[52px] rounded-2xl bg-[#7A1230] hover:bg-[#5B0C23] text-white font-semibold text-sm flex items-center justify-center gap-1.5 transition-transform active:scale-[0.98] disabled:opacity-50"
                >
                  <Heart className="w-5 h-5" />
                  <span>Like</span>
                </button>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-[#F2DCE3] text-xs text-[#8A737B]">
                <button
                  type="button"
                  onClick={() => setReportTarget(current)}
                  className="min-h-[36px] inline-flex items-center gap-1.5 hover:text-[#7A1230]"
                >
                  <ShieldAlert className="w-4 h-4" />
                  <span>Report</span>
                </button>
                <button
                  type="button"
                  disabled={blockingUserId === current.userId}
                  onClick={() => handleBlock(current)}
                  className="min-h-[36px] inline-flex items-center gap-1.5 hover:text-[#DC2626] disabled:opacity-50"
                >
                  <Ban className="w-4 h-4" />
                  <span>Block</span>
                </button>
              </div>
            </div>
          </motion.article>
        </AnimatePresence>
      )}

      {inspectedProfile && (
        <StudentProfileModal
          profile={inspectedProfile}
          showDecisionActions
          onClose={() => setInspectedProfile(null)}
          onPass={() => handleRespond('pass')}
          onLike={() => handleRespond('like')}
          onBlock={(p) => handleBlock(p)}
          onReport={(p) => {
            setInspectedProfile(null);
            setReportTarget(p);
          }}
        />
      )}

      {reportTarget && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleReportSubmit}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-6 space-y-4 border border-[#F2DCE3]"
          >
            <h3 className="font-display text-lg font-bold text-[#1C1014]">
              Report {reportTarget.displayName}
            </h3>
            <p className="text-xs text-[#5C474E]">
              Reporting is free and confidential. Moderators review every profile and photograph report.
            </p>
            <div>
              <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                Reason
              </label>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
              >
                <option>Inappropriate or explicit photograph</option>
                <option>Inappropriate content</option>
                <option>Harassment or abusive behaviour</option>
                <option>Suspected underage or non-TTU account</option>
                <option>Spam or scam attempt</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                Additional Details (optional)
              </label>
              <textarea
                rows={3}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder="Share helpful context for moderators..."
                className="w-full px-3 py-2 rounded-xl border border-[#E7C9D2] text-sm"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#E7C9D2] text-sm font-semibold text-[#5C474E]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingReport}
                className="flex-1 min-h-[44px] rounded-xl bg-[#7A1230] text-white text-sm font-semibold disabled:opacity-50"
              >
                {submittingReport ? 'Submitting...' : 'Submit Report'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
