
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { GoogleGenAI, Type, Modality } from "@google/genai";
import { AppTab, DailyStudy, QuizQuestion, ChatMessage, ChapterData, Translation, SearchResult, CrossReference, QuizDifficulty } from './types';
import { BIBLE_BOOKS, TRANSLATIONS } from './constants';

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

// Audio Decoding Helpers
function decode(base64: string) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AppTab>(AppTab.Home);
  const [selectedBook, setSelectedBook] = useState(BIBLE_BOOKS[0]);
  const [selectedChapter, setSelectedChapter] = useState(1);
  const [chapterData, setChapterData] = useState<ChapterData | null>(null);
  const [parallelData, setParallelData] = useState<ChapterData | null>(null);
  const [dailyStudy, setDailyStudy] = useState<DailyStudy | null>(null);
  const [loading, setLoading] = useState(false);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  
  // Customization state
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('theme') === 'dark');
  const [fontSize, setFontSize] = useState(() => Number(localStorage.getItem('fontSize')) || 18);
  const [primaryTranslation, setPrimaryTranslation] = useState<Translation>(() => (localStorage.getItem('translation') as Translation) || 'kjv');
  const [parallelTranslation, setParallelTranslation] = useState<Translation | null>(null);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  
  // Fix: Added missing userInput state to resolve 'Cannot find name' errors
  const [userInput, setUserInput] = useState('');
  
  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [testamentFilter, setTestamentFilter] = useState<'All' | 'Old' | 'New'>('All');
  const [searchLoading, setSearchLoading] = useState(false);

  // Persistence
  const [highlights, setHighlights] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [editingNoteVerse, setEditingNoteVerse] = useState<string | null>(null);
  const [currentNoteText, setCurrentNoteText] = useState('');
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  // Cross References state
  const [crossRefs, setCrossRefs] = useState<CrossReference[]>([]);
  const [activeCrossRefVerse, setActiveCrossRefVerse] = useState<string | null>(null);
  const [loadingCrossRefs, setLoadingCrossRefs] = useState(false);

  // Quiz state
  const [quizDifficulty, setQuizDifficulty] = useState<QuizDifficulty>('Medium');
  const [quiz, setQuiz] = useState<QuizQuestion[] | null>(null);
  const [currentQuizIndex, setCurrentQuizIndex] = useState(0);
  const [answeredIndex, setAnsweredIndex] = useState<number | null>(null);
  const [quizScore, setQuizScore] = useState(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('theme', darkMode ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem('fontSize', fontSize.toString());
  }, [fontSize]);

  useEffect(() => {
    localStorage.setItem('translation', primaryTranslation);
  }, [primaryTranslation]);

  useEffect(() => {
    const savedHighlights = localStorage.getItem('scripture_highlights');
    if (savedHighlights) {
      try { setHighlights(JSON.parse(savedHighlights)); } catch (e) { console.error(e); }
    }
    const savedNotes = localStorage.getItem('scripture_notes');
    if (savedNotes) {
      try { setNotes(JSON.parse(savedNotes)); } catch (e) { console.error(e); }
    }
    
    // Load cached daily study immediately
    const savedDailyStudy = localStorage.getItem('daily_study');
    if (savedDailyStudy) {
      try { setDailyStudy(JSON.parse(savedDailyStudy)); } catch (e) { console.error(e); }
    }
    
    // Fetch fresh study if online
    if (navigator.onLine) {
      fetchDailyStudy();
    }
  }, []);

  useEffect(() => {
    localStorage.setItem('scripture_highlights', JSON.stringify(highlights));
  }, [highlights]);

  useEffect(() => {
    localStorage.setItem('scripture_notes', JSON.stringify(notes));
  }, [notes]);

  useEffect(() => {
    if (activeTab === AppTab.Bible) {
      fetchBibleContent();
    }
  }, [selectedBook, selectedChapter, activeTab, primaryTranslation, parallelTranslation]);

  // Scroll to bottom of chat history when messages are added
  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatHistory]);

  const fetchBibleContent = async () => {
    setLoading(true);
    try {
      const primaryUrl = `https://bible-api.com/${selectedBook.name}+${selectedChapter}?translation=${primaryTranslation}`;
      const primaryRes = await fetch(primaryUrl);
      const primaryJson = await primaryRes.json();
      setChapterData(primaryJson);

      if (parallelTranslation) {
        const parallelUrl = `https://bible-api.com/${selectedBook.name}+${selectedChapter}?translation=${parallelTranslation}`;
        const parallelRes = await fetch(parallelUrl);
        const parallelJson = await parallelRes.json();
        setParallelData(parallelJson);
      } else {
        setParallelData(null);
      }
    } catch (error) {
      console.error("Error fetching Bible data:", error);
      if (isOffline) {
        setCopyFeedback("Viewing Cached Chapter");
        setTimeout(() => setCopyFeedback(null), 3000);
      }
    } finally {
      setLoading(false);
    }
  };

  const fetchCrossRefs = async (verseKey: string, verseText: string) => {
    if (isOffline) {
      setCopyFeedback("Cross-references require internet connection");
      setTimeout(() => setCopyFeedback(null), 3000);
      return;
    }
    setLoadingCrossRefs(true);
    setActiveCrossRefVerse(verseKey);
    setCrossRefs([]);

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: `Provide 5 profound Bible cross-references for "${verseKey}" which says: "${verseText}". Explain the thematic or theological connection for each.`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                reference: { type: Type.STRING },
                reason: { type: Type.STRING },
              },
              required: ["reference", "reason"]
            }
          }
        }
      });
      
      const refs = JSON.parse(response.text || '[]');
      setCrossRefs(refs);
    } catch (error) {
      console.error("Error fetching cross refs:", error);
      setActiveCrossRefVerse(null);
    } finally {
      setLoadingCrossRefs(false);
    }
  };

  const handleSearch = async () => {
    if (isOffline) {
      setCopyFeedback("Search requires internet connection");
      setTimeout(() => setCopyFeedback(null), 3000);
      return;
    }
    if (!searchQuery.trim()) return;
    setSearchLoading(true);
    try {
      const prompt = `Search the Bible for verses related to: "${searchQuery}". 
      Filter scope: ${testamentFilter}.
      Return a list of up to 10 relevant Bible references (e.g., "John 3:16") and their brief text.
      Focus on finding exact matches if it looks like a verse reference, or topical matches if it's a keyword.`;

      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                reference: { type: Type.STRING },
                text: { type: Type.STRING }
              },
              required: ["reference", "text"]
            }
          }
        }
      });
      
      const results = JSON.parse(response.text || '[]');
      setSearchResults(results);
    } catch (error) {
      console.error("Search error:", error);
    } finally {
      setSearchLoading(false);
    }
  };

  const navigateChapter = (dir: 'next' | 'prev') => {
    if (dir === 'next') {
      if (selectedChapter < selectedBook.chapters) {
        setSelectedChapter(prev => prev + 1);
      } else {
        const bookIdx = BIBLE_BOOKS.findIndex(b => b.name === selectedBook.name);
        if (bookIdx < BIBLE_BOOKS.length - 1) {
          setSelectedBook(BIBLE_BOOKS[bookIdx + 1]);
          setSelectedChapter(1);
        }
      }
    } else {
      if (selectedChapter > 1) {
        setSelectedChapter(prev => prev - 1);
      } else {
        const bookIdx = BIBLE_BOOKS.findIndex(b => b.name === selectedBook.name);
        if (bookIdx > 0) {
          const prevBook = BIBLE_BOOKS[bookIdx - 1];
          setSelectedBook(prevBook);
          setSelectedChapter(prevBook.chapters);
        }
      }
    }
  };

  const toggleHighlight = (verseKey: string) => {
    setHighlights(prev => 
      prev.includes(verseKey) 
        ? prev.filter(k => k !== verseKey) 
        : [...prev, verseKey]
    );
  };

  const copyVerse = async (e: React.MouseEvent, verse: any) => {
    e.stopPropagation();
    const reference = `${verse.book_name} ${verse.chapter}:${verse.verse}`;
    const textToCopy = `${reference} - ${verse.text.trim()}`;
    
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopyFeedback(`Copied ${reference}`);
      setTimeout(() => setCopyFeedback(null), 2000);
    } catch (err) {
      console.error('Failed to copy text: ', err);
    }
  };

  const playTTS = async (text: string, label: string) => {
    if (isOffline) {
      setCopyFeedback("Audio requires internet connection");
      setTimeout(() => setCopyFeedback(null), 3000);
      return;
    }
    if (isPlaying) {
      currentSourceRef.current?.stop();
      setIsPlaying(false);
      return;
    }

    setIsPlaying(true);
    setCopyFeedback(`Reading ${label}...`);
    
    try {
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash-preview-tts",
        contents: [{ parts: [{ text: `Read this scripture clearly and solemnly: ${text}` }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio) {
        if (!audioContextRef.current) {
          audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
        }
        const ctx = audioContextRef.current;
        const audioBuffer = await decodeAudioData(decode(base64Audio), ctx, 24000, 1);
        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ctx.destination);
        source.onended = () => {
          setIsPlaying(false);
          setCopyFeedback(null);
        };
        currentSourceRef.current = source;
        source.start();
      }
    } catch (error) {
      console.error("TTS Error:", error);
      setIsPlaying(false);
      setCopyFeedback("Error playing audio");
      setTimeout(() => setCopyFeedback(null), 2000);
    }
  };

  const fetchDailyStudy = async () => {
    if (isOffline) return;
    setLoading(true);
    const today = new Date().toDateString();
    
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: `Generate a daily Bible study for today (${today}). Include a focus verse, a devotional message, 3 key insights, and a short prayer.`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              verse: { type: Type.STRING },
              devotional: { type: Type.STRING },
              keyInsights: { type: Type.ARRAY, items: { type: Type.STRING } },
              prayer: { type: Type.STRING },
            },
            required: ["title", "verse", "devotional", "keyInsights", "prayer"]
          }
        }
      });
      
      const study = JSON.parse(response.text || '{}');
      const studyWithTimestamp = { ...study, timestamp: Date.now() };
      setDailyStudy(studyWithTimestamp);
      localStorage.setItem('daily_study', JSON.stringify(studyWithTimestamp));
    } catch (error) {
      console.error("Error generating daily study:", error);
    } finally {
      setLoading(false);
    }
  };

  const generateQuiz = async () => {
    if (isOffline) {
      setCopyFeedback("Quiz generation requires internet connection");
      setTimeout(() => setCopyFeedback(null), 3000);
      return;
    }
    setLoading(true);
    try {
      const difficultyPrompt = quizDifficulty === 'Easy' 
        ? "Generate 5 multiple-choice questions about basic Bible stories, figures, and well-known events. Keep language simple."
        : quizDifficulty === 'Medium'
        ? "Generate 5 multiple-choice questions about biblical history, parables, and thematic context."
        : "Generate 5 multiple-choice questions about complex biblical theology, original language nuances (Greek/Hebrew), and obscure historical context.";

      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: difficultyPrompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                question: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctAnswerIndex: { type: Type.INTEGER },
                explanation: { type: Type.STRING },
              },
              required: ["question", "options", "correctAnswerIndex", "explanation"]
            }
          }
        }
      });
      
      const quizData = JSON.parse(response.text || '[]');
      setQuiz(quizData);
      setCurrentQuizIndex(0);
      setAnsweredIndex(null);
      setQuizScore(0);
    } catch (error) {
      console.error("Error generating quiz:", error);
    } finally {
      setLoading(false);
    }
  };

  const parseVerseAndNavigate = (verseStr: string) => {
    const regex = /^(\d?\s?[A-Za-z\s]+)\s(\d+):?(\d+)?/;
    const match = verseStr.match(regex);
    
    if (match) {
      const bookName = match[1].trim();
      const chapterNum = parseInt(match[2]);
      
      const book = BIBLE_BOOKS.find(b => b.name.toLowerCase() === bookName.toLowerCase());
      if (book) {
        setSelectedBook(book);
        setSelectedChapter(chapterNum);
        setActiveTab(AppTab.Bible);
      }
    }
  };

  const exportUserData = () => {
    const data = { highlights, notes };
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `scripturepath_backup_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setCopyFeedback("Data Exported");
    setTimeout(() => setCopyFeedback(null), 2000);
  };

  const importUserData = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = JSON.parse(event.target?.result as string);
        if (data.highlights) setHighlights(data.highlights);
        if (data.notes) setNotes(data.notes);
        setCopyFeedback("Data Imported Successfully");
        setTimeout(() => setCopyFeedback(null), 2000);
      } catch (err) {
        setCopyFeedback("Invalid Backup File");
        setTimeout(() => setCopyFeedback(null), 2000);
      }
    };
    reader.readAsText(file);
  };

  const renderTabContent = () => {
    switch (activeTab) {
      case AppTab.Home:
        return (
          <div className="max-w-3xl mx-auto space-y-10 animate-fadeIn dark:text-stone-200">
            {isOffline && (
              <div className="bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-100 p-4 rounded-2xl flex items-center justify-between text-xs font-bold tracking-widest border border-amber-200 dark:border-amber-900">
                <span>OFFLINE MODE • VIEWING CACHED STUDY</span>
                <span className="opacity-50">Reconnect for fresh devotionals</span>
              </div>
            )}
            {dailyStudy ? (
              <>
                <div className="relative overflow-hidden bg-stone-900 rounded-3xl p-8 md:p-10 shadow-2xl border border-stone-800 group dark:bg-stone-950">
                   <div className="absolute top-0 right-0 p-8 opacity-10 group-hover:opacity-20 transition-opacity">
                      <span className="text-8xl font-serif">"</span>
                   </div>
                   <div className="relative z-10">
                      <div className="flex items-center gap-2 mb-6">
                        <span className="w-2 h-2 bg-amber-400 rounded-full animate-pulse"></span>
                        <h2 className="text-amber-400/80 uppercase tracking-[0.2em] text-[10px] font-bold">Verse of the Day</h2>
                      </div>
                      <p className="text-2xl md:text-3xl font-serif text-stone-50 leading-tight mb-8">
                        {dailyStudy.verse}
                      </p>
                      <button 
                        onClick={() => parseVerseAndNavigate(dailyStudy.verse)}
                        className="flex items-center gap-2 text-stone-400 hover:text-amber-400 text-xs font-semibold uppercase tracking-widest transition-colors"
                      >
                        Read Full Chapter 
                        <span className="text-lg">→</span>
                      </button>
                   </div>
                </div>

                <div className="bg-white p-8 md:p-12 rounded-2xl shadow-sm border border-stone-200 dark:bg-stone-900 dark:border-stone-800">
                  <h1 className="text-4xl font-serif font-bold text-stone-800 mb-8 leading-tight dark:text-stone-100">{dailyStudy.title}</h1>
                  <div className="prose prose-stone max-w-none text-stone-600 leading-relaxed font-serif text-lg space-y-6 dark:text-stone-300">
                    {dailyStudy.devotional.split('\n').map((p, i) => p.trim() && <p key={i}>{p}</p>)}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div className="bg-stone-50 p-8 rounded-2xl border border-stone-200 dark:bg-stone-800 dark:border-stone-700">
                    <h3 className="font-bold text-stone-800 mb-6 text-sm uppercase tracking-widest dark:text-stone-100">Key Insights</h3>
                    <ul className="space-y-4">
                      {dailyStudy.keyInsights.map((insight, i) => (
                        <li key={i} className="text-stone-600 flex items-start leading-relaxed text-sm dark:text-stone-300">
                          <span className="text-amber-500 mr-3 mt-1 flex-shrink-0">•</span> {insight}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="bg-amber-50 text-stone-800 p-8 rounded-2xl border border-amber-100/50 dark:bg-amber-900/10 dark:border-amber-900/30 dark:text-amber-100">
                    <h3 className="font-bold mb-6 text-sm uppercase tracking-widest">Closing Prayer</h3>
                    <p className="italic leading-relaxed font-serif text-lg">
                      {dailyStudy.prayer}
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center py-32 text-stone-400">
                <div className="relative w-16 h-16 mb-6">
                  <div className="absolute inset-0 border-4 border-stone-100 dark:border-stone-800 rounded-full"></div>
                  <div className="absolute inset-0 border-4 border-stone-800 dark:border-stone-100 rounded-full border-t-transparent animate-spin"></div>
                </div>
                <p className="font-medium tracking-wide">{isOffline ? "No cached study available. Reconnect to generate one." : "Preparing today's study..."}</p>
              </div>
            )}
          </div>
        );

      case AppTab.Bible:
        return (
          <div className="max-w-6xl mx-auto flex flex-col lg:flex-row gap-8">
            <div className="flex-1">
              {/* Toolbar */}
              <div className="flex flex-wrap gap-4 mb-8 bg-white/80 dark:bg-stone-900/80 backdrop-blur-md p-4 rounded-2xl shadow-sm border border-stone-100 dark:border-stone-800 sticky top-4 z-20">
                <select 
                  value={selectedBook.name}
                  onChange={(e) => {
                    const book = BIBLE_BOOKS.find(b => b.name === e.target.value);
                    if (book) {
                      setSelectedBook(book);
                      setSelectedChapter(1);
                    }
                  }}
                  className="bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl px-4 py-2.5 focus:ring-2 focus:ring-amber-400 outline-none text-sm font-medium dark:text-stone-200"
                >
                  {BIBLE_BOOKS.map(b => <option key={b.name} value={b.name}>{b.name}</option>)}
                </select>
                <select
                  value={selectedChapter}
                  onChange={(e) => setSelectedChapter(parseInt(e.target.value))}
                  className="bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl px-4 py-2.5 focus:ring-2 focus:ring-amber-400 outline-none text-sm font-medium dark:text-stone-200"
                >
                  {Array.from({ length: selectedBook.chapters }, (_, i) => i + 1).map(c => (
                    <option key={c} value={c}>Chapter {c}</option>
                  ))}
                </select>

                <div className="flex items-center gap-2 px-2 border-l border-stone-200 dark:border-stone-700">
                  <button onClick={() => setFontSize(Math.max(12, fontSize - 2))} className="p-2 hover:bg-stone-100 dark:hover:bg-stone-800 rounded-lg text-stone-500">A-</button>
                  <span className="text-xs text-stone-400 font-bold">{fontSize}px</span>
                  <button onClick={() => setFontSize(Math.min(32, fontSize + 2))} className="p-2 hover:bg-stone-100 dark:hover:bg-stone-800 rounded-lg text-stone-500">A+</button>
                </div>

                <select
                  value={primaryTranslation}
                  onChange={(e) => setPrimaryTranslation(e.target.value as Translation)}
                  className="bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl px-4 py-2.5 text-sm font-medium dark:text-stone-200"
                >
                  {TRANSLATIONS.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>

                <button 
                  onClick={() => setParallelTranslation(parallelTranslation ? null : (primaryTranslation === 'kjv' ? 'web' : 'kjv'))}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all border ${parallelTranslation ? 'bg-amber-400 border-amber-500 text-stone-900' : 'bg-stone-100 dark:bg-stone-800 dark:border-stone-700 text-stone-600 dark:text-stone-400'}`}
                >
                  {parallelTranslation ? '✕ DISABLE PARALLEL' : '⚡ PARALLEL VIEW'}
                </button>

                <div className="flex-1"></div>
                {copyFeedback && <span className="text-emerald-600 text-[10px] font-bold uppercase tracking-widest animate-pulse self-center">{copyFeedback}</span>}
                {isOffline && <span className="text-amber-600 text-[10px] font-bold uppercase tracking-widest self-center px-2 border border-amber-100 rounded-lg">Offline Mode</span>}
              </div>

              {/* Reading Pane */}
              <div className={`grid ${parallelTranslation ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'} gap-8 animate-fadeIn`}>
                <div className="bg-white dark:bg-stone-900 p-8 md:p-12 rounded-3xl shadow-sm border border-stone-200 dark:border-stone-800 font-serif overflow-hidden">
                  <h1 className="text-3xl font-bold text-stone-800 dark:text-stone-100 mb-8 text-center">{chapterData?.reference} ({primaryTranslation.toUpperCase()})</h1>
                  <div style={{ fontSize: `${fontSize}px` }} className="space-y-6 leading-[1.8] text-stone-700 dark:text-stone-300">
                    {chapterData?.verses.map(v => renderVerse(v))}
                  </div>
                  {!chapterData && isOffline && (
                    <div className="text-center py-10">
                      <p className="text-stone-400 text-sm">Chapter not cached. Reconnect to download.</p>
                    </div>
                  )}
                </div>

                {parallelTranslation && (
                  <div className="bg-stone-50 dark:bg-stone-950 p-8 md:p-12 rounded-3xl shadow-sm border border-stone-200 dark:border-stone-800 font-serif opacity-90">
                    <h1 className="text-3xl font-bold text-stone-800 dark:text-stone-100 mb-8 text-center">{parallelData?.reference} ({parallelTranslation.toUpperCase()})</h1>
                    <div style={{ fontSize: `${fontSize}px` }} className="space-y-6 leading-[1.8] text-stone-700 dark:text-stone-300">
                      {parallelData?.verses.map(v => renderVerse(v))}
                    </div>
                    {!parallelData && isOffline && (
                      <div className="text-center py-10">
                        <p className="text-stone-400 text-sm">Parallel translation not cached.</p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Navigation Footer */}
              <div className="mt-12 flex justify-between items-center bg-white dark:bg-stone-900 p-6 rounded-2xl border border-stone-200 dark:border-stone-800 shadow-sm">
                <button onClick={() => navigateChapter('prev')} className="flex items-center gap-2 text-stone-400 hover:text-amber-500 font-bold text-sm tracking-widest transition-all">← PREVIOUS CHAPTER</button>
                <button 
                  onClick={() => playTTS(chapterData?.text || '', `Chapter ${selectedChapter}`)}
                  className={`bg-stone-800 text-white px-8 py-3 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${isPlaying ? 'bg-amber-500 text-stone-900' : ''} ${isOffline ? 'opacity-30 cursor-not-allowed' : ''}`}
                  disabled={isOffline}
                >
                  {isPlaying ? '⏹ STOP READING' : '🔊 READ CHAPTER'}
                </button>
                <button onClick={() => navigateChapter('next')} className="flex items-center gap-2 text-stone-400 hover:text-amber-500 font-bold text-sm tracking-widest transition-all">NEXT CHAPTER →</button>
              </div>
            </div>

            {/* Cross References Side Panel */}
            {activeCrossRefVerse && (
              <div className="w-full lg:w-80 shrink-0 animate-fadeInRight">
                <div className="bg-white dark:bg-stone-900 rounded-3xl shadow-xl border border-stone-200 dark:border-stone-800 overflow-hidden sticky top-4">
                  <div className="p-6 bg-stone-50 dark:bg-stone-800/50 border-b border-stone-200 dark:border-stone-800 flex justify-between items-center">
                    <div>
                      <h3 className="text-[10px] text-stone-400 font-bold uppercase tracking-widest mb-1">Cross References</h3>
                      <p className="text-sm font-bold text-amber-600 dark:text-amber-400">{activeCrossRefVerse}</p>
                    </div>
                    <button 
                      onClick={() => setActiveCrossRefVerse(null)}
                      className="text-stone-300 hover:text-stone-600 dark:hover:text-stone-100 transition-colors"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="p-6 space-y-6 max-h-[70vh] overflow-y-auto custom-scrollbar">
                    {loadingCrossRefs ? (
                      <div className="space-y-4">
                        {[1, 2, 3].map(i => (
                          <div key={i} className="animate-pulse space-y-2">
                            <div className="h-4 bg-stone-100 dark:bg-stone-800 rounded w-1/3"></div>
                            <div className="h-12 bg-stone-50 dark:bg-stone-800/50 rounded w-full"></div>
                          </div>
                        ))}
                      </div>
                    ) : crossRefs.length > 0 ? (
                      crossRefs.map((ref, i) => (
                        <div key={i} className="group cursor-pointer" onClick={() => parseVerseAndNavigate(ref.reference)}>
                          <div className="flex items-center gap-2 mb-2">
                            <span className="w-1.5 h-1.5 bg-amber-400 rounded-full"></span>
                            <span className="text-xs font-bold text-stone-800 dark:text-stone-100 group-hover:text-amber-500 transition-colors underline decoration-stone-200 underline-offset-4">{ref.reference}</span>
                          </div>
                          <p className="text-xs text-stone-500 dark:text-stone-400 leading-relaxed font-serif">
                            {ref.reason}
                          </p>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-stone-400 text-center italic">No references found.</p>
                    )}
                  </div>
                  <div className="p-6 pt-0">
                    <button 
                      onClick={() => setActiveCrossRefVerse(null)}
                      className="w-full py-3 bg-stone-100 dark:bg-stone-800 text-stone-500 dark:text-stone-400 text-[10px] font-bold uppercase tracking-[0.2em] rounded-xl hover:bg-stone-200 dark:hover:bg-stone-700 transition-all"
                    >
                      Close Panel
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        );

      case AppTab.Search:
        return (
          <div className="max-w-4xl mx-auto space-y-8 animate-fadeIn">
            {isOffline && (
              <div className="bg-stone-100 dark:bg-stone-900 p-10 rounded-3xl text-center border border-stone-200 dark:border-stone-800 shadow-sm">
                <p className="text-4xl mb-4">📡</p>
                <h3 className="text-xl font-bold text-stone-800 dark:text-stone-100 mb-2">Search requires connection</h3>
                <p className="text-stone-400 text-sm">Biblical AI search needs to query the scrolls online. Please reconnect to use this feature.</p>
              </div>
            )}
            {!isOffline && (
              <div className="bg-white dark:bg-stone-900 p-8 rounded-3xl shadow-xl border border-stone-200 dark:border-stone-800">
                <div className="flex flex-col gap-6">
                  <div className="flex gap-4">
                    <div className="relative flex-1">
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                        placeholder="Search by keyword, book, topic (e.g. 'forgiveness')..."
                        className="w-full bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-2xl px-6 py-4 pl-12 focus:ring-2 focus:ring-amber-400 outline-none text-stone-800 dark:text-stone-100"
                      />
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-xl">🔍</span>
                    </div>
                    <button 
                      onClick={handleSearch}
                      disabled={searchLoading}
                      className="bg-stone-800 hover:bg-stone-700 text-white px-8 py-4 rounded-2xl font-bold text-sm tracking-widest disabled:opacity-50"
                    >
                      {searchLoading ? 'SEARCHING...' : 'SEARCH'}
                    </button>
                  </div>
                  
                  <div className="flex items-center gap-4">
                     <span className="text-[10px] text-stone-400 font-bold uppercase tracking-widest">Scope:</span>
                     {['All', 'Old', 'New'].map(scope => (
                       <button
                         key={scope}
                         onClick={() => setTestamentFilter(scope as any)}
                         className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all ${testamentFilter === scope ? 'bg-stone-800 text-white' : 'bg-stone-100 dark:bg-stone-800 text-stone-400 hover:text-stone-600 dark:hover:text-stone-200'}`}
                       >
                         {scope} Testament
                       </button>
                     ))}
                  </div>
                </div>
              </div>
            )}

            {!isOffline && (
              <div className="space-y-4">
                {searchResults.length > 0 ? (
                  searchResults.map((res, i) => (
                    <div 
                      key={i} 
                      onClick={() => parseVerseAndNavigate(res.reference)}
                      className="bg-white dark:bg-stone-900 p-6 rounded-2xl border border-stone-100 dark:border-stone-800 hover:border-amber-400 dark:hover:border-amber-500 cursor-pointer transition-all group"
                    >
                      <div className="flex justify-between items-start mb-2">
                        <h3 className="text-amber-600 dark:text-amber-400 font-bold font-serif text-xl group-hover:underline">{res.reference}</h3>
                        <span className="text-[10px] bg-stone-100 dark:bg-stone-800 px-2 py-1 rounded-md text-stone-400 font-bold uppercase tracking-widest">Jump to Verse →</span>
                      </div>
                      <p className="text-stone-600 dark:text-stone-300 font-serif text-lg leading-relaxed italic">"{res.text}"</p>
                    </div>
                  ))
                ) : searchQuery && !searchLoading ? (
                  <div className="text-center py-20 text-stone-400">
                    <p className="text-4xl mb-4">📭</p>
                    <p className="font-medium">No results found for "{searchQuery}"</p>
                  </div>
                ) : !searchLoading && (
                  <div className="text-center py-20 text-stone-400">
                    <p className="text-4xl mb-4">📖</p>
                    <p className="font-medium">Search for wisdom, comfort, or guidance.</p>
                  </div>
                )}
              </div>
            )}
          </div>
        );

      case AppTab.Chat:
        return (
          <div className="max-w-3xl mx-auto h-[75vh] flex flex-col">
            <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-6">
              {isOffline && chatHistory.length === 0 && (
                <div className="flex flex-col items-center justify-center h-full text-center space-y-6">
                  <div className="w-20 h-20 bg-stone-100 dark:bg-stone-800 rounded-3xl flex items-center justify-center text-4xl shadow-inner"></div>
                  <div className="space-y-2">
                    <h2 className="text-xl font-bold text-stone-800 dark:text-stone-100">Scholar is Offline</h2>
                    <p className="text-stone-400 text-sm max-w-xs mx-auto">AI conversation requires a network connection. Previous conversations are available.</p>
                  </div>
                </div>
              )}
              {chatHistory.length === 0 && !isOffline && (
                <div className="flex flex-col items-center justify-center h-full text-center space-y-6">
                  <div className="w-20 h-20 bg-stone-100 dark:bg-stone-800 rounded-3xl flex items-center justify-center text-4xl shadow-inner">📜</div>
                  <div className="space-y-2">
                    <h2 className="text-xl font-bold text-stone-800 dark:text-stone-100">Biblical Scholar</h2>
                    <p className="text-stone-400 text-sm max-w-xs mx-auto">Ask questions about context, original languages, or theological meaning.</p>
                  </div>
                </div>
              )}
              {chatHistory.map((msg, i) => (
                <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] p-5 rounded-2xl shadow-sm ${
                    msg.role === 'user' 
                      ? 'bg-stone-800 text-stone-50 rounded-br-none' 
                      : 'bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-100 rounded-bl-none border border-stone-200 dark:border-stone-800'
                  }`}>
                    <p className="text-sm whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                  </div>
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>
            {!isOffline && (
              <div className="mt-4 flex gap-2 p-3 bg-white dark:bg-stone-900 rounded-2xl shadow-xl border border-stone-100 dark:border-stone-800">
                <input
                  type="text"
                  value={userInput}
                  onChange={(e) => setUserInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                  placeholder="Ask a scholar..."
                  className="flex-1 bg-transparent px-4 py-2 outline-none text-stone-800 dark:text-stone-100 text-sm font-medium"
                />
                <button 
                  onClick={handleSendMessage}
                  disabled={loading}
                  className="bg-stone-800 hover:bg-stone-700 text-white px-6 py-2 rounded-xl font-bold text-xs transition-all disabled:opacity-50 active:scale-95 shadow-lg"
                >
                  ASK
                </button>
              </div>
            )}
          </div>
        );

      case AppTab.Quiz:
        return (
          <div className="max-w-2xl mx-auto">
            {isOffline && !quiz && (
              <div className="bg-white dark:bg-stone-900 p-16 rounded-3xl text-center border border-stone-200 dark:border-stone-800 shadow-sm">
                <div className="w-20 h-20 bg-stone-50 dark:bg-stone-800 rounded-full flex items-center justify-center text-4xl mx-auto mb-8">📵</div>
                <h2 className="text-3xl font-serif font-bold text-stone-800 dark:text-stone-100 mb-4">Offline</h2>
                <p className="text-stone-400 mb-10 max-w-xs mx-auto">Generating interactive quizzes requires an internet connection.</p>
              </div>
            )}
            {!quiz && !isOffline ? (
              <div className="bg-white dark:bg-stone-900 p-16 rounded-3xl text-center border border-stone-200 dark:border-stone-800 shadow-sm">
                <div className="w-20 h-20 bg-amber-50 dark:bg-amber-900/10 rounded-full flex items-center justify-center text-4xl mx-auto mb-8 shadow-inner">💡</div>
                <h2 className="text-3xl font-serif font-bold text-stone-800 dark:text-stone-100 mb-4">Daily Checkpoint</h2>
                
                <div className="mb-10 flex flex-col items-center">
                  <p className="text-xs font-bold text-stone-400 uppercase tracking-widest mb-4">Choose Difficulty</p>
                  <div className="inline-flex bg-stone-100 dark:bg-stone-800 rounded-2xl p-1 gap-1">
                    {(['Easy', 'Medium', 'Hard'] as QuizDifficulty[]).map((d) => (
                      <button
                        key={d}
                        onClick={() => setQuizDifficulty(d)}
                        className={`px-6 py-2 rounded-xl text-xs font-bold transition-all ${
                          quizDifficulty === d 
                            ? 'bg-white dark:bg-stone-700 text-stone-800 dark:text-white shadow-sm' 
                            : 'text-stone-400 hover:text-stone-600'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <button 
                  onClick={generateQuiz}
                  disabled={loading}
                  className="bg-stone-800 text-white px-10 py-4 rounded-2xl font-bold hover:bg-stone-700 transition-all shadow-xl active:scale-95 disabled:opacity-50 tracking-widest text-xs"
                >
                  {loading ? 'PREPARING QUESTIONS...' : `START ${quizDifficulty.toUpperCase()} QUIZ`}
                </button>
              </div>
            ) : quiz ? (
              <div className="space-y-8 animate-fadeIn">
                <div className="flex justify-between items-end">
                  <div>
                    <span className="text-[10px] bg-stone-800 text-white px-2 py-0.5 rounded-full font-bold uppercase tracking-widest mr-2">{quizDifficulty}</span>
                    <p className="inline text-stone-800 dark:text-stone-100 font-bold text-lg">{currentQuizIndex + 1} <span className="text-stone-300 font-medium">/ {quiz.length}</span></p>
                  </div>
                  <div className="h-2 w-48 bg-stone-100 dark:bg-stone-800 rounded-full overflow-hidden mb-2">
                    <div className="h-full bg-amber-500 transition-all duration-500" style={{ width: `${((currentQuizIndex + 1) / quiz.length) * 100}%` }} />
                  </div>
                </div>
                <div className="bg-white dark:bg-stone-900 p-8 md:p-12 rounded-3xl shadow-sm border border-stone-200 dark:border-stone-800">
                  <h2 className="text-2xl font-serif font-bold text-stone-800 dark:text-stone-100 mb-10 leading-snug">{quiz[currentQuizIndex].question}</h2>
                  <div className="grid grid-cols-1 gap-4">
                    {quiz[currentQuizIndex].options.map((option, idx) => {
                      const isCorrect = idx === quiz[currentQuizIndex].correctAnswerIndex;
                      const isSelected = answeredIndex === idx;
                      const hasAnswered = answeredIndex !== null;
                      let btnClass = "text-left p-5 rounded-2xl border-2 transition-all font-medium flex items-center ";
                      if (!hasAnswered) btnClass += "border-stone-50 dark:border-stone-800 hover:border-amber-400 dark:hover:border-amber-500 text-stone-700 dark:text-stone-300";
                      else {
                        if (isCorrect) btnClass += "border-emerald-500 bg-emerald-50 dark:bg-emerald-900/10 text-emerald-800 dark:text-emerald-200";
                        else if (isSelected) btnClass += "border-rose-500 bg-rose-50 dark:bg-rose-900/10 text-rose-800 dark:text-rose-200";
                        else btnClass += "opacity-40 border-stone-50 dark:border-stone-800 text-stone-700 dark:text-stone-300";
                      }
                      return (
                        <button key={idx} disabled={hasAnswered} onClick={() => { setAnsweredIndex(idx); if (isCorrect) setQuizScore(prev => prev + 1); }} className={btnClass}>
                          <span className={`inline-block w-8 h-8 rounded-xl text-center leading-8 mr-4 text-xs font-bold ${hasAnswered && isCorrect ? 'bg-emerald-500 text-white' : hasAnswered && isSelected && !isCorrect ? 'bg-rose-500 text-white' : 'bg-stone-100 dark:bg-stone-800 text-stone-400'}`}>{String.fromCharCode(65 + idx)}</span>
                          {option}
                        </button>
                      );
                    })}
                  </div>
                  {answeredIndex !== null && (
                    <div className="mt-10 p-8 rounded-3xl animate-fadeIn bg-stone-50 dark:bg-stone-800/50 border border-stone-100 dark:border-stone-700">
                      <p className="text-stone-600 dark:text-stone-300 font-serif text-lg mb-8">{quiz[currentQuizIndex].explanation}</p>
                      <button onClick={handleQuizNext} className="bg-stone-800 text-white px-10 py-3 rounded-xl text-xs font-bold hover:bg-stone-700 tracking-[0.2em]">{currentQuizIndex < quiz.length - 1 ? 'NEXT STEP' : 'SEE RESULTS'}</button>
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        );

      default: return null;
    }
  };

  const renderVerse = (v: any) => {
    const verseKey = `${v.book_name} ${v.chapter}:${v.verse}`;
    const isHighlighted = highlights.includes(verseKey);
    const hasNote = !!notes[verseKey];
    const isCrossRefActive = activeCrossRefVerse === verseKey;
    
    return (
      <div key={v.verse} className="group/verse">
        <span 
          onClick={() => toggleHighlight(verseKey)}
          className={`inline mr-2 cursor-pointer rounded px-1 py-0.5 transition-all duration-300 relative ${
            isHighlighted 
              ? 'bg-amber-100 dark:bg-amber-900/30 border-b-2 border-amber-300 dark:border-amber-700 shadow-sm' 
              : 'hover:bg-stone-100 dark:hover:bg-stone-800'
          }`}
        >
          <span className="inline-flex items-center gap-1 mr-2 translate-y-[-2px]">
            <sup className={`font-sans text-xs font-bold transition-colors ${
              isHighlighted ? 'text-amber-600' : 'text-stone-300 dark:text-stone-600'
            }`}>
              {v.verse}
            </sup>
            <div className="opacity-0 group-hover/verse:opacity-100 flex items-center gap-1 transition-all">
              <button onClick={(e) => copyVerse(e, v)} className="p-1 hover:bg-stone-200/50 dark:hover:bg-stone-700 rounded text-stone-400 hover:text-stone-800 dark:hover:text-stone-200" title="Copy"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg></button>
              <button onClick={(e) => openNoteEditor(e, verseKey)} className={`p-1 hover:bg-stone-200/50 dark:hover:bg-stone-700 rounded transition-all ${hasNote ? 'text-amber-600' : 'text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'}`} title="Note"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg></button>
              <button onClick={(e) => { e.stopPropagation(); fetchCrossRefs(verseKey, v.text); }} className={`p-1 hover:bg-stone-200/50 dark:hover:bg-stone-700 rounded transition-all ${isCrossRefActive ? 'text-amber-600' : 'text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'}`} title="Cross References"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg></button>
              {!isOffline && <button onClick={(e) => { e.stopPropagation(); playTTS(v.text, verseKey); }} className="p-1 hover:bg-stone-200/50 dark:hover:bg-stone-700 rounded text-stone-400 hover:text-stone-800 dark:hover:text-stone-200" title="Play"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg></button>}
            </div>
          </span>
          {v.text}
        </span>
        {(hasNote || editingNoteVerse === verseKey) && (
          <div className="mt-2 ml-8 pl-4 border-l-2 border-stone-100 dark:border-stone-800 animate-fadeIn">
            {editingNoteVerse === verseKey ? (
              <div className="space-y-2">
                <textarea autoFocus className="w-full bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl p-4 text-sm font-sans focus:ring-2 focus:ring-amber-200 dark:text-stone-200 outline-none" value={currentNoteText} onChange={(e) => setCurrentNoteText(e.target.value)} />
                <div className="flex gap-2">
                  <button onClick={saveNote} className="bg-stone-800 text-white px-4 py-1.5 rounded-lg text-xs font-bold">Save Note</button>
                  <button onClick={() => setEditingNoteVerse(null)} className="text-stone-400 hover:text-stone-800 text-xs font-bold px-2">Cancel</button>
                </div>
              </div>
            ) : (
              <div className="bg-stone-50/50 dark:bg-stone-800/30 p-4 rounded-2xl group/note relative">
                <p className="text-sm font-sans text-stone-500 dark:text-stone-400 italic leading-relaxed">"{notes[verseKey]}"</p>
                <button onClick={(e) => openNoteEditor(e, verseKey)} className="absolute top-2 right-2 opacity-0 group-hover/note:opacity-100 text-stone-300 hover:text-amber-600 transition-all"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg></button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const handleSendMessage = async () => {
    if (isOffline) {
      setCopyFeedback("Scholar requires connection");
      setTimeout(() => setCopyFeedback(null), 3000);
      return;
    }
    if (!userInput.trim()) return;
    const newHistory: ChatMessage[] = [...chatHistory, { role: 'user', content: userInput }];
    setChatHistory(newHistory);
    
    // Fix: Capturing the current input before resetting it to handle async call
    const messageToSend = userInput;
    setUserInput('');
    setLoading(true);
    try {
      const chat = ai.chats.create({ 
        model: 'gemini-3-pro-preview', 
        config: { 
          systemInstruction: "You are a world-class Biblical Scholar and Theology professor. Provide historical context, linguistic insights, and theological perspectives. Citation required." 
        } 
      });
      const response = await chat.sendMessage({ message: messageToSend });
      setChatHistory([...newHistory, { role: 'assistant', content: response.text || "I'm sorry, I couldn't process that request." }]);
    } catch (error) { 
      console.error(error); 
    } finally { 
      setLoading(false); 
    }
  };

  const handleQuizNext = () => {
    if (quiz && currentQuizIndex < quiz.length - 1) {
      setCurrentQuizIndex(currentQuizIndex + 1);
      setAnsweredIndex(null);
    } else {
      setQuiz(null);
      setAnsweredIndex(null);
    }
  };

  const saveNote = () => {
    if (editingNoteVerse) {
      if (currentNoteText.trim()) setNotes(prev => ({ ...prev, [editingNoteVerse]: currentNoteText }));
      else { const newNotes = { ...notes }; delete newNotes[editingNoteVerse]; setNotes(newNotes); }
      setEditingNoteVerse(null);
    }
  };

  const openNoteEditor = (e: React.MouseEvent, verseKey: string) => {
    e.stopPropagation();
    setEditingNoteVerse(verseKey);
    setCurrentNoteText(notes[verseKey] || '');
  };

  return (
    <div className={`min-h-screen pb-24 md:pb-0 md:pl-20 transition-colors duration-300 ${darkMode ? 'bg-stone-950 text-stone-100' : 'bg-[#faf9f6] text-stone-900'}`}>
      <style>{`
        @keyframes fadeInRight {
          from { opacity: 0; transform: translateX(20px); }
          to { opacity: 1; transform: translateX(0); }
        }
        .animate-fadeInRight {
          animation: fadeInRight 0.4s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .settings-overlay {
          background: rgba(0,0,0,0.5);
          backdrop-filter: blur(8px);
        }
      `}</style>

      {/* Settings Modal */}
      {showSettings && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-6 settings-overlay animate-fadeIn">
          <div className="bg-white dark:bg-stone-900 w-full max-w-md rounded-3xl shadow-2xl overflow-hidden border border-stone-100 dark:border-stone-800">
            <div className="p-6 border-b border-stone-100 dark:border-stone-800 flex justify-between items-center">
              <h2 className="font-serif font-bold text-xl text-stone-800 dark:text-white">Settings & Data</h2>
              <button onClick={() => setShowSettings(false)} className="text-stone-400 hover:text-stone-800 dark:hover:text-white">✕</button>
            </div>
            <div className="p-8 space-y-8">
              <div className="space-y-4">
                <h3 className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">Theme & Appearance</h3>
                <div className="flex items-center justify-between p-4 bg-stone-50 dark:bg-stone-800 rounded-2xl">
                  <span className="text-sm font-medium">Dark Mode</span>
                  <button onClick={() => setDarkMode(!darkMode)} className="p-2 rounded-xl bg-stone-200 dark:bg-stone-700 text-lg">
                    {darkMode ? '☀️' : '🌙'}
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">Data Management</h3>
                <p className="text-[10px] text-stone-500 dark:text-stone-400 leading-relaxed italic">
                  *Cloud sync is currently unavailable. Use backup/restore to move data between devices.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <button 
                    onClick={exportUserData}
                    className="flex flex-col items-center gap-2 p-4 bg-stone-50 dark:bg-stone-800 rounded-2xl hover:bg-amber-50 dark:hover:bg-amber-900/10 border border-transparent hover:border-amber-200 transition-all"
                  >
                    <span className="text-xl">📤</span>
                    <span className="text-[10px] font-bold uppercase tracking-widest">Backup</span>
                  </button>
                  <label className="flex flex-col items-center gap-2 p-4 bg-stone-50 dark:bg-stone-800 rounded-2xl hover:bg-emerald-50 dark:hover:bg-emerald-900/10 border border-transparent hover:border-emerald-200 transition-all cursor-pointer">
                    <span className="text-xl">📥</span>
                    <span className="text-[10px] font-bold uppercase tracking-widest">Restore</span>
                    <input type="file" className="hidden" accept=".json" onChange={importUserData} />
                  </label>
                </div>
              </div>
            </div>
            <div className="p-6 bg-stone-50 dark:bg-stone-800/50">
               <button 
                onClick={() => setShowSettings(false)}
                className="w-full py-4 bg-stone-800 text-white rounded-2xl font-bold text-xs uppercase tracking-widest hover:bg-stone-700 shadow-xl"
               >
                 Close Settings
               </button>
            </div>
          </div>
        </div>
      )}

      <nav className="fixed bottom-0 left-0 w-full md:w-20 md:h-screen bg-white md:bg-stone-900 dark:bg-stone-900 border-t md:border-t-0 border-stone-200 dark:border-stone-800 z-50 flex md:flex-col justify-around md:justify-center items-center py-4 md:py-10 shadow-2xl">
        <NavItem icon="🏠" active={activeTab === AppTab.Home} onClick={() => setActiveTab(AppTab.Home)} label="Home" />
        <NavItem icon="📖" active={activeTab === AppTab.Bible} onClick={() => setActiveTab(AppTab.Bible)} label="Bible" />
        <NavItem icon="🔍" active={activeTab === AppTab.Search} onClick={() => setActiveTab(AppTab.Search)} label="Search" />
        <NavItem icon="🎓" active={activeTab === AppTab.Chat} onClick={() => setActiveTab(AppTab.Chat)} label="Scholar" />
        <NavItem icon="🧩" active={activeTab === AppTab.Quiz} onClick={() => setActiveTab(AppTab.Quiz)} label="Quiz" />
      </nav>

      <header className="py-6 px-6 md:px-12 bg-white/60 dark:bg-stone-900/60 backdrop-blur-xl sticky top-0 z-40 border-b border-stone-100 dark:border-stone-800">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-900 rounded-2xl flex items-center justify-center font-serif text-2xl font-bold shadow-xl">S</div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-stone-900 dark:text-stone-100 font-serif">ScripturePath</h1>
              <p className="text-[9px] text-stone-400 uppercase tracking-[0.3em] font-bold">Wisdom Transcending Time</p>
            </div>
          </div>
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-3">
              <div className="hidden sm:flex flex-col items-end">
                <span className="text-[8px] font-bold text-stone-400 uppercase tracking-widest">Cloud Sync</span>
                <span className="text-[9px] text-stone-500 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 bg-stone-300 dark:bg-stone-700 rounded-full"></span>
                  Local Only
                </span>
              </div>
              <button onClick={() => setShowSettings(true)} className="p-3 rounded-2xl bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 transition-all">
                ⚙️
              </button>
            </div>
            {isOffline && (
              <div className="px-3 py-1 bg-rose-100 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400 rounded-full text-[10px] font-bold tracking-widest uppercase animate-pulse border border-rose-200 dark:border-rose-900">
                Offline
              </div>
            )}
            <div className="hidden md:flex flex-col items-end">
              <div className="text-[10px] text-stone-400 font-bold uppercase tracking-widest mb-1">{selectedBook.testament} Testament</div>
              <div className="text-xs text-stone-600 dark:text-stone-400 font-medium">{new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</div>
            </div>
          </div>
        </div>
      </header>

      <main className="p-6 md:p-12 lg:p-20">
        {renderTabContent()}
      </main>

      <footer className="py-20 px-6 text-center text-stone-300 dark:text-stone-700 text-[10px] font-bold tracking-[0.4em] uppercase border-t border-stone-100 dark:border-stone-800 mt-20 max-w-5xl mx-auto">
        <p>© {new Date().getFullYear()} ScripturePath • Wisdom for the Modern Soul</p>
      </footer>
    </div>
  );
};

const NavItem: React.FC<{ icon: string, active: boolean, onClick: () => void, label: string }> = ({ icon, active, onClick, label }) => (
  <button 
    onClick={onClick}
    className={`flex flex-col items-center justify-center gap-2 transition-all group p-4 rounded-2xl md:mb-6 relative ${
      active 
        ? 'text-amber-400 scale-110' 
        : 'text-stone-400 hover:text-amber-500'
    }`}
  >
    <span className="text-2xl">{icon}</span>
    <span className="text-[9px] uppercase font-bold tracking-tighter md:hidden">{label}</span>
    {active && <div className="hidden md:block absolute left-0 w-1 h-8 bg-amber-400 rounded-r-full -ml-4"></div>}
  </button>
);

export default App;
