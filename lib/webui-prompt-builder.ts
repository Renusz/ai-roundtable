export type BuildWebUIRoundPromptArgs = {
  round: number;
  roleHeader: string;
  messageLengthHint: string;
  userMessageCount: number;
  currentUserMessage: string;
  previousRoundAIReplies: string;
  lastUserMessageContent: string;
  othersReplies: string;
};

export function buildWebUIRoundPrompt({
  round,
  roleHeader,
  messageLengthHint,
  userMessageCount,
  currentUserMessage,
  previousRoundAIReplies,
  lastUserMessageContent,
  othersReplies,
}: BuildWebUIRoundPromptArgs): string {
  if (round === 1) {
    if (userMessageCount === 0) {
      if (currentUserMessage) {
        // For the very first user turn, send only the raw user message.
        return currentUserMessage;
      }
      return `${roleHeader}\n${messageLengthHint}\n\nContinue the discussion.`;
    }

    if (previousRoundAIReplies) {
      const userFollowUpBlock = currentUserMessage
        ? `After those replies User now says:\n"${currentUserMessage}"\n\nReply to the user and the other AIs:`
        : "The User did not add a new message. Continue the discussion based on those replies.";
      return `${roleHeader}\n${messageLengthHint}\n\nThe other AIs replied to the User's previous message with:
${previousRoundAIReplies}

${userFollowUpBlock}`;
    }

    if (currentUserMessage) {
      return `${roleHeader}\n${messageLengthHint}\n\nUser says:
"${currentUserMessage}"

Reply:`;
    }

    return `${roleHeader}\n${messageLengthHint}\n\nContinue the discussion.`;
  }

  const baseUserMessage = currentUserMessage || lastUserMessageContent;
  const userContextBlock = baseUserMessage
    ? `The User's original message was:\n"${baseUserMessage}"\n\n`
    : "The User did not add a new message. Continue the discussion based on prior replies.\n\n";

  return `${roleHeader}\n${messageLengthHint}\n\nThis is round ${round} of the discussion.

${userContextBlock}The other AIs just replied:
${othersReplies}

Respond to the other AIs' points, add your perspective, or build on the discussion:`;
}
