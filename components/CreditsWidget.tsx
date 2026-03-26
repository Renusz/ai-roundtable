"use client";

import type { OpenRouterCredits } from "@/lib/types";

export function CreditsWidget({
  credits,
  isLoading,
  error,
  dailySpend,
  dailySpendLimit,
}: {
  credits: OpenRouterCredits | null;
  isLoading: boolean;
  error: string | null;
  dailySpend: number | null;
  dailySpendLimit: number | null;
}) {
  if (error) return <div className="text-red-500 text-xs">{error}</div>;
  if (isLoading)
    return (
      <div className="animate-pulse h-4 w-20 bg-[var(--muted)] rounded"></div>
    );
  if (!credits) return null;
  const spendValue = typeof dailySpend === "number" ? dailySpend : null;
  const capValue = typeof dailySpendLimit === "number" ? dailySpendLimit : null;

  const usageFormatted = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  }).format(credits.usage);
  const limitFormatted =
    credits.limit !== null
      ? new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      }).format(credits.limit)
      : "∞";

  return (
    <div className="flex flex-col text-[10px] text-[var(--muted-foreground)] font-medium gap-1 px-1">
      <div className="flex justify-between items-center w-full">
        <span>Usage</span>
        <span>{usageFormatted}</span>
      </div>
      <div className="flex justify-between items-center w-full">
        <span>Limit</span>
        <span>{limitFormatted}</span>
      </div>
      {spendValue !== null && (
        <div className="flex justify-between items-center w-full">
          <span>Spent today</span>
          <span>${spendValue.toFixed(3)}</span>
        </div>
      )}
      {capValue !== null && (
        <div className="flex justify-between items-center w-full">
          <span>Daily cap</span>
          <span>${capValue.toFixed(2)}</span>
        </div>
      )}

      {/* Visual Progress Bar - Split (Grey = Used, Green = Remaining) */}
      <div className="w-full h-1.5 bg-[var(--muted)]/30 rounded-full mt-1 overflow-hidden flex">
        {/* Used Part */}
        <div
          className="h-full bg-neutral-400 dark:bg-neutral-600 transition-all duration-500"
          style={{
            width: credits.limit === null || credits.limit === 0
              ? "0%"
              : `${(credits.usage / credits.limit) * 100}%`
          }}
        />
        {/* Remaining Part */}
        <div
          className="h-full bg-emerald-500 transition-all duration-500"
          style={{
            width: credits.limit === null || credits.limit === 0
              ? "100%"
              : `${((credits.limit - credits.usage) / credits.limit) * 100}%`
          }}
        />
      </div>
    </div>
  );
}
