
export interface BibleBook {
  name: string;
  chapters: number;
  testament: 'Old' | 'New';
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
  translation_name: string;
}

export interface DailyStudy {
  title: string;
  verse: string;
  devotional: string;
  keyInsights: string[];
  prayer: string;
  timestamp: number;
}

export type QuizDifficulty = 'Easy' | 'Medium' | 'Hard';

export interface QuizQuestion {
  question: string;
  options: string[];
  correctAnswerIndex: number;
  explanation: string;
  difficulty?: QuizDifficulty;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export enum AppTab {
  Home = 'home',
  Bible = 'bible',
  Search = 'search',
  Quiz = 'quiz',
  Chat = 'chat'
}

export type Translation = 'kjv' | 'web' | 'bbe' | 'almeida';

export interface SearchResult {
  reference: string;
  text: string;
}

export interface CrossReference {
  reference: string;
  reason: string;
  text?: string;
}
