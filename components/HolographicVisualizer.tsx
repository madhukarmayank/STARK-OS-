
import React, { useEffect, useRef } from 'react';

interface Props {
  isActive: boolean;
  color: string;
}

const HolographicVisualizer: React.FC<Props> = ({ isActive, color }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrame: number;
    let time = 0;

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const centerX = canvas.width / 2;
      const centerY = canvas.height / 2;
      const radius = 80 + (isActive ? Math.sin(time * 0.1) * 10 : 0);

      // Main Orb
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Inner Glowing Pulse
      const gradient = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius);
      gradient.addColorStop(0, color.replace('1)', '0.3)'));
      gradient.addColorStop(1, 'transparent');
      ctx.fillStyle = gradient;
      ctx.fill();

      // Rotating Rings
      for (let i = 0; i < 3; i++) {
        const ringRadius = radius + 20 + i * 15;
        const rotationSpeed = (i + 1) * 0.02 * (isActive ? 2 : 1);
        
        ctx.beginPath();
        ctx.arc(centerX, centerY, ringRadius, time * rotationSpeed, time * rotationSpeed + Math.PI * 0.6);
        ctx.strokeStyle = color.replace('1)', '0.5)');
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(centerX, centerY, ringRadius, time * rotationSpeed + Math.PI, time * rotationSpeed + Math.PI * 1.6);
        ctx.stroke();
      }

      // Waveform if active
      if (isActive) {
        ctx.beginPath();
        for (let x = centerX - radius; x < centerX + radius; x += 2) {
          const relativeX = (x - (centerX - radius)) / (radius * 2);
          const y = centerY + Math.sin(time * 0.2 + relativeX * 10) * 15 * Math.sin(relativeX * Math.PI);
          if (x === centerX - radius) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = color;
        ctx.stroke();
      }

      time += 0.5;
      animationFrame = requestAnimationFrame(draw);
    };

    draw();
    return () => cancelAnimationFrame(animationFrame);
  }, [isActive, color]);

  return (
    <div className="relative w-80 h-80 flex items-center justify-center">
      <div className={`absolute inset-0 rounded-full blur-3xl opacity-20 transition-all duration-500`} style={{ backgroundColor: color }}></div>
      <canvas ref={canvasRef} width={400} height={400} className="w-full h-full relative z-10" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 font-orbitron text-xs tracking-[0.4em] glow-cyan">
        {isActive ? 'ANALYZING' : 'READY'}
      </div>
    </div>
  );
};

export default HolographicVisualizer;
