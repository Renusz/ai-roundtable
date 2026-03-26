'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

// Web Speech API types (not included in default TypeScript lib)
interface SpeechRecognitionErrorEvent extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
  resultIndex: number;
}

interface SpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
  onaudiostart?: (() => void) | null;
  onaudioend?: (() => void) | null;
  onsoundstart?: (() => void) | null;
  onsoundend?: (() => void) | null;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognition;
    webkitSpeechRecognition?: new () => SpeechRecognition;
  }
}

type DictationLanguage = 'en' | 'es' | 'fr';

interface UseDictationProps {
  language?: DictationLanguage;
  onResult?: (text: string) => void;
  onInterimResult?: (text: string) => void;
  onError?: (error: string) => void;
}

const getLangCode = (lang: DictationLanguage): string => {
  switch (lang) {
    case 'es': return 'es-ES';
    case 'fr': return 'fr-FR';
    case 'en':
    default: return 'en-US';
  }
};

export function useDictation({ language = 'en', onResult, onInterimResult, onError }: UseDictationProps = {}) {
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const isSupported =
    typeof window !== 'undefined' &&
    !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  
  // Audio level monitoring
  const [audioLevel, setAudioLevel] = useState(0); // 0-1 normalized
  const [isSpeechDetected, setIsSpeechDetected] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const animationFrameRef = useRef<number | null>(null);

  // Cleanup audio monitoring
  const stopAudioMonitoring = useCallback(() => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(t => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
    analyserRef.current = null;
    setAudioLevel(0);
    setIsSpeechDetected(false);
  }, []);

  // Start audio level monitoring
  const startAudioMonitoring = useCallback(async () => {
    try {
      const preferredDeviceId = localStorage.getItem("audio-input-device");
      const constraints: MediaStreamConstraints = {
        audio: preferredDeviceId 
          ? { deviceId: { exact: preferredDeviceId } } 
          : true
      };
      
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      mediaStreamRef.current = stream;
      
      const audioContext = new AudioContext();
      audioContextRef.current = audioContext;
      
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;
      analyserRef.current = analyser;
      
      const source = audioContext.createMediaStreamSource(stream);
      source.connect(analyser);
      
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      
      const updateLevel = () => {
        if (!analyserRef.current) return;
        
        analyserRef.current.getByteFrequencyData(dataArray);
        
        // Calculate RMS (root mean square) for more accurate volume
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sum += dataArray[i] * dataArray[i];
        }
        const rms = Math.sqrt(sum / dataArray.length);
        const normalized = Math.min(rms / 128, 1); // Normalize to 0-1
        
        setAudioLevel(normalized);
        setIsSpeechDetected(normalized > 0.1); // Threshold for "hearing" audio
        
        animationFrameRef.current = requestAnimationFrame(updateLevel);
      };
      
      updateLevel();
    } catch (e) {
      console.warn("Failed to start audio monitoring:", e);
    }
  }, []);

  useEffect(() => {
    const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      recognitionRef.current = null;
      return;
    }

    const instance = new SpeechRecognitionCtor();
    instance.continuous = true;
    instance.interimResults = true; // Enable interim results for live feedback
    instance.lang = getLangCode(language);
    recognitionRef.current = instance;
    return () => {
      instance.onresult = null;
      instance.onerror = null;
      instance.onend = null;
      try {
        instance.abort();
      } catch {
        // Ignore abort failures during cleanup.
      }
      if (recognitionRef.current === instance) {
        recognitionRef.current = null;
      }
    };
  }, [language]);

  useEffect(() => {
    const recognition = recognitionRef.current;
    if (!recognition) return;

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      let finalTranscript = '';
      let interim = '';
      
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          finalTranscript += result[0].transcript;
        } else {
          interim += result[0].transcript;
        }
      }
      
      // Update interim transcript for live display
      setInterimTranscript(interim);
      onInterimResult?.(interim);
      
      // Send final results
      if (finalTranscript) {
        const text = finalTranscript.trim();
        onResult?.(text + ' ');
        setInterimTranscript(''); // Clear interim when final received
      }
    };

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      console.error('Speech recognition error:', event.error);
      if (event.error === 'not-allowed') {
        const msg = 'Microphone access denied. Please enable microphone permissions in your browser/app settings.';
        console.warn(msg);
        onError?.(msg);
      } else if (event.error !== 'no-speech') {
        // Don't report no-speech as an error, it's normal
        onError?.(event.error);
      }
      setIsListening(false);
      stopAudioMonitoring();
    };

    recognition.onend = () => {
      setIsListening(false);
      setInterimTranscript('');
      stopAudioMonitoring();
    };
    
    // Speech detection events (when the API detects speech start/end)
    if ('onspeechstart' in recognition) {
      recognition.onspeechstart = () => {
        setIsSpeechDetected(true);
      };
    }
    if ('onspeechend' in recognition) {
      recognition.onspeechend = () => {
        setIsSpeechDetected(false);
      };
    }
  }, [onResult, onInterimResult, onError, stopAudioMonitoring, language]);

  const startListening = useCallback(async () => {
    const recognition = recognitionRef.current;
    if (recognition && !isListening) {
      try {
        // Start audio monitoring first for visual feedback
        await startAudioMonitoring();
        recognition.start();
        setIsListening(true);
      } catch (e) {
        console.error('Failed to start recognition:', e);
        stopAudioMonitoring();
      }
    }
  }, [isListening, startAudioMonitoring, stopAudioMonitoring]);

  const stopListening = useCallback(() => {
    const recognition = recognitionRef.current;
    if (recognition && isListening) {
      recognition.stop();
      setIsListening(false);
      setInterimTranscript('');
      stopAudioMonitoring();
    }
  }, [isListening, stopAudioMonitoring]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopAudioMonitoring();
    };
  }, [stopAudioMonitoring]);

  return {
    isListening,
    isSupported,
    startListening,
    stopListening,
    toggleListening,
    // New audio feedback features
    audioLevel,           // 0-1 normalized audio volume
    isSpeechDetected,     // True when audio is above threshold
    interimTranscript,    // Live transcription preview
  };
}
