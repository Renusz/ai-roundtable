import React, { useState, useMemo } from "react";
import { motion, AnimatePresence, useMotionValue, useTransform } from "motion/react";
import { IconTrash, IconPinFilled, IconFolder, IconFolderOpen, IconChevronDown, IconChevronRight, IconSquare, IconSquareCheck, IconSelectAll } from "@tabler/icons-react";
import { cn } from "@/lib/utils";

interface Chat {
  id: string;
  title: string;
  _count?: { messages: number };
  messages?: unknown[];
  isPinned?: boolean;
  folder?: string | null;
}

interface ChatListProps {
  chats: Chat[];
  activeChatId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string, e?: React.MouseEvent | React.TouchEvent) => void;
  isCollapsed: boolean;
  // Bulk selection props
  selectionMode?: boolean;
  selectedChatIds?: Set<string>;
  onToggleSelection?: (id: string) => void;
  onToggleSelectionMode?: () => void;
}

const ChatListItem = ({
  chat,
  activeChatId,
  onSelect,
  onDelete,
  isCollapsed,
  selectionMode,
  isSelected,
  onToggleSelection,
}: {
  chat: Chat;
  activeChatId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string, e?: React.MouseEvent | React.TouchEvent) => void;
  isCollapsed: boolean;
  selectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelection?: (id: string) => void;
}) => {
  const x = useMotionValue(0);
  const opacity = useTransform(x, [-10, -30], [0, 1]);
  const messageCount = chat._count?.messages ?? chat.messages?.length ?? 0;
  
  const [isDesktop, setIsDesktop] = React.useState(false);

  React.useEffect(() => {
    const checkDesktop = () => setIsDesktop(window.innerWidth >= 768);
    checkDesktop();
    window.addEventListener("resize", checkDesktop);
    return () => window.removeEventListener("resize", checkDesktop);
  }, []);

  const longPressTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = React.useRef(false);
  const touchStartRef = React.useRef<{ x: number; y: number } | null>(null);

  const handleClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    if (selectionMode && onToggleSelection) {
      onToggleSelection(chat.id);
    } else {
      onSelect(chat.id);
    }
  };

  const startLongPress = (event: React.TouchEvent) => {
    if (selectionMode || isDesktop) return;
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    longPressTriggeredRef.current = false;
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      onDelete(chat.id);
    }, 600);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchMove = (event: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const touch = event.touches[0];
    const deltaX = touch.clientX - touchStartRef.current.x;
    const deltaY = touch.clientY - touchStartRef.current.y;
    if (Math.abs(deltaX) > 10 || Math.abs(deltaY) > 10) {
      cancelLongPress();
      touchStartRef.current = null;
    }
  };

  const handleTouchEnd = () => {
    cancelLongPress();
    touchStartRef.current = null;
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      className="relative overflow-hidden group/swipe rounded-lg flex-shrink-0"
    >
      {/* Swipe Background (Mobile Delete) - Opacity controlled by drag */}
      <motion.div
        style={{ opacity }}
        className="absolute right-0 top-0 bottom-0 w-20 bg-red-500 flex items-center justify-center z-0 md:hidden rounded-lg"
        onClick={(e) => onDelete(chat.id, e)}
      >
        <IconTrash className="text-white" size={20} />
      </motion.div>

      <motion.div
        drag={isDesktop || selectionMode ? false : "x"}
        dragConstraints={{ left: -80, right: 0 }}
        dragElastic={0.1}
        style={{ x, touchAction: "pan-y" }}
        className="relative z-10 bg-white dark:bg-neutral-900 md:bg-transparent"
        whileDrag={{ cursor: "grabbing" }}
        onTouchStart={startLongPress}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        <div
          onClick={handleClick}
          className={cn(
            "h-10 px-2 rounded-lg cursor-pointer flex items-center gap-2 transition-colors relative overflow-hidden",
            activeChatId === chat.id && !selectionMode
              ? "bg-[var(--primary)]/10 text-[var(--primary)]"
              : isSelected
              ? "bg-blue-500/20 text-blue-400"
              : "hover:bg-[var(--card-hover)] text-neutral-700 dark:text-neutral-200"
          )}
        >
          {/* Selection Checkbox */}
          {selectionMode && (
            <div className="flex-shrink-0 w-5 h-5 flex items-center justify-center">
              {isSelected ? (
                <IconSquareCheck size={18} className="text-blue-500" />
              ) : (
                <IconSquare size={18} className="text-neutral-400" />
              )}
            </div>
          )}
          
          {/* Icon Container - Fixed Size */}
          {!selectionMode && (
            <div className="flex-shrink-0 w-5 h-5 flex items-center justify-center">
              <svg
                className="w-5 h-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"
                />
              </svg>
            </div>
          )}

          {/* Text Label - Animates Width/Opacity */}
          <motion.div
            animate={{
              opacity: isCollapsed ? 0 : 1,
              width: isCollapsed ? 0 : "auto",
              display: isCollapsed ? "none" : "block",
            }}
            transition={{ duration: 0.2 }}
            className="flex-1 overflow-hidden whitespace-nowrap"
          >
            <div className="flex items-center justify-between w-full">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                {chat.isPinned && (
                  <IconPinFilled size={12} className="text-yellow-500 flex-shrink-0" />
                )}
                <span className="truncate text-sm font-medium">{chat.title}</span>
              </div>

              <div className="flex items-center gap-2 ml-2">
                {/* Message Count */}
                <span className="text-xs text-[var(--muted-foreground)] opacity-70">
                  {messageCount > 0 ? messageCount : ""}
                </span>

                {/* Desktop Delete Button */}
                {!selectionMode && (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(chat.id, e);
                    }}
                    className="hidden md:block p-1 hover:bg-neutral-200 dark:hover:bg-neutral-700 rounded transition-colors opacity-0 group-hover/swipe:opacity-100"
                  >
                    <IconTrash size={14} className="text-neutral-500 hover:text-red-500" />
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        </div>
      </motion.div>
    </motion.div>
  );
};

// Folder section component
const FolderSection = ({
  folderName,
  chats,
  activeChatId,
  onSelect,
  onDelete,
  isCollapsed,
  selectionMode,
  selectedChatIds,
  onToggleSelection,
}: {
  folderName: string;
  chats: Chat[];
  activeChatId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string, e?: React.MouseEvent | React.TouchEvent) => void;
  isCollapsed: boolean;
  selectionMode?: boolean;
  selectedChatIds?: Set<string>;
  onToggleSelection?: (id: string) => void;
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const isUncategorized = folderName === "Uncategorized";

  return (
    <div className="mb-2">
      {/* Folder Header */}
      {!isCollapsed ? (
        <div
          onClick={() => setIsExpanded(!isExpanded)}
          className="flex items-center gap-1.5 px-2 py-1 cursor-pointer text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
        >
          {isExpanded ? (
            <IconChevronDown size={14} />
          ) : (
            <IconChevronRight size={14} />
          )}
          {isUncategorized ? (
            <IconFolder size={14} />
          ) : (
            <IconFolderOpen size={14} className="text-blue-400" />
          )}
          <span className="text-xs font-medium truncate">{folderName}</span>
          <span className="text-[10px] text-[var(--muted-foreground)] ml-auto">
            {chats.length}
          </span>
        </div>
      ) : (
        !isUncategorized && (
          <div
            className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-400"
            title={`${folderName} (${chats.length})`}
          >
            <div className="relative">
              <IconFolderOpen size={14} />
              <span className="absolute -top-1.5 -right-1.5 min-w-3 rounded-full bg-blue-500 px-1 text-[9px] leading-3 text-white text-center">
                {chats.length}
              </span>
            </div>
          </div>
        )
      )}

      {/* Folder Contents */}
      <AnimatePresence initial={false}>
        {!isCollapsed && isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="flex flex-col gap-1"
          >
            {chats.map((chat) => (
              <ChatListItem
                key={chat.id}
                chat={chat}
                activeChatId={activeChatId}
                onSelect={onSelect}
                onDelete={onDelete}
                isCollapsed={isCollapsed}
                selectionMode={selectionMode}
                isSelected={selectedChatIds?.has(chat.id)}
                onToggleSelection={onToggleSelection}
              />
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export const ChatList = ({
  chats,
  activeChatId,
  onSelect,
  onDelete,
  isCollapsed,
  selectionMode = false,
  selectedChatIds = new Set(),
  onToggleSelection,
  onToggleSelectionMode,
}: ChatListProps) => {
  // Group chats by folder
  const groupedChats = useMemo(() => {
    const groups: Record<string, Chat[]> = {};
    
    // First, add pinned chats
    const pinned = chats.filter(c => c.isPinned);
    const unpinned = chats.filter(c => !c.isPinned);
    
    // Group unpinned by folder
    for (const chat of unpinned) {
      const folder = chat.folder || "Uncategorized";
      if (!groups[folder]) {
        groups[folder] = [];
      }
      groups[folder].push(chat);
    }
    
    return { pinned, groups };
  }, [chats]);

  const folderNames = Object.keys(groupedChats.groups).sort((a, b) => {
    // Uncategorized always last
    if (a === "Uncategorized") return 1;
    if (b === "Uncategorized") return -1;
    return a.localeCompare(b);
  });

  return (
    <div
      className="flex flex-col gap-1.5 max-h-[calc(100vh-140px)] overflow-y-auto no-scrollbar"
      data-disable-nav-swipe="true"
    >
      {/* Selection Mode Toggle */}
      {!isCollapsed && onToggleSelectionMode && (
        <button
          onClick={onToggleSelectionMode}
          className={cn(
            "flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-medium transition-colors",
            selectionMode
              ? "bg-blue-500/20 text-blue-400"
              : "text-[var(--muted-foreground)] hover:bg-[var(--card-hover)]"
          )}
        >
          <IconSelectAll size={14} />
          {selectionMode ? "Exit Selection" : "Select Chats"}
        </button>
      )}

      {/* Pinned Chats (not in folders) */}
      {groupedChats.pinned.length > 0 && (
        <div className="mb-2">
          {!isCollapsed && (
            <div className="flex items-center gap-1.5 px-2 py-1 text-[var(--muted-foreground)]">
              <IconPinFilled size={14} className="text-yellow-500" />
              <span className="text-xs font-medium">Pinned</span>
            </div>
          )}
          <div className="flex flex-col gap-1">
            {groupedChats.pinned.map((chat) => (
              <ChatListItem
                key={chat.id}
                chat={chat}
                activeChatId={activeChatId}
                onSelect={onSelect}
                onDelete={onDelete}
                isCollapsed={isCollapsed}
                selectionMode={selectionMode}
                isSelected={selectedChatIds.has(chat.id)}
                onToggleSelection={onToggleSelection}
              />
            ))}
          </div>
        </div>
      )}

      {/* Folder Sections - only for named folders */}
      {folderNames.filter(n => n !== "Uncategorized").map((folderName) => (
        <FolderSection
          key={folderName}
          folderName={folderName}
          chats={groupedChats.groups[folderName]}
          activeChatId={activeChatId}
          onSelect={onSelect}
          onDelete={onDelete}
          isCollapsed={isCollapsed}
          selectionMode={selectionMode}
          selectedChatIds={selectedChatIds}
          onToggleSelection={onToggleSelection}
        />
      ))}

      {/* Uncategorized chats - shown as flat list, no folder header */}
      {groupedChats.groups["Uncategorized"]?.map((chat) => (
        <ChatListItem
          key={chat.id}
          chat={chat}
          activeChatId={activeChatId}
          onSelect={onSelect}
          onDelete={onDelete}
          isCollapsed={isCollapsed}
          selectionMode={selectionMode}
          isSelected={selectedChatIds.has(chat.id)}
          onToggleSelection={onToggleSelection}
        />
      ))}
    </div>
  );
};
