
import React, { useState, useEffect, useRef } from 'react';
import { GoogleGenAI, Type, Modality } from "@google/genai";
import { AppTab, DailyStudy, QuizQuestion, ChatMessage, ChapterData } from './types';
import { BIBLE_BOOKS } from './constants';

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
  const [dailyStudy, setDailyStudy] = useState<DailyStudy | null>(null);
  const [loading, setLoading] = useState(false);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [userInput, setUserInput] = useState('');
  const [quiz, setQuiz] = useState<QuizQuestion[] | null>(null);
  const [currentQuizIndex, setCurrentQuizIndex] = useState(0);
  const [answeredIndex, setAnsweredIndex] = useState<number | null>(null);
  const [quizScore, setQuizScore] = useState(0);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  
  // Highlighting state
  const [highlights, setHighlights] = useState<string[]>([]);
  // Notes state
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [editingNoteVerse, setEditingNoteVerse] = useState<string | null>(null);
  const [currentNoteText, setCurrentNoteText] = useState('');

  const [isPlaying, setIsPlaying] = useState(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);

  // Load persistence from localStorage on mount
  useEffect(() => {
    const savedHighlights = localStorage.getItem('scripture_highlights');
    if (savedHighlights) {
      try { setHighlights(JSON.parse(savedHighlights)); } catch (e) { console.error(e); }
    }
    const savedNotes = localStorage.getItem('scripture_notes');
    if (savedNotes) {
      try { setNotes(JSON.parse(savedNotes)); } catch (e) { console.error(e); }
    }
    fetchDailyStudy();
  }, []);

  // Sync persistence
  useEffect(() => {
    localStorage.setItem('scripture_highlights', JSON.stringify(highlights));
  }, [highlights]);

  useEffect(() => {
    localStorage.setItem('scripture_notes', JSON.stringify(notes));
  }, [notes]);

  useEffect(() => {
    if (activeTab === AppTab.Bible) {
      fetchChapter(selectedBook.name, selectedChapter);
    }
  }, [selectedBook, selectedChapter, activeTab]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatHistory]);

  const fetchChapter = async (book: string, chapter: number) => {
    setLoading(true);
    try {
      const response = await fetch(`https://bible-api.com/${book}+${chapter}`);
      const data = await response.json();
      setChapterData(data);
    } catch (error) {
      console.error("Error fetching Bible data:", error);
    } finally {
      setLoading(false);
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
      setCopyFeedback(reference);
      setTimeout(() => setCopyFeedback(null), 2000);
    } catch (err) {
      console.error('Failed to copy text: ', err);
    }
  };

  const playTTS = async (text: string, label: string) => {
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

  const openNoteEditor = (e: React.MouseEvent, verseKey: string) => {
    e.stopPropagation();
    setEditingNoteVerse(verseKey);
    setCurrentNoteText(notes[verseKey] || '');
  };

  const saveNote = () => {
    if (editingNoteVerse) {
      if (currentNoteText.trim()) {
        setNotes(prev => ({ ...prev, [editingNoteVerse]: currentNoteText }));
      } else {
        const newNotes = { ...notes };
        delete newNotes[editingNoteVerse];
        setNotes(newNotes);
      }
      setEditingNoteVerse(null);
    }
  };

  const fetchDailyStudy = async () => {
    setLoading(true);
    const today = new Date().toDateString();
    
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: `Generate a daily Bible study for today (${today}). Include a focus verse (with book, chapter, and verse number like "John 3:16"), a 300-word devotional message, 3 key insights, and a short prayer.`,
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
      setDailyStudy({ ...study, timestamp: Date.now() });
    } catch (error) {
      console.error("Error generating daily study:", error);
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

  const generateQuiz = async () => {
    setLoading(true);
    try {
      const topic = dailyStudy?.verse || "The Book of Psalms";
      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: `Generate 5 multiple-choice quiz questions based on: ${topic}. Each question must have 4 options and a detailed explanation for the correct answer. The explanation MUST include a relevant Bible verse reference to support the answer.`,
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
                explanation: { type: Type.STRING }
              },
              required: ["question", "options", "correctAnswerIndex", "explanation"]
            }
          }
        }
      });
      setQuiz(JSON.parse(response.text || '[]'));
      setCurrentQuizIndex(0);
      setAnsweredIndex(null);
      setQuizScore(0);
    } catch (error) {
      console.error("Error generating quiz:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleSendMessage = async () => {
    if (!userInput.trim()) return;
    
    const newHistory: ChatMessage[] = [...chatHistory, { role: 'user', content: userInput }];
    setChatHistory(newHistory);
    setUserInput('');
    setLoading(true);

    try {
      const chat = ai.chats.create({
        model: 'gemini-3-pro-preview',
        config: {
          systemInstruction: "You are a world-class Biblical Scholar and Theology professor. Your goal is to help users understand the Bible deeply. Provide historical context, linguistic insights (Hebrew/Greek where relevant), and theological perspectives. Always cite specific verses and keep your tone humble and encouraging."
        }
      });
      
      const response = await chat.sendMessage({ message: userInput });
      setChatHistory([...newHistory, { role: 'assistant', content: response.text || "I'm sorry, I couldn't process that request." }]);
    } catch (error) {
      console.error("Chat error:", error);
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

  const renderTabContent = () => {
    switch (activeTab) {
      case AppTab.Home:
        return (
          <div className="max-w-3xl mx-auto space-y-10 animate-fadeIn">
            {dailyStudy ? (
              <>
                <div className="relative overflow-hidden bg-stone-900 rounded-3xl p-8 md:p-10 shadow-2xl border border-stone-800 group">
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

                <div className="bg-white p-8 md:p-12 rounded-2xl shadow-sm border border-stone-200">
                  <h2 className="text-stone-400 uppercase tracking-widest text-[10px] font-bold mb-4 flex items-center gap-2">
                    <span className="w-4 h-[1px] bg-stone-200"></span>
                    Today's Devotional
                  </h2>
                  <h1 className="text-4xl font-serif font-bold text-stone-800 mb-8 leading-tight">{dailyStudy.title}</h1>
                  
                  <div className="prose prose-stone max-w-none text-stone-600 leading-relaxed font-serif text-lg space-y-6">
                    {dailyStudy.devotional.split('\n').map((p, i) => p.trim() && <p key={i}>{p}</p>)}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div className="bg-stone-50 p-8 rounded-2xl border border-stone-200">
                    <h3 className="font-bold text-stone-800 mb-6 flex items-center text-sm uppercase tracking-widest">
                      <span className="w-8 h-8 bg-stone-800 text-white rounded-lg flex items-center justify-center text-xs mr-3 shadow-inner">!</span>
                      Key Insights
                    </h3>
                    <ul className="space-y-4">
                      {dailyStudy.keyInsights.map((insight, i) => (
                        <li key={i} className="text-stone-600 flex items-start leading-relaxed text-sm">
                          <span className="text-amber-500 mr-3 mt-1 flex-shrink-0">•</span> {insight}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="bg-amber-50 text-stone-800 p-8 rounded-2xl border border-amber-100/50">
                    <h3 className="font-bold mb-6 flex items-center text-sm uppercase tracking-widest">
                      <span className="w-8 h-8 bg-amber-400 text-stone-900 rounded-lg flex items-center justify-center text-xs mr-3 shadow-inner">†</span>
                      Closing Prayer
                    </h3>
                    <p className="italic text-stone-700 leading-relaxed font-serif text-lg">
                      {dailyStudy.prayer}
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center py-32 text-stone-400">
                <div className="relative w-16 h-16 mb-6">
                  <div className="absolute inset-0 border-4 border-stone-100 rounded-full"></div>
                  <div className="absolute inset-0 border-4 border-stone-800 rounded-full border-t-transparent animate-spin"></div>
                </div>
                <p className="font-medium tracking-wide">Preparing today's study...</p>
              </div>
            )}
          </div>
        );

      case AppTab.Bible:
        return (
          <div className="max-w-4xl mx-auto">
            <div className="flex flex-wrap gap-4 mb-8 bg-white/80 backdrop-blur-md p-4 rounded-2xl shadow-sm border border-stone-100 sticky top-4 z-20">
              <select 
                value={selectedBook.name}
                onChange={(e) => {
                  const book = BIBLE_BOOKS.find(b => b.name === e.target.value);
                  if (book) {
                    setSelectedBook(book);
                    setSelectedChapter(1);
                  }
                }}
                className="bg-stone-50 border border-stone-200 rounded-xl px-4 py-2.5 focus:ring-2 focus:ring-stone-400 outline-none text-sm font-medium"
              >
                {BIBLE_BOOKS.map(b => <option key={b.name} value={b.name}>{b.name}</option>)}
              </select>
              <select
                value={selectedChapter}
                onChange={(e) => setSelectedChapter(parseInt(e.target.value))}
                className="bg-stone-50 border border-stone-200 rounded-xl px-4 py-2.5 focus:ring-2 focus:ring-stone-400 outline-none text-sm font-medium"
              >
                {Array.from({ length: selectedBook.chapters }, (_, i) => i + 1).map(c => (
                  <option key={c} value={c}>Chapter {c}</option>
                ))}
              </select>
              <button 
                onClick={() => playTTS(chapterData?.text || '', `Chapter ${selectedChapter}`)}
                className={`bg-stone-100 hover:bg-stone-200 px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${isPlaying ? 'text-amber-600' : 'text-stone-600'}`}
              >
                {isPlaying ? '⏹ STOP' : '🔊 READ CHAPTER'}
              </button>
              <div className="flex-1"></div>
              <div className="flex items-center gap-4">
                {copyFeedback && (
                  <span className="text-emerald-600 text-[10px] font-bold uppercase tracking-widest animate-pulse">
                    {copyFeedback}
                  </span>
                )}
                <p className="text-[10px] text-stone-400 font-bold uppercase tracking-widest self-center md:block hidden">
                  Click text to highlight • Icons to copy, note, or play
                </p>
              </div>
            </div>

            <div className="bg-white p-10 md:p-16 rounded-3xl shadow-sm border border-stone-200 font-serif">
              {loading && !chapterData ? (
                <div className="h-96 flex items-center justify-center">
                  <div className="animate-pulse text-stone-300 font-sans tracking-widest text-sm">OPENING THE SCROLLS...</div>
                </div>
              ) : chapterData ? (
                <div className="animate-fadeIn">
                  <div className="text-center mb-16">
                    <h1 className="text-5xl font-bold text-stone-800 mb-4">
                      {chapterData.reference}
                    </h1>
                    <div className="w-16 h-1 bg-amber-400 mx-auto rounded-full"></div>
                  </div>
                  <div className="space-y-8 text-xl leading-[1.8] text-stone-700">
                    {chapterData.verses.map((v) => {
                      const verseKey = `${v.book_name} ${v.chapter}:${v.verse}`;
                      const isHighlighted = highlights.includes(verseKey);
                      const hasNote = !!notes[verseKey];
                      
                      return (
                        <div key={v.verse} className="group/verse">
                          <span 
                            onClick={() => toggleHighlight(verseKey)}
                            className={`inline mr-2 cursor-pointer rounded px-1 py-0.5 transition-all duration-300 relative ${
                              isHighlighted 
                                ? 'bg-amber-100 border-b-2 border-amber-300 shadow-sm' 
                                : 'hover:bg-stone-50'
                            }`}
                          >
                            <span className="inline-flex items-center gap-1 mr-2 translate-y-[-2px]">
                              <sup className={`font-sans text-xs font-bold transition-colors ${
                                isHighlighted ? 'text-amber-600' : 'text-stone-300'
                              }`}>
                                {v.verse}
                              </sup>
                              <div className="opacity-0 group-hover/verse:opacity-100 flex items-center gap-1 transition-all">
                                <button 
                                  onClick={(e) => copyVerse(e, v)}
                                  className="p-1 hover:bg-stone-200/50 rounded text-stone-400 hover:text-stone-800"
                                  title="Copy"
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                                </button>
                                <button 
                                  onClick={(e) => openNoteEditor(e, verseKey)}
                                  className={`p-1 hover:bg-stone-200/50 rounded transition-all ${hasNote ? 'text-amber-600' : 'text-stone-400 hover:text-stone-800'}`}
                                  title="Note"
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                                </button>
                                <button 
                                  onClick={(e) => { e.stopPropagation(); playTTS(v.text, verseKey); }}
                                  className="p-1 hover:bg-stone-200/50 rounded text-stone-400 hover:text-stone-800"
                                  title="Play"
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
                                </button>
                              </div>
                            </span>
                            {v.text}
                          </span>
                          
                          {/* Note Indicator / Editor */}
                          {(hasNote || editingNoteVerse === verseKey) && (
                            <div className="mt-2 ml-8 pl-4 border-l-2 border-stone-100 animate-fadeIn">
                              {editingNoteVerse === verseKey ? (
                                <div className="space-y-2">
                                  <textarea
                                    autoFocus
                                    className="w-full bg-stone-50 border border-stone-200 rounded-xl p-4 text-sm font-sans focus:ring-2 focus:ring-amber-200 outline-none"
                                    placeholder="Write your reflection here..."
                                    value={currentNoteText}
                                    onChange={(e) => setCurrentNoteText(e.target.value)}
                                  />
                                  <div className="flex gap-2">
                                    <button onClick={saveNote} className="bg-stone-800 text-white px-4 py-1.5 rounded-lg text-xs font-bold">Save Note</button>
                                    <button onClick={() => setEditingNoteVerse(null)} className="text-stone-400 hover:text-stone-800 text-xs font-bold px-2">Cancel</button>
                                  </div>
                                </div>
                              ) : (
                                <div className="bg-stone-50/50 p-4 rounded-2xl group/note relative">
                                  <p className="text-sm font-sans text-stone-500 italic leading-relaxed">
                                    "{notes[verseKey]}"
                                  </p>
                                  <button 
                                    onClick={(e) => openNoteEditor(e, verseKey)}
                                    className="absolute top-2 right-2 opacity-0 group-hover/note:opacity-100 text-stone-300 hover:text-amber-600 transition-all"
                                  >
                                    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="text-center text-stone-400">Select a book to begin reading.</p>
              )}
            </div>
          </div>
        );

      case AppTab.Chat:
        return (
          <div className="max-w-3xl mx-auto h-[75vh] flex flex-col">
            <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-6">
              {chatHistory.length === 0 && (
                <div className="flex flex-col items-center justify-center h-full text-center space-y-6">
                  <div className="w-20 h-20 bg-stone-100 rounded-3xl flex items-center justify-center text-4xl shadow-inner">📜</div>
                  <div className="space-y-2">
                    <h2 className="text-xl font-bold text-stone-800">Biblical Scholar</h2>
                    <p className="text-stone-400 text-sm max-w-xs mx-auto">Ask questions about context, original languages, or theological meaning.</p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2 max-w-sm">
                    {["Who wrote the book of James?", "Explain Grace in Greek.", "Context of Romans 8."].map(q => (
                      <button 
                        key={q} 
                        onClick={() => { setUserInput(q); }}
                        className="text-xs bg-white border border-stone-200 px-3 py-2 rounded-full hover:bg-stone-50 transition-colors text-stone-500"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {chatHistory.map((msg, i) => (
                <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] p-5 rounded-2xl shadow-sm ${
                    msg.role === 'user' 
                      ? 'bg-stone-800 text-stone-50 rounded-br-none' 
                      : 'bg-white text-stone-800 rounded-bl-none border border-stone-200'
                  }`}>
                    <p className="text-sm whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                  </div>
                </div>
              ))}
              {loading && (
                <div className="flex justify-start">
                  <div className="bg-stone-100 p-4 rounded-2xl animate-pulse text-stone-400 text-xs font-medium uppercase tracking-widest">
                    Searching scriptures...
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
            <div className="mt-4 flex gap-2 p-3 bg-white rounded-2xl shadow-xl border border-stone-100">
              <input
                type="text"
                value={userInput}
                onChange={(e) => setUserInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                placeholder="Ask a scholar..."
                className="flex-1 bg-transparent px-4 py-2 outline-none text-stone-800 text-sm font-medium"
              />
              <button 
                onClick={handleSendMessage}
                disabled={loading}
                className="bg-stone-800 hover:bg-stone-700 text-white px-6 py-2 rounded-xl font-bold text-xs transition-all disabled:opacity-50 active:scale-95 shadow-lg shadow-stone-200"
              >
                ASK
              </button>
            </div>
          </div>
        );

      case AppTab.Quiz:
        return (
          <div className="max-w-2xl mx-auto">
            {!quiz ? (
              <div className="bg-white p-16 rounded-3xl text-center border border-stone-200 shadow-sm">
                <div className="w-20 h-20 bg-amber-50 rounded-full flex items-center justify-center text-4xl mx-auto mb-8 shadow-inner">💡</div>
                <h2 className="text-3xl font-serif font-bold text-stone-800 mb-4">Daily Checkpoint</h2>
                <p className="text-stone-400 mb-10 max-w-xs mx-auto">Test your heart and mind with questions from today's study.</p>
                <button 
                  onClick={generateQuiz}
                  disabled={loading}
                  className="bg-stone-800 text-white px-10 py-4 rounded-2xl font-bold hover:bg-stone-700 transition-all shadow-xl shadow-stone-200 active:scale-95 disabled:opacity-50 tracking-widest text-xs"
                >
                  {loading ? 'OPENING QUESTIONS...' : 'START QUIZ'}
                </button>
              </div>
            ) : (
              <div className="space-y-8 animate-fadeIn">
                <div className="flex justify-between items-end">
                  <div>
                    <h3 className="text-stone-400 text-[10px] font-bold uppercase tracking-widest mb-1">Progress</h3>
                    <p className="text-stone-800 font-bold text-lg">{currentQuizIndex + 1} <span className="text-stone-300 font-medium">/ {quiz.length}</span></p>
                  </div>
                  <div className="h-2 w-48 bg-stone-100 rounded-full overflow-hidden mb-2">
                    <div 
                      className="h-full bg-stone-800 transition-all duration-500" 
                      style={{ width: `${((currentQuizIndex + 1) / quiz.length) * 100}%` }}
                    />
                  </div>
                </div>
                
                <div className="bg-white p-8 md:p-12 rounded-3xl shadow-sm border border-stone-200">
                  <h2 className="text-2xl font-serif font-bold text-stone-800 mb-10 leading-snug">
                    {quiz[currentQuizIndex].question}
                  </h2>
                  <div className="grid grid-cols-1 gap-4">
                    {quiz[currentQuizIndex].options.map((option, idx) => {
                      const isCorrect = idx === quiz[currentQuizIndex].correctAnswerIndex;
                      const isSelected = answeredIndex === idx;
                      const hasAnswered = answeredIndex !== null;
                      
                      let btnClass = "text-left p-5 rounded-2xl border-2 transition-all font-medium text-stone-700 group flex items-center ";
                      if (!hasAnswered) {
                        btnClass += "border-stone-50 hover:border-amber-400 hover:bg-amber-50/30";
                      } else {
                        if (isCorrect) btnClass += "border-emerald-500 bg-emerald-50 text-emerald-800 shadow-sm";
                        else if (isSelected) btnClass += "border-rose-500 bg-rose-50 text-rose-800 shadow-sm";
                        else btnClass += "border-stone-50 opacity-40";
                      }

                      return (
                        <button
                          key={idx}
                          disabled={hasAnswered}
                          onClick={() => {
                            setAnsweredIndex(idx);
                            if (isCorrect) setQuizScore(prev => prev + 1);
                          }}
                          className={btnClass}
                        >
                          <span className={`inline-block w-8 h-8 rounded-xl text-center leading-8 mr-4 text-xs font-bold transition-colors ${
                            hasAnswered && isCorrect ? 'bg-emerald-500 text-white' : 
                            hasAnswered && isSelected && !isCorrect ? 'bg-rose-500 text-white' : 'bg-stone-100 text-stone-400 group-hover:bg-amber-400 group-hover:text-stone-900'
                          }`}>
                            {String.fromCharCode(65 + idx)}
                          </span>
                          {option}
                        </button>
                      );
                    })}
                  </div>

                  {answeredIndex !== null && (
                    <div className={`mt-10 p-8 rounded-3xl animate-fadeIn ${
                      answeredIndex === quiz[currentQuizIndex].correctAnswerIndex 
                        ? 'bg-emerald-50/50 border border-emerald-100' 
                        : 'bg-rose-50/50 border border-rose-100'
                    }`}>
                      <div className="flex items-start gap-5">
                        <div className={`text-3xl flex-shrink-0 w-12 h-12 rounded-2xl flex items-center justify-center bg-white shadow-sm ${answeredIndex === quiz[currentQuizIndex].correctAnswerIndex ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {answeredIndex === quiz[currentQuizIndex].correctAnswerIndex ? '✓' : '📖'}
                        </div>
                        <div>
                          <h4 className={`font-bold mb-3 text-lg ${answeredIndex === quiz[currentQuizIndex].correctAnswerIndex ? 'text-emerald-800' : 'text-rose-800'}`}>
                            {answeredIndex === quiz[currentQuizIndex].correctAnswerIndex ? 'Correct Perspective' : 'A Moment for Reflection'}
                          </h4>
                          <p className="text-stone-600 leading-relaxed font-serif text-lg mb-8">
                            {quiz[currentQuizIndex].explanation}
                          </p>
                          <button 
                            onClick={handleQuizNext}
                            className="bg-stone-800 text-white px-10 py-3 rounded-xl text-xs font-bold hover:bg-stone-700 transition-all tracking-[0.2em] shadow-lg active:scale-95"
                          >
                            {currentQuizIndex < quiz.length - 1 ? 'NEXT STEP' : 'SEE RESULTS'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen pb-24 md:pb-0 md:pl-20 bg-[#faf9f6]">
      <nav className="fixed bottom-0 left-0 w-full md:w-20 md:h-screen bg-white md:bg-stone-950 border-t md:border-t-0 border-stone-200 z-50 flex md:flex-col justify-around md:justify-center items-center py-4 md:py-10 shadow-2xl md:shadow-none">
        <NavItem icon="🏠" active={activeTab === AppTab.Home} onClick={() => setActiveTab(AppTab.Home)} label="Home" />
        <NavItem icon="📖" active={activeTab === AppTab.Bible} onClick={() => setActiveTab(AppTab.Bible)} label="Bible" />
        <NavItem icon="🎓" active={activeTab === AppTab.Chat} onClick={() => setActiveTab(AppTab.Chat)} label="Scholar" />
        <NavItem icon="🧩" active={activeTab === AppTab.Quiz} onClick={() => setActiveTab(AppTab.Quiz)} label="Quiz" />
      </nav>

      <header className="py-6 px-6 md:px-12 bg-white/60 backdrop-blur-xl sticky top-0 z-40 border-b border-stone-100">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-stone-900 text-stone-50 rounded-2xl flex items-center justify-center font-serif text-2xl font-bold shadow-xl shadow-stone-200">S</div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-stone-900 font-serif">ScripturePath</h1>
              <p className="text-[9px] text-stone-400 uppercase tracking-[0.3em] font-bold">Daily Devotionals</p>
            </div>
          </div>
          <div className="hidden md:flex flex-col items-end">
            <div className="text-[10px] text-stone-400 font-bold uppercase tracking-widest mb-1">Current Session</div>
            <div className="text-xs text-stone-600 font-medium">
              {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
            </div>
          </div>
        </div>
      </header>

      <main className="p-6 md:p-12 lg:p-20">
        {renderTabContent()}
      </main>

      <footer className="py-20 px-6 text-center text-stone-300 text-[10px] font-bold tracking-[0.4em] uppercase border-t border-stone-100 mt-20 max-w-5xl mx-auto">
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
        : 'text-stone-400 hover:text-stone-200'
    }`}
  >
    <span className="text-2xl">{icon}</span>
    <span className="text-[9px] uppercase font-bold tracking-tighter md:hidden">{label}</span>
    {active && <div className="hidden md:block absolute left-0 w-1 h-8 bg-amber-400 rounded-r-full -ml-4"></div>}
  </button>
);

export default App;
