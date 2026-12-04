import { useState } from 'react';
import { X, Heart, ShieldAlert, Ban, ChevronLeft, ChevronRight, MapPin, GraduationCap } from 'lucide-react';
import { StudentProfile } from '../types/ttu';
import { Avatar } from './Avatar';

interface StudentProfileModalProps {
  profile: StudentProfile;
  onClose: () => void;
  onLike?: (userId: number) => void;
  onPass?: (userId: number) => void;
  onBlock?: (profile: StudentProfile) => void;
  onReport?: (profile: StudentProfile) => void;
  showDecisionActions?: boolean;
}

export function StudentProfileModal({
  profile,
  onClose,
  onLike,
  onPass,
  onBlock,
  onReport,
  showDecisionActions = false,
}: StudentProfileModalProps) {
  const photos = [profile.avatarUrl, ...(profile.additionalPhotos || [])].filter(Boolean);
  const [photoIdx, setPhotoIdx] = useState(0);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg max-h-[92vh] bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden border border-[#F2DCE3] flex flex-col">
        {/* Photo Header */}
        <div className="relative aspect-[4/3] bg-[#FFF7F9] shrink-0">
          {photos.length > 0 ? (
            <img
              src={photos[photoIdx] || photos[0]}
              alt={profile.displayName}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <Avatar name={profile.displayName} sizeClass="w-24 h-24 text-2xl" />
            </div>
          )}

          <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#1C1014]/85 via-[#1C1014]/35 to-transparent" />

          {photos.length > 1 && (
            <>
              <div className="absolute top-3 left-3 right-14 flex gap-1.5">
                {photos.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    aria-label={`Photo ${idx + 1}`}
                    onClick={() => setPhotoIdx(idx)}
                    className={`h-1 flex-1 rounded-full transition-colors ${
                      idx === photoIdx ? 'bg-white' : 'bg-white/40'
                    }`}
                  />
                ))}
              </div>
              <button
                type="button"
                aria-label="Previous photo"
                onClick={() => setPhotoIdx((i) => (i > 0 ? i - 1 : photos.length - 1))}
                className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/40 text-white flex items-center justify-center"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                aria-label="Next photo"
                onClick={() => setPhotoIdx((i) => (i + 1) % photos.length)}
                className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/40 text-white flex items-center justify-center"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-black/75"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="absolute bottom-4 left-5 right-5 text-white">
            <h3 className="font-display text-2xl font-bold">
              {profile.displayName}
              {profile.age !== null ? `, ${profile.age}` : ''}
            </h3>
            <p className="text-xs text-white/90 mt-0.5">
              {[profile.gender, profile.course, profile.yearOfStudy ? `Year ${profile.yearOfStudy}` : null]
                .filter(Boolean)
                .join(' · ') || 'Verified TTU Student'}
            </p>
          </div>
        </div>

        {/* Details Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
          <p className="text-sm text-[#1C1014] leading-relaxed">{profile.bio}</p>

          <div className="space-y-2.5 pt-4 border-t border-[#F2DCE3] text-xs text-[#5C474E]">
            {profile.course && (
              <div className="flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-[#7A1230] shrink-0" />
                <span>
                  {profile.course}
                  {profile.yearOfStudy ? ` · Year ${profile.yearOfStudy}` : ''}
                </span>
              </div>
            )}
            {profile.location && (
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#7A1230] shrink-0" />
                <span>{profile.location}</span>
              </div>
            )}
            <p className="pt-1">
              <span className="font-semibold text-[#1C1014]">Looking for: </span>
              {(profile.preferredConnections || []).join(' · ')}
            </p>
            <p>
              <span className="font-semibold text-[#1C1014]">Interests: </span>
              {(profile.interests || []).join(' · ')}
            </p>
          </div>

          {showDecisionActions && (onPass || onLike) && (
            <div className="grid grid-cols-2 gap-3 pt-2">
              {onPass && (
                <button
                  type="button"
                  onClick={() => onPass(profile.userId)}
                  className="min-h-[48px] rounded-2xl border border-[#E7C9D2] bg-white hover:bg-[#FFF7F9] text-[#5C474E] font-semibold text-sm flex items-center justify-center gap-2"
                >
                  <X className="w-5 h-5" />
                  <span>Pass</span>
                </button>
              )}
              {onLike && (
                <button
                  type="button"
                  onClick={() => onLike(profile.userId)}
                  className="min-h-[48px] rounded-2xl bg-[#7A1230] hover:bg-[#5B0C23] text-white font-semibold text-sm flex items-center justify-center gap-2"
                >
                  <Heart className="w-5 h-5" />
                  <span>Like</span>
                </button>
              )}
            </div>
          )}

          {(onReport || onBlock) && (
            <div className="flex items-center justify-between pt-3 border-t border-[#F2DCE3] text-xs text-[#8A737B]">
              {onReport && (
                <button
                  type="button"
                  onClick={() => onReport(profile)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 hover:text-[#7A1230]"
                >
                  <ShieldAlert className="w-4 h-4" />
                  <span>Report Student</span>
                </button>
              )}
              {onBlock && (
                <button
                  type="button"
                  onClick={() => onBlock(profile)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 hover:text-[#DC2626]"
                >
                  <Ban className="w-4 h-4" />
                  <span>Block Student</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
