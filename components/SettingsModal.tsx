import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { IconSettings, IconX, IconLanguage, IconPalette, IconDatabase, IconAlertTriangle, IconTrash } from "@tabler/icons-react";
import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler";
import { useLanguage } from "@/lib/i18n/LanguageContext";
import type { Language } from "@/lib/i18n/translations";
import { getDailySpend, getDailySpendLimit, setDailySpendLimit } from "@/lib/spend-cap";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onClearData: () => void;
  onSpendLimitChange?: (limit: number | null) => void;
}

export const SettingsModal = ({ isOpen, onClose, onClearData, onSpendLimitChange }: SettingsModalProps) => {
  const { language, setLanguage, t } = useLanguage();
  const [activeTab, setActiveTab] = useState("general");
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [dailyCapInput, setDailyCapInput] = useState("");
  const [dailySpend, setDailySpend] = useState(0);

  useEffect(() => {
    const loadSettings = async () => {
      const spendLimit = getDailySpendLimit();
      setDailyCapInput(spendLimit !== null ? spendLimit.toFixed(2) : "");
      setDailySpend(getDailySpend());
    };

    loadSettings();
  }, []);

  const handleSaveSpendLimit = () => {
    const raw = dailyCapInput.trim();
    if (!raw) {
      setDailySpendLimit(null);
      onSpendLimitChange?.(null);
      return;
    }
    const value = Number.parseFloat(raw);
    if (!Number.isFinite(value) || value <= 0) {
      setDailySpendLimit(null);
      setDailyCapInput("");
      onSpendLimitChange?.(null);
      return;
    }
    const rounded = Math.round(value * 100) / 100;
    setDailySpendLimit(rounded);
    setDailyCapInput(rounded.toFixed(2));
    onSpendLimitChange?.(rounded);
  };

  if (typeof document === "undefined") return null;

  const isMobile = typeof window !== "undefined" && window.innerWidth < 768;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <>
          <div
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: "rgba(0, 0, 0, 0.8)",
              zIndex: 9999,
            }}
            onClick={onClose}
          />
          <motion.div
            initial={isMobile ? { x: "100%" } : { opacity: 0, scale: 0.95, y: 10 }}
            animate={isMobile ? { x: 0 } : { opacity: 1, scale: 1, y: 0 }}
            exit={isMobile ? { x: "100%" } : { opacity: 0, scale: 0.95, y: 10 }}
            className="fixed inset-0 md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 w-full h-full md:h-auto md:max-w-md bg-[var(--card)] border border-[var(--border)] md:rounded-xl shadow-2xl overflow-hidden flex flex-col"
            style={{ zIndex: 10000, paddingTop: "var(--safe-area-top)" }}
            id="tour-settings-modal"
          >
            <div className="flex items-center justify-between p-4 border-b border-[var(--border)] bg-[var(--card)]">
              <h2 className="text-lg font-semibold flex items-center gap-2">
                <IconSettings size={20} />
                {t("settingsTitle")}
              </h2>
              <button
                onClick={onClose}
                className="p-1 hover:bg-[var(--muted)] rounded-lg transition-colors"
              >
                <IconX size={20} />
              </button>
            </div>

            <div className="flex flex-1 flex-col md:flex-row min-h-0">
              <div className="w-full md:w-1/3 border-b md:border-b-0 md:border-r border-[var(--border)] bg-[var(--muted)]/20 p-2 grid grid-cols-2 md:flex md:flex-col gap-1">
                {[
                  { id: "general", label: t("general"), icon: <IconLanguage size={16} /> },
                  { id: "appearance", label: t("appearance"), icon: <IconPalette size={16} /> },
                  { id: "data", label: t("dataStorage"), icon: <IconDatabase size={16} /> },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`w-full text-left px-3 py-2 rounded-md text-sm font-medium flex items-center gap-2 transition-colors ${activeTab === tab.id
                      ? "bg-[var(--card)] text-[var(--foreground)] shadow-sm"
                      : "text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50"
                      }`}
                  >
                    {tab.icon}
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex-1 p-4 overflow-y-auto min-h-0">
                {activeTab === "appearance" && (
                  <div className="space-y-4 animate-fade-in">
                    <div>
                      <h3 className="text-sm font-medium mb-1">{t("theme")}</h3>
                      <p className="text-xs text-[var(--muted-foreground)] mb-3">
                        {t("themeDesc")}
                      </p>
                      <div className="flex items-center justify-between p-3 rounded-lg border border-[var(--border)] bg-[var(--background)]">
                        <span className="text-sm">{t("darkLightMode")}</span>
                        <AnimatedThemeToggler />
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === "general" && (
                  <div className="space-y-4 animate-fade-in">
                    <div>
                      <h3 className="text-sm font-medium mb-1">{t("language")}</h3>
                      <p className="text-xs text-[var(--muted-foreground)] mb-3">
                        {t("languageDesc")}
                      </p>
                      <select
                        value={language}
                        onChange={(e) => setLanguage(e.target.value as Language)}
                        className="w-full p-2 rounded-md border border-[var(--border)] bg-[var(--background)] text-sm cursor-pointer"
                      >
                        <option value="en">English</option>
                        <option value="es">{"Espa\u00F1ol"}</option>
                        <option value="fr">{"Fran\u00E7ais"}</option>
                      </select>
                    </div>

                    <div className="pt-4 border-t border-[var(--border)]">
                      <h3 className="text-sm font-medium mb-1">{t("guidedTour") || "Guided Tour"}</h3>
                      <p className="text-xs text-[var(--muted-foreground)] mb-3">
                        {t("guidedTourDesc") || "Restart the app walkthrough to learn the features again."}
                      </p>
                      <button
                        onClick={() => {
                          localStorage.removeItem("tour_sidebar_seen");
                          localStorage.removeItem("tour_chat_seen");
                          window.location.reload();
                        }}
                        className="w-full p-2 rounded-lg border border-[var(--primary)]/30 bg-[var(--primary)]/10 text-[var(--primary)] hover:bg-[var(--primary)]/20 transition-colors text-sm font-medium"
                      >
                        {t("resetTour") || "Reset Guided Tour"}
                      </button>
                    </div>
                  </div>
                )}

                {activeTab === "data" && (
                  <div className="space-y-4 animate-fade-in">
                    <div>
                      <h3 className="text-sm font-medium mb-1">{t("dataStorageTitle")}</h3>
                      <p className="text-xs text-[var(--muted-foreground)] mb-3">
                        {t("dataStorageDesc")}
                      </p>

                      <div className="p-3 rounded-lg border border-[var(--border)] bg-[var(--background)] mb-4 space-y-3">
                        <div>
                          <h4 className="text-sm font-medium">{t("dailySpendCapTitle")}</h4>
                          <p className="text-xs text-[var(--muted-foreground)]">
                            {t("dailySpendCapDesc")}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={dailyCapInput}
                            onChange={(e) => setDailyCapInput(e.target.value)}
                            placeholder="0.00"
                            className="w-full p-2 rounded-md border border-[var(--border)] bg-[var(--background)] text-sm"
                          />
                          <button
                            onClick={handleSaveSpendLimit}
                            className="px-3 py-2 text-xs font-medium rounded-md bg-[var(--primary)] text-primary-foreground hover:bg-[var(--primary)]/90 transition-colors"
                          >
                            {t("save")}
                          </button>
                        </div>
                        <div className="flex justify-between text-[11px] text-[var(--muted-foreground)]">
                          <span>{t("spentToday")}</span>
                          <span>${dailySpend.toFixed(3)}</span>
                        </div>
                      </div>

                      {!showClearConfirm ? (
                        <button
                          onClick={() => setShowClearConfirm(true)}
                          className="w-full p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-red-500 hover:bg-red-500/20 transition-colors flex items-center justify-between group"
                        >
                          <span className="text-sm font-medium">{t("clearAllData")}</span>
                          <IconTrash size={16} />
                        </button>
                      ) : (
                        <div className="p-3 rounded-lg border border-red-500/50 bg-red-500/10 space-y-3">
                          <div className="flex items-center gap-2 text-red-500 font-medium text-sm">
                            <IconAlertTriangle size={16} />
                            {t("areYouSure")}
                          </div>
                          <p className="text-xs text-red-500/80">
                            {t("deleteWarning")}
                          </p>
                          <div className="flex gap-2">
                            <button
                              onClick={() => setShowClearConfirm(false)}
                              className="flex-1 py-1.5 px-3 rounded bg-[var(--card)] border border-[var(--border)] text-sm"
                            >
                              {t("cancel")}
                            </button>
                            <button
                              onClick={() => {
                                onClearData();
                                setShowClearConfirm(false);
                              }}
                              className="flex-1 py-1.5 px-3 rounded bg-red-500 text-white text-sm hover:bg-red-600"
                            >
                              {t("confirmDelete")}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body
  );
};
