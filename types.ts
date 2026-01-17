
export enum AI_PERSONA {
  JARVIS = 'JARVIS',
  FRIDAY = 'FRIDAY'
}

export interface LogEntry {
  id: string;
  timestamp: Date;
  sender: 'SYSTEM' | 'USER' | 'AI';
  message: string;
}

export interface SystemStatus {
  cpu: number;
  memory: number;
  uplink: string;
  latency: number;
}
