
export interface BibleBook {
  name: string;
  chapters: number;
}

export interface Verse {
  book_id: string;
  book_name: string;
  chapter: number;
  verse: number;
  text: string;
}

export interface ChapterData {
  reference: string;
  verses: Verse[];
  text: string;
}

export interface DailyStudy {
  title: string;
  verse: string;
  devotional: string;
  keyInsights: string[];
  prayer: string;
  timestamp: number;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctAnswerIndex: number;
  explanation: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export enum AppTab {
  Home = 'home',
  Bible = 'bible',
  Study = 'study',
  Quiz = 'quiz',
  Chat = 'chat'
}
