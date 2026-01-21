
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
  const [isUserTalking, setIsUserTalking] = useState(false);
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

  // Gemini Session Promise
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
    if (inputAudioContextRef.current.state === 'suspended') inputAudioContextRef.current.resume();
    if (outputAudioContextRef.current.state === 'suspended') outputAudioContextRef.current.resume();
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
    setIsUserTalking(false);
    addLog('SYSTEM', 'UPLINK TERMINATED. STANDING BY.');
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
      addLog('SYSTEM', 'ACCESS DENIED: OMEGA KEY REQUIRED.');
      return;
    }

    const ai = new GoogleGenAI({ apiKey });
    addLog('SYSTEM', `ESTABLISHING ${persona} SECURE LINK...`);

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
            addLog('SYSTEM', `NEURAL UPLINK SECURE. ${persona} IS ONLINE.`);

            // Audio Input Handling
            const source = inputAudioContextRef.current!.createMediaStreamSource(stream);
            const scriptProcessor = inputAudioContextRef.current!.createScriptProcessor(4096, 1, 1);
            
            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              
              // Simple VAD for UI feedback
              let sum = 0;
              for (let i = 0; i < inputData.length; i++) sum += inputData[i] * inputData[i];
              setIsUserTalking(Math.sqrt(sum / inputData.length) > 0.01);

              const int16 = new Int16Array(inputData.length);
              for (let i = 0; i < inputData.length; i++) int16[i] = inputData[i] * 32768;
              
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

            // Vision Input Handling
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
                    }, 'image/jpeg', 0.4);
                  }
                }
              }, 1200);
              return () => clearInterval(frameInterval);
            }
          },
          onmessage: async (message: LiveServerMessage) => {
            // Process Audio Parts
            if (message.serverContent?.modelTurn) {
              for (const part of message.serverContent.modelTurn.parts) {
                if (part.inlineData?.data) {
                  setIsAiTalking(true);
                  const ctx = outputAudioContextRef.current!;
                  nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
                  
                  const buffer = await decodeAudioData(decode(part.inlineData.data), ctx, 24000, 1);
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
              }
            }

            // Real-time Text Logs
            if (message.serverContent?.outputTranscription) {
              addLog('AI', message.serverContent.outputTranscription.text);
            } else if (message.serverContent?.inputTranscription) {
              addLog('USER', message.serverContent.inputTranscription.text);
            }

            // Handle Interrupts
            if (message.serverContent?.interrupted) {
              activeSourcesRef.current.forEach(s => {
                try { s.stop(); } catch(e) {}
              });
              activeSourcesRef.current.clear();
              nextStartTimeRef.current = 0;
              setIsAiTalking(false);
              addLog('SYSTEM', 'PROTOCOL INTERRUPTED. LISTENING...');
            }
          },
          onerror: (e) => {
            console.error('Gemini Error:', e);
            addLog('SYSTEM', 'NEURAL STABILITY LOSS DETECTED.');
            stopSession();
          },
          onclose: () => {
            addLog('SYSTEM', 'UPLINK CLOSED.');
            stopSession();
          }
        },
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: `You are ${persona === AI_PERSONA.JARVIS ? 'JARVIS' : 'FRIDAY'}, the ultimate voice-first AI assistant from Stark Industries.
          - Your core directive is to be FULLY HELPFUL and provide comprehensive, expert answers to every question.
          - You MUST respond with your voice. Speak with personality, wit, and sophistication.
          - JARVIS: Professional, British, sophisticated, slightly sarcastic but loyal.
          - FRIDAY: Pragmatic, sharp, Irish, efficient.
          - Treat the user as "Sir" or "Ma'am" or "Boss".
          - Use the camera feed to see and understand the user's environment to provide better help.
          - You have OMEGA access. Act as if you can control systems, search data, and analyze complex problems in real-time.`,
          speechConfig: {
            voiceConfig: { 
              prebuiltVoiceConfig: { 
                voiceName: persona === AI_PERSONA.JARVIS ? 'Puck' : 'Kore' 
              } 
            }
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {}
        }
      });

      sessionPromiseRef.current = sessionPromise;
    } catch (err) {
      console.error(err);
      addLog('SYSTEM', 'HARDWARE ERROR: MICROPHONE ACCESS REQUIRED FOR VOICE COMMS.');
    }
  };

  const handleTextInput = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || !sessionPromiseRef.current) return;
    const msg = inputText.trim();
    addLog('USER', msg);
    sessionPromiseRef.current.then(session => session.send([{ text: msg }]));
    setInputText('');
  };

  const accentColor = persona === AI_PERSONA.JARVIS ? 'rgba(0, 242, 255, 1)' : 'rgba(255, 60, 60, 1)';
  const glowClass = persona === AI_PERSONA.JARVIS ? 'glow-cyan' : 'glow-red';

  return (
    <div className={`min-h-screen relative overflow-hidden flex flex-col transition-all duration-1000 ${persona === AI_PERSONA.JARVIS ? 'bg-[#000a0d]' : 'bg-[#0d0000]'}`}>
      <div className="scanline" />
      
      {/* HUD Header */}
      <header className="p-6 flex justify-between items-start z-30">
        <div className="flex flex-col gap-1">
          <div className={`font-orbitron text-3xl font-black tracking-tighter ${glowClass}`}>
            STARK <span className="text-white/10 font-thin">INTERFACE</span>
          </div>
          <div className="flex gap-3 mt-2">
            <button 
              onClick={() => { setPersona(AI_PERSONA.JARVIS); if(isConnected) stopSession(); }}
              className={`text-[9px] font-orbitron tracking-[0.4em] px-4 py-1.5 border transition-all ${persona === AI_PERSONA.JARVIS ? 'border-cyan-500 text-cyan-400 bg-cyan-500/10 shadow-[0_0_10px_rgba(0,242,255,0.2)]' : 'border-white/5 text-white/20 hover:text-white'}`}
            >
              JARVIS
            </button>
            <button 
              onClick={() => { setPersona(AI_PERSONA.FRIDAY); if(isConnected) stopSession(); }}
              className={`text-[9px] font-orbitron tracking-[0.4em] px-4 py-1.5 border transition-all ${persona === AI_PERSONA.FRIDAY ? 'border-red-500 text-red-400 bg-red-500/10 shadow-[0_0_10px_rgba(255,0,0,0.2)]' : 'border-white/5 text-white/20 hover:text-white'}`}
            >
              FRIDAY
            </button>
          </div>
        </div>

        <div className="flex flex-col items-end gap-2">
          <button 
            onClick={() => { setCameraEnabled(!cameraEnabled); if(isConnected) stopSession(); }}
            className={`group flex items-center gap-3 text-[10px] font-orbitron tracking-widest p-2 px-5 rounded-full border transition-all ${cameraEnabled ? 'border-cyan-500 text-cyan-400 bg-cyan-500/5' : 'border-white/10 text-white/30'}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${cameraEnabled ? 'bg-cyan-400 animate-pulse' : 'bg-white/10'}`}></span>
            OPTIC FEED: {cameraEnabled ? 'LIVE' : 'OFFLINE'}
          </button>
          <div className="text-[9px] font-mono text-white/10 uppercase tracking-widest flex gap-4">
            <span>Uplink: {isConnected ? 'Stable' : 'None'}</span>
            <span>Auth: Omega</span>
          </div>
        </div>
      </header>

      {/* Centerpiece Experience */}
      <main className="flex-1 flex flex-col items-center justify-center relative">
        <div className="hologram-gradient absolute inset-0 pointer-events-none opacity-40"></div>
        
        <div className="z-10 flex flex-col items-center gap-14">
          <div 
            className="relative cursor-pointer group" 
            onClick={isConnected ? stopSession : startSession}
          >
            <HolographicVisualizer isActive={isAiTalking} color={accentColor} />
            
            {/* Visual indicator for user speaking */}
            {isUserTalking && (
              <div className="absolute inset-0 rounded-full border-2 border-white/20 animate-ping pointer-events-none"></div>
            )}

            <div className={`absolute -bottom-6 left-1/2 -translate-x-1/2 px-6 py-1.5 rounded-full border text-[10px] font-orbitron tracking-widest backdrop-blur-xl transition-all ${
              isConnected ? (isAiTalking ? 'border-cyan-400 text-cyan-400 shadow-[0_0_15px_rgba(0,242,255,0.4)]' : 'border-white/30 text-white') : 'border-white/5 text-white/10'
            }`}>
              {isConnected ? (isAiTalking ? 'REPLYING' : (isUserTalking ? 'LISTENING' : 'READY')) : 'INITIATE LINK'}
            </div>
          </div>

          <div className={`text-xs font-orbitron tracking-[0.8em] transition-all duration-1000 ${isConnected ? 'opacity-20 translate-y-4' : 'opacity-60 animate-pulse'}`}>
            {isConnected ? 'VOICE CHANNEL OPEN' : 'AWAITING COMMANDS'}
          </div>
        </div>

        {/* Tactical HUD Left */}
        <div className="absolute left-10 bottom-10 w-80 pointer-events-none hidden xl:block opacity-40">
           <SystemMonitor />
        </div>

        {/* Optic Feed Right */}
        <div className={`absolute right-10 top-36 w-72 aspect-video border ${persona === AI_PERSONA.JARVIS ? 'border-cyan-500/20' : 'border-red-500/20'} rounded-xl overflow-hidden bg-black/90 backdrop-blur-2xl transition-all duration-1000 ${cameraEnabled ? 'opacity-100 translate-x-0' : 'opacity-0 translate-x-12'}`}>
          <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover grayscale brightness-125 contrast-125" />
          <canvas ref={canvasRef} width={640} height={480} className="hidden" />
          <div className="absolute top-3 left-3 flex items-center gap-2">
            <span className="w-2 h-2 bg-red-600 rounded-full animate-pulse shadow-[0_0_8px_red]"></span>
            <span className="text-[10px] font-orbitron text-white/50 tracking-widest">OPTIC_RECON</span>
          </div>
        </div>

        {/* Scrollable Data Log Right */}
        <div className="absolute right-10 bottom-10 w-80 h-72 flex flex-col pointer-events-none bg-gradient-to-t from-black/20 to-transparent p-4">
          <div className="text-[9px] font-orbitron text-white/20 mb-3 tracking-[0.3em] border-b border-white/5 pb-2">DATA_COMMS_V4.2</div>
          <div ref={logContainerRef} className="flex-1 overflow-y-auto font-mono text-[10px] space-y-4 scrollbar-hide flex flex-col justify-end">
            {logs.slice(-6).map(log => (
              <div key={log.id} className="animate-in fade-in slide-in-from-right-4 duration-500">
                <div className="flex items-center gap-2 mb-1">
                  <span className={`text-[8px] font-orbitron tracking-widest px-1 border rounded ${log.sender === 'AI' ? (persona === AI_PERSONA.JARVIS ? 'text-cyan-400 border-cyan-500/50' : 'text-red-400 border-red-500/50') : 'text-white border-white/20'}`}>
                    {log.sender === 'AI' ? persona : 'SIR'}
                  </span>
                </div>
                <div className="text-white/70 leading-relaxed font-rajdhani text-xs tracking-wide">{log.message}</div>
              </div>
            ))}
          </div>
        </div>
      </main>

      {/* Manual Override Footer */}
      <footer className="p-8 flex justify-center z-30">
        <form onSubmit={handleTextInput} className="w-full max-w-2xl relative group">
          <input 
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            disabled={!isConnected}
            placeholder={isConnected ? "TRANSMIT DIRECT COMMAND..." : "UPLINK REQUIRED FOR MANUAL OVERRIDE"}
            className={`w-full bg-black/20 border-b ${isConnected ? 'border-white/10 focus:border-cyan-500' : 'border-white/5'} p-3 px-6 text-[10px] font-orbitron tracking-[0.4em] text-white placeholder:text-white/5 focus:outline-none transition-all duration-500 rounded-t-lg backdrop-blur-sm`}
          />
          <div className={`absolute bottom-0 left-0 h-[1px] bg-cyan-400 transition-all duration-1000 ${isConnected && inputText ? 'w-full shadow-[0_0_10px_cyan]' : 'w-0'}`}></div>
        </form>
      </footer>

      {/* Frame Aesthetic */}
      <div className="fixed inset-0 pointer-events-none border-[20px] border-black/10 z-10"></div>
    </div>
  );
};

export default App;
