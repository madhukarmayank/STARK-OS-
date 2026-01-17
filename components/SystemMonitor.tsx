
import React, { useState, useEffect } from 'react';
import { SystemStatus } from '../types';

const SystemMonitor: React.FC = () => {
  const [status, setStatus] = useState<SystemStatus>({
    cpu: 24,
    memory: 42,
    uplink: 'STARK-NET-v2',
    latency: 18
  });

  useEffect(() => {
    const interval = setInterval(() => {
      setStatus(prev => ({
        ...prev,
        cpu: Math.max(10, Math.min(99, prev.cpu + (Math.random() * 10 - 5))),
        memory: Math.max(30, Math.min(80, prev.memory + (Math.random() * 2 - 1))),
        latency: Math.max(8, Math.min(45, prev.latency + (Math.random() * 4 - 2)))
      }));
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  const Bar = ({ label, value }: { label: string, value: number }) => (
    <div className="mb-4">
      <div className="flex justify-between text-xs mb-1 font-orbitron">
        <span>{label}</span>
        <span>{Math.round(value)}%</span>
      </div>
      <div className="h-1 bg-cyan-900 w-full overflow-hidden border border-cyan-800/30">
        <div 
          className="h-full bg-cyan-400 transition-all duration-1000" 
          style={{ width: `${value}%`, boxShadow: '0 0 10px rgba(0, 242, 255, 0.5)' }}
        />
      </div>
    </div>
  );

  return (
    <div className="p-4 bg-black/40 border-l border-cyan-500/30 backdrop-blur-md h-full flex flex-col justify-between">
      <div>
        <h3 className="text-sm font-bold mb-6 tracking-widest border-b border-cyan-500/20 pb-2 flex items-center gap-2">
          <span className="w-2 h-2 bg-cyan-400 animate-pulse rounded-full"></span>
          SYSTEM TELEMETRY
        </h3>
        <Bar label="CPU LOAD" value={status.cpu} />
        <Bar label="NEURAL MEMORY" value={status.memory} />
        
        <div className="mt-8 grid grid-cols-2 gap-4">
          <div className="border border-cyan-500/20 p-2 text-center">
            <div className="text-[10px] opacity-60">UPLINK</div>
            <div className="text-xs font-orbitron">{status.uplink}</div>
          </div>
          <div className="border border-cyan-500/20 p-2 text-center">
            <div className="text-[10px] opacity-60">LATENCY</div>
            <div className="text-xs font-orbitron">{Math.round(status.latency)} ms</div>
          </div>
        </div>
      </div>

      <div className="text-[10px] opacity-40 font-mono">
        &copy; 2025 STARK INDUSTRIES. ALL RIGHTS RESERVED. SECURE CONNECTION ESTABLISHED.
      </div>
    </div>
  );
};

export default SystemMonitor;
