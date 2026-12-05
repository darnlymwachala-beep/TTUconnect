import { useEffect, useState } from 'react';
import {
  Camera,
  Trash2,
  Lock,
  Shield,
  Receipt,
  CheckCircle2,
  Star,
  Phone,
  Sparkles,
  Plus,
  Eye,
  RotateCcw,
  AlertCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  UploadedPhotoSlot,
  isSupportedImageFile,
  uploadImageWithProgress,
} from '../lib/imageUpload';
import {
  PaymentTransaction,
  StoryItem,
  StudentProfile,
  StudentVerificationRecord,
  UserAccount,
} from '../types/ttu';
import { Avatar } from './Avatar';
import { PWAInstallButton } from './PWAInstallButton';

interface ProfileSafetyViewProps {
  user: UserAccount;
  profile: StudentProfile | null;
  verification: StudentVerificationRecord | null;
  onProfileUpdated: (profile: StudentProfile) => void;
  onAccountDeleted: () => void;
}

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

const CONNECTION_OPTIONS = [
  'Dating',
  'Campus Friends',
  'Study Partner',
  'Activity Buddy',
];

const GENDER_OPTIONS = ['Woman', 'Man', 'Non-binary'];

export function ProfileSafetyView({
  user,
  profile,
  verification,
  onProfileUpdated,
  onAccountDeleted,
}: ProfileSafetyViewProps) {
  const initialGallery = [
    profile?.avatarUrl || '',
    ...(profile?.additionalPhotos || []),
  ].filter(Boolean);

  const [fullName, setFullName] = useState(user.fullName || profile?.displayName || '');
  const [university, setUniversity] = useState(
    verification?.university || 'Taita Taveta University'
  );
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [gender, setGender] = useState(profile?.gender || 'Woman');
  const [location, setLocation] = useState(profile?.location || 'Voi Campus, Taita Taveta');
  const [course, setCourse] = useState(profile?.course || '');
  const [yearOfStudy, setYearOfStudy] = useState(String(profile?.yearOfStudy || 2));
  const [bio, setBio] = useState(profile?.bio || '');
  const [photoSlots, setPhotoSlots] = useState<UploadedPhotoSlot[]>(() =>
    initialGallery.map((url, idx) => ({
      id: `init_${idx}_${url.slice(0, 24)}`,
      url,
      previewUrl: url,
      status: 'uploaded' as const,
      progress: 100,
    }))
  );

  // Sync saved photos whenever parent profile refreshes (e.g. after login or moderation)
  useEffect(() => {
    if (!profile) return;
    const synced = [profile.avatarUrl || '', ...(profile.additionalPhotos || [])].filter(Boolean);
    setPhotoSlots((prev) => {
      const hasPendingOrError = prev.some((s) => s.status === 'uploading' || s.status === 'compressing');
      if (hasPendingOrError) return prev;
      return synced.map((url, idx) => ({
        id: `sync_${idx}_${url.slice(0, 24)}`,
        url,
        previewUrl: url,
        status: 'uploaded' as const,
        progress: 100,
      }));
    });
  }, [profile?.avatarUrl, JSON.stringify(profile?.additionalPhotos || [])]);

  const photos = photoSlots
    .filter((s) => s.status === 'uploaded' && s.url)
    .map((s) => s.url);

  const [interests, setInterests] = useState<string[]>(profile?.interests || ['Music']);
  const [preferredConnections, setPreferredConnections] = useState<string[]>(
    profile?.preferredConnections || ['Dating']
  );
  const [showAge, setShowAge] = useState(profile?.showAge ?? true);
  const [showGender, setShowGender] = useState(profile?.showGender ?? true);
  const [showLocation, setShowLocation] = useState(profile?.showLocation ?? true);
  const [showCourse, setShowCourse] = useState(profile?.showCourse ?? true);
  const [showYear, setShowYear] = useState(profile?.showYear ?? true);
  const [isDiscoverable, setIsDiscoverable] = useState(profile?.isDiscoverable ?? true);
  const [allowCallsFrom, setAllowCallsFrom] = useState<
    'everyone_matched' | 'unlocked_only' | 'nobody'
  >(profile?.allowCallsFrom || 'everyone_matched');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // My Stories state
  const [myStories, setMyStories] = useState<StoryItem[]>([]);
  const [quickStoryCaption, setQuickStoryCaption] = useState('');
  const [publishingStory, setPublishingStory] = useState(false);

  // Password change & account actions
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  // Safety & transactions
  const [blocks, setBlocks] = useState<Array<{ blockedUserId: number; displayName: string | null }>>([]);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [unblockingUserId, setUnblockingUserId] = useState<number | null>(null);

  async function loadMyStories() {
    try {
      const r = await apiRequest<{ stories: StoryItem[] }>('/api/social/feed');
      setMyStories(r.stories.filter((s) => s.userId === user.id));
    } catch {
      // ignore transient error
    }
  }

  useEffect(() => {
    apiRequest<{ blocks: any[] }>('/api/safety/blocks')
      .then((r) => setBlocks(r.blocks))
      .catch(() => {});
    apiRequest<{ transactions: PaymentTransaction[] }>('/api/payments/my-transactions')
      .then((r) => setTransactions(r.transactions))
      .catch(() => {});
    loadMyStories();
  }, []);

  async function persistGalleryUrls(nextUrls: string[], successMessage: string) {
    if (nextUrls.length === 0) return;
    const saved = await apiRequest<{
      profile: StudentProfile;
      autoApproved?: boolean;
    }>('/api/profiles/photos', {
      method: 'PUT',
      body: JSON.stringify({ photos: nextUrls }),
    });
    onProfileUpdated(saved.profile);
    setFeedback(
      saved.autoApproved
        ? 'Photograph saved and your account is now automatically approved!'
        : successMessage
    );
  }

  async function uploadSinglePhotoSlot(slotId: string, file: File) {
    setError(null);
    setFeedback(null);

    try {
      const uploaded = await uploadImageWithProgress({
        file,
        endpoint: '/api/media/upload',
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

      let updatedSlots: UploadedPhotoSlot[] = [];
      setPhotoSlots((prev) => {
        updatedSlots = prev.map((s) =>
          s.id === slotId
            ? {
                ...s,
                url: uploaded.url,
                previewUrl: uploaded.url,
                status: 'uploaded',
                progress: 100,
                error: undefined,
              }
            : s
        );
        return updatedSlots;
      });

      const validUrls = updatedSlots
        .filter((s) => s.status === 'uploaded' && s.url)
        .map((s) => s.url);

      if (validUrls.length > 0) {
        await persistGalleryUrls(validUrls, 'Photograph uploaded and saved permanently.');
      }
    } catch (err: any) {
      const msg = err?.message || 'Photo upload failed. Tap Retry.';
      setPhotoSlots((prev) =>
        prev.map((s) =>
          s.id === slotId ? { ...s, status: 'error', progress: 0, error: msg } : s
        )
      );
      setError(msg);
    }
  }

  function handleSelectImageFiles(files: FileList | null, replaceIndex?: number) {
    if (!files || files.length === 0) return;
    setError(null);
    setFeedback(null);

    if (replaceIndex !== undefined) {
      const file = files[0];
      if (!isSupportedImageFile(file)) {
        setError('Please select a JPG, JPEG, PNG, or WEBP photograph.');
        return;
      }
      const previewUrl = URL.createObjectURL(file);
      const slotId = `slot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setPhotoSlots((prev) =>
        prev.map((item, idx) =>
          idx === replaceIndex
            ? {
                id: slotId,
                url: '',
                previewUrl,
                status: 'compressing',
                progress: 5,
                file,
              }
            : item
        )
      );
      void uploadSinglePhotoSlot(slotId, file);
      return;
    }

    const slotsLeft = 5 - photoSlots.length;
    if (slotsLeft <= 0) {
      setError('You can keep up to 5 profile photographs.');
      return;
    }

    const picked = Array.from(files).slice(0, slotsLeft);
    for (const file of picked) {
      if (!isSupportedImageFile(file)) {
        setError('Please select JPG, JPEG, PNG, or WEBP photographs only.');
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      const slotId = `slot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const newSlot: UploadedPhotoSlot = {
        id: slotId,
        url: '',
        previewUrl,
        status: 'compressing',
        progress: 5,
        file,
      };
      setPhotoSlots((prev) => (prev.length < 5 ? [...prev, newSlot] : prev));
      void uploadSinglePhotoSlot(slotId, file);
    }
  }

  async function handleRemovePhoto(idx: number) {
    const slot = photoSlots[idx];
    const uploadedCount = photoSlots.filter((s) => s.status === 'uploaded').length;
    if (slot?.status === 'uploaded' && uploadedCount <= 1) {
      setError('At least one saved profile photograph is required. Add another photo before deleting this one.');
      return;
    }
    setError(null);
    const nextSlots = photoSlots.filter((_, i) => i !== idx);
    setPhotoSlots(nextSlots);

    const nextUrls = nextSlots
      .filter((s) => s.status === 'uploaded' && s.url)
      .map((s) => s.url);
    if (nextUrls.length > 0 && slot?.status === 'uploaded') {
      try {
        await persistGalleryUrls(nextUrls, 'Photograph removed and gallery updated.');
      } catch (err: any) {
        setError(err?.message || 'Unable to update gallery on server.');
      }
    }
  }

  async function handleMakeMainPhoto(idx: number) {
    if (idx === 0 || idx >= photoSlots.length) return;
    if (photoSlots[idx].status !== 'uploaded') return;
    const copy = [...photoSlots];
    const [chosen] = copy.splice(idx, 1);
    const reordered = [chosen, ...copy];
    setPhotoSlots(reordered);

    const nextUrls = reordered
      .filter((s) => s.status === 'uploaded' && s.url)
      .map((s) => s.url);
    try {
      await persistGalleryUrls(nextUrls, 'Main profile photograph updated.');
    } catch (err: any) {
      setError(err?.message || 'Unable to reorder profile photographs.');
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (photoSlots.some((s) => s.status === 'compressing' || s.status === 'uploading')) {
      setError('Please wait for your photograph upload to finish.');
      return;
    }
    if (photoSlots.some((s) => s.status === 'error')) {
      setError('One of your photographs failed to upload. Tap Retry or remove it before saving.');
      return;
    }
    if (photos.length < 1) {
      setError('Please upload at least one profile photograph (1–5 photos required).');
      return;
    }
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        profile: StudentProfile;
        autoApproved?: boolean;
        missingFields?: string[];
      }>('/api/profiles/me', {
        method: 'PUT',
        body: JSON.stringify({
          fullName,
          university,
          displayName,
          gender,
          location,
          course,
          yearOfStudy: Number(yearOfStudy),
          bio,
          photos,
          interests,
          preferredConnections,
          showAge,
          showGender,
          showLocation,
          showCourse,
          showYear,
          isDiscoverable,
          allowCallsFrom,
        }),
      });
      onProfileUpdated(res.profile);
      setFeedback(
        res.autoApproved
          ? 'Profile saved and account automatically approved! You can now use Discover.'
          : 'Profile, photographs, call privacy, and visibility preferences saved.'
      );
    } catch (err: any) {
      setError(err.message || 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePublishQuickStory(e: React.FormEvent) {
    e.preventDefault();
    if (!quickStoryCaption.trim() || publishingStory) return;
    setPublishingStory(true);
    setError(null);
    try {
      await apiRequest('/api/social/stories', {
        method: 'POST',
        body: JSON.stringify({
          mediaType: 'text',
          caption: quickStoryCaption.trim(),
          accentTone: 'burgundy',
        }),
      });
      setQuickStoryCaption('');
      await loadMyStories();
      setFeedback('Story published for 24 hours on the Home feed.');
    } catch (err: any) {
      setError(err.message || 'Unable to publish story.');
    } finally {
      setPublishingStory(false);
    }
  }

  async function handleDeleteStory(storyId: number) {
    try {
      await apiRequest(`/api/social/stories/${storyId}`, { method: 'DELETE' });
      setMyStories((prev) => prev.filter((s) => s.id !== storyId));
    } catch (err: any) {
      setError(err.message || 'Unable to delete story.');
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (changingPassword) return;
    setChangingPassword(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setFeedback(res.message);
      setCurrentPassword('');
      setNewPassword('');
    } catch (err: any) {
      setError(err.message || 'Password change failed.');
    } finally {
      setChangingPassword(false);
    }
  }

  async function handleUnblock(targetUserId: number) {
    if (unblockingUserId === targetUserId) return;
    setUnblockingUserId(targetUserId);
    try {
      await apiRequest(`/api/safety/block/${targetUserId}`, { method: 'DELETE' });
      setBlocks((prev) => prev.filter((b) => b.blockedUserId !== targetUserId));
    } catch (err: any) {
      setError(err.message || 'Unable to unblock.');
    } finally {
      setUnblockingUserId(null);
    }
  }

  async function handleDeleteAccount() {
    if (deletingAccount) return;
    setDeletingAccount(true);
    try {
      await apiRequest('/api/auth/account', { method: 'DELETE' });
      onAccountDeleted();
    } catch (err: any) {
      setError(err.message || 'Unable to delete account.');
      setDeletingAccount(false);
    }
  }

  return (
    <div className="space-y-8 max-w-4xl mx-auto">
      {feedback && (
        <div className="rounded-xl border border-[#F3C6D6] bg-[#FCE7F3]/60 px-4 py-3 text-sm text-[#6B102E] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#7A1230] shrink-0" />
          <span>{feedback}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]">
          {error}
        </div>
      )}

      {/* Account Verification Summary */}
      <section className="bg-[#FFF7F9] border border-[#F2DCE3] rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar src={photos[0] || ''} name={displayName || user.email} sizeClass="w-16 h-16 text-lg" />
          <div>
            <h2 className="font-display text-xl font-bold text-[#1C1014]">
              {displayName || 'Student Profile'}
            </h2>
            <p className="text-xs text-[#5C474E] mt-0.5">
              Status: <strong className="text-[#7A1230] capitalize">{user.verificationStatus}</strong> · Reg No:{' '}
              <span className="font-mono">{verification?.registrationNumber || 'N/A'}</span> · Age {user.age} (18+)
            </p>
            <p className="text-xs text-[#8A737B] mt-1">
              Private email ({user.email}) and exact locations stay hidden from other students.
            </p>
          </div>
        </div>
      </section>

      {user.verificationStatus === 'pending' && (
        <div className="rounded-3xl border border-[#D97706]/30 bg-[#FFFBEB] p-4 text-xs text-[#92400E]">
          Your account is currently <strong>pending</strong>. Make sure your Full Name, University, Gender, Campus Area, Course, Bio (10+ chars), and at least 1 photograph are completed below and click Save for instant automatic approval.
        </div>
      )}

      {/* My Active Stories (24h) */}
      <section className="bg-white border border-[#F2DCE3] rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h3 className="font-display text-lg font-bold text-[#1C1014] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#7A1230]" />
              <span>My Campus Stories ({myStories.length})</span>
            </h3>
            <p className="text-xs text-[#5C474E]">
              Stories remain visible to verified TTU peers for 24 hours.
            </p>
          </div>
        </div>

        <form onSubmit={handlePublishQuickStory} className="flex gap-2">
          <input
            type="text"
            maxLength={240}
            value={quickStoryCaption}
            onChange={(e) => setQuickStoryCaption(e.target.value)}
            placeholder="Share a quick 24-hour text update..."
            className="flex-1 min-h-[44px] px-3.5 rounded-2xl border border-[#E7C9D2] bg-[#FFF7F9] text-sm focus:outline-none focus:border-[#7A1230]"
          />
          <button
            type="submit"
            disabled={publishingStory || !quickStoryCaption.trim()}
            className="min-h-[44px] px-4 rounded-2xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            <span>Post Story</span>
          </button>
        </form>

        {myStories.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {myStories.map((story) => (
              <div
                key={story.id}
                className="rounded-2xl border border-[#F2DCE3] bg-[#FFF7F9] p-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {story.mediaUrl ? (
                    <img
                      src={story.mediaUrl}
                      alt="Story preview"
                      className="w-12 h-12 rounded-xl object-cover shrink-0 border border-[#E7C9D2]"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-[#7A1230] text-white text-[10px] font-semibold flex items-center justify-center shrink-0">
                      TEXT
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#1C1014] truncate">
                      {story.caption || 'Photo / video story'}
                    </p>
                    <p className="text-[11px] text-[#8A737B] inline-flex items-center gap-1 mt-0.5">
                      <Eye className="w-3 h-3" />
                      <span>{story.viewsCount} views</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteStory(story.id)}
                  className="min-w-[36px] min-h-[36px] rounded-xl border border-[#E7C9D2] bg-white text-[#5C474E] hover:text-[#DC2626] flex items-center justify-center shrink-0"
                  title="Delete story"
                  aria-label="Delete story"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Edit Profile, Gallery & Visibility */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white border border-[#F2DCE3] rounded-3xl p-5 sm:p-6 space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-lg font-bold text-[#1C1014]">
            Profile Photographs (1–5 Required)
          </h3>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#5C474E] cursor-pointer">
            <input
              type="checkbox"
              checked={isDiscoverable}
              onChange={(e) => setIsDiscoverable(e.target.checked)}
              className="w-4 h-4 accent-[#7A1230]"
            />
            <span>Show in Discovery</span>
          </label>
        </div>

        {/* 1-5 Profile Photograph Gallery Manager */}
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {photoSlots.map((slot, idx) => (
              <div
                key={slot.id}
                className="relative aspect-square rounded-2xl overflow-hidden border border-[#E7C9D2] bg-[#FFF9FA] group"
              >
                <img
                  src={slot.previewUrl || slot.url}
                  alt={`Profile ${idx + 1}`}
                  className={`w-full h-full object-cover ${
                    slot.status === 'compressing' || slot.status === 'uploading' ? 'opacity-65' : ''
                  }`}
                />
                {idx === 0 && slot.status === 'uploaded' && (
                  <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-[#7A1230] text-white text-[10px] font-semibold">
                    Main
                  </span>
                )}

                {(slot.status === 'compressing' || slot.status === 'uploading') && (
                  <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center p-2 text-white text-center gap-1.5">
                    <span className="text-[11px] font-semibold">
                      {slot.status === 'compressing' ? 'Preparing...' : `Uploading ${slot.progress}%`}
                    </span>
                    <div className="w-full h-1.5 rounded-full bg-white/30 overflow-hidden">
                      <div
                        className="h-full bg-[#FBCFE8] transition-all duration-200"
                        style={{ width: `${slot.progress}%` }}
                      />
                    </div>
                  </div>
                )}

                {slot.status === 'error' && (
                  <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center p-2 text-white text-center gap-2">
                    <AlertCircle className="w-4 h-4 text-[#FCA5A5]" />
                    <span className="text-[10px] leading-tight line-clamp-2">
                      {slot.error || 'Upload failed'}
                    </span>
                    {slot.file && (
                      <button
                        type="button"
                        onClick={() => uploadSinglePhotoSlot(slot.id, slot.file!)}
                        className="px-2.5 py-1 rounded-lg bg-white text-[#7A1230] text-[10px] font-bold inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Retry</span>
                      </button>
                    )}
                  </div>
                )}

                <div className="absolute inset-x-0 bottom-0 p-1.5 bg-gradient-to-t from-black/75 to-transparent flex items-center justify-between gap-1">
                  <label className="px-2 py-1 rounded bg-white/95 text-[#1C1014] text-[10px] font-semibold cursor-pointer">
                    Replace
                    <input
                      type="file"
                      accept="image/jpeg,image/jpg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                      className="hidden"
                      onChange={(e) => {
                        handleSelectImageFiles(e.target.files, idx);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <div className="flex items-center gap-1">
                    {idx > 0 && slot.status === 'uploaded' && (
                      <button
                        type="button"
                        onClick={() => handleMakeMainPhoto(idx)}
                        title="Make Main Photo"
                        className="w-6 h-6 rounded bg-white/95 text-[#7A1230] flex items-center justify-center"
                      >
                        <Star className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={slot.status === 'uploaded' && photos.length <= 1}
                      onClick={() => handleRemovePhoto(idx)}
                      title={photos.length <= 1 ? 'Minimum 1 photo required' : 'Delete photo'}
                      className="w-6 h-6 rounded bg-black/75 text-white flex items-center justify-center disabled:opacity-40"
                    >
                      ×
                    </button>
                  </div>
                </div>
              </div>
            ))}

            {photoSlots.length < 5 && (
              <label className="aspect-square rounded-2xl border-2 border-dashed border-[#E7C9D2] hover:border-[#7A1230] bg-[#FFF9FA] flex flex-col items-center justify-center gap-1.5 text-xs font-semibold text-[#7A1230] cursor-pointer text-center p-2">
                <Camera className="w-5 h-5" />
                <span>Add Photo ({photoSlots.length}/5)</span>
                <input
                  type="file"
                  accept="image/jpeg,image/jpg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleSelectImageFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
          </div>
          <p className="text-[11px] text-[#8A737B]">
            Supports JPG, JPEG, PNG, and WEBP. Large phone camera images are automatically compressed before saving permanently to your account. Keep 1–5 photos.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#F1DCE2]">
          <div>
            <label className="block text-xs font-semibold text-[#5C474E] mb-1">Full Name *</label>
            <input
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#5C474E] mb-1">Display Name *</label>
            <input
              type="text"
              required
              minLength={2}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#5C474E] mb-1">Gender *</label>
            <select
              value={gender}
              onChange={(e) => setGender(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
            >
              {GENDER_OPTIONS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5C474E] mb-1">University (TTU Exclusive) *</label>
            <input
              type="text"
              required
              readOnly
              value={university}
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E7C9D2] bg-[#FFF7F9] text-sm text-[#5C474E]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#5C474E] mb-1">Course *</label>
            <input
              type="text"
              required
              value={course}
              onChange={(e) => setCourse(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#5C474E] mb-1">Year of Study *</label>
            <select
              value={yearOfStudy}
              onChange={(e) => setYearOfStudy(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
            >
              {[1, 2, 3, 4, 5, 6].map((y) => (
                <option key={y} value={y}>
                  {y === 6 ? 'Postgraduate' : `Year ${y}`}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#5C474E] mb-1">Campus / General Area *</label>
          <input
            type="text"
            required
            minLength={2}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Voi Campus, Taita Taveta"
            className="w-full min-h-[44px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#5C474E] mb-1">Profile Description (min 10 chars) *</label>
          <textarea
            rows={3}
            required
            minLength={10}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-[#E7C9D2] text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <span className="block text-xs font-semibold text-[#5C474E] mb-1.5">Preferred Connections</span>
            <div className="flex flex-wrap gap-1.5">
              {CONNECTION_OPTIONS.map((opt) => {
                const active = preferredConnections.includes(opt);
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() =>
                      setPreferredConnections((prev) =>
                        prev.includes(opt)
                          ? prev.length > 1
                            ? prev.filter((x) => x !== opt)
                            : prev
                          : [...prev, opt]
                      )
                    }
                    className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium border ${
                      active
                        ? 'bg-[#7A1230] text-white border-[#7A1230]'
                        : 'bg-white text-[#5C474E] border-[#E7C9D2]'
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="block text-xs font-semibold text-[#5C474E] mb-1.5">Interests</span>
            <div className="flex flex-wrap gap-1.5">
              {INTEREST_OPTIONS.map((item) => {
                const active = interests.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() =>
                      setInterests((prev) =>
                        prev.includes(item)
                          ? prev.length > 1
                            ? prev.filter((x) => x !== item)
                            : prev
                          : [...prev, item]
                      )
                    }
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium border ${
                      active
                        ? 'bg-[#FCE7F3] text-[#7A1230] border-[#7A1230]'
                        : 'bg-white text-[#5C474E] border-[#E7C9D2]'
                    }`}
                  >
                    {item}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-[#F2DCE3]">
          <div className="flex flex-wrap gap-5 text-xs text-[#5C474E]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={showAge} onChange={(e) => setShowAge(e.target.checked)} className="accent-[#7A1230]" />
              <span>Display my age</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={showGender} onChange={(e) => setShowGender(e.target.checked)} className="accent-[#7A1230]" />
              <span>Display my gender</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={showLocation} onChange={(e) => setShowLocation(e.target.checked)} className="accent-[#7A1230]" />
              <span>Display general campus area</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={showCourse} onChange={(e) => setShowCourse(e.target.checked)} className="accent-[#7A1230]" />
              <span>Display my course</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={showYear} onChange={(e) => setShowYear(e.target.checked)} className="accent-[#7A1230]" />
              <span>Display my year of study</span>
            </label>
          </div>

          <div className="rounded-2xl border border-[#F2DCE3] bg-[#FFF7F9] p-4 space-y-2">
            <label className="text-xs font-semibold text-[#1C1014] flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-[#7A1230]" />
              <span>Voice &amp; Video Call Privacy</span>
            </label>
            <select
              value={allowCallsFrom}
              onChange={(e) =>
                setAllowCallsFrom(
                  e.target.value as 'everyone_matched' | 'unlocked_only' | 'nobody'
                )
              }
              className="w-full sm:max-w-md min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] bg-white text-xs font-medium text-[#1C1014]"
            >
              <option value="everyone_matched">Allow calls from all my active matches</option>
              <option value="unlocked_only">Only allow calls in KSh 20 unlocked chats</option>
              <option value="nobody">Disable all incoming voice and video calls</option>
            </select>
            <p className="text-[11px] text-[#8A737B]">
              Blocked or suspended users can never call you. Calls are never recorded.
            </p>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="min-h-[44px] px-6 rounded-2xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-sm font-semibold transition-colors"
        >
          {saving ? 'Saving...' : 'Save Profile Changes'}
        </button>
      </form>

      {/* Personal M-Pesa Payment History */}
      <section className="bg-white border border-[#F2DCE3] rounded-3xl p-5 sm:p-6 space-y-3">
        <h3 className="font-display text-lg font-bold text-[#1C1014] flex items-center gap-2">
          <Receipt className="w-5 h-5 text-[#7A1230]" />
          <span>My KCB M-Pesa Payment History</span>
        </h3>
        {transactions.length === 0 ? (
          <p className="text-sm text-[#5C474E]">No M-Pesa transactions recorded on your account yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#F1DCE2] text-[#8A737B]">
                <tr>
                  <th className="py-2 pr-3">Reference</th>
                  <th className="py-2 pr-3">Paybill / Acct</th>
                  <th className="py-2 pr-3">Receipt</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1DCE2]">
                {transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 pr-3 font-mono">{tx.reference}</td>
                    <td className="py-2.5 pr-3 font-mono">
                      {tx.paybillNumber || '—'} / {tx.accountNumber || '—'}
                    </td>
                    <td className="py-2.5 pr-3 font-mono">
                      {tx.mpesaReceiptNumber || tx.submittedReceiptCode || 'Pending'}
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums font-semibold">KSh {tx.amountKes}</td>
                    <td className="py-2.5 pr-3 capitalize font-semibold">{tx.status}</td>
                    <td className="py-2.5 tabular-nums text-[#8A737B]">
                      {new Date(tx.createdAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Security, Blocks & Account Deletion */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <form onSubmit={handleChangePassword} className="bg-white border border-[#F1DCE2] rounded-2xl p-5 space-y-3">
          <h3 className="font-display text-base font-bold text-[#1C1014] flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#7A1230]" />
            <span>Change Password</span>
          </h3>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Current password (if set)"
            className="w-full min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
          />
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (min 8 chars)"
            className="w-full min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
          />
          <button
            type="submit"
            disabled={changingPassword}
            className="min-h-[42px] px-4 rounded-xl bg-[#7A1230] text-white text-xs font-semibold disabled:opacity-50"
          >
            {changingPassword ? 'Updating...' : 'Update Password'}
          </button>
        </form>

        <section className="bg-white border border-[#F1DCE2] rounded-2xl p-5 space-y-3">
          <h3 className="font-display text-base font-bold text-[#1C1014] flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#7A1230]" />
            <span>Blocked Accounts ({blocks.length})</span>
          </h3>
          {blocks.length === 0 ? (
            <p className="text-xs text-[#5C474E]">You have not blocked any accounts.</p>
          ) : (
            <ul className="space-y-2">
              {blocks.map((b) => (
                <li key={b.blockedUserId} className="flex items-center justify-between text-xs">
                  <span>{b.displayName || `Student #${b.blockedUserId}`}</span>
                  <button
                    type="button"
                    onClick={() => handleUnblock(b.blockedUserId)}
                    className="text-[#7A1230] font-semibold underline"
                  >
                    Unblock
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* App Install Card */}
      <PWAInstallButton variant="card" />

      {/* Permanent Account Deletion */}
      <section className="bg-[#FFF9FA] border border-[#DC2626]/30 rounded-2xl p-5 sm:p-6 space-y-3">
        <h3 className="font-display text-base font-bold text-[#991B1B] flex items-center gap-2">
          <Trash2 className="w-4 h-4" />
          <span>Delete Account Permanently (Free)</span>
        </h3>
        <p className="text-xs text-[#5C474E]">
          Permanently deletes your TTU Connect profile, active sessions, matches, and messages. Account deletion is always free.
        </p>
        {!confirmDelete ? (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="min-h-[42px] px-4 rounded-xl border border-[#DC2626] text-[#DC2626] text-xs font-semibold hover:bg-[#FEF2F2]"
          >
            Request Account Deletion
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={deletingAccount}
              onClick={handleDeleteAccount}
              className="min-h-[42px] px-4 rounded-xl bg-[#DC2626] text-white text-xs font-semibold disabled:opacity-50"
            >
              {deletingAccount ? 'Deleting...' : 'Confirm Permanent Deletion'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="min-h-[42px] px-4 rounded-xl border border-[#E7C9D2] bg-white text-xs font-semibold text-[#5C474E]"
            >
              Cancel
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
