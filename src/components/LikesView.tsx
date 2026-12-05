import { useEffect, useState } from 'react';
import { Heart, X, Eye, MessageCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { IncomingLikeItem, StudentProfile } from '../types/ttu';
import { Avatar } from './Avatar';
import { StudentProfileModal } from './StudentProfileModal';

interface LikesViewProps {
  verificationStatus: 'pending' | 'verified' | 'rejected';
  wsTick: number;
  onMatchCreated: (conversationId: number) => void;
  onOpenDiscover: () => void;
  onOpenProfile: () => void;
}

export function LikesView({
  verificationStatus,
  wsTick,
  onMatchCreated,
  onOpenDiscover,
  onOpenProfile,
}: LikesViewProps) {
  const [likes, setLikes] = useState<IncomingLikeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [inspectedProfile, setInspectedProfile] = useState<StudentProfile | null>(null);
  const [matchAlert, setMatchAlert] = useState<{
    partnerDisplayName: string;
    conversationId: number;
  } | null>(null);

  async function loadLikes() {
    if (verificationStatus !== 'verified') {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const res = await apiRequest<{ likes: IncomingLikeItem[] }>(
        '/api/discovery/incoming-likes'
      );
      setLikes(res.likes);
    } catch (err: any) {
      setError(err.message || 'Unable to load incoming likes.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadLikes();
  }, [verificationStatus, wsTick]);

  async function handleRespond(targetUserId: number, decision: 'like' | 'pass', displayName: string) {
    if (busyUserId) return;
    setBusyUserId(targetUserId);
    setError(null);
    try {
      const res = await apiRequest<{
        matched: boolean;
        conversationId?: number;
        partnerDisplayName?: string;
      }>('/api/discovery/respond', {
        method: 'POST',
        body: JSON.stringify({ targetUserId, decision }),
      });

      setLikes((prev) => prev.filter((item) => item.profile.userId !== targetUserId));
      setInspectedProfile(null);

      if (res.matched && res.conversationId) {
        setMatchAlert({
          partnerDisplayName: res.partnerDisplayName || displayName,
          conversationId: res.conversationId,
        });
      }
    } catch (err: any) {
      setError(err.message || 'Unable to process response.');
    } finally {
      setBusyUserId(null);
    }
  }

  if (verificationStatus !== 'verified') {
    return (
      <div className="max-w-2xl mx-auto rounded-3xl border border-[#F2DCE3] bg-[#FFF7F9] p-6 sm:p-8 space-y-4">
        <h2 className="font-display text-2xl font-bold text-[#1C1014]">
          Verify Your Profile to See Who Liked You
        </h2>
        <p className="text-sm text-[#5C474E]">
          Once all mandatory student details and at least 1 photograph are saved, you will be automatically approved.
        </p>
        <button
          type="button"
          onClick={onOpenProfile}
          className="min-h-[44px] px-5 rounded-2xl bg-[#7A1230] text-white text-sm font-semibold"
        >
          Complete Profile
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#1C1014]">
            Students Who Liked You
          </h2>
          <p className="text-sm text-[#5C474E] mt-1">
            Like back to create an instant mutual match and unlock private chat, voice, and video calls.
          </p>
        </div>
        <span className="text-xs font-semibold text-[#7A1230] tabular-nums">
          {likes.length} pending
        </span>
      </div>

      {matchAlert && (
        <div className="rounded-3xl bg-[#7A1230] text-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs text-[#FBCFE8] font-semibold">It&apos;s a Mutual Match</p>
            <h3 className="font-display text-xl font-bold mt-0.5">
              You matched with {matchAlert.partnerDisplayName}!
            </h3>
            <p className="text-xs text-white/85 mt-1">
              Start chatting with 5 free messages or initiate a voice/video call.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onMatchCreated(matchAlert.conversationId)}
              className="min-h-[44px] px-4 rounded-2xl bg-white text-[#7A1230] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Open Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setMatchAlert(null)}
              className="min-h-[44px] px-3 rounded-2xl border border-white/30 text-xs font-semibold"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-[#DC2626]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-3xl border border-[#F2DCE3] bg-[#FFF7F9] p-10 text-center text-sm text-[#5C474E]">
          Loading students who liked you...
        </div>
      ) : likes.length === 0 ? (
        <div className="rounded-3xl border border-[#F2DCE3] bg-[#FFF7F9] p-10 text-center space-y-4">
          <h3 className="font-display text-xl font-bold text-[#1C1014]">
            No waiting likes right now
          </h3>
          <p className="text-sm text-[#5C474E] max-w-md mx-auto">
            Keep sharing stories on Home or exploring fellow TTU students in Discover to receive new likes.
          </p>
          <button
            type="button"
            onClick={onOpenDiscover}
            className="min-h-[44px] px-5 rounded-2xl bg-[#7A1230] text-white text-sm font-semibold"
          >
            Go to Discover
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {likes.map(({ likedAt, profile }) => (
            <article
              key={profile.userId}
              className="bg-white border border-[#F2DCE3] rounded-3xl overflow-hidden flex flex-col"
            >
              <div
                onClick={() => setInspectedProfile(profile)}
                className="relative aspect-[4/5] bg-[#FFF7F9] cursor-pointer group"
              >
                {profile.avatarUrl ? (
                  <img
                    src={profile.avatarUrl}
                    alt={profile.displayName}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <Avatar name={profile.displayName} sizeClass="w-20 h-20 text-xl" />
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#1C1014]/85 via-[#1C1014]/35 to-transparent" />
                <div className="absolute bottom-3.5 left-4 right-4 text-white">
                  <p className="text-[11px] text-[#FBCFE8] font-medium">
                    Liked you · {new Date(likedAt).toLocaleDateString()}
                  </p>
                  <h3 className="font-display text-xl font-bold">
                    {profile.displayName}
                    {profile.age !== null ? `, ${profile.age}` : ''}
                  </h3>
                  <p className="text-xs text-white/85 truncate">
                    {[profile.course, profile.yearOfStudy ? `Year ${profile.yearOfStudy}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </div>

              <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                <p className="text-xs text-[#5C474E] line-clamp-2">{profile.bio}</p>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={busyUserId === profile.userId}
                    onClick={() => handleRespond(profile.userId, 'pass', profile.displayName)}
                    className="min-h-[44px] rounded-2xl border border-[#E7C9D2] text-[#5C474E] hover:bg-[#FFF7F9] flex items-center justify-center"
                    aria-label={`Pass on ${profile.displayName}`}
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectedProfile(profile)}
                    className="min-h-[44px] rounded-2xl border border-[#E7C9D2] text-[#5C474E] hover:text-[#7A1230] text-xs font-semibold flex items-center justify-center gap-1"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyUserId === profile.userId}
                    onClick={() => handleRespond(profile.userId, 'like', profile.displayName)}
                    className="min-h-[44px] rounded-2xl bg-[#7A1230] hover:bg-[#5B0C23] text-white text-xs font-semibold flex items-center justify-center gap-1"
                  >
                    <Heart className="w-4 h-4" />
                    <span>Match</span>
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {inspectedProfile && (
        <StudentProfileModal
          profile={inspectedProfile}
          showDecisionActions
          onClose={() => setInspectedProfile(null)}
          onPass={(uid) => handleRespond(uid, 'pass', inspectedProfile.displayName)}
          onLike={(uid) => handleRespond(uid, 'like', inspectedProfile.displayName)}
        />
      )}
    </div>
  );
}
