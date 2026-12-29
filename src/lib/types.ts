export type AppView =
  | 'dashboard'
  | 'documents'
  | 'tutor'
  | 'voice'
  | 'flashcards'
  | 'exams'
  | 'community'
  | 'marketplace'
  | 'profile';

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: string;
  university: string;
  major: string;
  studyYear: string;
  knowledgeLevel: 'foundational' | 'undergraduate' | 'graduate';
  bio: string;
  avatarUrl: string | null;
  streakCount: number;
  longestStreak: number;
  lastStudyDate: string | null;
  createdAt: string;
}

export interface DocumentSummary {
  id: string;
  title: string;
  subject: string;
  pageCount: number;
  wordCount: number;
  status: 'processing' | 'analyzing' | 'ready' | 'error';
  summaryPreview: string;
  fileUrl: string | null;
  chapterCount: number;
  conceptCount: number;
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentDetail {
  id: string;
  title: string;
  subject: string;
  pageCount: number;
  wordCount: number;
  status: string;
  summary: string;
  simplifiedExplanation: string;
  errorMessage: string;
  fileUrl: string | null;
  createdAt: string;
  updatedAt: string;
  chapters: {
    id: string;
    orderIndex: number;
    title: string;
    pageStart: number;
    pageEnd: number;
    summary: string;
    keyTopics: string[];
  }[];
  concepts: {
    id: string;
    kind: 'definition' | 'formula' | 'concept';
    term: string;
    explanation: string;
    formula: string;
    pageNumber: number;
  }[];
  pages: {
    pageNumber: number;
    content: string;
  }[];
}

export interface TutorConversation {
  id: string;
  documentId: string | null;
  documentTitle: string | null;
  documentSubject?: string | null;
  title: string;
  knowledgeLevel: 'foundational' | 'undergraduate' | 'graduate';
  createdAt: string;
  updatedAt: string;
}

export interface TutorMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachmentUrl: string | null;
  attachmentName: string;
  attachmentMime: string;
  citedPages: number[];
  isVoice: boolean;
  createdAt: string;
}

export interface FlashcardDeck {
  id: string;
  ownerId: string;
  documentId: string | null;
  documentTitle: string | null;
  title: string;
  subject: string;
  description: string;
  isShared: boolean;
  totalCards: number;
  masteredCards: number;
  dueCards: number;
  createdAt: string;
  updatedAt: string;
}

export interface Flashcard {
  id: string;
  deckId: string;
  front: string;
  back: string;
  hint: string;
  sourcePage: number | null;
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  nextReviewAt: string;
  lastRating: number | null;
  mastered: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ExamSummary {
  id: string;
  documentId: string | null;
  title: string;
  subject: string;
  difficulty: string;
  status: 'in_progress' | 'graded';
  totalPoints: number;
  earnedPoints: number;
  percentage: number;
  questionCount: number;
  weakTopics: string[];
  timeLimitMinutes: number;
  submittedAt: string | null;
  createdAt: string;
}

export interface ExamDetail extends Omit<ExamSummary, 'questionCount'> {
  summaryFeedback: string;
  questions: {
    id: string;
    orderIndex: number;
    questionType: 'mcq' | 'theory';
    topic: string;
    prompt: string;
    options: string[];
    correctAnswer?: string;
    rubric?: string;
    sourcePage: number | null;
    maxPoints: number;
    userAnswer: string;
    earnedPoints: number;
    isCorrect: boolean | null;
    feedback: string;
  }[];
}

export interface CommunityPost {
  id: string;
  authorId: string;
  authorName: string;
  authorMajor: string;
  authorUniversity: string;
  authorAvatarUrl: string | null;
  groupId: string | null;
  groupName: string | null;
  title: string;
  body: string;
  subject: string;
  codeSnippet: string;
  codeLanguage: string;
  attachmentUrl: string | null;
  attachmentName: string;
  attachmentMime: string;
  sharedDeck: {
    id: string;
    title: string;
    subject: string;
    cardCount: number;
  } | null;
  likesCount: number;
  commentCount: number;
  liked: boolean;
  bookmarked: boolean;
  createdAt: string;
}

export interface PostComment {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorAvatarUrl: string | null;
  parentCommentId: string | null;
  body: string;
  attachmentUrl: string | null;
  attachmentName: string;
  createdAt: string;
}

export interface StudyGroup {
  id: string;
  creatorId: string;
  name: string;
  subject: string;
  description: string;
  visibility: 'public' | 'private';
  inviteCode: string | null;
  memberCount: number;
  isMember: boolean;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  roomType: 'group' | 'booking';
  roomId: string;
  senderId: string;
  senderName: string;
  senderAvatarUrl?: string | null;
  body: string;
  createdAt: string;
}

export interface TutorProfile {
  id: string;
  userId: string;
  displayName: string;
  university: string;
  major: string;
  avatarUrl: string | null;
  headline: string;
  bio: string;
  subjects: string[];
  hourlyRate: number;
  currency: string;
  credentials: string;
  availabilityNote: string;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  verificationNote: string;
  avgRating: number | null;
  reviewCount: number;
  createdAt: string;
}

export interface PaymentRequest {
  id: string;
  amount: number;
  currency: string;
  paymentUrl: string;
  instructions: string;
  status: 'requested' | 'paid' | 'refunded';
  paidAt: string | null;
  createdAt: string;
}

export interface TutorBooking {
  id: string;
  studentId: string;
  studentName: string;
  tutorProfileId: string;
  tutorUserId: string;
  tutorName: string;
  isTutorView: boolean;
  subject: string;
  scheduledStart: string;
  durationMinutes: number;
  estimatedAmount: number;
  currency: string;
  notes: string;
  meetingUrl: string;
  status: 'requested' | 'confirmed' | 'completed' | 'cancelled';
  payments: PaymentRequest[];
  review: { id: string; rating: number; comment: string } | null;
  createdAt: string;
}

export interface DashboardSummary {
  todayMinutes: number;
  weeklyStudy: { date: string; label: string; minutes: number }[];
  streakCount: number;
  longestStreak: number;
  documentCount: number;
  flashcards: { total: number; mastered: number; due: number };
  exams: {
    completedCount: number;
    averageScore: number | null;
    trend: { id: string; title: string; subject: string; percentage: number; date: string }[];
  };
  subjectPerformance: {
    subject: string;
    avgScore: number | null;
    cardCount: number;
    docCount: number;
  }[];
  weakTopics: { topic: string; count: number }[];
  upcomingSessions: {
    id: string;
    subject: string;
    scheduledStart: string;
    durationMinutes: number;
    status: string;
    meetingUrl: string;
    withName: string;
    isTutor: boolean;
  }[];
  recommendations: { title: string; detail: string; action: string; view: AppView }[];
}
