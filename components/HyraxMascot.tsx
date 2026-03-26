"use client";

import { useRef, useEffect, useImperativeHandle, forwardRef, useState, useCallback } from "react";

export interface HyraxMascotHandle {
  speak: (durationMs?: number) => void;
}

interface HyraxMascotProps {
  className?: string;
  size?: number;
}

// Random greetings the Hyrax can say when clicked
const HYRAX_GREETINGS = [
  "awawa~",
  "Hello there!",
  "Let's chat! 💬",
  "Ready to help!",
  "Pick a model! 🤖",
  "*happy noises*",
  "Hi friend! 👋",
  "What's up?",
  "*squeaks*",
  "I'm Hyrax! 🐹",
];

// Mouth states for fluid animation: closed -> open1 -> open2 (with tongue)
type MouthState = "closed" | "open1" | "open2";
const EYE_LEFT_CENTER = { cx: 486.01, cy: 245.82 };
const EYE_RIGHT_CENTER = { cx: 810.95, cy: 245.82 };
const MAX_PUPIL_OFFSET = 8;

const HyraxMascot = forwardRef<HyraxMascotHandle, HyraxMascotProps>(
  ({ className = "", size = 200 }, ref) => {
    const svgRef = useRef<SVGSVGElement>(null);
    const [isSpeaking, setIsSpeaking] = useState(false);
    const [mouthState, setMouthState] = useState<MouthState>("closed");
    const [currentGreeting, setCurrentGreeting] = useState(HYRAX_GREETINGS[0]);
    const [isBlinking, setIsBlinking] = useState(false);
    const [isBouncing, setIsBouncing] = useState(false);
    const speakIntervalRef = useRef<NodeJS.Timeout | null>(null);
    const speakTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const blinkTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const blinkResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const bounceRafRef = useRef<number | null>(null);
    
    // Animation states
    const [pupilOffset, setPupilOffset] = useState({ lx: 0, ly: 0, rx: 0, ry: 0 });
    const [eyebrowTilt, setEyebrowTilt] = useState(0); // -1 to 1, negative = eyebrows down
    const [isMouseOnScreen, setIsMouseOnScreen] = useState(true);

    // Eye following logic + eyebrow movement
    useEffect(() => {
      const svg = svgRef.current;
      if (!svg) return;

      const handlePointerMove = (e: PointerEvent) => {
        setIsMouseOnScreen(true);
        
        const rect = svg.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;

        // Cursor position relative to SVG element
        const cursorX = e.clientX - rect.left;
        const cursorY = e.clientY - rect.top;

        // Scale to SVG viewBox coordinates (0 0 1296.82 1591.74)
        const scaleX = 1296.82 / rect.width;
        const scaleY = 1591.74 / rect.height;
        const svgCursorX = cursorX * scaleX;
        const svgCursorY = cursorY * scaleY;

        // Calculate offset for left pupil
        const dxL = (svgCursorX - EYE_LEFT_CENTER.cx) / 60;
        const dyL = (svgCursorY - EYE_LEFT_CENTER.cy) / 60;
        const clampedDxL = Math.max(-MAX_PUPIL_OFFSET, Math.min(MAX_PUPIL_OFFSET, dxL));
        const clampedDyL = Math.max(-MAX_PUPIL_OFFSET, Math.min(MAX_PUPIL_OFFSET, dyL));

        // Calculate offset for right pupil
        const dxR = (svgCursorX - EYE_RIGHT_CENTER.cx) / 60;
        const dyR = (svgCursorY - EYE_RIGHT_CENTER.cy) / 60;
        const clampedDxR = Math.max(-MAX_PUPIL_OFFSET, Math.min(MAX_PUPIL_OFFSET, dxR));
        const clampedDyR = Math.max(-MAX_PUPIL_OFFSET, Math.min(MAX_PUPIL_OFFSET, dyR));

        setPupilOffset({ lx: clampedDxL, ly: clampedDyL, rx: clampedDxR, ry: clampedDyR });
        
        // Calculate eyebrow tilt based on vertical position
        // If mouse is below center of face (svgCursorY > 400), tilt eyebrows down
        const faceCenterY = 300;
        const tiltAmount = Math.max(-1, Math.min(1, (svgCursorY - faceCenterY) / 400));
        setEyebrowTilt(tiltAmount);
      };

      const handleMouseLeave = () => {
        setIsMouseOnScreen(false);
        // Reset to center
        setPupilOffset({ lx: 0, ly: 0, rx: 0, ry: 0 });
        setEyebrowTilt(0);
      };

      window.addEventListener("pointermove", handlePointerMove);
      document.addEventListener("mouseleave", handleMouseLeave);
      
      return () => {
        window.removeEventListener("pointermove", handlePointerMove);
        document.removeEventListener("mouseleave", handleMouseLeave);
      };
    }, []);

    // Speaking animation - cycles through: closed -> open1 -> open2 -> open1 -> closed...
    const speak = useCallback((durationMs: number = 2000) => {
      if (isSpeaking) return;
      
      // Pick a random greeting
      setCurrentGreeting(HYRAX_GREETINGS[Math.floor(Math.random() * HYRAX_GREETINGS.length)]);
      setIsSpeaking(true);
      
      const states: MouthState[] = ["closed", "open1", "open2", "open1"];
      let stateIndex = 0;

      // Cycle through mouth states every 120ms for fluid animation
      speakIntervalRef.current = setInterval(() => {
        stateIndex = (stateIndex + 1) % states.length;
        setMouthState(states[stateIndex]);
      }, 120);

      // Stop after duration
      speakTimeoutRef.current = setTimeout(() => {
        if (speakIntervalRef.current) clearInterval(speakIntervalRef.current);
        setMouthState("closed");
        setIsSpeaking(false);
      }, durationMs);
    }, [isSpeaking]);

    // Cleanup on unmount
    useEffect(() => {
      return () => {
        if (speakIntervalRef.current) clearInterval(speakIntervalRef.current);
        if (speakTimeoutRef.current) clearTimeout(speakTimeoutRef.current);
        if (bounceRafRef.current) cancelAnimationFrame(bounceRafRef.current);
      };
    }, []);

    // Blink animation - random intervals
    useEffect(() => {
      const scheduleBlink = () => {
        const nextBlinkInMs = 2200 + Math.random() * 4200;
        blinkTimeoutRef.current = setTimeout(() => {
          setIsBlinking(true);
          blinkResetRef.current = setTimeout(() => {
            setIsBlinking(false);
            scheduleBlink();
          }, 140);
        }, nextBlinkInMs);
      };

      scheduleBlink();

      return () => {
        if (blinkTimeoutRef.current) clearTimeout(blinkTimeoutRef.current);
        if (blinkResetRef.current) clearTimeout(blinkResetRef.current);
      };
    }, []);

    // Expose speak method via ref
    useImperativeHandle(ref, () => ({
      speak,
    }), [speak]);

    // Eyebrow transform: tilt down when looking down
    const leftEyebrowTransform = `rotate(${eyebrowTilt * 5}, 520, 120)`;
    const rightEyebrowTransform = `rotate(${-eyebrowTilt * 5}, 780, 120)`;

    const triggerBounce = useCallback(() => {
      if (bounceRafRef.current) cancelAnimationFrame(bounceRafRef.current);
      setIsBouncing(false);
      bounceRafRef.current = requestAnimationFrame(() => {
        setIsBouncing(true);
      });
    }, []);

    return (
      <div 
        className={`inline-block relative ${className}`} 
        style={{ 
          width: size, 
          height: size,
          transformOrigin: "center",
          animation: isBouncing ? "hyrax-click-bounce 220ms ease-out" : undefined,
        }}
        onClick={() => {
          triggerBounce();
          speak(1500);
        }}
        onAnimationEnd={() => setIsBouncing(false)}
        title="Click me!"
      >
        {/* Speech bubble that appears when speaking */}
        {isSpeaking && (
          <div 
            className="absolute -top-8 left-1/2 -translate-x-1/2 z-10 pointer-events-none"
            style={{
              animation: "awawa-popup 1.5s ease-out forwards",
            }}
          >
            <div className="bg-white dark:bg-neutral-800 text-neutral-800 dark:text-white px-3 py-1.5 rounded-full shadow-lg border border-neutral-200 dark:border-neutral-700 text-sm font-medium whitespace-nowrap">
              {currentGreeting}
            </div>
            {/* Speech bubble tail */}
            <div className="absolute left-1/2 -translate-x-1/2 -bottom-1.5 w-3 h-3 bg-white dark:bg-neutral-800 border-r border-b border-neutral-200 dark:border-neutral-700 rotate-45" />
          </div>
        )}
        
        <style jsx>{`
          @keyframes awawa-popup {
            0% { opacity: 0; transform: translateX(-50%) translateY(10px) scale(0.8); }
            15% { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
            70% { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
            100% { opacity: 0; transform: translateX(-50%) translateY(-10px) scale(0.9); }
          }
          @keyframes hyrax-click-bounce {
            0% { transform: scale(1); }
            35% { transform: scale(1.06); }
            100% { transform: scale(1); }
          }
        `}</style>
        <svg
          ref={svgRef}
          id="mascotSvg"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 1296.82 1591.74"
          className="w-full h-full cursor-pointer"
          style={{
            animation: "hyrax-breathe 3s ease-in-out infinite",
          }}
        >
          {/* CSS Animation Keyframes */}
          <defs>
            <style>{`
              @keyframes hyrax-breathe {
                0%, 100% { transform: scale(1) translateY(0); }
                50% { transform: scale(1.015) translateY(-2px); }
              }
              #mascotSvg:hover {
                animation: hyrax-breathe 2s ease-in-out infinite;
              }
            `}</style>
            {/* Gradient for tongue */}
            <linearGradient id="tongue-gradient" x1="649.76" y1="504.49" x2="649.76" y2="405.17" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#f43b3b"/>
              <stop offset=".31" stopColor="#a93031"/>
              <stop offset=".64" stopColor="#612728"/>
              <stop offset=".88" stopColor="#342122"/>
              <stop offset="1" stopColor="#231f20"/>
            </linearGradient>
          </defs>

          {/* Body */}
          <g id="Hyrax">
            <g id="Body">
              <path
                id="Butt"
                fill="#8c5b2e"
                d="M1106.11,679.11c-.36-.46-457.69-52.14-457.7-52.14h0s-457.34,51.68-457.7,52.14c-180.68,230.44-304.55,664.76-.07,912.61l457.77.02h0l457.77-.02c304.48-247.85,180.61-682.17-.07-912.61Z"
              />
              <path
                id="Head_and_Arms"
                fill="#cc864a"
                d="M1106.11,1021.06v-341.96c.02-1.06-122.97-199.15-123.25-204.51-3.68-70.6-19.42-181.31-37.62-238.14-1.13-3.52,74.27-73.27,80.95-84.7,14.2-24.28,15.92-60.48,4.78-86.87-7.87-18.63-19.87-34.58-36.6-46.56-34.2-24.49-78.41-24.59-111.75.62-7.64,5.78-45.02,39.32-45.02,39.32-50.49-28.98-80.21-23.3-189.19-24.08-108.98.78-138.7-4.9-189.19,24.08,0,0-37.38-33.54-45.02-39.32-33.34-25.21-77.55-25.11-111.75-.62-16.73,11.98-28.73,27.93-36.6,46.56-11.14,26.39-9.42,62.59,4.78,86.87,6.68,11.43,82.08,81.18,80.95,84.7-18.2,56.83-33.94,167.54-37.62,238.14-.28,5.36-123.27,203.45-123.25,204.51v341.96s138,274.37,138.03,276.26l1.34,212.9c-10.18.13-20.84,2.08-29.19,8.53-9.43,7.29-30.98,32.85-17.22,72.51,2.02.08,208.15.11,208.15.11.91-8.12-1.33-656.35-2.14-662.15-.69-4.97-64.74-223.02-64.74-223.02-30.29-101.7,70.77-350.99,176.77-375.57h93.4c106,24.58,207.06,273.87,176.77,375.57,0,0-64.05,218.05-64.74,223.02-.81,5.8-3.05,654.03-2.14,662.15,0,0,206.13-.03,208.15-.11,13.76-39.66-7.79-65.22-17.22-72.51-8.35-6.45-19.01-8.4-29.19-8.53l1.34-212.9c.03-1.89,138.03-276.26,138.03-276.26h0Z"
              />
              <path
                id="Belly"
                fill="#fec07c"
                d="M648.41,322.91h0c-162.25,0-262.14,62.51-227.49,371.3l68.73,234.82,1.66,662.33,157.1.36,157.1-.36,1.66-662.33,68.73-234.82c34.65-308.79-65.24-371.3-227.49-371.3h0Z"
              />
              <path
                id="EarLeft"
                fill="#8c5b2e"
                d="M424.48,88.51c-18.83,17.99-53.05,83.62-62.01,111.11-4.74-5.44-48.17-45.56-48.17-45.56-21.01-20.23-30.03-49.81-17.81-76.43,9.64-20.99,29.59-35.14,52.52-35.5,14.84-.23,28.16,3.14,39.13,13.16l36.34,33.2v.02h0Z"
              />
              <path
                id="EarRight"
                fill="#8c5b2e"
                d="M872.34,88.51c18.83,17.99,53.05,83.62,62.01,111.11,4.74-5.44,48.17-45.56,48.17-45.56,21.01-20.23,30.03-49.81,17.81-76.43-9.64-20.99-29.59-35.14-52.52-35.5-14.84-.23-28.16,3.14-39.13,13.16l-36.34,33.2v.02h0Z"
              />
            </g>

            <g id="Face">
              <g id="Jaw">
                {/* Chin - always visible */}
                <path
                  id="Chin"
                  fill="#cb864f"
                  d="M736.59,557.84c-2.39-.73-4.99-.43-7.26.62-32.94,15.2-45.19,20.05-80.85,21.73-35.66-1.68-47.91-6.53-80.85-21.73-2.27-1.05-4.87-1.35-7.26-.62-9.36,2.85-6.06,16.22,3.17,19.21,62.23,22.81,80.9,18.71,84.94,19.1,4.04-.39,22.71,3.71,84.94-19.1,9.23-2.99,12.53-16.36,3.17-19.21Z"
                />

                {/* Tongue - only visible in open2 state */}
                <ellipse
                  id="tongue"
                  fill="url(#tongue-gradient)"
                  cx="649.76"
                  cy="470.81"
                  rx="49.66"
                  ry="16.1"
                  style={{ display: mouthState === "open2" ? "block" : "none" }}
                />

                {/* Closed Mouth Set - visible when not speaking */}
                <g id="MouthClosedSet" style={{ display: mouthState === "closed" ? "block" : "none" }}>
                  <path
                    id="Lips"
                    fill="#8c5b2e"
                    d="M810.28,408.66c-48.68-22.35-105.09-35.7-161.87-35.7s-113.19,13.35-161.87,35.7c-16.45,6.2-25.45,29.33-15.1,48.68,7.84,17.27,28.55,23.81,46.47,16.84,11.38-4.68,60.89-31.03,130.49-31.03,58.14,0,119.13,26.35,130.51,31.03,17.92,6.97,38.63.43,46.47-16.84,10.35-19.35,1.35-42.48-15.1-48.68Z"
                  />
                  <path
                    id="Mouth"
                    fill="#010102"
                    d="M797.16,432.28c-44.26-23.25-91.29-34.05-141.3-35.58-.32-9.17.62-51.71.62-51.71h-16s.94,42.54.62,51.71c-50.01,1.53-97.04,12.33-141.3,35.58-4.18,1.94-3.83,8.9-2.54,11.6,1.52,3.18,7.8,5.79,11.91,3.87,57.66-26.98,93.18-28.87,139.31-31.03,46.13,2.16,81.65,4.06,139.31,31.03,4.11,1.92,10.39-.69,11.91-3.87,1.29-2.7,1.64-9.66-2.54-11.6h0Z"
                  />
                  <path
                    id="LeftTooth"
                    fill="#fefefe"
                    d="M600.1,418.04l-6.28,29.85-18.74,78.28c-5.68-14.28-9.45-27.7-14.15-41.39l-8.87-25.85-8.29-26.9c.71-1.33,2.27-1.64,3.9-2.24,17.26-6.32,34.88-9.03,52.42-11.76h.01Z"
                  />
                  <path
                    id="RightTooth"
                    fill="#fefefe"
                    d="M696.86,418.04l6.28,29.85,18.74,78.28c5.68-14.28,9.45-27.7,14.15-41.39l8.87-25.85,8.29-26.9c-.71-1.33-2.27-1.64-3.9-2.24-17.26-6.32-34.88-9.03-52.42-11.76h-.01Z"
                  />
                </g>

                {/* Open Mouth Set 1 - small open */}
                <g id="MouthOpenSet1" style={{ display: mouthState === "open1" ? "block" : "none" }}>
                  <path
                    id="LipsOpen"
                    fill="#8c5b2e"
                    d="M810.35,408.66c-48.68-22.35-105.09-35.7-161.87-35.7s-113.19,13.35-161.87,35.7c-16.45,6.2-25.45,29.33-15.1,48.68,7.84,17.27,27.57,20.39,46.47,16.84,89.21-16.77,178.88-16.25,261,0,18.86,3.73,38.63.43,46.47-16.84,10.35-19.35,1.35-42.48-15.1-48.68Z"
                  />
                  <path
                    id="MouthOpen"
                    fill="#010102"
                    d="M797.16,432.28c-44.26-23.25-91.29-34.05-141.3-35.58-.32-9.17.62-51.71.62-51.71h-16s.94,42.54.62,51.71c-50.01,1.53-97.04,12.33-141.3,35.58-4.18,1.94-3.83,8.9-2.54,11.6,1.52,3.18,7.37,3.87,11.91,3.87h278.62c4.54,0,10.39-.69,11.91-3.87,1.29-2.7,1.64-9.66-2.54-11.6h0Z"
                  />
                  <path
                    id="LeftToothOpen"
                    fill="#fefefe"
                    d="M600.1,400.64l-6.28,29.85-18.74,78.28c-5.68-14.28-9.45-27.7-14.15-41.39l-8.87-25.85-8.29-26.9c.71-1.33,2.27-1.64,3.9-2.24,17.26-6.32,34.88-9.03,52.42-11.76h.01Z"
                  />
                  <path
                    id="RightToothOpen"
                    fill="#fefefe"
                    d="M696.86,400.64l6.28,29.85,18.74,78.28c5.68-14.28,9.45-27.7,14.15-41.39l8.87-25.85,8.29-26.9c-.71-1.33-2.27-1.64-3.9-2.24-17.26-6.32-34.88-9.03-52.42-11.76h-.01Z"
                  />
                </g>

                {/* Open Mouth Set 2 - wide open with tongue */}
                <g id="MouthOpenSet2" style={{ display: mouthState === "open2" ? "block" : "none" }}>
                  <path
                    id="LipsOpen2"
                    fill="#8c5b2e"
                    d="M810.35,408.66c-48.68-22.35-105.09-35.7-161.87-35.7s-113.19,13.35-161.87,35.7c-16.45,6.2-25.45,29.33-15.1,48.68,62.33,62.33,233.52,120.42,353.94,0,10.35-19.35,1.35-42.48-15.1-48.68Z"
                  />
                  <path
                    id="MouthOpen2"
                    fill="#010102"
                    d="M797.09,432.28c-44.26-23.25-91.29-34.05-141.3-35.58-.32-9.17.62-51.71.62-51.71h-16s.94,42.54.62,51.71c-50.01,1.53-97.04,12.33-141.3,35.58-4.18,1.94-3.83,8.9-2.54,11.6,1.52,3.18,8.7.66,11.91,3.87,58.11,58.11,220.92,57.7,278.62,0,3.21-3.21,10.39-.69,11.91-3.87,1.29-2.7,1.64-9.66-2.54-11.6h0Z"
                  />
                  <path
                    id="LeftToothOpen2"
                    fill="#fefefe"
                    d="M600.1,400.64l-6.28,29.85-18.74,78.28c-5.68-14.28-9.45-27.7-14.15-41.39l-8.87-25.85-8.29-26.9c.71-1.33,2.27-1.64,3.9-2.24,17.26-6.32,34.88-9.03,52.42-11.76h.01Z"
                  />
                  <path
                    id="RightToothOpen2"
                    fill="#fefefe"
                    d="M696.86,400.64l6.28,29.85,18.74,78.28c5.68-14.28,9.45-27.7,14.15-41.39l8.87-25.85,8.29-26.9c-.71-1.33-2.27-1.64-3.9-2.24-17.26-6.32-34.88-9.03-52.42-11.76h-.01Z"
                  />
                </g>
              </g>

              {/* Nose */}
              <path
                id="Nose"
                fill="#8c5b2e"
                d="M731.85,269.73c-1.77-7.2-29.13-27.92-82.38-29.51v-.06c-.34,0-.66.02-.99.03-.33,0-.65-.03-.99-.03v.06c-53.25,1.59-80.61,22.31-82.38,29.51-.5,26.04,59.31,76.84,83.37,76.84,26.97,0,83.87-50.81,83.37-76.84Z"
              />

              {/* Left Eye */}
              <g
                id="Left_Eye"
                style={{
                  transform: `scaleY(${isBlinking ? 0.08 : 1})`,
                  transformOrigin: "486.01px 245.82px",
                  transition: isBlinking ? "transform 0.08s ease-in" : "transform 0.12s ease-out",
                }}
              >
                <ellipse
                  id="eyeWhiteL"
                  fill="#fff"
                  cx="486.01"
                  cy="245.82"
                  rx="57.76"
                  ry="72"
                />
                <ellipse
                  id="pupilL"
                  fill="#0c0c0c"
                  cx="467.1"
                  cy="245.82"
                  rx="38.78"
                  ry="57.51"
                  style={{
                    transform: `translate(${pupilOffset.lx}px, ${pupilOffset.ly}px)`,
                    transition: isMouseOnScreen ? "transform 0.1s ease-out" : "transform 0.3s ease-out",
                  }}
                />
              </g>

              {/* Right Eye */}
              <g
                id="Right_Eye"
                style={{
                  transform: `scaleY(${isBlinking ? 0.08 : 1})`,
                  transformOrigin: "810.95px 245.82px",
                  transition: isBlinking ? "transform 0.08s ease-in" : "transform 0.12s ease-out",
                }}
              >
                <ellipse
                  id="eyeWhiteR"
                  fill="#fff"
                  cx="810.95"
                  cy="245.82"
                  rx="57.76"
                  ry="72"
                />
                <ellipse
                  id="pupilR"
                  fill="#0c0c0c"
                  cx="829.86"
                  cy="245.82"
                  rx="38.78"
                  ry="57.51"
                  style={{
                    transform: `translate(${pupilOffset.rx}px, ${pupilOffset.ry}px)`,
                    transition: isMouseOnScreen ? "transform 0.1s ease-out" : "transform 0.3s ease-out",
                  }}
                />
              </g>

              {/* Eyebrows - with dynamic tilt */}
              <path
                id="EyebrowLeft"
                fill="#fec07c"
                d="M463.67,143.58c-12.68-13.38-17.61-31.79-2.28-47.33,6.66-6.75,15.48-10.63,25.04-13,23.26-5.77,47.44-2.84,69.66,6.06,10.92,4.38,20.27,11.45,26.59,21.13,7.05,10.81,6.07,24.3-2.05,34.14-4.84,5.87-11.4,9.65-17.9,13.25s-13.01,4.2-20.32,3.28l-62.65-7.5c-4.47-3.6-11.58-5.27-16.08-10.02h-.01Z"
                style={{
                  transform: leftEyebrowTransform,
                  transformOrigin: "520px 120px",
                  transition: "transform 0.15s ease-out",
                }}
              />
              <path
                id="EyebrowRight"
                fill="#fec07c"
                d="M833.15,143.58c12.68-13.38,17.61-31.79,2.28-47.33-6.66-6.75-15.48-10.63-25.04-13-23.26-5.77-47.44-2.84-69.66,6.06-10.92,4.38-20.27,11.45-26.59,21.13-7.05,10.81-6.07,24.3,2.05,34.14,4.84,5.87,11.4,9.65,17.9,13.25s13.01,4.2,20.32,3.28l62.65-7.5c4.47-3.6,11.58-5.27,16.08-10.02h.01,0Z"
                style={{
                  transform: rightEyebrowTransform,
                  transformOrigin: "780px 120px",
                  transition: "transform 0.15s ease-out",
                }}
              />
            </g>
          </g>
        </svg>
      </div>
    );
  }
);

HyraxMascot.displayName = "HyraxMascot";

export default HyraxMascot;
