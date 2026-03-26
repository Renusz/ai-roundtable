"use client";

import { useState } from "react";
import { validateApiKey, saveApiKey, isValidKeyFormat } from "@/lib/api-key";

interface ApiKeyModalProps {
  onSuccess: (key: string, credits: number) => void;
}

// Tutorial slide content
const TUTORIAL_SLIDES = [
  {
    title: "Welcome to AI Roundtable",
    description: "Have conversations with multiple AI models at once. Compare responses, run debates, and explore different perspectives.",
    icon: "💬",
  },
  {
    title: "Bring Your Own Key",
    description: "This app uses OpenRouter to access AI models. You'll need your own API key - you only pay for what you use.",
    icon: "🔑",
  },
  {
    title: "Get Your API Key",
    description: "Visit openrouter.ai, create a free account, and generate an API key from your dashboard.",
    icon: "🌐",
  },
  {
    title: "Paste & Go",
    description: "Copy your API key and paste it below. We'll verify it works, then you're ready to chat!",
    icon: "✨",
  },
];

export default function ApiKeyModal({ onSuccess }: ApiKeyModalProps) {
  const [currentSlide, setCurrentSlide] = useState(0);
  const [apiKey, setApiKey] = useState("");
  const [isValidating, setIsValidating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showInput, setShowInput] = useState(false);

  const handleNext = () => {
    if (currentSlide < TUTORIAL_SLIDES.length - 1) {
      setCurrentSlide(currentSlide + 1);
    } else {
      setShowInput(true);
    }
  };

  const handlePrev = () => {
    if (currentSlide > 0) {
      setCurrentSlide(currentSlide - 1);
    }
  };

  const handleSkip = () => {
    setShowInput(true);
  };

  const handleValidate = async () => {
    if (!apiKey.trim()) {
      setError("Please enter your API key");
      return;
    }

    if (!isValidKeyFormat(apiKey.trim())) {
      setError("Invalid format. API keys start with sk-or-");
      return;
    }

    setIsValidating(true);
    setError(null);

    const result = await validateApiKey(apiKey.trim());

    setIsValidating(false);

    if (result.valid) {
      await saveApiKey(apiKey.trim());
      onSuccess(apiKey.trim(), result.credits || 0);
    } else if (result.errorType === "invalid") {
      setError("Invalid API key");
    } else if (result.errorType === "format") {
      setError("Invalid format. API keys start with sk-or-");
    } else {
      setError(result.error || "Invalid API key");
    }
  };

  const handleOpenRouter = () => {
    window.open("https://openrouter.ai/keys", "_blank", "noopener,noreferrer");
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[var(--card)] border border-[var(--border)] rounded-2xl max-w-md w-full shadow-2xl overflow-hidden">
        {!showInput ? (
          // Tutorial Carousel
          <div className="p-6">
            {/* Slide Content */}
            <div className="text-center mb-8">
              <div className="text-6xl mb-4">{TUTORIAL_SLIDES[currentSlide].icon}</div>
              <h2 className="text-xl font-bold mb-2">
                {TUTORIAL_SLIDES[currentSlide].title}
              </h2>
              <p className="text-[var(--muted-foreground)] text-sm">
                {TUTORIAL_SLIDES[currentSlide].description}
              </p>
            </div>

            {/* Slide Indicators */}
            <div className="flex justify-center gap-2 mb-6">
              {TUTORIAL_SLIDES.map((_, idx) => (
                <div
                  key={idx}
                  className={`w-2 h-2 rounded-full transition-colors ${
                    idx === currentSlide
                      ? "bg-[var(--primary)]"
                      : "bg-[var(--muted)]"
                  }`}
                />
              ))}
            </div>

            {/* Navigation */}
            <div className="flex justify-between items-center">
              <button
                onClick={handlePrev}
                className={`px-4 py-2 text-sm ${
                  currentSlide === 0
                    ? "opacity-0 pointer-events-none"
                    : "hover:text-[var(--primary)]"
                }`}
              >
                Back
              </button>

              <button
                onClick={handleSkip}
                className="text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                Skip
              </button>

              <button
                onClick={handleNext}
                className="px-6 py-2 bg-[var(--primary)] text-primary-foreground rounded-lg text-sm font-medium hover:opacity-90 transition-opacity"
              >
                {currentSlide === TUTORIAL_SLIDES.length - 1 ? "Add Key" : "Next"}
              </button>
            </div>
          </div>
        ) : (
          // API Key Input
          <div className="p-6">
            <h2 className="text-xl font-bold mb-2 text-center">Enter Your API Key</h2>
            <p className="text-[var(--muted-foreground)] text-sm text-center mb-6">
              Paste your OpenRouter API key below
            </p>

            {/* Input */}
            <input
              type="password"
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                setError(null);
              }}
              placeholder="sk-or-..."
              className="w-full px-4 py-3 bg-[var(--background)] border border-[var(--border)] rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[var(--primary)] mb-3"
              autoFocus
            />

            {/* Error */}
            {error && (
              <div className="text-red-500 text-sm mb-3 text-center">{error}</div>
            )}

            {/* Buttons */}
            <div className="space-y-3">
              <button
                onClick={handleValidate}
                disabled={isValidating || !apiKey.trim()}
                className="w-full py-3 bg-[var(--primary)] text-primary-foreground rounded-lg font-medium hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isValidating ? (
                  <span className="flex items-center justify-center gap-2">
                    <span className="animate-spin">⏳</span>
                    Validating...
                  </span>
                ) : (
                  "Verify & Save"
                )}
              </button>

              <button
                onClick={handleOpenRouter}
                className="w-full py-3 border border-[var(--border)] rounded-lg text-sm hover:bg-[var(--muted)]/30 transition-colors flex items-center justify-center gap-2"
              >
                <span>🔗</span>
                Get API Key from OpenRouter
              </button>

              <button
                onClick={() => setShowInput(false)}
                className="w-full py-2 text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                ← Back to tutorial
              </button>
            </div>

            {/* Security Note */}
            <p className="text-[10px] text-[var(--muted-foreground)] text-center mt-4">
              🔒 Your key is stored locally on your device and never sent to our servers. I don&apos;t even have servers :)
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
