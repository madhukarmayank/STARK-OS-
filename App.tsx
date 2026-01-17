
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality, Blob } from '@google/genai';
import { AI_PERSONA, LogEntry } from './types';
import { encode, decode, decodeAudioData } from './utils/audioUtils';
import HolographicVisualizer from './components/HolographicVisualizer';
import SystemMonitor from './components/SystemMonitor';

const App: React.FC = () => {
  const [persona, setPersona] = useState<AI_PERSONA>(AI_PERSONA.JARVIS);
  const [isConnected, setIsConnected] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [isAiTalking, setIsAiTalking] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [inputText, setInputText] = useState('');

  // Audio Contexts
  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  
  // DOM Refs
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const logContainerRef = useRef<HTMLDivElement>(null);

  // Gemini Session Promise (relying on the pattern to avoid stale closures)
  const sessionPromiseRef = useRef<Promise<any> | null>(null);

  const addLog = useCallback((sender: LogEntry['sender'], message: string) => {
    setLogs(prev => [...prev.slice(-49), {
      id: Math.random().toString(36).substr(2, 9),
      timestamp: new Date(),
      sender,
      message
    }]);
  }, []);

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs]);

  const initAudio = () => {
    if (!inputAudioContextRef.current) {
      inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
    }
    if (!outputAudioContextRef.current) {
      outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    }
  };

  const stopSession = () => {
    if (sessionPromiseRef.current) {
      sessionPromiseRef.current.then(session => {
        try { session.close(); } catch (e) {}
      });
      sessionPromiseRef.current = null;
    }
    setIsConnected(false);
    setIsAiTalking(false);
    addLog('SYSTEM', 'PROTOCOL TERMINATED.');
  };

  const blobToBase64 = (blob: globalThis.Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const base64 = (reader.result as string).split(',')[1];
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };

  const startSession = async () => {
    initAudio();
    const apiKey = process.env.API_KEY;
    if (!apiKey) {
      addLog('SYSTEM', 'ERROR: STARK-KEY NOT FOUND. ACCESS DENIED.');
      return;
    }

    const ai = new GoogleGenAI({ apiKey });
    addLog('SYSTEM', `INITIALIZING ${persona} OMEGA PROTOCOL...`);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: true, 
        video: cameraEnabled ? { width: 640, height: 480 } : false 
      });

      if (videoRef.current && cameraEnabled) {
        videoRef.current.srcObject = stream;
      }

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        callbacks: {
          onopen: () => {
            setIsConnected(true);
            addLog('SYSTEM', 'NEURAL UPLINK ESTABLISHED. STATUS: OMEGA.');

            // 1. Microphone Audio Stream
            const source = inputAudioContextRef.current!.createMediaStreamSource(stream);
            const scriptProcessor = inputAudioContextRef.current!.createScriptProcessor(4096, 1, 1);
            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const l = inputData.length;
              const int16 = new Int16Array(l);
              for (let i = 0; i < l; i++) int16[i] = inputData[i] * 32768;
              
              const pcmBlob: Blob = {
                data: encode(new Uint8Array(int16.buffer)),
                mimeType: 'audio/pcm;rate=16000',
              };
              
              sessionPromise.then((session) => {
                session.sendRealtimeInput({ media: pcmBlob });
              });
            };
            source.connect(scriptProcessor);
            scriptProcessor.connect(inputAudioContextRef.current!.destination);

            // 2. Camera Visual Stream
            if (cameraEnabled) {
              const frameInterval = setInterval(() => {
                if (canvasRef.current && videoRef.current) {
                  const ctx = canvasRef.current.getContext('2d');
                  if (ctx) {
                    ctx.drawImage(videoRef.current, 0, 0, canvasRef.current.width, canvasRef.current.height);
                    canvasRef.current.toBlob(async (blob) => {
                      if (blob) {
                        const base64Data = await blobToBase64(blob);
                        sessionPromise.then(session => {
                          session.sendRealtimeInput({
                            media: { data: base64Data, mimeType: 'image/jpeg' }
                          });
                        });
                      }
                    }, 'image/jpeg', 0.6);
                  }
                }
              }, 1000);
              // Clean up interval if session closes handled by the fact we check sessionPromiseRef later
            }
          },
          onmessage: async (message: LiveServerMessage) => {
            // AI Response Audio
            const audioData = message.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
            if (audioData) {
              setIsAiTalking(true);
              const ctx = outputAudioContextRef.current!;
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
              
              const buffer = await decodeAudioData(decode(audioData), ctx, 24000, 1);
              const source = ctx.createBufferSource();
              source.buffer = buffer;
              source.connect(ctx.destination);
              source.onended = () => {
                activeSourcesRef.current.delete(source);
                if (activeSourcesRef.current.size === 0) setIsAiTalking(false);
              };
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += buffer.duration;
              activeSourcesRef.current.add(source);
            }

            // Text Transcriptions
            if (message.serverContent?.outputTranscription) {
              addLog('AI', message.serverContent.outputTranscription.text);
            } else if (message.serverContent?.inputTranscription) {
              addLog('USER', message.serverContent.inputTranscription.text);
            }

            // User Interruptions
            if (message.serverContent?.interrupted) {
              activeSourcesRef.current.forEach(s => {
                try { s.stop(); } catch(e) {}
              });
              activeSourcesRef.current.clear();
              nextStartTimeRef.current = 0;
              setIsAiTalking(false);
              addLog('SYSTEM', 'INTERRUPT ACKNOWLEDGED. RESETTING CHANNEL.');
            }
          },
          onerror: (e) => {
            console.error('Gemini Live Error:', e);
            addLog('SYSTEM', 'UPLINK DEGRADED. ATTEMPTING RECOVERY...');
            stopSession();
          },
          onclose: () => {
            addLog('SYSTEM', 'COMMUNICATION CHANNEL CLOSED.');
            stopSession();
          }
        },
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: `You are ${persona}, a world-class AI assistant created by Stark Industries.
          - You are calm, helpful, and sophisticated.
          - You speak like a human (Jarvis = British, Friday = Irish pragmatism).
          - You have full access to Stark-Net OMEGA permissions.
          - If the user types a command, respond naturally to it as if spoken.
          - Use the camera feed to understand the user's context and environment.
          - Refer to the user as "Sir" or "Ma'am" unless told otherwise.`,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: persona === AI_PERSONA.JARVIS ? 'Puck' : 'Kore' } }
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {}
        }
      });

      sessionPromiseRef.current = sessionPromise;
    } catch (err) {
      console.error(err);
      addLog('SYSTEM', 'PERMISSIONS DENIED. HARDWARE ACCESS REQUIRED.');
    }
  };

  const handleTextInput = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || !sessionPromiseRef.current) return;
    
    const message = inputText.trim();
    addLog('USER', message);
    
    sessionPromiseRef.current.then(session => {
      // For text commands in Live mode, we send a content part
      session.send([{ text: message }]);
    });
    
    setInputText('');
  };

  const accentColor = persona === AI_PERSONA.JARVIS ? 'rgba(0, 242, 255, 1)' : 'rgba(255, 60, 60, 1)';
  const borderAccent = persona === AI_PERSONA.JARVIS ? 'border-cyan-500/30' : 'border-red-500/30';
  const textAccent = persona === AI_PERSONA.JARVIS ? 'text-cyan-400' : 'text-red-400';

  return (
    <div className={`min-h-screen relative overflow-hidden flex flex-col transition-colors duration-1000 ${persona === AI_PERSONA.JARVIS ? 'bg-cyan-950/20' : 'bg-red-950/20'}`}>
      <div className="scanline" />
      
      {/* HUD Header */}
      <header className={`p-4 border-b ${borderAccent} flex justify-between items-center backdrop-blur-md z-20 shadow-lg`}>
        <div className="flex items-center gap-4">
          <div className="font-orbitron text-xl font-black tracking-tighter glow-cyan">
            STARK<span className="opacity-50 text-xs ml-1 font-normal">OS v4.5</span>
          </div>
          <div className="h-4 w-px bg-white/20"></div>
          <div className="flex gap-4">
            <button 
              onClick={() => { setPersona(AI_PERSONA.JARVIS); if(isConnected) stopSession(); }}
              className={`text-xs font-orbitron tracking-widest transition-all ${persona === AI_PERSONA.JARVIS ? 'text-cyan-400 glow-cyan' : 'text-gray-500 hover:text-white'}`}
            >
              JARVIS
            </button>
            <button 
              onClick={() => { setPersona(AI_PERSONA.FRIDAY); if(isConnected) stopSession(); }}
              className={`text-xs font-orbitron tracking-widest transition-all ${persona === AI_PERSONA.FRIDAY ? 'text-red-400 glow-red' : 'text-gray-500 hover:text-white'}`}
            >
              FRIDAY
            </button>
          </div>
        </div>
        <div className="flex items-center gap-6">
          <button 
            onClick={() => { setCameraEnabled(!cameraEnabled); if(isConnected) stopSession(); }}
            className={`text-[10px] font-orbitron border p-1 px-3 transition-all ${cameraEnabled ? 'border-cyan-500 text-cyan-400' : 'border-white/20 text-white/50'}`}
          >
            VISUAL SENSORS: {cameraEnabled ? 'ACTIVE' : 'OFFLINE'}
          </button>
          <div className="text-[10px] font-orbitron opacity-70 flex items-center gap-2">
            <span className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`}></span>
            {isConnected ? 'UPLINK ACTIVE' : 'SYSTEM READY'}
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 flex overflow-hidden">
        
        {/* Central HUD Area */}
        <div className="flex-1 relative flex flex-col items-center justify-center p-8">
          <div className="hologram-gradient absolute inset-0 pointer-events-none"></div>
          
          <div className="relative z-10 flex flex-col items-center">
             <HolographicVisualizer isActive={isAiTalking} color={accentColor} />
             
             <div className="mt-12 flex items-center gap-8">
               <button 
                 onClick={isConnected ? stopSession : startSession}
                 className={`group relative p-8 rounded-full border-2 transition-all duration-500 ${
                   isConnected 
                     ? 'border-red-500/50 hover:bg-red-500/20 shadow-[0_0_20px_rgba(239,68,68,0.3)]' 
                     : 'border-cyan-500/50 hover:bg-cyan-500/20 shadow-[0_0_20px_rgba(0,242,255,0.3)]'
                 }`}
               >
                 <div className={`absolute inset-0 transition-opacity duration-500 ${isConnected ? 'bg-red-500/10' : 'bg-cyan-500/10'} group-hover:opacity-100 opacity-0`}></div>
                 {isConnected ? (
                   <svg className="w-10 h-10 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                     <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" />
                   </svg>
                 ) : (
                   <svg className="w-10 h-10 text-cyan-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                     <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
                   </svg>
                 )}
               </button>
             </div>
             
             <div className="mt-8 text-sm font-orbitron tracking-[0.5em] opacity-60">
               {isConnected ? (isAiTalking ? 'PROCESSING...' : 'LISTENING...') : 'AWAITING NEURAL LINK'}
             </div>
          </div>

          {/* Picture-in-Picture Feed */}
          <div className={`absolute bottom-8 left-8 w-72 aspect-video border ${borderAccent} rounded-xl overflow-hidden bg-black/60 backdrop-blur-xl transition-all duration-700 shadow-2xl ${cameraEnabled ? 'opacity-100 scale-100' : 'opacity-0 scale-95 pointer-events-none'}`}>
            <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover grayscale brightness-125 contrast-125 mix-blend-screen" />
            <canvas ref={canvasRef} width={640} height={480} className="hidden" />
            <div className="absolute top-3 left-3 flex items-center gap-2">
               <div className="w-2 h-2 bg-red-600 rounded-full animate-pulse shadow-sm shadow-red-500"></div>
               <span className="text-[9px] font-orbitron tracking-widest text-white/80 uppercase">Tactical Feed</span>
            </div>
          </div>

          {/* Quick Input Bar */}
          <div className="absolute bottom-8 w-full max-w-xl px-4 z-30">
            <form onSubmit={handleTextInput} className={`flex items-center border ${borderAccent} bg-black/40 backdrop-blur-md rounded-full overflow-hidden transition-all duration-300 focus-within:shadow-[0_0_20px_rgba(0,242,255,0.2)]`}>
               <input 
                 type="text" 
                 value={inputText}
                 onChange={(e) => setInputText(e.target.value)}
                 disabled={!isConnected}
                 placeholder={isConnected ? "Enter direct command..." : "Establish link to type..."}
                 className="w-full bg-transparent p-4 px-6 text-sm font-rajdhani text-cyan-100 placeholder:text-cyan-800 focus:outline-none"
               />
               <button 
                 type="submit"
                 disabled={!isConnected || !inputText.trim()}
                 className={`p-4 px-6 transition-all ${isConnected ? 'text-cyan-400 hover:text-cyan-200' : 'text-gray-700'}`}
               >
                 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                   <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 12h14M12 5l7 7-7 7" />
                 </svg>
               </button>
            </form>
          </div>
        </div>

        {/* Data Sidebar */}
        <div className="w-96 flex flex-col border-l border-white/10 backdrop-blur-sm bg-black/40 z-20">
          <div className="flex-1 flex flex-col p-5 overflow-hidden">
            <h3 className="text-xs font-orbitron tracking-[0.3em] mb-4 text-cyan-500/50 flex items-center justify-between border-b border-white/5 pb-3 uppercase">
              Comms Log
            </h3>
            <div ref={logContainerRef} className="flex-1 overflow-y-auto font-mono text-[11px] space-y-4 pr-2 scrollbar-hide">
              {logs.map(log => (
                <div key={log.id} className="animate-in fade-in slide-in-from-right-2 duration-300">
                  <div className="flex justify-between items-center opacity-30 mb-1">
                    <span className={`text-[9px] px-1 border border-current rounded uppercase font-orbitron ${
                      log.sender === 'AI' ? textAccent : 
                      log.sender === 'USER' ? 'text-white' : 'text-gray-500'
                    }`}>
                      {log.sender}
                    </span>
                    <span className="text-[9px] font-mono">{log.timestamp.toLocaleTimeString([], { hour12: false, minute: '2-digit', second: '2-digit' })}</span>
                  </div>
                  <div className={`leading-relaxed ${
                    log.sender === 'AI' ? 'text-cyan-100' : 
                    log.sender === 'USER' ? 'text-gray-300' : 'text-gray-600'
                  }`}>
                    {log.message}
                  </div>
                </div>
              ))}
            </div>
          </div>
          
          <div className="h-72 border-t border-white/10">
            <SystemMonitor />
          </div>
        </div>
      </main>

      <div className="fixed top-0 left-0 w-full h-full pointer-events-none z-50 opacity-[0.02] bg-[url('https://www.transparenttextures.com/patterns/carbon-fibre.png')]"></div>
    </div>
  );
};

export default App;
