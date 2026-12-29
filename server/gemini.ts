import { GoogleGenAI } from '@google/genai';

const USER_AGENT_HEADER = { 'User-Agent': 'aistudio-build' };

// Core Interactions API client (Gemini Helium)
export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: USER_AGENT_HEADER },
});

// Dedicated v1beta client for Audio Transcription & TTS
export const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: USER_AGENT_HEADER },
});

// Dedicated v1beta client for Gemini Live real-time voice
export const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: USER_AGENT_HEADER },
});

export function extractGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 503,
      message: 'The AI service key is unavailable or invalid. Please check your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'AI rate limit reached. Please wait a moment and try again.',
    };
  }
  return {
    status: 502,
    message: raw.length > 220 ? 'The AI request failed. Please try again.' : raw,
  };
}

export interface DocumentAnalysisResult {
  subject: string;
  summary: string;
  simplifiedExplanation: string;
  chapters: {
    title: string;
    pageStart: number;
    pageEnd: number;
    summary: string;
    keyTopics: string[];
  }[];
  concepts: {
    kind: 'definition' | 'formula' | 'concept';
    term: string;
    explanation: string;
    formula: string;
    pageNumber: number;
  }[];
}

export async function analyzeDocumentContent(params: {
  title: string;
  pageCount: number;
  excerpt: string;
}): Promise<DocumentAnalysisResult> {
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are an expert university academic analyst. Extract an accurate, structured study guide from the provided document pages. Always cite real page numbers from the [Page X] markers. Do not fabricate information not supported by the text.',
    input: `Document Title: ${params.title}\nTotal Pages: ${params.pageCount}\n\nAnalyze the following document text and return structured chapters, summary, simplified explanation, definitions, formulas, and core concepts:\n\n${params.excerpt}`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: 'Short academic subject name, e.g. Linear Algebra, Macroeconomics, Organic Chemistry.' },
          summary: { type: 'string', description: 'Comprehensive multi-paragraph academic summary covering main thesis, arguments, methods, and conclusions.' },
          simplifiedExplanation: { type: 'string', description: 'Clear, accessible plain-English explanation of the core ideas using analogies and step-by-step clarity.' },
          chapters: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                pageStart: { type: 'integer' },
                pageEnd: { type: 'integer' },
                summary: { type: 'string' },
                keyTopics: { type: 'array', items: { type: 'string' } },
              },
              required: ['title', 'pageStart', 'pageEnd', 'summary', 'keyTopics'],
            },
          },
          concepts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', description: 'One of: definition, formula, concept' },
                term: { type: 'string' },
                explanation: { type: 'string' },
                formula: { type: 'string', description: 'Mathematical formula or equation if applicable, otherwise empty string.' },
                pageNumber: { type: 'integer' },
              },
              required: ['kind', 'term', 'explanation', 'formula', 'pageNumber'],
            },
          },
        },
        required: ['subject', 'summary', 'simplifiedExplanation', 'chapters', 'concepts'],
      },
    },
  });

  const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
  return {
    subject: String(parsed.subject || 'General'),
    summary: String(parsed.summary || ''),
    simplifiedExplanation: String(parsed.simplifiedExplanation || ''),
    chapters: Array.isArray(parsed.chapters)
      ? parsed.chapters.map((c: Record<string, unknown>) => ({
          title: String(c.title || 'Section'),
          pageStart: Math.max(1, Math.min(params.pageCount, Number(c.pageStart) || 1)),
          pageEnd: Math.max(1, Math.min(params.pageCount, Number(c.pageEnd) || 1)),
          summary: String(c.summary || ''),
          keyTopics: Array.isArray(c.keyTopics) ? c.keyTopics.map((t) => String(t)).slice(0, 8) : [],
        }))
      : [],
    concepts: Array.isArray(parsed.concepts)
      ? parsed.concepts.map((c: Record<string, unknown>) => {
          const rawKind = String(c.kind || 'concept').toLowerCase();
          const kind: 'definition' | 'formula' | 'concept' =
            rawKind === 'definition' || rawKind === 'formula' ? rawKind : 'concept';
          return {
            kind,
            term: String(c.term || ''),
            explanation: String(c.explanation || ''),
            formula: String(c.formula || ''),
            pageNumber: Math.max(1, Math.min(params.pageCount, Number(c.pageNumber) || 1)),
          };
        })
      : [],
  };
}

export async function generateFlashcardsFromText(params: {
  title: string;
  excerpt: string;
  count: number;
  focus?: string;
}): Promise<{ front: string; back: string; hint: string; sourcePage: number }[]> {
  const focusClause = params.focus ? `Focus especially on: ${params.focus}.` : '';
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are an academic learning designer creating high-yield spaced-repetition flashcards for university students. Keep fronts crisp and testable, backs accurate and concise, hints helpful without giving away the answer, and cite the source [Page X] number.',
    input: `Create ${params.count} flashcards from "${params.title}". ${focusClause}\n\n${params.excerpt}`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            front: { type: 'string' },
            back: { type: 'string' },
            hint: { type: 'string' },
            sourcePage: { type: 'integer' },
          },
          required: ['front', 'back', 'hint', 'sourcePage'],
        },
      },
    },
  });

  const arr = JSON.parse(interaction.output_text?.trim() || '[]');
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, params.count).map((item: Record<string, unknown>) => ({
    front: String(item.front || '').trim(),
    back: String(item.back || '').trim(),
    hint: String(item.hint || '').trim(),
    sourcePage: Math.max(1, Number(item.sourcePage) || 1),
  })).filter((c) => c.front && c.back);
}

export interface GeneratedQuestion {
  questionType: 'mcq' | 'theory';
  topic: string;
  prompt: string;
  options: string[];
  correctAnswer: string;
  rubric: string;
  sourcePage: number | null;
  maxPoints: number;
}

export async function generateExamQuestions(params: {
  title: string;
  subject: string;
  difficulty: string;
  mcqCount: number;
  theoryCount: number;
  excerpt?: string;
  topicFocus?: string;
}): Promise<GeneratedQuestion[]> {
  const sourceText = params.excerpt
    ? `Source Material ("${params.title}"):\n${params.excerpt}`
    : `Topic: ${params.topicFocus || params.title} (${params.subject})`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are a university professor designing a fair, rigorous exam. Generate exact requested counts of multiple-choice ("mcq") and short-answer/essay theory ("theory") questions. For mcq, provide exactly 4 distinct options and set correctAnswer to the exact text of the winning option. For theory, provide an empty options array, a clear model answer in correctAnswer, and concrete grading points in rubric. Set sourcePage to the cited [Page X] integer or 0 if not from a document.',
    input: `Difficulty: ${params.difficulty}\nRequired MCQ count: ${params.mcqCount} (1 point each)\nRequired Theory count: ${params.theoryCount} (4 points each)\n${params.topicFocus ? `Focus areas: ${params.topicFocus}\n` : ''}\n${sourceText}`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            questionType: { type: 'string', description: 'mcq or theory' },
            topic: { type: 'string' },
            prompt: { type: 'string' },
            options: { type: 'array', items: { type: 'string' } },
            correctAnswer: { type: 'string' },
            rubric: { type: 'string' },
            sourcePage: { type: 'integer' },
          },
          required: ['questionType', 'topic', 'prompt', 'options', 'correctAnswer', 'rubric', 'sourcePage'],
        },
      },
    },
  });

  const arr = JSON.parse(interaction.output_text?.trim() || '[]');
  if (!Array.isArray(arr)) return [];
  return arr.map((q: Record<string, unknown>) => {
    const qType: 'mcq' | 'theory' = String(q.questionType || 'mcq').toLowerCase() === 'theory' ? 'theory' : 'mcq';
    const rawPage = Number(q.sourcePage) || 0;
    return {
      questionType: qType,
      topic: String(q.topic || params.subject || 'General'),
      prompt: String(q.prompt || ''),
      options: qType === 'mcq' && Array.isArray(q.options) ? q.options.map((o) => String(o)).slice(0, 4) : [],
      correctAnswer: String(q.correctAnswer || ''),
      rubric: String(q.rubric || ''),
      sourcePage: rawPage > 0 ? rawPage : null,
      maxPoints: qType === 'theory' ? 4 : 1,
    };
  }).filter((q) => q.prompt);
}

export async function gradeExamSubmission(params: {
  title: string;
  items: {
    id: string;
    questionType: string;
    topic: string;
    prompt: string;
    correctAnswer: string;
    rubric: string;
    userAnswer: string;
    maxPoints: number;
    isCorrectMcq?: boolean;
  }[];
}): Promise<{
  grades: { id: string; earnedPoints: number; isCorrect: boolean; feedback: string }[];
  weakTopics: string[];
  summaryFeedback: string;
}> {
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are a careful, encouraging university grader. For MCQ items, keep the already-computed correctness and explain clearly why the correct answer is right and why the chosen answer was right or wrong. For theory items, grade objectively from 0 to maxPoints using the rubric and give constructive step-by-step feedback. List weakTopics where the student missed significant points, and provide a concise overall summaryFeedback.',
    input: JSON.stringify({ examTitle: params.title, questions: params.items }),
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          grades: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                earnedPoints: { type: 'number' },
                isCorrect: { type: 'boolean' },
                feedback: { type: 'string' },
              },
              required: ['id', 'earnedPoints', 'isCorrect', 'feedback'],
            },
          },
          weakTopics: { type: 'array', items: { type: 'string' } },
          summaryFeedback: { type: 'string' },
        },
        required: ['grades', 'weakTopics', 'summaryFeedback'],
      },
    },
  });

  const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
  return {
    grades: Array.isArray(parsed.grades) ? parsed.grades : [],
    weakTopics: Array.isArray(parsed.weakTopics) ? parsed.weakTopics.map((t: unknown) => String(t)) : [],
    summaryFeedback: String(parsed.summaryFeedback || ''),
  };
}

export async function transcribeAudioBuffer(base64Audio: string, mimeType: string): Promise<string> {
  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      {
        type: 'audio',
        data: base64Audio,
        mime_type: mimeType,
      },
      {
        type: 'text',
        text: 'Transcribe this speech accurately into plain text without commentary.',
      },
    ],
    store: false,
  });
  return (interaction.output_text || '').trim();
}

export async function synthesizeSpeechWav(text: string, voice = 'Kore'): Promise<{ base64Wav: string; mimeType: string }> {
  const allowedVoices = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);
  const safeVoice = allowedVoices.has(voice) ? voice : 'Kore';
  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-lite-tts',
    input: [
      {
        type: 'text',
        text: text.slice(0, 3200),
        annotations: [
          {
            type: 'speech_metadata',
            style: 'Warm, clear, articulate university tutor',
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: 'en-US',
          voice: safeVoice,
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('No audio returned from speech synthesizer.');
  }
  return {
    base64Wav: audio.data,
    mimeType: audio.mime_type || 'audio/wav',
  };
}
